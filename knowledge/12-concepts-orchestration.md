# 12 - Orchestration concepts: one-shot vs staged pipeline vs agent loop

Lens: **orchestration**, meaning how many LLM calls there are, what each call sees, and who decides the next step. The IR, layout engine and visual rules are treated as fixed. They come from the IR, layout and design concept docs and from `01`-`05`. This doc defines three orchestration variants (V1, V2, V3) that run against **the same diagram IR and the same engine**, so a head-to-head comparison measures orchestration and nothing else. It also defines the experiment protocol we run now, with Claude Sonnet subagents standing in for Gemini.

Read with `00-brief.md`. Evidence references point to `01`-`05`.

---

## 0. TL;DR

- **V1, one-shot:** one call with a big cached master prompt. Output is `§PLAN`, then `§DSL`. A deterministic engine produces the diagram. This is the owner's current prior and the cheapest option, and it matches most of the evidence (`04` §1.2: multi-turn costs -39%, context rot, field-order chain of thought).
- **V2, staged rigid pipeline:** three fresh calls, `Brief -> Topology -> Layout`. Each stage sees **only** its own specialist prompt plus the previous stage's compact, typed artifact. It never sees chat history. Deterministic gates run between stages. It tests whether specialisation and smaller prompts beat one big prompt. The main risk is losing requirements in the hand-offs, so requirement IDs travel through every stage.
- **V3, agent loop:** one `ToolLoopAgent` with `catalog`, `compile`, `lint` and `submit` tools, at most 12 steps and at most 4 compiles. `prepareStep` prunes superseded tool output. It tests whether machine feedback (lint) is worth the extra steps and the "fetch knowledge by tool" pattern the owner distrusts.
- The variants **conflate two hypotheses**: H-knowledge (inline vs fetched) and H-feedback (no loop vs a loop). Two cheap ablations separate them: V1r (one-shot plus one lint-driven patch) and V3i (agent loop with the catalog inline).
- **Experiment:** 2 prompts x 3 variants x 3 replicates = 18 runs, plus the optional ablations. Every "LLM call" is a fresh Sonnet subagent that sees only its prompt files. V3 drives a real CLI (`scripts/orch-cli.ts`). Metrics come from the AppDiagram and the lint, plus a blind LLM judge on screenshots that uses the P1 and P2 checklists in §6.
- **Decision rule, fixed in advance:** V1 wins unless another variant beats it by ≥ 10% on the composite Q score in at least 2 of 3 replicates per prompt. V1 is roughly 2-5x cheaper and faster.

---

## 1. Minimal IR interface (what orchestration needs from the IR and engine)

Orchestration needs only four functions and one text format. Whatever IR concept wins (NetPlan JSON, line DSL, nested containers) must provide them. Using a text DSL is deliberate: per `04` §1.3, JSON wrapping hurts reasoning, the output can be streamed line by line, and Gemini schema limits don't apply.

```ts
// src/orchestration/engine.ts : adapter over the chosen IR concept (e.g. src/concepts/<irId>/index.ts)
export interface Diagnostic { sev: 'error' | 'warn'; line?: number; id?: string; code: string; msg: string; fix?: string }
export interface ParseResult { ir: DiagramIR; diags: Diagnostic[] }            // forgiving: unknown attrs dropped+reported
export interface LintReport {
  score: number;                       // 0..100, higher = better (weights in §5.1)
  counts: { overlaps: number; crossings: number; edgeThroughNode: number; containment: number;
            labelTooLong: number; tierViolations: number; unknownSku: number; danglingEdges: number };
  findings: Diagnostic[];              // keyed by id/line, max 15, sorted by severity, each with a 1-line fix hint
}
export interface Engine {
  parse(dsl: string): ParseResult;                         // DSL -> IR (+ SKU fuzzy match against catalog)
  layout(ir: DiagramIR): Promise<AppDiagram>;              // IR -> React Flow JSON (deterministic, no LLM)
  lint(ir: DiagramIR, d: AppDiagram): LintReport;          // geometric + semantic lints (05 §2 E/W rules)
  catalog(q: { text?: string; role?: string; series?: 'R' | 'X' }): CatalogDevice[]; // over src/catalog/arista.ts
}
```

`DiagramIR` must at least carry the following. Orchestration reads only these fields.
- `meta.title`
- `layout.template` (e.g. `tiered-tb`, `split-plane-lr`, `multi-site`)
- `zones[]` and `groups[]`, with `parent` ids
- `nodes[]` with `{id, label, sku?, role, zone/group, tier, order, count?, tone?}`
- `edges[]` with `{from, to, kind, label?}` and `meshes[]` (group-to-group bundle)
- `flows[]` with `{id, title, hops: nodeId[]}`
- `panels[]` (`bom` | `risks` | `notes`, rendered as note nodes outside the topology)
- `reqs[]`, the requirement IDs a block claims to satisfy (`req=R3,R7`). The engine ignores this field. It exists for coverage tracking (§2.2).

For illustration only, the DSL is whatever the IR concept defines. The shape assumed in this doc is:

