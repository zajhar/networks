# Canvas copilot: conversation features (changelog and porting guide)

This file covers three features added to the canvas copilot on 2026-12-05. Each section lists the purpose, the files,
the APIs, the flags, the wire protocol, a porting checklist, the key code, the tests and the edge cases. It is written
so the features can be copied into another codebase that has the same shape: AI SDK 7 `ToolLoopAgent`, a stateless
`/api/chat` handler, and a client that owns the document and applies streamed patches.

| Feature | Flag (env, default) | Server files | Client files |
|---|---|---|---|
| A. Change journal | `DIAGRAM_COPILOT_JOURNAL` (on) | `journal.ts` (new), `session.ts`, `handler.ts`, `prompt.ts` | `CopilotApp.tsx` |
| B. Concurrency (lock, doc versions, stale approvals) | `DIAGRAM_COPILOT_STALE_APPROVALS` (on). Versions and the lock are always on. | `session.ts`, `tools.ts`, `handler.ts` | `protocol.ts`, `CopilotApp.tsx` |
| C. Context management (pruning, rolling memory, persistence) | `DIAGRAM_COPILOT_PRUNE` (on), `DIAGRAM_COPILOT_MEMORY` (on), `DIAGRAM_COPILOT_KEEP_TURNS` (3), `DIAGRAM_COPILOT_HISTORY_BUDGET` (3000 tokens) | `context.ts` (new), `agent.ts`, `handler.ts`, `prompt.ts` | `protocol.ts`, `CopilotApp.tsx` |

`config.ts` (new) reads all flags in `copilotFeatures(env)`. A flag is off when its value is `0`, `false`, `off` or `no`.
`HandlerOpts.features` overrides the flags per call, which the tests use.

Paths are relative to `app/`. Server code is in `agent/canvas/` and client code is in `src/copilot/`.

---

## Wire protocol changes (client ⇄ server)

Request body of `POST /api/chat` (`CanvasChatBody` in `src/copilot/protocol.ts`):

```ts
type CanvasState = { doc; ir?; pins?; version?: string };           // NEW version
type ChatMemory = { text: string; upTo: string; turns: number };     // NEW
type CanvasChatBody = {
  canvas: CanvasState; selection?; viewport?; mock?;
  journal?: Journal;   // NEW: agent/canvas/journal.ts, validated by handler.ts JournalSchema (zod)
  memory?: ChatMemory; // NEW: what the server returned earlier; validated (size, upTo must be a user message id)
};
```

Response stream (AI SDK UI message stream):

| Part | New? | Content |
|---|---|---|
| `data-canvas` (transient) | changed | `CanvasPatch` now carries `baseVersion` (the version it was computed on) and `version` (the version after it) |
| `data-memory` (transient) | new | `ChatMemory`, sent when the server grew the memory. The client stores it and sends it back. |
| message `metadata` on `finish` | new | `{ promptTokens, estOverhead, estHistory }`: measured input tokens of step 1, plus the server's estimates. The next request uses them to calibrate its history estimate. |

`LIMITS.messages` went from 60 to 400. It is now only a safety net, because the context is bounded by pruning and memory.

---

## A. Change journal: "what changed since the agent last saw the canvas"

**Purpose.** The model learns what the user changed by hand between turns. It is told to keep those changes and never
revert them, and it can resolve references such as "the node I just renamed".

**Design.** The client keeps `baseline`, the canvas right after the last request ended (finished, stopped, failed, or
paused for an approval). On send it computes a DIFF from baseline to current. This is not an event log, so a drag and a
drag back net to nothing. The server validates the diff, renders it with escaping, and prepends it to the `<canvas>`
snapshot as `CHANGES SINCE YOUR LAST TURN (...)`.

