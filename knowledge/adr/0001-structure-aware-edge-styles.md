# ADR 0001: Structure-aware edge styles (`auto`) as the engine default

- **Status:** Accepted, shipped in `4ec26d8` (2026-12-05)
- **Scope:** Tier Rails engine, `app/src/concepts/tier-rails/`
- **Evidence:** `knowledge/32-edge-styles.md` and `runs/r6/`

## Context

The engine drew every link straight when it was clear and not too flat (≤70° from vertical). Otherwise it used an
obstacle-avoiding orthogonal router. The question was whether lines should bend where the structure is orthogonal
(trees, rows, meshes) and stay straight where it is not.

What the literature says:
- Crossings matter most (Purchase).
- Path length and continuity outrank bends (Ware).
- Crossings at steep angles are cheap (Huang).
- Elbow and straight trees read equally well (Burch).
- Octilinear drawings have no proven benefit.
- AWS and IBM use right angles by default.

## Decision

`compile()` takes `edges: 'auto' | 'hybrid' | 'ortho' | 'straight' | 'octi'`. **The default is `auto`.**

`hybrid` is the previous engine, byte-identical. It stays one switch away: `DIAGRAM_EDGES=hybrid`, `?edges=hybrid`, or
`compile(ir, { edges: 'hybrid' })`.

`auto` rules:
- **Tree** (a single device fanning out to ≥3 children in one site): an orthogonal comb with a shared trunk and one label.
- **Redundant-pair legs and meshes of ≤7 links:** straight.
- **Meshes of ≥8 links:** a labelled bus.
- **Device links between sites:** the hybrid rule.
- **Links to a whole site or group (management):** right-angled, with ports spread from the container centre, only in
  gaps of at least 64 px.
- **A clear diagonal** beats a detour longer than 1.3× + 80 px.
- **Invariant:** two different links never share a segment.

## What paid off

| Change | Evidence |
|---|---|
| **Comb for trees** | `tree` 8 vs 6–7 and `tree2` 8 vs 4 (held-out) in favour of the comb; the judges called it "a classic org chart". |
| **Bus for meshes of ≥8 links** | `small`: 8–9 vs 4–5, unanimous across 3 rounds; crossings 7 → 1. Held-out `A-p3-r2`: Opus 8 vs 5 (Sonnet slightly against). |
| **Right-angled management / gNMI lines** | p1, p3, live-p2, A-p1-r2, live-p1: 7 vs 4–6. A long dotted diagonal "looks accidental". |
| **Straight for pair dual-homing (X/V) and small meshes** | Same score as hybrid. Orthogonal tracks for an X pattern were ambiguous (round 1: hub-spoke 8.0 → 5.5 with a comb). |
| **"Never share a segment" invariant** | Every judge note listed shared segments as the worst problem. Fixing them won every round. |
| **Rounded corners** | Purely visual; no judge flagged them. Kept. |
| **Overall** | Final auto vs hybrid: **12 W / 2 T / 0 L, +1.86** (tuning set); **7 W / 4 L / 1 T** (held-out, before the fixes); follow-up round 3 of 4. 0 links or flows through boxes in every style. Compile time unchanged. |

## What did not pay off

| Tried | Result | Why |
|---|---|---|
| **`octi` (vertical / 45° / vertical, metro style)** | 5.50 vs 6.50 | When 45° does not fit, it falls back to a detour and **loses dual-homing links** (54 of 186 in `big`). It "looks clean" only because links are missing. |
| **`ortho` (right angles everywhere)** | 5.17 vs 6.50 | Tangled shared tracks and long detours (fabric 3.5). It won only on `small`, and only because of the bus. |
| **`straight` (any angle when clear)** | ≈ hybrid | No gain; not judged separately. |
| **Comb from an HA/MLAG pair** | hub-spoke 8.0 → 5.5 | You cannot tell which pair member serves which branch. Rolled back: pair legs stay straight. |
| **Elbows for device links between sites** | big 8 vs 12 (lost) | Tracks 8 px apart in a ~30 px gap read as one thick band. Rolled back to the hybrid rule. |
| **Container anchor on the edge nearest the partner** | held-out C-critic lost | Management lines piled into the gap between DCs. Fixed (site centre + spread ports). |
| **Keeping the mesh as a fan when flows ride it** | — | The judges were split (Opus for the bus, Sonnet against), so the tweak was reverted: no evidence either way. |
| **Comb label dedupe** | neutral | One judge praised less clutter; another said "a single label is less specific". Kept. |

## Consequences

Positive:
- Diagrams match the conventions of hand-drawn Visio and Lucidchart diagrams: org-chart trees, a bus for a mesh,
  orthogonal management lines.
- Every hard geometry gate still holds.
- A one-line rollback exists.

Negative:
- More rules in `connect()` / `elbow()` (roughly 120 lines) and a new `Channels` token semantic.
- Every new compile looks different from before. Saved docs (`public/out`) hold their routed points, so they do not
  change.

Risks still open:
- Flow arrows riding on a bus rail (the judges were split).
- Management lines meeting end to end on one level.
- n = 17 cases. The judges are LLMs, and their agreement is moderate.

## Production readiness

| Criterion | State |
|---|---|
| Tests | ✅ 48/48 (`npm run -s test:agent`): gates for every style, comb, no lost dual-homing, auto is the default |
| Types and lint | ✅ `tsc -b` and the agent tsconfig are clean; oxlint shows 2 warnings, both pre-existing |
| Backward compatibility / rollback | ✅ `hybrid` is byte-identical; switched by env or URL with no redeploy of the code |
| Hard geometry gates | ✅ 0 links / flows through boxes; no `EDGE_BLOCKED` in any style or case |
| Performance | ✅ Compile 1–260 ms; `big` (121 devices) ~1 s, the same as before |
| Quality evidence | ⚠️ Positive and blind, but n = 17 with LLM judges; held-out gain is smaller than on the tuning set |
| Real-user validation | ❌ Not done |

**Verdict: ready to merge to main as the default, behind an instant rollback switch.**

It is not "done":
1. Validate on 10–20 fresh live Gemini generations: paired, 2 judges, plus one human review.
2. Watch flows on a bus rail.
3. Add a UI toggle "Lines: Auto / Classic".

Roll back to `hybrid` if the paired validation shows more losses than wins.
