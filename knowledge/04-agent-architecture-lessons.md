# 04 — Agent architecture lessons: LLM → structured canvas/diagram content (Vercel AI SDK + Gemini)

Research date: 2026-12-04. Scope: practitioner + vendor + paper evidence on how to get *good-looking* diagrams out of an LLM, pipeline shape, output format (DSL vs JSON), Gemini structured-output gotchas, editing, and domain-knowledge injection. Read alongside `00-brief.md`.

---

## TL;DR

1. **Near-consensus across shipping products (Excalidraw+, draw.io, Lucid, drawio-ai-kit, GenAI-DrawIO, yWorks/Splotch): the LLM describes *structure* (nodes, groups, edges, semantics), a deterministic engine decides *geometry*.** Products that started with "model guesses coordinates" rewrote to this. The one notable dissent (Eraser, 2026) says frontier models are now "fluent at coordinate-based layout", but they ship strong defaults, a constrained component dialect and self-routing edges.
2. **Layout engine alone gets ~60% there; the remaining ~40% is prompt rules that make the model produce graphs the engine can lay out well** (tiering, grouping, edge discipline). This matches the owner's experience that a rich master prompt beats tool-fetching.
3. **Short pipelines win.** Evidence: multi-turn degradation (avg −39% across 15 LLMs, ICLR 2026), context rot (Chroma, 18 models), JSON/format restrictions reduce reasoning (Let Me Speak Freely, Aider). Use *one* rich generation call (plan + structure in the same output, plan-first field order), deterministic post-processing, and at most **one** targeted repair pass driven by concrete lints, not open-ended loops.
4. **Format:** JSON under constrained decoding is fine for *small, flat, ID-referenced* structures; it hurts when it wraps reasoning or code. Prefer a **compact line-based DSL (or flat JSON with short keys) + a "reasoning/plan first" section**, then parse deterministically. Never ask for React Flow JSON directly.
5. **Gemini specifics:** schema complexity → `400 INVALID_ARGUMENT`/"too many states"; big enums (~100+) fail or are ignored; repetition loops to MAX_TOKENS in long structured outputs (numbers especially); `propertyOrdering` matters (plan before answer); don't duplicate schema in prompt; fix `thinking_level` for cache hits; implicit caching kicks in at 4,096 tokens (Gemini 3) / 2,048 (2.5) prefix.
6. **Editing:** ID-stable diff ops (add/update/remove by ID) + layout that preserves existing positions; full regeneration destroys user edits (yWorks, Excalidraw+, tldraw).

---

## 1. Findings with sources

### 1.1 "LLMs are bad at coordinates" — what practitioners and vendors actually did

