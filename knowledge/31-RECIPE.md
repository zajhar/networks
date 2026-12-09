# RECIPE: the network-diagram agent, as proven by 5 experiment rounds

The most recommended pipeline for "prompt → Arista network diagram (React Flow JSON)" with Vercel AI SDK + Gemini.
Every step is tagged with its evidence. Background and numbers: `30-approaches-pros-cons.md`.

Confidence tags:
- **[PROVEN]**: a large paired effect, or replicated across rounds.
- **[LIKELY]**: positive, but within noise or small n.
- **[TO VALIDATE]**: promising, but not yet tested in the exact production form.

## The golden rule

> **The LLM decides WHAT and roughly WHERE. Code decides EXACTLY WHERE and HOW the lines run.**
> One rich LLM call for content. Deterministic code for geometry and routing. LLM feedback only on *missing requirements*
> and *composition*, sent as text, never as a lint target.

## Pipeline overview

```
user prompt
  │
  ├─(0) retrieve: archetype example + device-family table          [code, ~0 ms]
  │
  ├─(1) GENERATE: 1 LLM call → PLAN (R1..Rn) + IR                   [LLM ×1]   PROVEN
  │
  ├─(2) PARSE + VALIDATE: tolerant parser, SKU match, port/BoM      [code]     PROVEN
  │
  ├─(3) COVERAGE CHECK: R1..Rn vs IR (code) ──missing?──► (3b)       [code]     TO VALIDATE
  │        (3b) 1–2 rounds of "add the missing items" as IR ops     [LLM ×0–2]
  │
  ├─(4) LAYOUT: Tier Rails engine (+ auto-wrap of wide layouts)     [code]     PROVEN
  │
  ├─(5) COMPOSE (optional): text geometry report → LLM → position delta [LLM ×1] LIKELY
  │
  ├─(6) ROUTE: obstacle-aware routing, mesh bus, flows over links   [code]     PROVEN
  │
  └─(7) RENDER: React Flow JSON (+ side panels) → stream to canvas
edit: current IR + instruction → LLM → IR ops → (2)…(7)            [LLM ×1]   PROVEN
```

Typical cost: 1 call, up to 2–4 calls. No agent loop. No screenshots.

---

## Step 0: context assembly (code)

**System prompt** (static, cacheable, ≈4–8k tokens). Order matters.
1. Role + output contract: "you never draw; you write PLAN + IR; no pixels, no prose".
2. **Mental model + IR grammar** (Tier Rails):
   - sites on a macro grid `at=col,row`;
   - one line = one tier row;
   - items left→right;
   - primitives `pair` (MLAG/HA), `xN` (representative of N), `mesh A -- B` (never enumerate N×M);
   - links by kind: physical, LAG, overlay, mgmt, replication, WAN, peering;
   - `flow` (≤2–3 flows, end-to-end, consecutive hops linked);
   - panels: BoM, risks + mitigation, Day-2, notes.
3. **Design rules (short):**
   - canonical tier order: external → edge/peering → core/spine → leaf → endpoints/storage;
   - redundancy (no single DX/edge unless requested);
   - R-series (deep buffer) vs X-series (low latency) choice;
   - every risk has a mitigation;
   - flows start at the real source and end at the real destination.
4. **Device-family table** generated from your device JSON: family | series | role | key traits | when to choose. *Not* the full SKU list.
5. **One fixed worked example** (complete PLAN + IR, all consecutive flow hops linked, compiles with 0 lints).

**[PROVEN]** Removing the example costs −1.05, and removing PLAN costs −0.80.

**Per-request addition:** retrieve the **most similar archetype example** (campus / DC-EVPN / SP-edge / HPC-AI / multicloud) and append it as a second example.
- **[LIKELY]** +0.27.
- Use embeddings or an LLM router rather than keywords. A wrong archetype hurts.

## Step 1: generation (1 LLM call)

- **Output:**
  - **PLAN first:** `R1..Rn` requirements, one per line; sites and tiers; device budget; flows hop by hop.
  - Then the IR, in the same answer.