**Files**
- `agent/canvas/journal.ts` (new, browser-safe; imports only `model.ts` and `protocol.ts`)
- `agent/canvas/session.ts`: `journal?: string` is shown on top of every `snapshot()` in the request
- `agent/canvas/handler.ts`: `JournalSchema`, `parseJournal`, `renderJournal(journal)` → `CanvasSession({ journal })`
- `agent/canvas/prompt.ts`: rules 8 and 9 (user edits are intentional; undone = unwanted; NOT APPLIED; stale approval;
  "undo that" = reverse your own change with tools, because the approval prompt is the confirmation; references to earlier turns; honour `<memory>`)
- `src/copilot/CopilotApp.tsx`: `baselineRef`, `extrasRef` (undid, redid, rejected), `buildJournal` in the transport `body()`

**API**
```ts
export const MOVE_MIN_PX = 8, JOURNAL_MAX_ITEMS = 25;
export type JournalItem = { op: 'add'|'remove'|'change'|'member'|'move'; kind: string; id: string; label?: string; field?: string; from?: string; to?: string; with?: string };
export type Journal = { items: JournalItem[]; total: number; replaced?: boolean; undid?: string[]; redid?: string[]; rejected?: { op: string; changes: string[] }[] };
export function diffCanvas(a: CanvasState, b: CanvasState): { items: JournalItem[]; replaced: boolean };
export function buildJournal(baseline: CanvasState | undefined, current: CanvasState, extras?: { undid?; redid?; rejected? }): Journal | undefined;
export function renderJournal(j?: Journal): string | undefined;   // server; escapes all text
export const touchedIds: (j?: Journal) => Set<string>;            // used by stale-approval checks
export const dataText: (s?: string, max?: number) => string;      // one line, no quotes/tags, bounded
```

**Key code (the diff rules)**
```ts
// moves come from user PINS only (drags); engine re-layout and edge re-routing never show up
for (const [id, p] of Object.entries(b.pins ?? {})) {
  const q = a.pins?.[id]; if (q && same(q, p)) continue;
  const A = q ?? absPos(a.doc, id); const dx = p.x - A.x, dy = p.y - A.y;
  if (Math.hypot(dx, dy) < MOVE_MIN_PX) continue;              // < 8 px: noise, or a drag back
  // map doc id → element (pair member pop.pe.1 → unit pop.pe); skip children that moved with their dragged group
}
// links compare label / kind / endpoints only (never data.points)
// a removed / added group or node absorbs its contents and attached links: "removed group servers and its 2 nodes, 1 link"
```

**Client checklist**
1. Keep `baselineRef`. When the chat status goes from busy (`submitted` or `streaming`) to idle, set
   `baseline = canvasRef.current`, and reset `undid` and `redid`.
2. In `DefaultChatTransport({ body })`, send `journal = buildJournal(baseline, canvas, extras)`, then clear `extras.rejected`.
3. "Undo turn" pushes the turn label to `extras.undid`. Redo of the same label pops it again, so the two cancel out.
4. "New chat" clears the baseline. With no baseline, no journal is sent.

**Edge cases**

| Case | Handling |
|---|---|
| First turn, or a new chat | no baseline, so no section |
| Drag, then drag back | net displacement < 8 px, so nothing is reported |
| Group drag | one line per group; children that moved with it are skipped |
| Edge routing, engine re-layout of neighbours | never reported (moves come from pins only; links compare semantics only) |
| Label, model, role, sublabel, count, link kind/label/endpoints, group tone/label, panel rows, flow hops | `changed <kind> <id>: <field> "a" → "b"` |
| Membership | `moved node X from group A to B` |
| User undid an agent turn | `The user UNDID your earlier change(s) ("label")`, plus the resulting diff |
| Stop or abort mid-turn | baseline = state at abort, so agent patches already applied are not reported as user changes |
| Diagram replaced or regenerated, or more than 25 items | one line with counts: "the snapshot below is authoritative" |
| Prompt injection in labels | `dataText`: one line; `"` and backtick become `'`; `<` and `>` become `‹` and `›`; length ≤ 60. The text is then wrapped by the existing `<canvas>` tag escaping. The server re-validates the shape with zod (≤ 200 items, ≤ 200 chars per string). |