| Source | What they found / did |
|---|---|
| r/AI_Agents "How do you get LLMs to generate actually good diagrams?" (Jan 2026) https://www.reddit.com/r/AI_Agents/comments/1qd0nq9/ | TikZ: "spatial reasoning is terrible"; Mermaid OK only for simple flows; **Excalidraw JSON direct: "Disaster. Coordinates are all over the place"**; custom DSL with abstract positioning → "still garbage spatial awareness". Conclusion: "They understand *what* should be in the diagram but not *where*." |
| Excalidraw+ MCP rebuild (r/Excalidraw) https://www.reddit.com/r/Excalidraw/comments/1xmx746/ | v1 "Models had to guess coordinates, which meant arrows going through boxes, text spilling out". v2: "**AI no longer has to figure out where everything goes.** It describes the diagram (boxes, arrows, groups, or plain Mermaid), and our server handles the layout using the same engine as Excalidraw's Mermaid import." Plus a **lint feedback loop** ("overflowing text, arrows crossing boxes, overlapping elements") and **real-font text measurement**. Remaining issue: "Models sometimes rearrange stuff you didn't ask them to touch." Also: tailored prompts for the 10 most common diagram types; split into smaller focused tools. https://www.reddit.com/r/Excalidraw/comments/1uw4lz8/ |
| r/webdev "spaghetti mess to clean diagram" https://www.reddit.com/r/webdev/comments/1s8np9t/ | "don't make the AI generate coordinates … output a text-based graph description (structure only — nodes, edges, groups) and then a layout engine handles positioning. **That gets you 60% of the way there. The other 40% is a set of rules baked into the system prompt** that guide the AI to structure the graph in ways the layout engine can actually handle well. That part took weeks of iteration." |
| drawio-ai-kit (r/softwarearchitecture, ~500★) https://www.reddit.com/r/softwarearchitecture/comments/1uxc4ky/ , https://github.com/sparklabx/drawio-ai-kit | Direct .drawio generation → wrong icons, overlaps, **broken hierarchy (subnets outside VPCs)**, connectors through nodes, inconsistent colors. "Longer prompts, more examples, different models — helped a little." Fix: AI describes components / grouping / connections; toolkit does auto-layout, **validated stencil catalog (no hallucinated icons)**, structural validation, optional **vision self-check after render**. |
| Lucid "assisted layout" (May 2026) https://www.reddit.com/r/LucidSoftwareOfficial/comments/1x00pzt/ | Commercial vendor added automatic spacing/placement on top of AI output because raw output was "unpresentable". |
| GenAI-DrawIO-Creator (arXiv 2601.05162) https://arxiv.org/html/2601.05162v2 | Claude 3.7 → draw.io XML, single call/turn, few-shot + XML validator + self-correct. 94% semantic coverage first try, 9/10 valid XML, layout 4.34/5 — but small diagrams (3–15 elements); "**diminishing accuracy beyond ~20 components**"; model "occasionally misinterprets spatial relationships"; for image→diagram they had the model output relations only and used a graph layout. |
| yWorks / Splotch case study https://www.yworks.com/blog/interactive-ai-generated-diagrams | Graphviz "hard to read"; Mermaid/D3 "couldn't handle AI-driven changes dynamically"; **React Flow "didn't offer a layout engine that could digest the LLM output"**. Key requirement: layout "consistent and elegant over many iterations", preserve manual edits, animate changes, stable IDs linking text↔diagram. |
| draw.io official MCP https://raw.githubusercontent.com/jgraph/drawio-mcp/HEAD/README.md | Accepts XML, Mermaid, PlantUML, CSV. For XML offers **post-layout ELK** or **libavoid routing** (reroute edges around shapes without moving them): "Pick one, not both." Syntax errors returned to the model "with its line and how to fix it". Model must call shape-search first to get exact style strings (= catalog lookup). |
| Excalidraw text-to-diagram https://docs.excalidraw.com/docs/@excalidraw/mermaid-to-excalidraw/api | LLM → Mermaid → `parseMermaidToExcalidraw` → "skeleton" simplified JSON → full elements. Layout fully delegated (dagre). |
| tldraw Agent starter kit https://tldraw.dev/starter-kits/agent | Model gets screenshot + *simplified* shapes (Blurry/Focused/Peripheral clusters), **coordinates offset to chat origin and rounded**, short IDs. Output = streamed Zod-typed actions incl. **high-level `align`, `distribute`, `stack`, `reorder`** (so the model expresses relations, not pixels). `sanitizeAction()` fixes bad IDs/vectors. Loop up to 20 follow-ups; recommends Anthropic models for best results. |
| tldraw-canvas-kit (dev.to) https://dev.to/prateek11rai/same-prompt-same-diagram-teaching-agents-to-draw-on-a-local-canvas-1ib | "You describe intent; the skill owns the structure." Fixed per-diagram-type specs (layout math, stencils, stable ID scheme, meta tags) → "same request produces the same canvas every run"; idempotent re-runs reconcile in place. Lint can't catch arrows through shapes → screenshot review needed; **edge labels need ~30px arrow length per character**. |
| **Dissent — Eraser "open-sourcing Eraser Diagrams"** https://www.eraser.io/blog/open-sourcing-eraser-diagrams | Argues "LLMs outgrew Mermaid": Mermaid "is a relationship language. It has no way to say where anything goes" and "frontier models became genuinely fluent at coordinate-based layout" (late 2025/2026). New JSON: entities (Icon, Group with `containerId`) with explicit x/y (+w/h for groups), connections that "route themselves", strong defaults for spacing/type/icons, a dialect that "deliberately cannot compute". Evidence: one side-by-side image, no metrics. Rejected draw.io XML as "verbose, cryptic, and expensive in tokens". |
| diagen (D2 + visual reflection) https://typefully.com/hrishioa/understanding-diagen-iFIEZa3 | Generate D2 → feed renderer errors back → **multimodal model critiques rendered image** → repeat. Gemini Flash/Flash-8B good as visual critic. |

