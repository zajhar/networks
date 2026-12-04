# 11 — Concepts through the "LLM spatial agency" lens

Author lens: argue against pure auto-layout. The LLM should *compose* the picture, with no pixels. The engine guarantees hygiene and must not override the composition.
Inputs: `00-brief.md`, `01`–`05`, `app/HARNESS.md`, `app/src/harness/types.ts` (target = `AppDiagram`).
Date: 2026-12-04.

---

## 0. Framing: where spatial agency is safe to give

The research gives us a map of what the model can and cannot do. These are the constraints both concepts are built around:

| The LLM is good at | The LLM is bad at | Source |
|---|---|---|
| Choosing what goes together, in what order, and in which tier | Pixel arithmetic, packing, free-space reasoning | 02 §1 (FloorplanQA 5–45% on free space) |
| **Absolute, coarse, discrete** positions | Relative moves and multi-hop relation chains | 02 §1 (Layout Agents 2.9 vs 1.7; StepGame) |
| **Reading** an ASCII grid | **Writing** an ASCII grid: 29% construction, and it collapses with size and with edges | 02 §1 (2604.14641, Stuck in the Matrix, PlanarBench) |
| Named-property syntax it saw in pretraining (CSS) | Invented notations | 02 §2 (LayoutGPT ablation), 04 §1.3 |
| Story, emphasis, "what the reader should see first" | Routing edges | 01 TL;DR #2 (everyone) |

Where "samey" diagrams come from: auto-layout engines optimise *crossings*, so every graph converges to the same Sugiyama look. The owner's row/col grid has a different version of the same problem. Every node is one cell and every cell is the same size, so there are no spans, no meaningful whitespace and no hero element, and diagrams look like spreadsheets (02 §6: "everything looks like a spreadsheet").

What makes a diagram "interesting" is **composition**:
- asymmetric spans (a wide core band, a narrow isolated cloud column)
- deliberate isolation gutters (strict separation of the AWS plane)
- a hero element
- radial motifs (CloudVision hub)
- mirrored sites
- a reading path

All of these can be stated **discretely**.

Both concepts below give the LLM composition. They differ in *how much* freedom, and therefore in how much hygiene the engine must enforce.

| | Concept A: **AREA MAP** | Concept B: **STAGE DIRECTIONS** |
|---|---|---|
| LLM authors | A small `grid-template-areas` map (macro composition) plus an inner arrangement per area | Pins on a 0–100 stage, composition motifs, and relational verbs |
| Geometry model | Two-level grid: tracks with spans, then flex/grid inside each area | Constraint solve with anchors fixed and the rest filled in (TALA-style) |
| Freedom | Medium-high, always grid-aligned | High: non-grid, radial and island compositions |
| Hygiene cost | Low (most of it falls out of the grid) | Higher (needs separation, a real router, and fidelity accounting) |
| Default loop | 1-shot, plus an optional patch | 1-shot "blocking", plus a bounded read-back loop (≤2) |

Both share one **edge, flow and panel grammar** and one **post-processing library** (§3). Build that once.

---

## 1. Concept A — AREA MAP ("the LLM lays out the magazine page")

### 1.1 Thesis

The LLM draws the **page composition** as a tiny CSS-`grid-template-areas` map, typically 4–6 rows by 3–6 columns, with one word per cell naming an area. It then describes *how each area arranges its contents* using flexbox and grid vocabulary (`row`, `col`, `grid:N`, `tiers`, `hub`, `pair`). The engine sizes tracks from measured content, packs each area, aligns across areas, routes edges through the gutters between areas, and docks panels. Every structural choice the LLM writes is preserved literally. The engine only computes geometry, as 01 §5 recommends ("the compiler must not re-interpret intent").

**Why it beats the current row/col approach**
- **Spans.** An area can cover 4×1 cells (a full-width core band) or 1×3 cells (a tall, isolated AWS column). The flat row/col grid cannot express "this thing is big and that thing is off to the side".
- **Holes.** A `.` cell is designed whitespace. It is how you say "strict separation" visually without inventing a box.
- **Two-level grid.** The macro grid is small, which avoids the accuracy cliff for large grids (02 §1, Stuck in the Matrix). Micro arrangement is local: a 2-column grid of OCAs, a hub-and-spoke ops cluster. This is exactly what 02 §8.2 and 05 §5.3 recommend: "make the grid per group, not global".
- **Panels are cells too.** BoM, risks and flow steps are areas in the same map. The LLM decides whether panels sit as a bottom strip, a right rail or a corner, and they can never overlap the topology because they occupy their own tracks.

**Being honest about "the LLM writes ASCII"**

Research says self-drawn ASCII is unreliable (29% construction accuracy, collapsing with grid size and especially with edges). AREA MAP is designed to stay on the safe side of every one of those findings:
1. **No edges in the map.** Edge count is the main difficulty driver (PlanarBench, r = −0.85), and the map holds zero edges.
2. **No nodes in the map.** Only about 4–10 area *names*. Each row is one line of 3–6 space-separated words, which makes it a tokenised table, not character art.
3. **The format is in pretraining.** `grid-template-areas` is common CSS (the LayoutGPT CSS effect).
4. **Hard caps with a forgiving parser:** ≤6×6 cells. Ragged rows are padded. Non-rectangular areas are repaired to their bounding box when that box is free, and otherwise split. Every repair is reported.
5. **The engine echoes the *resolved* map back** in the report. The model is good at reading maps, so a one-shot patch round can rely on that.
6. **Escape hatch:** `area X at=r2c1 span=3x1` expresses the same thing without drawing. The prompt says to use it when the map would exceed 6×6.

### 1.2 IR grammar (line DSL, Mermaid/D2-flavoured; see 04 §1.3 on line DSLs vs JSON)

