# stage-directions (Concept B — STAGE DIRECTIONS)
IR: a line DSL where the LLM pins 3–7 anchors on a 0–100 stage (`pin id x= y=`, centre, y down), arranges group members with motifs (row/col/grid/pyramid/ladder/river/ring/fan/mirror) and adds a few verbs (place/align/apart). Edges/flows/risks/bom/panels use the shared link/mesh/flow grammar. Prompt: PROMPT.md.
Engine (deterministic, no randomness):
1. parse.ts: tolerant parser (fences stripped, bad lines skipped and reported), id ranges, fuzzy SKU -> model/icon/VOQ badge.
2. layout.ts: bottom-up motif clusters per group (unmotifed members -> rows by role rank); groups shrink-wrap content with pad 24 / header 48; `mirror` copies A's arrangement, including sub-groups.
3. Stage: pins -> verbs (BFS, depth <= 2) -> connectivity fill-in (barycentre of linked units, candidate sides) -> weighted projection relaxation (pins pull, verbs project, hard non-overlap with 96px gap / `apart`) -> violated verbs DROPPED and solve re-run (<= 2 times).
4. route.ts: aligned straight lines first, mesh/ring spokes as straight fans when clear, else orthogonal A* (16px grid, nodes inflated 12, bend/lane-reuse/group-border/foreign-group costs), then port spreading.
5. Meshes > 16 links, or where > 1/3 of links cannot be drawn straight, collapse to one bundle edge. Flows are offset copies of link geometry with step badges near the hop start.
6. Panels (legend/flows/risks/BoM/notes) dock right or bottom. meta.notes holds the read-back: 60x24 ASCII minimap, per-statement fidelity (ok / moved / DROPPED), lints, repairs.
Limitations: no `distribute/order/near`; verbs act only between different top-level units; no label-collision placement (labels at the renderer's mid-segment); group-endpoint edges are drawn via a member device plus explicit points; the stage can feel sparse when pins are far apart; no patch/loop protocol yet.
