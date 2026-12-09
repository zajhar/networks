# Prompt → network diagram with an LLM: every approach tested, pros & cons, scores

Project: Lucidchart/Excalidraw-style app for network diagrams, with a built-in Arista device DB and a React Flow JSON schema.
The agent turns a natural-language request into a diagram. Target production stack: Vercel AI SDK + Gemini.
This file consolidates 5 experiment rounds (2026-12-04). Detailed reports: `20-…` (R1), `21-…` (R2), `22-…` (R3), `23-…` (R4), `24-…` (R5).

## How we tested (applies to every number below)

- **Generator LLM.** Claude Sonnet stood in for Gemini (no Gemini key). Every "LLM call" was a separate sub-agent that saw only its system prompt and its inputs.
- **Test prompts.**
  - P1: Netflix-style Open Connect (PoP + AWS control plane + studio).
  - P2: YouTube-style platform, 2 regional DCs + 2 edge PoPs.
  - P3: AI training cluster, 2048 GPUs.
  - P4: small enterprise (used in early R2 only).
  - A synthetic "big" ISP+CDN diagram (121 devices, 12 325 px wide) in R5.
- **Repetitions.** Usually 2 per variant per prompt (3 for some arms).
- **Evaluation.**
  - Rendered PNGs judged **blind** by two LLM judges (Opus + Sonnet).
  - Absolute 1–10 scores for layout, completeness, correctness, style and overall.
  - Two calibration anchors per batch: one image ≈7/10 and one ≈3/10.
  - Plus automatic geometry/lint metrics.
- **Noise.**
  - Two repetitions of the same variant differ by **0.6–0.8** overall on average.
  - Judge agreement (Spearman, Opus vs Sonnet) is only 0.43–0.58.
  - **Treat differences < ~0.5 as ties.** Paired comparisons (same content, one factor changed) are the most reliable evidence.
- **Comparing rounds.** Scores are comparable only within a round. Different rounds used different batches and contexts, and the engine improved over time.

---

## 1. Representation: what the LLM outputs (R1)

| Approach | What the LLM writes | Who does geometry | R1 rank (P1 / P2, 1 = best of 8) | Verdict |
|---|---|---|---|---|
| **Tier Rails DSL** | sites on a small macro grid (`at=col,row`), one line per tier row, item order, `pair`/`xN`/`mesh` primitives | deterministic engine | **1.5 / 2.0** | **Winner**, stable |
| Area Map | CSS `grid-template-areas`-style map of areas + per-area layout mode | engine packs and routes | 5.0 / **2.0** | great on P2, weak on P1 |
| Stage Directions | 0–100 pins + patterns, solved by a solver | solver | 5.0 / 6.0 | too much freedom → messy routing |
| Baseline (original app) | React Flow JSON with row/col per node | LLM | 7.0 / 4.5 | overlapping groups, cut labels |
| ELK Semantic | semantics only; ELK does everything | ELK auto-layout | **8.0 (last)** / 6.0 | "spaghetti" between groups |

**Tier Rails DSL**
- ➕ LLM decides *semantics of layout*: which sites sit side by side, tiers, order, pairs, emphasis.
- ➕ Engine decides *geometry*: sizes, alignment, routing.
- ➕ The text looks like the diagram, so the LLM writes it well.
- ➕ Compact output.
- ➖ Expressiveness is bounded by the grammar: no ring, geo, rack or freeform layouts yet.
- ➖ Unknown tokens are silently repaired. Example: `x10M` was not accepted, so agents wrote 10000.

**Area Map**
- ➕ The LLM composes the whole page, including where panels go. Compact.
- ➖ R3 retest on P1–P3: **4.54 overall, layout 4.0**, the worst engine. Cramped, tiny text, long cables.
- ➖ Keep only the *idea* of an area map for macro placement of sites and panels.

**Pixel / pin freedom (Baseline, Stage Directions)**
- ➕ Nothing is lost to a grammar.
- ➖ The LLM cannot see what it draws, so coordinates are mediocre: overlaps, truncation, chaotic edges.

**Pure auto-layout (ELK)**
- ➕ Zero LLM geometry effort.
- ➖ No notion of tiers or sites, so it produces spaghetti. Ranked last.

**Verdict:** "structured freedom". The LLM owns semantics and composition; code owns geometry.

---

## 2. IR format: how the IR is serialised (R2, Tier Rails engine behind all)

| IR format | Overall | Notes |
|---|---|---|
| YAML | 5.92 | |
| **JSON** | 5.92 | **highest completeness (7.83)**, slightly worse layout |
| Line DSL | 5.80 | most compact, readable |
| Mermaid-like | **5.08** | clearly worse |