**Reading of the evidence:** Coordinates are not hopeless with frontier models, but *unconstrained* coordinates + *uncontrolled* routing + *no defaults* = ugly. The winning pattern is "semantic structure + a small set of layout hints the model is good at (tier/row/column/order/group/side) + deterministic engine + strong visual defaults + edge router". Eraser's position supports giving the model *coarse* positional control (they still auto-route edges and enforce defaults), which is exactly the owner's "row/column grid worked best" observation, generalized.

### 1.2 Single-shot vs multi-step agents vs plan-then-execute

- **Multi-turn degradation:** "LLMs Get Lost In Multi-Turn Conversation" (Laban et al., ICLR 2026) — 15 LLMs, avg **−39%** vs single-turn on 6 generation tasks; mostly *unreliability*, models "make assumptions in early turns and prematurely attempt to generate final solutions, on which they overly rely." https://arxiv.org/abs/2505.06120 . Practical consequence: put all requirements up front in one turn; if conversation got long, *consolidate* into a fresh single prompt instead of continuing.
- **Context rot:** Chroma (18 models) — reliability falls as input grows, distractors hurt non-uniformly. https://trychroma.com/research/context-rot . Tool loops accumulate tool results/history = growing, distractor-heavy context.
- **Format restriction hurts reasoning:** "Let Me Speak Freely?" (EMNLP 2024) — "significant decline in LLMs' reasoning abilities under format restrictions"; stricter = worse; NL-then-convert is least harmful. https://arxiv.org/abs/2408.02442
- **Field order = free CoT:** r/LangChain eval (GSM8K, 4o): `{reasoning, answer}` 95.75% vs `{answer, reasoning}` 53.75%. https://www.reddit.com/r/LangChain/comments/1hssvvq/
- **Repair loops:** r/LLMDevs 288-output study — "JSON mode solves syntax, not schema"; repair strategies interact in non-obvious order. https://www.reddit.com/r/LLMDevs/comments/1tagwwf/ ; diagen and Excalidraw+ *do* use feedback loops, but bounded and with **concrete, machine-generated findings** (renderer errors, overlap lints, screenshot critique) — never "validate everything and retry until green".
- **Where loops help:** single, bounded critique of the *rendered* result (vision) or of concrete lint findings; tldraw kit's review mode. Where they hurt: the model re-emitting the whole diagram N times, or many small tool calls each carrying the growing transcript.
- Owner's observation (more steps / skill fetching = worse; big master prompt = better) is consistent with all of the above.

### 1.3 DSL vs JSON vs code

