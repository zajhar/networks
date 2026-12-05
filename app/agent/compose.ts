// Step 5 (optional): composition correction. Code renders -> TEXT geometry report + ASCII map (no screenshots: text
// beat full PNG / thumbnail / schematic image in R5, knowledge/30 §5) -> ONE structured-output call returning a position
// DELTA (≤60 items) -> merged onto the engine layout -> the engine RE-ROUTES everything (step 6 stays in code:
// "LLM placement + code routing was never worse than code alone, 24/24 pairs").
import { generateText, Output, type LanguageModel } from 'ai';
import { z } from 'zod';
import { compile, type LayoutOverride } from '../src/concepts/tier-rails/index';
import { analyseDoc, checkDoc, exportElements, formatElements, mergeDelta, sortParents, textReport, type CheckMetrics, type LayoutDelta } from '../src/concepts/tier-rails/analysis';
import { callSettings, TIMEOUTS, type RunContext } from './model';
import { readPrompt } from './prompt';

export const MAX_MOVES = 60;
// Vertex structured output has no z.record: the model returns a list, code turns it into {items:{id:{...}}}
export const ComposeSchema = z.object({
  // no maxItems (Gemini "too many states" 400); movesToDelta caps at MAX_MOVES in code
  moves: z.array(z.object({ id: z.string(), x: z.number().optional(), y: z.number().optional(), w: z.number().optional(), h: z.number().optional() })),
});
export const movesToDelta = (moves: z.infer<typeof ComposeSchema>['moves']): LayoutDelta =>
  ({ items: Object.fromEntries(moves.slice(0, MAX_MOVES).map(({ id, ...r }) => [id, Object.fromEntries(Object.entries(r).filter(([, v]) => typeof v === 'number' && isFinite(v)))])) });

/** The corrector's user message: engine layout (one item per line) + elements + text problem report. */
export async function composeInput(dsl: string) {
  const { doc, elements, engineLayout } = await exportElements(dsl);
  const report = textReport(analyseDoc(doc, elements));
  const layoutTxt = Object.entries(engineLayout.items).map(([id, it]) => `${JSON.stringify(id)}:${JSON.stringify(it)}`).join('\n');
  return { doc, elements, engineLayout, report, message: `## ENGINE LAYOUT\n${layoutTxt}\n\n## ELEMENTS\n${formatElements(elements)}\n## PROBLEM REPORT\n${report}` };
}

/** Re-route the DSL on an absolute position override (the same API keeps user drags: RECIPE step 7). */
export async function routeWithOverride(dsl: string, override?: LayoutOverride) {
  const doc = await compile(dsl, override ? { override } : {}); sortParents(doc.nodes); return doc;
}

export type ComposeResult = { doc: any; delta: LayoutDelta; override?: LayoutOverride; accepted: boolean; unknownIds: string[]; before: CheckMetrics; after: CheckMetrics };
export async function compose(dsl: string, o: { model: LanguageModel; ctx: RunContext }): Promise<ComposeResult> {
  const inp = await composeInput(dsl);
  const before = checkDoc(inp.doc, 'engine');
  const t0 = Date.now();
  const r = await generateText({
    model: o.model, instructions: readPrompt('compose.md'), prompt: inp.message, timeout: TIMEOUTS.ops,
    output: Output.object({ schema: ComposeSchema }), ...callSettings('compose', o.model, { temperature: 0.2 }), ...o.ctx.telemetry('compose'),
  });
  o.ctx.record('compose', o.model, r.totalUsage, Date.now() - t0);
  const delta = movesToDelta(r.output.moves);
  const { items, unknown } = mergeDelta(inp.engineLayout.items, inp.elements, delta);
  const doc = await routeWithOverride(dsl, items as LayoutOverride);
  const after = checkDoc(doc, 'composed');
  // hard gates must not get worse; otherwise keep the pure-code layout
  const accepted = after.overlaps <= before.overlaps && after.edgesThruBoxes <= before.edgesThruBoxes && after.outOfParent <= before.outOfParent;
  o.ctx.log('compose', `${Object.keys(delta.items ?? {}).length} moves${unknown.length ? `, unknown ids ${unknown.join(',')}` : ''}; crossLinks ${before.crossLinks}->${after.crossLinks}, aspect ${before.aspect}->${after.aspect}; ${accepted ? 'accepted' : 'REJECTED (hard gate worse)'}`, { reportTokens: Math.ceil(inp.report.length / 4) });
  return accepted
    ? { doc, delta, override: items as LayoutOverride, accepted, unknownIds: unknown, before, after }
    : { doc: inp.doc, delta, accepted, unknownIds: unknown, before, after };
}
