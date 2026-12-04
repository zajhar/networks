# 10 — Engine-first concepts: the LLM writes meaning, the engine draws

Lens: **ENGINE-FIRST.** The LLM writes semantics plus light, discrete layout intent. A deterministic engine computes all geometry: sizes, positions, groups, routes, overlays and side panels. This document pushes that school as far as it goes and proposes two distinct concepts:

- **Concept A — "Tier Rails"**: a custom grid engine. The LLM writes a line DSL that already *looks like* the diagram (sites on a coarse macro grid, one line per tier row). The engine aligns tiers across sites, centres parents over children, collapses meshes and routes edges through gutters. No ELK.
- **Concept B — "Blueprints"**: an archetype library plus ELK. The LLM picks a reference-design blueprint (for example `regions-edge` or `split-plane`) and fills its named slots in a small YAML. The blueprint owns the macro composition, the standard wiring and the inter-slot trunk routes. ELK lays out the inside of each slot, once per template, so mirrored sites come out identical.

Inputs read: `00-brief.md`, `01`…`05`, `app/HARNESS.md`, `app/src/harness/types.ts` (plus `theme.ts`, `nodes.tsx`, `edges.tsx`, `catalog/arista.ts`, so that every geometry rule below matches what the renderer actually does).

---

## 0. What "looks like a hand-made Arista reference design" means, as engine features

Look at the AVD example topologies, Arista design guides and good vendor whitepapers. They look hand-made because of a short list of regularities. Each one below maps to a deterministic engine feature and never to an LLM instruction.

| Visual trait of a reference design | Engine feature (both concepts unless noted) |
|---|---|
| Tiers are perfectly level rows, **and DC1's spine row is level with DC2's spine row** | Global *tier rails*: one y per (macro-row, tier), shared by every site in that macro row (A does this natively; B gets it from the blueprint skeleton plus template reuse) |
| Spines sit centred over the leaves they serve; edge pairs sit centred over spines | Order-preserving barycentric centring (A: PAV isotonic pass; B: ELK Brandes-Köpf `BALANCED`) |
| Redundant pairs side by side with a short horizontal peer-link | `pair` is a first-class primitive: 2 nodes, a 32px gap and a short LAG peer-link labelled `MLAG` |
| Every device in a tier has the same width | Width per tier = max measured label width in that tier across all sites, snapped to 8 |
| Mirrored sites are *identical*, not just similar | A: `like=` clone; B: one ELK run per template, reused for every instance |
| Spine–leaf full mesh drawn as a clean straight fan, never orthogonal spaghetti | `mesh` primitive: ≤16 links → straight fan; 17–48 → bus rail; >48 → bundle edge between tier bands |
| Few, short, meaningful link labels ("2×400G", "DCI EVPN") | Label budget (≤18 chars) is enforced by the parser; long text goes to panels |
| Internet on top, management band at the bottom, legend in a corner | Fixed bands: `ext` row on top, `band` sites dock to the bottom, side rail on the right |
| Calm palette: R-series and X-series distinguishable, groups tinted | Tone derived from the catalog (R/deep buffer → amber; X → blue; services → zone tints); the LLM may override only with `tone=`, at most 5 hues |
| Flows drawn *on top* of the topology with numbered badges | Flow overlay: an offset polyline parallel to existing links, step numbers on each hop, plus a numbered step list in the rail |
| Text-heavy content (BoM, risks, Day-2) next to the drawing, not inside it | Side rail of `note` nodes, stacked and sized by the engine |
| 8px rhythm, generous tier gaps | Spacing tokens from `05 §3.1`: grid 8, intra 40, pair 32, tier 112, inter-site 96, pad 24, header 32 |

**Why both concepts should beat the owner's current row/col approach.** The owner's row/col placement works because it is *absolute, coarse and discrete*, and the research agrees (`02 §1`, Layout Agents 2.9 vs 1.7). It limits diagrams for three reasons:
1. it is one flat global grid, so accuracy drops as the grid grows ("Stuck in the Matrix");
2. the LLM has to put every node in a cell, including repeated devices and every mesh link;
3. the cells carry no *meaning*, so the engine can't centre, align across sites, collapse meshes or route through gutters.

Both concepts keep the discrete, absolute flavour. They make it **hierarchical and semantic** (site → tier → order), and they move every regularity in the table above into code.

---

## Concept A — "Tier Rails" (custom tier/lane grid engine + line DSL)

### A.1 Thesis

The LLM writes a **picture-shaped program**. Sites sit on a small macro grid (`at=col,row`). Inside each site, each line is one tier row with items in left-to-right order (`spine: pair sp … | …`). The text the model writes is a rough sketch of the final drawing, which plays to the model's strong side: it reads grids far better than it computes geometry. The model never deals with sizes, gaps, coordinates or link routing.

The engine applies the "reference design" rules deterministically:
- tier rails shared across sites;
- parents centred over children while the LLM's order is preserved;
- pairs and peer-links;
- clone-based mirroring;
- mesh collapse;
- gutter-channel orthogonal routing, used only where a straight line would hit something;
- flow overlays;
- a side rail.

It beats the current row/col approach because:
- the grid is *local* (per site, ≤7 cells per row), so it never becomes one large grid;
- repetition is expressed as primitives (`pair`, `x400`, `mesh`, `like=`), not enumerated;
- the engine knows what each row *is*, so it can centre, align and route like a human drafter;
- the IR is about 50 lines for P2.

Unlike the owner's failed "smart compiler", this engine **never reinterprets intent**. It does not move items between tiers, does not reorder items unless `order=auto` is set, and does not invent links. It only adds geometry.

### A.2 IR: the `rails` DSL (line-based, Mermaid/D2-flavoured)

**Why a line DSL and not JSON:**
- `04 §1.3`: JSON wrapping hurts reasoning, Gemini structured output has state-count and enum limits, and long structured outputs hit repetition loops.
- A line DSL streams naturally: each finished `site … end` block can be laid out provisionally.
- Errors can be tied to a line number, which is what ablauf found makes a diagram repairable.
- The syntax borrows from Mermaid (`%%` comments, `-->`-like link operators) and D2 (blocks, `key=value`), so it sits close to pretraining data.
- The one-line-per-tier-row form is the owner's proven row/col idea, made local.

#### Grammar (EBNF-ish; whitespace-insensitive except newlines)

