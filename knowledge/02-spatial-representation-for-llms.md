# 02 — Vision without images: conveying spatial layout to an LLM

Topic B research. Question: how should we encode space so an LLM (Gemini, via Vercel AI SDK) can plan and place a network diagram well, and get it back into React Flow JSON without the result looking ugly?

**TL;DR.** The evidence points the same way across academic papers and shipping products. LLMs are good at semantic structure (what exists, what groups with what, what tier it sits in, what connects to what). They are good at reading coarse, discrete, absolute positions. They are bad at free 2D geometry: pixel coordinates, overlap and free-space arithmetic, crossing avoidance, and multi-constraint packing. Accuracy also falls off a cliff as element and edge counts grow. Every product that got good results (Excalidraw+ MCP, drawio-ai-kit, tldraw agent, ablauf) moved geometry out of the model. The model writes a **semantic, discrete layout spec**: tiers/rows, columns/slots, groups, "same rank / left-of" hints. A deterministic engine turns that into pixels. A **textual lint report** (overlaps, crossings, overflow, by element id) is fed back, with at most an optional screenshot check. The owner's finding that "row/column grid works best" is what the literature predicts. The fix for "limits interesting diagrams" is a *richer discrete vocabulary* (nested grids, spans, zones, lanes, ports/sides), not a return to free coordinates.

---

## 1. What research says about LLM spatial reasoning

