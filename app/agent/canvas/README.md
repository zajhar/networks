# Canvas copilot (`app/agent/canvas/`)

A conversational agent that works on the diagram open on the canvas, like the assistants in Figma or tldraw. It
answers questions about the diagram (SPOF, flows, BoM consistency) without changing anything, makes small edits
(nodes, links, notes, groups, moves, arrangement), and runs bigger actions (generate, tidy, extend a site). It is
built on AI SDK 7 (`ToolLoopAgent`) and Gemini, through either the Developer API (`@ai-sdk/google`) or Vertex AI
(`@ai-sdk/google-vertex`). Model ids, provider selection, env and telemetry come from `../model.ts`.

**Multi-turn (2026-12-05):** change journal, doc versions + stale-approval checks, pruning and rolling memory are on
(flags in `config.ts`). Live: the 17-turn suite stayed 17/17 (+0.7–2.9 % tokens/turn). Two new 17–21-turn
conversations (`scripts/live-conv.ts`) passed after two fixes; see `runs/live/REPORT.md` §4 and `CHANGES.md`.

**Status: verified live on `gemini-3.8-flash` (Developer API, 2026-12-05).** A 15-scenario suite (17 turns) runs
headless through the real handler with `scripts/live-copilot.ts`. The final run passed 17/17 turns: questions,
node/link/annotation/group edits, `extend_site`, a removal with approval (deny and approve), an ambiguous request and
two prompt injections. It averaged 1–9 s per turn. The first run passed 16/17 and found a `create_group` placement bug
and a SKU-on-appliance prompt gap, both fixed. Transcripts and screenshots are in `runs/live/copilot/`, and the
summary is in `runs/live/REPORT.md`.

## Architecture

```
browser (src/copilot/CopilotApp.tsx, ?copilot)                    server (agent/canvas/handler.ts)
  owns CanvasState {doc, ir?, pins?, version}                       POST /api/chat
  useChat + DefaultChatTransport  ── messages + canvas ──────────▶  CanvasSession(copy of the canvas, journal text)
       body: canvas, selection, viewport, journal, memory              planContext: drop memory-covered turns, maybe summarise
  onData('data-canvas') ◀── transient patch (baseVersion) ───────    ToolLoopAgent(tools, toolApproval, isStepCount(12))
  onData('data-memory') ◀── transient memory when it grew ───────    prepareStep: prune → memory → snapshot (+journal)
  applyPatchChecked → state; undo/redo per request                     each write tool: op → gates → commit | rollback
  drag stop → dragPin (+ renderIR | settle); locked while busy      finish metadata: measured prompt tokens
  localStorage: chat + memory + canvas + baseline
```

| File | Role |
|---|---|
| `src/copilot/protocol.ts` | wire types (`CanvasState`, `CanvasPatch`, `CanvasChatBody`), `diffState`, `applyPatch`, `dragPin` (browser-safe) |
| `src/copilot/geometry.ts` | relational placement (`place`), container growth (`fitContainers`), sibling separation, edge re-routing, gates |
| `src/copilot/irdoc.ts` | `renderIR(dsl, pins)`: engine compile with user pins (`mergeDelta` + override), carries `ann.*` overlays |
| `model.ts` | canvas model (IR units / plain groups, rows, links, flows, panels) + text snapshot + token estimate |
| `irtext.ts` | line-level editor for Tier Rails IR text (insert/move/remove items, rewrite refs, clones, meshes) |
| `ops.ts` | the edit operations, one per write tool, for both IR docs and plain docs |
| `reads.ts` | read tools: find, get, trace path, design check (SPOF, BoM), layout report |
| `session.ts` | `CanvasSession.write`: run op on a draft → hard lints + gates → commit and emit patch, or roll back |
| `tools.ts` | AI SDK `tool()` definitions (flat zod schemas) + `approvalPolicy` |
| `prompt.ts` | static system prompt (role, mental model, answer vs edit, rules, device-family table) |
| `agent.ts` | `createCanvasAgent` (`ToolLoopAgent`), snapshot injection, copilot model/env |
| `handler.ts` | `handleCanvasChat(Request) → Response` (Next.js / Vercel ready) and `canvasChatStream` |
| `mock.ts` | scripted `MockLanguageModelV4` copilot for demos and tests |
| `journal.ts` | change journal: diff baseline → current canvas (browser-safe), validation-friendly wire shape, escaped rendering |
| `context.ts` | turn-based pruning, rolling memory (plan, summarise, inject), history estimate calibrated by usage |
| `config.ts` | feature flags (`DIAGRAM_COPILOT_JOURNAL / STALE_APPROVALS / PRUNE / MEMORY / KEEP_TURNS / HISTORY_BUDGET`) |
| `CHANGES.md` | changelog + porting guide for the conversation features |

