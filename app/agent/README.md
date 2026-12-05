# Diagram agent: reference implementation (Vercel AI SDK + Gemini: Developer API or Vertex AI)

This is a Node-side, framework-agnostic library that turns a prompt into a network diagram (React Flow JSON).
It implements the proven pipeline in [`knowledge/31-RECIPE.md`](../../knowledge/31-RECIPE.md); the evidence is in
[`knowledge/30-approaches-pros-cons.md`](../../knowledge/30-approaches-pros-cons.md).
You can call it from a Next.js route handler, a Vercel Function, the CLI, or the Vite dev endpoint.

> **Verified live on Gemini (Developer API, 2026-12-05).** P1–P3 each ran once on `gemini-3.1-pro-preview` +
> `gemini-3.5-flash-lite`. All hard gates passed, with 0 parser repairs and no repair call; coverage was complete after
> the checker fix. Details, cost and the blind judge vs the Claude stand-ins are in
> [`runs/live/REPORT.md`](../../runs/live/REPORT.md). The self-review against the AI SDK / Gemini docs is in
> [`REVIEW.md`](REVIEW.md). Vertex itself has still not been exercised (no GCP project here); only the provider-option
> keying is unit-tested.

## Architecture

```
prompt ─► (0) prompt.ts     static system prompt (A-dsl3 + family table + company rules)  [code]
          │                 + archetype example: embed() / embedMany() + cosineSimilarity [Vertex embeddings, keyword fallback]
          ├► (1) generate.ts streamText → %% R1..Rn + %% PLAN + Tier Rails DSL, line callback   [LLM ×1, generate model]
          ├► (2) validate.ts tolerant parse, auto-fix in code (refs, SKUs, x10k counts)         [code; generateText ×0–1 repair]
          ├► (3) coverage.ts check: generateText + Output.object (zod)                        [LLM ×1–3, fast model]
          │                  missing → ONE generateText + Output.object → IR ops (ops.ts)      [LLM ×0–2, generate model]
          │                  ops applied in code, per-op rollback, no delete, ≤2 rounds
          ├► (4) layout      Tier Rails engine (src/concepts/tier-rails)                     [code]
          ├► (5) compose.ts  optional: text geometry report + ASCII map → Output.object delta   [LLM ×0–1, generate model]
          │                  (≤60 moves) → mergeDelta → engine re-route; rejected if a hard gate gets worse
          ├► (6) route       engine compile with position override                           [code]
          └► (7) render      React Flow JSON + gates (0 overlaps, 0 edges through boxes,      [code]
                             0 unknown refs, every flow hop linked) → pipeline.ts result
edit: ir + instruction → generateText + Output.object → IR ops → (2)(4)(6)(7)                  [LLM ×1]
```

| Step | File | AI SDK API (`ai` 7.1.0) | Model role |
|---|---|---|---|
| 0 context | `prompt.ts`, `knowledge.ts`, `prompts/*` | `embed`, `embedMany`, `cosineSimilarity` | `embed` |
| 1 generate | `generate.ts` | `streamText` (`textStream`, `totalUsage`, `onError`) | `generate` |
| 2 validate | `validate.ts` | `generateText` (repair, rare) | `generate` |
| 3 coverage | `coverage.ts`, `ops.ts` | `generateText` + `Output.object({ schema })` | `fast` (check), `generate` (ops) |
| 5 compose | `compose.ts` | `generateText` + `Output.object` | `generate` |
| 4/6/7 | engine + `src/concepts/tier-rails/analysis.ts` | none (code) | none |
| models, usage | `model.ts` | `createGoogleGenerativeAI` / `createVertex`, keyed `providerOptions`, `reasoning`, `telemetry` + `runtimeContext` | all |
| tests | `*.test.ts`, `fixtures/mock-models.ts` | `MockLanguageModelV4`, `MockEmbeddingModelV4`, `simulateReadableStream` | mocks |

Shared geometry code (element export, delta merge, `check` metrics, text problem report + ASCII map) was moved out of
`scripts/llm-engine.ts` and `scripts/r5-feedback.ts` into `src/concepts/tier-rails/analysis.ts`. Both scripts now import
it, and their output is byte-identical (verified on `export`/`route`/`check`/`feedback text` for p2-r1).

## Setup

```bash
cd app && npm install            # ai 7.1.0, @ai-sdk/google 4.0.132, @ai-sdk/google-vertex 5.0.154
```

Pick a provider with `DIAGRAM_PROVIDER`. The two providers read different `providerOptions` keys (`google` vs
`vertex`), and `model.ts` keys every call for the active provider.

**Gemini Developer API (Google AI Studio key)**, the provider used for the live runs:

```bash
# app/.env  (gitignored; never commit it, never echo it)
DIAGRAM_PROVIDER=google
GOOGLE_GENERATIVE_AI_API_KEY=<your AI Studio key>
# run with:  npx tsx --env-file=.env agent/cli.ts generate "..." --out x
```

