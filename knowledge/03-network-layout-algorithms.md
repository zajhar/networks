# 03 — Layout algorithms and conventions for network topology diagrams (React Flow)

Scope: which layout algorithms suit tiered network diagrams with groups (sites, zones, MLAG pairs), concrete ELK settings, how React Flow uses them, how network tools and vendors draw topologies, and what practitioners say. The last section covers what this means for our app.

Confidence key: **[V]** I checked this in a source during this research. **[K]** It comes from prior knowledge of the library or domain and was not re-checked here. Check [K] items in a spike before relying on them.

---

## 1. Algorithms: what each one is for

### 1.1 Layered / Sugiyama (ELK Layered, dagre, d3-dag): the default for network diagrams
- The pipeline runs cycle breaking → layer assignment → crossing minimization → node placement → edge routing. ELK exposes options for every phase. [V] https://eclipse.dev/elk/blog/posts/2025/25-08-21-layered.html
  - Cycle breaking: `GREEDY` (default), `MODEL_ORDER`, `GREEDY_MODEL_ORDER`, `DFS_NODE_ORDER`, `BFS_NODE_ORDER`, and others. **`MODEL_ORDER` matters for us.** Network graphs are undirected, so the "direction" of each edge is arbitrary. `MODEL_ORDER` lets us decide which end is upstream.
  - Layering: `NETWORK_SIMPLEX` (default), `LONGEST_PATH`, `LONGEST_PATH_SOURCE`, `COFFMAN_GRAHAM` (caps the number of nodes per layer), `INTERACTIVE`, plus experimental `BF_MODEL_ORDER` / `DF_MODEL_ORDER`. `layering.layerConstraint` takes `FIRST` / `LAST`.
  - Crossing minimization: `LAYER_SWEEP` (barycenter, default), `MEDIAN_LAYER_SWEEP`, `INTERACTIVE`, `NONE`. `NONE` keeps the input order exactly, which is useful when the LLM has already decided left-to-right order.
  - Node placement: `BRANDES_KOEPF` (default; balance it with `nodePlacement.bk.fixedAlignment`), `NETWORK_SIMPLEX`, `LINEAR_SEGMENTS`, `INTERACTIVE`, `SIMPLE`.
  - Partitioning: `partitioning.activate` + `partitioning.partition` (an integer). A lower partition is placed before a higher one in the layout direction. **Partitions also fix edge direction during cycle breaking.** [V] https://eclipse.dev/elk/reference/options/org-eclipse-elk-partitioning-partition.html
- **Netlab (ipSpace) saw the core failure on real network graphs.** GraphViz/D2 auto-placement put customers at the top and transit ISPs at the bottom, because each link listed the lower node first. GraphViz settings could not fix it ("I couldn't find a way to nudge GraphViz in the right direction"). What worked: a per-node `graph.rank` attribute that emits `rank=same` and reorders the edge endpoints. [V] https://blog.ipspace.net/2025/09/netlab-graphs-layout/
  - Lesson: **layered layout only works for networks if we supply the tier/rank explicitly.** Never let the algorithm infer tiers from undirected links.
- Containerlab's draw.io exporter (clab2drawio) groups nodes into "levels" inferred from connectivity. The user can override with a `graph-level` label (lower = top/left), and `graph-posX/Y` overrides levels. `--layout auto` scores vertical and horizontal layouts and picks the better one. [V] https://github.com/srl-labs/clab-io-draw/blob/main/docs/clab2drawio.md
  - This is the same pattern again: an explicit tier wins over inference.