```
title "Netflix OC split-plane on Arista"
layout split-plane-lr
zone ext   "Internet / IXP / Transit"  tier=0
zone edge  "Peering edge"              tier=1 tone=amber
zone aws   "AWS control plane"         side=right tone=teal
node ixp  "IXP route servers" icon=internet in=ext
node pe   "Peering router"  sku=7800R3 role=peering-edge in=edge count=2 req=R2,R8
link ixp -> pe kind=peering label="eBGP + RPKI"
mesh spines <-> oca-leaves label="eBGP L3LS, 2x400G/leaf"
flow f1 "AWS request -> OCA stream -> ISP": aws-api > dx > core > oca > pe > isp
panel bom   | Role | Model | Qty |
panel risks "1. ..." "2. ..." "3. ..."
```

---

## 2. The three variants

All three share one **knowledge pack**, written once and reused word for word, so content differences don't confound the comparison:

| Block | ~tokens | V1 | V2 | V3 |
|---|---|---|---|---|
| K1 Role: network architect + diagram author | 150 | yes | all stages | yes |
| K2 Arista design knowledge (R vs X rules, role->platform, protocols, Day-2 stack) | 1.5k | yes | A | yes |
| K3 Catalog table (`catalogBrief()`) | 0.6k (mock), 5-20k (real DB) | inline | A (inline) | **tool only** |
| K4 DSL grammar + attribute vocabulary | 1.5k | yes | B (topology subset), C (full) | yes |
| K5 Diagram rules (budgets, collapse, tiers, flows as overlays, panels, label length) | 1k | yes | B (budgets), C (layout) | yes |
| K6 Layout templates + one gold example per template | 2-4k | yes | C | yes |
| K7 Common mistakes list | 0.4k | yes | split per stage | yes |

### 2.1 V1: one-shot ("plan section + DSL")

**Calls:** 1 (an optional single retry if the output is unparseable, same rule for every variant).

**Prompt outline (`orchestration/v1/PROMPT.md`):**
1. K1 role.
2. Task contract: "Output exactly two sections. `§PLAN` comes first: 8-15 bullets. `§DSL`: the diagram. Nothing else."
3. `§PLAN` must contain, in this order:
   - (a) **requirements checklist** extracted from the prompt as `R1..Rn` (one line each, ≤ 12 words)
   - (b) template choice plus a one-line reason
   - (c) zones/tiers in reading order
   - (d) a node budget (≤ 25 devices) and what gets collapsed
   - (e) the flows as hop lists
   - (f) what goes to panels rather than onto the canvas

   This is field-order chain of thought (`04` §1.2) and also produces the requirement IDs used for coverage.
4. K2, K3, K4, K5, K6, K7.
5. "Each DSL block that satisfies a requirement carries `req=`. Every `R*` must appear at least once."

**Data flow:** `user prompt -> [LLM] -> §PLAN + §DSL -> parse -> layout -> lint (logged only) -> AppDiagram`.

**Expected failure modes:**
- One long output means late sections get thin. Panels and the risks list are truncated or generic. With Gemini there is the MAX_TOKENS and repetition-loop risk (`04` §1.4).
- Layout decisions such as tier and order are made while the model's attention is on domain content, so order within a tier is careless and crossings follow.
- The plan is coherent but the DSL contradicts it (the plan says "collapse OCAs x N", the DSL lists 8 OCA nodes).
- With no feedback, a single bad edge set (S x L full mesh) can't be noticed.

**Cost and latency (Gemini estimate):**
- Input: about 8-15k tokens of cached static prefix plus about 0.5k of prompt.
- Output: about 3-6k tokens plus thinking.
- 1 round trip, roughly 30-90 s. Cost index **1.0**.

**AI SDK 7 implementation (names verified against installed `ai@7.1`: `instructions` replaces the deprecated `system`; `isStepCount` is aliased as `stepCountIs`):**

```ts
import { streamText } from 'ai';
import { google } from '@ai-sdk/google';

const res = streamText({
  model: google(GEMINI_MODEL),
  instructions: V1_PROMPT,                 // static => implicit cache (>=4096-token prefix); no timestamps in it
  prompt: userPrompt,
  maxOutputTokens: 16_000,
  providerOptions: { google: { thinkingConfig: { thinkingLevel: 'high' } } }, // fixed level (changing it busts cache)
});
const parser = engine.streamingParser();     // feeds completed DSL lines -> provisional canvas updates
for await (const chunk of res.textStream) parser.push(chunk);
const { ir, diags } = parser.end();
if (res.finishReason === 'length' || diags.some(d => d.sev === 'error' && d.code === 'UNPARSEABLE'))
  /* one retry, same input + "previous attempt failed: <diag summary>" */;
const diagram = await engine.layout(ir);
```

**Ablation V1r (one-shot plus one bounded patch):**
- If `lint.score < 70` or the coverage check finds a missing `R*`, make **one** extra call.
- Input: `V1r_PATCH.md` (K4 + K5 + an op grammar), the current DSL, and the lint findings plus the missing requirement ids. **No history and no original reasoning.**
- Output: an ops list (`move X tier=2 order=1`, `collapse a,b,c as "OCA x8"`, `add-link`, `set-template`), which is applied, then re-layout.
- **Revert if the score gets worse** (`02` §5).

### 2.2 V2: staged rigid pipeline (Brief -> Topology -> Layout)

**Calls:** 3, always in this order, with no branching. A stage may be retried once only if its gate fails hard.

