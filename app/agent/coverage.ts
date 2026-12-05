// Step 3: coverage loop — the only agentic loop worth having (RECIPE step 3), deliberately NOT a free tool loop.
//
// Why not `ToolLoopAgent` / `stopWhen` + tools (the generic AI SDK agent pattern)? Our experiments measured it:
//   - free loops optimising an objective gamed it: deleted content, replaced MLAG pairs by xN (knowledge/30 §4, R1–R3);
//   - the gain of the ops agent came from the "which requirements are still missing" feedback, not from free tool use;
//   - agents used 2–6 of 12 allowed batches anyway.
// So the loop is fixed in code: check (cheap model, structured output) -> if missing: ONE structured-output call that
// returns IR ops -> apply in code with per-op rollback and a no-delete guard -> at most 2 rounds. No numeric score is
// ever shown to the model.
import { generateText, Output, type LanguageModel } from 'ai';
import { z } from 'zod';
import { callSettings, TIMEOUTS, type RunContext } from './model';
import { readPrompt } from './prompt';
import { applyOps, COVERAGE_OP_NAMES, llmOpsSchema, MAX_LLM_OPS, type OpResult } from './ops';
import type { Requirement } from './generate';

// no minItems/maxItems in LLM-facing schemas (Gemini 400 "too many states"); the 12-item cap is applied in code
export const RequirementsSchema = z.object({ requirements: z.array(z.object({ id: z.string().describe('R1, R2, ...'), text: z.string() })) });
export const CoverageSchema = z.object({
  results: z.array(z.object({
    id: z.string().describe('requirement id, e.g. R3'),
    covered: z.boolean(),
    evidence: z.string().describe('DSL ids / line fragment that covers it, or what is missing'),
  })),
});
export type CoverageItem = z.infer<typeof CoverageSchema>['results'][number] & { text: string };
export type CoverageRound = { round: number; missing: string[]; ops: OpResult[] };
export type CoverageResult = { dsl: string; requirements: Requirement[]; coverage: CoverageItem[]; rounds: CoverageRound[] };

/** Fallback when the generation PLAN had no R-lines: extract the checklist from the USER PROMPT ONLY (tiny call). */
export async function extractRequirementsLLM(prompt: string, model: LanguageModel, ctx: RunContext): Promise<Requirement[]> {
  const t0 = Date.now();
  const r = await generateText({ model, instructions: readPrompt('requirements.md'), prompt, output: Output.object({ schema: RequirementsSchema }), timeout: TIMEOUTS.check, ...callSettings('fast', model, { temperature: 0 }), ...ctx.telemetry('coverage.extract') });
  ctx.record('coverage.extract', model, r.totalUsage, Date.now() - t0);
  return r.output.requirements.slice(0, 12).map((x, i) => ({ id: /^R\d+$/.test(x.id) ? x.id : `R${i + 1}`, text: x.text }));
}

/** The DSL without `%%` checklist/PLAN comment lines: they never count as coverage, and live on Gemini Flash-Lite the
 *  R-lines themselves made the checker answer "mentioned only in comments" for every requirement (runs/live/REPORT.md). */
export const drawnDsl = (dsl: string) => dsl.split('\n').filter(l => !/^\s*%%/.test(l)).join('\n');

export async function checkCoverage(dsl: string, reqs: Requirement[], model: LanguageModel, ctx: RunContext): Promise<CoverageItem[]> {
  const t0 = Date.now();
  const r = await generateText({
    model, instructions: readPrompt('coverage-check.md'), timeout: TIMEOUTS.check,
    prompt: `## Requirements\n${reqs.map(q => `${q.id}: ${q.text}`).join('\n')}\n\n## Diagram DSL\n${drawnDsl(dsl)}`,
    output: Output.object({ schema: CoverageSchema }), ...callSettings('fast', model, { temperature: 0 }), ...ctx.telemetry('coverage.check'),
  });
  ctx.record('coverage.check', model, r.totalUsage, Date.now() - t0);
  // every requirement gets exactly one verdict; a requirement the model skipped counts as NOT covered
  return reqs.map(q => { const v = r.output.results.find(x => x.id === q.id); return { id: q.id, text: q.text, covered: v?.covered ?? false, evidence: v?.evidence ?? 'no verdict' }; });
}

export type CoverageOpts = { checkModel: LanguageModel; opsModel: LanguageModel; system: string; ctx: RunContext; maxRounds?: number };
export async function coverageLoop(dsl0: string, reqs: Requirement[], o: CoverageOpts): Promise<CoverageResult> {
  let dsl = dsl0; const rounds: CoverageRound[] = [];
  const opsFormat = readPrompt('ops-format.md').split('\n').filter(l => !l.includes('`delete_line`')).join('\n');
  let cov = await checkCoverage(dsl, reqs, o.checkModel, o.ctx);
  for (let round = 1; round <= (o.maxRounds ?? 2); round++) {
    const missing = cov.filter(c => !c.covered);
    if (!missing.length) break;
    const t0 = Date.now();
    // same system prompt as generation: grammar + catalog, and a byte-identical prefix for implicit caching
    const r = await generateText({
      model: o.opsModel, instructions: o.system, timeout: TIMEOUTS.ops,
      prompt: `${readPrompt('coverage-ops.md')}\n${opsFormat}\n\n## Missing requirements\n${missing.map(m => `- ${m.id}: ${m.text} (checker: ${m.evidence})`).join('\n')}\n\n## Current DSL\n${dsl}`,
      output: Output.object({ schema: llmOpsSchema(COVERAGE_OP_NAMES) }), ...callSettings('generate', o.opsModel, { temperature: 0.3 }), ...o.ctx.telemetry('coverage.ops'),
    });
    o.ctx.record('coverage.ops', o.opsModel, r.totalUsage, Date.now() - t0);
    const res = await applyOps(dsl, r.output.ops.slice(0, MAX_LLM_OPS), { allowDelete: false });
    rounds.push({ round, missing: missing.map(m => m.id), ops: res.results });
    o.ctx.log('coverage', `round ${round}: ${missing.length} missing, ${res.applied} ops applied, ${res.rejected} rejected`, res.results.filter(x => !x.ok));
    if (!res.applied) break; // nothing changed: re-checking would return the same verdicts
    dsl = res.dsl;
    cov = await checkCoverage(dsl, reqs, o.checkModel, o.ctx);
  }
  return { dsl, requirements: reqs, coverage: cov, rounds };
}
