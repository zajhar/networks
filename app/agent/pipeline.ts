// The diagram agent: RECIPE steps 0→7 (knowledge/31-RECIPE.md) wired with the Vercel AI SDK.
//   0 retrieve      prompt.ts     (code + embed)                 3 coverage   coverage.ts  (fast: Output.object ×1–3, ops ×0–2)
//   1 generate      generate.ts   (streamText ×1)                4 layout     engine       (code)
//   2 validate      validate.ts   (code; repair generateText ×0–1) 5 compose  compose.ts   (Output.object ×0–1, optional)
//   6 route + 7 render: engine compile (code) -> React Flow JSON + check gates (analysis.ts)
// Typical cost: 1 generation call + 1 cheap check; worst case ≈ 1 + 1 + 3 + 2 + 1 calls. No agent loop, no screenshots.
import { generateText, Output, type LanguageModel } from 'ai';
import { compile, type LayoutOverride } from '../src/concepts/tier-rails/index';
import { checkDoc, sortParents, type CheckMetrics } from '../src/concepts/tier-rails/analysis';
import { loadKnowledge, type Knowledge } from './knowledge';
import { RunContext, callSettings, agentModels, TIMEOUTS, type AgentModels, type LogEntry, type StepUsage } from './model';
import { buildSystemPrompt, buildUserMessage, readPrompt, retrieveExample, type Retrieved } from './prompt';
import { generateDsl, extractRequirements, extractPlan, type LineKind, type Requirement } from './generate';
import { validate, lintsOf, type ValidateResult } from './validate';
import { coverageLoop, extractRequirementsLLM, type CoverageItem, type CoverageRound } from './coverage';
import { compose, type ComposeResult } from './compose';
import { applyOps, EDIT_OP_NAMES, llmOpsSchema, MAX_LLM_OPS, type OpResult } from './ops';

export type Gates = { pass: boolean; failures: string[] };
export type DiagramResult = {
  requestId: string;
  reactFlowDoc: any;            // AppDiagram (React Flow JSON) ready for the canvas
  ir: string;                   // final Tier Rails DSL (source of truth for edits)
  plan: string[]; requirements: Requirement[];
  coverage?: CoverageItem[]; coverageRounds?: CoverageRound[];
  retrieval?: Pick<Retrieved, 'method' | 'score' | 'ranking'> & { example?: string };
  validation: Omit<ValidateResult, 'dsl'>;
  compose?: Omit<ComposeResult, 'doc'>;
  editOps?: OpResult[];
  metrics: CheckMetrics; gates: Gates;
  usage: StepUsage[]; totals: ReturnType<RunContext['totals']>; logs: LogEntry[];
};
export type PipelineOpts = {
  models?: Partial<AgentModels>;   // inject (tests: ai/test mocks); default: Vertex models from env
  knowledge?: Knowledge; knowledgeDir?: string;
  coverage?: boolean;              // default true (RECIPE step 3)
  compose?: boolean;               // default false (RECIPE step 5 is optional / "Tidy layout" button)
  repair?: boolean;                // allow the one repair call (default true)
  override?: LayoutOverride;       // user drags (absolute positions) to keep on re-layout
  requestId?: string; abortSignal?: AbortSignal;
  onLine?: (line: string, kind: LineKind) => void;   // streamed generation lines
  onPartialDoc?: (doc: any) => void;                  // progressive render: compiled doc after each completed site
  onLog?: (e: LogEntry) => void;
  /** experiment (knowledge/34): design notes from a separate first call, given to step 1 as context. Default: none. */
  designBrief?: string;
};

/** Short, key-free error text for logs (APICallError messages carry no credentials; response bodies are not logged). */
const errMsg = (e: unknown) => { const x = e as { message?: string; statusCode?: number }; return `${x?.statusCode ? `HTTP ${x.statusCode}: ` : ''}${(x?.message ?? String(e)).slice(0, 300)}`; };

