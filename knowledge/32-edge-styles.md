# 32 — Edge styles: straight, orthogonal or mixed? (round 6, 2026-12-05)

**Question.** Should the routing engine draw lines with bends (orthogonal elbows) where that helps, and plain straight or
diagonal lines where it does not? Example: in a tree of rows, is one short straight line the best choice? And for which
kinds of diagram does each style make sense?

**Short answer.**
- No single line style wins everywhere.
- The engine's original mix (`hybrid`: straight when clear, else orthogonal) is a strong baseline.
- A structure-aware mix (`auto`) beats it blind:
  - +1.86 on the tuning set (12 W / 2 T / 0 L judge-cases);
  - 7 W / 4 L / 1 T on held-out real generations.
- `auto` draws orthogonal **combs** for trees, a **bus** for meshes of ≥8 links, and right-angled **management** lines.
  It keeps **straight** lines for pair dual-homing, small meshes and short drops.
- Pure orthogonal (`ortho`, −1.3) and octilinear (`octi`, −1.0, it loses links) are clearly worse.
- **`auto` is now the engine default**; `hybrid` is one switch away.

## 1. Research (what the literature says)

| Finding | Strength | Source |
|---|---|---|
| Edge crossings are by far the most important aesthetic; bends matter less | well supported | Purchase 1997 |
| Path length first, then continuity (paths that keep going straight), then crossings | well supported | Ware et al. 2002 |
| Crossings at large angles (≳70°) cost almost nothing; shallow crossings are expensive | well supported | Huang, Eades & Hong 2008 |
| Curved edges read worse than straight ones | well supported | Xu et al. 2012 |
| Human-like orthogonal layouts (grid, compact, symmetric) are preferred **and** read faster | well supported | Kieffer et al. 2015 (HOLA) |
| Trees: straight-line and orthogonal (elbow) drawings both beat radial; no clear winner between the two | well supported | Burch et al. 2011 |
| Octilinear (45°) has no proven usability edge; people's preferences do not match their measured performance | mixed | Roberts et al. 2013 |
| Practice: AWS ("straight lines and right angles where possible"), IBM (orthogonal by default), ELK layered (orthogonal by default), libavoid (orthogonal + nudging + shared-path penalties), yFiles (style per edge) | convention | vendor docs |
| No published heuristic for mixing straight and orthogonal per edge | — | — |

Design rule derived from the research (later confirmed by the judges):
- Never let two different connections share a segment unless they leave one port (a real trunk).
- Keep one style per pair of tiers.

## 2. What was built

`compile(ir, { edges })` in `app/src/concepts/tier-rails/index.ts` takes one of five edge styles:

| Style | Rule |
|---|---|
| `hybrid` (the previous engine, byte-identical) | Straight when the line is clear and steeper than ~70° from vertical (or horizontal); otherwise the obstacle-aware orthogonal router. Mesh: fan ≤16 links, else bus. |
| `auto` (**default**) | Structure-aware, per tier pair (§4). |
| `ortho` | Elbow (port → track in the gap → port) everywhere; meshes always as a bus; obstacle router when no elbow fits. |
| `straight` | Straight at any angle when clear, else the router. |
| `octi` | Vertical → one 45° run → vertical when the gap allows, else the router. |

Shared engine changes, used by every style:
- **Elbow router with port assignment.**
  - A unit fanning out to ≥2 partners keeps one centre port, which becomes the shared trunk of an org-chart "comb".
  - A unit reached from ≥2 partners spreads its ports toward each partner, so merging lines stay distinguishable.
  - Tracks sit in the gap between rows, 8 px apart. Only links that leave the same port may share a track.
  - `Channels` groups became token sets, which is what lets siblings share a trunk while everything else keeps its own track.