Two document kinds:
- **Engine doc** (has `ir`): edits change the IR text and the engine recompiles. Generated diagrams are this kind.
  User drags are stored as **pins** (absolute top-left) and applied through the engine's `mergeDelta` + override,
  so the router routes around them. Free text and notes added by the copilot are `ann.*` overlay nodes that survive
  recompiles.
- **Plain doc** (React Flow JSON only, for example a hand-drawn canvas or a saved output in `public/out`): rows
  are inferred from positions, and edits use code placement and the code router (`geometry.ts`).

## Tools

All schemas are flat objects of strings, numbers, booleans and string enums/arrays. Vertex tool calling uses an
OpenAPI subset, so there are no unions and no records. Every write tool is one atomic `session.write` and returns
`{ok, changes[], created[], warnings[], gates}`, or `{ok:false, error}` with guidance (unknown ids come with "did
you mean").

| Tool | Input (main fields) | Approval |
|---|---|---|
| `find_elements` | query, kind, group, limit | |
| `get_element` | id (links, flows, risks, catalog facts) | |
| `trace_path` | from, to | |
| `check_design` | — (SPOF articulation points, BoM vs drawn, unlinked, lints, gates) | |
| `layout_report` | — (text + ASCII map) | |
| `add_node` | label, model, role, redundant, count, sublabel, badges, group, row, anchor, side | |
| `update_nodes` | ids[], label, model, role, sublabel, badges, count, redundant | > 5 ids |
| `add_link` / `update_link` | from, to, kind, label / id, label, kind, from, to | |
| `add_annotation` | kind (text, note, panel_row), text, title, panel, cells[], anchor, side | |
| `create_group` / `update_group` | label, members[], parent, anchor, side / id, label, tone | |
| `move_nodes` | ids[], group, row, anchor, side (into or out of a group, or reorder in a row) | > 5 ids |
| `arrange_groups` | group, relation (left_of, right_of, above, below, swap, same_row), target | |
| `remove_elements` | ids[], reason | always |
| `tidy_layout` | scope, resetPins, compose | when it would discard pins |
| `generate_diagram` | prompt (runs `../pipeline.ts`) | when the canvas is not empty |
| `extend_site` | source, label, copyExternalLinks ("add a third PoP like PoP 1") | |
| `set_flow` (R9) | id?, label, hops[] (create or replace a flow; hop gaps reported) | |
| `edit_panel_row` (R9) | panel, match, action (replace, remove), cells / text | |
| `update_nodes.redundant` (R9) | true = pair, false = single | |

**Editing defaults (round 9, ADR 0003, `knowledge/35-agentic-editing.md`).** `DIAGRAM_COPILOT_X` holds a list of flags.
Unset, it is `tools2,consist,turnlog,seq`; `none` gives the copilot before round 9.
- **`tools2`:** the 3 tools above.
- **`consist`:** write results carry `newIssues`: broken flow hops, nodes left unlinked, risks without an anchor, BoM
  drift.
- **`turnlog`:** the snapshot starts with "ALREADY DONE IN THIS TURN", which stops "double X" from repeating.
- **`seq`:** one write per step for dependent edits, and write results carry `nowOnCanvas`.

Opt-in experiments: `plan`, `snap2`, `lean`, `irops`. Hard bench: `npx tsx --env-file=.env scripts/r9/edit-bench.ts
--concept <name> [--x flags]`.

## Context strategy

- The **system prompt is static** (`prompt.ts`): identical bytes for every request with the same knowledge pack, so
  Vertex implicit caching can reuse it. It reuses `buildFamilyTable` from `../knowledge.ts`, so the catalog is
  injected and not looked up through a tool (R2).
- **The canvas goes in as text, not as a screenshot or raw React Flow JSON.** `prepareStep` puts a `<canvas>`
  snapshot at the start of the latest user message. It is refreshed in place after each write, and older messages
  carry none. The snapshot lists groups → rows → nodes, link ids, flows, panels, annotations, selection, viewport
  and problems. It has no coordinates.
- **Big diagrams are bounded.** Above 60 nodes, groups outside the selection and viewport collapse to one line
  ("9 nodes (collapsed; find_elements group=gdn)"), and links are capped at 50. The 121-device test diagram
  snapshots to under 1k tokens.
- Ids are stable and readable: IR ids (`pop.pe`, `mesh:pop:spine-leaf`, `a--b`) on engine docs, and doc ids on
  plain docs. A pair member (`pop.pe.1`) resolves to its unit.

### Multi-turn context (details and porting steps in [`CHANGES.md`](CHANGES.md))

Prompt order for every step:

```
system (static, byte-identical) + 18 tool declarations          ← implicit-cache prefix
[pruned older turns: user text + assistant final text]           ← first user message starts with <memory>…</memory>
[last K=3 turns verbatim: tool calls/results, signatures]
[current turn: <canvas>CHANGES SINCE YOUR LAST TURN … + snapshot</canvas> user text, tool loop / approvals]
```

- **Change journal (push).** The client diffs the canvas from the moment the agent last saw it (`baseline`) to now and
  sends the diff. The server renders it on top of the snapshot. The prompt says the user's edits are intentional: never
  revert or tidy them away, and dragged positions are pinned (code keeps them anyway). There is no `get_recent_changes`
  tool, because the push section was enough live.
- **Pruning.** Turns older than the last `K` (3) keep only the user text and the assistant's final text (`pruneMessages`
  over whole turns, so tool calls and results go together). The current turn is never pruned: it has the pending approvals
  and the Gemini 3 thought signatures, which are validated only for the current turn.