**Vertex AI** (the default when `DIAGRAM_PROVIDER` is unset):

```bash
gcloud auth application-default login       # ADC for local dev (or GOOGLE_APPLICATION_CREDENTIALS=<service-account.json>)
gcloud services enable aiplatform.googleapis.com --project <PROJECT>
export GOOGLE_VERTEX_PROJECT=<PROJECT>
export GOOGLE_VERTEX_LOCATION=global        # default here; preview Gemini models are usually served only on `global`
# or Vertex Express mode: GOOGLE_VERTEX_API_KEY=<key>
```

Optional environment variables:

| Var | Default | Meaning |
|---|---|---|
| `DIAGRAM_PROVIDER` | `vertex` | `google` = `@ai-sdk/google` (AI Studio key), `vertex` = `@ai-sdk/google-vertex` |
| `DIAGRAM_MODEL` | `gemini-3.1-pro-preview` | step 1 generation, coverage ops, repair, compose, edit |
| `DIAGRAM_FAST_MODEL` | `gemini-3.5-flash-lite` | coverage check, requirement extraction |
| `DIAGRAM_COPILOT_MODEL` | `gemini-3.8-flash` | canvas copilot tool loop |
| `DIAGRAM_EMBED_MODEL` | `gemini-embedding-001` (`off` = keyword retrieval only) | archetype retrieval |
| `DIAGRAM_THINKING_LEVEL` / `DIAGRAM_FAST_THINKING_LEVEL` / `DIAGRAM_COPILOT_THINKING_LEVEL` / `DIAGRAM_COMPOSE_THINKING_LEVEL` | `high` / `low` / `low` / `low` | portable AI SDK `reasoning` (rounded to the levels each model supports) |
| `DIAGRAM_TEMPERATURE` | unset | force a temperature. By default none is sent to Gemini 3+ (Google: keep the default; 3.6+ and 4 ignore it) |
| `DIAGRAM_APPROVAL_SECRET` | unset | HMAC-signs copilot tool approvals. **Set it before exposing `/api/chat`** |
| `DIAGRAM_KNOWLEDGE_DIR` | (built-in) | company catalog / rules / examples, see [KNOWLEDGE.md](KNOWLEDGE.md) |

The default model ids were checked against the live `models` endpoint (`runs/live/models.json`) and Google's models
and pricing pages on 2026-12-05. See REVIEW.md "Model choice". `gemini-4-hydrogen` is a candidate that has not been
evaluated yet.

## Usage

```ts
import { generateDiagram, editDiagram } from './agent/pipeline';
const r = await generateDiagram('2 DCs + 3 PoPs for a video platform, EVPN, BoM and risks', {
  compose: false,                      // step 5 is optional ("Tidy layout" button)
  onLine: (line, kind) => {},          // streamed DSL lines
  onPartialDoc: doc => {},             // progressive render after each completed site block
});
r.reactFlowDoc; r.ir; r.requirements; r.coverage; r.metrics; r.gates; r.usage; r.logs;
const r2 = await editDiagram(r.ir, 'add a third PoP in Frankfurt', { override: userDragPositions });
```

CLI (cwd `app/`; screenshots need `npm run dev` on :5173):

```bash
npx tsx agent/cli.ts generate "<prompt>" --out <name> [--compose] [--no-coverage] [--knowledge <dir>] [--mock]
npx tsx agent/cli.ts edit <name> "<instruction>" [--compose] [--mock]
npx tsx agent/cli.ts knowledge check|build [dir]
npm run test:agent          # offline tests (node:test via tsx), no credentials needed
npm run typecheck:agent     # strict tsc for agent/ (also part of `tsc -b`)
```

The CLI writes `runs/agent/<name>/{ir.dsl, doc.json, result.json, screen.png}` and `public/out/agent-<name>.json`, so
the existing viewer can open it at `?d=agent-<name>`. `--mock` replays the stored P1 answer (the prompt is ignored):
`runs/agent/mock-p1/` shows such a run.

Dev endpoint: `POST /api/diagram {prompt, compose?, coverage?, mock?}` on the Vite dev server streams NDJSON:
`line`, `partial` (doc after each site), `log`, then `result` or `error`. It is a dev-only plugin in `vite.config.ts`.
The UI is not wired to it yet.

## Cost and latency per step (measured live, Gemini Developer API)

| Step | Calls | Input tokens | Output tokens (of which thinking) | Latency |
|---|---|---|---|---|
| 0 retrieve | 2 embed | not reported | – | ~0.8 s |
| 1 generate (3.1 Pro, `high`) | 1 | 4.4–5.9k | 5.7–8.7k (4.3–7.0k) | 40–50 s |
| 2 repair | 0 in 3 runs | – | – | – |
| 3 check (3.5 Flash-Lite, `low`) | 1 | 1.3–1.7k | 0.2–0.3k (0) | ~1 s |
| 3 ops | 0 after the checker fix | ~6.4k | ~1k | ~8 s |
| 5 compose (`low`; was `high`) | 0–1 | ~9.7k | 2.8k (2.5k); `high` used 26k (25k) | 20 s (`high`: 142 s) |

