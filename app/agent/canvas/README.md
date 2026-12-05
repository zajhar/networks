# Canvas copilot (`app/agent/canvas/`)

A conversational agent that works on the diagram open on the canvas, like the assistants in Figma or tldraw. It
answers questions about the diagram (SPOF, flows, BoM consistency) without changing anything, makes small edits
(nodes, links, notes, groups, moves, arrangement), and runs bigger actions (generate, tidy, extend a site). It is
built on AI SDK 7 (`ToolLoopAgent`) and Gemini, through either the Developer API (`@ai-sdk/google`) or Vertex AI
(`@ai-sdk/google-vertex`). Model ids, provider selection, env and telemetry come from `../model.ts`.

**Status: verified live on `gemini-3.8-flash` (Developer API, 2026-12-05).** A 15-scenario suite (17 turns) runs
headless through the real handler with `scripts/live-copilot.ts`. The final run passed 17/17 turns: questions,
node/link/annotation/group edits, `extend_site`, a removal with approval (deny and approve), an ambiguous request and
two prompt injections. It averaged 1–9 s per turn. The first run passed 16/17 and found a `create_group` placement bug
and a SKU-on-appliance prompt gap, both fixed. Transcripts and screenshots are in `runs/live/copilot/`, and the
summary is in `runs/live/REPORT.md`.

## Architecture

```
browser (src/copilot/CopilotApp.tsx, ?copilot)                    server (agent/canvas/handler.ts)
  owns CanvasState {doc, ir?, pins?}                                 POST /api/chat
  useChat + DefaultChatTransport  ── messages + canvas ──────────▶  CanvasSession(copy of the canvas)
       body: canvas, selection, viewport, mock                         ToolLoopAgent(tools, toolApproval, isStepCount(12))
  onData('data-canvas') ◀── transient patch after each write ─────    prepareStep: inject text snapshot
  applyPatch → state; undo/redo per turn                               each write tool: op → gates → commit | rollback
  drag stop → dragPin (+ renderIR | settle)                         createUIMessageStream + writer.merge(createAgentUIStream)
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
- **Input limits** (`handler.ts` `LIMITS`): 6 MB body (413), ≤60 messages, ≤4,000 chars in the user turn, node/edge/IR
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

1. **Live sample is small.** 15 scenarios, one run each (plus re-runs). Wrong-tool rate is 0 and no unrequested change
   happened in 17 turns. A larger conversation set and multi-turn chats (history > 1 turn) are still to do.
2. Thinking `low` and `isStepCount(12)` hold up live: at most 4 steps and ≤1k thinking tokens per turn.
3. Approvals are signed only when `DIAGRAM_APPROVAL_SECRET` is set. The handler warns when it is unset.
4. Plain-doc placement is heuristic. Rows are inferred from y centres (±24 px). `arrange_groups` on plain docs moves
   whole boxes and re-routes, but does not re-flow other groups.
5. Engine docs: a new top-level group needs at least one member, because the engine does not render empty sites.
   A user drag that creates overlaps is kept as the user's choice, and the gates then report it.
6. Undo/redo is per turn and client-side only. Chat history and canvas are not persisted. Persisted chats must keep
   part `providerMetadata`, because Gemini 3+ requires thought signatures on continuations (verified on the approval
   continuation).
7. `tidy_layout compose=true` and `generate_diagram` were not exercised in the live suite. The pipeline itself was
   run live separately.
8. Implicit caching: about 23% of copilot input tokens were served from cache in the final run (system prompt + tools
   ≈ 5k tokens, above the 4,096 minimum).