- **Rounded corners (7 px)** on every bend in the renderer (`harness/edges.tsx`). This applies to all styles and is purely visual.
- **Comb labels:** when ≥3 elbows leave one port with the same kind and label (e.g. `40G`), the label is shown once.
- **New metrics in `checkDoc`:** `bends`, `diagSegs`, `acuteX` (link crossings under 30°), `linkLen`, `linkEdges`.
- **Wiring:**
  - `DIAGRAM_EDGES=auto` (CLI, server, agent and copilot, read at module load);
  - `?edges=auto` in the browser;
  - `setDefaultEdgeStyle()`.
- **Backward compatibility:** `edges: 'hybrid'` output is byte-identical to the previous engine on all 9 test cases
  (verified by compiling them with the old and the new engine).

## 3. Experiment

**Cases.** 9 cases, chosen to cover the structures the user asked about:

| Case | Structure |
|---|---|
| `tree` | 3-tier campus: core pair → 2 distribution → 6 access → endpoints (single-homed tree) |
| `hubspoke` | HQ hub pair + 5 branch sites (`like=`), SD-WAN |
| `small` | 2 spines, 2 MLAG leaf pairs, firewall pair, 2 ISPs, DR site over WAN (the "small company" prompt) |
| `fabric` | border leaf pair, 4 spines, 4 leaves, workloads |
| `p1`, `p2`, `p3` | real Claude generations from round 3 (Netflix PoP, video platform with flows, AI cluster) |
| `live-p2` | real Gemini 3.1 Pro generation (live run) |
| `big` | 121-device national ISP (stress case) |

**Procedure.**
- Script: `app/scripts/r6-edges.ts`. It produces `runs/r6/metrics.jsonl` and `screens/r6-<case>-<style>.png`.
- Judging was blind (Opus + Sonnet). Labels were shuffled per case and decoded afterwards with `runs/r6/judge*-key.json`.
- Judges saw only line differences: boxes and positions were identical across the variants of a case.

### Round 1: all styles (9 cases × 4 styles; `straight` ≈ `hybrid`, so it was not judged)

| Case | hybrid | auto v1 | ortho | octi |
|---|---|---|---|---|
| fabric | 6.5 | 6.5 | 3.5 | 6.5 |
| hubspoke | **8.0** | 5.5 | 5.0 | 6.0 |
| live-p2 | 5.5 | 5.5 | 5.5 | 5.5 |
| p1 | 6.5 | **7.5** | 5.0 | 5.5 |
| p2 | **7.0** | 6.0 | 4.5 | 5.5 |
| p3 | **6.5** | 6.0 | 5.5 | 5.5 |
| small | 6.5 | 6.5 | **8.0** | 4.5 |
| tree | **7.5** | 7.0 | 5.0 | 7.0 |
| big | 4.5 | 4.5 | 4.5 | 3.5 |
| **mean** | **6.50** | 6.11 | 5.17 | 5.50 |

Lessons from the judges' notes, one engine fix each:
1. **Shared trunks from a redundant pair are ambiguous.** In hub-spoke you could not tell which hub serves which branch;
   P2 had "bus-like merges at the leaves". A comb is good only from a single device.
2. **Pair dual-homing (K2,2, a V shape) should stay straight.** Orthogonal tracks for an X pattern overlap.
3. **A 2×4 spine-leaf mesh reads better as a labelled bus** than as 8 crossing diagonals. In `small`, `ortho` won 8.0 vs 6.5,
   with both judges agreeing.
4. **Octilinear loses links.** When the 45° run does not fit, the fallback detour triggers the engine's dual-homing
   collapse (132 instead of 192 edges in `big`). Judges read the result as "clean" (Sonnet) or "drops links" (Opus).
   Octilinear is not a safe default.
5. **Pure `ortho` produces tangled shared tracks** (fabric 3.5) and long detours.

### Round 2: auto v2 vs hybrid (pairwise, the 7 cases where they differ)

**Result:** auto won 4 cases, hybrid won 3. Summed scores:

| Case | auto | hybrid |
|---|---|---|
| tree | 15 | 14 |
| small | **16** | 11 |
| p1 | **14** | 10 |
| p3 | 13 | 12 |
| big | 8 | **12** |
| live-p2 | 11 | 12 |
| p2 | 11 | 12 |

The new failure, `big`, came from elbows between site rows. With tracks 8 px apart in a ~30 px gap, the
Internet→PoP links read as one thick band, and both judges named it. Fix: device↔device links between sites keep the
hybrid rule. Only links to a whole site or group (container anchors, e.g. gNMI/management) get elbows, and the judges
preferred those in p1 and p3.

### Round 3: final auto vs hybrid

Both judges compared the final rules against `hybrid` on the same 7 cases (blind, pairwise):

| Case | auto (Opus / Sonnet) | hybrid (Opus / Sonnet) | Winner |
|---|---|---|---|
| tree | 8 / 8 | 6 / 7 | auto (comb) |
| small | 8 / 9 | 4 / 5 | auto (bus) |
| p1 | 7 / 7 | 4 / 5 | auto (orthogonal gNMI instead of a stray diagonal) |
| p3 | 7 / 7 | 4 / 5 | auto |
| live-p2 | 7 / 7 | 5 / 6 | auto (management line no longer runs along the replication line) |
| p2 | 6 / 6 | 5 / 6 | auto / tie |
| big | 7 / 6 | 6 / 6 | auto / tie |
| **mean** | **7.14** | 5.29 | **12 W / 2 T / 0 L judge-cases, +1.86** |

These are the cases the rules were tuned on, so this number is optimistic. Next came the held-out check.

### Held-out validation (7 real generations never used for tuning)

The held-out set:
- round-3 Claude outputs `A-dsl3-p1-r2`, `A-dsl3-p2-r2`, `A-dsl3-p3-r2` and `C-critic-p2-r1`;
- Gemini live `live-p1` and `live-p3` (identical in both styles, so not judged);
- two new synthetic cases, `tree2` (single core → 4 buildings → floors) and `fabric2` (firewall → 3 spines, 3×6 mesh).

**Result: auto 7 W / 4 L / 1 T** (Opus 5–2, Sonnet 2–2–1; Sonnet's h5/h6 were excluded because its notes matched the
other folder). Biggest wins: `tree2` (8 vs 4), `A-dsl3-p1-r2` management bus (8 vs 5), `A-dsl3-p3-r2` storage-mesh bus
(8 vs 5 from Opus; Sonnet disliked flow arrows riding on the rail).

Two loss patterns, both fixed afterwards:
1. **`C-critic-p2-r1`**: management links to a whole site were anchored on the container edge nearest the partner, so
   they piled into the gap between DC1 and DC2. Fix: the anchor goes to the site centre, with ports spread toward each
   partner. An elbow between sites also needs a gap of at least 64 px, and a drop already used by another link is
   rejected.
2. **`live-p1`**: a label sat on a T-junction. The re-route fixed it.

**Confirmation round (Opus) on the changed cases:**

| Case | Winner | Score (auto–hybrid) |
|---|---|---|
| live-p1 | auto | 7–5 |
| p1 | auto | 7–5 |
| A-dsl3-p1-r2 | auto | 7–4 |
| C-critic-p2-r1 | hybrid | 5–6 |

The C-critic loss was sFlow and gNMI on one level. It was fixed after the round with spread container ports and the
drop check, and has not been re-judged. Geometry on the held-out set: auto has the same or fewer crossings than hybrid
in 7/8 cases (`A-dsl3-p3-r2`: 15 vs 20; the exception is `A-dsl3-p1-r2`: 11 vs 9).

### Geometry (final rules; link-link crossings / bends / total link length; "lost" = links octi dropped)