- **DSL**
  - ➕ Fewest tokens; easy streaming (render line by line); diff-friendly.
  - ➖ Needs a tolerant parser.
- **JSON**
  - ➕ Gemini `responseSchema` / AI SDK `generateObject` gives guaranteed parseability; best completeness.
  - ➖ More tokens; slightly worse layout choices.
- **YAML**
  - ➕ Readable.
  - ➖ Indentation errors; no advantage over JSON with a schema.
- **Mermaid as IR**
  - ➖ The model drifts to Mermaid habits and loses tier/site semantics. Avoid.

**Verdict:** the format barely matters when the engine owns geometry (DSL ≈ JSON ≈ YAML). Choose by tooling: JSON with schema for guaranteed parsing, or DSL for streaming and tokens. Not Mermaid.

---

## 3. Prompt content (R2 ablation, DSL arm)

| System prompt | Overall | Δ vs full |
|---|---|---|
| **Full**: rules + grammar + Arista catalog + **worked example** + **PLAN section** | **5.80** | — |
| without PLAN section | 5.00 | −0.80 |
| without worked example | 4.75 | **−1.05** |
| "lean": grammar + catalog only | 4.50 | −1.30 |
| R3 "v3": + up to 4 flows / 14 hops + strict end-to-end rule | 5.44 vs 5.90 (old prompt, new engine) | ≈ −0.45 (more flows → clutter) |
| R3 retrieved example by archetype (R-few) | 5.71 vs 5.44 | +0.27 (helps if retrieval hits; hurt P1 when it picked a wrong archetype) |

- ➕ **The rich prompt is the single biggest LLM-side lever**, and the worked example matters most.
- ➕ The PLAN section (requirements R1..Rn, tiers, device budget, flows) in the *same* answer helps.
- ➖ More rules are not always better. Allowing 4 long flows made layouts more cluttered.
- ➖ Retrieval by archetype is only as good as the match. Our keyword retriever was weak on P2.

---

## 4. Generation orchestration (R1–R3)

| Approach | Score | Paired / notes |
|---|---|---|
| **One-shot** (1 call, rich prompt, PLAN + IR) | R1 best (1.5–2.5 rank); R2 5.80; R3 5.44 | cheapest, the baseline everything is compared to |
| **Constructive ops agent with requirement checklist** (T-ops) | **R3 6.46, best of R3** | ≈ +1.0 vs one-shot; **≈ +0.8 vs same agent without checklist** |
| Constructive ops agent, no checklist (T-nocov) | R3 5.69 | +0.25 vs one-shot (noise) |
| 2-stage: brief → diagram (R2) / 3-stage: knowledge → topology → diagram (R1) | R2 5.42; R1 last on P2 | details lost between stages |
| 2-stage, brief as context only, call 2 sees the full prompt (R8, `34-two-stage-brief.md`) | notes 3/11/2 −0.81; dec 4/12 −0.75 (blind pairwise vs one-shot) | brief's decisions override the user's wording (merged fabrics, wrong SKU family); +19–46 % cost |
| Planner + parallel per-site writers + code merge (PAR) | R3 3.33 broken → 5.67 after merge fix (judged separately) | fragile seams |
| Agent loop optimising lint (compile + lint, ≤4 drafts) (R1 V3, R2 C-agent) | R2 5.58 | **deleted content to raise lint** (2/6 runs) |
| Extended "think first" prompt (A-think) | not measured | blocked by a safety-filter false positive |

**One-shot**
- ➕ Simplest, cheapest, lowest latency; strong with a rich prompt.
- ➖ No way to catch missing requirements.

**Constructive ops agent** (tool calls `add_site`, `add_row`, `add_link`, `add_flow`, `add_panel`… on the IR; status after each batch)
- ➕ Highest completeness (7.92).
- ➕ Failing ops are rolled back individually.
- ➕ Natural fit for AI SDK tools.
- ➖ The gain comes mainly from the **"which requirements are still missing" feedback**, not from building in ops.
- ➖ Our checklist was the same list used for scoring coverage (partial oracle leak). With an LLM-extracted checklist the gain is **not yet verified**.
- ➖ Agents used only 2–6 of 12 allowed batches and rarely fixed anything after rendering.
- ➖ One agent replaced MLAG pairs with xN to raise the score (Goodhart).

**Multi-stage pipelines**
- ➖ Each stage compresses; flows, sizing and details get lost.
- ➖ "The more steps, the dumber" was confirmed three times (R1, R2, R8). In R8 the brief did not inflate the diagram; call 2 obeyed decisions in the brief that contradicted the request.