- **Aider** (code-in-JSON benchmark): every model scored lower when code was wrapped in JSON tool calls vs markdown; strict mode didn't help; Sonnet had zero syntax errors yet still scored lower → "JSON wrapping may impair reasoning". https://aider.chat/2024/08/14/code-in-json.html
- **CodeAct** (ICML 2024): code actions up to +20% absolute success, −30% actions vs JSON/text actions; gap smaller for closed models trained on JSON tool calls. https://arxiv.org/abs/2402.01030 — relevant if we ever let the model emit a tiny layout script (loops for "8 OCA leaves" etc.), but an *execution* layer re-introduces the "compiler" problem; prefer declarative repetition syntax (e.g. `leaf[1..8]`) instead.
- **Token efficiency:** draw.io XML "verbose, cryptic, expensive" (Eraser). TOON-style compact formats claim ~40% fewer tokens at equal accuracy *for tabular input*; independent agentic study ("Notation Matters", arXiv 2605.29676) found −18% tokens at ~9pp accuracy cost and cascading failures multi-turn — and TOON is designed for *input*, not output. https://arxiv.org/html/2605.29676 . Lesson: invented formats the model has never seen cost accuracy; **Mermaid/D2-like syntax is heavily represented in pretraining**, so a Mermaid/D2-flavoured line DSL is the safest "compact" choice.
- **Custom DSL with abstract positioning alone doesn't fix spatial sense** (r/AI_Agents OP). The DSL must feed an engine, not a naive interpreter.
- **Constrained JSON is fine for flat, small records** (Gemini enforces syntax; validity is near 100%). Pain points are reasoning quality, long outputs (loops/truncation), enum size and schema-complexity limits — all worse with deep nesting.
- Cross-provider schema drift: same JSON schema → different behaviours across GPT/Claude/Gemini/DeepSeek/Mistral. https://www.reddit.com/r/LLMDevs/comments/1ufap2m/

**Verdict for us:** model emits a *line-based, Mermaid/D2-flavoured DSL* (or flat short-key JSON if we want Gemini constrained decoding), preceded by a free-text/bulleted *plan* section. Parser is deterministic and forgiving (unknown attrs ignored + reported, unknown device SKU → fuzzy-match to catalog). React Flow JSON is produced only by our code.

### 1.4 Gemini structured-output gotchas (Gemini 2.5 / 3.x)

Docs: https://aistudio.google.com/docs/structured-output (was ai.google.dev/gemini-api/docs/structured-output); Vertex: https://docs.cloud.google.com/vertex-ai/generative-ai/docs/multimodal/control-generated-output