- **Rolling memory.** When the calibrated history estimate exceeds `DIAGRAM_COPILOT_HISTORY_BUDGET` (3,000 tokens), all
  turns before the last K are merged into a ≤ 1,600-character memory by the fast model (`gemini-3.5-flash-lite`). The
  memory is returned as a `data-memory` part, kept by the client and sent back. The server stays stateless. The memory
  only grows when the budget is exceeded again. If the summary fails, pruning still applies.
- **Budget from usage.** Each answer's metadata carries the measured first-step input tokens. The next request uses them
  to calibrate its chars/4 estimate. The 400-message cap is only a safety net.
- **Concurrency.** The canvas is locked while a request runs (not while waiting for an approval). Patches carry
  `baseVersion` and the client applies them only on that version. Rejected patches show in the chat and go to the model
  as NOT APPLIED. Approved tools re-check their ids against the current canvas and the journal, and a stale approval is
  a no-op.

### Edge cases

| Case | Behaviour | Test |
|---|---|---|
| First turn / new chat | no journal section | `journal: no baseline` |
| Drag, then drag back; moves < 8 px | nothing reported | `journal: drag then drag back` |
| Group drag | one "dragged group X right 200px" line; children that moved with it are not listed | same |
| Engine re-layout, edge re-routing | never reported (moves come only from user pins) | `journal: engine doc drag` |
| Rename / model / role / link speed or kind / membership | `changed <id>: field "a" → "b"`, `moved node X from group A to B` | `journal: renames …` |
| Remove / add a group or node | one line, with absorbed contents and attached links | same |
| User undid an agent turn | "The user UNDID your earlier change(s) (…)" plus the resulting diff; undo + redo cancel out | `journal: undo …`; live A08, B10 |
| Stop / abort mid-turn | baseline = state at abort: applied agent patches are not user changes; the partial turn keeps its undo entry | `journal: … abort …` |
| Regenerated / replaced diagram, > 25 items | one-line summary + "the snapshot below is authoritative" | `journal: label text is data …` |
| Injection in labels | quoted, one line, no `<>"`, ≤ 60 chars, inside the escaped `<canvas>` block; zod-validated wire shape | same + `handler: invalid journal` |
| User edits during a turn | version mismatch: patch (and the rest of its chain) rejected, shown in the chat, reported next turn as NOT APPLIED | `versions: …`; live A13–A14, B13–B14 |
| Approved removal of an element the user already removed or changed | `{ok:false, stale:true}`, no patch, the model tells the user | `stale approval: …`; live B07 |
| Long chat | pruned turns + memory; history bounded; early preference recalled | `pruning: …`, `memory: …`; live A20–A21, B16–B17 |
| Summary call fails | warning in the log; turn continues with pruning | `memory: summary failure …` |
| Forged / oversized memory from the client | ignored (≤ 1,800 chars; `upTo` must be a user message id before the current turn) | same |

## Guardrails (and the evidence behind them)

| Guardrail | Evidence |
|---|---|
| Tool loop is bounded (`isStepCount(12)`), driven by the user turn. There is no score to optimise and no self-critique loop. | free-running loops that optimise a lint or score deleted content (R1–R3; `knowledge/31-RECIPE.md` "Do NOT build"; `30` §5) |
| The LLM never outputs coordinates or routes. It names an anchor + side, group or row, and code places (≥ 24 px gaps, groups grow, siblings move apart) and routes. | LLM pixels / routing lost to code; 4–7 links through boxes (`30` §6) |
| Edits go through IR ops on engine docs, never through raw React Flow JSON. | IR ops 0/82 failures, 8× cheaper than JSON edits, which introduced hard errors (`30` §8) |
| Every write is checked in code: engine hard lints (unknown refs, bad meshes) + gates (overlaps, links through boxes, out of parent, dangling). If one gets worse, the op rolls back and the model gets the reason. | recipe hard gates (`31` "Quality gates") |
| Text snapshot + on-demand read tools, not screenshots. | screenshots no better than a ~1k-token text report (`30` §7) |
| Removals, bulk edits (> 5), regenerating a non-empty canvas and discarding pins need the user's approval (AI SDK `toolApproval`). A denied tool is not retried (prompt rule). | content deletion in R1–R3 loops |
| User drags are pins and are kept through edits, recompiles and tidy (unless the user approves `resetPins`). | recipe step 7 "store user drags" |
| The client owns the state. The server edits a copy and streams patches, and undo restores the state from before the turn. | — |