```
file      := line*
line      := comment | title | tiers | site | block_end | row | link | mesh | flow | panel | panel_item
comment   := "%%" text                          # §PLAN goes here, first, 3-8 lines (free CoT, ignored by parser)
title     := "title" STR [ "sub=" STR ]
tiers     := "tiers" TIER{TIER}                 # global top->bottom order, e.g. tiers ext pop edge spine leaf svc
                                                # optional label: spine:"Spine layer"
site      := "site" ID STR "at=" INT "," INT [attr...]
             attrs: span=INT (columns) | kind=site|zone|plane|band | tone=TONE | like=ID (clone) | order=auto
block_end := "end"
row       := TIER ":" item { "|" item }         # only inside a site block; repeated TIER line appends
item      := dev | pair | svc | grp
dev       := "dev"  ID STR [MODEL] {iattr}      # one device
pair      := "pair" ID STR [MODEL] {iattr}      # expands to ID.1, ID.2 + peer-link (MLAG/HA)
svc       := "svc"  ID STR ICON {iattr}         # representative service node
grp       := "[" ID STR {gattr} ":" item { "," item } "]"   # tinted group box inside the row
iattr     := "x"COUNT  | "!" (emphasis) | "tone=" TONE | "badge=" WORD{","WORD} | "@"INT (column hint)
gattr     := "tone=" TONE | "cols=" INT
link      := REF OP REF [STR]                   # inside a site: local ids; top level: site.id
OP        := "--" physical | "==" lag | "~~" overlay | ".." mgmt | ">>" replication | "-w-" wan/dci | "-p-" peering
REF       := ID | ID "." ID | ID "." ID "." ("1"|"2")   # pair as a unit, or one member
mesh      := "mesh" TIERREF OP TIERREF [STR]   # e.g. mesh spine -- leaf "eBGP 2x400G/leaf"; engine picks fan/bus/bundle
flow      := "flow" ID STR ["tone=" TONE] ":" REF { ">" REF }      # max 2 flows, max 9 hops
panel     := "panel" ("bom"|"risks"|"notes"|"day2") STR [ "table:" COL { "|" COL } ]
panel_item:= "  row:" CELL { "|" CELL }  |  "  -" STR [ "@" REF ]  # @REF attaches a ⚠n badge to that node
ICON      := router|switch|spine|leaf|server|cloud|internet|firewall|storage|gpu|service|controller|cdn|user|queue|database
MODEL     := catalog SKU, fuzzy-matched (7280R3, 7060X5 …)
```

Semantics worth stating precisely (all of them go into the prompt):
- **Ids are namespaced by site**: `sp` inside `site dca` is `dca.sp`. `like=dca` clones every row and every intra-site link of `dca` into the new site, renaming the `dca.` prefix. Clones are pure: the clone block may add rows but may not delete. Without this rule symmetry breaks silently.
- **A pair ref resolves to the nearer member.** For links to a pair, the engine connects whichever member is geometrically nearer to the other end. `pair == pair` (for example edge pair to spine pair) draws a 2×2 straight mesh.
- **A group ref is a container edge.** `al == app` draws one edge to the group box. This is the drawio-ai-kit "retarget to container" rule, applied on purpose.
- **Tiers missing from a site** take no space in that site, but rails stay aligned across the macro row: a site without `edge` leaves that rail empty.
- **`order=auto`** (opt-in, per site) lets the engine reorder items within a row to cut crossings. Off by default, because LLM order is intent.

#### Realistic P2 (YouTube-style) example — 49 lines

```
%% PLAN: users+Internet on top; row 1 = two edge PoPs (cache + PoP edge); row 2 = two mirrored regional DCs;
%% bottom band = CloudVision/AVD/telemetry/OOB. R-series where buffers/route scale matter (PoP edge, DC edge/DCI,
%% storage leaf); X-series for spines and compute/app leaves. Latency-sensitive app traffic on app leaves (VRF APP),
%% bulk video on GPU/storage leaves (VRF BULK). Two flows: upload->publish (Region A), viewer->playback (PoP2->Region B).
title "Video platform: 2 regions + 2 edge PoPs" sub="Arista L3LS, eBGP underlay, EVPN-VXLAN, VRF APP / VRF BULK"
tiers ext:"Internet" pop:"Edge PoP" edge:"DC edge / DCI" spine:"Spine" leaf:"Leaf" svc:"Service groups"
site net "Internet & users" at=0,0 span=2 kind=zone tone=slate
  ext: svc upl "Uploaders 10M/day" user | svc isp "Transit + IXP" internet | svc vw "Viewers 5M live" user
end
site pop1 "Edge PoP 1" at=0,1 tone=amber
  pop: pair pe "PoP edge" 7280R3 badge=deep-buffer | svc cache "CDN cache" cdn x40
  pe -- cache "LACP 4x100G"
end
site pop2 "Edge PoP 2" at=1,1 like=pop1
site dca "Region A DC" at=0,2 tone=blue
  edge:  pair be "DC edge / DCI" 7280R3A badge=MACsec
  spine: pair sp "Spine" 7060X5
  leaf:  pair al "App leaf" 7050X4 | pair gl "GPU leaf" 7060X5 | pair sl "Storage leaf" 7280R3 badge=deep-buffer
  svc:   [app "VRF APP latency-sensitive" tone=green: svc ing "Upload ingress" service x20, svc meta "Metadata svc" database x30, svc org "Origin" cdn x16] | [bulk "VRF BULK video" tone=purple: svc q "Job queue" queue, svc tc "GPU transcode" gpu x400 !, svc obj "Object store" storage badge=3PB]
  be == sp "2x400G"
  mesh spine -- leaf "eBGP 2x400G/leaf"
  al == app "2x25G"
  gl == bulk "4x100G"
  sl == obj "4x100G"
  sp ~~ be "EVPN RR"
end
site dcb "Region B DC" at=1,2 like=dca
site ops "Management & telemetry" at=0,3 span=2 kind=band tone=amber
  svc: svc cvp "CloudVision" controller | svc avd "AVD + GitOps CI" service | svc tel "gNMI collector" database | dev oob "OOB mgmt" 720XP
end
net.isp -p- pop1.pe "Transit/IXP 4x100G"
net.isp -p- pop2.pe "Transit/IXP 4x100G"
pop1.pe -w- dca.be "Backbone 2x400G"
pop2.pe -w- dcb.be "Backbone 2x400G"
dca.be -w- dcb.be "DCI EVPN 4x400G"
dca.obj >> dcb.obj "Geo-replication"
ops.cvp .. dca.sp "gNMI"
ops.cvp .. dcb.sp "gNMI"
flow upload "Upload to publish" tone=blue: net.upl > pop1.pe > dca.be > dca.ing > dca.q > dca.tc > dca.obj > dca.meta
flow play "Viewer playback" tone=red: net.vw > pop2.cache > pop2.pe > dcb.be > dcb.org
panel bom "Bill of materials (2 regions, 2 PoPs)" table: Role | Model | Qty | Why
  row: PoP edge | 7280R3 | 4 | deep buffer, full routes, egress bursts
  row: DC edge / DCI | 7280R3A | 4 | MACsec DCI, deep buffer
  row: Spine | 7060X5 | 4 | high radix 400G, low latency
  row: App / GPU leaf | 7050X4 / 7060X5 | 8 | X-series, latency-sensitive & GPU east-west
  row: Storage leaf | 7280R3 | 4 | incast absorption for replication
  row: OOB | 720XP | 6 | management network
panel risks "Top 3 risks"
  - "Transcode burst saturates GPU-leaf uplinks; watch LANZ queue depth" @dca.gl
  - "Geo-replication shares DCI with live origin fill; police with QoS" @dca.be
  - "PoP cache miss storm on regional failover overloads origin" @pop2.cache
panel day2 "Day-2 operations"
  - "CloudVision: change control, hitless upgrades (SSU), compliance"
  - "AVD + Git CI renders configs; gNMI/OpenConfig streaming telemetry"
```