const knowledgeCache = new Map<string, Promise<Knowledge>>();
const getKnowledge = (o: PipelineOpts) => {
  if (o.knowledge) return Promise.resolve(o.knowledge);
  const key = o.knowledgeDir ?? process.env.DIAGRAM_KNOWLEDGE_DIR ?? '';
  if (!knowledgeCache.has(key)) knowledgeCache.set(key, loadKnowledge(key || undefined));
  return knowledgeCache.get(key)!;
};
function resolveModels(o: PipelineOpts): AgentModels {
  if (o.models?.generate && o.models?.fast) return { embed: undefined, ...o.models } as AgentModels;
  const v = agentModels(); return { ...v, ...o.models };
}

/** Steps 6–7 + quality gates (RECIPE "Quality gates"): 0 overlaps, 0 edges through boxes, 0 unknown refs, flow paths exist. */
async function render(dsl: string, override?: LayoutOverride) {
  const doc = await compile(dsl, override ? { override } : {}); sortParents(doc.nodes);
  return doc;
}
export async function gatesOf(doc: any, dsl: string): Promise<{ metrics: CheckMetrics; gates: Gates }> {
  const metrics = checkDoc(doc, doc.meta?.title ?? ''); const lints = await lintsOf(dsl); const failures: string[] = [];
  if (metrics.overlaps) failures.push(`${metrics.overlaps} overlaps`);
  if (metrics.edgesThruBoxes) failures.push(`${metrics.edgesThruBoxes} edges through boxes`);
  const unk = lints.filter(l => /UNKNOWN_REF/.test(l)); if (unk.length) failures.push(`${unk.length} unknown refs`);
  const gaps = lints.filter(l => /FLOW_GAP/.test(l)); if (gaps.length) failures.push(`${gaps.length} flow hops without a linked path`);
  return { metrics, gates: { pass: !failures.length, failures } };
}

export async function generateDiagram(prompt: string, opts: PipelineOpts = {}): Promise<DiagramResult> {
  const ctx = new RunContext(opts.requestId, opts.onLog);
  const models = resolveModels(opts); const k = await getKnowledge(opts);
  ctx.log('knowledge', `${k.source}: ${k.catalog.vendor} catalog ${k.catalog.version ?? ''} (${k.catalog.devices.length} SKUs), ${k.examples.length} examples`);
  for (const i of k.issues.filter(i => i.level === 'error')) ctx.log('knowledge', `${i.file}${i.path ? ' ' + i.path : ''}: ${i.message}`, undefined, 'warn');

  // 0. context
  const system = buildSystemPrompt(k);
  const retrieved = await retrieveExample(prompt, k.examples, { embedModel: models.embed, ctx, indexFile: k.source === 'builtin' ? undefined : `${k.source}/.build/embeddings.json` });
  // 1. generate (stream; progressive render on each completed site block)
  let acc = '';
  const gen = await generateDsl({
    model: models.generate, system, user: buildUserMessage(prompt, retrieved, opts.designBrief), ctx, abortSignal: opts.abortSignal,
    onLine: (line, kind) => {
      opts.onLine?.(line, kind); acc += line + '\n';
      if (opts.onPartialDoc && /^\s*end\s*$/.test(line)) compile(acc).then(d => opts.onPartialDoc!(d), () => { /* partial DSL may not compile yet */ });
    },
  });
  // 2. validate
  const val = await validate(gen.dsl, { catalog: k.catalog, repairModel: opts.repair === false ? undefined : models.generate, system, ctx });
  let dsl = val.dsl;
  // 3. coverage
  let requirements = gen.requirements; let coverage: CoverageItem[] | undefined; let rounds: CoverageRound[] | undefined;
  if (opts.coverage !== false) {
    if (!requirements.length) { ctx.log('coverage', 'no R-lines in PLAN: extracting requirements from the user prompt'); requirements = await extractRequirementsLLM(prompt, models.fast, ctx); }
    // coverage is an improvement step: a failed LLM call (schema 400, timeout, 5xx after retries) must not lose the
    // generated diagram, so degrade to "not checked" instead of failing the request
    try {
      const c = await coverageLoop(dsl, requirements, { checkModel: models.fast, opsModel: models.generate, system, ctx });
      dsl = c.dsl; coverage = c.coverage; rounds = c.rounds;
    } catch (e) {
      if (opts.abortSignal?.aborted) throw e;
      ctx.log('coverage', `coverage step failed, diagram kept unchecked: ${errMsg(e)}`, undefined, 'warn');
    }
  }
  // 4–7. layout, optional compose, route, render, gates
  return finish(dsl, { ctx, models, opts, gen: { plan: gen.plan, requirements }, val, coverage, rounds, retrieved });
}