```
doc        := plan* header map areaDecl* nodeDecl* edgeStmt* extra*
plan       := "#" text                                  # free-text plan FIRST (in-call CoT), ≤12 lines
header     := 'title "' text '"'  NL  'frame ' ('16:9'|'4:3'|'A4L'|'wide')
map        := "map" NL ( "  " cell (" " cell)* NL ){1,6} "end"      # ≤6 cols; cell = areaId | "."
areaDecl   := "area " id ( ' "' label '"' )? attr*
   attrs:  tone=<Tone>  variant=site|zone|tier|plane|cluster|none
           layout=row|col|grid:N|tiers|pair|hub:<nodeId>|ring|free     # inner arrangement
           justify=start|center|end|between   valign=top|center|bottom
           density=tight|normal|airy           in=<areaId>             # nesting: sub-area inside an area
           at=r<row>c<col> span=<w>x<h>        # escape hatch instead of map cells
           panel=bom|risks|flow:<flowId>|legend|notes                  # area renders as a note node
nodeDecl   := "node " id ( ' "' label '"' )? attr*
   attrs:  in=<areaId> (required)  sku=<model>  icon=<IconKind>  tone=<Tone>
           sub="text"  badges=a,b  emphasis  count=N (repr. node "×N")
           pair=<nodeId>  tier=<int>  (only for layout=tiers)  order=<int>
           range: id = base[1..4] and label may use {i}
edgeStmt   := "link " a ("->"|"--") b attr*            # -> directed, -- undirected (cable)
            | "mesh " areaOrIds ("->"|"--") areaOrIds attr*   # engine renders full mesh or bundle
   attrs:  kind=<LinkKind>  "label"  speed=10G|25G|100G|400G  dashed  emphasis
extra      := 'flow ' id ' "' title '" : ' id (" > " id)+          # ordered hops, overlay only
            | 'risk ' id ' on=' id(,id)* ' sev=high|med|low "' text '"'
            | 'bom ' sku ' qty=' N (' role="' text '"')?             # optional override; else auto from nodes
            | 'note "' text '"' (' on=' id)?                          # ≤3 callouts, ≤140 chars
            | 'align ' id ' with ' id ' on=x|y'                       # rare cross-area alignment hint
```

Rules the parser enforces silently: unknown attributes are dropped and reported; `sku` is fuzzy-matched to `ARISTA`, which sets the icon and badges (deep buffer → `VOQ`); unknown `in=` falls back to the first non-panel area; edges with missing endpoints are dropped and reported.

### 1.3 Example IR for P1 (Netflix), 44 lines

```
# Story: two planes. Left 4/5 = Open Connect data plane read top->down (Internet, peering, core, OCA).
# Right column = AWS control plane, isolated by an empty gutter cell; Direct Connect is the ONLY bridge.
# Studio east-west fabric hangs bottom-centre off the core. Day-2 tools as a hub in the right rail.
# Panels form a bottom strip. One flow: control request -> OCA stream -> ISP.
title "Netflix Open Connect on Arista — split-plane architecture"
frame 16:9
map
  inet   inet   inet    .      aws
  edge   edge   edge    .      aws
  core   core   core    core   dx
  oca    oca    studio  studio ops
  bom    bom    risks   flow   ops
end
area inet   "Internet · IXP & transit"          tone=slate  layout=row justify=center
area edge   "Peering edge · R-series deep buffer" tone=amber variant=tier layout=row justify=center
area core   "Core / spine · eBGP L3LS + EVPN"    tone=blue  variant=tier layout=row justify=between
area oca    "Open Connect PoP"                   tone=green variant=site layout=tiers
area studio "Studio media fabric (optional)"     tone=pink  variant=zone layout=pair
area aws    "AWS control plane"                  tone=teal  variant=plane layout=col
area dx     "Direct Connect"                     tone=teal  variant=none layout=row
area ops    "Day-2 · CloudVision / AVD / gNMI"   tone=amber variant=zone layout=hub:cvp
area bom    panel=bom
area risks  panel=risks
area flow   panel=flow:f1
node ixp in=inet "IXP (AMS-IX, DE-CIX)" icon=internet
node tr  in=inet "Transit A / B" icon=cloud
node isp in=inet "Eyeball ISPs" icon=user
node pe[1..2] in=edge "PE-{i}" sku=7800R3 badges=RPKI,GShut
node sp[1..4] in=core "Spine-{i}" sku=7280R3
node lf[1..2] in=oca  "OCA leaf {i}" sku=7060X5 tier=0 pair=lf1
node ocas in=oca "OCA appliances" icon=cdn count=48 tier=1 emphasis
node st[1..2] in=studio "Studio leaf {i}" sku=7050X4 pair=st1
node api in=aws "Control APIs (steering)" icon=service
node dxr in=dx  "DX edge" sku=7280R3A sub="2×10G DX"
node cvp in=ops "CloudVision" icon=controller
node avd in=ops "AVD GitOps" icon=service
node tel in=ops "gNMI / OpenConfig" icon=database
link ixp -- pe1 kind=peering "PNI/IXP 400G"
link tr  -- pe2 kind=peering "Transit 2×100G"
mesh edge -- core kind=lag "4×400G LAG/spine"
mesh core -- lf1,lf2 kind=physical "eBGP 100G"
link lf1 -- ocas kind=lag "LACP 2×100G"
mesh core -- studio kind=overlay "EVPN-VXLAN"
link api -> dxr kind=wan "control only"
link dxr -- sp4 kind=wan "DX, no route leak"
mesh ops -> core,edge kind=mgmt
flow f1 "Steering request → OCA stream → ISP" : api > dxr > sp4 > lf1 > ocas > lf1 > sp1 > pe1 > isp
risk r1 on=dxr sev=high "Single DX = control-plane SPOF; dual DX + BFD"
risk r2 on=pe1,pe2 sev=med "Peering surge; deep-buffer R-series sized for 2× peak"
risk r3 on=ocas sev=med "OCA LAG hashing polarisation; resilient ECMP"
note "Strict separation: no routes AWS ↔ OCA" on=dx
```