## Running it

```bash
cd app
npm run dev                       # open http://localhost:5173/?copilot  (or "open in copilot" in the viewer)
npm run test:agent                # offline tests (agent/*.test.ts + agent/canvas/*.test.ts)
```

- **Mock mode** (the default in the UI checkbox, or `DIAGRAM_COPILOT_MOCK=1`, or `{mock:true}` in the body): a
  scripted `MockLanguageModelV4` reads the live session and plays fixed request shapes. These are "what's the
  SPOF?", "add a firewall next to the selected node" (3 ops), "remove …" (approval), "add a third PoP like …",
  "tidy the layout", and "generate …" (uses the replayed generator from `../fixtures/mock-models.ts`).
- **Live (Gemini Developer API)**: put `DIAGRAM_PROVIDER=google` and `GOOGLE_GENERATIVE_AI_API_KEY` in `app/.env`
  (gitignored) and start the dev server with the env loaded (`node --env-file=.env node_modules/.bin/vite`), then untick
  "mock". Headless suite: `npx tsx --env-file=.env scripts/live-copilot.ts [--tag r1] [S04 S09 ...]`.
- **Live (Vertex)**: set `GOOGLE_VERTEX_PROJECT` + `GOOGLE_VERTEX_LOCATION` and ADC (or `GOOGLE_VERTEX_API_KEY`).
- Optional: `DIAGRAM_COPILOT_MODEL` (default `gemini-3.8-flash`), `DIAGRAM_COPILOT_THINKING_LEVEL` (default `low`), and
  **`DIAGRAM_APPROVAL_SECRET`** (signs tool approvals; set it before exposing the endpoint). Without credentials, the
  server returns an error instead of pretending.
- **Input limits** (`handler.ts` `LIMITS`): 6 MB body (413), ≤400 messages (safety net; context is bounded by pruning + memory), ≤4,000 chars in the user turn, node/edge/IR
  caps, and `safeValidateUIMessages` against the tool schemas. All are checked before any model call.
- **Next.js / Vercel**: `export const POST = (req: Request) => handleCanvasChat(req);`.

## AI SDK APIs used

`ToolLoopAgent` (`instructions`, `tools`, `toolApproval`, `stopWhen: isStepCount`, `prepareStep` messages
override, `onStepEnd`, `telemetry`, `runtimeContext`), `tool` + zod `inputSchema`, `createAgentUIStream`,
`createUIMessageStream` (`writer.write` transient `data-canvas` parts, `writer.merge`),
`createUIMessageStreamResponse`, `readUIMessageStream` (tests), `MockLanguageModelV4` + `simulateReadableStream`
(`ai/test`). Client: `useChat` (`@ai-sdk/react`), `DefaultChatTransport` (dynamic `body`), `onData`,
`addToolApprovalResponse`, `sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses`.

## Unverified and deferred

1. **Live sample is small.** There are 15 single-turn scenarios plus two multi-turn conversations (21 + 17 turns), one
   run each. Conversation B was re-run only for B01–B05 after its fixes.
2. Thinking `low` and `isStepCount(12)` hold up live: at most 4 steps and ≤1k thinking tokens per turn.
3. Approvals are signed only when `DIAGRAM_APPROVAL_SECRET` is set. The handler warns when it is unset.
4. Plain-doc placement is heuristic. Rows are inferred from y centres (±24 px). `arrange_groups` on plain docs moves
   whole boxes and re-routes, but does not re-flow other groups.
5. Engine docs: a new top-level group needs at least one member, because the engine does not render empty sites.
   A user drag that creates overlaps is kept as the user's choice, and the gates then report it.
6. Undo/redo is per request and client-side only. Chat, memory, canvas and baseline persist in `localStorage` (one slot;
   "New chat" clears the conversation). Persisted messages keep part `providerMetadata` (thought signatures).
9. Manual edits in the UI: drag (both doc kinds), and delete + double-click rename on plain docs only. Engine-doc edits
   by hand would need the IR ops on the client (`ops.ts` is Node-only today).
10. Memory compaction triggered once per live conversation. Repeated growth of the covered range is tested offline only.
7. `tidy_layout compose=true` and `generate_diagram` were not exercised in the live suite. The pipeline itself was
   run live separately.
8. Implicit caching: about 23% of copilot input tokens were served from cache in the final run (system prompt + tools
   ≈ 5k tokens, above the 4,096 minimum).