### 1.2 dagre vs ELK vs d3-dag
| | dagre | elkjs | d3-dag |
|---|---|---|---|
| Sub-flows / compound | yes, but breaks when sub-flow nodes connect to outside nodes [V] | yes (`INCLUDE_CHILDREN`) [V] | no |
| Edge routing | no (only points; RF draws its own) [V] | yes: orthogonal / polyline / splines [V] | Sugiyama points |
| Ports / handles | no | yes (`portConstraints`, `port.side`, `port.index`) [V] | no |
| Size (React Flow table) | ~40 KB | ~1.45 MB [V] | small |
| Maintenance | effectively frozen (last real update ~2017, per a Juejin post) | Eclipse/Kiel, active | TS-first, active through 2025 [V] |
| Sync/async | sync, blocks the main thread on big graphs | async, can run in a Web Worker | sync |
Sources: https://reactflow.dev/learn/layouting/layouting , https://juejin.cn/post/7578699975414120448 , https://erikbrinkman.github.io/d3-dag/ , https://www.mintlify.com/mermaid-js/mermaid/configuration/layouts (Mermaid: dagre for speed, ELK when quality matters).
- React Flow's own verdict: "Elkjs is certainly the most configurable option available", but "We don't often recommend elkjs" because it is complex. It is the only one of the four that does dynamic sizes, sub-flows **and** edge routing. [V]
- Speed: below about 500 nodes there is little difference. Our diagrams are 10–80 nodes, so performance is not a deciding factor. [V juejin]

### 1.3 Compound / nested graphs (groups = sites, zones, tiers, MLAG pairs)
- `elk.hierarchyHandling: INCLUDE_CHILDREN` on the root, or on a container, lays out that node and all its descendants in **one** run until it reaches a `SEPARATE_CHILDREN` descendant. **Edges that cross group borders are only routed in this mode.** [V] https://eclipse.dev/elk/reference/options/org-eclipse-elk-hierarchyHandling.html
- Gotchas:
  - An edge's container should be the **lowest common ancestor** of its endpoints. Getting this wrong produces wrong routes or crashes (ELK issue #776). The safe choice in elkjs JSON is to put all edges on the root graph. [V] https://github.com/eclipse/elk/issues/776
  - A `SEPARATE_CHILDREN` node below an `INCLUDE_CHILDREN` ancestor breaks cross-boundary edges. According to the ELK Dart port docs, elkjs 0.9.3 throws in that case. Keep the whole tree `INCLUDE_CHILDREN`. [V-ish, secondary] https://pub.dev/documentation/elk/latest/
  - According to the same docs, **elkjs ignores a different `elk.direction` on nested containers under INCLUDE_CHILDREN.** One direction applies to the whole diagram. [V-ish]
  - Child coordinates ELK returns are relative to the parent. **This matches React Flow's `parentId` model exactly**, so you can copy x/y straight across. [K]
  - Partitioning and `layerConstraint` act on one hierarchy level's layering. In my experience, under INCLUDE_CHILDREN containers are themselves laid out in the parent's layers, and tiers inside different site containers do not line up across sites. [K: spike this] If cross-site tier alignment matters (DC1 spine row level with DC2 spine row), it is better to compute it ourselves (see §6).
- The React Flow sub-flows guide covers `parentId` (renamed from `parentNode` in v11.11). Parents must come before children in the array, and `extent: 'parent'` is optional. [V] https://reactflow.dev/learn/layouting/sub-flows

### 1.4 Orthogonal edge routing
- ELK Layered routes edges orthogonally by default (`elk.edgeRouting: ORTHOGONAL`; other values are `POLYLINE` and `SPLINES`). [V]
- **libavoid (Adaptagrams)** gives object-avoiding orthogonal or polyline routing with node positions fixed. Routes stay correct as the user drags things around. Ways to get it:
  - ELK wraps it as `org.eclipse.elk.alg.libavoid`, but only in Java, not elkjs. [V] https://eclipse.dev/elk/blog/posts/2022/22-11-17-libavoid.html
  - `libavoid-js` (WASM) is used by JointJS `@joint/router-avoid`. [V] https://docs.jointjs.com/api/avoid-router/
  - React Flow has a **Pro** (paid) "Edge Routing" example built on libavoid. [V] https://reactflow.dev/examples/edges/edge-routing
- `react-flow-smart-edge` routes around nodes with a pathfinding approach. It is free, the fork `@jalez/react-flow-smart-edge` supports v12, and it is slower and less pretty. [V] https://github.com/tisoap/react-flow-smart-edge
- **yFiles Layouts for React Flow** (commercial) offers Hierarchic layout with grouped graphs, a separate EdgeRouter that is orthogonal by default and does not move nodes, and OrthogonalLayout. It is the best quality available, but licensed. [V] https://docs.yworks.com/yfiles-layout-reactflow/layouts/hierarchiclayout , https://docs.yworks.com/yfiles-layout-reactflow/layouts/edgerouter
- Key idea: **layout (node placement) and routing (edge paths) are separable.** yFiles, libavoid and NetBrain all treat them as two steps. That lets us place nodes deterministically from LLM intent and then route edges separately.