**Principle: stage outputs are artifacts, not conversation.** Each stage is a fresh call with its own `instructions`, and its `prompt` contains only the artifacts listed below. Context never accumulates. Every artifact is ≤ 2.5k tokens, typed, and diffable. That is why V2 should not "rot" the way a chat or agent loop does (`04` §1.2). The price is the hand-off loss ("telephone game"). Requirement IDs are minted in stage A and must survive to stage C, and coverage is checked by code at every gate.

| Stage | `instructions` | `prompt` (inputs) | Output artifact | Gate (deterministic, by the orchestrator) |
|---|---|---|---|---|
| **A. Design brief** (knowledge / architecture) | K1 + K2 + K3 + brief format. "You are not drawing anything." | user prompt | **`brief.md`** with fixed headings (≤ 1.8k tokens): `## Requirements` R1..Rn; `## Sites & tiers`; `## Roles -> platform` (role, SKU, one-line why, qty); `## Links` (kind, speed, LAG); `## Protocols & Day-2`; `## Flows` (hop lists by role); `## Panels` (BoM rows, 3 risks plus mitigation, notes ≤ 5 bullets). | Headings present. Every SKU resolves in the catalog (otherwise a diag). R-count ≥ 5. Exactly 3 risks. |
| **B. Simplified topology** (semantic graph, no layout) | K1 + topology subset of K4 (nodes, groups, links, meshes, flows, panels, **no** zone/tier/order/template attributes) + K5 budgets + K7 | `brief.md` + the **original user prompt** (≈ 400 tokens, kept as ground truth against telephone loss) | **`topology.dsl`**: nodes with `role`, `sku`, `count`, `group`; links/meshes; flows as node-id hops; panels; `req=` tags | Parses with no errors. ≤ 25 device nodes. Every `R*` from the brief is tagged at least once (otherwise the gate lists the missing ones and the stage gets one retry). All flow hops exist. |
| **C. Pretty diagram / layout** | K1 + full K4 + K5 layout rules + K6 templates and gold examples + K7 | `topology.dsl` + `brief.md#Requirements` only | **`final.dsl`**: the same graph plus `layout template`, `zone`, `tier`, `order`, `tone`, `emphasis`, hints | **Semantic freeze diff:** the node, edge and flow sets must equal those of `topology.dsl`, except for explicit `collapse` / `bundle` statements, which are allowed and logged. Violations are **auto-reverted** in code: added nodes are dropped and removed ones are re-added with default placement. Then parse, layout and lint. |

**Why this split.**
- A holds the *domain* reasoning (R vs X, protocols), which the owner cares about most.
- B is the "simplified topology" the owner described.
- C is pure layout, using a prompt that contains only layout knowledge, so attention isn't split between domain and geometry. That attention split is the V1 failure mode V2 is meant to fix.
- Making C semantics-frozen prevents the "compiler re-interprets intent" problem (`01` §5) from reappearing as "layout stage re-interprets topology".

**Expected failure modes:**
- **Telephone loss.** A nuance in the prompt ("optional studio fabric", "direct straight connections") is lost in A and never comes back. Mitigations: B also gets the raw prompt, and the requirement ids.
- **Layout-blind topology.** B produces a graph that C cannot lay out well, for example many cross-zone edges or a 4 x 12 mesh. C can only collapse or bundle, not restructure, so quality is capped by B.
- **Over-specified brief.** A writes 40 requirements, and B tries to draw all of them.
- **Inconsistent naming between stages.** Mitigation: the gate fuzzy-maps names, and ids are minted in B.
- **Latency.** About 3x, all sequential, with no streaming of the final picture until C starts. Stage C can stream onto a provisional canvas from B's output.

**Cost and latency:**
- Per call: A about 4k in / 1.5k out, B about 5k in / 2.5k out, C about 8k in / 3.5k out, each with thinking.
- Total about 17k in / 7.5k out plus 3 x thinking. Cost index **about 1.6-2.2**, latency **about 2.5-3x**.
- Each stage's `instructions` is static, so all three cache.

**AI SDK 7 implementation:**

```ts
import { generateText, streamText, Output } from 'ai';
import { z } from 'zod';
const call = (instructions: string, prompt: string, level: 'medium' | 'high') =>
  generateText({ model: google(GEMINI_MODEL), instructions, prompt, maxOutputTokens: 8_000,
                 providerOptions: { google: { thinkingConfig: { thinkingLevel: level } } } });

// A: brief as markdown with fixed headings (prose-friendly; Let Me Speak Freely). Alternative: Output.object with a FLAT
// schema { requirements: string[], platforms: {role,sku,why,qty}[], flows: {name,hops:string[]}[], risks: string[] }.
const brief = (await call(V2A, userPrompt, 'high')).text;
gateBrief(brief);                                  // throws GateError -> one retry with `prompt + "\n\nFix: " + errs`
const topo = (await call(V2B, `${brief}\n\n--- ORIGINAL REQUEST ---\n${userPrompt}`, 'high')).text;
gateTopology(topo, brief);
const finalRes = streamText({ model: google(GEMINI_MODEL), instructions: V2C,
                              prompt: `${topo}\n\n${requirementsOf(brief)}`, maxOutputTokens: 10_000 });
const final = freezeSemantics(await finalRes.text, topo);   // auto-revert semantic drift, log it
```

If AI SDK workflow tooling is used later (for example the Vercel Workflow DevKit), each stage becomes a durable step. That is not needed for the experiment.