**Tests** (`agent/canvas/conversation.test.ts`): `journal: *` (6 tests), `handler: invalid journal`, UI smoke `scripts/ui-smoke-copilot.ts`.

---

## B. Concurrency during a turn

**Purpose.** The user and the agent never edit the same document version at the same time, and approved destructive
actions never run on ids the user already changed.

**1. Lock (UI).** While `status` is `submitted` or `streaming`, React Flow gets `nodesDraggable={false}` and
`deleteKeyCode={null}`. Rename, undo/redo, sample switch and new chat are disabled, and a banner "copilot is editing…
canvas locked [Stop]" is shown. While the chat waits for an approval, the status is `ready`, so the canvas is unlocked.

**2. Doc versions (optimistic concurrency).**
```ts
// protocol.ts
export function applyPatchChecked(s: CanvasState, p: CanvasPatch): { state: CanvasState; applied: boolean } {
  if (p.baseVersion !== undefined && p.baseVersion !== (s.version ?? '')) return { state: s, applied: false };
  return { state: applyPatch(s, p), applied: true };   // applyPatch sets state.version = p.version
}
export const userVersion = () => `u${Date.now().toString(36)}${random4}`;   // every user edit
// session.ts write(): patch.baseVersion = before.version ?? ''; patch.version = `a${reqId}.${rev+1}`
```
Server patch versions (`a<request>.<n>`) and user versions (`u…`) never collide. Once one patch is rejected, the rest of
that request's chain is rejected too, because each patch's `baseVersion` is the previous patch's version. Rejected
patches show in the chat ("Not applied …") and are sent to the model in the next journal as `NOT APPLIED`.

**3. Stale approvals.** On an approval continuation, the handler collects the approved `toolCallId`s from the last
assistant message (`approvedCalls`). The session gets `approved`, `touched = touchedIds(journal)` and `userChanged`.
Approval-gated tools (`remove_elements`, `update_nodes`, `move_nodes`, `tidy_layout`, `generate_diagram`) call
`session.staleApproval(toolCallId, ids)` first:
```ts
if (!approved.has(toolCallId)) return;                       // normal (non-approved) calls: unchanged behaviour
if (!ids) return userChanged ? 'Not done: … stale' : undefined;               // whole-canvas tools
missing = ids not in the current model; changed = ids ∩ touched;
if (missing || changed) return { ok: false, stale: true, error: 'Not done: since the approval was requested the user already removed X / changed Y. Nothing was changed (stale approval)…' };
```

**4. Serialised writes.** Gemini may issue several write tools in parallel in one step. `CanvasSession.write` queues
them, so each draft starts from the latest committed state:
```ts
async write(op, fn, o = {}) {
  const run = this.queue.then(() => this.writeNow(op, fn, o));
  this.queue = run.then(() => undefined, () => undefined); return run;
}
```
Without the queue, two drafts of the same base overwrite each other on the server (a lost update). With versions, the
second patch is then rejected on the client. This was found live in conversation B03.

**5. Undo per turn.** An undo entry opens on the first applied patch of a request and closes when the request ends.
An approval continuation therefore gets its own entry. Rejected patches never open an entry. An aborted turn keeps an
entry for the patches it did apply.

**Files**: `src/copilot/protocol.ts`, `agent/canvas/session.ts`, `agent/canvas/tools.ts` (`stale()` wrapper,
`ToolDeps.staleApprovals`), `agent/canvas/handler.ts` (`approvedCalls`), `src/copilot/CopilotApp.tsx`.

**Porting checklist**
1. Add `version` to the document state, and set a new `userVersion()` on every user edit (drag, delete, rename, undo,
   redo, load).
2. On the server, stamp `baseVersion` and `version` on each patch, and set the new version on the server's working copy.
3. On the client, replace `applyPatch` with `applyPatchChecked`, and record rejected patches for the UI and the next journal.
4. Wrap each approval-gated tool's `execute(input, { toolCallId })` with the stale check.
5. Lock the editor while busy, and unlock it during approval waits.