| Finding | Evidence | Source |
|---|---|---|
| Models *read* grids far better than they *write* them ("construction gap") | Qwen3-30B: ASCII→description 55.8%, description→ASCII 29.2%. Self-drawn ASCII before answering was 12–50% correct and *lowered* QA accuracy below text-only. A *provided* correct grid raised QA from 75.0% to 83.7%. Grid format beat "simple" and "panel" formats (83.2 vs 76.8/79.2). | [Learning to Draw ASCII… arXiv 2604.14641](https://arxiv.org/html/2604.14641) |
| Grid accuracy collapses with size | Across GPT-4o/4.1/Claude 3.7, accuracy fell an average of 42.7% (up to 84%) as grids grew. Every task that started above 50% lost at least 48%. | [Stuck in the Matrix, arXiv 2510.20198](https://arxiv.org/html/2510.20198v1) |
| Crossing-free drawing degrades sharply with *edge* count | PlanarBench (ASCII drawings of planar graphs): mean score 46.4% at 5 edges, 16.3% at 8, 1.6% at 11. Edge count correlates r=−0.85 with score, vertex count only −0.47. Extended thinking helps a lot (Sonnet 3.7: 39.5→95.5 of 199). The best model (gpt-5.2-pro) scored 159.5/199. | [PlanarBench, arXiv 2606.02010](https://arxiv.org/html/2606.02010) |
| Metric lookups are easy, packing/free-space is not | FloorplanQA (JSON coordinates): pair distance about 88–99%. Constraint placement about 60–85%. Free Space / Max Box / Shortest Path about 5–45% ("largely unsolved"). Models sum areas instead of computing unions. Giving a Python tool took Pair Distance from 56% to 99% but *did not* fix Max Box or Shortest Path, so the bottleneck is algorithmic constraint reasoning, not arithmetic. JSON and XML serialization were within ±3 points of each other. Rendered images gave no consistent advantage over symbolic input. | [FloorplanQA, arXiv 2507.07644](https://arxiv.org/html/2507.07644v3) |
| Absolute discrete coordinates beat relative deltas, and text state beats images | GPT-4V placement agent on a grid, rated 1–3: full = 2.9; *without text bbox state* = 1.3; *relative moves instead of absolute target cell* = 1.7; *without image* = 3.0 (no loss). "Bounding box-style text format is sufficient." | [Layout Generation Agents, arXiv 2405.08037](https://arxiv.org/pdf/2405.08037) |
| Multi-hop relational chains are the weak spot of relative descriptions | StepGame: GPT maps text to relations well but fails multi-hop chaining. The difficulty is assembling a chain from shuffled relations. | [StepGame eval, arXiv 2401.03991](https://arxiv.org/pdf/2401.03991) |
| Layout readability helps LLMs too, but text beats pictures for *understanding* graphs | Adjacency-list text averaged 0.86, image-only 0.67–0.69, text+image 0.87–0.88. Orthogonal drawings were better for local tasks, straight-line drawings for global ones. Cleaner drawings (fewer crossings, symmetry) improved scores. | [Graph Drawing for LLMs, arXiv 2505.03678](https://arxiv.org/html/2505.03678v1) |

**Interpretation for us.** "A left-of B" relations are easy to *state* but hard for the model to make *globally consistent*, because consistency is multi-hop. Absolute pixel coordinates are consistent but semantically meaningless to the model, and overlap and spacing arithmetic fail. The sweet spot is **absolute but coarse and semantic**: a named tier/row, a named column/slot, a group. The model reasons in its strength (categorisation and ordering) and never does geometry.

## 2. Layout-generation systems (what representation they used and why)

- **LayoutGPT** (NeurIPS'23) writes layouts as **CSS** (`obj {left: ; top: ; width: ; height: }`), normalised to 256px. Ablation: without instructions, CSS and normalisation, layout accuracy was 55.1%; with all three it was 82.5%. The paper calls CSS "the most essential component". Normalisation *alone* hurt (44.1%). GPT-4 matched humans on 2D spatial layout accuracy (91.7 vs 91.2). In 3D rooms, 43–64% of scenes were still out-of-bound with overlaps, and random rather than retrieved exemplars pushed out-of-bound to 85.6%. Lesson: a familiar *named-property* syntax beats bare number tuples, and good few-shot examples matter a lot for dense packing. [ar5iv 2305.15393](https://ar5iv.labs.arxiv.org/html/2305.15393)
- **LayoutNUWA** (ICLR'24) treats layout as **HTML code completion** (`<rect data-category=… x= y= width= height=>`). It beat numeric-sequence baselines, with 50%+ gains on low-resource sets. Code syntax lets the model use structural priors. [arXiv 2309.09506](https://arxiv.org/html/2309.09506v2)
- **LayoutPrompter** (NeurIPS'23): serialisation of constraints plus **retrieval of similar exemplars** plus ranking of N samples. It was competitive with trained SOTA without training. [arXiv 2311.06495](https://arxiv.org/abs/2311.06495v1)
- **DiagrammerGPT**: the plan has entities, relationships (line/arrow from→to) and bboxes quantised to integers 0–100. A planner–auditor text loop (≤4 rounds) raised relation correctness 4.56 to 4.72. With *oracle* plans the result was 81.9 vs 71.2, so the plan quality dominates. [arXiv 2310.12128](https://arxiv.org/html/2310.12128v2)
- **Gemini specifically** is trained to emit boxes as `box_2d: [ymin, xmin, ymax, xmax]` normalised to **0–1000**. If we ever ask Gemini for coordinates (for example, critiquing a screenshot), use its native convention rather than pixels. [Vertex bbox docs](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/bounding-box-detection), [Gemini spatial](https://ai.google.dev/gemini-api/docs/robotics-spatial)
- **Slides / UI**: academic slide agents (PPTAgent, SlideGen) pick from a **library of layout templates/slots** and fill them. They do not invent geometry. Commercial Copilot has been reported to fail when fitting content into template placeholders. In Figma2Code, models copying absolute Figma coordinates hurt responsiveness and maintainability, while auto-layout/flex metadata is what makes output robust. [PPTAgent 2501.03936](https://arxiv.org/pdf/2501.03936), [Figma2Code 2604.13648](https://arxiv.org/pdf/2604.13648), [slide survey results](https://arxiv.org/html/2502.15412v1)

## 3. Practitioner / product evidence (diagram tools specifically)

- **Excalidraw+ MCP** (2026): "The first version was pretty rough. Models had to guess coordinates, which meant arrows going through boxes, text spilling out of shapes…". The rebuild: "AI no longer has to figure out where everything goes. It describes the diagram (boxes, arrows, groups, or plain Mermaid), and our server handles the layout". It also "checks its own work. After each change, the AI gets feedback on what's wrong: overflowing text, arrows crossing boxes, overlapping elements", plus optional area screenshots. Remaining issue: "Models sometimes rearrange stuff you didn't ask them to touch." [Reddit post](https://www.reddit.com/r/Excalidraw/comments/1xmx746/excalidraw_mcp_update_cleaner_diagrams_slide_deck/), [docs](https://plus.excalidraw.com/docs/mcp). Excalidraw's original text-to-diagram is prompt → Mermaid → `mermaid-to-excalidraw`. [docs](https://docs.excalidraw.com/docs/@excalidraw/mermaid-to-excalidraw/api)
- **drawio-ai-kit** (500★ in a month): direct `.drawio` generation gave wrong icons, overlaps, "subnets outside VPCs", and connectors through nodes. More prompting "helped a little". The fix: the AI describes components, grouping and connections, and the toolkit does auto layout, a validated stencil catalog, structural validation, and an optional vision self-check. [Reddit](https://www.reddit.com/r/softwarearchitecture/comments/1uxc4ky/the_problem_with_aigenerated_architecture/)
- **ablauf / uberblick** is the counterpoint, and it matters for editing. They *dropped* Mermaid because fully automatic layout is **not steerable**. Asked to "move the retry box to the left", each attempt reflowed the whole diagram. After 4 rounds the agent proposed deleting a node. Their format is **named columns plus row anchors**, `box x col=rework row=reviewer`, `span=3`, and edge sides `from=top to=bottom.2`. The renderer measures text, never moves anything itself, and reports every crossing and overlap *with a line number*. "A diagram an agent cannot repair from feedback is one it cannot own." [blog](https://uberblick.ai/blog/2026/why-we-dropped-mermaid)
- **r/AI_Agents user**: TikZ gave overlaps, Mermaid was OK only for simple flows, raw Excalidraw JSON was a "Disaster. Coordinates are all over the place", and a custom abstract DSL was "still garbage". This suggests an abstract DSL alone isn't enough without an engine and feedback. [Reddit](https://www.reddit.com/r/AI_Agents/comments/1qd0nq9/how_do_you_get_llms_to_generate_actually_good/)
- **tldraw agent starter kit** (read from source, `templates/agent`):
  - Context = screenshot + `BlurryShape {shapeId, type, text, x, y, w, h}` for shapes in view + `FocusedShape` (full props) for shapes being worked on + `PeripheralShapeCluster` (bounds + count) for off-screen + lints.
  - Coordinates are **offset to the chat's origin and rounded** before sending. IDs are simplified.
  - The action vocabulary includes high-level relational ops. The prompt says these are "more efficient and more accurate" than raw create/move:
    - `place {shapeId, referenceShapeId, side: top|bottom|left|right, align: start|center|end, sideOffset, alignOffset}`
    - `stack {direction, gap, shapeIds}`
    - `align {alignment, gap, shapeIds}`
    - `distribute {direction, shapeIds}`
  - A `review {x,y,w,h}` action re-screenshots a region. The prompt says "rely **most** on the image to find overlaps". There are also hard-coded text metrics in the prompt ("26px tall, ~18px/char, 32px padding, min height 100").
  - Actions are sanitised (`ensureShapeIdExists`, number checks), and failures are returned to the model.
  - [docs](https://tldraw.dev/starter-kits/agent). tldraw's own engineer: "agents are really really bad at working in 2D space"; UI alignment "requires a lot of engineering work"; "neither modality alone was sufficient" (image + JSON). [talk write-up](https://www.sean-weldon.com/blog/2026-09-11-the-spatial-harness-bringing-agents-to-the-canvas-max-drake-tldraw)

## 4. Constraint/layout languages an LLM could target

| Target | What the LLM writes | Engine | Fit for network diagrams |
|---|---|---|---|
| **ELK layered** (elkjs) | Nodes, edges, compound parents, plus `elk.partitioning.partition` (int per node = forced layer/tier when `partitioning.activate=true`), `layering.layerConstraint: FIRST/LAST`, `considerModelOrder.strategy` / `crossingMinimization.forceNodeModelOrder` (keep the LLM's order within a layer), `portConstraints`, `direction` | Sugiyama: layer, then crossing-minimise, then place, then route orthogonally | **Best fit for tiered topologies.** Partition = tier, model order = left-to-right order, compound nodes = sites/pods. Native React Flow examples exist. [ELK constraints blog](https://eclipse.dev/elk/blog/posts/2023/23-01-09-constraining-the-model.html) |
| **Graphviz dot** | `rankdir`, `{rank=same; a; b}`, `subgraph cluster_x`, `group`, `constraint=false`, edge `weight` | dot | Same idea, very well known to LLMs from training data. Weaker for compound/port control in a web app. |
| **D2** | `direction: down`, containers, `grid-rows/grid-columns` (nested grids), `near: top-center` | dagre / ELK / TALA | Grid containers are exactly "row/col but nestable". Inside grids, dagre/ELK draw straight center-to-center edges. [D2 grids](https://d2lang.com/tour/grid-diagrams/) |
| **SetCoLa → WebCoLa** | *Set-based* constraints: select nodes by property (`role == "spine"`), then align / order / position / cluster / padding | Constrained force layout (VPSC separation constraints are hard, not springs) | Elegant: rules are on *roles*, not node pairs, so the spec is short and reusable. Force-based results look less "engineered" than layered ones. [SetCoLa](https://idl.uw.edu/papers/setcola), [WebCoLa](https://github.com/tgdwyer/WebCola) |
| **Penrose** | Substance (pure semantics) + Style (relations become constraints/objectives) | Numeric optimisation | Great separation of concerns. The FEYNMAN agent uses LLM → Penrose, but even its authors report results are not consistently good. Too slow and indirect for interactive React Flow. [FEYNMAN 2603.12597](https://arxiv.org/html/2603.12597) |
| **Bluefish** | Declarative relations (`Align`, `Distribute`, `StackH`, `Arrow`) that can share children | Local relation solving, lazy coordinates | Its vocabulary is the right *mental model* for our hint layer (it is basically tldraw's place/stack/align). Not a drop-in engine. [Bluefish](https://arxiv.org/html/2307.00146v4) |
| **CSS grid/flex, Figma auto-layout, Cassowary** | Containers with direction, gap, align, span, and template areas | Box layout / linear constraint solver | LLMs know CSS extremely well (LayoutGPT ablation). `grid-template-areas` ASCII is a strong "sketch" format. Flex/grid handles *boxes*, not *edges*, so it needs a router. |

## 5. Feedback loops: does render-then-critique help or drift?

- **Visual critique helps; JSON-only self-review does not.** For slide layouts, JSON-only self-refinement *lowered* scores (visual appeal 2.0→1.8, logic 3.0→2.6). Image review with **ID-labelled bounding boxes** drawn on the render raised Align & Space 2.0→3.0 and visual appeal 2.0→2.8. [arXiv 2502.15412](https://arxiv.org/html/2502.15412v1)
- **Unconstrained multi-change refinement oscillates.** "Sorted" (SVG diagrams): "Applying all changes at once can cause the generated image to oscillate between suboptimal states." Their fixes: the critic gives **1–3 discrepancies per step**, *qualitative relational* suggestions (not coordinates), several candidates, a judge picks one, and they **revert if not better**. The critic VLM is "the primary bottleneck". [arXiv 2508.15222](https://arxiv.org/html/2508.15222v2)
- **Bounded loops are standard.** DiagrammerGPT caps at 4 rounds. SciFig runs K rounds and then *freezes the layout*. LVLM self-correction gains are mostly textual, and direct visual self-correction is weak unless errors are *made visible* by overlaying markers ([Visual Self-Refine 2602.16455](https://arxiv.org/html/2602.16455)). The VISCO benchmark found model-written critiques weaker than human ones.
- **Deterministic text lints are the cheapest, most reliable signal.** This is what Excalidraw+ MCP and ablauf ship (overflow, edge-through-node, overlap, crossings, localised by id/line) and what tldraw feeds as "lints". The Layout Agents paper shows text state alone is as good as text + image for placement.
- **Drift risk in editing**: auto-layout reflows the whole diagram on every local edit (ablauf). Excalidraw notes "models sometimes rearrange stuff you didn't ask them to touch". Mitigation: pin positions after the first layout, and re-layout only the changed subtree/group (ELK interactive mode / fixed nodes).

## 6. Representation comparison

| Representation | LLM accuracy | Expressiveness | Failure modes | Verdict for us |
|---|---|---|---|---|
| **Pixels (x,y,w,h)** | Low. Overlap/spacing arithmetic fails, worse as N grows (FloorplanQA, PlanarBench, Excalidraw v1, drawio-ai-kit) | Max | Overlaps, uneven gaps, arrows through boxes, text overflow, out-of-bounds | Never as primary output. OK as *read-only context* (rounded, origin-offset, like tldraw). |
| **Normalised coords (0–100 / 0–1000, CSS-named props)** | Medium. Better than raw pixels (LayoutGPT CSS + norm; Gemini native 0–1000) | High | Still overlap/packing errors in dense scenes (43–64% out-of-bound in 3D rooms) | Only for "nudge" edits or screenshot critique with Gemini. |
| **Grid row/col (+ span)** | High at small sizes, degrades with grid size (Stuck in the Matrix). Absolute discrete cells beat relative moves (Layout Agents 2.9 vs 1.7) | Medium. Flat grids feel rigid | Large grids lose accuracy, everything looks like a spreadsheet | Owner's empirical winner, keep it, but **make it nested/local** (grid per zone, small grids). |
| **Layers/ranks (tier index) + order** | High. Pure categorisation/ordering, LLM strength. Engine handles crossings | High for hierarchical/network topologies, plus compound groups | Model may misassign tiers. Engine can produce wide layers | **Primary** for network topology (ELK partition + model order). |
| **Relative constraints (left-of, above, align, same-rank)** | Good to *state*, poor to keep *globally consistent* (StepGame multi-hop). Fine as a few hints solved by an engine | High | Conflicts, over/under-constraint, global reflow | **Secondary hint layer** (a few `sameRank`, `leftOf`, `alignWith`), solved by the engine. Not the whole layout. |
| **Slots/templates (named zones / archetypes)** | Highest. Model only picks and fills (PPTAgent, LayoutPrompter retrieval) | Limited to the library | Looks templated. Odd prompts don't fit | **Top-level skeleton**: choose an archetype (e.g. "N-S/E-W split-plane", "multi-DC + edge PoPs") with named zones. |
| **ASCII sketch** | Reading good, *writing* poor (29% construction, self-drawn sketches hurt QA). Drops sharply with edges (PlanarBench) | Medium | Misaligned chars, missing/extra edges | Don't ask the model to draw ASCII. Optionally *show* it an ASCII/`grid-template-areas` rendering of the current layout as feedback. |
| **Screenshot (input only)** | Useful for global aesthetics, weak for precise localisation. Text state as good or better for placement | n/a | Imprecise critiques, oscillation | Optional final QA pass: ≤2 rounds, ≤3 issues each, ID-labelled overlay, revert-if-worse. |

## 7. Recommended representation: a "layout intent" layer between LLM and React Flow

The LLM emits **one structured object** in a single call (consistent with the owner's "one rich prompt beats many steps"). It contains **semantics + discrete layout intent**, never pixels:

```jsonc
{
  "archetype": "tiered-dc-with-edge",          // picked from a small library; sets defaults
  "direction": "TB",                            // tiers flow top->bottom
  "zones": [                                    // top-level slots (columns/regions)
    {"id": "internet", "label": "Internet / IXP / Transit", "col": 0},
    {"id": "dc1", "label": "Regional DC 1", "col": 1, "tiers": ["edge","spine","leaf","hosts"]},
    {"id": "dc2", "label": "Regional DC 2", "col": 2, "tiers": ["edge","spine","leaf","hosts"]},
    {"id": "mgmt", "label": "Mgmt / CloudVision", "col": 3, "dock": "right"}
  ],
  "nodes": [
    {"id":"pe1","label":"Peering Edge 1","device":"7800R3","zone":"dc1","tier":"edge","order":0,"style":"highlight"},
    {"id":"sp1","label":"Spine 1","device":"7800R3","zone":"dc1","tier":"spine","order":0},
    {"id":"oca","label":"OCA leaf group ×N","device":"7280R3","zone":"dc1","tier":"leaf","order":0,"kind":"group-rep"}
  ],
  "groups": [{"id":"ocaPod","label":"OCA pod","zone":"dc1","members":["oca"],"style":"dashed"}],
  "edges": [{"from":"pe1","to":"sp1","kind":"underlay-eBGP","label":"4×400G LAG","plane":"north-south"}],
  "hints": [ {"sameRank":["pe1","pe2"]}, {"leftOf":["pe1","pe2"]}, {"alignWith":["mgmt","sp1"]} ],
  "legend": ["north-south","east-west","control-plane"]
}
```

The **compiler** (deterministic, not "smart" repair, so we don't fight the model) works as follows:
1. Zones become top-level columns, placed in a fixed grid (slot/template layer).
2. Inside each zone, tiers become ELK `partitioning.partition`. `order` becomes model order with `forceNodeModelOrder`. Groups become compound nodes. Then run ELK layered (orthogonal routing) per zone, or once with zones as compound children.
3. `hints` become ELK/post-pass constraints (same partition, order swaps, align x). Conflicting hints are dropped and reported.
4. Measure text with real fonts and size nodes (never let the LLM size boxes).
5. Emit React Flow nodes (`parentId` for zones/groups, absolute positions computed) and edges with handles picked from the relative side.

**Feedback (optional, max 1–2 rounds):** lint report as text, keyed by id. Examples: `OVERLAP pe1/sp2`, `EDGE_THROUGH_NODE e7 crosses oca`, `CROSSINGS=14 (zone dc1: 9)`, `TIER_WIDTH dc1.leaf=11 nodes (too wide → collapse into group-rep?)`, `LABEL_OVERFLOW sp1`. The model may only answer with a *patch* to the intent (`move node X to tier/order`, `collapse group`, `add hint`), never coordinates. Revert if the lint score worsens. Screenshot critique only as a last aesthetic pass, with an ID-labelled overlay.

**Editing:** after the first layout, freeze positions. Local edits re-run layout only inside the touched zone/group (ELK interactive / fixed siblings). This avoids the ablauf "global reflow" trap.

## 8. So what for our app

1. **Stop asking Gemini for geometry.** Every credible data point (research and products) says pixel/JSON-coordinate output is the main cause of "ugly after compile". Keep the LLM on semantics + *discrete* placement.
2. **The owner's row/col result is right, so extend it rather than replace it.** Make it hierarchical: archetype → zones (columns) → tiers (ranks) → order within tier → groups. That is a grid in which each cell has a meaning. It also avoids the large-flat-grid accuracy cliff.
3. **Algorithm vs freedom (pain point 5): use both, layered.** The LLM chooses the *algorithmic frame* (archetype + tier assignment + ordering). ELK layered does crossings, spacing and routing. The LLM keeps limited freedom through a few relative hints and zone placement. Network diagrams are inherently tiered, which suits Sugiyama/ELK partitions.
4. **Don't build a "smart" repairing compiler** (pain point 1). Build a **dumb, predictable compiler + a strong engine**. The compiler only maps intent to ELK options, and it reports rather than silently fixes. Silent "fixing" destroys the model's intent, and the LLM can't reason about it.
5. **Single rich call first, at most one lint-driven patch round.** Research shows unbounded refine loops oscillate, and JSON-only self-review hurts. A text lint report keyed by id is cheaper and more reliable than a screenshot. Add a screenshot pass (Gemini, ID overlay, 0–1000 boxes) only if aesthetics still fail.
6. **Use retrieval-style few-shot exemplars of intent JSON** for each archetype (LayoutGPT/LayoutPrompter show exemplar similarity matters a lot for dense layouts). Two or three gold intents for "split-plane SP + edge PoPs" will do more than prompt prose.
7. **Control complexity**: edge count is the main difficulty driver (PlanarBench). Instruct "representative service groups", use `group-rep` nodes (×N) and bundled LAG edges. Let the lint flag `TIER_WIDTH`/`CROSSINGS` so the model collapses rather than sprawls. This also matches P2's "compact… representative groups" request.
8. **Styling stays semantic**: `style: highlight|muted|dashed`, `plane: north-south|east-west|control`. The renderer maps these to colours and edge styles, so the LLM never picks hex values or sizes.
9. **For read-back (editing an existing canvas)**, describe the canvas to the model the tldraw way: intent JSON (zones/tiers/order) plus, if needed, rounded origin-offset bboxes, short IDs, and an off-screen cluster summary. Give it tldraw-style relational actions (`place side/align`, `stack`, `align`, `moveToTier`), not raw x/y.

### Sources (deep-read)
- https://arxiv.org/html/2604.14641 (ASCII construction gap)
- https://arxiv.org/pdf/2405.08037 (Layout Generation Agents: absolute vs relative, text vs image ablation)
- https://arxiv.org/html/2507.07644v3 (FloorplanQA)
- https://arxiv.org/html/2606.02010 (PlanarBench)
- https://ar5iv.labs.arxiv.org/html/2305.15393 (LayoutGPT ablations)
- https://arxiv.org/html/2310.12128v2 (DiagrammerGPT)
- https://arxiv.org/html/2508.15222v2 (Sorted: critic/judge/revert)
- https://arxiv.org/html/2502.15412v1 (visual vs JSON self-verification for slides)
- https://arxiv.org/html/2505.03678v1 (Graph drawing for LLMs)
- https://tldraw.dev/starter-kits/agent + tldraw/tldraw `templates/agent` source (BlurryShape, PlaceAction, rules prompt)
- https://www.sean-weldon.com/blog/2026-09-11-the-spatial-harness-bringing-agents-to-the-canvas-max-drake-tldraw
- https://uberblick.ai/blog/2026/why-we-dropped-mermaid (ablauf)
- https://plus.excalidraw.com/docs/mcp + Reddit r/Excalidraw MCP update posts
- https://eclipse.dev/elk/blog/posts/2023/23-01-09-constraining-the-model.html (ELK constraints)
- Also referenced: LayoutNUWA (arXiv 2309.09506), LayoutPrompter (2311.06495), Stuck in the Matrix (2510.20198), StepGame eval (2401.03991), FEYNMAN/Penrose (2603.12597), Bluefish (2307.00146), SetCoLa (idl.uw.edu/papers/setcola), D2 grids (d2lang.com/tour/grid-diagrams), Visual Self-Refine (2602.16455), Figma2Code (2604.13648), PPTAgent (2501.03936), drawio-ai-kit Reddit thread, Gemini box_2d docs.