### 1.4 Master prompt (PROMPT.md) — outline

Target size is 6–9k tokens: static and cacheable (04 §1.7 says a prefix of ≥4,096 tokens triggers implicit caching).

1. **Role and output contract.** "Write ONLY the DSL. First write `#` plan lines (story, reading direction, what is hero, what is isolated), then title/frame/map, then areas, nodes, edges, extras."
2. **Composition rules**, the part that buys "interesting":
   - Think like a magazine layout. Choose the **hero** (largest span) and the **isolated** thing (surround it with `.`).
   - Put panels in their own tracks as a strip or a rail.
   - Spans express importance; `.` expresses separation.
   - Tiers read top-down (Internet at the top) and flows read left to right.
   - Mirror identical sites.
   - ≤6×6 cells. ≤8 topology areas. ≤25 visible nodes. Collapse repeats with `count=N`.
   - "Do not draw nodes or edges in the map."
3. **Inner layout cookbook.** A one-line visual of each `layout=` value (row, col, grid:N, tiers, pair, hub, ring) and when to use it.
4. **Vocabulary tables.**
   - `Tone` with semantic meaning, using the zone table from 05 §3.2.
   - `variant` styles: physical = solid, logical = dashed.
   - `LinkKind` with dash and colour meaning, from 05 §3.4.
   - `IconKind` enum.
   - Budgets: ≤2 flows, ≤3 risks, ≤3 notes, labels ≤18 characters.
5. **Catalog injection.** Paste `catalogBrief()` as a compact table, plus role guidance: "R-series deep buffer → peering edge/DCI/storage leaf. X-series → spine/leaf/latency-sensitive. 7130 → media. 720XP → OOB." Instruct "write `sku=` exactly as in the table" (no enum; 04 §1.4).
6. **Composition presets gallery.** 6 small maps (tiered, split-plane, multi-site mirrored, hub-and-spoke, river/pipeline, inset-detail), each with one sentence on when to use it. Say "start from a preset, then *deviate deliberately*": the point is variety, not copying.
7. **Two full worked examples.** One network (a P2-like multi-DC) and one short non-fabric example (a pipeline). Not P1, to avoid leaking the test.
8. **Common mistakes:**
   - non-rectangular areas
   - a map wider than 6
   - a node in a panel area
   - enumerating 48 OCAs
   - a full mesh with more than 16 links written as `link` lines instead of `mesh`
   - edge labels longer than 18 characters
   - putting BoM text in nodes
9. **Patch mode appendix**, used only in the optional round. The model receives a report and may emit only `set`, `move`, `map` (replace the whole map) and `drop`.

### 1.5 Engine / compiler algorithm (deterministic, about 1 ms–50 ms)

1. **Parse and normalise.**
   - Tokenise lines and expand ranges `pe[1..2]`.
   - Resolve SKUs against the catalog (fuzzy match), which also derives `icon`, `badges` and `model`.
   - Collect a `repairs[]` log.
2. **Map repair.**
   - Pad ragged rows with `.`.
   - For each area id, compute the bounding box of its cells. If the box contains only that id or `.`, claim the whole box. Otherwise keep the largest rectangle that contains only that id and report the rest.
   - Areas declared but not in the map: if they have `at=`, place them there; otherwise append a new row at the bottom.
   - Areas in the map but not declared become empty decorative areas, and the engine warns.
3. **Measure nodes.** Width = clamp(150, 8·max(label, model+sub) chars + 56, 220), snapped to 8; height 64 (05 §3.1). A `count=N` node gets a stacked "×N" style through badges.
4. **Inner layout per area, bottom-up** (sub-areas first). Each layout returns an intrinsic size and child offsets relative to the area content box:
   - `row` / `col`: flex with gap.intra = 40 (tight 24, airy 64).
   - `grid:N`: balanced rows.
   - `tiers`: rows by `tier`, each row centred.
   - `pair`: two nodes with a 40 px gap. A pair inside a row stays adjacent.
   - `hub:X`: X in the centre, others on a ring at radius = max(w)/2 + 80, at angles evenly spread starting from −90°.
   - `ring`: same without a centre.
   - `free`: falls back to `grid` (reserved for Concept B).

   Area box = content + padding 24 + header 32 (05 §3.1). Panel areas get an intrinsic size from note content: the table rows of the auto BoM, risk lines, flow steps.
5. **Track sizing**, a simplified CSS grid algorithm:
   - (a) Each column's minimum = max intrinsic width of single-span areas in it.
   - (b) For multi-span areas, distribute the deficit equally across spanned tracks.
   - (c) Same for rows.
   - (d) Stretch to reach the `frame` aspect ratio by growing tracks that hold `.` or panels first (never topology tracks beyond 1.25× intrinsic).
   - (e) Gutter = gap.inter 96. A gutter next to `.` cells doubles, which makes isolation visible.
6. **Place.**
   - Area group node: position = track offsets, size = spanned tracks. Areas fill their cells, so edges line up across the page and that is what gives the "designed" look.
   - Contents are justified inside the area (`justify`, `valign`).
   - Everything is snapped to 8.
   - Nested areas use `parentId`, with positions relative to the parent (HARNESS convention).
7. **Cross-area alignment pass.** A cheap and important step for the "engineered" look:
   - For vertically stacked areas that share columns (edge→core→oca), shift each child row horizontally so the barycenter of its connected neighbours above lines up, clamped inside the area. If within 24 px, snap to the exact x of the neighbour. This puts spines centred over leaves (05 rule 13).
   - Apply explicit `align a with b` hints.
   - LLM order within a row is **never permuted**. Only offsets change.