About 2.3k output tokens. The structure maps 1:1 onto what the model is good at: categorising (tier), ordering (left to right), grouping and naming.

### A.3 What the master prompt must contain

Target 7–9k tokens, static, cached (Gemini implicit caching needs a prefix of at least 4,096 tokens), fixed `thinking_level`. Sections, in this order:

1. **Role & output contract** (10 lines). "Output ONLY the rails DSL. Start with 3–8 `%%` plan lines. No pixels, sizes or colours except `tone=`."
2. **Grammar card**: the grammar above with one example per construct. It is not a JSON schema, so Google's "don't duplicate schema" warning does not apply.
3. **Layout philosophy** (12 rules, short):
   - Tiers are rows in fixed order `ext → pop → edge → spine → leaf → svc`; management goes in a `kind=band` site at the bottom.
   - Order items left to right so that connected items stack vertically. Put a leaf directly below the services it feeds, and put the PoP above its region.
   - Use `pair` for every redundant pair, `xN` for every repeated thing, and `mesh` for any full mesh. Never enumerate mesh links.
   - Mirror identical sites with `like=`.
   - At most 7 items per row, about 25 visible devices, at most 7 sites.
   - Link labels ≤18 chars (speed / protocol only).
   - At most 2 flows and at most 9 hops each. Hops should follow existing links where possible.
   - BoM, risks and Day-2 go in panels, never as devices.
   - Use the macro grid for story: sources on top, sinks at the bottom, the control plane to the side (`at=2,1`) when it must be visually separated (split plane).
4. **Arista catalog table** injected from `catalogBrief()` (SKU | series | buffer | roles | ports | notes), plus a 6-line **role → platform rubric**:
   - R-series (deep buffer, VOQ, FlexRoute) for peering, DCI, storage and incast;
   - X-series for spine, compute and low-latency leaf.

   The model writes SKUs as strings and the compiler fuzzy-matches them. No enum (`04 §1.4`).
5. **Icon vocabulary and edge-kind vocabulary**, one line each with meaning: physical vs LAG vs overlay vs mgmt vs replication vs wan vs peering.
6. **Two gold examples** chosen to be near the expected prompt (LayoutPrompter): one multi-site DC + edge (similar to the P2 example) and one split-plane (P1-like). Each is about 40 lines, and each shows the plan lines.
7. **Common mistakes** list:
   - a link to an id from another site without the `site.` prefix;
   - a clone that tries to delete;
   - a mesh written as N×M links;
   - 12 items in one row;
   - a BoM written as devices;
   - labels with sentences;
   - flows through nodes that are not linked.
8. **Edit mode appendix**: when given an existing DSL, return the full updated DSL, keeping every untouched line byte-identical (see A.5).

### A.4 Engine algorithm (deterministic, no LLM)

**Step 0 — Parse and normalise (forgiving, reporting).**
- Read line by line and record line numbers.
- Unknown attributes are dropped, with a lint entry. Unknown model → fuzzy match (Levenshtein / prefix) to `ARISTA`. Unknown icon → nearest icon kind.
- Expand `like=` clones (deep copy rows and intra-site links, with the prefix renamed).
- Expand `pair` into `id.1`/`id.2` plus a peer-link edge (`kind:'lag'`, label `MLAG`). `pop` and `edge` pairs get label `HA`.
- `xN` becomes `sublabel: "×N"`.
- Catalog resolution sets `model`, `icon` (catalog icon), the tone default (R → amber, X → blue, campus → slate) and badges (`deep buffer` for R-series unless overridden).

**Step 1 — Sizing.**
- Device width = `clamp(snap8(32 + 10 + 6.6·maxChars(label, model, sublabel) + 20), 152, 216)`, height 64 (72 with badges).
- **Uniform width per tier across the whole diagram** (the reference-design look).
- Representative `svc` nodes use the same rule with a 144 minimum.
- Groups (`[ … ]`) lay out their children in one row, or `cols=` columns, with gap 24, pad 16 and header 28. Their size is the bounding box.
- Every cell (device, pair = 2 devices + 32 gap, group) gets a width `w_c`.

**Step 2 — Tier rails (vertical).**
- For each macro row `r`, compute the set of tiers used by any site in that row, in global tier order.
- Rail height `H(r,t)` = max cell height of tier `t` over all sites in row `r`.
- Rail y offsets are cumulative inside the site's inner box: `header 32 + pad 24`, then `H` plus `gap.tier = 112` between rails.
- **All sites in the same macro row share the same rail y values**, which gives cross-site tier alignment for free. ELK can't guarantee this (`03 §1.3`).
- A site that lacks a tier leaves the gap. Site heights are equalised across the macro row.
- Cells are vertically centred on their rail.

**Step 3 — Horizontal placement inside a site (order-preserving centring).** This is the core "hand-drawn" step.
1. Pick the **anchor row**: the row with the largest total width. Pack it left to right with `gap.intra = 40` (pairs internally 32). Honour `@k` column hints by inserting slack.
2. **Sweep away from the anchor** (rows above, going up, then rows below, going down). For each cell `c` in the next row, the desired centre is `d_c` = mean x of its neighbours in already-placed rows. Neighbours come from links, mesh membership and container links. Cells with no neighbours get an evenly spread position.
3. Solve `min Σ (x_c − d_c)²` subject to `x_{c+1} − x_c ≥ (w_c + w_{c+1})/2 + gap`, keeping the LLM's order. This is **isotonic regression with offsets**: shift by cumulative widths, run Pool-Adjacent-Violators (PAV), shift back. It takes about 30 lines and is O(n).
4. Run a second full sweep (down, then up) for balance, as Brandes-Köpf does. The result: spines centred over the leaves they mesh with, edge pairs over spines, and services under their leaves.
5. Normalise so the site's min x equals `pad`. Site inner width = max row extent.
6. With `order=auto`, run a barycentric reorder (2 sweeps) before step 3, with pairs and groups kept atomic and ties broken by original order.