### 2.3 V3: agent loop with tools (AI SDK auto-orchestration)

**Calls:** 2-12 model steps, decided by the model.

**`instructions` (`orchestration/v3/PROMPT.md`):**
- K1, K2, K4, K5, K6, K7. **No K3 catalog table** (the "fetch knowledge by tool" hypothesis).
- A tool-usage contract:
  1. "Start with a `§PLAN` with R1..Rn, exactly as in V1."
  2. "Look up the platforms you need with `catalog`."
  3. "Write the full DSL and call `compile`."
  4. "Call `lint`, fix only the listed findings, and recompile."
  5. "Call `submit` when lint has no errors and the score is ≥ 80, or when the budget is reached."
- Budget text: "You have at most 4 compiles and 12 steps in total. Don't re-check what already passed."

**Tools:**

| Tool | Input | Output (what the model sees) | Notes |
|---|---|---|---|
| `catalog` | `{ text?: string, role?: string, series?: 'R'\|'X' }` | ≤ 6 rows of `model \| series \| buffer \| roles \| ports \| notes` | Plain text table, not JSON. Rows are capped to limit context growth. |
| `compile` | `{ dsl: string }` (full draft) **or** `{ ops: string }` (patch against the last draft) | `OK: 23 nodes, 31 edges, 3 groups, 2 flows; parse diags: [...]`. Never returns the AppDiagram JSON. | The server keeps the draft state and versions it (`v1..v4`). The `ops` mode avoids re-emitting the whole DSL as JSON-wrapped text (Aider penalty, `04` §1.3). |
| `lint` | `{}` (always lints the latest compiled draft) | Score, counts and ≤ 15 findings with id/line and a fix hint, plus a requirement coverage line (`missing req tags: R4, R9`) | Same `LintReport` as §1. |
| `submit` | `{ version?: number }` | (no `execute`: the loop ends) | Defaults to the best-scoring version, not the last one. |
| *(ablation V3v)* `render` | `{}` | PNG via `toModelOutput` (image part) plus the id-overlay legend | Only in the vision ablation. `02` §5 says it helps only with ID-labelled overlays. |

**Stop conditions:**
- `stopWhen: [hasToolCall('submit'), isStepCount(12)]`
- plus a compile cap and a no-progress rule enforced in `prepareStep`
- If the run ends without `submit`, the orchestrator takes the **best lint-score draft**.

**`prepareStep` responsibilities (the anti-context-rot layer):**
1. **Prune superseded output:** `pruneMessages({ messages, toolCalls: [{ type: 'before-last-2-messages', tools: ['compile','lint','catalog'] }] })`. Older compile/lint results are dropped once a newer one exists. The DSL text of older drafts disappears from context, and only the latest draft plus the latest lint stay.
2. **Compile cap:** after 4 compiles, `activeTools: ['lint','submit']`.
3. **No progress:** if the last two lint scores didn't improve by ≥ 3, set `toolChoice: { type: 'tool', toolName: 'submit' }`.
4. **Final step:** at `stepNumber === 11`, force `submit`.

```ts
import { ToolLoopAgent, tool, hasToolCall, isStepCount, pruneMessages } from 'ai';
import { z } from 'zod';

const drafts: { v: number; dsl: string; score?: number }[] = [];
const agent = new ToolLoopAgent({
  model: google(GEMINI_MODEL),
  instructions: V3_PROMPT,
  providerOptions: { google: { thinkingConfig: { thinkingLevel: 'high' } } },
  tools: {
    catalog: tool({ description: 'Look up Arista platforms by text, role or series',
      inputSchema: z.object({ text: z.string().optional(), role: z.string().optional(), series: z.enum(['R','X']).optional() }),
      execute: async q => table(engine.catalog(q).slice(0, 6)) }),
    compile: tool({ description: 'Compile a full DSL draft, or apply patch ops to the last draft',
      inputSchema: z.object({ dsl: z.string().optional(), ops: z.string().optional() }),
      execute: async ({ dsl, ops }) => compileDraft(drafts, dsl, ops) }),      // returns short summary text
    lint: tool({ description: 'Lint the latest compiled draft', inputSchema: z.object({}),
      execute: async () => lintLatest(drafts) }),                               // also records score on the draft
    submit: tool({ description: 'Finish. Optionally choose a version', inputSchema: z.object({ version: z.number().optional() }) }),
  },
  stopWhen: [hasToolCall('submit'), isStepCount(12)],
  prepareStep: ({ stepNumber, messages, steps }) => {
    const compiles = countCalls(steps, 'compile');
    const stalled = lastScores(drafts, 2).every((s, i, a) => i === 0 || s - a[i - 1] < 3);
    return {
      messages: pruneMessages({ messages, toolCalls: [{ type: 'before-last-2-messages', tools: ['compile', 'lint', 'catalog'] }] }),
      activeTools: compiles >= 4 ? ['lint', 'submit'] : undefined,
      toolChoice: stepNumber >= 11 || (drafts.length >= 2 && stalled) ? { type: 'tool', toolName: 'submit' } : undefined,
    };
  },
});
const result = await agent.generate({ prompt: userPrompt });
const best = pickSubmittedOrBest(result, drafts);
```

