// Step 1: ONE streaming call -> requirement checklist (%% R1..Rn) + PLAN (%% PLAN:) + Tier Rails DSL.
// DSL rather than JSON because it streams line by line (render site by site) and is the format the engine parses;
// R2 showed DSL ≈ JSON ≈ YAML when the engine owns geometry (knowledge/30 §2). One call, never split into stages
// (knowledge/30 §4: multi-stage and parallel per-site generation were worse / fragile; R8, knowledge/34: a separate
// design-brief call as context lost 3-4 W of 16, -0.8, because call 2 obeys the brief over the user).
import { streamText, type LanguageModel } from 'ai';
import { callSettings, TIMEOUTS, type RunContext } from './model';

export type Requirement = { id: string; text: string };
export type LineKind = 'requirement' | 'plan' | 'dsl';
export type GenerateOpts = {
  model: LanguageModel; system: string; user: string; ctx: RunContext;
  temperature?: number; maxOutputTokens?: number; abortSignal?: AbortSignal;
  /** called once per COMPLETED line as the stream arrives (progressive render: e.g. re-compile on every `end`) */
  onLine?: (line: string, kind: LineKind) => void;
};
export type GenerateResult = { text: string; dsl: string; requirements: Requirement[]; plan: string[]; finishReason: string };

export const lineKind = (l: string): LineKind => /^\s*%%\s*R\d+\s*[:.)-]/.test(l) ? 'requirement' : /^\s*(%%|\/\/|#)/.test(l) ? 'plan' : 'dsl';

/** R1..Rn from `%% R1: text` lines (also tolerates `R1.` / `R1)` / `R1 -`). */
export function extractRequirements(text: string): Requirement[] {
  const out: Requirement[] = [];
  for (const l of text.split('\n')) { const m = /^\s*%%\s*(R\d+)\s*[:.)-]\s*(.+?)\s*$/.exec(l); if (m && !out.some(r => r.id === m[1])) out.push({ id: m[1], text: m[2] }); }
  return out;
}
export const extractPlan = (text: string) => text.split('\n').filter(l => lineKind(l) === 'plan').map(l => l.replace(/^\s*%%\s*(PLAN:)?\s*/, ''));
/** Strip markdown fences / prose the model may wrap around the DSL (the parser tolerates them too). */
export const cleanDsl = (text: string) => text.replace(/\r/g, '').replace(/^\s*```[a-z]*\s*$/gim, '').trim() + '\n';

/** Turns a text-delta stream into completed lines. */
export async function* linesOf(deltas: AsyncIterable<string>): AsyncGenerator<string> {
  let buf = '';
  for await (const d of deltas) { buf += d; let i: number; while ((i = buf.indexOf('\n')) >= 0) { yield buf.slice(0, i); buf = buf.slice(i + 1); } }
  if (buf.length) yield buf;
}

export async function generateDsl(o: GenerateOpts): Promise<GenerateResult> {
  const t0 = Date.now(); let err: unknown;
  const r = streamText({
    model: o.model, instructions: o.system, prompt: o.user,
    // Gemini counts thinking tokens against maxOutputTokens: keep headroom for high thinking + a ~3k-token DSL
    maxOutputTokens: o.maxOutputTokens ?? 24000, abortSignal: o.abortSignal, timeout: TIMEOUTS.generate,
    ...callSettings('generate', o.model, { temperature: o.temperature ?? 0.4 }),
    ...o.ctx.telemetry('generate'),
    onError: ({ error }) => { err = error; },
  });
  const lines: string[] = [];
  for await (const line of linesOf(r.textStream)) { lines.push(line); o.onLine?.(line, lineKind(line)); }
  if (err) throw err;
  const [usage, finishReason] = await Promise.all([r.totalUsage, r.finishReason]);
  o.ctx.record('generate', o.model, usage, Date.now() - t0);
  const text = lines.join('\n');
  const requirements = extractRequirements(text);
  o.ctx.log('generate', `${lines.length} lines, ${requirements.length} requirements, finish=${finishReason}`);
  if (finishReason === 'length') o.ctx.log('generate', 'output truncated at maxOutputTokens', undefined, 'warn');
  return { text, dsl: cleanDsl(text), requirements, plan: extractPlan(text), finishReason };
}