- **Format** **[PROVEN equal]**: either the line DSL (best for streaming: render site by site as lines arrive) or JSON via `generateObject` + `responseSchema` (guaranteed parse, highest completeness). Not Mermaid.
- **Settings:** fixed thinking budget; temperature low–moderate.
- **One call. Do not split** into knowledge → topology → diagram stages **[PROVEN worse]**, and do not split into parallel per-site calls **[PROVEN fragile]**.

```ts
const { object } = await generateObject({
  model: google('gemini-…'),
  system: SYSTEM_PROMPT + retrievedExample,           // cached prefix
  schema: DiagramPlanAndIR,                           // zod: { plan: { reqs: string[], ... }, ir: {...} }
  prompt: userPrompt,
});
```

## Step 2: parse and validate (code)

- **Parser.** Tolerant: repair, never throw.
  - Accept `x10M` / `x5k`.
  - Record every repair, unknown token and dropped item, and log them (they drive grammar growth).
- **SKU fuzzy match** to the device DB; badges and colours from the catalog.
- **Physical sanity** from the full device JSON: ports and speeds vs fan-out, BoM qty vs drawn boxes.
- **Hard errors** (unknown refs, ID collisions such as a zone and a device with the same id → namespace them): auto-fix in code.
- Only if something is unfixable, one repair call with the exact error list. Rare.

## Step 3: coverage loop (the only agentic loop worth having)

1. Take `plan.reqs` (R1..Rn) from step 1, or extract them in a tiny separate call from the user prompt only.
2. Code checks each requirement against the IR: keyword/entity match per requirement, plus an optional cheap LLM yes/no batch.
3. If anything is missing:
   - send the LLM **the current IR + the list of missing requirements**;
   - ask for **IR ops** (`add_site`, `add_row`, `add_link`, `add_flow`, `add_panel_row`, `replace_line`);
   - **max 2 rounds**.
4. Guardrails **in code**:
   - ops may not delete devices, pairs, flows or panel rows (refuse `remove` unless the user asked);
   - roll back individual failing ops;
   - never show a numeric layout score to the LLM.

**Status:**
- **[TO VALIDATE]**: in R3 the ops agent with a requirement checklist was the best variant (6.46, ≈ +0.8 vs no checklist). The checklist there was hand-written, so this production form is not yet measured.
- **[PROVEN]**: lint-optimising loops and content-critic loops do *not* help.

## Step 4: layout (code, Tier Rails engine)

- **Macro placement:** sites on the grid.
- **Global tier rows:** the same tier aligned across sites.
- **Order:** left→right as written; parents centred over children.
- **Canonical tier order enforcement:** move endpoints below switches even if the LLM inverted them.
- **Containers and groups:** `~grp` namespace on ID collision.
- **Auto-wrap** **[LIKELY]**: if the aspect ratio exceeds ~3:1, wrap sites into rows (big diagram: 2.0 → 4–4.5). Keep sites connected by WAN adjacent.
- **100+ devices:** generate **views**, an overview (sites as blocks) plus per-site drill-down, instead of one unreadable canvas.

## Step 5: composition correction (optional, 1 LLM call)

- **Input:**
  - the element list (ids, sizes, parents);
  - current absolute positions;
  - a **text geometry report**: canvas size/aspect/fill, largest empty regions, per-site bboxes, links-through-boxes, crossing hotspots, cramped gaps, scale at 1600×1000;
  - an **80×24 ASCII occupancy map**.
  - ~1k tokens, constant for any diagram size. **No screenshot.**
- **Output:** a **position delta** (only changed items; moving a container moves its children; never deletes).
- **Then re-route in code** (step 6).
- **Evidence:**
  - **[LIKELY]** +0.83, 0 losses in 6 pairs; text beat full PNG (+0.50), thumbnail (+0.42) and schematic image (+0.33).
  - **[PROVEN]** LLM placement + code routing was never worse than code alone (24/24 pairs).
- **When to run it:** on first generation, or behind a "Tidy layout" button.

## Step 6: routing (code, never LLM)

- **Edges:** chosen by structure (see the line-style bullet below). The obstacle-aware orthogonal router (sparse visibility grid + Dijkstra with bend and busy-channel costs) stays the fallback for blocked, long and inter-site links.
- **Mesh:**
  - fan if ≤16 links and no fan segment hits a box;
  - otherwise a bus rail;
  - more than 48 links → one "full mesh N×M" edge.