Note: Zod schemas here are tiny and flat (no unions or records), so the Gemini schema-conversion issues (`04` §1.4) don't apply.

**Expected failure modes:**
- **Catalog thrash.** 5-8 `catalog` calls before any drawing, then the model forgets the early results once they are pruned. Counter: allow one batched query by role list, and the pruning rule keeps the last two.
- **Lint chasing.** The model optimises the score by deleting content: fewer nodes means fewer crossings. Coverage goes down while the lint score goes up. This is the most likely failure, and it is why coverage is in the lint output and in the judge.
- **Oscillation.** A fix for one finding creates another (`02` §5, "Sorted"). Counters: the no-progress rule and choosing the best draft.
- **Premature submit** after the first green compile, so domain depth (panels, flows) is thin.
- **Full re-emit each step** instead of `ops`. Context grows, and Gemini MAX_TOKENS or repetition issues on long tool arguments.
- **Multi-turn degradation** (`04` §1.2). Early assumptions get locked in, and later turns are "dumber". This is the owner's lived experience, so V3 is expected to look good on lint and worse on judged technical depth.

**Cost and latency:**
- About 4-10 steps on average. Each step re-sends the cached prefix plus a pruned transcript of about 3-8k.
- Total about 60-150k input tokens (mostly cached) and 6-15k output plus thinking per step.
- Cost index **about 2.5-5**, latency **about 3-6x** V1.
- Streaming UX is good if each `compile` pushes the draft to the canvas.

---

## 3. Hypotheses (stated before running)

| ID | Hypothesis | Measured by |
|---|---|---|
| H1 | V1 ≥ V2 ≥ V3 on **requirement coverage and technical correctness** (fewer hand-offs means less loss) | judge checklist, auto coverage |
| H2 | V2 > V1 on **layout quality** (a dedicated layout stage orders tiers better) | crossings, judge readability |
| H3 | V3 > V1 on **lint metrics**, but ≤ V1 on coverage (lint chasing) | lint score vs coverage delta |
| H4 | Fetching knowledge by tool does not improve catalog accuracy over the inline table (V3 vs V3i) | catalog-match rate, R/X-by-role items |
| H5 | One bounded patch (V1r) captures most of V3's lint gain at about 1.3x V1 cost | Q per cost index |

---

## 4. Experiment protocol (Sonnet subagents as the stand-in LLM)

### 4.1 Prerequisites (build once, shared by every variant)

1. **Chosen IR concept** in `app/src/concepts/<irId>/`, with `compile(irText)` and a `PROMPT.md` DSL section. If the IR decision isn't final yet, use the most mature concept and freeze it for the whole experiment. **Engine changes mid-experiment invalidate the runs.**
2. **`app/scripts/orch-cli.ts`** (about 120 LOC), the tool surface for V3 and the gates for V2:
   ```
   npx tsx scripts/orch-cli.ts catalog [--text q] [--role r] [--series R|X]     # <=6 rows, text table
   npx tsx scripts/orch-cli.ts compile <runDir> <dslFile>                        # parse+layout; writes <runDir>/draft-vN.{dsl,json}; prints summary+diags
   npx tsx scripts/orch-cli.ts compile <runDir> --ops <opsFile>                  # patch last draft
   npx tsx scripts/orch-cli.ts lint <runDir> [vN]                                # LintReport as text (score, counts, <=15 findings, missing reqs)
   npx tsx scripts/orch-cli.ts submit <runDir> [vN]                              # copies best/selected draft to final.dsl
   npx tsx scripts/orch-cli.ts gate <stage A|B|C> <runDir>                       # V2 deterministic gates (incl. semantic freeze)
   npx tsx scripts/orch-cli.ts metrics <runDir>                                  # final metrics.json (§5.1), uses public/out JSON + DOM metrics from shot.ts
   ```
   Every invocation appends `{ts, cmd, args, exit, outBytes}` to `<runDir>/trace.jsonl`. This is the **ground truth for step counts**, independent of what the agent reports.
3. **`scripts/shot.ts` extension:** keep the DOM overlap metrics and add crossings, edge-through-node, out-of-parent and label overflow computed from the AppDiagram. A shared `metrics.ts` is used by both `lint` and `metrics`, so the agent's lint and the experiment's metrics are the **same function**.
4. **Prompt files** in `app/src/orchestration/`: `knowledge/K1..K7.md`, `v1/PROMPT.md`, `v1r/PATCH.md`, `v2/A.md`, `v2/B.md`, `v2/C.md`, `v3/PROMPT.md`, `v3i/PROMPT.md`. All of them are assembled from the K-blocks by `scripts/build-prompts.ts`, so the shared text is byte-identical across variants. Commit their hashes in `runs/orch/MANIFEST.json`.
5. Test prompts: `runs/prompts/p1.txt` and `runs/prompts/p2.txt`, verbatim.

### 4.2 Run layout

```
runs/orch/<P1|P2>/<V1|V1r|V2|V3|V3i>/r<1..3>/
  input.txt            # user prompt (copy)
  calls/NN-<stage>.in.md / .out.md   # exact text each subagent saw (instructions+prompt) and returned
  draft-v*.dsl/.json   # V3 / V1r only
  final.dsl  final.json (also public/out/orch-<P>-<V>-r<n>.json)  final.png (screens/)
  trace.jsonl  metrics.json  judge.json  timing.json
```

