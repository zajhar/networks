# ADR 0003: Canvas copilot editing defaults: missing tools, consistency feedback, turn log, sequential dependent writes

- **Status:** Accepted (2026-12-09)
- **Scope:** canvas copilot (`app/agent/canvas/`)
- **Evidence:** `knowledge/35-agentic-editing.md`, `runs/r9/`

## Context

The copilot passed its 17-turn suite, but a harder bench of 21 compound edits, checked structurally and with
collateral checks, showed 81 % for the existing copilot. The failures came from four causes:
- **Missing capabilities:** no flow tool, no BoM row edit, no single ↔ pair switch.
- **Silent side effects:** nodes left unlinked after a removal.
- **A non-idempotent loop:** "double X" applied repeatedly, because the refreshed snapshot sits next to the request.
- **Dependent parallel writes that undo each other:** a swap planned as two parallel moves.

The user's hypotheses were tested as well:
- simpler is better (fewer tools, raw IR with one batch tool, one call without an agent);
- bulk is better.

## Decision

Default `DEFAULT_X = tools2, consist, turnlog, seq` (`config.ts`).

| Flag | What it adds |
|---|---|
| `tools2` | `set_flow`, `edit_panel_row`, `update_nodes.redundant` |
| `consist` | `newIssues` in every write result: broken flow hops, nodes left unlinked, risks without an anchor, BoM drift, removed meshes or flows |
| `turnlog` | "ALREADY DONE IN THIS TURN" on top of the snapshot |
| `seq` | One write per step for dependent edits, plus a `nowOnCanvas` echo |

`DIAGRAM_COPILOT_X=none` restores the previous copilot. `plan`, `snap2`, `lean` and `irops` stay as opt-in experiments.

## What paid off

| Variant | Edit bench | $ per run | Model calls |
|---|---|---|---|
| Previous copilot | 34/42 (81 %) | 0.65 | 94 |
| tools2 alone | 38/42 (90 %) | 0.44 | 75 |
| tools2 + consist + turnlog | 61/63 (97 %) | 0.39 | 65 |
| **+ seq (the new default)** | **42/42 + 21/21 (100 %)** | **0.39–0.40** | **64–66** |
| + plan | 62/63 (98 %) | 0.42 | 66 |

Questions about the diagram: 1.96–2.00 of 2 in every variant. The questions were too easy to separate the concepts.

The old live suite with the new default passed 17/17.

## What did not pay off

| Variant | Edit bench | Why |
|---|---|---|
| Fewer tools (`lean`) | 74 % | Cheaper, but loses capabilities. |
| Raw IR + one batch edit tool (`irops`) | 62 %, 1.5× the cost | One bad op rejects the whole batch; the model writes syntax instead of intent. |
| One call, no agent (Flash / Pro) | 16 % / 2 of 10 completed (11 of 21 timed out) | Malformed ops and 240 s timeouts. |
| More thinking (`think`) | 79 %, 2× the tokens | Same walls as the previous copilot. |
| Gemini Pro as copilot | 76 %, 2× the cost | Same walls; lowest question score. |
| Any single concept alone | 79–90 % | They pay off only together: tools2 exposed the doubling loop that turnlog fixes. |
| Richer snapshot (`snap2`) | 79 % | No gain on this bench. Kept opt-in for mirrored-site placement. |

**Lesson:** the agent does not get lost in the number of tools. It gets lost when:
- a needed tool is missing, so it improvises workarounds;
- it cannot see the effects of its own writes.

## Consequences

**Positive:**
- Compound edits are correct.
- The BoM and flows can be fixed in place.
- Removals report their side effects.
- Runs are cheaper and faster.

**Negative:**
- 2 more tools (20 total).
- Write results are longer.
- `consist` runs `lintsOf` twice per write (compile cost, about 50–150 ms on P2).

**Known gaps:**
- Screen-relative placement in mirrored sites (`snap2` addresses it; not benchmarked).
- The question bench needs harder questions.
- The one-call `editDiagram` path times out on Pro under load. Raise `TIMEOUTS.ops` or move it to Flash if it is kept.

## Production readiness

| Criterion | State |
|---|---|
| Unit tests | ✅ 51/51 |
| Typecheck | ✅ app (`tsc -b`) and agent tsconfig are clean |
| Live regression | ✅ 17/17 (old suite), 21/21 (new bench) |
| Rollback | ✅ `DIAGRAM_COPILOT_X=none` |
| Evidence | ⚠️ Bench written in the same round; 2–3 runs; Flash only |

**Verdict: ready as the default.**