### 1.5 Port constraints (relevant to interface mapping)
- `elk.portConstraints` takes `UNDEFINED` (default), `FREE`, `FIXED_SIDE`, `FIXED_ORDER`, `FIXED_RATIO`, `FIXED_POS`. With `FIXED_SIDE` or `FIXED_ORDER` and no explicit port positions, each port needs `elk.port.side` (`NORTH|SOUTH|EAST|WEST`). `elk.port.index` orders ports clockwise starting top-left. [V] https://eclipse.dev/elk/reference/options/org-eclipse-elk-port-side.html , https://eclipse.dev/elk/reference/options/org-eclipse-elk-portConstraints.html
- The React Flow "elkjs multiple handles" example maps each RF Handle id to an ELK port id with the correct side, and puts `FIXED_ORDER` on every node "in order to reduce edge crossings". [V] https://reactflow.dev/examples/layout/elkjs-multiple-handles
- For our Arista port maps: model each physical interface as a handle/port. Use `FIXED_ORDER` when the front-panel order matters (port-level view). In the high-level view, use **logical side handles** (uplink = NORTH, downlink = SOUTH, peer-link = EAST/WEST) with `FIXED_SIDE`, so ELK can still reorder within a side to cut crossings.

### 1.6 Force-directed (d3-force, WebCola, vis.js physics): why it is wrong here
- Force layouts are non-deterministic, iterative (they keep running), have no notion of "up", and produce hairballs on dense graphs. [V] https://www.visualizing.org/force-directed-graph , React Flow layouting guide (d3-force "must keep computing across renders").
- **netbox-topology-views uses vis.js physics by default.** Dragging an icon saves its position and removes it from the physics simulation (Coordinate Groups). The README has no hierarchical or role-tier layout option. [V] https://github.com/netbox-community/netbox-topology-views
  - The Reddit thread "topology view is crap" complains that it looks like a hairball and that "points snap back when I move it". The fix was enabling coordinate saving, i.e. turning physics off. [V] https://www.reddit.com/r/Netbox/comments/1ibye4l/topology_view_is_crap/
- WebCola (constraint-based force) supports separation, alignment and group constraints, which makes it better than d3-force. But its constraints are **soft**: it "will always generate a layout, even if the constraints are not satisfied." [V] https://github.com/tgdwyer/WebCola , https://arxiv.org/pdf/2412.03310
  - For LLM-specified intent, silent constraint violation is exactly the wrong failure mode.
- Force layout is only acceptable for "discovered unknown topology" exploration (NetBrain-style). It is not acceptable for architecture diagrams.