### 4.3 Emulating each variant faithfully

General rules. These are what keep the emulation honest.
- **One LLM call = one fresh subagent** (`model: sonnet`), launched by the experiment orchestrator (the main session). Its brief is the literal concatenation `"<instructions>\n\n=== USER ===\n<prompt>"`, written to `calls/NN-*.in.md` *before* launch. The subagent is told: *"You are emulating a single LLM API call. Use NO tools. Do not read any files. Reply with only the requested output."* This applies to V1, V1r and V2 stages.
- **The orchestrator never edits model output.** It only writes the returned text to disk and runs deterministic CLI steps (`compile`, `gate`, `lint`, `metrics`). Any manual "help" invalidates the run.
- **Retries:** at most 1 per call, and only on a hard parse failure or gate failure. The retry prompt is the original prompt plus `"Your previous output failed: <diags>"`. The same rule applies to every variant.
- **Replicates:** 3 per cell, launched in parallel (Sonnet variance stands in for sampling variance). Randomise launch order.
- **Record** wall time, total tokens and the tool-use count from each subagent's completion notification in `timing.json`.

**V1:** 1 subagent. Input `v1/PROMPT.md` + prompt. The output is split at `§DSL`, then `compile -> lint -> metrics`.

**V1r:** V1, then if `lint.score < 70` or there are missing reqs, 1 more subagent with `v1r/PATCH.md` + `final.dsl` + the lint text. Its ops go through `compile --ops`. Revert if the score drops.

**V2:** 3 sequential subagents (A, B, C). Run `orch-cli gate` after each. Between stages the orchestrator passes **only** the files listed in §2.2, never its own summary.

**V3:** 1 subagent with tool access restricted by instruction. The brief is:
```
<v3/PROMPT.md>
=== USER ===
<prompt>
=== ENVIRONMENT ===
You are an agent. Your ONLY tools are these shell commands, run from /Users/.../llm-diagram-lab/app via Bash:
  npx tsx scripts/orch-cli.ts catalog|compile|lint|submit ... (usage above), run dir = runs/orch/<P>/V3/r<n>
Write drafts only with the Write tool into the run dir. Do NOT read any other file in the repo (no knowledge/, no src/).
Budget: max 12 tool calls in total, max 4 compile calls. Finish by calling submit.
Reply at the end with one line: SUBMITTED v<N> score=<S>.
```
- After the run, `trace.jsonl` is checked for budget compliance. Over-budget runs are scored as they are and flagged.
- Pruning can't be emulated in a subagent: its context keeps everything. Note this in the results as a bias **against** V3 for context rot. In the real AI SDK version, `prepareStep` pruning would reduce it.

**V3i (ablation):** as V3, but the prompt includes K3 and the `catalog` command is not offered.

**V3v (optional ablation):** as V3, plus `shot` access. The agent may run `npx tsx scripts/shot.ts <name>` and Read the PNG. This adds 1-2 steps to the budget.

**Fidelity caveats** (put them in the results header):
- Sonnet is better at agentic tool use than most Gemini tiers, so V3 is probably favoured.
- Gemini-specific problems (structured-output limits, repetition loops, caching behaviour) are not exercised.
- Each subagent inherits a Claude Code harness system prompt, so "instructions" are not a clean system slot.
- Token and latency numbers are Sonnet numbers. Use them only as **ratios** between variants.
- **The experiment tests the orchestration shapes, not Gemini.** Re-run the 2 best variants on Gemini once a key exists.

### 4.4 Size and order

- Core: P1, P2 x V1, V2, V3 x 3 = **18 runs**, about 30-54 subagent launches plus 4 judge launches (see table).

| Cell | Subagent launches per run | Runs | Launches |
|---|---|---|---|
| V1 | 1 (+≤1 retry) | 6 | 6-12 |
| V2 | 3 (+≤3 retries) | 6 | 18-36 |
| V3 | 1 (long, ≤ 12 tool calls) | 6 | 6 |
| V1r / V3i (ablations) | 1-2 / 1 | 6 + 6 | 6-12 + 6 |
| Judge | 1 per prompt per judge model (pairwise + checklist, §5.2) | 2 x 2 | 4 |

- Order: build the prerequisites, run a pilot (P2 x V1/V2/V3 x 1 rep) to fix bugs in the CLI and prompts, **freeze**, then run all reps. Pilot runs are discarded.

---

## 5. Metrics

### 5.1 Automatic (`metrics.json`, from final AppDiagram + IR + trace)