| Case | hybrid | auto | ortho | octi |
|---|---|---|---|---|
| tree | 1 / 0 / 2322 | 1 / 8 / 2858 | 1 / 22 / 3452 | 0 / 8 / 2385 (2 lost) |
| hubspoke | 0 / 0 / 2541 | = hybrid | 0 / 14 / 3391 | 1 / 11 / 3319 (1 lost) |
| small | 7 / 2 / 4027 | **1** / 2 / **3516** | 2 / 18 / 4015 | 6 / 5 / 3427 (5 lost) |
| fabric | 6 / 0 / 2918 | = hybrid | 12 / 14 / 3574 | 0 / 2 / 2209 (4 lost) |
| p1 | 5 / 2 / 8605 | 6 / 4 / 8730 | 3 / 34 / 9524 | 4 / 16 / 8115 (6 lost) |
| p2 | 15 / 23 / 26715 | 15 / 27 / 26764 | 20 / 84 / 30387 | 11 / 51 / 24501 (18 lost) |
| p3 | 5 / 10 / 8973 | 5 / 12 / 9077 | 3 / 25 / 9409 | 4 / 15 / 8745 (3 lost) |
| live-p2 | 25 / 14 / 23674 | 23 / 14 / 23495 | 32 / 82 / 26169 | 15 / 35 / 20870 (20 lost) |
| big | 116 / 56 / 103205 | 116 / 56 / 103075 | 104 / 176 / 109863 | 75 / 83 / 92206 (54 lost) |
| *held-out* tree2 | 0 / 1 / 2220 | 0 / 8 / 2715 | 0 / 16 / 3048 | 1 / 12 / 2667 |
| *held-out* fabric2 | 0 / 0 / 2810 | 0 / 4 / 3077 | 0 / 16 / 3386 | 0 / 14 / 3127 |
| *held-out* A-dsl3-p3-r2 | 20 / 20 / 10437 | **15** / 20 / 9777 | 15 / 28 / 10372 | 19 / 24 / 10049 (2 lost) |
| *held-out* C-critic-p2-r1 | 41 / 31 / 31750 | 40 / 30 / 31385 | 54 / 105 / 36466 | 33 / 60 / 29032 (20 lost) |

All styles keep the hard gates: 0 links and 0 flows through boxes, and no blocked edges (asserted in
`src/concepts/tier-rails/edges.test.ts`). Compile time is unchanged: 1–260 ms, with `big` at ~1 s.

## 4. Which style for which diagram (the answer)

| Structure | Best lines | Why (evidence) |
|---|---|---|
| **Tree / hierarchy** (core → distribution → access, a parent fanning out to ≥3 single-homed children) | **Orthogonal comb**: one trunk from the parent's centre port, vertical drops, one label | Opus 8 vs 7 in round 2; research: elbow = straight for trees, plus convention (org chart) |
| One parent with 1–2 children directly below | **Straight vertical / short diagonal** | Shortest path, no bends (Ware); the comb adds nothing |
| **Redundant pair dual-homing** (MLAG/HA pair to a device, pair to pair, K2,2) | **Straight X / V** | Orthogonal tracks overlap and hide which member goes where (round 1: tree, fabric, small) |
| **Full mesh, small** (≤ ~6 links, e.g. 2×2, 2×3) | **Straight fan** | Steep crossings are cheap (Huang); every link is visible |
| **Full mesh ≥ 8 links** (2×4 and up) | **Labelled bus** (drop → rail → drop) | `small`: 8.0 vs 6.5 (round 1) and 16 vs 11 (round 2) |
| **Hub and spoke**, hub is a pair, spokes are separate sites | **Straight fan** from the nearest hub member | Round 1: hybrid 8.0 vs comb 5.5 ("cannot tell which hub serves which branch") |
| **Hub and spoke**, single hub device inside one site | **Comb** | Same as a tree |
| **Long links between sites / zones** (WAN, DCI, peering) | Straight if clear and ≤ ~70°, otherwise the **obstacle router with a busy-track penalty** (own track per link) | Round 2: elbows stacked in a narrow gap read as one band (`big`) |
| **Management / telemetry links to a whole site** | **Orthogonal (L/elbow), dotted** | Judges preferred it over a long stray diagonal (p1, p3) |
| Clear diagonal vs a long orthogonal detour | **The diagonal**, when the detour would be > 1.3× + 80 px | Path length and continuity outrank right angles (Ware); fixed p1 "Control VRF" |
| Flows (overlays) | Follow the link geometry they ride on | Unchanged; lanes keep working on elbows and diagonals |
| **Never** | Octilinear as a default; any-angle polylines; curves for physical links | Loses links / no proven benefit / curves read worse |