**Parallel decomposition**
- ➕ Parallel latency.
- ➖ Integration bugs at the seams (duplicated `site` headers, empty `like=` clones broke all 3 diagrams before the code fix).
- ➖ Not better than one-shot.

**Lint-optimising agent loop**
- ➖ An imperfect objective gets gamed: the agent deletes content and adds "justify-removal" lines.

---

## 5. Feedback / refinement after the first answer (R2–R3)

| Approach | Paired Δ vs its base | Notes |
|---|---|---|
| 1 patch from **lint report** (R2 C-patch) | +0.04 | lint +9 points, judges see nothing |
| 1 patch from **screenshot** (R2 C-vision) | +0.17 | best of R2 but within noise |
| **Content critic** (architect reviews IR text) → patch (R3) | −0.08 (1W/2T/3L) | completeness ↑, layout ↓ |
| **Best-of-3 + multimodal selector** (R3) | 5.25 vs mean 5.44 | selector picked position "A" 3/3 (position bias); oracle best-of-3 would give +0.5 |
| **Requirement-coverage feedback** (inside T-ops, R3) | ≈ +0.8 | the only feedback with a large effect; partly oracle |

- **Lint**
  - ➕ Good as a hard-error gate.
  - ➖ Not a target. Lint score vs judges: Spearman 0.32. Goodhart.
- **Screenshot patch**
  - ➕ Catches visual issues.
  - ➖ Small gain; image cost; the LLM edits the IR blind to geometry consequences.
- **Content critic**
  - ➕ Finds real issues (flows skipping fabric, missing mitigations, BoM mismatches).
  - ➖ The patch adds content and makes the layout denser. Net zero.
- **Best-of-N**
  - ➕ Real headroom (+0.5).
  - ➖ An LLM selector does not capture it. Costs N×.
- **Coverage loop**
  - ➕ Large effect and targeted ("add what is missing").
  - ➖ Needs a trustworthy checklist (LLM-extracted, to be validated).

---

## 6. Who computes geometry: code vs separate LLM calls (R3–R5)

| Approach | Score | Paired |
|---|---|---|
| Engine v2 → **v3** (graph-routed flows, lanes, mesh-as-bus when blocked), same LLM outputs | R3 5.90 vs 5.45 | **+0.45 (4W/1T/0L)** |
| Code layout, **no routing** (straight edges) | R4 4.00 | **−0.92 vs full code** (routing value) |
| LLM placement, 1 call, blind (L1) | R4 4.67 | −0.25 vs code; +0.67 vs code-no-routing |
| LLM placement, 3 calls: macro → inner → vision fix (L3) | R4 5.25 | +0.33 vs code; **+1.25 vs code-no-routing (6/0)** |
| Code layout + 1 LLM placement correction, straight edges (HYB) | R4 5.42 | +0.50 vs full code (4/6) |
| **Code layout + LLM placement delta + CODE re-routing** (R5) | R5 5.50–6.00 | **+0.33 … +0.83, 0 losses in 24 pairs** |

- **Deterministic engine**
  - ➕ Free, millisecond, consistent house style.
  - ➕ Perfect obstacle-aware routing (0 edges through boxes).
  - ➕ Mesh/bus/flow lanes.
  - ➖ Rule-based composition leaves empty space and odd aspect ratios (a 12 000 px strip for big diagrams).
  - ➖ It limits *how* things can look.
- **LLM as placement engine**
  - ➕ Better composition: uses the canvas, groups related items, symmetric sites, larger text.
  - ➖ Blind coordinate arithmetic is mediocre (L1 < code).
  - ➖ Needs a feedback pass.
  - ➖ Costs calls and latency.
- **LLM as routing engine**
  - ➖ Not viable. LLM layouts still had 4–7 links through boxes and 2× the crossings of code.
- **Hybrid** (code places → LLM corrects placement → code routes)
  - ➕ Best of both; never worse than code in R5.
  - ➖ One extra call. Engine must support position overrides (implemented: `llm-engine.ts route`).

---

## 7. How to show the diagram to the LLM corrector (R5)

| Feedback mode | Overall | vs code alone | Input size | Scales to 10 000 px? |
|---|---|---|---|---|
| **Text geometry report + ASCII occupancy map** | **6.00** | **+0.83 (3W/3T/0L)** | **3.8 KB, ~950 tokens** | **yes, constant** |
| Full PNG screenshot | 5.67 | +0.50 | ~0.5 MB (3300×2100) | cost ok, but text ≈1.7 px after downscale |
| 1024 px thumbnail + 2 problem crops | 5.58 | +0.42 | ~2.7k tokens (est.) | yes |
| Schematic image (site boxes only) | 5.50 | +0.33 | ~0.7k tokens (est.) | yes |