| Metric | Definition | Direction |
|---|---|---|
| `nodes.device` | count of `type=device` | target 12-25 (penalise > 25) |
| `nodes.group`, `depth.max` | groups and the deepest `parentId` chain | ≤ 7 top-level, depth ≤ 3 |
| `edges` | rendered edges (bundles count once) | info |
| `overlaps` | device and note bbox intersections (inflated 8px), from DOM (`shot.ts`) | 0 |
| `crossings` | segment intersections between edges (polyline or straight between centres), **excluding** declared meshes | lower |
| `crossingsPerEdge` | crossings / edges | ≤ 0.1 |
| `edgeThroughNode` | edge segment hitting a non-endpoint node box (inflated 10px) | 0 |
| `containment` | child outside its parent's inner box | 0 |
| `tierMonotone` | share of data edges pointing downstream in the template direction | ≥ 0.9 |
| `labelLong` | edge labels > 18 chars, node labels > 2 lines | 0 |
| `catalogMatch` | device nodes with `model` ∈ `ARISTA` / device nodes that are Arista network gear (icon ∈ router, switch, spine, leaf) | 1.0 |
| `unknownSku` | `model` set but not in the catalog after fuzzy matching | 0 |
| `reqCoverageSelf` | share of the model's own R* that are tagged in the DSL | info (self-consistency) |
| `flowCoverage` | required flows present (P1: 1, P2: 2) with ≥ 4 hops, all hops existing nodes, consecutive hops connected by an edge or mesh | 1.0 |
| `panels` | BoM table present (≥ 4 rows), exactly 3 risks, notes present | 1 each |
| `lintScore` | 100 − weighted penalties: overlaps x10, edgeThroughNode x5, containment x5, crossings x2 (cap 30), labelLong x1, unknownSku x5, tier violations x3, device count > 25: x2 per extra | higher |
| `calls`, `toolCalls`, `retries` | from the orchestrator log and `trace.jsonl` | info / cost |
| `tokens`, `wallSec` | from subagent notifications (sum over the run) | lower; report as ratio to V1 |

### 5.2 LLM judge

- **Judges:** 2 independent fresh subagents per prompt, one `sonnet` and one `opus`. Neither has seen any generation prompt.
- **Inputs:**
  - the user prompt
  - the checklist from §6
  - the screenshots for that prompt, all variants and reps, **renamed to random ids** (`A7`, `K2`, ...) and shuffled
  - for checklist items not legible in the image, the `final.dsl` file under the same random id. The judge is told to prefer the image and use the DSL only to resolve tiny text.
- **Tasks:**
  1. **Checklist scoring** per image: each item 0, 1 or 2, with a 1-line justification.
  2. **Four 1-5 scales:**
     - *Readability*: can an engineer read it in 30 s?
     - *Technical correctness*: platform-role fit and protocols as a senior Arista SE would judge them.
     - *Prompt fidelity*.
     - *Aesthetics*: alignment, balance, colour discipline.
  3. **Rank all images** for the prompt from best to worst overall (forced ranking; pairwise-style ordering is more reliable than absolute scores).
- **Output:** JSON `{ id: { checklist: {P1-01: 2, ...}, scales: {...}, notes }, ranking: [...] }`.
- **Agreement:** report Spearman ρ between the two judges' rankings and the share of checklist items where they agree. If ρ < 0.5, add a third judge (opus) and use the median.

### 5.3 Composite and decision

```
Coverage   = sum(checklist items)/max                    (judge mean of 2 judges, 0..1)
Tech       = (scales.technical - 1)/4                     (0..1)
Read       = (mean(scales.readability, scales.aesthetics) - 1)/4
Lint       = lintScore/100
Q          = 0.35*Coverage + 0.25*Tech + 0.25*Read + 0.15*Lint
Efficiency = Q / costIndex  (costIndex = tokens_run / mean(tokens_V1))
```

- **Winner:** the variant with the highest median Q per prompt. A more expensive variant beats V1 only if `Q ≥ 1.10 x Q(V1)` in ≥ 2 of 3 replicates **for both prompts**.
- **Tie or ambiguity:** pick V1 (or V1r if H5 holds).
- **Also report** per-hypothesis tables (§3) and 2-3 annotated screenshots per variant showing typical failure modes.

---

## 6. Rubric checklists (derived from the prompts)

Each item is scored **0 = absent or wrong, 1 = partial or implicit, 2 = clear and correct**. Items marked **(A)** are also computed automatically from IR/AppDiagram as a cross-check on the judge.

### 6.1 P1 - Netflix / Open Connect on Arista

**Architecture and content**
- **P1-01** Peering edge tier present, with IXP and transit as **separate** external entities connected by BGP peering links.
- **P1-02** Open Connect PoP shown, with OCA appliances as a **representative** node (x N), not enumerated.
- **P1-03** Core/spine tier present between the peering edge and the OCA leaves.
- **P1-04** OCA leaf tier present, and leaf-to-OCA links are marked as **LACP LAG** (label or LAG style).
- **P1-05** AWS control plane is a **separate zone or plane**, reachable only via a **Direct Connect** link. No data-path edges run from AWS straight to OCAs or peering. Separation is visually obvious.
- **P1-06** Studio east-west media fabric is shown **and marked optional** (dashed, tag or caption).
- **P1-07** **Split-plane** is visible: north-south egress vs control plane (and east-west studio) are distinguishable by zone, colour or legend.
- **P1-08 (A)** Platform mapping is plausible:
  - 7800R3 (or 7280R3) at the peering edge or core
  - 7280R3 at the PoP edge or OCA leaf
  - 7060X5 or 7050X4 in the studio and/or as shallow-buffer leaf/spine
  - **no X-series at the Internet peering edge**
