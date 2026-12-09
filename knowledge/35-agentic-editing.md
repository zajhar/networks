# 35. Round 9: agentic editing quality of the canvas copilot

**Goal:** improve how the canvas copilot (`app/agent/canvas/`, Gemini 3.8 Flash, AI SDK `ToolLoopAgent`) understands an
existing diagram and edits it: changing parts, adding and removing devices, keeping links, flows and the BoM
consistent, and editing cloned sites.

The existing 17-turn suite already passed 17/17, so this round built a harder bench. It also tested the user's
hypotheses:
- **Simpler is better:** fewer tools, a simpler flow.
- **Bulk is better:** many changes in one call.

Code:
- `app/scripts/r9/edit-bench.ts` (bench);
- flags in `app/agent/canvas/config.ts` (`DIAGRAM_COPILOT_X`);
- concepts in `tools.ts`, `ops.ts`, `session.ts`, `model.ts`, `prompt.ts`.

Data: `runs/r9/`. Decision: ADR 0003.

## 1. The bench

| What | How |
|---|---|
| Canvases | Two generated engine diagrams from round 8: P2 video platform (12 groups, 32 nodes, DC2 and PoP2 are `like=` clones) and P3 AI cluster. |
| 21 edit tasks | Change one clone only; rename in both PoPs; double a count; copy management links; insert a firewall pair between two tiers (one DC / both DCs); remove a node, a site, a node on a flow, a leaf pair; upgrade a link; add a flow; add a third DC / an APAC PoP; move into a cluster; a 2-turn add + wire; make the BoM match the drawing; swap two leaves in a mirrored DC; make CloudVision a pair; extend a flow. |
| Edit checks (code, structural) | On the final canvas model: the required effects, plus **no collateral change** (every element outside the task's allowed ids must be unchanged), no new hard lints, no overlaps or links through boxes. Approvals are auto-answered "yes". |
| 7 questions | Count switches; failure impact; unmanaged sites; BoM vs drawing; flow hops backed by links; DC1 vs DC2; checkpoint path (P3). |
| Question checks | No write during a question (code). Answers graded blind by Opus and Sonnet against a ground truth (0–2, plus a flag for any false fact). |

Model: `gemini-3.8-flash`, thinking `low`, temperature 0.2, 12 steps max.
- **Runs:** 2 runs per concept, 3 for the main combinations.
- **Cost:** about $0.4–1.0 per bench run; the whole round was about $20 of Gemini.
- **Pro runs:** `pro` and `oneshotpro` use `gemini-3.1-pro-preview`.

## 2. Concepts

| Flag | Kind | What it changes |
|---|---|---|
| base | — | Copilot before round 9 (18 tools) |
| `lean` | simpler | 10 tools; drops find/trace/layout/group/arrange/tidy/generate |
| `irops` | simplest, bulk | Snapshot = raw IR source (clones written out); ONE write tool `edit_ir` taking a batch of line ops, all or nothing |
| `oneshot` / `oneshotpro` | no agent, bulk | Production one-call edit (`pipeline.ts editDiagram`: IR + instruction → ops), on Flash / Pro |
| `snap2` | context | Snapshot shows all panel rows, marks mirrored sites, adds a management-coverage line |
| `consist` | feedback | Each write result lists `newIssues`: broken flow hops, nodes left unlinked, risks without an anchor, BoM drift, removed meshes or flows |
| `tools2` | tools | 3 missing tools: `set_flow` (add or replace a flow), `edit_panel_row` (replace or remove a BoM/risk row), `update_nodes.redundant` (single ↔ pair) |
| `seq` | loop | Prompt: dependent edits get one write per step. Each write result echoes the touched groups' rows (`nowOnCanvas`) |
| `plan` | loop | Prompt: checklist with side effects before writing, verification against the snapshot after |
| `think` | model | Thinking `medium` |
| `turnlog` | context | Snapshot starts with "ALREADY DONE IN THIS TURN … never apply again" |
| `pro` | model | Gemini 3.1 Pro as the copilot |

## 3. Results

### Edit tasks (structural, collateral-checked)

| concept | runs | edit pass | per run | tokens in / out per run | model calls | time per run | est. $ per run |
|---|---|---|---|---|---|---|---|
| base | 2 | **34/42 (81%)** | 17, 17 | 755k / 21.1k | 94 | 349 s | 0.65 |
| lean | 2 | **31/42 (74%)** | 15, 16 | 436k / 6.6k | 71 | 221 s | 0.35 |
| irops | 2 | **26/42 (62%)** | 12, 14 | 1115k / 46.2k | 143 | 641 s | 1.01 |
| oneshot | 2 | **5/32 (16%)** | 3, 2 | 101k / 193.6k | 16 | 1311 s | 0.80 |
| oneshotpro | 1 | **2/10 (20%)** | 2 | 63k / 49.1k | 10 | 296 s | 0.72 |
| snap2 | 2 | **33/42 (79%)** | 16, 17 | 632k / 17.0k | 81 | 332 s | 0.54 |
| consist | 2 | **33/42 (79%)** | 17, 16 | 683k / 15.7k | 86 | 315 s | 0.57 |
| tools2 | 2 | **38/42 (90%)** | 19, 19 | 558k / 6.2k | 75 | 242 s | 0.44 |
| seq | 2 | **34/42 (81%)** | 17, 17 | 676k / 9.7k | 86 | 270 s | 0.54 |
| plan | 2 | **34/42 (81%)** | 16, 18 | 578k / 14.9k | 76 | 281 s | 0.49 |
| think | 2 | **33/42 (79%)** | 16, 17 | 1020k / 61.4k | 104 | 670 s | 1.00 |
| turnlog | 2 | **33/42 (79%)** | 17, 16 | 758k / 25.6k | 88 | 355 s | 0.66 |
| pro | 1 | **16/21 (76%)** | 16 | 468k / 26.0k | 63 | 339 s | 1.25 |
| best | 3 | **61/63 (97%)** | 21, 20, 20 | 486k / 6.5k | 65 | 241 s | 0.39 |
| bestplan | 3 | **62/63 (98%)** | 21, 20, 21 | 512k / 8.4k | 66 | 253 s | 0.42 |
| bestseq | 2 | **42/42 (100%)** | 21, 21 | 506k / 6.2k | 66 | 233 s | 0.40 |
| default | 1 | **21/21 (100%)** | 21 | 491k / 6.8k | 64 | 209 s | 0.39 |

### Per task (✓/✗ per run)

| task | base | lean | irops | oneshot | oneshotpro | snap2 | consist | tools2 | seq | plan | think | turnlog | pro | best | bestplan | bestseq | default |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| T01 | ✓✓ | ✓✓ | ✓✓ | ✗✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T02 | ✓✓ | ✓✓ | ✗✗ | ✗✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T03 | ✓✓ | ✓✓ | ✓✓ | ✗✗ | ✗ | ✓✓ | ✗✓ | ✗✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✗ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T04 | ✓✓ | ✓✓ | ✓✓ | ✗✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T05 | ✓✓ | ✓✓ | ✗✗ | ✗✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T06 | ✓✓ | ✓✓ | ✗✗ | ✗✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T07 | ✓✓ | ✓✓ | ✗✗ | ✓✓ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T08 | ✓✓ | ✓✓ | ✓✓ | ✗✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T09 | ✗✗ | ✗✗ | ✓✓ | ✓✓ | ✓ | ✗✗ | ✗✗ | ✓✓ | ✗✗ | ✗✗ | ✗✗ | ✗✗ | ✗ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T10 | ✓✓ | ✓✓ | ✓✓ | ✗✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T11 | ✓✓ | ✓✓ | ✓✓ | ✗✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T12 | ✓✓ | ✓✓ | ✗✓ | ✗✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T13 | ✗✓ | ✗✗ | ✓✓ | ✗✗ | ✓ | ✗✗ | ✓✗ | ✓✓ | ✓✓ | ✗✓ | ✗✗ | ✓✗ | ✗ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T14 | ✓✗ | ✗✓ | ✓✓ | ✗✗ | ✗ | ✓✓ | ✓✗ | ✓✓ | ✓✓ | ✗✗ | ✓✓ | ✓✓ | ✓ | ✓✗✗ | ✓✗✓ | ✓✓ | ✓ |
| T15 | ✗✗ | ✗✗ | ✗✓ | ✗✗ | ✗ | ✗✗ | ✗✗ | ✓✓ | ✗✗ | ✗✗ | ✗✗ | ✗✗ | ✗ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T16 | ✓✓ | ✓✓ | ✓✓ | ✗✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T17 | ✓✓ | ✓✓ | ✗✗ | ✗✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T18 | ✗✗ | ✗✗ | ✗✗ | ✗✗ | ✗ | ✗✗ | ✓✓ | ✗✗ | ✗✗ | ✓✓ | ✗✗ | ✗✗ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T19 | ✓✓ | ✓✓ | ✗✗ | ✗✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✗✓ | ✗✗ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T20 | ✓✓ | ✓✓ | ✓✓ | ✓✗ | ✗ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓✓ | ✓ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |
| T21 | ✓✓ | ✗✗ | ✓✓ | ✗✗ | ✗ | ✗✓ | ✗✗ | ✓✓ | ✗✗ | ✗✓ | ✓✓ | ✓✓ | ✗ | ✓✓✓ | ✓✓✓ | ✓✓ | ✓ |

### Questions (blind, Opus + Sonnet, 0–2)

| Concept | Mean | With a false fact |
|---|---|---|
| best, bestplan, bestseq, lean | 2.00 | 0 % |
| base, snap2, think, plan, irops | 1.96 | 0–7 % |
| pro | 1.64 | 7 % |

**The questions did not discriminate.** Flash answers them almost perfectly from the text snapshot in every variant.
Understanding is not the bottleneck; editing is.

### Regression

- The old 17-turn live suite with the new default: **17/17**.
- The new default on the bench: **21/21** in 1 run.

## 4. What we learned

**1. The failures were missing capabilities and invisible state, not too many tools.**

Each base failure has a concrete cause:

| Task | Base failure | Fixed by |
|---|---|---|
| T09 (add a flow) | No flow tool, so the task was impossible. | `tools2` (`set_flow`) |
| T13 (fix the BoM) | No row edit, so base deleted the panel and rebuilt it in 19 steps (173k tokens), or left the wrong row. | `tools2` (`edit_panel_row`) |
| T15 (make CloudVision a pair) | No redundant flag, so base removed CloudVision and re-added it, losing ids and links. | `tools2` (`redundant`) |
| T18 (remove a leaf) | Done silently; the agent never noticed that the storage nodes were left unlinked. | `consist` or `plan` |

**2. The agent cannot tell its own progress from the pending request: a non-idempotent loop.** "Double the GPU workers"
was applied again and again (100 → 400, 1 600, 100 000) in 4 runs (tools2 ×2, consist, pro). Cause: the snapshot is refreshed
inside the CURRENT user message after every write, so the new count sits next to the original request. The model
treats the request as still pending. `turnlog` lists what is already done this turn; with it the loop never happened
(T03 passed in all 11 runs with turnlog).

**3. Dependent parallel writes undo each other.** A swap was sent as two parallel `move_nodes`, each planned on the
state before the step. The second undid the first, and the agent oscillated for 12 steps. Writes are serialised in
code, so this is a planning problem, not a race. `seq` (one write per step for dependent edits, plus `nowOnCanvas`)
took T14 from 3/6 (best, bestplan) to 3/3 (bestseq, default). A related trap: since round 7, DC2 is **drawn mirrored**, while the
snapshot lists rows in source order. "Left" on screen is "later in the list". `snap2` marks mirrored sites. It is not
in the default, because the bench never asks for screen-relative placement in a mirrored site.

**4. Concepts only pay off together.** Alone, each moved the score by −2 to +4 tasks: `tools2` 90 %, `consist` 79 %,
`turnlog` 79 %, `seq` 81 %. Together they reach 97–100 %:

| Concept | Alone | What it needs from the others |
|---|---|---|
| `tools2` | 90 % | The new tools exposed the idempotency loop (T03 0/2), which `turnlog` fixes. |
| `consist` | 79 % | Its warnings are only useful when the tools to act on them exist. |

**5. Simpler and bulk did NOT win** (the user's hypotheses):

| Variant | Score | Why |
|---|---|---|
| `lean`, 10 tools | 74 % vs 81 % | Cheaper, but lost flow extension and BoM. |
| `irops`, raw IR + one batch tool | 62 %, 1.5× the cost | One bad op (a `match` that is not unique, a malformed item) rejects the whole batch. Removals often failed. The model has to rewrite DSL syntax itself instead of naming an intent. |
| One call, no agent (Flash) | 16 % | Malformed ops and 240 s timeouts. |
| One call, no agent (Pro) | 2 of 10 completed calls correct | 11 of 21 calls timed out at 240 s. |

The one-call edit was reliable in R2, with small additive edits and no collateral check. On compound edits with a
strict collateral check it is far behind the agent.

The general lesson: the agent does not get lost in the *number* of tools. It gets lost when:
- the right tool is missing, so it improvises multi-step workarounds;
- it cannot see the effect of its own writes.

Granular intent-level tools plus feedback beat both a smaller toolset and bulk text editing.

**6. Neither more thinking nor a bigger model fixes it:**

| Variant | Score | Cost |
|---|---|---|
| `think` (medium) | 79 % | 2× the tokens |
| `pro` copilot | 76 % (1 run) | 2× the cost |

Both hit the same missing-capability walls (T09, T13, T15) and the doubling loop. Pro also scored lowest on questions.

**7. `plan` is optional.** `bestplan` scored 98 % vs 97 % for `best`, at +8 % tokens. It adds a visible checklist the
user may like, but it is not needed for correctness.

## 5. Decision

The copilot default is `DEFAULT_X = tools2, consist, turnlog, seq`:
- **Score:** 100 % on the bench (bestseq 42/42 plus default 21/21) vs 81 %.
- **Cost:** 0.40 $ vs 0.65 $ per bench run.
- **Calls:** 64 vs 94 model calls.

Switches:
- **`DIAGRAM_COPILOT_X=none`:** the previous copilot.
- **Experimental flags:** stay off and can be added, e.g. `DIAGRAM_COPILOT_X=default,plan`.

## 6. Limitations

- **One author wrote the bench and the concepts in the same round, so there is a risk of fitting the bench.** The concepts
  came from a code review done before the base run and from base failures. Every check is structural and
  stated before the runs.
- 21 edit tasks on two diagrams; 2–3 runs per concept; Flash only for most concepts.
- **The questions were too easy to separate the concepts.**
- **Bench checks accept some legitimate alternatives** (e.g. a mesh instead of an explicit spine link in T12) but may
  still reject unusual correct solutions.
- **The one-call variants were partly measured on timeouts.** That itself is a finding about the production edit path:
  Pro plus thinking plus structured output can exceed 240 s on a 6k-token IR under concurrency.