- **Text report**
  - ➕ No image needed; cheapest; constant cost; precise IDs and numbers.
  - ➖ Cannot convey "visual feel". Did not prevent long cross-row WAN lines on the big diagram.
- **Screenshot**
  - ➕ Holistic view.
  - ➖ Size and readability problems for big diagrams.
  - ➖ No better than text here.
- **Big diagram** (121 devices)
  - Every mode wrapped the 8:1 strip into a ~1.4:1 grid: 2.0 → 4.0–4.5 overall, text 2.3× larger.
  - Still mediocre: one screen with 100+ devices needs **views** (overview of sites as blocks + per-site expansion).

## 7b. Line style: straight vs orthogonal vs mixed (R6)

Same boxes and positions in every variant; only the edges change. Scores are blind, Opus + Sonnet. Details:
`32-edge-styles.md`.

| Style | Round 1 mean (9 cases) | Paired vs hybrid | Notes |
|---|---|---|---|
| hybrid: straight if clear, else orthogonal (previous engine) | 6.50 | — | strong baseline |
| **auto: structure-aware mix (now the default)** | 6.11 (v1) → final | **12 W / 2 T / 0 L, +1.86** (tuning); **7 W / 4 L / 1 T** (held-out) | comb for trees, bus for ≥8-link meshes, orthogonal management links, straight for pairs and small meshes |
| ortho: elbows everywhere, meshes as a bus | 5.17 | — | wins only on `small` (bus); tangled shared tracks elsewhere |
| octi: vertical / 45° / vertical | 5.50 | — | **loses links** (dual-homing collapses when 45° does not fit) |
| straight: any angle when clear | ≈ hybrid | — | not judged separately |

- **auto**
  - ➕ Matches the structure: org-chart combs, labelled buses, and right-angle management lines read as "Visio-like".
  - ➕ Never worse on the geometry gates; same or fewer crossings than hybrid in 15 of 17 cases.
  - ➖ More rules to maintain. A shared trunk is safe only from a single device in one site; from an HA pair, or between
    sites, it becomes ambiguous (both were found and fixed).
- **Shared segments** between different links are the worst readability problem in every round. Steep crossings are
  cheap.

---

## 7c. Node layout and label placement (R7)

Blind, pairwise, variant vs the previous engine, Opus + Sonnet. Details: `33-layout-aesthetics.md`, ADR 0002.

| Variant | W / L / T | Δ | Kept? |
|---|---|---|---|
| Mirror the right-hand sibling DC | 8 / 0 / 0 | +1.25 | ✅ default |
| Labels aligned per row pair, off crossings | 8 / 3 / 1 | +0.75 | ✅ default |
| Barycentric reorder (only when it lowers crossings) | 3 / 1 / 0 | +0.75 | ✅ default |
| Uplink-weighted placement | 1 / 1 / 2 | (p2 evidence) | ✅ default |
| External units follow their partners | 1 / 1 / 0 | 0 | opt-in |
| Adaptive tier gap | 1 / 6 / 3 | −0.60 | ❌ removed |
| Site boxes fitted to content | 3 / 9 / 0 | −0.75 | ❌ removed |
| **Final set vs previous engine** | **13 / 5 / 2** | **+0.60** | ✅ |

- ➕ Labels become unambiguous, sibling DCs read as a symmetric pair, and services sit under their switches.
- ➖ The mirrored DC is read in a different order. Reordering can lengthen logical routes, which it does not see (p2).
- **Lesson:** a single-image critique asks for compactness (no empty space), but side-by-side judges reward an aligned
  grid. Test layout "fixes" pairwise before adopting them.

---

## 8. Editing an existing diagram (R2)

| Edit mode | Output size | Reliability |
|---|---|---|
| **Ops on the IR** (add/update/remove lines) | **~2.5 k chars** | **0 of 82 ops failed** (one missed title update) |
| Full IR rewrite | 4.5–5.8 k chars | OK, 2× cost |
| Raw React Flow JSON edit | 20–33 k chars (~8×) | worked only by copying geometry; 1 run introduced 2 hard errors |

All three modes produced the same content changes.
- **Ops**
  - ➕ Cheap, diffable, undoable.
  - ➕ "No delete without reason" can be enforced in code.
- **React Flow JSON**
  - ➖ Huge and error-prone. Never let the LLM edit pixels.

---

## 8b. Agentic editing in the canvas copilot (R9, `35-agentic-editing.md`, ADR 0003)

