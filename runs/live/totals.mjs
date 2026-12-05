// Sums all live Gemini usage recorded under runs/live (+ the logged ad-hoc probes) and prices it.
// Prices: aistudio.google.com/docs/pricing (Standard tier, read 2026-12-05), USD per 1M tokens: [input, cached input, output incl. thinking].
import fs from 'node:fs'; const D = new URL('.', import.meta.url).pathname;
const PRICE = { 'gemini-3.1-pro-preview': [2.0, 0.2, 12.0], 'gemini-3.5-flash-lite': [0.3, 0.03, 2.5], 'gemini-3.8-flash': [0.75, 0.075, 3.75] };
const rows = []; const add = (src, model, calls, inp, cached, out, think = 0, note = '') => rows.push({ src, model, calls, inp, cached, out, think, note });
for (const p of ['p1', 'p2', 'p3']) for (const u of JSON.parse(fs.readFileSync(`${D}gen/${p}/result.json`, 'utf8')).usage) add(`gen ${p}`, u.model, u.calls, u.inputTokens, u.cachedInputTokens, u.outputTokens, u.reasoningTokens);
// ad-hoc calls (logged in REPORT.md); the first P1 attempt crashed before usage was written: estimated from the P1 rerun
add('gen p1 attempt 1 (est.)', 'gemini-3.1-pro-preview', 1, 5907, 0, 5670, 4268, 'estimate, run crashed');
add('gen p1 attempt 1 (est.)', 'gemini-3.5-flash-lite', 1, 1689, 0, 216, 0, 'estimate');
add('gen p1 attempt 1 ops (400)', 'gemini-3.1-pro-preview', 1, 0, 0, 0, 0, 'rejected schema, not billed');
add('schema probe', 'gemini-3.1-pro-preview', 1, 21, 0, 380, 362);
add('coverage re-check p1', 'gemini-3.5-flash-lite', 1, 1391, 0, 160, 0);
add('compose medium p2', 'gemini-3.1-pro-preview', 1, 9672, 0, 3895, 3612);
for (const tag of ['smoke', 'r1', 'r2', 'r3', 'r4', 'r5', 'r5b']) { const dir = `${D}copilot/${tag}`; if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir).filter(f => /^S\d+.*\.json$/.test(f))) { const r = JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8')); add(`copilot ${tag}`, 'gemini-3.8-flash', r.usage.calls, r.usage.input, r.usage.cached, r.usage.output, r.usage.reasoning); } }
// multi-turn conversations (scripts/live-conv.ts): copilot steps + memory summaries (fast model)
for (const tag of ['c1', 'c2']) { const dir = `${D}conv/${tag}`; if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir).filter(f => /^[AB]\.json$/.test(f))) for (const r of JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8')).rows) {
    add(`conv ${tag}`, 'gemini-3.8-flash', r.calls ?? 0, r.input ?? 0, r.cached ?? 0, r.output ?? 0);
    if (r.memoryCalls) add(`conv ${tag}`, 'gemini-3.5-flash-lite', r.memoryCalls, r.memoryIn ?? 0, 0, r.memoryOut ?? 0); } }
const agg = {}; for (const r of rows) { const k = `${r.src.split(' ').slice(0, 2).join(' ')}|${r.model}`; const a = agg[k] ??= { calls: 0, inp: 0, cached: 0, out: 0, think: 0 }; for (const x of ['calls', 'inp', 'cached', 'out', 'think']) a[x] += r[x]; }
let T = { calls: 0, inp: 0, cached: 0, out: 0, think: 0, usd: 0 };
for (const [k, a] of Object.entries(agg)) { const m = k.split('|')[1]; const p = PRICE[m] ?? [0, 0, 0]; a.usd = ((a.inp - a.cached) * p[0] + a.cached * p[1] + a.out * p[2]) / 1e6; for (const x of Object.keys(T)) T[x] += a[x]; console.log(k.padEnd(48), JSON.stringify(a)); }
console.log('TOTAL', JSON.stringify({ ...T, usd: +T.usd.toFixed(3) }), '+ 8 embedding calls (usage not reported by the API)');