- **P1-09** R-series vs X-series distinction is visible on the canvas (badge such as "deep buffer/VOQ", tone, or legend) and justified in a note or the BoM (FlexRoute, full tables, microbursts, speed mismatch).
- **P1-10** Underlay **eBGP L3LS** is indicated, plus the overlay choice (**EVPN-VXLAN and/or SR**) and where it applies.
- **P1-11** **RPKI** and **BGP graceful shutdown** are mentioned at peering. **Hitless upgrades** (SSU/ISSU or drain) are mentioned.
- **P1-12** Day-2: **CloudVision**, **AVD/GitOps**, **gNMI/OpenConfig telemetry** are shown (management band or panel), with management/telemetry links styled differently (dotted).
- **P1-13 (A)** **BoM** table: model, role, qty (≥ 4 rows), using catalog SKUs only.
- **P1-14 (A)** **End-to-end flow** AWS control-plane request -> (DX) -> core -> OCA -> peering edge -> ISP. The steps are numbered, in order, and follow existing links.
- **P1-15 (A)** **Exactly 3 risks**, each with an Arista-specific mitigation.
- **P1-16 (A)** No invented SKUs. All devices that should be Arista have catalog models.

**Readability (shared, also used for P2)**
- **RD-01 (A)** No overlapping nodes or notes. No node sits outside its group.
- **RD-02** Tiers or zones read in one direction. Same-tier nodes are aligned and redundant pairs sit side by side.
- **RD-03 (A)** Few crossings (≤ 0.1 per edge outside declared meshes). Any remaining crossings are near-perpendicular.
- **RD-04 (A)** Labels are short (edge ≤ 18 chars) and legible at 100% zoom. There are no paragraphs on the canvas.
- **RD-05** A legend or consistent encoding exists: every colour or dash style used means one thing.
- **RD-06 (A)** Visible device count ≤ 25, with repeats collapsed into representatives with counts.
- **RD-07** BoM, risks and notes sit **beside** the topology (panels) and do not interrupt it.
- **RD-08** The flow path can be traced without detours: the badges' reading order is monotone.
- **RD-09** A title is present, and groups have meaningful labels.

### 6.2 P2 - YouTube-style platform

**Architecture and content**
- **P2-01 (A)** **Two regional DCs** shown as site containers, laid out **mirrored or identically**.
- **P2-02 (A)** **Two edge PoPs** shown as site containers.
- **P2-03 (A)** All 8 service groups present as **labelled representative** nodes or groups: upload ingress, processing queues, transcoding/GPU workers, metadata services, object storage, origin delivery, CDN/edge delivery, management. Score 2 = 8/8, 1 = 6-7, 0 = ≤ 5.
- **P2-04 (A)** R vs X by role is plausible:
  - deep-buffer R-series at the DC edge/DCI, PoP edge (streaming egress) and storage leaf
  - X-series (7060X5/7050X4) for compute/GPU and app leaf/spine
  - the evaluation is stated (note or BoM column)
- **P2-05** Traffic classes are distinguished: **latency-sensitive app**, **bulk video transfer**, **storage replication**, **streaming egress**. At least 3 distinct, legend-backed link styles or classes.
- **P2-06** **Storage replication between the two DCs** is shown as an explicit link.
- **P2-07** **Routing and segmentation** are stated (e.g. eBGP underlay, EVPN VRFs per traffic class or zone) and visible as zones or labels.
- **P2-08** **Congestion visibility, failure containment and regional recovery** are each addressed (telemetry such as LANZ/gNMI, failure-domain boundaries, DR or failover path).
- **P2-09 (A)** **Upload-to-publish flow**: numbered, separate from playback, roughly user -> ingress -> queue -> transcode -> storage/metadata -> publish/origin.
- **P2-10 (A)** **Viewer-to-edge playback flow**: numbered, separate, roughly viewer -> PoP/CDN -> (miss) -> origin -> storage.
- **P2-11** **CloudVision, automation (AVD/CI) and telemetry** are present.
- **P2-12 (A)** **Network BoM** table with catalog SKUs, role and qty, plus **explicit sizing assumptions** (10M uploads/day, 5M concurrent viewers converted to bandwidth or port counts).
- **P2-13 (A)** **Exactly 3 risks** with mitigations.
- **P2-14** **"Compact, editable, hierarchical, direct straight connections":** a clear top-down or left-right hierarchy, mostly straight edges (few bends), compact canvas (no huge empty areas), service groups labelled. Score 0 if it is a sprawling or orthogonal-maze layout.
- **P2-15 (A)** No invented SKUs.

**Readability:** RD-01..RD-09 as in §6.1. For P2, RD-08 applies to **both** flows.

**Max scores:** P1 = 16 + 9 items = 50 points. P2 = 15 + 9 items = 48 points. Coverage = points / max.

---

## 7. What would change the recommendation

- **V1 wins (expected):** ship one call with a rich cached prompt and stream the DSL to the canvas. Add V1r's bounded patch only if H5 holds. Invest in the master prompt (K5/K6 gold examples) and the engine, not in orchestration.
- **V2 wins on layout but loses coverage:** move to a **2-call** hybrid. V1 produces semantics (brief + topology in one call), then a dedicated layout call (V2-C) with the semantic freeze. This keeps the main V2 benefit while dropping one hand-off.
- **V3 wins clearly even after the Sonnet bias is accounted for:** re-test on Gemini before adopting. If it holds, keep the loop but with inline knowledge (V3i) if H4 holds, a hard budget of 4 compiles, pruning, and best-draft selection.
- **Every variant fails the same checklist items:** the bottleneck is the IR, engine or knowledge pack, not orchestration. Stop orchestration work and fix that layer.