**Step 4 — Macro grid (sites).**
- Column widths = max width of the sites starting in that column (`span` sites distribute their width). Row heights come from step 2.
- Sites are placed with `gap.inter = 96` horizontally and 96 vertically.
- A `span` site is stretched to the combined column width, and its rows are re-centred.
- `kind=band` sites (management) dock below everything at full width. `kind=zone` gets a soft tint with no heavy border.
- **Cross-site column alignment pass:** when an inter-site link joins vertically stacked sites in the same column (`pop1.pe → dca.be`), shift the *upper* site's row contents by the PAV pass with that external neighbour included. The PoP edge pair then lands exactly above the DC edge pair, and the link becomes a short vertical straight line.

**Step 5 — Emit nodes.**
- Order: sites (`group`, `variant` from kind: site/zone/plane/band→`zone`, `tone`, width/height), then inner groups (`variant:'cluster'`, `parentId` = site), then devices (`parentId` = innermost container, relative positions).
- Everything is snapped to 8.
- **Tier labels**: a `text` node `size:'sm'` with `tone:'slate'` and uppercase text, placed in the left gutter at each rail y of each macro row (for example "SPINE", "LEAF"). This is the AVD/design-guide signature look.

**Step 6 — Mesh collapse.** `mesh A -- B` with S×L underlying pairs (pairs count as 2):
- **≤16** → a fan of straight `physical` edges, width 1.25, label only on the middle edge (one label total).
- **17–48** → **bus rail**: one horizontal `points` edge at `y = midpoint of the tier gap`, spanning from min to max x of both rows. Each node gets one vertical drop edge (`points` = [node border, rail]). The label sits on the rail ("full mesh · eBGP 2×400G/leaf").
- **>48** → **bundle**: one 6px edge between two invisible tier-band groups (`variant:'tier'`), labelled with the count ("32× 400G full mesh").

**Step 7 — Edge routing (gutter router).** For each non-mesh edge, try candidates in order and accept the first that passes the collision test. The test: no segment intersects any non-endpoint node rectangle inflated by 10, or any unrelated group.
1. **Straight floating.** No `points`, so the renderer computes border points itself. The engine reproduces the same border math for the test. Accepted if the angle from the tier axis is ≤ 60° or the edge is horizontal in the same tier. This matches P2's "direct straight connections".
2. **V-H-V through the tier gap.** Exit the bottom or top of the source, run horizontally in the gap between rails at a **track** y, then enter the target. Exit and entry x values are spread 16px apart across the node side.
3. **H-V-H through a site gutter.** Use the vertical gutter between sites (for DCI and replication between regions when the straight line is blocked).
4. **Outer detour.** Go around the site bounding box via the outermost gutter.

Track assignment: each gutter keeps the intervals already used. A new route takes the lowest-numbered free track, at 8px spacing, which is greedy interval colouring. Orthogonal routes are emitted as `points` (full absolute polyline). Kinds map to `LinkKind` (lag, overlay, mgmt, replication, wan, peering); the renderer's `LINK_STYLE` does the rest.

**Step 8 — Flow overlays.**
- For each hop `(a,b)`, look for the underlying topology edge and its polyline. If it exists, offset it by `+6px` (flow 1) or `−6px` (flow 2) along the segment normals. Otherwise route a fresh orthogonal path with the gutter router.
- Emit `kind:'flow'`, `tone` (blue / red), `step: i`, `points`, `markerEnd: { type: 'arrowclosed' }`, and no label beyond the badge.
- Endpoints get `emphasis: true` only if the LLM marked them with `!`.
- Steps are checked against reading order (rule 36); a lint is raised if they are not monotone.

**Step 9 — Side rail (notes).**
- `x = topologyRight + 64`, width 360. Stacked top to bottom, each a `note`:
  1. **Legend**: auto-generated from the link kinds and tones in use, with a `lines` entry per kind.
  2. **Flows**: one note per flow, numbered steps such as "1 Uploaders → PoP edge (anycast)", auto-built from hop labels.
  3. **BoM**: `table`.
  4. **Risks**: `lines` prefixed "⚠1 …". The engine adds the badge `⚠1` to the referenced node's `badges`.
  5. **Day-2.**
- Height estimate = `28 + 18·lines + 20·rows`; gap 16.
- If the rail is taller than 1.3× the topology, the BoM moves to a bottom dock below the management band, to keep the aspect ratio at 1.4–1.9.

**Step 10 — Title and lints.**
- `text xl` title and `text sm` subtitle at the top-left (y = −96).
- `meta.notes` receives the lint list with DSL line numbers, for example `L17 ROW_WIDTH dca.leaf=8 cells (max 7)`, `L31 EDGE_BLOCKED dca.obj>>dcb.obj used outer detour`, `L35 FLOW_GAP dca.q>dca.tc no link, routed free`.

### A.5 How it answers the open questions

- **Algorithm vs freedom.** The algorithm is the frame: tier rails, the fixed tier order and the spacing tokens. The LLM's freedom is everything *structural*:
  - macro composition (`at=`, `span`, which sites exist);
  - tier membership;
  - left-to-right order;
  - grouping;
  - pairs and representatives;
  - emphasis and tone overrides;
  - which links and flows to show.

  The escape hatches are `@k` column hints and `kind=plane` sites placed anywhere on the macro grid (for example the AWS control plane at `at=2,1`, separated by a gutter). There are no pixels.
- **1-shot vs staged.** One call, using `streamText` (not JSON mode), with the `%%` plan first. The parser consumes complete `site … end` blocks while streaming, so the canvas can show progressive layout. At most **one** lint-driven patch call, sent only when blocking lints exist (`ROW_WIDTH`, `UNKNOWN_REF`, `FLOW_GAP > 2`): system prompt + current DSL + lint lines, with no history. Revert if the metric score gets worse.
- **Rigid pipeline vs agentic loop.** A rigid pipeline: generate → parse → layout → (optional) one patch. No tool calls, no catalog fetches. The catalog sits in the cached prompt. This follows the owner's own observation.
- **Editing.**
  - The model gets the current DSL and the instruction, and returns the full DSL. It is only about 50 lines, which is cheaper and less error-prone than op lists. The engine diffs the two by line and id.
  - Layout is a pure function of the DSL, and the PAV centring is local. An edit therefore moves only the rows that changed and their neighbours. Untouched sites stay byte-identical.
  - **User drags are stored as deltas** (`pins[id] = {dx,dy}` relative to the engine position) and re-applied after every compile, so manual nudges survive regeneration.
  - Line numbers in lints give the "repair from feedback" property that ablauf considers essential.

### A.6 Risks and how to measure success

