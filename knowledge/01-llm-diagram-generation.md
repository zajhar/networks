# 01 - How LLMs generate diagrams: intermediate representations (IR) and pipelines

Research date: 2026-12-04. Scope: products, open-source agents and papers that turn a prompt into a diagram; which IR gives the best quality; single-shot vs multi-step. Read with `00-brief.md`.

---

## TL;DR

1. **There are two camps, and the field is drifting between them.** Camp A: "LLM describes semantics, engine places everything" (Mermaid, D2, PlantUML, Graphviz, python `diagrams`, Structurizr, Eraser DSL, FigJam/Excalidraw/Miro through Mermaid, drawio-ai-kit, Glyphic). Camp B: "LLM emits coordinates directly" (tldraw agent, the official Excalidraw MCP, draw.io XML, Eraser's 2026 JSON format, DiagrammerGPT). Eraser publicly switched from A to B in late 2025 or early 2026, saying frontier models are now fluent enough at coordinates.
2. **Nearly everyone agrees on one point: do not let the LLM route edges.** TALA's author says models "can draw in 2D space well" but routing is what "models still struggle with". Every serious pipeline leaves connector routing to an engine or to bindings.
3. **The best-performing hybrids give the LLM coarse, structural layout control and leave the geometry to the engine.** Examples: nested row/column/grid containers (drawio-ai-kit), relative placement ("below X", tldraw `place`, Reladraw), a 0-100 normalized grid (DiagrammerGPT, LayoutGPT), or locked node positions plus engine routing (TALA).
4. **Iteration helps only when the feedback is concrete and machine-checkable.** That means compiler or validator errors, or a rendered screenshot reviewed against a checklist. Generic "self-critique" loops give small gains (DiagrammerGPT: relations 4.56 to 4.72 on a 1-5 scale). Quality drops noticeably above about 20-30 components in raw-XML or coordinate modes.

---

## 1. Key findings (each with source)

### Products and open-source agents

- **tldraw Agent starter kit: the most detailed public account of how an agent "sees" and edits a canvas.**
  - **What the model receives each turn:**
    - a screenshot of the agent's viewport
    - `BlurryShape`s for every shape in the viewport: `{shapeId, type, text?, x, y, w, h}`
    - `FocusedShape`s, the full-detail format, for selected shapes
    - `PeripheralShapeCluster`s for shapes outside the viewport: `{bounds, numberOfShapes}`
    - chat history, recent user actions, and **lints about shape issues**
  - **What the model returns:** typed actions validated by Zod. Each action is also a tool call.
  - **Coordinate handling:** coordinates are offset to the chat's origin and **rounded** before they are sent, then un-rounded when they come back.
  - **Sanitizing:** `sanitizeAction()` *repairs* common mistakes (duplicate IDs, missing shapes, invalid vectors) instead of rejecting the action. An `ActionFailedError` message is fed back to the model.
  - **Loop limit:** at most 20 follow-up requests per turn.
  - **Schema-ordering tips:** the `_type` field is underscore-prefixed so the model emits it first, and optional properties are kept alphabetical, which "helps Gemini models".
  - https://tldraw.dev/starter-kits/agent, source at https://github.com/tldraw/tldraw/tree/main/templates/agent (`shared/format/FocusedShape.ts`, `shared/schema/AgentActionSchemas.ts`, `worker/prompt/sections/rules-section.ts`)
- **tldraw gives the LLM high-level layout verbs as well as raw `create`/`move`:** `align`, `distribute`, `stack` (with a gap), `place` (relative to a reference shape: side, sideOffset, align, alignOffset) and `resize`. The system prompt says the high-level verbs "can at times be better than the lower level events ... because they're more efficient and more accurate". Every action carries an `intent` string, and every shape carries a `note` field, which acts as an invisible chain of thought stored on the object. Same source (rules-section.ts).
- **The tldraw system prompt encodes text-metrics rules of thumb:** font 26px, about 18px per character, 32px padding, labeled geo shapes at least 100px tall, flowchart boxes at least 200px. Its review checklist covers: arrows connected, labels contained, no overlaps, nothing floating, "composition balanced like a good photo or directed graph". It also says "rely **most** on the image to find overlaps". Same source.
- **tldraw talk (Steve Ruiz, AI Engineer 2025): "Geometry is harder than semantics"; "Structured output beats images".** Models confuse Y-up and Y-down and get viewer-relative "left" wrong. A multi-agent version ("Fairies") uses a leader that plans and delegates. Shared state was the unsolved problem. https://github.com/restuhaqza/ai-engineer-note-conf/blob/main/talks/Agents%20on%20the%20Canvas%20in%20tldraw%20-%20Steve%20Ruiz%2C%20tldraw.md
- **Eraser (DiagramGPT) moved from a DSL with ELK auto-layout to an open JSON format with explicit coordinates.**
  - The earlier DSL: `Node [icon: aws-ec2, color: blue]`, nested `Group { ... }`, `A > B: label`, `direction right`.
  - The new JSON format: `{tag, id, containerId, x, y}` entities plus `{from, to, label, endArrowhead}` connections.
  - Their reasons:
    - Engines "minimize crossings" but cannot express storytelling intent or requests like "fit on a slide".
    - Mermaid "has no way to specify placement".
    - draw.io XML is "verbose and token-expensive".
    - Graphviz, D2 and PlantUML "still delegate layout".
  - Caveat: the evidence is vendor and qualitative only.
  - https://www.eraser.io/blog/open-sourcing-eraser-diagrams, https://docs.eraser.io/docs/syntax-cloud-architecture
- **The official Excalidraw MCP has the LLM emit raw Excalidraw elements with coordinates. It works because of a large "cheat sheet" prompt** (the `read_me` tool), which contains:
  - a fixed semantic color palette (fills by role, background "zones" at 30% opacity)
  - minimum sizes (labeled shapes 120x60, gaps of 20-30px)
  - minimum font sizes per zoom level
  - a text-width estimate (`len x fontSize x 0.5`)
  - camera pseudo-elements, limited to 4:3 sizes only
  - z-order and streaming order (background, then shape, then label, then arrows)
  - full worked examples with every coordinate written out
  - a "common mistakes" list
  This is the "big rich master prompt" approach, and it matches the owner's own observation. https://github.com/excalidraw/excalidraw-mcp (`src/server.ts`, `RECALL_CHEAT_SHEET`)
- **Excalidraw's older text-to-diagram feature, FigJam's `generate_diagram`, Miro and draw.io all accept Mermaid** as the LLM-facing IR and convert it to native editable shapes (`@excalidraw/mermaid-to-excalidraw` `parseMermaidToExcalidraw`). https://help.figma.com/hc/en-us/articles/18706554628119, https://www.drawio.com/docs/manual/generate/drawio-mcp-server/
- **draw.io AI picks between Mermaid and native mxGraph XML.**
  - XML only for "boxes and lines up to ~30 shapes". A 20-step process costs about 4-7 minutes and $0.55-0.99 as XML, against about 15 seconds and $0.07 as Mermaid.
  - Their "fast mode" has the model supply **only rows/columns**, and the server handles sizing, placement, routing and colors. It cut output tokens 2-3x and time 3-4x. However, it **lost every blind judgment on a lane-less flowchart "to crossing lines and detours"**, while lane diagrams won at least half their judgments.
  - It rejects lane-less flowcharts above 24 nodes.
  - https://www.drawio.com/docs/reference/diagram-generation/, https://www.drawio.com/blog/generate-diagram-tool
- **drawio-ai-kit (500+ GitHub stars in its first month): "The AI draws, the kit makes it right."** The LLM writes a **nested tree** of `group(id, kind, label, {dir: "row"|"col"}, children)` and `grid(id, null, label, {cols, gap, pad}, children)` plus `d.link(a, b)`. It never writes coordinates.
  - **Engine:** computes x/y/w/h, auto-sizes frames, equalizes sibling heights, routes edges around icons and captions.
  - **Validator:** catches hallucinated stencils, dangling edges, overlap, children spilling out of frames, stacked arrowheads, plus an aesthetic audit (fonts, palette, fan-out).
  - **Templates:** topology presets (`pipeline`, `hierarchy`, `network`, `hubspoke`, `mesh`, `hybrid`) and a "match a template first" rule.
  - **Review:** a render followed by a vision self-check.
  - The author's lesson: "LLMs are pretty good at understanding architecture... not very good at generating a complete draw.io diagram"; longer prompts "helped a little" but the same problems kept coming back.
  - https://github.com/sparklabx/drawio-ai-kit, https://www.reddit.com/r/softwarearchitecture/comments/1uxc4ky/
- **drawio-ai-kit's layout principles transfer directly to network diagrams:**
  - Dense, not sparse: group 3-8 items in one labeled box, and never put one icon in a big frame.
  - Pick grid column counts so sibling boxes have similar row counts and sit level.
  - Roughly one arrow per side of an icon. If an edge comes from far away, **retarget it to the enclosing container**.
  - Solid lines for primary flow, dashed for sync, dependency or management.
  - Left-to-right for flows, top-to-bottom for tiers.
  - Cross-cutting layers (monitoring, management) go in their own band.
  - At most 3-4 font sizes, and 8 or fewer fill colors.
  - https://github.com/sparklabx/drawio-ai-kit/blob/main/skills/drawio/references/principles.md
- **D2 / TALA (open-sourced under MPL-2.0, Sept 2026) was explicitly designed for a hybrid: "the model places nodes and the engine handles routing".** Nodes can be partly locked (some carry coordinates, TALA places the rest). One caveat: TALA is randomized per seed, so "just add one more node" can produce a completely different diagram. Dagre and ELK stay mostly stable. https://d2lang.com/blog/tala-is-open-source/
- **Eraser, Structurizr, AWS diagram MCP (python `diagrams`), Brainboard and Splotch are all Camp A (semantic model plus engine).**
  - AWS's MCP runs model-written Python against the `diagrams` DSL (Graphviz). It is now deprecated in favour of a Claude Code skill.
  - Structurizr pitches its model-based DSL plus `autolayout` and an MCP validator.
  - https://awslabs.github.io/mcp/servers/aws-diagram-mcp-server, https://docs.structurizr.com/ai
- **The Splotch/yFiles case study is a warning about edits.** "each subsequent AI edit changed the entire structure of the diagram, making it unrecognizable". Graphviz layouts were "hard to read", React Flow "didn't offer a layout engine that could digest the LLM output", and LLM-only output overlapped. The fix was a structured data model plus an **incremental and stable** layout engine. https://www.yworks.com/blog/interactive-ai-generated-diagrams
- **Lucid added "assisted layout" in May 2026, which post-processes AI output** (spacing, drop zones, swimlanes) because raw AI output was "unpresentable". https://www.reddit.com/r/LucidSoftwareOfficial/comments/1x00pzt/, https://lucid.co/blog/lately-at-lucid-may-2026
- **Excalidraw-ecosystem MCP authors improved quality with three changes:** elbow arrows, semantic colors, and **type-specific prompts for the 10 most common diagram types** (separate tools for diagrams, presentations and wireframes). https://www.reddit.com/r/Excalidraw/comments/1uw4lz8/
- **Napkin uses an orchestrator LLM (GPT-4o-mini) with specialist sub-agents for text, style, layout and icons.** An earlier version was a template library (2x2, funnel, Venn): pick a template, then fill it. https://venturebeat.com/ai/napkin-vertical-ai-agents-design
- **Practitioner consensus on Reddit and dev.to:** LLM output of raw TikZ, Excalidraw JSON or a custom DSL places things "all over the place". "They understand what should be in the diagram but not where things should go." Mermaid becomes unreadable beyond simple sizes. https://www.reddit.com/r/AI_Agents/comments/1qd0nq9/
- **Glyphic: typed JSON with no coordinates, laid out by ELK, d3-hierarchy or d3-sankey, rendered with resvg.** Validation errors are written so they can be acted on (`edges[2].to references unknown node`), and the author claims first-try correctness. Mermaid's weak points: a single typo makes the parser crash with nothing actionable, and it needs headless Chromium. https://dev.to/msteja/why-ai-agents-cant-draw-svg-and-what-to-do-instead-1ci
- **The "same prompt, same diagram" tldraw skills enforce determinism.** Fixed layout math per skill, stable ID schemes, and the spec stored in `meta` so re-runs reconcile instead of duplicating. Arrows passing through shapes are invisible to the data model, so **screenshot review is required**. Edge labels need about 30px of arrow length per character. https://dev.to/prateek11rai/same-prompt-same-diagram-teaching-agents-to-draw-on-a-local-canvas-1ib
- **Reladraw uses relative placement** (`node app.api "API" below app.ui`), a nine-position anchor grid, and dotted names for nesting. The argument is that relations survive edits where coordinates do not. There is no measured evaluation. https://groundy.com/articles/mermaid-vs-draw-io-vs-reladraw-when-ai-agents-draw-architecture-diagrams/

### Papers

- **DiagrammerGPT (COLM 2024) plans first, then renders.**
  - The plan has entities (`I0`, `T0`), relations ("I3 has an arrow to I0", "T3 labels I3") and **bounding boxes `[x,y,w,h]` on an integer 0-100 grid**.
  - A planner and an auditor iterate up to 4 times. The text in labels is rendered deterministically rather than generated.
  - GPT-4 plans reached 84 object recall. The refinement loop gave only a small gain (relations 4.56 to 4.72), and GPT-4V **did not beat text-only planning**; it also overestimated how correct the plans were.
  - https://arxiv.org/html/2310.12128v2
- **LayoutGPT (NeurIPS 2023): CSS-style serialization** (`left/top/width/height`, normalized to 256px) beats plain number sequences, because each value has a named meaning. Its layouts were comparable to humans on numerical and spatial correctness. https://arxiv.org/abs/2305.15393
- **LayoutPrompter** selects few-shot exemplars whose constraints resemble the test case (retrieval of the nearest example). https://arxiv.org/pdf/2311.06495
- **DiagramAgent (CVPR 2025)** splits the work into Plan, Code (the diagram language) and Check agents. Its benchmark covers 8 diagram types. Pass@1 is 58% even for the best system. https://arxiv.org/abs/2411.11916
- **DeTikZify (NeurIPS 2024):** MCTS refinement driven by **compiler feedback** moved it from below GPT-4V to the top rank. "standard sampling does not lead to better scores over time due to the absence of a feedback loop". https://arxiv.org/abs/2405.15306
- **Constraint-solver papers (2025-26)** share one pattern: the LLM decides *which relations hold* and a solver computes coordinates, with unsatisfiable constraints sent back to the LLM. Examples: MagicGeo for geometry (https://arxiv.org/pdf/2502.13855), Co-DSL for layout programs (https://arxiv.org/pdf/2610.15290), FlairGPT for rooms (https://arxiv.org/html/2501.04648v1), PhyDrawGen (scene graph, solver, VLM correction; https://arxiv.org/pdf/2605.30512).
- **GenAI-DrawIO-Creator (Jan 2026; Claude 3.7 writing draw.io XML):**
  - 90% valid XML on the first pass and 94% semantic coverage, reaching 100% after **one** feedback turn. Layout clarity was 4.34/5.
  - Accuracy falls beyond about 20 components, and the model misreads spatial relationships.
  - Uses deterministic semantic checks (shape count, edge endpoints exist) plus a re-prompt.
  - https://arxiv.org/html/2601.05162v2
- **DiagramEval (2025):** turns a diagram into a graph and scores node F1 and **path F1**. Frontier LLMs reach only about 0.33-0.35 node F1 and about 0.20-0.24 path F1 against reference diagrams. Claude over-generates nodes (about 32 per diagram against about 21 for Gemini). Path metrics catch broken flows that CLIPScore misses. https://arxiv.org/html/2510.25761v2
- **"Can LLMs Understand Computer Networks?" (2024)** encoded networks in NetJSON (nodes, links, IPs). LLMs answered topology questions well (79% for the best), but **no model could draw a non-trivial intradomain network** correctly. Semantics are fine; geometry fails. https://arxiv.org/pdf/2404.12689

---

## 2. Which IR gives the best quality? (synthesis)

| IR | Who uses it | Strengths | Weaknesses |
|---|---|---|---|
| Semantic graph + auto-layout (Mermaid, D2, DOT, ELK JSON, Structurizr) | Eraser (old), FigJam, Excalidraw t2d, Miro, AWS MCP, Glyphic | Valid structure, no overlaps, cheap tokens, stable (ELK/Dagre) | Engine minimizes crossings but ignores story and grouping intent; "generic boxes"; hard to steer; unreadable at scale (Mermaid) |
| Explicit pixel coordinates | tldraw agent, Excalidraw MCP, draw.io XML, Eraser (new) | Full expressive control (geography, storytelling, fit to slide) | Overlaps, text overflow, misaligned arrows; degrades above ~20-30 nodes; token-heavy; needs a long cheat-sheet prompt plus review |
| Normalized coarse grid (0-100, CSS-named fields) | DiagrammerGPT, LayoutGPT | LLM reasons in coarse units; named fields help | Still has to be snapped and de-overlapped; routing unsolved |
| Rows/columns or lanes only | draw.io fast mode, owner's current approach | Fast, cheap, never overlaps | Loses to crossings and detours without lanes; rigid |
| Nested containers with direction/grid (flexbox-like tree) | drawio-ai-kit | Zero coordinates yet expressive grouping; engine hugs and balances; validator-friendly | Needs a good layout engine plus router; LLM must choose structure well (templates help) |
| Relative constraints (below/right-of/align/stack/place) | tldraw `place`/`align`/`stack`, Reladraw, constraint-solver papers | Survives edits; matches how people describe layout | Needs a solver; conflicting constraints; unproven at scale |
| LLM places nodes, engine routes edges | TALA locked mode, Eraser new + engine-free arrows via bindings | Best of both: intent-driven placement, clean wires | Needs node placement to be sane; partial locking support needed |

**Verdict.** No single IR wins. Quality comes from a **layered IR**:

1. **Semantic graph.** Nodes, edges, groups and roles. The LLM is reliable at this.
2. **Coarse, structural layout intent chosen by the LLM.** Template or topology, tier and column order, containers with direction and grid, relative hints, and emphasis.
3. **Deterministic geometry.** Sizes from text metrics, packing, de-overlap, port and handle choice, and edge routing, all done by code.

For network diagrams, tiers are the natural backbone. So step 2 should be "which tier or zone, what order within it, which group, and which template". Pixels should not appear in step 2.

**On single-shot vs multi-step:**
- Planning inside the same call helps. Examples: tldraw `think` and `intent`, the `note` field, DiagrammerGPT's plan-then-layout.
- Separate planner and auditor round-trips gave small gains and made GPT-4V overconfident.
- Loops are worth it when the feedback is deterministic and specific: compiler or validator errors (DeTikZify, Glyphic, GenAI-DrawIO), or a screenshot judged against a concrete checklist (tldraw, drawio-ai-kit).
- Every source caps them: tldraw at 20 requests, and "don't review simple tasks". GenAI-DrawIO needed only one feedback turn to reach 100% coverage.
- This matches the owner's observation that long chains make output dumber. **Fix most errors in code silently (sanitize and repair rather than reject), and reserve LLM loops for at most one targeted review.**

---

## 3. Concrete techniques worth copying

1. **tldraw-style dual representation in and out.**
   - Input to the model: a compact "blurry" listing of what exists, `{id, type, text, x, y, w, h}` rounded and offset to a local origin, plus a screenshot.
   - Output: typed actions, each with `intent`; shapes carry a `note`.
   - Put `_type` first and keep optional keys alphabetical (stated to help Gemini).
2. **Offer high-level layout verbs alongside raw placement.** For example:
   - `stack {ids, direction, gap}`
   - `align {ids, alignment}`
   - `distribute {ids, direction}`
   - `place {id, referenceId, side, sideOffset, align}`

   The tldraw prompt explicitly says these are often more accurate than `move`.
3. **Use a flexbox-like nested layout tree** (drawio-ai-kit):
   ```js
   group("region","group_region","Region",{dir:"row"},[
     group("vpc","group_vpc","VPC",{dir:"col"},[ icon("alb",...), icon("ec2",...) ]),
   ]);
   grid("ingest", null, "Ingestion", {cols:3, gap:14, pad:12}, [icon, icon, icon]);
   d.link("alb","ec2");   // router picks sides/ports
   ```
4. **Use a normalized coarse grid with named fields when free placement is needed.** Use DiagrammerGPT's 0-100 integer grid or LayoutGPT's CSS names (`left`, `top`, `width`, `height`), then snap to a real grid and de-overlap in code.
5. **Use partial locking.** The LLM can pin a few anchor nodes (for example the peering edge to the far left, AWS to the far right). The engine places the rest and routes all edges, as in TALA.
6. **Write an exhaustive cheat-sheet master prompt** (Excalidraw MCP, tldraw rules) containing:
   - a semantic palette (fill by role, translucent background zones)
   - minimum sizes and gaps
   - font minimums
   - a text-width formula (`chars x fontSize x 0.5`, or 18px per character at 26px)
   - full worked examples of the target JSON
   - a "common mistakes" list
7. **Use templates and topology presets with retrieval.** "Match a template first" (drawio-ai-kit), prompts tailored per diagram type (Excalidraw MCP author), and nearest-exemplar few-shot (LayoutPrompter).
8. **Write validators whose errors can be acted on.** Use exact paths: `edges[2].to unknown node 'spine3'`. Cover overlap, child spilling out of a frame, dangling edges, unknown device SKUs, and too many edges on one side of a node. Apply fixes automatically where possible (sanitize, as tldraw does).
9. **Retarget edges to containers** when many come from far away, and never put more than one arrow per side on a small node (drawio-ai-kit).
10. **Do one visual review pass driven by a checklist.** Check: arrows connected, labels inside shapes, no overlaps, nothing floating, balanced composition, text not cut off. Tell the reviewer to trust the image most. The reviewer should output high-level fixes, not a full re-emit.
11. **Keep layout stable across edits.** Store the spec and stable IDs in node `meta`, prefer stable engines (ELK/Dagre over seed-randomized TALA) or incremental layout, and reconcile instead of regenerating (Splotch, tldraw skills).
12. **Render labels deterministically** (DiagrammerGPT used Pillow) and compute box sizes from measured text. Never let the LLM guess widths without a formula.

---

## 4. Anti-patterns

- **Asking for pixel coordinates for everything plus edges with waypoints** in large diagrams. Expect overlaps, crossing arrows and failure above 20-30 nodes (GenAI-DrawIO, draw.io limits, Reddit reports).
- **Letting the LLM route edges or choose bend points.** Routing is the consensus weak spot (TALA, drawio-ai-kit: "a hand-placed waypoint usually makes the edge worse").
- **Pure auto-layout with no intent** (vanilla Mermaid/Graphviz). The result is technically clean but generic and "unreadable" at scale, and it ignores tiers and story (Eraser, Splotch, Reddit).
- **Fast mode without lanes** (rows/columns only, no grouping). It lost every blind judgment to crossings and detours (draw.io).
- **One frame per icon** (sparse sheets), and wide frames holding one lonely icon (drawio-ai-kit).
- **Long generic self-critique loops.** Gains are small, vision models overestimate correctness (DiagrammerGPT), and agents drift from intent (tldraw talk).
- **Strict validators that hard-reject the output and force a full re-generation.** Repair in code instead, or return a precise error and accept a patch.
- **Regenerating the whole diagram on every edit.** Users' manual changes are lost and the diagram becomes "unrecognizable" (Splotch).
- **Hallucinated icons or SKUs.** Constrain them with an enum or catalog lookup (drawio-ai-kit's `search`; for us, the Arista device DB).
- **Verbose native formats as the LLM output** (draw.io XML, raw React Flow JSON with handles, styles and measured sizes). They are token-heavy and error-prone (Eraser, draw.io token tables).
- **Ambiguous coordinate conventions** (Y-up vs Y-down, anchor vs top-left). State them explicitly. tldraw had to document anchor semantics at length.

---

## 5. So what for our app (React Flow + Vercel AI SDK + Gemini, network diagrams)

The pain points in the brief map onto the findings as follows:
- **Row/column grid works best but limits interesting diagrams.** The upgrade is a **nested container tree with direction/grid per container plus optional relative hints**, not free coordinates.
- **The compiler made results worse.** The likely cause is that the compiler *re-interpreted* intent. The engine should only do geometry (sizes, packing, routing, de-overlap) and must preserve every structural choice the LLM made.

**Recommended IR: "NetPlan" (one structured-output call, Zod schema, `_type`-first, optional keys alphabetical):**

```jsonc
{
  "_plan": "2-6 sentences: story of the diagram, reading direction, what to emphasize",   // in-call planning
  "template": "tiered-tb" | "split-plane-lr" | "leaf-spine" | "hub-spoke" | "pipeline-lr" | "multi-site",
  "zones": [                      // top-level bands/columns, ORDER = reading order
    { "id": "edge", "label": "Peering Edge", "dir": "row", "style": "zone-blue",
      "children": [ { "group": "ixp", "label": "IXP / Transit", "dir": "row", "cols": 3, "children": ["pe1","pe2"] } ] },
    { "id": "core", "label": "Core / Spine", "dir": "row", "children": ["sp1","sp2","sp3","sp4"] }
  ],
  "nodes": [ { "id": "pe1", "label": "Edge Router 1", "device": "7800R3", "role": "peering", "emphasis": "primary" } ],
  "edges": [ { "from": "pe1", "to": "sp1", "kind": "underlay-ebgp" | "evpn-overlay" | "egress" | "mgmt" | "replication",
               "label": "4x400G LAG", "fromPort": "Et1/1", "toPort": "Et3/1" } ],
  "hints": [ { "_type": "place", "id": "aws", "ref": "core", "side": "right" },
             { "_type": "align", "ids": ["oca1","oca2"], "axis": "h" } ],
  "legend": true
}
```

**Engine responsibilities (deterministic, no LLM):**
- Size nodes from measured labels and device icons.
- Pack the container tree like flexbox/grid, honouring the LLM's order and direction exactly.
- Apply `hints` as soft constraints.
- Snap to a grid and choose React Flow handles by the relative side.
- Route edges, for example with ELK `layered` using fixed positions or an orthogonal router (libavoid, or yFiles-like), as straight or orthogonal lines.
- Apply bundling or retargeting rules: more than about 3 edges from one zone to a far node become a container-level edge.
- Style by `kind` from a fixed palette, with legend generation.

**On free layout vs following an algorithm** (the open question in the brief):
- Give the LLM **a choice of template**, which is the algorithm.
- Within the template, give it **full freedom over structure**: zone order, grouping, within-tier order (which reduces crossings), emphasis and hints.
- Never give it pixels by default.
- Allow an escape hatch (`hints` with `place` or a pinned `[0-100]` coarse position) for unusual compositions. This is TALA's "lock some, engine does the rest" model.

**Pipeline shape (keep it short; it fits the owner's "fewer steps" finding):**
1. **A single rich master prompt.** Include: the template catalog with one worked NetPlan example per template, the Arista device enum from the database (so the model cannot invent SKUs), the edge-kind palette, network-diagram conventions (north at the top, underlay solid, overlay dashed, management band at the bottom or side), and size budgets (at most about 25-30 visible nodes; collapse repeated leaves into "OCA leaf x N" groups).
2. **One `generateObject` call** returns NetPlan. Planning happens inside the call (`_plan` first).
3. **A sanitizer repairs the output silently.** It covers unknown IDs, duplicate edges, orphan nodes, SKU fuzzy-match against the database and missing zones. It returns an actionable error list only if something unrecoverable remains, which is then fixed by a *patch* call, not a full regeneration.
4. **The engine lays out and renders.**
5. **Optional single vision review.** Gemini gets a screenshot plus the checklist and may emit only high-level ops (`swap order`, `move node to zone`, `toggle group dir`, `add hint`), never coordinates. Cap it at one pass.
6. **Edits by chat** produce ops against the NetPlan (tldraw-style actions) and then an incremental re-layout with stable IDs. Do not regenerate the diagram.

**Evaluate** with a DiagramEval-style graph check: node F1 and path F1 against a hand-made reference for P1/P2, plus layout lints (overlaps, crossings, edge length variance, empty frames). Track tokens and latency per variant.

**Network-specific advice:**
- Represent link aggregation and port mappings as edge attributes, and let the engine choose handles.
- Draw redundant pairs (spine1/spine2) as aligned siblings.
- Draw multi-site designs as `multi-site` columns with mirrored internal structure.
- Use the **retarget-to-container** rule for AWS and Direct Connect style links so spine icons are not overloaded.
