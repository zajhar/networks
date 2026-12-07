# 34. Round 8: "design first, then topology" in two calls vs one call

**Question:** does a separate first Gemini call, in which the model designs the network end to end, help the second
call that writes the exact topology? The alternative is today's single call, which writes the requirement checklist,
the PLAN and the DSL in one answer.

Rounds R1 and R2 had already said no: a multi-stage pipeline came last in R1 (P2) and scored −0.4 in R2. But those
pipelines replaced the prompt with the brief (R1) or let the brief inflate the content (R2), and they ran on an older
engine. This round tested the strongest form of the hypothesis: the brief is only context, and the second call still
sees the full user request.

Code: `app/scripts/r8-brief.ts`; `PipelineOpts.designBrief` in `app/agent/pipeline.ts` (off by default). Data:
`runs/r8/`.

## Setup

- **Model:** `gemini-3.1-pro-preview`, thinking `high`, for every call.
- **Prompts:** P1 (streaming SP and AWS), P2 (video platform), P3 (AI cluster), P4 (small company); 2 runs each.
- Coverage loop and compose are off in every variant, so only generation differs. Repair stays on.

| Variant | Call 1 | Call 2 |
|---|---|---|
| `one` (production) | — | R1..Rn + PLAN + DSL |
| `notes` | Free architect design, A to Z (sites, tiers, SKUs, counts, redundancy, links, flows, risks), ≤ 500 words | Same as `one`, with the notes injected as "context for your decisions, NOT a list of things to draw" |
| `dec` | Design decisions only, ≤ 15 bullets / 200 words, "do not add components the user did not ask for" | Same, with the decisions injected |

**Judging:**
- Blind A/B: each brief variant against `one` on the same prompt and run index.
- 16 pairs, 2 judges (Opus, Sonnet).
- Criteria in order: fidelity to the request (missing items and over-design), architectural correctness, readability.

## Results

| Variant | W / L / T (judge-cases) | Mean Δ score |
|---|---|---|
| `notes` | 3 / 11 / 2 | **−0.81** |
| `dec` | 4 / 12 / 0 | **−0.75** |

Both judges agreed: Opus 1–4–2 and 2–6, Sonnet 2–6 and 2–6.

Brief wins came mainly on P1 and P4: a dedicated Direct Connect edge pair for "strict AWS separation", and a cleaner
small design. Brief losses came mainly on P3 and P2. Per prompt:

| Prompt | Brief variants vs `one` |
|---|---|
| P3 AI cluster | `one` won 8 of 8 |
| P2 video platform | `one` won 6 of 8 |
| P1, P4 | Mixed |

| Mean per diagram | `one` | `notes` | `dec` |
|---|---|---|---|
| LLM calls | 2.2 | 3.0 | 3.1 |
| Latency | 43 s | 67 s (+56 %) | 53 s (+23 %) |
| Cost | $0.097 | $0.142 (+46 %) | $0.115 (+19 %) |
| Device nodes | 39.8 | 36.6 | 34.9 |
| Link crossings | 7.9 | 7.6 | 4.4 |
| Gates pass | 8/8 | 8/8 | 8/8 |

Total cost of the round: $2.84 (24 diagrams, 40 generate-class calls).

## Why it loses: the brief decides, and call 2 obeys the brief over the user

This round's mechanism differs from R2's. The brief did not inflate the diagrams; they got *smaller* (−12 % nodes) and
had fewer crossings. The loss comes from decisions made in call 1 that contradict the request, which call 2 then
followed faithfully:

- **P3 asks for "a separate frontend network … a high-throughput storage network".**
  - `notes` merged the two: "a separate two-tier deep-buffer frontend/storage fabric". Judges: "B merges frontend and
    storage, which violates the brief".
  - `dec` drew the frontend on 7050X4, which is not one of the three switches the user said to choose from.
- **P2:** the briefs compressed the service list, so judges saw metadata or API/queue roles merged or missing in
  several brief diagrams.
- **P4:** the briefs turned "two ISPs" and "a pair of firewalls" into one "Dual ISPs" node and one firewall box,
  hiding redundancy the user asked for.

Marking the notes as "context, not a list to draw" did not help. The model treats a confident architect's decision as
authoritative, more than the user's wording. A thinking model already does its design internally in call 1 of `one`
(4–7k thinking tokens), so the extra call adds a second, lossy summary of that design rather than new reasoning.

## Decision

**Do not split generation.** One call with R1..Rn + PLAN + DSL remains the recipe. This is now the third time in three
rounds (R1, R2, R8) that a staged pipeline has lost, under different stage designs.

`PipelineOpts.designBrief` stays as an off-by-default hook, for a brief the *user* writes or approves, where the
user's own decisions are exactly what should win.

## What might still work (not tested)

- **A brief the user sees and edits before drawing.** The real value is product-side (confirm the design, then draw),
  not quality-side.
- **The brief as a requirement checklist only** (no decisions), feeding the coverage step. R3 showed that checklist
  feedback is the one feedback with a large effect.

## Limitations

- n = 8 diagrams per variant (4 prompts × 2), LLM judges.
- Run-to-run variance of `one` itself is large (P1 `one`: 31 vs 41 nodes).
- The conclusion matches R1 and R2, and both judges agree in direction.