### 1.7 Full-mesh leaf–spine without spaghetti
A full mesh between S spines and L leaves has S×L links, for example 4×8 = 32. Options, from most faithful to most abstract:
1. **Two aligned rows with straight diagonal lines.** This is the canonical vendor drawing: spines centered over the leaf row, thin light-grey straight edges, no orthogonal routing. Readable up to about 4×8. Do **not** route a mesh orthogonally: shared vertical channels turn it into an unreadable bus where you cannot tell which leaf connects to which spine. [K: vendor convention; Schematex's `layout: spine-leaf` uses the same rows-plus-auto-mesh approach [V] https://schematex.js.org/examples/network-spine-leaf-fabric]
2. **Bus / rail abstraction (nwdiag style).** Draw a horizontal "fabric" bar between the tiers. Each spine drops one line to the bar and each leaf rises one line, labelled "full mesh, 2×100G per leaf→spine". nwdiag draws networks as horizontal busbars that nodes attach to. [V] https://plantuml.com/nwdiag
   - In ELK, `elk.layered.mergeEdges: true` (default false) merges port-less edges so they touch nodes at the same point, giving hyperedge junctions. That looks like a bus but loses the per-link meaning. [V option exists; visual result K]
3. **Container-to-container aggregate edge.** Put spines in a "Spine layer" group and leaves in a "Leaf layer" group, and draw one thick edge between the groups labelled "eBGP L3LS full mesh, 32×400G". Best for high-level and P1/P2-style diagrams.
4. **Representative links.** Draw one leaf (or MLAG pair) fully meshed, and give the rest a single ghosted line or "×N" badge.
- Rule of thumb for our engine: **if S×L > ~16, default to (2) or (3); otherwise use (1).** Always keep MLAG leaf pairs as a small group with a short horizontal peer-link.

---

## 2. Concrete ELK option sets (elkjs JSON)

### 2.1 Root: tiered top-down network with nested groups (the default)
```json
{
  "id": "root",
  "layoutOptions": {
    "elk.algorithm": "layered",
    "elk.direction": "DOWN",
    "elk.hierarchyHandling": "INCLUDE_CHILDREN",
    "elk.edgeRouting": "ORTHOGONAL",
    "elk.layered.layering.strategy": "NETWORK_SIMPLEX",
    "elk.layered.cycleBreaking.strategy": "MODEL_ORDER",
    "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
    "elk.layered.crossingMinimization.forceNodeModelOrder": "false",
    "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
    "elk.layered.nodePlacement.bk.fixedAlignment": "BALANCED",
    "elk.partitioning.activate": "true",
    "elk.spacing.nodeNode": "40",
    "elk.layered.spacing.nodeNodeBetweenLayers": "80",
    "elk.spacing.edgeNode": "20",
    "elk.spacing.edgeEdge": "12",
    "elk.layered.spacing.edgeNodeBetweenLayers": "20",
    "elk.layered.spacing.edgeEdgeBetweenLayers": "12",
    "elk.layered.unnecessaryBendpoints": "false",
    "elk.layered.mergeEdges": "false",
    "elk.separateConnectedComponents": "false",
    "elk.layered.thoroughness": "20",
    "elk.padding": "[top=24,left=24,bottom=24,right=24]"
  },
  "children": [],
  "edges": []
}
```
- Every node gets `"elk.partitioning.partition": "<tier index>"`, e.g. 0=Internet/WAN, 1=edge/peering, 2=core/spine, 3=leaf, 4=servers/services. Emit nodes and edges in the LLM's intended left-to-right order so `considerModelOrder` keeps it. Each edge should list the **upper-tier node as source** so `MODEL_ORDER` cycle breaking points every edge downward. [option ids V; combined behaviour K]
- If partitioning misbehaves inside containers, fall back to `"elk.layered.layering.layerConstraint": "FIRST"` for the top tier (Internet) and `"LAST"` for the bottom tier (servers). Use dummy invisible "tier anchor" edges to force the middle tiers. [K]

### 2.2 Group/container node (site, security zone, tier band)
```json
{
  "id": "dc1",
  "layoutOptions": {
    "elk.padding": "[top=44,left=20,bottom=20,right=20]",
    "elk.nodeLabels.placement": "[H_LEFT, V_TOP, INSIDE]",
    "elk.nodeSize.constraints": "[MINIMUM_SIZE]",
    "elk.nodeSize.minimum": "(240, 120)"
  },
  "labels": [{ "text": "DC1 — Ashburn", "width": 120, "height": 18 }],
  "children": []
}
```
Top padding reserves space for the header label. Don't set `elk.direction` here; it is ignored under INCLUDE_CHILDREN.

### 2.3 Device node with logical side ports (high-level view)
```json
{
  "id": "spine1", "width": 180, "height": 56,
  "layoutOptions": { "elk.portConstraints": "FIXED_SIDE", "elk.partitioning.partition": "2" },
  "ports": [
    { "id": "spine1:up",   "width": 1, "height": 1, "layoutOptions": { "elk.port.side": "NORTH" } },
    { "id": "spine1:down", "width": 1, "height": 1, "layoutOptions": { "elk.port.side": "SOUTH" } },
    { "id": "spine1:peer", "width": 1, "height": 1, "layoutOptions": { "elk.port.side": "EAST" } }
  ]
}
```
Edge: `{ "id": "e1", "sources": ["spine1:down"], "targets": ["leaf1:up"] }`. Port ids map 1:1 to React Flow `sourceHandle` / `targetHandle`.

### 2.4 Port-level view (Arista front panel order matters)
Use `"elk.portConstraints": "FIXED_ORDER"` and give each interface `"elk.port.index"` in front-panel order plus its side. Expect more crossings; that is the price of truth.

### 2.5 Left-to-right flow view (traffic flow, e.g. "upload → transcode → storage → CDN")
Same as 2.1 but with `"elk.direction": "RIGHT"`. Edges become directed flows. Consider `"elk.edgeRouting": "SPLINES"` for flow aesthetics, or keep `ORTHOGONAL` for an engineering look.

### 2.6 Route-only mode (nodes already placed by our own grid/tier engine)
elkjs cannot route around fixed nodes nicely, because the `fixed` algorithm keeps given bend points. Options: libavoid-js (WASM), the React Flow Pro libavoid example, smart-edge, or simple straight or `step` edges with handle-side selection. [K]

---

## 3. React Flow specifics
- Official examples:
  - Layouting overview, Dagre tree, Elkjs tree, Elkjs multiple handles (ports), Sub flows, Auto Layout (re-layout on change), Floating edges, Simple floating edges, Edge Routing (Pro, libavoid). https://reactflow.dev/examples/layout/elkjs , https://reactflow.dev/examples/layout/elkjs-multiple-handles , https://reactflow.dev/examples/layout/auto-layout , https://reactflow.dev/examples/edges/floating-edges [V]
- Edge types: `default` (bezier), `straight`, `step`, `smoothstep`, `simplebezier`.
  - Built-in edges ignore ELK bend points. To render ELK's orthogonal routes faithfully, write a custom edge that draws `sections[].startPoint/bendPoints/endPoint` as an SVG path. Convert the points to absolute coordinates: they are relative to the edge's container. [K]
  - Simpler alternative: keep `smoothstep`/`straight` and choose handles by relative tier (source bottom → target top). This works well when nodes are on a clean grid.
- Floating edges compute the attachment point from node geometry. They look good for straight meshes (leaf-spine) and let us drop port handles in high-level views. [V]
- Performance: memoize custom node and edge types, declare them outside components, and keep store subscriptions narrow. `onlyRenderVisibleElements` helps on 1k+ nodes but has had regressions. Our 10–100 node diagrams are not perf-bound. [V] https://reactflow.dev/learn/advanced-use/performance
- Run elkjs in a Web Worker (`elkjs/lib/elk-worker.min.js`). It is async and about 1.4 MB, so lazy-load it. [V size; K worker]
- Other libraries: `@yworks/yfiles-layout-reactflow` (commercial, best quality), `react-flow-smart-edge` (routing), and d3-dag (DAG only, no groups).
  - "react-flow-auto-layout": I found no maintained package of note. Everyone wraps elkjs or dagre in a `useLayout` hook, as the React Flow examples do.

---

## 4. How network tools and vendors lay out topology
| Tool | Layout approach |
|---|---|
| **netbox-topology-views** | vis.js physics by default. Dragging pins a node. Coordinate Groups store alternative saved layouts. No tiering by role. Users call the result a hairball until positions are saved. [V] |
| **NextBox UI (NetBox/Nautobot)** | NeXt UI. `INITIAL_LAYOUT` = `vertical` / `horizontal` / `auto`, with layering by device role. [V] https://github.com/iDebugAll/nextbox-ui-plugin |
| **Containerlab graph / clab2drawio** | Levels inferred from links or set via `graph-level`, with `graph-posX/Y` overrides. Vertical/horizontal/auto with scoring. Icon-to-style mapping (`router→dcgw`, `switch→leaf`, `host→server`). [V] |
| **netlab** | Emits GraphViz/D2. `graph.rank` per node group creates `rank=same` tiers. Link order matters. [V] |
| **nwdiag (PlantUML)** | Networks are horizontal **busbars**. Nodes attach to one or more networks, with jump-lines when crossing. `group` boxes. Peer `--` links skip the bus. Good for L3 segment views, not fabrics. [V] https://plantuml.com/nwdiag |
| **NetBrain** | "Layout by Tag": layers and tags (e.g. a core layer) drive placement. Built-in symmetric, circular, hierarchical, orthogonal and upward-tree geometry layouts. Saved sample layouts can be reapplied. [V] https://www.netbrain.com/docs/12tp0fe0ge/help/HTML/layout-types.html |
| **NVIDIA NetQ** | Tiers by assigned switch role (leaf / spine / super-spine), plus "Auto arrange". [V] https://docs.nvidia.com/networking-ethernet-software/cumulus-netq-413/Monitor-Operations/Topology-View |
| **LibreNMS** | Weathermap (manual `POSITION x y`) is deprecated in favour of Custom Maps, where nodes are placed by clicking. Netmap is auto (vis.js). [V] https://docs.librenms.org/Extensions/Custom-Map/ |
| **Batfish** | Provides L3 edges (`layer3Edges`) as data only. Rendering is left to tools like netoviz. [V] |
| **Arista AVD examples** | Physical topology SVGs: two spines on top, leaf pairs (MLAG) below, L2 leaves and servers at the bottom, interface names on links, plus separate underlay-BGP and overlay-BGP figures with ASNs. Spines share one ASN and each MLAG pair shares one ASN. [V captions/text] https://avd.arista.com/5.7/ansible_collections/arista/avd/examples/single-dc-l3ls/index.html , dual-DC: https://avd.arista.com/4.8/examples/dual-dc-l3ls/index.html |
| **Forward Networks** | Not found in this research. |

Common pattern: **role or tier is an explicit attribute (tag, label, rank) that drives layered placement. Saved manual positions override it.** The serious tools never rely on pure inference.

---

## 5. Practitioner opinions (Reddit r/networking, r/Netbox, HN)
- "I've never seen an automated diagram that 'looks good'" (74 upvotes). Reply: "Most automation naively attaches connectors between connected devices and calls it a day. That's a guaranteed recipe for hot garbage" (21 upvotes). https://www.reddit.com/r/networking/comments/1ec3u10/automating_network_diagrams/
- Same thread:
  - "Graphviz is great for directional graphs… [OSPF database → graph] only kind of ok because it's harder to make a sensible layout without directions." This confirms that **direction/tier is the missing ingredient**.
  - A popular workaround is a **draw.io template with Jinja variables filled from IPAM**: fixed standard layout, generated content.
- Diagram template thread (https://www.reddit.com/r/networking/comments/1qk1gjx/):
  - "Circles, rectangles, lines and text. Physical and logical topologies are represented by separate drawings… Don't get cute with photorealistic nonsense" (21 upvotes).
  - "Rectangles and lines. A small amount of color coding… So much easier to actually read."
  - "Trying to put everything into one diagram just turns it into spaghetti. Each diagram should answer one question well."
  - Separate tabs for L1/L2, L3, Mgmt, OOB and SD-WAN.
  - The most useful diagrams are "very, very high-level": DMZ boxes, an Internet cloud on top, firewalls, and lines down to DC/AWS/segments.
  - Keep each diagram to one letter-size page; split if bigger.
  - Label links with IP/VLAN and use `.1/.2` at the ends.
- r/Netbox, "topology view is crap": hairball, nodes snap back. Answer: enable `allow_coordinates_saving`. Physics layout is not acceptable without pinning.
- HN (Show HN Reladraw): Graphviz/Mermaid "don't let me decide how the diagram looks"; dot ranks and ports are "more hints for the layout engine, not deterministic declarations". https://news.ycombinator.com/item?id=49858513
- networkdiagram101.com tip titles: draw hierarchically, avoid crossing links, use layers, use insets for detail, use grids and guides, use a border (grouping), use a legend, show failover scenarios.

---

## 6. Conventions checklist (for prompts and the engine)
1. **Top-down tiers** for physical and topology views: Internet/WAN/IXP/transit → edge/peering routers → (firewalls/DMZ) → core/spine → leaf (MLAG pairs) → servers/services/OCAs. Only external clouds sit above the edge.
2. **Left-to-right** for flow views (upload → process → store → deliver; request path). Use numbered steps on edges.
3. **One question per diagram.** Physical / L3-routing (ASNs, eBGP sessions) / overlay / management-OOB / flows are separate views or layers. Never mix them in one drawing.
4. **Containers:**
   - sites (DC1, DC2, PoP-A) as the outer groups
   - security zones / VRFs as inner groups or tinted bands
   - MLAG pairs as tight 2-node groups with a short horizontal peer-link
   - tiers may be invisible bands
5. **Symmetry:** redundant pairs side by side and mirrored; spines centered over leaves; identical sites drawn identically (same relative layout), stacked or side by side.
6. **Edges:**
   - straight within a mesh
   - orthogonal for long or cross-group edges
   - bundle or aggregate when S×L > 16
   - label speeds/LAG (e.g. "4×100G LACP")
   - put interface names at the ends only in port-level views
   - use colour or dash for type (underlay vs overlay vs WAN vs DCI vs mgmt), with a legend
7. **Nodes:** rectangles or simple icons, hostname + model (7280R3) + role, colour by role or platform family (R-series deep-buffer vs X-series). Avoid photorealistic icons.
8. **Grid alignment:** every node in a tier shares a y-coordinate, and pairs share a row.
9. **Fits on one page** (letter or landscape slide). If bigger, split into an overview plus insets (a "detail of PoP-A" sub-diagram).
10. **Legend** for colours and line styles. Show failover or redundancy explicitly where relevant.

---

## 7. So what for our app

1. **Don't give the LLM pixels, and don't give it total freedom. Give it a semantic layout vocabulary.**
   - Per node: `tier` (enum or int), `group` (site/zone/pair), `order` within tier, `role`, `style`.
   - Per edge: `kind` (uplink/peer/mesh/flow/dci/mgmt), `bundle` (e.g. "full-mesh spine-layer↔leaf-layer"), label.
   - This is the netlab `graph.rank` / clab `graph-level` / NetBrain "layout by tag" pattern, which every serious network tool converged on. It also matches the owner's finding that row/column placement works best: tier = row, order = column. Groups and bundles add the expressiveness that plain grids lack.
2. **Deterministic engine, one pass, no repair loops.** The engine compiles the semantic JSON to positions. Two viable implementations:
   - **(a) Custom tier-grid packer (recommended first):**
     - Rows = tiers. Columns follow LLM `order`.
     - Containers are sized bottom-up from their children, and sites are placed side by side with aligned tier rows across sites, which ELK can't guarantee.
     - Pairs sit adjacent and the mesh is centered.
     - Edges use React Flow `straight` (mesh) or `smoothstep` (cross-tier), with handle sides chosen by relative tier.
     - Predictable and debuggable, and it gives cross-site tier alignment for free.
   - **(b) ELK Layered with §2.1 options** (partition = tier, model order = LLM order, `INCLUDE_CHILDREN`):
     - Better crossing minimization and real orthogonal routing.
     - Risks: nested containers can't change direction, partition semantics inside groups are fuzzy, cross-site rows don't line up, and the bundle is 1.4 MB.
     - Good as an "Auto-tidy" button, or for edge routing on top of (a)'s positions.
   - Prototype both against P1/P2 and compare screenshots. My prior is that (a) gives better P2-style "compact, editable hierarchical diagram with direct straight connections".
3. **Leaf–spine mesh is a first-class primitive**, not N×M edges the LLM must enumerate.
   - The LLM says `{"mesh": {"from": "spine-layer", "to": "leaf-layer", "label": "eBGP, 2×400G per leaf"}}`.
   - The engine chooses the rendering: full straight mesh if ≤16 links, otherwise a bus bar or group-to-group aggregate edge.
   - Fewer tokens, fewer LLM errors, consistent look.
4. **Never use force-directed layout** for generated architecture diagrams. Use it at most for an "explore discovered topology" mode.
5. **Ports:**
   - High-level view: logical side handles only (N=uplink, S=downlink, E/W=peer/DCI).
   - Port-level view, where our Arista DB is the differentiator: real interface handles with `FIXED_ORDER`. Keep it as a separate view, generated from the high-level diagram plus the device DB, not by the LLM.
6. **Views, not one mega-diagram.** Let the agent emit several views of one model (physical, L3/BGP, flows L→R, management). This matches the strongest practitioner consensus: "each diagram should answer one question".
7. **User edits win.** After generation, positions are pinned (as in netbox-topology-views Coordinate Groups and NetBrain saved layouts). Re-layout only on explicit "tidy" and never move user-pinned nodes. For incremental re-layout with ELK, `INTERACTIVE` strategies exist.
8. **Style defaults to bake in, not prompt for:**
   - simple rectangles
   - colour by role or platform family
   - grey thin mesh lines
   - coloured flow overlays with step numbers
   - container headers top-left
   - a legend auto-generated from the edge kinds used