| Risk | Mitigation |
|---|---|
| The LLM orders a row badly, causing crossings | Gold examples teach "stack connected things vertically". A `CROSSINGS` lint names the row and suggests a swap. `order=auto` is opt-in per site. |
| Wide rows (many services) make sites too wide | Hard cap of 7 cells per row (lint); groups with `cols=`; the prompt pushes `xN` representatives |
| Clone semantics confuse the model (refs to `dcb.*` that exist only through the clone) | Clone expansion runs before ref resolution; an unknown ref gets a "did you mean" lint; gold examples use clones |
| Cross-site links clutter (pop1→dca, dca↔dcb, ops→everything) | Column alignment pass (step 4); container edges (`ops.cvp .. dca` instead of per-spine links); gutter tracks |
| A custom router produces ugly detours | Straight first; orthogonal only when blocked; detours get a lint and are counted in the metrics |
| The macro grid limits non-tiered stories (pure pipelines) | `dir lr` (rails become columns), a planned extension costing about 60 LOC by transposing the same algorithm |

**Metrics (computed from `AppDiagram` with absolute positions resolved through the `parentId` chain).** These are shared by both concepts; see §C.3.

**Success bar for A on P1/P2:**
- 0 overlaps and 0 containment errors;
- tier-y standard deviation = 0;
- non-mesh crossings ≤ 0.1·|E|;
- 0 edges through nodes;
- visible devices ≤ 30;
- aspect ratio 1.3–2.0;
- IR ≤ 3k tokens;
- untouched-node displacement after a one-line edit = 0;
- vision-judge "reference-likeness" ≥ 4/5 (rubric in §C.3).

### A.7 Prototype size (TypeScript, `src/concepts/rails/`)

| Module | LOC | Notes |
|---|---|---|
| `parse.ts` (tokenizer, line grammar, refs, clone expansion, pairs) | 220 | regex-per-line; forgiving |
| `catalog.ts` (fuzzy SKU, tone/icon defaults) | 50 | uses `ARISTA` |
| `size.ts` (text metrics, tier-uniform widths, group packing) | 70 | |
| `place.ts` (rails, PAV centring sweeps, macro grid, column alignment) | 220 | PAV ≈ 30 LOC |
| `route.ts` (straight test, VHV/HVH candidates, tracks, mesh fan/bus/bundle) | 200 | segment–rect tests |
| `overlay.ts` (flows offset, rail notes, legend, title, risk badges) | 140 | |
| `index.ts` (emit AppDiagram, lints → meta.notes) | 60 | |
| **Total** | **≈ 960** | **MVP cut (~600 LOC, ~1.5 h):** skip `order=auto`, skip tracks (fixed offsets), bundle only (no bus), skip column alignment |

The full version is a 2–3 hour agent task. The MVP fits the 1–2 hour target and still shows the core bet: rails, PAV centring, pairs, clones, mesh collapse and the side rail.

---

## Concept B — "Blueprints" (reference-design archetype library + ELK per slot)

### B.1 Thesis

Hand-made reference designs are not *laid out*. They are **composed from a handful of recurring compositions**:
- two-tier L3LS;
- multi-DC with DCI;
- Internet edge on top of a fabric;
- split plane (delivery vs control);
- service pipeline.

So that knowledge goes into code as **parametric blueprints**. Each blueprint has:
- named **slots** with cardinality (`pop[1..4]`, `region[1..3]`, `leaves[1..6]`, `services[0..6]`);
- a **skeleton** that composes slot boxes (bands, mirrored columns, a separator gutter);
- a **wiring contract** that generates the standard links of that design. The LLM only labels them: "fabric: eBGP 2×400G/leaf".
- **trunk routes** for links between slots. These are predefined ports on slot boundaries and gutter paths, designed once by a human.

The LLM's job shrinks to choosing the blueprint and filling slots. That is the slide-template pattern (PPTAgent, Napkin v1) that `02 §2` rates as the most accurate one for LLMs. **ELK layered** lays out each slot's interior: partition = tier, model order = slot order, compound service groups, orthogonal routing. It runs **once per slot template** and the result is reused for every instance, so Region A and Region B are pixel-identical.

Why it should beat row/col:
- the model can no longer make a composition mistake (the composition is a human design);
- links that every Arista diagram has (spine↔leaf, edge↔spine, PoP uplinks, DCI, mgmt) cost zero tokens and are always consistent;
- inter-slot routing is hand-tuned, not searched.

Of the two concepts, this one gets closest to "looks like an Arista whitepaper", at the cost of expressiveness.

### B.2 IR: slot-filling YAML with inline item strings

**Why YAML here (not the line DSL):** a blueprint is a nested *form* to fill (slots inside slots, per-template lists). YAML is the most pretrained "fill this form" syntax, reads like the blueprint spec in the prompt, and parses with one dependency (`yaml`, ~100 KB). Gemini JSON mode is avoided for the reasons in `04 §1.4`. Each item inside a slot is a **one-line item string**, which keeps token count close to the DSL:

```
item := ID ":" (MODEL | ICON) STR [xN | pair] [!] [tone=T] [badge=a,b] [on=ID{,ID}]
        e.g.  "app: 7050X4 \"App leaf\" pair"   "tc: gpu \"GPU transcode\" x400 !"
```

#### Grammar (top-level keys; blueprint-specific slots listed in the prompt per blueprint)

```yaml
plan: |            # REQUIRED FIRST: 3-8 lines (free CoT; Gemini/YAML keeps order)
blueprint: regions-edge | split-plane | l3ls | pipeline | free
title: STR
subtitle: STR
# ---- blueprint slots (regions-edge shown) ----
external: [item, ...]                 # top band, left->right
pop:                                  # slot template, instantiated per name
  names: [STR, ...]                   # 0..4 instances
  edge: item                          # role slots: fixed tier inside the template
  services: [item, ...]
region:
  names: [STR, ...]                   # 1..3 instances (mirrored)
  edge: item                          # DC edge / DCI
  spine: item
  leaves: [item, ...]                 # 1..6, left->right
  services:                           # compound service groups under leaves
    - group: ID STR [tone=T] on=LEAF{,LEAF}
      items: [item, ...]
  differ: {INSTANCE: {omit: [ID], add: [item]}}   # optional; breaks mirroring knowingly
mgmt: [item, ...]                     # bottom band
# ---- wiring contract: blueprint generates links; LLM supplies labels / toggles ----
wiring: {transit: STR, backbone: STR, dci: STR, fabric: STR, edge_spine: STR, leaf_service: STR,
         replication: "ITEM_ID STR", mgmt: STR | off, overlay: STR | off}
links: ["REF OP REF STR", ...]        # extra links only; ops as in concept A (--, ==, ~~, .., >>, -w-, -p-)
flows:  {ID: {title: STR, tone: T, path: [REF, ...]}}   # REF = slot path: A.transcode, pop1.cache, viewers
panels: {bom: {columns: [..], rows: [[..]]}, risks: ["STR @REF"], day2: [STR]}
```

Refs use instance shorthands: `A`/`B` for regions (by index letter), `pop1`/`pop2`, the external item ids, and `mgmt.cvp`.

#### Realistic P2 example — 44 lines