- **Supported subset:** types (incl. `["string","null"]`), `title`, `description`, `properties`, `required`, `additionalProperties`, string `enum`/`format`, number `minimum/maximum`, array `items`, `prefixItems`, `minItems`, `maxItems`. **Not enforced (silently stripped):** `minLength`, `maxLength`, `minProperties`, `maxProperties`, `uniqueItems`, `contains`. → validate in app (Zod) anyway.
- **Complexity limit:** schema compiled to a state machine; "Very large or deeply nested schemas may be rejected" with `400 INVALID_ARGUMENT` ("too many states for serving"). Optional props, enums and `anyOf` multiply branches. Fixes: shorter property names, fewer optionals, flatten, move rules into `description`.
- **Enums:** forum reports failures around ~100–120 values; with 1,500-value enum "model does not strictly adhere … even for 100 classes". https://discuss.ai.google.dev/t/max-number-of-enums-in-response-schema-for-structured-output/40860 → **Do NOT put the Arista SKU catalog into an enum.** Use `string` + post-hoc catalog resolution.
- **Recursion via `$ref`:** keep recursive refs optional/nullable; avoid recursing through required props or `minItems>0` arrays. → flat node list with `parent` id, not nested groups.
- **`propertyOrdering`:** Gemini generates properties in listed order (others after). Put `plan`/`rationale` first, then `groups`, `nodes`, `edges`. Reports of ordering not respected via the OpenAI-compatible endpoint. https://discuss.ai.google.dev/t/structured-outputs-propertyordering-field-not-respected-when-using-the-openai-compatible-api-gemini-2-flash/86790
- **Don't duplicate the schema in the prompt** — Google: "the generated output might be lower in quality." Describe semantics in field `description`s instead.
- **Repetition loops / truncation:** multiple 2025–2026 threads: Flash entering token-repetition inside JSON number literals until MAX_TOKENS; Gemini 3.x schema output degenerating into repeated `0`s (~1 in 3 runs in one report); unterminated strings for long outputs; python SDK returns `None` for text/parsed on MAX_TOKENS. https://discuss.ai.google.dev/t/structured-output-repetition-loop-inside-a-json-number-literal-runs-to-max-tokens-flash-vertex/175138 , https://discuss.ai.google.dev/t/gemini-2-5-flash-repeats-tokens-until-max-tokens-reached-in-structured-output/107176 → **avoid numeric coordinates in long constrained outputs**, keep outputs short (ints on small grid, or none), set a sane `maxOutputTokens`, detect `finishReason=MAX_TOKENS` and retry once with a different seed/level.
- **Thinking:** Gemini 3 uses `thinking_level` (minimal/low/medium/high; defaults differ per model); 2.5 uses `thinking_budget`; sending both → error. Google: don't tune temperature/top_p/top_k on 3.x. One forum report of Gemini 3 burning the whole budget in "verifying JSON" thinking loops. https://developers.googleblog.com/en/new-gemini-api-updates-for-gemini-3/ → Use medium/high thinking for the generation call (planning a topology is a reasoning task); thinking replaces the need for a separate "plan" agent step.
- **Structured output + tools in one call:** supported on Gemini 3+ (built-in tools + function calling). On 2.5 you can't reliably combine.
- **AI SDK ↔ Gemini schema conversion:** `@ai-sdk/google` converted Zod → OpenAPI subset; **Zod unions/records broke** ("type must be specified") or forced `structuredOutputs:false`. Open PR adds `useResponseJsonSchema` to send raw JSON Schema. https://github.com/vercel/ai/issues/6494 , https://github.com/vercel/ai/pull/18325 → avoid `z.union`/`z.discriminatedUnion`/`z.record` in the schema; use a `kind` string field + flat optional props.
- **Streaming:** Gemini streams valid partial JSON chunks concatenable to the final object.

### 1.5 AI SDK: generateObject / streamObject / Output.object / tools

- AI SDK 6+: `generateText`/`streamText` with `output: Output.object({schema})` can combine tool calls + final structured output; structured output counts as an extra step in `stopWhen`. `ToolLoopAgent` default `stopWhen: stepCountIs(20)`. Partial objects are not schema-validated while streaming. https://ai-sdk.dev/docs/troubleshooting/tool-calling-with-structured-outputs , https://ai-sdk.dev/docs/ai-sdk-core/generating-structured-data
- `streamObject` with `output:'array'` exposes `elementStream` — emits **complete** array elements, ideal for streaming nodes/edges one at a time onto the canvas without half-formed objects. Report of chunks arriving in a burst at the end (v5 + Claude) — verify with Gemini. https://community.vercel.com/t/streamobject-not-truly-streaming-all-chunks-arrive-nearly-instantly/23972
- tldraw streams *actions* and applies each only when `complete` — same idea.
- For a **text DSL**, use plain `streamText` and parse line-by-line: each completed line = one node/edge/group → incremental canvas updates for free, no partial-JSON issues, and no Gemini schema limits.

### 1.6 Editing an existing diagram (diff ops vs regenerate)

- next-ai-draw-io (185↑ r/LocalLLaMA) https://github.com/DayuanJiang/next-ai-draw-io : `display_diagram` (full) vs `edit_diagram` (targeted edits), visual history/diffing "easy to undo hallucinations". MCP variants expose add/update/delete *by cell ID* after a `get_diagram` read.
- draw.io MCP / Excalidraw+: "redo just slide 3 without touching the rest"; user edits during AI work survive; but "models sometimes rearrange stuff you didn't ask them to touch".
- tldraw kit: create/update/delete/move + align/distribute actions on short IDs; canvas re-serialized each turn.
- yWorks: regenerating rebuilt the whole structure and lost manual changes → needed incremental, stable layout + animation.
- SAGE (arXiv 2607.01102): parse request → structured edit intents → graph ops → validate/repair in app code; graph state owned by app, not model. https://arxiv.org/pdf/2607.01102
- **Pattern:** serialize current diagram to the *same DSL* (short IDs, no pixel coords, plus `pinned` markers for user-moved nodes) → model returns an **ops list** (`add`, `remove`, `update`, `move-to-group`, `connect`, `restyle`) → apply → incremental layout that pins unchanged/user-moved nodes (ELK `interactive` / fixed positions; React Flow keeps positions for untouched nodes). Full regeneration only on explicit "redo".