8. **Edge routing, using the gutter channel graph.** The grid makes this simple:
   - **Intra-area:** floating straight (harness default). Use `path: 'orthogonal'` when |dx| and |dy| are both above 24.
   - **Adjacent areas, overlapping spans:** a straight vertical or horizontal segment across the gutter if no other box intersects it (check with an inflated AABB). This produces most tier links.
   - **Otherwise:** port on the side facing the target, then a perpendicular exit to the area border, then Dijkstra over the gutter graph (nodes = gutter intersections, cost = length + 200·bends), then entry into the target area. Emit `data.points` as an absolute polyline.
   - **Lane assignment:** edges sharing a gutter segment are sorted by their source coordinate and offset ±10 px around the gutter centre line. That gives no overlapping parallels and near-90° crossings at intersections.
   - **`mesh`:** if |A|·|B| ≤ 16, expand to straight edges (the canonical vendor fan, 03 §1.7). Otherwise emit **one bundle edge between the two area group nodes**, width 6, with the label "full mesh, …". A group is a node, so floating edges work.
9. **Label placement.** The renderer puts a polyline label at the midpoint of the *middle* segment.
   - Compute the label box (chars·6+14 by 16) at that spot. If it collides with any node box or an earlier label, pick the longest free segment instead and **insert collinear points** so that segment becomes the middle one.
   - For a straight edge, emit `points=[a, p1, p2, b]` with p1 and p2 straddling the chosen t ∈ {0.5, 0.35, 0.65, 0.25, 0.75}.
   - If nothing is free, move the label into a legend footnote (`e7: Transit 2×100G`) and report it.
10. **Flows overlay** (05 rule 34).
    - For each hop pair, look up the existing edge and copy its geometry offset by 6 px perpendicular into a new `kind: 'flow'` edge with `step: i`, tone from the Okabe-Ito order, and `animated`.
    - If a hop has no edge, route it as in step 8 and report `FLOW_HOP_NO_LINK`.
    - The flow panel note lists the numbered steps.
    - Non-flow edges are **not** dimmed in the base view. The flow view is a separate output (`meta.notes` lists the view filter).
11. **Panels as note nodes.**
    - `bom` builds a table from nodes: group by `model`, qty = sum of `count` or 1 for each range member, role from the area label, then apply `bom` overrides.
    - `risks` produces lines `⚠1 Single DX…`, and adds a `⚠1` badge to the risk's anchor nodes (tone red on the badge chip only).
    - `legend` is auto-generated from the tones and LinkKinds actually used (05 rule 26). If the LLM did not declare a legend area, dock it into the largest panel or a `.` cell.
12. **Hygiene sweep and lints.**
    - Any residual node/node overlap means a bug, so the sweep resolves it by pushing within the area and growing the track.
    - Compute the metrics in §4. Write `meta.notes = JSON {repairs, lints, resolvedMap, metrics}`.
13. **Output:** `AppDiagram`. Parents come before children (compile.ts sorts this anyway).

### 1.6 How it answers the open questions

- **Algorithm vs freedom.** The LLM owns the *composition algorithm*: which preset, how it deviates, spans, holes and the inner layout per area. The engine owns geometry. Inside areas the engine is a fixed algorithm (flex/tiers/hub) that the LLM *chooses* per area, so tiered networks still get Sugiyama-like tidiness locally.
- **1-shot vs staged.** One call by default. The plan is written in-call through `#` lines, consistent with the owner's "big rich prompt" finding and with 04 §1.2. There is an optional single patch round only if `score < threshold`. It is triggered by machine lints (`AREA_SPARSE oca 18% fill`, `LONG_EDGE e12 crosses 3 gutters`, `ASPECT 2.9 vs 1.78`), and the model sees the resolved map plus the lints.
- **Rigid vs agentic.** Rigid pipeline, with at most one patch turn and revert-if-worse. Most errors are repaired silently (map repair, SKU fuzzy match), but **every repair is listed** so the model never fights an invisible compiler.
- **Editing.**
  - Store the IR in `meta.notes`.
  - Chat edits produce ops on the IR (`move node X to area Y`, `map` row edits, `set area.layout`) and are then recompiled. The result is deterministic, and changes are *local by construction*: the worst case is one track resizing, which shifts neighbours rigidly without any reflow.
  - A user drag is stored as `nudge=dx,dy` (in 8 px units) on the node, relative to its area, so it survives recompiles. Dragging an area onto another cell is a `map` edit.

### 1.7 Risks

| Risk | Mitigation |
|---|---|
| Map construction errors (ragged rows, L-shapes) | Caps, repair to bbox or largest rectangle, echo the resolved map, `at=` escape hatch |
| "Still a grid": diagrams look boxy and samey | Preset gallery with *deviate deliberately*; hub/ring/pair inner layouts; `.` holes; a variety metric (§4) to measure it rather than guess |
| Sparse areas, because a wide track is forced by its widest neighbour | `justify=between`, a density lint (`AREA_SPARSE`), and the stretch policy grows `.` or panel tracks first |
| Long cross-page edges (for example `ops` → `core`) | `mesh` to area becomes one bundle edge; gutter router with lanes; lint `LONG_EDGE` |
| The LLM puts a node in the wrong area semantically | Not fixable by geometry. The plan lines, and the patch round's report, list each area's members |
| Panels squeeze the topology | Panels have their own tracks; the stretch policy keeps topology tracks ≤1.25× intrinsic |

### 1.8 Implementation estimate (one agent, about 1.5 h)

| Module | LOC |
|---|---|
| Parser, ranges, SKU resolve, repairs | 150 |
| Map repair and track sizing | 120 |
| Inner layouts (row/col/grid/tiers/pair/hub/ring) | 150 |
| Placement and cross-area alignment | 80 |
| Gutter router, lanes and straight shortcuts | 160 |
| Label placement trick | 50 |
| Shared lib (flows, panels, legend, metrics, §3) | about 250 |
| PROMPT.md | 1 file |
| **Total** | about 950 LOC |