```yaml
plan: |
  Blueprint regions-edge: Internet+users band, 2 edge PoPs, 2 mirrored regional DCs, mgmt band.
  R-series: PoP edge (routes, bursts), DC edge/DCI (MACsec), storage leaf (replication incast).
  X-series: spines (radix), app leaf (latency), GPU leaf (east-west). Two VRFs: APP vs BULK.
  Flows: upload->publish in Region A; viewer playback via PoP2 -> Region B origin.
blueprint: regions-edge
title: "Video platform: 2 regions + 2 edge PoPs"
subtitle: "Arista L3LS, eBGP underlay, EVPN-VXLAN, VRF APP / VRF BULK"
external: ['upl: user "Uploaders 10M/day"', 'isp: internet "Transit + IXP"', 'vw: user "Viewers 5M live"']
pop:
  names: ["Edge PoP 1", "Edge PoP 2"]
  edge: 'pe: 7280R3 "PoP edge" pair badge=deep-buffer'
  services: ['cache: cdn "CDN cache" x40']
region:
  names: ["Region A DC", "Region B DC"]
  edge: 'be: 7280R3A "DC edge / DCI" pair badge=MACsec'
  spine: 'sp: 7060X5 "Spine" pair'
  leaves: ['al: 7050X4 "App leaf" pair', 'gl: 7060X5 "GPU leaf" pair', 'sl: 7280R3 "Storage leaf" pair badge=deep-buffer']
  services:
    - group: 'app "VRF APP latency-sensitive" tone=green on=al'
      items: ['ing: service "Upload ingress" x20', 'meta: database "Metadata svc" x30', 'org: cdn "Origin" x16']
    - group: 'bulk "VRF BULK video" tone=purple on=gl,sl'
      items: ['q: queue "Job queue"', 'tc: gpu "GPU transcode" x400 !', 'obj: storage "Object store" badge=3PB on=sl']
mgmt: ['cvp: controller "CloudVision"', 'avd: service "AVD + GitOps CI"', 'tel: database "gNMI collector"', 'oob: 720XP "OOB mgmt"']
wiring:
  transit: "Transit/IXP 4x100G"
  backbone: "Backbone 2x400G"
  dci: "DCI EVPN 4x400G"
  fabric: "eBGP 2x400G/leaf"
  edge_spine: "2x400G"
  leaf_service: "4x100G"
  replication: 'obj "Geo-replication"'
  mgmt: "gNMI / OOB"
links: ['pop.pe -- pop.cache "LACP 4x100G"']
flows:
  upload: {title: "Upload to publish", tone: blue, path: [upl, pop1.pe, A.be, A.ing, A.q, A.tc, A.obj, A.meta]}
  play:   {title: "Viewer playback", tone: red, path: [vw, pop2.cache, pop2.pe, B.be, B.org]}
panels:
  bom: {columns: [Role, Model, Qty, Why], rows: [[PoP edge, 7280R3, 4, deep buffer + full routes], [DC edge/DCI, 7280R3A, 4, MACsec DCI], [Spine, 7060X5, 4, 400G radix], [App/GPU leaf, 7050X4/7060X5, 8, low latency], [Storage leaf, 7280R3, 4, incast buffers], [OOB, 720XP, 6, mgmt]]}
  risks: ["GPU-leaf uplink saturation in transcode bursts; LANZ alerts @A.gl", "Replication shares DCI with origin fill; QoS policing @A.be", "Cache-miss storm on regional failover @pop2.cache"]
  day2: ["CloudVision change control + hitless upgrades", "AVD + Git CI config rendering", "gNMI/OpenConfig streaming telemetry"]
```

Notice what is **absent**: no spine↔leaf links, no edge↔spine links, no PoP uplinks, no DCI, no mgmt links, no instance-B content. The wiring contract and mirroring produce all of them. In this example the LLM wrote 1 explicit link, while Concept A needed 14.

**P1 (Netflix) fits `split-plane`**, whose slots are:
- `delivery` (peering edge / core / OCA leaves, `pair` + `xN` OCAs);
- `control` (AWS cloud slot with Direct Connect);
- `studio` (optional E-W fabric);
- `separator` (a labelled gutter: "strict separation, no route leak").

The skeleton is: delivery on the left at about 70% width, a separator gutter, control on the right, and studio as a bottom band.

### B.3 What the master prompt must contain

Target 9–12k tokens, static and cached.

1. **Output contract**: YAML only, `plan:` first, item-string syntax, no pixels.
2. **Blueprint catalogue**: for each of `regions-edge`, `split-plane`, `l3ls`, `pipeline` and `free`, give:
   - a 2-line "use when" description;
   - a **small ASCII thumbnail** of the skeleton (models *read* ASCII well, `02 §1`; they are never asked to write it);
   - the slot list with cardinalities;
   - the wiring contract keys and what links each generates.
3. **Selection rubric**:
   - multi-site with PoPs/edge → `regions-edge`;
   - "separation" of planes or "north-south vs AWS" → `split-plane`;
   - one fabric → `l3ls`;
   - app or data flow only → `pipeline`;
   - nothing fits → `free`.
4. **Arista catalog table and role → platform rubric** (same as A).
5. **Slot-filling rules**:
   - at most 6 leaves and 6 service groups per region;
   - `pair` for redundancy, `xN` for scale;
   - `on=` attaches services to leaves (this drives ELK order and service placement under the right leaf);
   - use `differ` only when the user asks for asymmetric sites;
   - labels ≤18 chars;
   - at most 2 flows of at most 9 hops each;
   - panels for BoM, risks and Day-2.
6. **One full gold example per blueprint** (5 × about 40 lines). This is where most of the prompt budget goes, and it is worth it (LayoutGPT/LayoutPrompter exemplar effect).
7. **Common mistakes**:
   - writing wiring links by hand (which duplicates them);
   - refs to `B.*` items that only exist in A through `differ`;
   - putting services in the leaves list;
   - choosing `free` when a blueprint fits.

A staged variant to test: a cheap first call that only classifies the blueprint, followed by a second call whose prompt carries only that blueprint's spec and two exemplars, which is a shorter and more focused context. The owner's evidence says extra steps hurt. The default is therefore one-shot with all blueprints in the cached prompt, and the 2-call variant is an A/B experiment, not the plan.

### B.4 Engine algorithm

**Step 0 — Parse.**
- `yaml.parse`, then parse item strings with one regex. On a YAML error, try one repair (quote unquoted item strings) and otherwise return the error with its line number.
- Resolve blueprint slots and fuzzy-match SKUs.
- Expand `pair` and `xN` as in A.
- Instantiate templates: `region × names`, `pop × names`, with ids `A.be.1`, `pop2.cache` and so on. Apply `differ`.

**Step 1 — Wiring contract → edges.** The blueprint code generates the standard edges. For `regions-edge`:

| Contract key | Generated edges |
|---|---|
| `edge_spine` | edge pair ↔ spine pair, a 2×2 straight mesh (`lag`) |
| `fabric` | spines ↔ every leaf (`mesh`, collapsed per the A step 6 thresholds) |
| `leaf_service` | each leaf ↔ the service group(s) whose `on=` names it (container edge) |
| `backbone` | `pop_i.edge` ↔ `region_{i mod R}.edge`, through a trunk |
| `transit` | external `internet` item ↔ each PoP edge |
| `dci` | `region_k.edge` ↔ `region_{k+1}.edge` |
| `replication` | the named item, region_k ↔ region_{k+1}, through the bottom trunk |
| `mgmt` | mgmt band → each region box (container edge, dotted) |
| `overlay` | optional dashed EVPN edges, spine ↔ edge |

Explicit `links:` are added on top. If an explicit link duplicates a generated one, it is merged and the explicit label wins.

**Step 2 — ELK per slot template.** For each template (region, PoP), build one ELK graph:
- root options from `03 §2.1`: layered, `DOWN`, `INCLUDE_CHILDREN`, `partitioning.activate`, `considerModelOrder: NODES_AND_EDGES`, `nodePlacement BRANDES_KOEPF + BALANCED`, `nodeNode 40`, `betweenLayers 112`, `edgeNode 20`;
- nodes: tiers as partitions (`edge=0, spine=1, leaf=2, services=3`), sized by the same text metrics as A, emitted in slot order (model order = LLM order);
- service groups as compound children with padding `[top=36,left=16,bottom=16,right=16]`;
- edges emitted upper tier → lower tier, so `MODEL_ORDER` cycle breaking points every edge downward;
- mesh edges included for crossing minimisation but **their ELK routes are discarded** (rendered straight or as a bus).