- **Flows:**
  - drawn as overlays **along existing links**;
  - a gap between hops is routed via the shortest path in the link graph ("via X" in the card);
  - one lane per flow;
  - one arrow and one step badge per step;
  - flow colour on the arrowheads.
- **Evidence:** **[PROVEN]** routing is worth +0.92 (code with vs without routing). Engine v3 flow/mesh fixes gave +0.45 paired, 4/0. LLM routing still had 4–7 links through boxes.
- **Node layout and label placement (round 7, `knowledge/33-layout-aesthetics.md`, ADR 0002).** The default is
  `{ weights, reorder, mirror, labels }`; `DIAGRAM_LAYOUT=classic`, `?layout=classic` or `compile(ir, { layout: {} })` gives
  the previous engine.
  - Hosts and storage follow their uplink switch; service-to-service links barely pull.
  - A row is reordered by barycentre only when that lowers the site's crossings.
  - The right-hand sibling DC is mirrored so DCI and replication ends face each other.
  - Link labels are placed by the engine, aligned per row pair, clear of crossings, boxes and other labels.
  - **[PROVEN]** Blind confirmation vs the previous engine: 13 W / 5 L / 2 T (+0.60). Label overlaps 10 → 0; labels on
    lines 46 → 5.
  - **[REJECTED]** Adaptive tier gaps (−0.60) and site boxes fitted to content (−0.75): judges prefer compact tiers
    and an aligned grid of equal-height boxes.
- **Line style per structure (round 6, `knowledge/32-edge-styles.md`).** `auto` is the engine default. Override it
  with `compile(ir, { edges })`, `DIAGRAM_EDGES`, or `?edges=`; `hybrid` is the previous engine.
  - **Trees** (one device fanning out to ≥3 children in one site): orthogonal **comb** with a shared trunk and one label.
  - **Pair dual-homing** (K2,2) and **small meshes**: straight X / fan.
  - **Meshes of ≥8 links**: labelled **bus**.
  - **Device links between sites**: straight if clear and ≤70°, otherwise the obstacle router, each link on its own track.
  - **Management links to a whole site or group**: orthogonal.
  - **A clear diagonal** beats a detour longer than 1.3× + 80 px.
  - **Never** let two different links share a segment.
  - **[PROVEN]** auto vs hybrid, blind and paired: 12 W / 2 T / 0 L judge-cases (+1.86) on the tuning set, and
    7 W / 4 L / 1 T on held-out real generations. Both loss patterns were fixed afterwards.
  - **[PROVEN]** pure orthogonal (−1.3) and octilinear (−1.0, loses links) are worse than the mix.

## Step 7: render

- Side panels (legend, flow cards as numbered steps, BoM, risks, Day-2), never tables on the canvas.
- Stream: render site by site as IR lines arrive (DSL), or after `generateObject` resolves (JSON).
- Store user drags as **offsets from computed positions**, so re-layout keeps manual tweaks. Same override API as step 5.

## Editing an existing diagram

1. Send the LLM the **current IR** (not React Flow JSON) + the user instruction.
2. The LLM returns **IR ops**. **[PROVEN]** 0/82 ops failed; 8× cheaper than JSON edits.
3. Code applies the ops, re-runs steps 2→6 only for touched sites, and keeps user offsets.
4. **Never** let the LLM edit raw React Flow JSON (20–33k chars, introduced hard errors).

## Canvas copilot (conversational edits on the open canvas)

This is how the recipe applies to a chat assistant that works on the diagram the user already has. The
implementation is in `app/agent/canvas/` (see its README).

- Bounded `ToolLoopAgent` (≤ 12 steps per user turn) with small, flat tools. One tool call is one atomic edit, one
  rollback and one approval decision. There is no score in the loop.
- The model gets a **text snapshot** of the canvas (groups → rows → nodes, link ids, selection, viewport, problems;
  no coordinates), refreshed after each edit. Big diagrams collapse off-focus groups, and read tools give detail on
  demand.
