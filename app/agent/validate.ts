// Step 2: parse + validate (code). Tolerant: repair, never throw. Every repair / drop / lint is logged because they
// drive grammar growth (RECIPE step 2). Auto-fix in code first; at most ONE repair LLM call, only for hard errors that
// code could not fix (RECIPE: "Rare").
import { generateText, type LanguageModel } from 'ai';
import { compile } from '../src/concepts/tier-rails/index';
import { matchModel } from '../src/concepts/tier-rails/parse';
import { matchSku, type DeviceCatalog } from './knowledge';
import { callSettings, TIMEOUTS, type RunContext } from './model';
import { cleanDsl } from './generate';
import { readPrompt } from './prompt';

/** Lint codes that mean "the diagram lost or mis-wired something" (hard) vs cosmetic / auto-handled (soft). */
export const HARD = /\b(UNKNOWN_REF|DUP_ID|DUP_SITE|BAD_LIKE|BAD_MESH|BAD_FLOW|BAD_GROUP|NESTED_GROUP|EMPTY_GROUP|ITEM_ID|UNPARSED|ROW_OUTSIDE_SITE)\b/;
export const hardLints = (lints: string[]) => lints.filter(l => HARD.test(l));
export async function lintsOf(dsl: string): Promise<string[]> {
  try { const d = await compile(dsl); return (d.meta.notes ?? '').split('\n').filter(l => l && !l.startsWith('PLAN:') && !l.startsWith('OVERRIDE')); }
  catch (e: any) { return [`L0 UNPARSED compile threw: ${e?.message ?? e}`]; }
}

export type ValidateResult = {
  dsl: string; lints: string[]; hard: string[];
  repairs: string[];   // code auto-fixes applied (normalisations, ref fixes, SKU matches)
  dropped: string[];   // hard errors left: the engine skips those items/links
  repairCall: boolean;
};

const MULT: Record<string, number> = { k: 1e3, K: 1e3, m: 1e6, M: 1e6 };
const replaceTokenOnLine = (dsl: string, ln: number, from: string, to: string) => {
  const ls = dsl.split('\n'); const l = ls[ln - 1]; if (l === undefined) return dsl;
  const re = new RegExp(`(^|[\\s>:@|,])${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[\\s>|,])`);
  if (!re.test(l)) return dsl; ls[ln - 1] = l.replace(re, `$1${to}`); return ls.join('\n');
};

/** Pure code fixes; returns the fixed DSL plus a log of what changed. Loops until stable (max 3 passes). */
export async function autoFix(dsl0: string, catalog?: DeviceCatalog) {
  const repairs: string[] = [];
  // 1. counts with k/M suffix (x10M, x5k): the parser only accepts integers (knowledge/30 §1: agents wrote 10000)
  let dsl = cleanDsl(dsl0).replace(/(^|[\s|,])[x×](\d+(?:\.\d+)?)([kKmM])(?=[\s|,\]]|$)/gm, (_, p, n, u) => { const v = Math.round(+n * MULT[u]); repairs.push(`count x${n}${u} -> x${v}`); return `${p}x${v}`; });
  for (let pass = 0; pass < 3; pass++) {
    const lints = await lintsOf(dsl); let changed = false;
    for (const l of lints) {
      // 2. UNKNOWN_REF with exactly one engine suggestion -> rewrite the ref on that line
      //    (pair members `x.1` / `x.2` collapse onto the pair `x`)
      let m = /^L(\d+) UNKNOWN_REF (?:flow |risk @)?(\S+) \(did you mean (.+)\?\)$/.exec(l);
      if (m) {
        const sug = m[3].split(/,\s*/); const uniq = [...new Set(sug.map(x => x.replace(/\.[12]$/, '')).filter(x => sug.includes(x)))];
        if (uniq.length === 1) { const nx = replaceTokenOnLine(dsl, +m[1], m[2], uniq[0]); if (nx !== dsl) { repairs.push(`L${m[1]} ref ${m[2]} -> ${uniq[0]}`); dsl = nx; changed = true; } }
        continue;
      }
      // 3. UNKNOWN_MODEL -> fuzzy match against the FULL company catalog, rewritten to an engine-known SKU when possible
      m = /^L(\d+) UNKNOWN_MODEL (\S+) kept as text$/.exec(l);
      if (m && catalog) {
        const hit = matchSku(m[2], catalog);
        if (hit && hit.device.sku !== m[2]) { const nx = replaceTokenOnLine(dsl, +m[1], m[2], hit.device.sku); if (nx !== dsl) { repairs.push(`L${m[1]} model ${m[2]} -> ${hit.device.sku} (${hit.how})`); dsl = nx; changed = true; } }
        else if (hit && !matchModel(hit.device.sku)) repairs.push(`L${m[1]} model ${m[2]} is in the company catalog but not in the engine catalog: rendered as text`);
      }
    }
    if (!changed) break;
  }
  return { dsl, repairs };
}

export type ValidateOpts = { catalog?: DeviceCatalog; repairModel?: LanguageModel; system?: string; ctx: RunContext };
export async function validate(dsl0: string, o: ValidateOpts): Promise<ValidateResult> {
  let { dsl, repairs } = await autoFix(dsl0, o.catalog);
  let lints = await lintsOf(dsl); let hard = hardLints(lints); let repairCall = false;
  if (hard.length && o.repairModel && o.system) {
    repairCall = true; const t0 = Date.now();
    o.ctx.log('validate', `${hard.length} unfixable hard errors -> 1 repair call`, hard);
    try {
      const r = await generateText({
        model: o.repairModel, instructions: o.system, timeout: TIMEOUTS.generate,
        prompt: `${readPrompt('repair.md')}\n## Errors\n${hard.map(h => `- ${h}`).join('\n')}\n\n## DSL (line numbers in errors refer to this text)\n${dsl}`,
        ...callSettings('generate', o.repairModel, { temperature: 0.2 }), ...o.ctx.telemetry('validate.repair'),
      });
      o.ctx.record('validate.repair', o.repairModel, r.totalUsage, Date.now() - t0);
      const fixed = await autoFix(r.text, o.catalog); const fl = await lintsOf(fixed.dsl);
      if (hardLints(fl).length < hard.length) { dsl = fixed.dsl; repairs.push('repair call accepted', ...fixed.repairs); lints = fl; hard = hardLints(fl); }
      else o.ctx.log('validate', 'repair call did not reduce hard errors: ignored', hardLints(fl), 'warn');
    } catch (e: any) { o.ctx.log('validate', `repair call failed: ${e?.message ?? e}`, undefined, 'warn'); }
  }
  o.ctx.log('validate', `${repairs.length} repairs, ${lints.length} lints (${hard.length} hard)`, { repairs, lints });
  return { dsl, lints, hard, repairs, dropped: hard, repairCall };
}