Run `await elk.layout()` once per template and read the positions (relative to the parent, matching React Flow's `parentId` model). Non-mesh intra-slot edges keep ELK's orthogonal sections as `points`, made absolute with the slot offset.

**Mitigation for the known ELK risk** that partitions inside compounds misbehave (`03 §1.3`, marked [K]): partitions are applied only at the slot root level, and the service compounds sit in the last partition as atomic blocks. If the spike shows trouble, the fallback is `layerConstraint: FIRST/LAST` plus invisible anchor edges.

**Step 3 — Post-ELK polish.**
- Snap everything to 8.
- Force exact tier y: set every node in a partition to the partition's median y, because ELK can offset differently sized nodes.
- Equalise widths per tier.
- Re-centre pair members (fix the 32px gap around the pair centre).

These are cosmetic and keep ELK's x order unchanged.

**Step 4 — Skeleton composition.** Example for `regions-edge`. The skeleton is about 60 lines of hand-written placement code:

```
 ┌──────────────── external band (items spread, centred) ───────────────┐
 ┌── PoP 1 ──┐                                   ┌── PoP 2 ──┐            # PoP_i centred above Region_i
 ┌──────── Region A ────────┐  DCI gutter  ┌──────── Region B ────────┐   # identical boxes (template reuse)
 └──────────────────────────┘ replication  └──────────────────────────┘
 ┌──────────────── mgmt band (full width) ─────────────────────────────┐
                                                        │ side rail: legend / flows / BoM / risks / day-2
```

- Region boxes are placed side by side with a 128px gutter, which is wider than usual because it hosts the DCI and replication trunks.
- PoP *i* is centred over region *i*, and its edge pair x is aligned to the region's edge pair x (a translation only).
- The external band is the full width, and its internet item sits centred over the PoPs.
- The mgmt band is the full width.

**Step 5 — Trunk routing (hand-designed, not searched).** Each blueprint declares its trunks as port-to-port polylines through named gutters:
- *backbone*: PoP edge-pair bottom centre → straight down → region edge pair top. It is a straight vertical line because of the alignment in step 4.
- *dci*: region A edge-pair right member, right side → horizontal at edge-tier y → region B edge-pair left member. It is a straight horizontal line, guaranteed clear because the edge tier contains only the edge pair.
- *replication*: from the A service item's bottom, down to the region-bottom gutter at y = `regionBottom + 24`, across, then up into B's item. Three segments, with fixed tracks.
- *mgmt*: one dotted edge from the mgmt band top centre to each region box bottom (container edges).
- *transit*: straight fan from the internet item to the PoP edge pairs.

Trunks that share a gutter get tracks 8px apart, assigned in a fixed blueprint order. The result is deterministic, so there is no searching or collision repair.

**Step 6 — Free links and flows.**
- Explicit `links:` that are not covered by a trunk use the A gutter router (shared module).
- Flows use the A overlay algorithm (shared module): offset polylines along existing edges or trunks, `step` badges, and arrows.

**Step 7 — Side rail, legend, title, risk badges.** Shared module, identical to A steps 9–10.

**Blueprint `free` (escape hatch).** A whole-graph ELK run with `INCLUDE_CHILDREN`, tiers as partitions, sites as compounds and the same polish. It looks less designed, but no prompt is ever rejected.

### B.5 How it answers the open questions

- **Algorithm vs freedom.** This is the most algorithmic point on the spectrum. The LLM's freedom is:
  - blueprint choice;
  - slot contents and order;
  - attachment (`on=`);
  - labels;
  - emphasis;
  - asymmetry through `differ`;
  - extra links and flows.

  The composition is human-designed code. `free` is the safety valve. This is a direct answer to "should the LLM follow an algorithm?": it *selects* the algorithm and parameterises it.
- **1-shot vs staged.** One shot by default (YAML via `streamText`, plan first). The 2-call "classify → fill" variant is an experiment. At most one lint patch, with the same rules as A.
- **Rigid vs agentic.** Rigid. The engine never calls the LLM. A future agentic hook could let the LLM *author a new blueprint* offline. A blueprint is a TS object that a coding agent could write from a reference PDF, so the library grows by curation, not at request time.
- **Editing.**
  - Edits are slot-level ("add a GPU leaf", "make Region B a 3-leaf variant"). The model returns the updated YAML, and the engine re-runs ELK **only for the templates whose fill changed**. Every other slot box keeps its geometry, and the skeleton only translates boxes.
  - User drags are stored as delta pins (same as A).
  - Changing the blueprint is the only "global reflow" operation, and the UI should label it as such ("re-compose as split-plane").

### B.6 Risks and how to measure success

| Risk | Mitigation |
|---|---|
| A templated look, or an odd prompt that fits no blueprint | `free` fallback. Measure the blueprint hit rate on a prompt set (target ≥80% non-`free`). Grow the library from real failures. |
| Library maintenance: each blueprint is about 150 LOC of skeleton + wiring + trunks | Shared primitives (bands, mirrored columns, separator, trunk helpers) make a new blueprint about 80 LOC |
| ELK partition/compound quirks; elkjs bundle is 1.45 MB | Templates are small (≤25 nodes), so ELK failures are local. The post-ELK polish enforces tiers. In the product, lazy-load ELK in a Web Worker. |
| The LLM mis-fills slots (services in leaves, hand-written wiring) | The parser detects duplicates against the wiring contract and merges them silently, with a lint. Role-typed slots reject wrong-role SKUs with a "did you mean" lint. |
| YAML indentation errors | Shallow nesting (≤3) and item *strings* instead of nested maps; one quoting repair; YAML errors carry line numbers |
| Wiring contract hides links the user expected | Every generated link kind appears in the legend. `wiring.<key>: off` disables a rule. |

**Success bar for B:** the same metric bar as A, plus:
- **symmetry score = 1.0** for mirrored instances;
- **explicit-link ratio** (explicit links / total links) ≤ 0.3, which shows the contract is doing the work;
- blueprint hit rate ≥ 80%.

### B.7 Prototype size (TypeScript, `src/concepts/blueprints/`)

| Module | LOC | Notes |
|---|---|---|
| `parse.ts` (`yaml` + item-string regex, refs, instantiation, `differ`) | 150 | add dep `yaml` |
| `bp/regions-edge.ts` (slots, wiring contract, skeleton, trunks) | 220 | P2 |
| `bp/split-plane.ts` | 180 | P1; optional in MVP |
| `elk-slot.ts` (ELK graph build, run, polish, abs coords) | 170 | `elkjs/lib/elk.bundled.js` |
| shared `route.ts`, `overlay.ts`, `size.ts`, `catalog.ts` (from A) | (reuse) or 400 if B is built first | |
| `index.ts` (dispatch blueprint / free, emit, lints) | 70 | |
| **Total** | **≈ 790 new + 400 shared** | **MVP (~1.5–2 h): `regions-edge` only, `free` = plain ELK, no `differ`, bundle-only mesh** |

---

## C. Comparison, shared parts, evaluation

### C.1 A vs B at a glance

| | A — Tier Rails | B — Blueprints |
|---|---|---|
| LLM writes | Picture-shaped DSL: sites on a macro grid, one line per tier row, explicit links | Slot fills for a named blueprint; links generated by contract |
| IR tokens for P2 | ~2.3k (14 links written) | ~1.9k (1 link written) |
| Composition owned by | LLM (macro grid) + engine (geometry) | Human-designed blueprint code |
| Crossing minimisation | LLM order + PAV centring (+ opt-in barycentre) | ELK layered per slot |
| Cross-site alignment and symmetry | Native (shared rails, `like=` clones) | Native (skeleton + template reuse) |
| Expressiveness for unusual prompts | High (any macro arrangement) | Medium (library + `free`) |
| "Arista whitepaper" ceiling | High | Highest for prompts that fit a blueprint |
| Dependencies | none | `elkjs`, `yaml` |
| Failure mode | Model composes badly (order, macro positions) | Prompt doesn't fit a blueprint; looks generic in `free` |

They are complementary. **A is the general engine and B is a curated fast path on top of it.** A B blueprint could even *emit rails DSL* instead of geometry. That makes B a macro-expander over A ("blueprint → rails"), with ELK used only where A's PAV ordering isn't enough. If both prototypes work, that merge is the likely product architecture.

### C.2 Shared modules (build once)

- `catalog.ts`: fuzzy SKU → `{model, icon, tone, badges}`; R/X tone rule.
- `size.ts`: text metrics (6.6 px/char at 12px Inter, snap8), tier-uniform widths.
- `route.ts`: straight-feasibility test that mirrors `edges.tsx` border math, VHV/HVH gutter candidates, track allocator, mesh fan/bus/bundle.
- `overlay.ts`: flow offset polylines with `step` badges and `markerEnd`; side rail notes (legend auto from used `LinkKind`s, flow steps, BoM table, risks with `⚠n` badges, Day-2); title text nodes.
- `lints.ts`: line- or path-addressed findings → `meta.notes`.

### C.3 Metrics computable from `AppDiagram` (proposed `scripts/metrics.ts`, ~180 LOC)

Resolve absolute boxes through the `parentId` chain. Device size = `data.width/height ?? 150×64`; group = `node.width/height`. Edge geometry = `data.points` or, if absent, the floating border-to-border segment (same math as `edges.tsx`).

| Metric | Definition | Target |
|---|---|---|
| `overlaps` | pairs of device/note boxes (inflated 8px) intersecting, excluding ancestors | 0 |
| `containment` | children whose box exits parent's box minus 8px padding | 0 |
| `edgeThroughNode` | edge segments intersecting a non-endpoint device box (inflated 10) | 0 |
| `crossings` / `crossingsNonMesh` | segment intersections; second excludes edges tagged mesh | ≤ 0.1·\|E\| non-mesh |
| `minCrossAngle` | min angle at any crossing | ≥ 60° |
| `bendsMean` / `bendsMax` | points.length − 2 | ≤ 1 / ≤ 3 |
| `tierAlignment` | std-dev of centre-y per (macro-row, tier) (needs `data.tier` stash in node data or meta) | 0 |
| `monotoneFlow` | share of flow hops with dy ≥ 0 (TB) or dx ≥ 0 (LR) | ≥ 0.8 |
| `symmetry` | for clone/template pairs: mean \|relPos_A − relPos_B\| | 0 px |
| `proximityRatio` | min inter-group gap / max intra-group gap | ≥ 2 |
| `visibleDevices`, `groups`, `depth` | counts | ≤ 30, ≤ 7 top-level, ≤ 3 |
| `aspect` | bbox width / height (topology + rail) | 1.3–2.0 |
| `density` | Σ device area / topology bbox area | 0.12–0.30 |
| `labelLen` | edges with label > 18 chars | 0 |
| `legendCoverage` | used LinkKinds ⊆ legend lines | 1.0 |
| `catalogResolution` | devices with resolved `model` / devices with any model text | 1.0 |
| `editStability` | after a one-line edit: mean displacement of unchanged-id nodes | 0 px |
| `irTokens`, `latency` | from the generation call | ≤ 3k, ≤ 40 s |

Add a **vision rubric** (Gemini or Claude, one call per screenshot, scored 1–5 each): tiers level; parents centred; pairs obvious; mesh legible; flows readable in order; nothing cramped; "would pass as an Arista design-guide figure". Report it separately from the deterministic metrics. Never feed it back automatically more than once.

### C.4 Suggested build order in the lab

1. Shared `metrics.ts`, so every later step is measured.
2. Concept A MVP (rails, PAV, pairs, clones, bundle mesh, rail notes), using the P2 IR above handwritten as the fixture. Then P1 with a `kind=plane` control site at `at=2,1`.
3. Concept B MVP (`regions-edge` + ELK slot + trunks) on the P2 YAML above.
4. Run both through the real master prompts with Gemini, 3 samples per prompt. Compare metrics, the vision rubric and tokens.
5. If B wins on P2 but A wins on generality, prototype "blueprint → rails" expansion (C.1).