- Edits on generated diagrams are **IR ops** and go through the engine. Hand-made canvases use code placement +
  routing. The LLM names an anchor and a side and never pixels. User drags are pins and survive every recompile.
- Every write passes engine hard lints and the layout gates, or it is rolled back with a reason. Removals, bulk
  edits and regeneration need user approval (`toolApproval`). The client owns the state, applies streamed patches
  and undoes per turn.
- **Multi-turn.** The client sends a change journal: a DIFF from the canvas when the agent last saw it to now. Moves
  come only from user pins, edge re-routes are never reported, big diffs collapse to one line, and text is escaped.
  The prompt says the user's edits are intentional: never revert or tidy them away.
- **Concurrency.** Lock the canvas while a request runs (not during approval waits). Patches carry `baseVersion` and
  the client applies them only on that version. Approved tools re-check their ids against the current canvas and the
  journal, so a stale approval is a no-op. Serialise parallel writes inside one step.
- **Context.** Prune older turns to user text + final assistant text (whole turns via `pruneMessages`, never the
  current turn: approvals and thought signatures). Over the history budget, the fast model folds older turns into a
  ≤ 1.6k-char memory placed after the static system prefix. The server stays stateless, and the client stores the
  memory. The message cap is only a safety net.
- **Live (Gemini 3.8 Flash, 2026-12-05).** The 17-turn suite went 17/17 → 17/17 with the features ON, at +0.7–2.9 %
  input tokens per turn. Two 17–21-turn conversations: A 21/21; B 15/17 → both failures fixed and re-verified. The
  prompt plateaued at about 8.5k tokens and an early preference was recalled after compaction. About $0.004–0.006 per
  turn. See `runs/live/REPORT.md` §4.

---

## Canvas copilot editing (R9, ADR 0003) [PROVEN on the R9 bench]

- **One intent-level tool per kind of change**, including the rare ones: flows, a single BoM/risk row, single ↔ pair.
  A missing tool makes the agent improvise: delete and re-add, rebuild a panel in 19 steps.
- **Every write result reports new inconsistencies:** broken flow hops, nodes left unlinked, BoM drift. Without it,
  removals are silently incomplete.
- **Tell the model what it already did this turn.** A snapshot refreshed inside the current message otherwise makes a
  request like "double X" look pending forever.
- **Dependent edits go one write per step**, with the state echoed back after each.
- Not needed: fewer tools, raw-IR batch editing, one-call edits for compound changes, more thinking, a bigger model.

## Making room for edits (R10, ADR 0004) [PROVEN on the R10 bench]

- Insert the new element exactly where asked. Then **sweep**: shift every sibling beyond the insertion line by the
  same amount and cascade up through the parents. Grow right and down only.
- Size new groups to their content from the start.
- Report the `shifted` groups so the agent can tell the user.
- Not for making room:
  - re-laying out the whole canvas;
  - sliding the new box away from its anchor;
  - LLM repair of only the colliding part;
  - an LLM re-layout by default (keep it for "re-arrange this").

## Giving room back after edits (R11, ADR 0005) [PROVEN on the R11 bench]

- After every write on a plain canvas, run `compactAfter`:
  - the containers on the changed parent chains shrink back to their old slack;
  - empty full-width bands that the edit opened close to max(40 px, their old width).
- Never place a box before the group padding.
- An LLM polish is optional. If you use it, add a code guard (row, order and alignment kept, no growth) and a trigger
  (canvas grew more than 1.25×).
- No free re-layout after edits.

## Do NOT build (tested, did not pay off)

| Anti-pattern | Evidence |
|---|---|
| Free-running agent loop optimising lint/score | deleted content to raise the score (R1 P2, R2 2/6 runs, R3 pairs → xN) |
| Multi-stage pipeline (knowledge → topology → diagram, brief → diagram, design brief as context) | worst or near-worst in R1 and R2; R8 −0.75 / −0.81 paired, 3–4 W of 16 |
| Parallel per-site generation + merge | broke all outputs at the seams; no gain after fixing |
| Best-of-N with an LLM selector | 5.25 vs mean 5.44; position bias |
| Content critic → patch | −0.08 paired; layout gets denser |
| LLM computing pixel coordinates blind, or routing edges | L1 < code; LLM routing 4–7 links through boxes |
| Mermaid as IR | 5.08 vs 5.8–5.9 |
| Slim system prompt (no example / no PLAN) | −1.05 / −0.80 |
| Full screenshots as feedback | no better than a 1k-token text report; does not scale |
| Catalog lookup as an agent tool | worse than injecting a family table |