async function finish(dsl: string, a: { ctx: RunContext; models: AgentModels; opts: PipelineOpts; gen: { plan: string[]; requirements: Requirement[] }; val: ValidateResult; coverage?: CoverageItem[]; rounds?: CoverageRound[]; retrieved?: Retrieved; editOps?: OpResult[] }): Promise<DiagramResult> {
  let doc: any; let comp: ComposeResult | undefined;
  if (a.opts.compose) {
    try { comp = await compose(dsl, { model: a.models.generate, ctx: a.ctx }); }
    catch (e) { if (a.opts.abortSignal?.aborted) throw e; a.ctx.log('compose', `compose failed, code layout kept: ${errMsg(e)}`, undefined, 'warn'); }
  }
  if (comp) doc = a.opts.override ? await render(dsl, { ...(comp.override ?? {}), ...a.opts.override }) : comp.doc;
  else doc = await render(dsl, a.opts.override);
  const { metrics, gates } = await gatesOf(doc, dsl);
  a.ctx.log('check', gates.pass ? 'all gates pass' : `gates failed: ${gates.failures.join(', ')}`, metrics, gates.pass ? 'info' : 'warn');
  const { dsl: _d, ...validation } = a.val; void _d;
  return {
    requestId: a.ctx.requestId, reactFlowDoc: doc, ir: dsl, plan: a.gen.plan, requirements: a.gen.requirements,
    coverage: a.coverage, coverageRounds: a.rounds,
    retrieval: a.retrieved && { method: a.retrieved.method, score: a.retrieved.score, ranking: a.retrieved.ranking, example: a.retrieved.example?.file },
    validation, compose: comp && (({ doc: _x, ...rest }) => rest)(comp), editOps: a.editOps,
    metrics, gates, usage: a.ctx.usage, totals: a.ctx.totals(), logs: a.ctx.logs,
  };
}

/** Edit: current IR + instruction -> IR ops (structured output, ONE call) -> applied in code -> steps 2, 4–7 again.
 *  Never sends React Flow JSON to the model (RECIPE "Editing": 20–33k chars, introduced hard errors). */
export async function editDiagram(ir: string, instruction: string, opts: PipelineOpts = {}): Promise<DiagramResult> {
  const ctx = new RunContext(opts.requestId, opts.onLog);
  const models = resolveModels(opts); const k = await getKnowledge(opts);
  const system = buildSystemPrompt(k); const t0 = Date.now();
  const r = await generateText({
    model: models.generate as LanguageModel, instructions: system, abortSignal: opts.abortSignal, timeout: TIMEOUTS.ops,
    prompt: `${readPrompt('edit.md')}\n${readPrompt('ops-format.md')}\n\n## Change request\n${instruction}\n\n## Current DSL\n${ir}`,
    output: Output.object({ schema: llmOpsSchema(EDIT_OP_NAMES) }), ...callSettings('generate', models.generate, { temperature: 0.2 }), ...ctx.telemetry('edit.ops'),
  });
  ctx.record('edit.ops', models.generate, r.totalUsage, Date.now() - t0);
  const res = await applyOps(ir, r.output.ops.slice(0, MAX_LLM_OPS), { allowDelete: true });
  ctx.log('edit', `${res.applied} ops applied, ${res.rejected} rejected`, res.results);
  const val = await validate(res.dsl, { catalog: k.catalog, repairModel: opts.repair === false ? undefined : models.generate, system, ctx });
  return finish(val.dsl, { ctx, models, opts: { ...opts, compose: opts.compose ?? false }, gen: { plan: extractPlan(val.dsl), requirements: extractRequirements(val.dsl) }, val, editOps: res.results });
}