A first screenshot can be shown at about 45 min if the gutter router is stubbed with harness `path:'orthogonal'`.

---

## 2. Concept B — STAGE DIRECTIONS ("the LLM blocks the scene, the engine handles the stagecraft")

### 2.1 Thesis

The LLM acts like a stage director, in three layers:

1. **Pins.** It pins a few *anchors* (groups or key nodes) on a coarse **0–100 stage**, using CSS-named center coordinates `x=` and `y=` with y increasing downward. This is the TALA "lock some" mode, and the research shows absolute coarse positions beat relative moves (02 §1).
2. **Motifs.** It arranges members locally with composition **motifs**: `row`, `col`, `grid`, `pyramid`, `ring`, `fan`, `mirror`, `river`, `ladder`.
3. **Verbs.** It ties things together with a few tldraw/Bluefish-style **verbs**: `place … below … `, `align`, `distribute`, `apart`, `order`.

A deterministic constraint solver resolves this to coordinates. Everything unpinned is **filled in** by the engine from connectivity. The engine then separates overlaps, hugs groups, routes edges on an obstacle grid, places labels, and returns a **read-back report**. That report contains an ASCII minimap, which the model *reads* well, and a per-statement *fidelity table*.

**Why it beats the current row/col approach and enables more interesting diagrams**
- Compositions that no grid can express: an **island** (AWS top-right, separated by `apart min=xl`), a **radial** ops hub, a **pyramid** data plane, a **river** flow along the bottom edge, **mirrored** DCs, and a fan from a single PoP to many ISPs. This is the Eraser argument ("storytelling intent, fit to a slide") without Eraser's per-node coordinates.
- Pins cover only about 3–7 anchors, not about 30 nodes. So the LLM does coordinate reasoning at a size where it is reliable. It never does packing or free-space reasoning.
- **Editing is the strongest of all concepts.** A user drag simply *becomes a pin*, so the IR and the canvas never diverge.

**Being honest about the weaknesses**
- Relative constraints are easy to state and hard to keep globally consistent (StepGame multi-hop). The mitigations:
  - Verbs may reference at most one anchor each.
  - Chains are limited to depth 2 from a pin.
  - The solver, not the LLM, achieves global consistency.
  - Conflicts are **dropped and reported** rather than half-satisfied silently. This is the reverse of WebCola's soft-constraint failure mode (03 §1.6).
- This concept *needs* the loop more than Concept A does. Hence the read-back report.

### 2.2 IR grammar

```
doc       := plan* header (groupDecl | nodeDecl)* (motif | pin | verb)* edgeStmt* extra* panelDock*
header    := 'title "' text '"' NL 'stage ' ('16:9'|'4:3'|'wide') (' dir=TB'|' dir=LR')?
groupDecl := "group " id ' "' label '"' attr*        # tone, variant, in=<groupId>  (groups HUG their members)
nodeDecl  := (same as Concept A, but in=<groupId> optional)
motif     := kind " " targetGroup? ":" ids  attr*     # arranges ids as a rigid local cluster
   kind:   row | col | grid cols=N | pyramid (ids = groups, stacked & centred) |
           ring around=<id> | fan from=<id> side=top|bottom|left|right |
           ladder (pairs side by side, rows) | river (L→R chain, even spacing) |
           mirror <groupB> of <groupA> axis=x|y   (copy relative arrangement)
   attrs:  gap=xs|s|m|l|xl   align=start|center|end
pin       := "pin " id " x=" 0..100 " y=" 0..100 ( " w=" 0..100 )?   # CENTER of node/group on stage
verb      := "place " id " " ("above"|"below"|"left-of"|"right-of") " " ref ( " gap=" g )? ( " align=" a )?
           | "align " ids " on=" ("x"|"y"|"top"|"bottom"|"left"|"right")
           | "distribute " ids " along=" ("x"|"y")
           | "apart " id " " id " min=" g            # separation (visual isolation)
           | "near " id " " id                       # soft attraction
           | "order " id (" < " id)+ " on=" ("x"|"y")
panelDock := "panel " ("bom"|"risks"|"flow:"id|"legend"|"notes") " dock=" ("right"|"bottom"|"left") ( " order=" N )?
edgeStmt, extra := identical to Concept A (link, mesh, flow, risk, bom, note)
gap tokens := xs=16 s=40 m=64 l=96 xl=160 (px, engine-side only; the LLM never sees px)
```

Stage semantics, stated in the prompt:
- (0,0) is top-left and (100,100) is bottom-right of the *topology* area. Panels dock outside it.
- 1 stage unit ≈ 1% of the final topology width or height. The engine picks the scale from content.
- Pins mean "roughly here". A displacement of up to 6 units is considered faithful.

### 2.3 Example IR for P1 (Netflix), 46 lines