**Tests**: `versions: …`, `stale approval: …` (removed, renamed, unchanged, and flag off) and `session: parallel writes …`, plus live conversation B07, A13, B13 and B03.

---

## C. Long-conversation context management

**Purpose.** Replace the hard stop at 60 messages. The prompt stays bounded however long the chat gets, while the model
still remembers early preferences ("always use 7280R3 at the edge").

**1. Pruning** (`context.ts` `pruneHistory`, run in `prepareStep`, idempotent):
```ts
const starts = indices of role === 'user';                      // turn starts
const cut = starts.length > K + 1 ? starts[starts.length - 1 - K] : 0;   // keep K turns + the current one verbatim
const older = pruneMessages({ messages: messages.slice(0, cut), reasoning: 'all', toolCalls: 'all', emptyMessages: 'remove' });
return [...older, ...messages.slice(cut)];
```
The cut is always at a user message, and `toolCalls: 'all'` drops every call, result and approval part of the older
slice. Calls and results therefore always go together, and no orphans are left. User text and the assistant's final
text (which lists changes with ids) stay. The current turn is never touched. It holds pending approvals and the Gemini 3
thought signatures, which ride on `providerOptions.google.thoughtSignature` (see `@ai-sdk/google`
`convert-to-google-messages.ts`). Gemini validates them for the current turn. If one is missing, the provider injects
`skip_thought_signature_validator` and warns.

**2. Rolling memory** (`context.ts` `planContext`, `summarise`, `injectMemory`; `handler.ts`):
- The server stays stateless. The client sends `memory: { text, upTo, turns }` back, and the server drops UI messages
  before `upTo`.
- `planContext` estimates the history as chars/4. Pruned turns count text only. The estimate is calibrated with the
  previous answer's metadata, `promptTokens / (estOverhead + estHistory)`, clamped to [0.5, 2]. If the history is over
  `historyBudget` and has more than K+1 turns, everything before the last K turns is summarised. Covered turns are
  merged into the existing memory with the fast model (`gemini-3.5-flash-lite`, ≤ 700 output tokens, 30 s timeout,
  stored as ≤ 1,600 chars). The result goes out as `data-memory`.
- Memory is recomputed only when the budget is exceeded again, and then the covered range only grows. A request that
  stays under budget makes no summary call.
- Placement: `<memory>…</memory>` is the first text part of the FIRST remaining user message. The system prompt and
  tools stay byte-identical across turns and memory versions, so they stay cacheable.
- If the summary fails, the error is logged and the turn continues with pruning. Memory from the client is ignored when
  it is invalid (too long, unknown `upTo`, or `upTo` after the current turn).

```ts
// agent.ts prepareStep (every step; each transform is idempotent)
let ms = o.keepTurns ? pruneHistory(messages, o.keepTurns) : messages;
ms = injectMemory(ms, o.memory);
const next = injectSnapshot(ms, s.snapshot()) ?? (ms !== messages ? ms : undefined);
```

**3. Persistence (client).** `localStorage['copilot.chat.v1'] = { sample, messages, memory, canvas, baseline }` is
saved when a request ends and 400 ms after idle edits. Messages keep `providerMetadata` (thought signatures). "New chat"
clears messages, memory, baseline and undo, and keeps the canvas.

**API**
```ts
export function pruneHistory(messages: ModelMessage[], keepTurns: number): ModelMessage[];
export function injectMemory(messages: ModelMessage[], memory?: string): ModelMessage[];
export function planContext(ui: UIMessage[], mem: ChatMemory | undefined, f: { keepTurns; historyBudget; prune; memory }): { history; memory?; summarize?: { covered; upTo; turns }; estHistory };
export function summarise(model: LanguageModel, prev: string | undefined, turns: UIMessage[], o?): Promise<string>;
export function validMemory(mem: unknown, ui: UIMessage[]): ChatMemory | undefined;
export function calibration(ui: UIMessage[]): number;
// createCanvasAgent({ ..., keepTurns?, memory?, stats? })   HandlerOpts: { features?, summarise? }
```

