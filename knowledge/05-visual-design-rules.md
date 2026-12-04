# 05 — Visual design rules for network / architecture diagrams

Topic E. What makes technical and network diagrams look good and stay readable, turned into rules an engine can enforce. Written for the React Flow based network-diagram app plus Gemini agent (see 00-brief.md).

Sources were read on 2026-12-04. Where a claim comes from my own background knowledge and not from a source read in this session, it is marked **[bk]**.

---

## 1. Findings

### 1.1 Graph-drawing aesthetics research (what measurably helps humans)

- **Edge crossings matter most.** In Purchase's controlled studies, minimising crossings was "by far the most important aesthetic". Minimising bends came second. Symmetry was inconclusive or weak. Purchase also notes that fewer crossings often costs symmetry. Sources: [Purchase 1997, Which aesthetic has the greatest effect](https://link.springer.com/chapter/10.1007/BFb0021827), [Validating graph drawing aesthetics](https://link.springer.com/content/pdf/10.1007/BFb0021827.pdf).
- **Purchase 2002, "Metrics for graph drawing aesthetics"** defines normalised 0..1 metrics for crossings, bends, minimum angle at a node (angular resolution), edge and node orthogonality, symmetry, upward flow, and edge-length uniformity. These are directly computable on our JSON. [JVLC 2002](https://innovis.cpsc.ucalgary.ca/innovis/uploads/Courses/InformationVisualizationDetails2009/Purchase2002.pdf) (host was down; summarised from search abstracts). Newer work: Mooney, Purchase, Wybrow and Kobourov (2024), [The multi-dimensional landscape of graph drawing metrics](https://research.monash.edu/en/publications/the-multi-dimensional-landscape-of-graph-drawing-metrics/), uses 10 normalised metrics, including node uniformity, crossing angle and edge-length deviation.
- **Crossing angle matters as much as crossing count.** In the [Huang eye-tracking study (arXiv 0810.4431)](https://ar5iv.labs.arxiv.org/html/0810.4431), median path-finding time was 6.8 s with no crossings, 14.7 s with near-90° crossings and **29.4 s with small-angle crossings** (p<0.001). Near-right-angle crossings were "almost ignored" by the eye. Small angles caused back-and-forth eye movement. Follow-up: Huang, Eades and Hong, "Larger crossing angles make graphs easier to read" (JVLC 2014). **Rule: if a crossing cannot be removed, make it close to 90°.** Orthogonal routing gives this for free.
- **The geodesic tendency.** Readers follow edges that point geometrically toward the target, even when those edges are the wrong path. Error rates reached 31–37% when the true path left the straight line. **Rule: the path of a flow should run in the direction of travel, so place the flow's source and destination on a monotone axis (top to bottom or left to right) without detours.**
- **Homogeneity can beat fewer crossings.** A survey reports one study where uniform, regular structure improved readability more than fewer crossings did ([Beyond-planarity survey, arXiv 1804.07257](https://arxiv.org/pdf/1804.07257)). For network fabrics this supports **canonical regular layouts** for spine-leaf full mesh: crossings are unavoidable and readers expect the pattern.

### 1.2 Perception and cognitive load

- **Gestalt grouping.** Readers group items by similarity, proximity, connection and enclosure. **Enclosure (common region) is the strongest cue.** It overrides similarity, proximity and connection. Source: Bang Wong, [Gestalt principles, Nature Methods 2010](https://www.nature.com/articles/nmeth1110-863). NN/g warns that too many nested containers create clutter ([Common region](https://www.nngroup.com/articles/common-region/)). Implications:
  - Use enclosure for real semantic groups (site, tier, zone, VRF).
  - Use proximity for weaker association.
  - Never put a node in the gap between two groups. The reader cannot tell which group it belongs to.
- **Moody, "Physics of Notations" (IEEE TSE 2009)** ([IEEE](https://ieeexplore.ieee.org/document/5353439)) sets out 9 principles **[bk for the full list]**:
  - **Semiotic clarity:** one symbol per concept, 1:1.
  - **Perceptual discriminability:** symbols differ on more than one visual variable.
  - **Semantic transparency:** the symbol suggests its meaning.
  - **Complexity management:** modularise and use hierarchy.
  - **Cognitive integration:** cross-diagram navigation, so the same node looks identical in every view.
  - **Visual expressiveness:** use shape, colour, size, brightness, texture, orientation and position (8 visual variables).
  - **Dual coding:** text plus graphics.
  - **Graphic economy:** keep the symbol vocabulary small, roughly 7±2 symbol types.
  - **Cognitive fit:** adapt to the audience.
- **Working memory.** Simon Brown limits descriptive text to "a single sentence, or perhaps 5±2 bullet points" ([How to review a software architecture diagram](https://dev.to/simonbrown/how-to-review-a-software-architecture-diagram-6p0)). One practitioner standard caps topology diagrams at **15–20 nodes per diagram**, with representatives for repeated devices ("10 workstations") ([Network diagram standards](https://josephstreeter.github.io/docs/infrastructure/networking/diagram-standards.html)).

### 1.3 Architecture-diagram style guides

- **C4 / Simon Brown** ([notation](https://c4model.com/diagrams/notation), [checklist](https://c4model.com/diagrams/checklist)):
  - Every diagram has a title stating its type and scope, plus a **key/legend**.
  - Every element has a name, a type, a short description and its technology.
  - Every line is **unidirectional and labelled** with its intent, never "uses". Inter-process lines name the protocol.
  - Use colour consistently, and design for print and colour blindness.
  - The checklist also asks whether every colour, shape, icon, border style, **element size**, arrowhead and line style is understood. **Every visual variable you use must carry meaning and appear in the legend.**
- **IcePanel, top 6 mistakes** ([blog](https://icepanel.io/blog/top-6-mistakes-in-software-architecture-diagrams)):
  - Unlabelled lines.
  - Colours or shapes with no key.
  - Line styles or arrowheads with no key.
  - Icons with no name.
  - No title or description.
  - No last-updated date or author.

  IcePanel's "tags/overlays" let one model show different perspectives (risk, cost, tech) without redrawing. That is the same idea as our view layers.
- **Azure Well-Architected, [design diagrams](https://learn.microsoft.com/en-us/azure/well-architected/architect-role/design-diagrams):**
  - Always use directional arrows. Prefer two one-way arrows over bidirectional ones.
  - Label everything.
  - Standardise colours, casing, icon sizes, line weights, line types, arrowheads and border styles.
  - **"Layer, don't overload"**: use progressive disclosure.
  - Add a legend whenever line or border semantics exist.
  - **Pair colour with pattern**, never colour alone.
  - Add metadata: title, description, date, author, version.
  - For network diagrams, it suggests **one diagram for east-west and another for north-south traffic**. That maps directly onto P1's split-plane request.
- **AWS conventions:**
  - The [AWS networking best-practices diagram conventions](https://aws.github.io/aws-networking-best-practices/community/conventions/) set: min line width 1pt; **solid = primary connection or container, dashed = secondary**; open arrowheads; min font 12px; Regular weight, Bold only for emphasis, never Thin or Light; short labels centred under the icon; longer text goes into callouts; split complex content across several diagrams; contrast at least 4.5:1; must stay readable when scaled to 700px wide; never rely on colour alone.
  - The AWS icon deck: **numbered callouts are black circles with bold white numbers**. Order them as linearly as possible (left to right, top to bottom, or clockwise). Use large callouts for simple diagrams and small ones for complex diagrams, and never mix sizes. The numbered steps are repeated as a list matching the numbers below the diagram ([AWS reference architectures](https://docs.aws.amazon.com/solutions/latest/workload-discovery-on-aws/architecture-overview.html)). Lines are 2pt, text is black, and you do not recolour or resize icons.
- **Official AWS group styles**, read from draw.io's AWS4 library ([Sidebar-AWS4.js](https://github.com/jgraph/drawio/blob/dev/src/main/webapp/js/diagramly/sidebar/Sidebar-AWS4.js)). The pattern: **outline-only groups, label top-left after a small group icon, dashed border for logical or abstract groups, tinted fill only for the innermost groups.**

  | Group | Stroke | Fill | Dashed |
  |---|---|---|---|
  | AWS Cloud | #232F3E | none | no |
  | Region | #00A4A6 | none | yes |
  | Availability Zone | #147EBA | none | yes |
  | VPC | #8C4FFF | none | no |
  | Security group | #DD3522 | none | no |
  | Auto Scaling group | #D86613 | none | yes |
  | Private subnet | #00A4A6 | **#E6F6F7** | no |
  | Public subnet | #7AA116 | **#F2F6E8** | no |
  | Corporate DC | #7D8998 | none | no |

- **AWS Builder guidance** ([How to design better AWS architecture diagrams](https://builder.aws.com/content/3DttzYU07FWj09CqNczGbfSnYF4/how-to-design-better-aws-architecture-diagrams)):
  - Lay out top-down so the request lifecycle reads naturally.
  - Build the structure first (account, region, VPC, AZ, subnet), then place services into it.
  - Make one view per audience (business, dev, leadership).

### 1.4 Network-specific conventions

- **Separate diagrams per layer.** The NSRC/AfNOG "Network Diagram Hints" ([PDF](https://www.ws.afnog.org/afnog2012/nme/presos/00_Network_Diagram_Hints.pdf)) say to keep Physical (cabling), L2 switching and L3 routing in separate diagrams. If you combine L2 and L3, make it explicit where switching ends and routing starts. L3 diagrams show subnets on links. Physical diagrams show cable type and count ("2x 62.5 fiber", "12xG.652.D").
- **Practitioner consensus**, from vendor blogs and Reddit (e.g. r/networking ["How do you guys do network diagrams"](https://www.reddit.com/r/networking/comments/7uwf64/how_do_you_guys_do_network_diagrams_documentation/): "a huge wire diagram… accurate, but people just get confused"):
  - Use 3 tiers of documents: a simple high-level overview, a mid-level view with traffic and app flows, and a low-level wiring view.
  - Overlaying physical and logical "gets too messy and wordy".
  - Don't draw L2 switches on L3 diagrams unless they route.
- **Link semantics.** No universal standard exists. Common conventions:
  - Thicker line means faster link ([IBM Netcool line thickness by speed](https://www.ibm.com/docs/SSSHRK_4.2.0/admin/task/adm_customlinethickness.htm)).
  - **Dashed lines are overloaded.** They can mean wireless, VPN, logical or aggregate link. Schematex uses dashed = VPN/wireless, **double line = LAG**, orange = fiber, and **logical overlays (VLAN/VRF/zone) = dashed tinted region**, while physical containers (site, rack) have solid borders ([Schematex network docs](https://schematex.js.org/docs/network)).
  - Speed goes as a text label mid-link, ports at the link ends.
  - Default layout is "tiered" (edge, core, distribution, access), plus spine-leaf and other modes.
  - Practitioner standard: put the Internet/WAN at the top and endpoints at the bottom ([diagram standards](https://josephstreeter.github.io/docs/infrastructure/networking/diagram-standards.html)).
- **Colour for state.** Juniper NorthStar uses red, green and blue for utilisation ([Juniper legend](https://juniper.net/documentation/us/en/software/northstar6.2.3/northstar-controller-user-guide/topics/concept/northstar-web-ui-link-util-legend.html)). Takeaway: don't spend hue on one property in one view and a different property in the next view of the same diagram set.
- **Security.** Use documentation IP ranges (192.0.2.0/24, 2001:db8::/32) in generated examples ([AWS conventions](https://aws.github.io/aws-networking-best-practices/community/conventions/)). Reddit sysadmins also warn against publishing real IPs.

### 1.5 Why ByteByteGo and Excalidraw-style diagrams appeal

- **ByteByteGo.** Third-party analysis describes the look as high information density, no visual noise, recognisable tech icons instead of generic boxes, and flow shown with arrows and sometimes animation. The diagram is the deliverable, not decoration ([Medium](https://medium.com/javarevisited/how-bytebytego-makes-system-design-easy-for-visual-learners-5196ba31bec3), [DEV](https://dev.to/rahishsaifi/how-to-create-bytebytego-like-animated-diagrams-for-free-4ece)). **[bk]** Visible traits:
  - Soft pastel tinted panels with rounded corners act as groups.
  - Large numbered step badges sit on the edges.
  - Short verb labels on arrows.
  - One flow per picture.
  - Generous whitespace.
  - Consistent icon size.
  - Left-to-right reading order.
- **Hand-drawn / sketchy.** Wood and Dykes (IEEE TVCG 2012) found that sketchy rendering signals "work in progress, human input" and raises engagement, but **it hurts precise reading as sketchiness rises** ([paper](https://openaccess.city.ac.uk/id/eprint/1274/1/wood_sketchy_2012.pdf)). draw.io offers a rough.js "sketch" style that makes diagrams "less intimidating" ([draw.io rough style](https://www.drawio.com/blog/rough-style)). **Implication:** offer sketch mode as a theme toggle for early design talks, never as the default for BoM-grade drawings.

### 1.6 Layout engine reference values

- ELK Layered defaults: `spacing.nodeNode = 20` (within a layer), `layered.spacing.nodeNodeBetweenLayers = 20`, `spacing.edgeNode = 10`, `layered.spacing.edgeNodeBetweenLayers = 10` ([ELK spacing](https://eclipse.dev/elk/reference/options/org-eclipse-elk-layered-spacing-nodeNodeBetweenLayers.html), [ELK Layered](https://eclipse.dev/elk/reference/algorithms/org-eclipse-elk-layered.html)).
- These defaults are tuned for small UML-ish nodes. **For labelled network diagrams they are far too tight.** Scale them about 3–5x, and leave layer gaps large enough to hold edge labels.

---

## 2. Enforceable design rules

Severity: **E** = error (block or auto-fix), **W** = warning (score penalty), **S** = style default the engine applies itself.

All coordinates are in canvas px at zoom 1, on an 8px base grid.

### A. Structure and views

1. **[E] One view, one question.** Each view has `viewType ∈ {physical, logical-l3, overlay, flow, ops}` and a title stating type and scope, e.g. "Physical: Peering edge & core, POP-AMS".
   - *Check:* `view.title` is not empty and `view.type` is set.
2. **[E] No mixed abstraction levels.** On a `logical-l3` view, no edge has `kind=physical-cable`. On a `physical` view, no edge has `kind ∈ {bgp-session, evpn, vxlan-tunnel}` unless that overlay layer is switched on explicitly.
   - *Check:* the set of `edge.kind` values is a subset of `allowedKinds[view.type]`.
3. **[W] Node budget.** At most 25 visible nodes per view (target 12–20). Beyond that, collapse repeated devices into one representative node with a count badge, e.g. "OCA ×48", "Leaf pair ×12".
   - *Check:* `visibleNodes ≤ 25`.
   - *Auto-fix:* group nodes with the same (role, model, parent) and replace them with a stack node.
4. **[W] Group budget.** At most 7 top-level groups. Nesting depth at most 3 (e.g. Site → Tier/Zone → Pod). Use 4 only for cloud constructs (Region → VPC → AZ → subnet).
   - *Check:* `depth(parentId chain) ≤ 3`, and `count(groups with no parent) ≤ 7`.
5. **[W] Symbol vocabulary.** At most 7 distinct node shape/icon types and at most 5 distinct edge styles per view (graphic economy).
   - *Check:* count the distinct `node.style.kind` and `edge.style.key` values.
6. **[E] Same node, same look, every view.** A device keeps its id, icon, label and colour across views. Only visibility and emphasis change.
   - *Check:* the `node.style` hash is equal across views for the same `node.id`.

### B. Placement and spacing

7. **[S/E] Grid snap.** Every `position.x/y` and every group `width/height` is a multiple of 8.
   - *Check:* `v % 8 == 0`.
8. **[E] No overlaps.** Node bounding boxes, inflated by 8px, must not intersect. Sibling groups don't intersect. A child's box lies inside its parent's box minus padding.
   - *Check:* AABB intersection test, and a containment test against `parent.inner`.
9. **[E] Proximity ratio (Gestalt).** The gap between sibling groups is at least 2× the gap between nodes inside a group. Defaults: intra 40, inter 96.
   - *Check:* `minInterGroupGap ≥ 2 * maxIntraGroupGap`.
10. **[E] No orphan in a gutter.** A node that isn't a member of group G must not sit within 48px of G's border unless it is that group's external attachment (e.g. an ISP cloud).
    - *Check:* distance from the node to every non-parent group border is at least 48.
11. **[S] Tiers are rows.** Hierarchical network roles map to rows (or columns in LR mode) in a fixed order. Top to bottom: `external/ISP/IXP → peering-edge → core/spine → leaf/ToR → servers/OCA/compute → storage`. Management and OOB sit in a separate band at the bottom or right. All nodes in a tier share the same y (±0).
    - *Check:* `stdev(y) == 0` per tier, and the tier order is monotone.
12. **[W] Monotone flow.** At least 90% of directed data edges point "downstream" (dy > 0 in TB, dx > 0 in LR). This is Purchase's upward-flow metric, inverted.
    - *Check:* fraction of edges with `sign(dy) == layoutDir`.
13. **[S] Redundant pairs side by side.** Members of an HA/MLAG/redundant pair (`pairId`) are adjacent in the same tier with 40px between them. The pair is centred over the nodes it serves.
14. **[W] Symmetry where structure is symmetric.** If the A/B planes or DC1/DC2 are structurally identical, their layouts mirror each other: same relative positions, same order.
    - *Check:* the positions of matched nodes are reflected around the axis to within 8px.
15. **[S] Canvas margins.** Keep 48px around all content. The legend, title block and side panels sit outside the topology bounding box and never overlap it.

### C. Edges

16. **[S] Routing.** Orthogonal ("smoothstep") routing is the default for physical and logical views. For P2-style "direct straight connections", use straight lines only when the endpoints are vertically or horizontally aligned (|dx| ≤ 8 or |dy| ≤ 8), otherwise fall back to orthogonal.
17. **[W] Bends.** At most 2 bends per edge, with a mean of 1 or less across the view.
    - *Check:* count the polyline segments minus 1.
18. **[W] Crossings.** Zero crossings is the target, outside canonical spine-leaf meshes which are exempt (rule 19). Otherwise flag a view with more than `0.1 × |E|` crossings. Every crossing must be at least 60° (orthogonal routing gives 90°).
    - *Check:* segment-intersection test plus the angle between segments.
19. **[S] Spine-leaf meshes.** Draw a full mesh between tiers as straight or orthogonal lines that fan evenly. If a full mesh has more than 16 edges (e.g. 4 spines × 8 leaves), replace it with a **bundle edge**: one thick line from the spine group to the leaf group labelled "full mesh, 4×100G per leaf".
    - *Check:* if mesh edges exceed 16 and the view is not physical-detail, require a bundle.
20. **[E] No edge through a node.** No edge segment passes through a non-endpoint node's box, inflated by 10px (ELK's edgeNode spacing).
21. **[W] No edge through an unrelated group.** An edge enters a group only if one of its endpoints lies inside that group.
22. **[S] Handles by direction.** Connect at the handle on the side facing the other endpoint (top/bottom for tier links, left/right within a tier). Spread multiple edges on one side at least 16px apart (port spacing). Never stack two edges on the same handle point.
23. **[E] Direction.** Data and flow edges are one-way arrows. Bidirectional relationships use two edges or a plain link with no arrowheads (physical cable). Never use double-headed arrows (Azure WAF, C4).
24. **[W] Edge labels.** Use at most 1 short label per edge (≤ 18 characters, e.g. "2×100G LAG", "eBGP", "DX 10G"). Place it at the midpoint of the longest straight segment, on a background chip, and keep it at least 8px away from nodes and other labels. Put long text (protocol details) in the side panel.
    - *Check:* `label.length ≤ 18`, and no overlap between label boxes.
25. **[W] Labels on all semantic edges.** Every logical, overlay or flow edge has a label. Physical edges may stay unlabelled only if the legend explains their style and the view isn't a cabling view.
    - *Check:* the label exists when `kind ∉ {physical-default}`.

### D. Colour, line style and emphasis

26. **[E] Every encoding appears in the legend.** Each fill colour, stroke colour, dash pattern, line weight, icon and badge used in a view appears in that view's auto-generated legend. Each legend entry is used at least once.
    - *Check:* `set(usedEncodings) == set(legendEntries)`.
27. **[E] Never colour alone.** Every colour distinction is paired with a second channel: dash pattern, weight, icon, or text label.
    - *Check:* no two edge styles differ only by colour.
28. **[W] Hue budget.** Use neutrals plus at most 5 semantic hues per view. Groups use **tints** (fill lightness ≥ 94%). Strong saturated colour is reserved for at most 1–2 emphasised things (the active flow, the risk).
    - *Check:* distinct hues ≤ 5, and every group fill has L ≥ 94 in OKLCH/HSL.
29. **[E] Contrast.** Text has at least 4.5:1 contrast against its own background (including group tint and edge-label chip). Lines have at least 3:1 against the canvas.
    - *Check:* WCAG luminance ratio.
30. **[S] Line weight encodes capacity, in 4 steps only:**
    - ≤ 10G: 1.5px
    - 25/40/50G: 2px
    - 100G: 3px
    - 400G or more: 4px

    Show LAGs as the member weight plus a parallel double stroke and the label "n×speed". Line weight is never used for anything else.
31. **[S] Dash pattern encodes "not a physical cable"**, as fixed in the theme (§3.4):
    - Solid: physical.
    - Dashed: logical or overlay (BGP session, EVPN, VXLAN, GRE, VPN).
    - Dotted: management/OOB, telemetry, control-plane.
    - Physical containers have solid borders. Logical containers (VRF, VLAN, zone, AS) have dashed borders.
32. **[S] Highlight = dim the rest.** When a flow or element is emphasised, everything else drops to 25–35% opacity. The emphasised path gets its flow colour at full saturation plus a 6px translucent halo. Only one highlight set is active per view.
33. **[W] Text sizes.** Use 3 levels only:
    - Group title: 13px, semibold, uppercase tracking.
    - Node title: 12–13px, semibold.
    - Secondary text: 11px, regular (model, role).

    Minimum 11px on canvas. Use no more than 2 text lines per node; overflow goes to the side panel.
    - *Check:* `font ∈ {13, 12, 11}`, and line count ≤ 2.

### E. Flows on top of topology

34. **[S] Flows are overlays, never extra topology.** A flow is an ordered list of node ids (and optionally edge ids). It renders as:
    - a coloured path along the existing edges (an offset parallel line, not a new routed edge);
    - numbered badges (●1 ●2 …) at the hops: filled circle, white bold number, diameter 20px, all one size per view;
    - a numbered step list in the side panel with the same numbers.
35. **[W] Flow budget.** At most 2 flows per view, 3 if their colours are maximally distinct. P1's "AWS control plane → OCA → ISP" and P2's "upload-to-publish" and "viewer-to-edge" each get their own flow view.
    - *Check:* `flowsVisible ≤ 2`.
36. **[W] Step order follows reading order.** Badge numbers increase left to right, top to bottom, or clockwise (AWS callout rule). At most 9 steps per flow; merge the rest.
    - *Check:* along the flow, the badge positions are monotone in the reading direction for at least 80% of steps.

### F. Annotation and "too much content"

37. **[E] Title block.** Every view has a title, a one-line subtitle (scope or assumption), a date or version, and "generated by" or author (C4, IcePanel, Azure WAF).
38. **[E] Legend.** The legend is auto-generated from the encodings in use (rule 26). It is docked bottom-right or in the side panel and is not draggable onto the topology.
39. **[E] No paragraphs on canvas.** Canvas text is limited to:
    - node names and 1 secondary line;
    - edge labels of 18 characters or fewer;
    - group titles;
    - callout notes of 140 characters or fewer, at most 3 per view, each anchored to a node or group with a leader line.

    BoM, risks, design rationale, Day-2 tooling and protocol details go to **side panels** (§4).
40. **[W] Representative services.** For application-level groups (P2: upload ingress, transcoding, metadata…), show one representative node per service group plus a scale badge ("GPU workers ×N"). Don't enumerate individual instances.

---

## 3. Proposed default theme ("Fabric Light")

### 3.1 Spacing tokens (8px grid)

| Token | px | Use |
|---|---|---|
| `grid` | 8 | snap unit |
| `node.w × node.h` | 176 × 64 | device card: 32px icon left, 2 text lines right |
| `node.compact` | 128 × 48 | dense views / representatives |
| `gap.pair` | 40 | between HA/MLAG pair members |
| `gap.intra` | 40 | between nodes in the same group/tier (horizontal) |
| `gap.tier` | 120 | vertical gap between tiers; holds edge labels (≥ 2 label heights + 2×edgeNode) |
| `gap.inter` | 96 | between sibling groups (≥ 2× intra) |
| `group.pad` | 24 | inner padding |
| `group.header` | 32 | title bar height (title + small icon, top-left) |
| `margin.canvas` | 48 | around topology bbox |
| `port.spacing` | 16 | between edges sharing a node side |
| `label.chip.pad` | 4 / 6 | vertical / horizontal padding |
| `badge.d` | 20 | flow step badge diameter |
| `radius.node` / `radius.group` | 8 / 12 | corners |

### 3.2 Palette

Neutrals (slate):

| Role | Hex |
|---|---|
| canvas | #FFFFFF (dark mode #0F172A) |
| text | #0F172A |
| text-2 | #475569 |
| line default | #64748B |
| node border | #CBD5E1 |
| node fill | #FFFFFF |

**Zone tints for groups.** Each group gets a fill, a 1.5px border and a title colour.

| Zone | Fill | Border | Title |
|---|---|---|---|
| External / Internet / ISP / IXP | #F1F5F9 | #94A3B8 | #475569 |
| Peering edge (R-series deep buffer) | #FFF7ED | #EA580C | #9A3412 |
| Core / spine | #EFF6FF | #2563EB | #1E40AF |
| Leaf / compute / OCA | #F0FDF4 | #16A34A | #166534 |
| Storage / data | #FAF5FF | #9333EA | #6B21A8 |
| Cloud / AWS control plane | #F0FDFA | #0D9488 | #115E59 |
| Management / OOB / CloudVision | #FEFCE8 | #CA8A04 | #854D0E |
| Studio / east-west fabric | #FDF2F8 | #DB2777 | #9D174D |

**Flow and emphasis accents** (Okabe-Ito, colour-blind safe, [ref](https://conceptviz.app/blog/okabe-ito-palette-hex-codes-complete-reference)). Assign them in this order. At most 2 per view, 3 maximum.

| Order | Name | Hex |
|---|---|---|
| 1 | blue | #0072B2 |
| 2 | vermillion | #D55E00 |
| 3 | bluish green | #009E73 |
| 4 | reddish purple | #CC79A7 |
| 5 | orange | #E69F00 |

Status colours: risk / failure point #DC2626 with a ⚠ badge (always icon plus colour). OK / new #16A34A.

### 3.3 Group styles

| Group kind | Border | Fill | Title |
|---|---|---|---|
| Site / DC / PoP / Region (physical place) | solid 1.5px, zone colour | zone tint | top-left: icon + UPPERCASE 13px semibold |
| Tier band (role row inside a site) | none, or hairline #E2E8F0 | none | small left-aligned label |
| Logical: VRF / VLAN / AS / security zone / overlay | **dashed 6 4**, 1.5px | 4% tint or none | title prefixed with type ("VRF", "AS 2906") |
| Cloud provider boundary | solid #232F3E (AWS-like), no fill | none | provider name |

Rule: physical containers are solid, logical ones are dashed. This matches the AWS Region/AZ dashed and VPC/subnet solid convention and Schematex's convention.

### 3.4 Edge styles by link type

| `edge.kind` | Stroke | Width | Dash | Arrow | Default label |
|---|---|---|---|---|---|
| physical (copper/fiber DAC) | #64748B | by speed (1.5/2/3/4) | solid | none | speed, e.g. "100G" |
| LAG / MLAG bundle | #64748B | by member speed | solid **double** | none | "4×100G LAG" |
| bundle (collapsed mesh) | #64748B | 6 | solid | none | "full mesh, 4×400G/leaf" |
| WAN / transit / IXP / Direct Connect | #475569 | by speed | solid | none | "Transit 100G", "DX 2×10G" |
| eBGP / iBGP session | #2563EB | 1.5 | dashed 6 4 | open, one-way or none | "eBGP AS65001↔AS2906" |
| EVPN / VXLAN / SR overlay | #9333EA | 1.5 | dashed 2 4 6 4 (dash-dot) | none | "EVPN-VXLAN" |
| VPN / tunnel | #0D9488 | 1.5 | dashed 8 4 | none | "IPsec" |
| Management / OOB | #CA8A04 | 1 | dotted 1 3 | none | — |
| Telemetry / control (gNMI, CloudVision) | #CA8A04 | 1 | dotted 1 3 | open arrow toward the collector | "gNMI" |
| Flow overlay | accent 1–5 | 3 + 6px halo at 25% | solid | filled arrow at the end | numbered badges |

---

## 4. Handling "too much content" (BoM, risks, flows, Day-2)

- **The canvas shows topology. Everything else goes in panels.** Each view frame has a fixed right-hand rail, about 360px wide, outside the topology bounding box. Tabs or stacked cards:
  1. **Legend**, auto-generated.
  2. **Flow steps**: numbered list matching the badges.
  3. **BoM**: a table with role, model, qty, ports/optics, rendered as a table node or HTML panel. Node badges link to BoM rows: hovering a BoM row highlights its nodes.
  4. **Risks**: top 3 cards, each with severity and a ⚠ anchor id. Matching ⚠ badges sit on the affected nodes or edges.
  5. **Design notes**: protocol choices, Day-2 (CloudVision, AVD, gNMI), at most 5±2 bullets per card (Simon Brown).
- **Separate views instead of one overloaded diagram** (NSRC, Azure WAF, AWS). The same node ids appear in each view:
  - **V1 Physical/role overview**: tiers, platforms, LAGs, speeds.
  - **V2 Logical**: ASNs, eBGP sessions, EVPN/SR overlay, VRFs as dashed regions. Physical links are hidden or ghosted.
  - **V3..Vn Flow views**, one per requested flow: the V1 layout dimmed to 30% with one coloured path and numbered badges.
  - Optional **V-NS / V-EW**: north-south vs east-west split, recommended by Azure WAF for network diagrams. This fits P1's split-plane design.
- **Implementation in React Flow.** One node and edge set with `data.layers: string[]` and `data.views`. A view is a filter plus emphasis spec, not a copy, so position stays stable across views (cognitive integration). Pages or tabs switch the view.
- **Callouts**: 140 characters or fewer, at most 3 per view, anchored with a leader line. Use them for the one thing that must be seen in context (e.g. "Strict separation: no route leak AWS↔OCA").

---

## 5. So what for our app

1. **Encode the rules in the engine, not in LLM retries.** Everything in §2 marked S is applied deterministically by the layout/style compiler. E-rules are auto-fixed where possible: snap, de-overlap, re-route, collapse to a representative, move text to a panel. Only unfixable semantic gaps go back to the LLM, e.g. a missing label or an unknown tier. This addresses the brief's pain point #1: fewer repair loops, because the LLM never sets pixels, colours or dash patterns.
2. **The LLM's job is semantic tagging.** For each node it emits role/tier, zone, pairId, model, count. For each edge it emits kind, speed, label, direction. It also emits views, flows (ordered hops) and panel content (BoM rows, risks, notes). The theme in §3 turns `kind` and `zone` into visuals. A typed vocabulary like this (≤ 7 node kinds, ≤ 10 edge kinds, 8 zones) is easy for Gemini to fill reliably in one big structured output.
3. **Tiered layout by default, with freedom inside tiers.** This answers open question #5. Research shows readers want monotone flow, aligned tiers, few bends, and large crossing angles. A fixed tier order for network roles (rule 11) gives that cheaply. The LLM can still choose tier membership, group splits, left/right order within a tier (to cut crossings and keep flows straight) and which views to produce. The row/column grid the owner liked is the right primitive. Make the grid **per group** (tier rows × slot columns inside each site), not global, so diagrams can be varied without pixel coordinates.
4. **Build a "lint score" from the machine checks.** Computing crossings, crossing angles, bends, monotone-flow %, overlap, label collisions, the proximity ratio, hue count and node budget is cheap. It gives an objective quality number for comparing prompt and engine variants in the lab, so you aren't judging by eye.
5. **Ship views, panels and overlays as first-class schema.** P1 and P2 both ask for a BoM, flows and risks. Putting them on the canvas is the main source of ugliness. Represent them as one topology, several views (physical, logical, flow-per-request, N-S/E-W), plus the side rail. Flows render as overlays with numbered badges. They never become new edges that the router has to fit in.
6. **Collapse aggressively.** Representatives with count badges ("7280R3 ×8", "OCA ×200"), bundle edges for meshes over 16 links, and at most 25 nodes per view. ByteByteGo diagrams look good because they show less, not because they are styled more.
7. **Theme toggles cost nothing once the semantics are clean:** a "Fabric Light/Dark" default, a "Sketch" mode (rough.js, for early-stage drafts only, since precision suffers per Wood and Dykes), and a monochrome print mode (dash and weight carry meaning, which rule 27 guarantees).