Rule of thumb for the engine:
1. Orthogonal where the structure is orthogonal: trees, rows and buses.
2. Straight where the structure is a small complete graph: pairs and small meshes.
3. Never two different links on one segment.

## 5. Recommendation and what changed in the engine

**`auto` is now the default** (`defaultEdges` in `tier-rails/index.ts`).

Why:
- It beat the previous engine 12 W / 2 T / 0 L blind on the tuning set and 7 W / 4 L / 1 T on held-out real generations.
- Both held-out loss patterns were fixed afterwards.
- By construction it equals `hybrid` everywhere except:
  - trees (comb);
  - meshes of ≥8 links (bus);
  - links to a whole site or group (orthogonal);
  - a few long links where a diagonal or a detour is chosen by length.

Further guidance:
- **The previous behaviour is one switch away:** `DIAGRAM_EDGES=hybrid`, `?edges=hybrid`, or
  `compile(ir, { edges: 'hybrid' })`.
- **Expose it in the UI later** as a per-diagram "Lines: Auto / Classic" toggle. The copilot can set it too (a future
  `edges` option on its tools).
- **Do not offer `octi` or `ortho` to users** for generated diagrams. Keep them in the engine as test baselines.
- **Next validation:** 10–20 fresh live Gemini generations of different prompt types, paired, with 2 judges. Watch flows
  riding on a bus rail (the one point where the judges split) and management lines meeting end to end on one level.

## 6. Limitations

- n = 9 tuning cases + 8 held-out, with two LLM judges. Inter-judge agreement is moderate: they disagreed on `tree` octi and on
  live-p2. Only `small` (bus) and the pair-comb failure were unanimous across rounds.
- Round-1 images predate the comb-label dedupe and the last two auto fixes. Rounds 2–3 cover the final rules.
- The synthetic cases (`tree`, `hubspoke`, `small`, `fabric`) were written for this round. The real generations rarely
  contain pure trees, so `auto` and `hybrid` differ little on them, which is the expected behaviour.
- The Arista/Cisco convention for spine-leaf (straight full-mesh fan) was not found in a published style guide. The
  ≥8 bus threshold comes from one unanimous case and should be re-checked on more meshes.

## Files

- Engine:
  - `app/src/concepts/tier-rails/index.ts`: `EdgeStyle`, `elbow`, `octi`, the auto rules, comb labels, default style;
  - `geom.ts`: token channels.
- Renderer: `app/src/harness/edges.tsx` (rounded corners).
- Metrics: `app/src/concepts/tier-rails/analysis.ts` (`checkDoc`: bends, diagSegs, acuteX, linkLen, linkEdges).
- Tests: `app/src/concepts/tier-rails/edges.test.ts` (in `npm run test:agent`).
- Harness: `app/scripts/r6-edges.ts`, `app/scripts/shot.ts` (now retries on load timeout).
- Data:
  - `runs/r6/cases/*.txt`, `runs/r6/metrics.{jsonl,txt}`;
  - `runs/r6/holdout/*.txt`, `runs/r6/metrics-holdout.*`;
  - `runs/r6/judge{,2,3,-holdout,-confirm}/scores*.txt` and `runs/r6/judge*-key.json` (the blind PNG copies are gitignored);
  - screenshots `screens/r6-*.png`.

Decision record: `knowledge/adr/0001-structure-aware-edge-styles.md`.