```
# Story: "fat video pipes, one thin control thread". Data plane = centred pyramid on the left
# (Internet top -> peering -> core -> OCA pod), hero = OCA pod. AWS = small island top-right, kept
# far apart; DX is the single bridge (a long, lonely line — the picture IS the separation).
# Studio fabric hangs bottom-right under core. CloudVision = hub with spokes, bottom-left corner.
title "Netflix Open Connect on Arista — split-plane architecture"
stage 16:9 dir=TB
group dp     "Open Connect data plane"           tone=slate variant=plane
group inet   "Internet · IXP & transit"          tone=slate in=dp
group edge   "Peering edge · R-series"           tone=amber variant=tier in=dp
group core   "Core / spine · eBGP L3LS + EVPN"   tone=blue  variant=tier in=dp
group pod    "OCA pod"                           tone=green variant=cluster in=dp
group aws    "AWS control plane"                 tone=teal  variant=site
group studio "Studio media fabric (optional)"    tone=pink  variant=zone
group ops    "Day-2 operations"                  tone=amber variant=zone
node ixp in=inet "IXP (AMS-IX)" icon=internet
node tr  in=inet "Transit A / B" icon=cloud
node isp in=inet "Eyeball ISPs" icon=user
node pe[1..2] in=edge "PE-{i}" sku=7800R3 badges=RPKI,GShut
node sp[1..4] in=core "Spine-{i}" sku=7280R3
node lf[1..2] in=pod "OCA leaf {i}" sku=7060X5
node ocas in=pod "OCA appliances" icon=cdn count=48 emphasis
node api in=aws "Control APIs" icon=service
node dxr in=aws "DX edge" sku=7280R3A sub="2×10G DX"
node st[1..2] in=studio "Studio leaf {i}" sku=7050X4
node cvp in=ops "CloudVision" icon=controller
node avd in=ops "AVD GitOps" icon=service
node tel in=ops "gNMI collector" icon=database
row inet: ixp tr isp gap=m
row edge: pe1 pe2 gap=l
row core: sp1 sp2 sp3 sp4 gap=m
fan pod from=lf1: ocas side=bottom
row pod: lf1 lf2 gap=s
pyramid dp: inet edge core pod gap=l
col aws: api dxr gap=m
ladder studio: st1 st2
ring ops around=cvp: avd tel
pin dp x=36 y=50
pin aws x=88 y=14
pin ops x=10 y=88
place studio below core gap=l align=end
apart aws dp min=xl
align dxr sp4 on=y
link ixp -- pe1 kind=peering "PNI/IXP 400G"
link tr  -- pe2 kind=peering "Transit 2×100G"
mesh edge -- core kind=lag "4×400G LAG/spine"
mesh core -- lf1,lf2 kind=physical "eBGP 100G"
link lf1 -- ocas kind=lag "LACP 2×100G"
mesh core -- studio kind=overlay "EVPN-VXLAN"
link api -> dxr kind=wan "control only"
link dxr -- sp4 kind=wan "DX, no route leak"
mesh ops -> dp kind=mgmt
flow f1 "Steering → OCA stream → ISP" : api > dxr > sp4 > lf1 > ocas > lf1 > sp1 > pe1 > isp
risk r1 on=dxr sev=high "Single DX = control-plane SPOF; dual DX + BFD"
risk r2 on=pe1,pe2 sev=med "Peering surge; size deep buffers for 2× peak"
risk r3 on=ocas sev=med "LAG hash polarisation; resilient ECMP"
panel legend dock=right order=1
panel flow:f1 dock=right order=2
panel risks dock=right order=3
panel bom dock=bottom
```

The two examples encode the same semantics but different compositions: a page grid in A, an island with a pyramid in B. Rendering both for P1 is itself a useful experiment on "samey".

### 2.4 Master prompt (PROMPT.md) — outline

Target size is 7–10k tokens, static.

1. **Contract.** Plan lines first; then declarations; then motifs, then pins, then verbs; then edges and extras; panels last.
2. **The stage.** A drawing of the 0–100 stage with y pointing down and pins as centres. State explicitly: "pin only 3–7 anchors (top-level groups or a hero node); never pin every node." Use the Gemini-native mental model of normalised boxes (02 §2), but name the fields `x=`/`y=`, CSS-style.
3. **Motif cookbook.** Each motif with a 3-line ASCII thumbnail *shown* to the model, which uses its reading strength. Include when to use it: pyramid → tiered fabric, ring → management hub, fan → one-to-many, river → pipelines and flows (P2 upload path), mirror → DC1/DC2, ladder → MLAG pairs.
4. **Verb rules.**
   - Each verb references at most one anchor.
   - At most 8 verbs in total.
   - Prefer motifs over verbs.
   - `apart` is how to show isolation.
   - Gap tokens only.
   - "If two statements could conflict, keep the one that tells the story."
5. **Composition principles**, the "interesting" part:
   - Pick a hero (largest, emphasised, near the optical centre, about (40,50)).
   - Use asymmetric balance (a heavy left mass against a light island at the top right).
   - Leave ≥15% empty stage as breathing room.
   - The reading path follows the main flow.
   - Never pin two anchors closer than 20 units unless one contains the other.
6. **Vocabulary, catalog, budgets:** same as Concept A §1.4 items 4–5.
7. **Three worked examples** with *different* compositions (island + pyramid; mirrored sites + river flow; hub-centric), not the test prompts.
8. **Read-back literacy.** An example report (minimap + fidelity table + lints) and an example patch response. This teaches the loop protocol in-prompt, so no tool fetching is needed.
9. **Common mistakes:**
   - y-up confusion
   - pinning every node
   - verb chains (`place a below b`, `place b below c`, …)
   - `apart` between nested groups
   - writing pixel values
   - enumerating mesh links

### 2.5 Engine / solver algorithm (deterministic; fixed iteration order, no randomness)

1. **Parse and normalise** (shared parser with Concept A; different statement handlers). Validate references and fuzzy-match SKUs. Every statement gets an index `#k` used by the fidelity table.
2. **Measure nodes** (as in A §1.5 step 3).
3. **Build clusters bottom-up from motifs.** Each motif yields a rigid cluster with member offsets:
   - `row`/`col`/`grid` work as flex.
   - `pyramid` stacks child groups vertically, centred, with gap.
   - `ring` uses the same geometry as A's hub.
   - `fan` places targets in an arc on `side`.
   - `river` is a row with arrows-friendly spacing of 96.
   - `ladder` is pairs in rows.
   - `mirror` copies B's relative offsets from A by mapping members in declaration order.

   Groups that have no motif get a default: `grid` with cols = ceil(√n). A group's size = cluster bbox + pad 24 + header 32. Nested groups become sub-clusters, so the result is a tree of rigid clusters.