A typical request costs about $0.08–0.12 (one Pro generation plus one Flash-Lite check, without compose). Prices and
totals are in `runs/live/REPORT.md`. `result.usage` has per-step calls, tokens, cached tokens, reasoning tokens and ms.
`RunContext.telemetry(step)` sets `functionId: diagram-agent.<step>` plus `requestId`/`step` runtime context. Spans
are emitted once you `registerTelemetry(new OpenTelemetry())` from `@ai-sdk/otel`, which is not installed here.
Vertex calls also carry billing `labels` `{app, role}`.

**Caching.** The system prompt is byte-identical for every request, and the per-request example goes into the user
message. Live, there were still **0 cache hits** in the pipeline: the shared prefix (about 3.2k tokens) is below Gemini's
4,096-token implicit-cache minimum. The copilot prefix (system prompt plus tools, about 5k tokens) does hit. Explicit
caching is not wired; it is also unavailable on Gemini 4.

## Design decisions (with evidence)

- **One generation call, DSL output, PLAN first.** Multi-stage and parallel per-site generation were worse or
  fragile (30 §4). DSL ≈ JSON ≈ YAML when code owns geometry (30 §2). DSL was chosen because it streams. Removing the
  worked example costs −1.05 and removing PLAN costs −0.80 (30 §3).
- **Coverage is a fixed code loop, not `ToolLoopAgent`.** Generic advice says to model this as an agent with tools
  and `stopWhen`. We deliberately did not. Free loops gamed their objective: they deleted content and swapped pairs
  for xN (30 §4; RECIPE "Do NOT build"). The ops agent's gain came from the missing-requirements feedback. So code
  runs check → ONE ops call → apply with rollback → ≤2 rounds. There is no delete op, and no score is shown to the
  model. See `coverage.ts`.
- **Flat LLM schemas, strict code schemas.** Vertex structured output does not support `z.union`/`z.record` (Vertex
  provider docs, "Schema Limitations"). The model fills one flat object per op (`op` is a plain string), and code
  narrows it with a zod discriminated union (`IrOpSchema`, `EditOpSchema`). One bad op is then rejected on its own
  instead of failing the batch. The compose delta comes back as a `moves` list and is converted to `{items:{id:…}}`.
- **Text report for composition, no screenshots.** Text scored +0.83 paired with 0 losses, and beat PNG, thumbnail
  and schematic (30 §5). LLM placement plus code routing was never worse than code alone (24/24). The compose result
  is still gated: if overlaps, edges through boxes or out-of-parent get worse, the code layout is kept.
- **Family table in the prompt; full SKUs, ports and aliases in code.** A catalog-as-tool was worse than an injected
  table (RECIPE "Do NOT build"). See [KNOWLEDGE.md](KNOWLEDGE.md).
- **Retrieval with a threshold.** The R-few example added +0.27, but a wrong archetype hurt P1 (30 §3). Embedding
  retrieval needs `minScore` 0.5 (uncalibrated) and keyword fallback needs ≥2 hits; otherwise no example is sent.
- **Edits go through IR ops, never React Flow JSON.** 0/82 ops failed, and ops were 8× cheaper (30 §6).

## Canvas copilot

The conversational canvas agent (questions + granular edits on an open diagram, approvals, undo) lives in
`canvas/`. See `canvas/README.md`.

## What is unverified / deferred

1. **Small live sample.** One run per prompt; R3 used ×2–3 plus a paired judge. A blind Opus judge scored the live
   Gemini diagrams 6/5/5 against 7/7/6 for hand-picked Claude R3 runs (`runs/live/REPORT.md`). Paired multi-run evals
   on Gemini are still to do, including a `gemini-4-hydrogen` arm.
2. **Vertex** has not been run live (no GCP project). Model availability per region is unchecked.
3. **Prompt change.** The R1..Rn checklist lines and the generated family table have not been A/B-tested (RECIPE "Open items").
4. **Compose thinking level.** `low` is the cost default. `high` gave a larger gain on P1 but cost 25k thinking tokens. Needs a paired eval.
5. **Untuned values.** The retrieval margin (0.02) is calibrated on a single prompt; the keyword threshold is uncalibrated.
6. **Persisting layout across edits.** Compose overrides are not saved between `cli edit` runs.
7. **Engine catalog.** Rendering colours and badges still come from `src/catalog/arista.ts`.
8. **Not implemented here.** Explicit context caching, OpenTelemetry exporter setup, auto-wrap, views for 100+
   devices, and UI wiring of `/api/diagram`.