**Porting checklist**
1. In `prepareStep`: prune, then inject memory into the first user message, then inject the per-step context (the
   snapshot) into the last user message.
2. In the handler, before the agent runs: `planContext` → optional `summarise` → `writer.write({ type: 'data-memory', transient: true })`
   → slice the UI messages from `memory.upTo`.
3. Return `messageMetadata` on `finish` with the measured first-step input tokens.
4. On the client, store `data-memory`, send it back in `body()`, and persist it with the chat.
5. Lower the hard message cap to a safety net only.

**Tests**: `pruning: …` (pairs balanced; last K turns and the current turn byte-identical; idempotent), `memory: …`
(placement and identical system prefix, no re-summary under budget, metadata), `memory: summary failure falls back …`,
`memory injection is idempotent`. Live: conversations A and B in `scripts/live-conv.ts`.

---

## Other changes made alongside

- `session.ts`: the rollback message no longer suggests `tidy_layout`. It now says "try another side / anchor / group;
  do not run tidy_layout unless the user asked". Live r5 S11 showed the model following the old hint into an
  unrequested tidy.
- `handler.ts`: `LIMITS.messages` went from 60 to 400 (safety net only).
- Scripts: `scripts/live-conv.ts` (multi-turn live harness that plays the client, with `--mock` and `--upto`),
  `scripts/ui-smoke-copilot.ts` (Playwright, mock mode), and `runs/live/totals.mjs`, which now includes `r4`, `r5`,
  `r5b`, `conv/c1` and `conv/c2`.

## Verification summary

- Offline: `npm run test:agent` 44/44, `tsc -b` clean, lint has no new warnings, UI smoke 9/9.
- Live 17-turn regression: 17/17 (r4: +2.9 % input tokens per turn; final code r5 + r5b: 17/17, +0.7 %).
- Live conversations: A 21/21. B 15/17, then both failures fixed (serialised writes; "undo that" rule) and B01–B05
  re-run 5/5.
- Details: `runs/live/REPORT.md` §4.


---

# D. Editing quality (round 9, 2026-12-09): porting guide

**Evidence:**
- `knowledge/35-agentic-editing.md` and ADR 0003.
- On a hard 21-task edit bench with collateral checks, the copilot went from 81 % to 100 %, with cheaper runs (64 vs 94
  model calls).
- The old 17-turn live suite still passes 17/17.

| Piece | Flag (`DIAGRAM_COPILOT_X`, default `tools2,consist,turnlog,seq`) | Files |
|---|---|---|
| Missing tools: `set_flow`, `edit_panel_row`, `update_nodes.redundant` | `tools2` | `ops.ts` (`setFlow`, `editPanelRow`, `redundant` in `updateNodes`), `tools.ts` |
| Consistency feedback (`newIssues` in write results) | `consist` | `session.ts` (`consistencyDelta`) |
| Turn log on top of the snapshot | `turnlog` | `session.ts` (`done`, `snapshot()`) |
| One write per step for dependent edits + `nowOnCanvas` echo | `seq` | `prompt.ts`, `session.ts` (`echo`) |
| Experiments, off by default: checklist + verify / richer snapshot / fewer tools / raw IR + batch tool | `plan` / `snap2` / `lean` / `irops` | `prompt.ts`, `model.ts`, `tools.ts`, `ops.ts` (`applyIrOpsDraft`) |

Flag parsing:
- `xflags()` / `xon()` in `config.ts`, browser-safe (`model.ts` imports it).
- `none` = no flags.
- `default,plan` = defaults plus `plan`.

## Porting checklist

1. Copy `config.ts` (`DEFAULT_X`, `xflags`, `xon`).
2. In `ops.ts`, add `setFlow` and `editPanelRow`, and the `redundant` field in `updateNodes` (`sp.kind = 'pair'` /
   back to `dev` or `svc`).
3. In `tools.ts`, register `set_flow` and `edit_panel_row` when `xon('tools2')`, and add `redundant` to the
   `update_nodes` schema.