4. **Stage scale.** Topology width W = max(sum of top-level cluster widths × 1.6, 1400). H = W / aspect. Stage unit = W/100 horizontally and H/100 vertically.
5. **Initial placement.**
   - (a) Pinned clusters go to their pin centre.
   - (b) Verbs resolve breadth-first from pinned items (`place X below Y gap` sets X's centre from Y's box plus gap and alignment). Chains deeper than 2 are cut and reported (`VERB_CHAIN #31`).
   - (c) **Fill-in** for anything still unplaced: the barycenter of placed neighbours by edge count, offset in the `dir` direction by their tier relation. With no neighbours, the item goes to the largest empty stage region (a coarse 10×10 occupancy grid).
6. **Constraint relaxation** (position-based dynamics, 120 iterations, fixed order). Each iteration:
   - (a) Alignment and `order` constraints are projected, with pin weight 4, verb weight 2, fill-in weight 1.
   - (b) `apart` minimum distance between bounding boxes.
   - (c) **Hard non-overlap** between sibling clusters, separated along the axis of least penetration (VPSC-style), with displacement split by inverse weight. Pinned items move least.
   - (d) Clamp into the stage.

   Stop when the maximum displacement is under 1 px.
7. **Conflict accounting.** For each statement, measure its residual:
   - pin: displacement in stage units
   - align: |Δ|
   - apart: shortfall
   - place: side violated?

   Statements whose residual exceeds tolerance after relaxation are **dropped**, and the relaxation is rerun without them (at most 2 reruns). Each is recorded as `DROPPED #k reason`. This keeps output honest instead of half-satisfying.
8. **Snap and finalise.** Snap cluster origins to 8 px, then run a final sweep-line overlap check over all node and group boxes (inflated by 8). Any residual overlap is resolved by pushing along x with a stable sort. Convert to `AppDiagram` nodes: groups as `type:'group'` with width/height, children with `parentId` and relative positions.
9. **Edge routing.** Positions are free, so the gutter router from A does not apply. Use an orthogonal **A\* router on a 16 px occupancy grid**:
   - Obstacles are node boxes inflated by 12 px. Group borders are passable only at the endpoints' own groups (05 rule 21) or at a cost.
   - Cost = length + 300·bend + 60·cell reuse. Cell reuse acts as soft lane separation.
   - Ports are on the side facing the target.
   - Shortcuts: if |dx| ≤ 8 or |dy| ≤ 8 and the straight line is free, use straight. Mesh within the ≤16 rule uses straight floating fans. Larger meshes become a bundle edge between groups (as in A).
   - Simplify collinear points and emit `data.points`.
   - At ≤30 nodes and a grid of about 150×90 cells, this runs in well under 100 ms.
10. **Labels, flows, panels, legend:** shared library (A §1.5 steps 9–11). Panels dock outside the topology bounding box in a right rail (360 px) or bottom strip, as note nodes stacked by `order` with a 24 px gap.
11. **Read-back report**, stored in `meta.notes` and fed to the loop:
    - **ASCII minimap**, 60×24 characters, of the *resolved* layout. Group borders are drawn with `+-|`, nodes with short ids, empty space with `.`. The model reads this well (02 §1: a *provided* grid raised QA from 75% to 84%).
    - **Fidelity table:** `#k statement | status ok/moved N/dropped | residual`.
    - **Lints**, keyed by id: `OVERLAP`, `EDGE_THROUGH_NODE`, `CROSSINGS=n (minAngle)`, `LABEL_MOVED_TO_LEGEND`, `STAGE_EMPTY_QUADRANT`, `ASPECT`.
    - **Score** (§4).

### 2.6 How it answers the open questions

- **Algorithm vs freedom.** This concept gives the most freedom while keeping the guarantees.
  - The LLM chooses the *composition*: anchors, motifs and relations.
  - The engine fills in everything the LLM left unsaid, using an algorithm (barycenter fill-in plus relaxation).
  - The algorithm *yields* to the LLM: pins carry the highest weight. When a statement cannot be satisfied, it is dropped explicitly rather than silently overridden.
- **1-shot vs staged.**
  - Generation is one call (the blocking pass). It works 1-shot most of the time because unpinned content is filled in by the engine.
  - An optional *staged* variant: call 1 = inventory + plan (nodes, edges, flows, risks), call 2 = composition only (groups, motifs, pins, verbs) with the inventory in context. Try this only if 1-shot composition quality is weak. It is the 04 Pipeline C pattern.
- **Rigid vs agentic.** A bounded agentic loop:
  - At most 2 patch rounds, triggered by `score < τ` or any `DROPPED`/`OVERLAP`/`EDGE_THROUGH_NODE`.
  - The input is a *fresh* context: system prompt + current IR + read-back report only, no history (04 §1.2 multi-turn degradation).
  - The output is patch statements only: `pin`, `unpin`, `place`, `drop #k`, `motif` replace, `apart`.
  - Revert if the score worsens; the Sorted paper's oscillation lesson (02 §5) applies.
  - Optional final vision check of the rendered PNG with an ID overlay, capped at 3 issues.
- **Editing.**
  - The canvas and the IR are isomorphic at the anchor level. A user drag of a group or node becomes `pin id x= y=` (stage units, quantised to 1, plus an exact px offset stored in node data for pixel fidelity).
  - Chat edits produce IR patches, then a re-solve with **all previous resolved positions used as weak pins** (weight 0.5). Unrelated content stays put, which avoids the Splotch/ablauf global-reflow trap.

### 2.7 Risks

