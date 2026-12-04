# tier-rails — Concept A "Tier Rails"
IR: a line DSL that looks like the picture: sites on a small macro grid (`at=col,row`), one line per tier row inside a site
(`spine: pair sp "Spine" 7060X5 | …`), primitives `pair`, `xN`, `[group: …]`, `mesh`, `like=` clones, typed links, flows, panels.
Engine (`parse.ts` → `layout.ts` → `index.ts`, `geom.ts` router), deterministic, no ELK:
1. Forgiving parse (fence strip, lints with line numbers in meta.notes), fuzzy SKU match, clone expansion.
2. Sizing: uniform device width/height per tier across the whole diagram; pairs = 2 boxes + peer-link; groups packed (cols=).
3. Per site: widest row = anchor, other rows centred on linked neighbours via order-preserving PAV (LLM order kept).
4. Tier rails: one y per (macro row, tier) shared by all sites in that row => cross-site tier alignment; tier labels in left gutter.
5. Macro grid (column widths, spans, bottom band), then cross-site alignment: upper sites slide so linked units sit above partners.
6. Links: straight when clear and ≤70° from vertical; else orthogonal visibility-grid Dijkstra (bend + shared-track penalties,
   soft penalty for crossing site interiors) emitted as data.points. Pair V/2×2 collapse to one route if any leg detours.
7. Mesh: ≤16 straight fan, 17–48 bus rail with drops, >48 bundle edge.
   Flows (max 4 flows × 14 hops, distinct tones, arrowheads in the flow tone): each hop pair u>v is one numbered step that
   follows the LINK GRAPH (links, mesh fans, bus/bundle drops as virtual routes, pair members, grp↔member and site↔unit
   membership). Direct link if any, else Dijkstra shortest linked path (mgmt links never used, overlay/replication slightly,
   leaving the hops' common site +6, straight-drawn EDGE_BLOCKED links +5); intermediate units are implied hops shown on
   the card as "(via X, Y)". Only with no linked path is the step routed free (lint FLOW_GAP). Geometry: one edge per
   traversed link, offset on the right-hand side of travel (6px lane, +6px per extra flow sharing that link+direction, so
   opposite directions sit on opposite sides); polylines are cleaned (collinear/backtrack points dropped, self-loops cut,
   clamped miters); leaf→spine→leaf over a bus stays on the rail; a blocked (straight-through-box) link gets an orthogonal
   detour for the flow. Arrowhead only on the last edge of a step (data.arrow=false on inner ones); one badge per step,
   placed along the step where it clears device boxes, link labels and other badges (least-overlap fallback).
8. Side rail: auto legend, flow step cards, BoM table, risks (⚠n badges on nodes), Day-2; wraps to a 2nd column if tall.
Limitations: flows sharing a bus rail segment in the same direction but on different links may overlap (same lane); `order=auto` and `@k` hints ignored; no port spreading on shared node sides; long mgmt links are summarised in the
legend rather than drawn; label collision avoidance is basic; a site placed far from its link partner yields long detours.
