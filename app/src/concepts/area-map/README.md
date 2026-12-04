# Concept A — AREA MAP
IR: a line DSL. `#` plan lines, then a CSS grid-template-areas style `map` (≤6×6 area names, `.` = deliberate hole), then `area` (tone/variant/layout=row|col|grid:N|tiers|pair|hub:X|ring, justify, `in=` nesting, `panel=bom|risks|flow:id|notes|legend`), `node` (sku, count, ranges `x[1..4]`), `link`/`mesh`, `flow`, `risk`, `bom`, `note`, `align`.
Engine (index.ts → parse.ts, layout.ts, route.ts, panels.ts):
1. Tolerant parse: fences/prose skipped, SKU fuzzy match (adds VOQ badge), bad attrs dropped. Every repair goes into meta.notes.repairs.
2. Map repair: pad ragged rows, bbox or largest-rectangle, `at=` escape hatch, missing areas appended as a bottom row.
3. Inner layout per area, bottom-up (nested areas first). Track sizing with spans. Stretch toward the frame aspect (holes and panels first).
4. Place areas to fill their cells, then cross-area alignment: rows are shifted rigidly under connected neighbours, never permuted.
5. Edges: axis-straight when boxes overlap; facing-port straight fan for meshes; otherwise an orthogonal Dijkstra router over gutter lines (bend penalty), then port spreading and gutter lanes. A mesh becomes one bundle edge if it has >16 links or its fan would cross nodes.
6. Flows (max 4, tones orange/purple/teal/pink): each hop pair is one numbered step following the link graph (drawn links,
   mesh pairs, a link to an area counts for every device in it); no direct link → shortest linked path, intermediate devices
   listed as "(via X)" in the flow panel; no path at all → routed separately (FLOW_HOP_NO_LINK). Each traversed link is an
   offset copy on the right-hand side of travel, lanes 6/12/… px per flow sharing a link+direction; bundled-mesh pairs use a
   short Z through the gap between the boxes. Arrowhead only on the last edge of a step, one badge per step. Labels avoid nodes and other labels via collinear-point insertion; if no spot is free they go to a legend footnote.
7. Panels are note nodes in their own cells (auto BoM, ⚠n risk badges). The legend is auto-built from the kinds used and docked into a free `.` block or a bottom strip.
meta.notes = JSON {repairs, lints, resolvedMap, metrics, plan, ir}.
Limitations: a bundle leaves from an area's side centre; the 3x3 hub cannot hold more than 8 spokes nicely; label/legend heights are estimated, not measured; `free` layout and patch mode are not implemented.