| Risk | Mitigation |
|---|---|
| Conflicting or over-constrained statements, which cause oscillation | Drop-and-report, at most 2 reruns, revert-if-worse in the loop |
| Multi-hop verb chains (StepGame) | ≤1 anchor per verb, depth ≤2, prompt prefers motifs |
| Free layouts produce messier routing (diagonal relations, long detours) | A\* with bend penalty; ports facing the target; `align` verbs encouraged for linked anchors; lints `BENDS`, `EDGE_LENGTH_CV` |
| Pins crowd each other, causing big displacements | Prompt rule: anchors ≥20 units apart. Fidelity table makes the displacement visible |
| Loop drift and token cost | Fresh context, ≤2 rounds, patch-only grammar |
| Numbers in output triggering Gemini repetition loops (04 §1.4) | Only 3–7 small integers per diagram; plain-text DSL, not constrained JSON |
| Less predictable than A, since the same IR across code versions can shift | Fixed iteration order; golden-output tests on P1/P2 |

### 2.8 Implementation estimate (one agent, about 2 h)

| Module | LOC |
|---|---|
| Parser (shared with A) plus handlers | 120 |
| Motif clusters | 160 |
| Initial placement and fill-in | 90 |
| Relaxation solver with conflict accounting | 170 |
| Snap, sweep, AppDiagram emit | 70 |
| A\* orthogonal router | 150 |
| ASCII minimap and fidelity report | 80 |
| Shared lib | about 250 (reused) |
| **Total new** | about 850 LOC |

The loop is exercised in the harness by the agent itself acting as the "LLM": write the IR, compile, read `meta.notes`, write a patch, recompile. If time is short, cut `mirror` and `fan` first.

---

## 3. Shared pieces (build once, used by both)

- **Edge, flow, risk and BoM grammar and resolution**, the parser module.
- **Catalog resolution:** `ARISTA` fuzzy match → `model`, `icon`, `badges` (`deep buffer` → "VOQ").
- **Mesh rule:** ≤16 links → straight fan; otherwise a group↔group bundle (03 §1.7, 05 rule 19).
- **Label trick:** collinear point insertion to move the renderer's midpoint label, with a legend fallback.
- **Flow overlay** as offset copies of existing edge geometry with `step` badges, plus the flow panel note.
- **Panel builders:** BoM auto-aggregation, risks with `⚠n` badges on anchors, legend from the encodings used.
- **Metrics module (§4)**, which runs on any `AppDiagram`, so it can also score the owner's current row/col output as the baseline.

---

## 4. Metrics computable from `AppDiagram`

First resolve absolute boxes by walking the `parentId` chain. Device size is `data.width/height` or 150×64; groups and notes use `width/height`. Edge geometry is `data.points`, or straight between border points (mirroring `edges.tsx`), or a 3-segment approximation for `orthogonal`.

| Metric | Definition | Target |
|---|---|---|
| `overlaps` | Pairs of device/note boxes (inflated 8) that intersect, excluding ancestor pairs | 0 |
| `containment` | Children whose box exceeds the parent's inner box (pad 24, header 32) | 0 |
| `edgeThroughNode` | Edge segments that intersect a non-endpoint device box (inflated 10) | 0 |
| `crossings` / `minCrossAngle` | Segment intersections outside mesh/bundle edges; the smallest angle among them | ≤0.1·\|E\|, ≥60° |
| `bendsMean` | mean(points.length − 2) | ≤1 |
| `labelCollisions` | Label box at the renderer's midpoint rule (chars·6+14 × 16) intersecting nodes or other labels | 0 |
| `alignment` | Share of devices whose centre x or y equals (±2 px) another device's | ≥0.8 |
| `gridSnap` | Share of positions that are multiples of 8 | 1.0 |
| `proximityRatio` | min inter-group gap / max intra-group gap | ≥2 |
| `aspectErr` | \|bbox w/h − frame\| / frame | ≤0.15 |
| `density` | Σ node area / topology bbox area | 0.12–0.30 |
| `flowMonotone` | Share of flow hops whose step moves along the reading direction | ≥0.8 |
| `legendCoverage` | Encodings used == legend entries | 1.0 |
| `intentFidelity` | From `meta.notes`: share of LLM statements satisfied (A: area order/spans preserved, repairs count; B: pins within 6 units, verbs satisfied, drops) | ≥0.9 |
| **`compositionVariety`** | Signature = 4×4 histogram of normalised node-centre positions + group-area histogram + left/right mass balance. Variety = 1 − cosine(signature(P1), signature(P2)), compared also against the baseline row/col output | higher than the baseline |
| `asymmetryBalance` | \|mass centroid − bbox centre\| / diagonal. A *moderate* value (0.05–0.2) means a deliberate composition; 0 means symmetric sameness; above 0.3 means lopsided | 0.05–0.2 |

`compositionVariety` and `asymmetryBalance` exist so that "less samey" is measured rather than judged by eye. Combine them into a single score as a weighted sum: hygiene metrics as gates, and fidelity plus variety as the ranking term.

---

## 5. Recommendation

1. **Build Concept A first.**
   - It is the smallest step from the owner's working row/col approach: the same discrete mental model, plus spans, holes, local inner layouts and panels-as-cells.
   - Hygiene is almost free (grid-aligned, gutter routing).
   - It is fully 1-shot, which matches the owner's "big prompt, few steps" finding.
2. **Build Concept B second, reusing the parser and shared lib.** Compare it on P1 and P2 for `compositionVariety` against hygiene. If B wins variety without losing hygiene, the long-term answer is a hybrid: **A's area map as the default composition, with B's `pin`/`apart`/motif statements allowed inside or across areas as an escape hatch.** The hybrid IR is a strict superset, since `layout=free` in A means "use B's solver inside this area".
3. In both concepts the LLM never writes pixels, never routes, and never sees a silent repair. Every override is listed. That is the specific fix for pain point 1, "the compiler made it worse".