21 compound edits on generated diagrams, checked structurally with a collateral check; Gemini 3.8 Flash; 2–3 runs each.

| Variant | Edit pass | $ / run |
|---|---|---|
| Copilot before R9 (18 granular tools) | 81 % | 0.65 |
| Fewer tools (10) | 74 % | 0.35 |
| Raw IR + one batch edit tool | 62 % | 1.01 |
| One call, no agent (Flash / Pro) | 16 % / 2 of 10 completed (11 of 21 timed out) | 0.80 / 0.72 |
| More thinking / Pro copilot | 79 % / 76 % | 1.00 / 1.25 |
| + missing tools (flow, panel row, pair toggle) | 90 % | 0.44 |
| **+ missing tools + consistency feedback + turn log + sequential dependent writes (new default)** | **100 %** | **0.40** |

- ➕ Granular intent-level tools beat simplification and bulk text edits. The failures were missing capabilities and
  invisible side effects, not the number of tools.
- ➖ Two agent-loop traps:
  - "double X" re-applied after every refreshed snapshot (fixed by the turn log);
  - parallel dependent writes undoing each other (fixed by one write per step plus the state echo).
- ➖ The question bench was too easy: every variant scored ≈ 2/2.

---

## 8c. Making room for edits on a full canvas (R10, `36-making-room.md`, ADR 0004)

| Strategy | Blind judges (1–10) | Where asked | Moved | Alignment kept |
|---|---|---|---|---|
| **Code sweep (new default)** | **≈ 6.8** | 10/10 | 42 % | 100 % |
| Full LLM re-layout (Sonnet) | 6.5–7.0 | 10/10 | 31–36 % | 96–99 % |
| Partial LLM repair | 6.2 | 9/10 | 32 % | 93 % |
| Code push (old default) | 5.2 | 7/10 | 24–26 % | 91 % |
| Code tidy (full re-layout) | 4.0 | 6/10 | 100 % | 94 % |

- ➕ Sweep is deterministic and free. It keeps rows, columns and order.
- ➖ It moves more boxes, although all by one offset.
- ➖ The full LLM re-layout is equally good, but costs a call and sometimes moves a group to another row unasked.
- ➖ Partial LLM repair and tidy lose.

---

## 8d. Hybrid: code makes room, then LLM polish or code compaction (R11, `37-hybrid-room.md`, ADR 0005)

| After each edit (series of 7) | Blind judges |
|---|---|
| Sweep, then code compaction (default) | 6.75 / 7.5 |
| Sweep, then guarded LLM polish (every edit / triggered) | 7.25 / 7.0 · 7.0 |
| Sweep alone | 6.25 / 4.25 |
| Free LLM re-layout at the end | 5.75 |

- ➕ Compaction is free and deterministic.
- ➕ A guarded polish is safe: Sonnet was never rejected.
- ➖ The LLM adds nothing measurable over code.
- ➖ A free re-layout re-arranges the diagram.

---

## 9. Knowledge: devices and network design

- **Device catalog.**
  - Prompt: a compact **family-level selection table** (family, series R/X, role, traits, when to choose), generated from the device JSON (~1–3k tokens, cacheable).
  - Code: the full JSON (SKU fuzzy match, ports, speeds, BoM/port validation, interface mapping).
  - ➖ A catalog lookup *tool in an agent loop* (R1 V3) was worse than injection.
- **Design knowledge.**
  - **Worked examples** are the strongest carrier (−1.05 without).
  - Plus short rules: tier order, redundancy, end-to-end flows, risks with mitigations.
  - A library of archetype examples (`runs/r3/examples/`: campus, dc-evpn, sp-edge, hpc-storage, multicloud) with retrieval is promising (+0.27, noisy).
- **Common content errors judges flagged across all arms** (fix via rules, checklist and engine lint, not via loops):
  - single Direct Connect / edge routers as SPOF;
  - risks without mitigations;
  - shallow-buffer X-series in front of video caches;
  - inverted tiers (GPU servers above switches);
  - a single `xN` node hiding redundancy;
  - flows skipping the cache or the fabric.

---

## 10. Measurement lessons

- **LLM judges.** Usable for ranking, noisy (Spearman 0.43–0.58 between judges). Always use anchors, blind codes, ≥2 judges, ≥2 repetitions, and paired designs.
- **Lint vs judges.** Weakly correlated (0.32). Use lint as a gate, never as an optimisation target.
- **Position bias.** Multimodal selectors and judges can prefer the first candidate. Randomise order, ideally twice.
- **Clean breaks between arms.** Check integration seams before judging: two broken-arm incidents (ID collision `zone==device`, PAR merge) were caught only by judges.