4. In `session.ts` `writeNow`, after commit:
   - `this.done.push(...changes)`;
   - `newIssues = consistencyDelta(before model and IR, after model and IR)`;
   - `nowOnCanvas = echo(...)`.

   `snapshot()` puts the turn log first.
5. In `prompt.ts`, add the "Dependent edits" and "After each write" sections, guarded by their flags.
6. Verify:
   - `npm run -s test:agent`;
   - `npx tsx --env-file=.env scripts/live-copilot.ts --tag <t>` (17/17);
   - `npx tsx --env-file=.env scripts/r9/edit-bench.ts --concept default` (21/21).

## Edge cases

- `consistencyDelta` reports only what got **worse** in this write; issues that already existed stay silent.
- The turn log resets per request. An approval continuation is a new request, so its snapshot carries no log. Approved
  calls are already guarded by stale-approval checks.
- `edit_panel_row` needs a **unique** match. Otherwise it lists the panel's rows so the model can retry.

---

# E. Making room on plain canvases (round 10, 2026-12-09): porting guide

**Evidence:**
- `knowledge/36-making-room.md`, ADR 0004.
- Operator instructions: `MAKING-ROOM.md`.
- Blind judges: sweep ≈ 6.8 vs push 5.2 vs tidy 4.0; a full LLM re-layout 6.5–7.0.

| Piece | Files |
|---|---|
| `space.mode` (`DIAGRAM_SPACE`: sweep (default), push, raw), `sweep()`, `makeRoom()`, `shrinkToContent()`, `place(..., { insert })` | `src/copilot/geometry.ts` |
| New devices, pair twins and new groups are inserted where asked (`insert: true`); every grow path calls `makeRoom`; empty groups start at one device slot; `extend_site` puts the copy at the group gap | `agent/canvas/ops.ts` |
| Plain-canvas `update_nodes redundant=true` really adds a pair: a twin `<id>b`, the same links, an MLAG link (it was a no-op that reported success) | `agent/canvas/ops.ts` |
| Write results list `shifted` groups (relative moves above 8 px) | `agent/canvas/session.ts` |
| Prompt: "room is made by code; do not move groups or tidy to make room; mention big shifted groups" | `agent/canvas/prompt.ts` |
| Bench: tight canvases, cases, metrics, code arms, LLM CLI, report | `scripts/r10/*` |

## Edge cases

- **A blocker left of or above the new box:** the new box and everything after it move right or down; the top-left
  never moves.
- **Annotations, `move_nodes` and engine (Tier Rails) docs:** still slide to a free spot. Engine docs are laid out by
  the engine, and user pins are respected.
- **The gates stay the backstop.** A sweep that still overlaps rolls back with a hint; nothing tidies automatically.

---

# F. Giving room back after edits (round 11, 2026-12-09): porting guide

**Evidence:**
- `knowledge/37-hybrid-room.md`, ADR 0005.
- Over a series of 7 edits: sweep plus compaction ≈ 7.1, guarded LLM polish ≈ 7.1, sweep alone ≈ 5.3, free LLM
  re-layout at the end 5.75.

| Piece | Files |
|---|---|
| `compactAfter(before, doc, touched)` runs in `settle()` (plain docs, sweep mode); `compaction.on` (`DIAGRAM_COMPACT=off` disables it) | `src/copilot/geometry.ts` |
| `place()` inside a group clamps the start to the padding (a wider box centred under a narrower anchor shifted the group to x = −4) | `src/copilot/geometry.ts` |
| Test: a removal shrinks its group, other rows and columns stay | `agent/canvas/canvas.test.ts` |
| Bench: series, code compaction arms, guarded-polish CLI (`guard`, `canvasText`), report | `scripts/r11/*` |

## Edge cases

- **The user's own white space:** a band never closes below its width before the edit.
- **A user-enlarged group:** it keeps the slack it had before the edit.
- **Gaps that sweep opens in other rows:** they stay, because only bands across the whole sibling set close. This is
  the one thing a (guarded) LLM polish did better.