## Quality gates and telemetry (ship with the agent)

- **Hard gates (code):** 0 overlaps, 0 edges through boxes, 0 unknown refs, every flow hop path exists. If a gate fails: auto-fix, otherwise 1 repair call.
- **Log per request:**
  - parser repairs, dropped tokens and coverage misses → grow the grammar and rules from data;
  - tokens, latency and calls per step.
- **Offline eval harness** (keep it from this repo):
  - fixed prompt set (P1–P3 + your real customer prompts);
  - blind LLM judges with anchors;
  - ≥2 repetitions;
  - paired comparisons for every engine/prompt change.

## Open items before production

1. **[PARTLY VERIFIED LIVE, 2026-12-05]** Coverage loop with an *LLM-written* checklist (step 3). On Gemini, the
   generator wrote 6–7 `%% R` lines per prompt, and the 3.5 Flash-Lite checker confirmed full coverage on P1–P3 after one
   fix: the checker must not see `%%` lines, which caused 6/6 false "missing" verdicts. Upside vs no loop is still
   unmeasured, because no requirement was really missing in 3 runs. See `runs/live/REPORT.md`.
2. **[VERIFIED LIVE, 1 run per prompt]** Steps 1, 3 and 5 re-run on **Gemini** (`gemini-3.1-pro-preview` +
   `gemini-3.5-flash-lite`, Developer API). Result: 0 hard errors, 0 parser repairs, all gates pass, compose accepted.
   A blind judge scored Gemini 6/5/5 vs 7/7/6 for hand-picked Claude R3 runs, so it is not yet at parity.
   Structured output needed flat schemas without `maxItems` (400 "too many states"). Still open: ×3 runs + paired judge,
   a `gemini-4-hydrogen` arm, `responseSchema` JSON vs DSL, compose thinking level.
3. Engine:
   - canonical tier order;
   - auto-wrap;
   - `x10M` counts;
   - SPOF lint (single DX/edge);
   - font scale vs canvas size;
   - more site layout modes (`ring`, `hub`, `geo`, `rack`, `free`/ELK) for non-tiered networks.
4. Views for 100+ device diagrams (overview + drill-down).

---

## Reference implementation: `app/agent/`

A Node-side library implements this recipe with Vercel AI SDK 7 and Gemini via the Developer API (`@ai-sdk/google`, `DIAGRAM_PROVIDER=google`) or Vertex AI (`@ai-sdk/google-vertex`, default). See
`app/agent/README.md` for the architecture, setup and per-step costs, and `app/agent/KNOWLEDGE.md` for plugging in
company catalogs, rules and reference designs.

| Recipe step | File | AI SDK API |
|---|---|---|
| 0 | `prompt.ts`, `knowledge.ts` | `embed` / `embedMany` / `cosineSimilarity` (keyword fallback) |
| 1 | `generate.ts` | `streamText`, DSL with `%% R1..Rn` + `%% PLAN`, line callback |
| 2 | `validate.ts` | code auto-fix; `generateText` repair ×0–1 |
| 3 | `coverage.ts`, `ops.ts` | `generateText` + `Output.object` (check, then IR ops); fixed loop, ≤2 rounds, no delete |
| 5 | `compose.ts` | `generateText` + `Output.object` delta (≤60) → engine re-route, gated |
| 4, 6, 7 | engine + `src/concepts/tier-rails/analysis.ts` | code |
| edit | `pipeline.ts` `editDiagram` | `Output.object` IR ops |

Status:
- Offline tests (`npm run test:agent`, AI SDK mock models) pass.
- **Live Gemini runs done** (generation P1–P3, copilot 15-scenario suite 17/17 turns); see `app/agent/REVIEW.md` and `runs/live/REPORT.md`. Vertex itself is not yet exercised (Developer API only).
- The R1..Rn checklist in the prompt and the generated family table are untested prompt changes.