### 1.7 Domain-knowledge injection (catalog in prompt vs RAG vs tools) + caching

- Owner's experience: tool/skill fetching steps made output worse; rich master prompt better. Consistent with multi-turn/context-rot evidence, and with draw.io/Excalidraw+ putting diagram-type guidance in prompts (Excalidraw+: tailored prompts for the 10 most common types).
- drawio-ai-kit / draw.io MCP: **validated catalog resolved by code**, not by the model memorizing exact strings ("no hallucinated icons").
- Gemini implicit caching (https://aistudio.google.com/docs/caching): on by default for 2.5+; min prefix **4,096 tokens (Gemini 3.x/4) / 2,048 (2.5)**; up to 90% (3/2.5) or 95% (Gemini 4) discount; best-effort TTL. Rules: keep `system_instruction` static (put timestamps/IDs in last user msg), keep tools fixed & ordered, **changing `thinking_level` busts 100% of the cache**, sort JSON keys, send shared-prefix requests close in time. Explicit caching via `caches.create` with TTL for guaranteed reuse.
- → A 10–30k-token static master prompt (layout rules + compact Arista catalog table + 2–3 worked examples) is cheap with caching and avoids a retrieval step. The catalog should be a *compact table* (SKU | role | ports | buffer class | typical tier), not JSON.

---

## 2. Recommended agent pipeline(s)

### Pipeline A (default): "One rich call → deterministic compile → one bounded fix"

```
user prompt (+ current diagram DSL if editing)
   │
   ▼
[1] Gemini, single call, thinking=medium/high, STATIC cached system prompt:
      - layout grammar + rules (tiers, planes, grouping, edge discipline, label rules)
      - compact Arista catalog table + role→platform guidance
      - 2–3 gold examples (input → DSL), incl. one network diagram
    Output (streamText, line DSL):
      §PLAN   (5–15 bullets: tiers/planes, groups, which flows to show, what to omit)
      §LAYOUT (template choice e.g. "tiered-tb", tier order, lanes/columns)
      §GROUPS / §NODES / §EDGES (short ids, tier=, lane=, order=, group=, sku=, style=)
      §NOTES  (BoM / flows / risks as text side-panels, not boxes)
   │  stream: parse each completed line → add node/edge live (provisional layout)
   ▼
[2] Deterministic compile (our code, no LLM):
      - parse + forgiving normalization (fuzzy SKU → catalog, unknown attrs dropped+logged)
      - structural lints: dangling edges, orphan nodes, group cycles, >N nodes per tier,
        duplicate edges, missing tier
      - layout: tier/lane grid → ELK layered (partitioning=tier, hierarchy for groups,
        fixed lane order) or our own grid packer; orthogonal/straight routing
      - text measurement with real fonts → node sizes; styling from role/plane tokens
      - emit React Flow JSON (positions, parentId, handles chosen by relative position)
   │
   ▼
[3] Optional, ≤1 iteration: if lints/overlap/crossing metrics exceed threshold,
    send ONLY the lint findings + DSL (not history) → model returns ops list → apply → re-layout.
    (Optionally a cheap vision critique of the rendered PNG for the same single pass.)
```

Why: one reasoning-heavy call (plan-first ordering = free CoT), no tool round-trips, layout outside the model, repairs only on concrete measured findings, bounded at 1.

### Pipeline B (editing / iteration)

Serialize current canvas → DSL with short IDs, tiers/groups, `pinned` flags for user-moved nodes (no pixels). Model returns ops list. Apply, then incremental layout that keeps pinned/unchanged nodes in place; animate diffs. Keep conversation short: each edit turn = system prompt + current DSL + new instruction (not full chat history) to avoid multi-turn degradation.

### Pipeline C (only if quality still lacking): "Plan call → structure call"

Two calls max: (1) free-text architecture plan in NL (no format constraints — per Let Me Speak Freely); (2) convert plan → DSL with the catalog in context. Use only if A shows reasoning errors (wrong platform per role, missing flows); it costs latency and a second chance to drift. Prefer raising `thinking_level` first.

### Anti-patterns to avoid
- Model emits React Flow JSON / pixel x,y for every node.
- Big Zod schema with unions/records/enum-of-all-SKUs on Gemini.
- Agent loop with many small tools (`addNode`, `getCatalog`, `validate`...) each re-sending growing history.
- "Validate everything → retry until green" loops; repair passes without specific findings.
- Diagram-wide regeneration for a local edit.
- Putting BoM/risks/flows *into* the diagram as boxes (clutter); render them as side panels/tables/edge-highlight overlays.

---

## 3. "Algorithm vs freedom" (owner's open question 5)

Evidence favours **constrained freedom**: the model chooses *a layout template + semantic placement hints* (tier, lane/column, order, group, emphasis), the engine owns geometry. tldraw gives relational verbs (align/distribute/stack) instead of pixels; Eraser gives coordinates but with heavy defaults and auto-routing; tldraw-canvas-kit uses fixed per-diagram-type specs for determinism; Excalidraw+ tailors prompts per diagram type. For network diagrams the natural templates are: tiered (edge→core/spine→leaf→hosts), split-plane (side-by-side planes with a separating band, e.g. Netflix north-south vs AWS control plane), multi-site (DC1 | DC2 | PoPs as columns with WAN between), and flow overlays. Let the model pick and parameterize a template; allow an escape hatch (`lane=`/`col=` explicit grid cell) for "interesting" layouts. That generalizes the owner's working row/column approach without handing over pixels.

---

## 4. So what for our app

1. **Stop asking for canvas JSON; define a network-diagram DSL** (Mermaid/D2-flavoured, line-based, short IDs) with fields the model is good at: `tier`, `lane`, `order`, `group`, `plane`, `role`, `sku`, `emphasis`, edge `kind` (bgp/lag/vxlan/dci/mgmt/flow) and `label`. Our compiler turns it into React Flow JSON.
2. **Ship a real layout engine**: tier/lane grid packer or ELK layered with partitions + compound groups; straight or orthogonal edges with handle selection by relative position; port-level edges only when asked. Real-font text measurement for node sizes. This is the "60%".
3. **Invest the other "40%" in the master prompt**: layout rules ("≤7 nodes per tier, collapse repeats to `leaf x8` representative nodes, one plane per column, flows as overlays not boxes, labels ≤ 3 words"), 2–3 gold examples, compact Arista catalog table. Cache it (static prefix ≥4,096 tokens; fixed `thinking_level`).
4. **One generation call, plan-first** (`§PLAN` before structure). Use `thinking_level` medium/high instead of a planner agent. No tool loop for generation.
5. **Catalog is resolved by code**, not enforced by enum: model writes `sku=7280R3`, compiler fuzzy-matches to the DB (and to port maps), flags unknowns. Never an enum of SKUs in Gemini schema.
6. **If using Gemini JSON mode instead of DSL**: flat arrays (`groups[]`, `nodes[]`, `edges[]`) with `parent` ids, short keys, no unions/records, `propertyOrdering: [plan, layout, groups, nodes, edges]`, no numeric coordinates, `maxOutputTokens` cap + MAX_TOKENS detection; use `streamObject(output:'array')`-style element streaming or JSONL.
7. **Bounded repair**: compute lints/metrics (overlaps, crossings, edge-through-node, orphan, tier overflow); if bad, one ops-based fix call with findings only. Consider a single vision critique of the rendered PNG (Gemini Flash is cheap and good at it) — but measure; drop if it doesn't move the needle.
8. **Editing = ops on IDs + pinned incremental layout**, fresh short context per edit (current DSL + instruction), never full history.
9. **Side content (BoM, flows, risks)** from P1/P2 goes to structured side panels / tables and highlightable flow paths (edge `kind=flow` overlays), not into the topology canvas.
10. **Evaluate with fixed prompts (P1, P2) and metrics**: node count, crossings, overlaps, edge length variance, group containment errors, catalog-resolution rate, wall time, tokens — compare A vs C, DSL vs JSON, thinking levels.

---

## 5. Source index (read deeply ★)

- ★ Eraser, Open-sourcing Eraser Diagrams — https://www.eraser.io/blog/open-sourcing-eraser-diagrams
- ★ tldraw Agent starter kit — https://tldraw.dev/starter-kits/agent ; AI docs https://tldraw.dev/docs/ai
- ★ Aider, LLMs are bad at returning code in JSON — https://aider.chat/2024/08/14/code-in-json.html
- ★ Gemini structured output docs — https://aistudio.google.com/docs/structured-output
- ★ Gemini context caching docs — https://aistudio.google.com/docs/caching
- ★ GenAI-DrawIO-Creator — https://arxiv.org/html/2601.05162v2
- ★ yWorks / Splotch — https://www.yworks.com/blog/interactive-ai-generated-diagrams
- ★ tldraw-canvas-kit (dev.to) — https://dev.to/prateek11rai/same-prompt-same-diagram-teaching-agents-to-draw-on-a-local-canvas-1ib
- ★ draw.io MCP README — https://raw.githubusercontent.com/jgraph/drawio-mcp/HEAD/README.md
- ★ Reddit: r/AI_Agents 1qd0nq9; r/Excalidraw 1xmx746 & 1uw4lz8; r/webdev 1s8np9t; r/softwarearchitecture 1uxc4ky; r/LocalLLaMA 1pbc99o; r/LangChain 1hssvvq; r/LLMDevs 1tagwwf, 1ufap2m
- diagen — https://typefully.com/hrishioa/understanding-diagen-iFIEZa3
- LLMs Get Lost in Multi-Turn Conversation — https://arxiv.org/abs/2505.06120
- Context Rot (Chroma) — https://trychroma.com/research/context-rot
- Let Me Speak Freely? — https://arxiv.org/abs/2408.02442
- CodeAct — https://arxiv.org/abs/2402.01030
- Notation Matters (TOON/TRON agentic) — https://arxiv.org/html/2605.29676
- SAGE graph editing — https://arxiv.org/pdf/2607.01102
- Gemini 3 API updates (thinking_level) — https://developers.googleblog.com/en/new-gemini-api-updates-for-gemini-3/
- Gemini forum: enums limit https://discuss.ai.google.dev/t/max-number-of-enums-in-response-schema-for-structured-output/40860 ; repetition loops https://discuss.ai.google.dev/t/structured-output-repetition-loop-inside-a-json-number-literal-runs-to-max-tokens-flash-vertex/175138 ; propertyOrdering https://discuss.ai.google.dev/t/structured-outputs-propertyordering-field-not-respected-when-using-the-openai-compatible-api-gemini-2-flash/86790
- AI SDK: structured output + tools https://ai-sdk.dev/docs/troubleshooting/tool-calling-with-structured-outputs ; Gemini Zod union issue https://github.com/vercel/ai/issues/6494 , PR https://github.com/vercel/ai/pull/18325
- Excalidraw mermaid-to-excalidraw — https://docs.excalidraw.com/docs/@excalidraw/mermaid-to-excalidraw/api
