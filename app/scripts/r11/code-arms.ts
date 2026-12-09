// Round 11 code arms. Singles (r10 cases): sweep, compact (= sweep + code compaction). Series: push, sweep, compact
// (compaction after every step). Writes runs/r11/docs/<arm>-<id>.json and runs/r11/code.json (per-step stats).
import fs from 'node:fs';
import { CASES } from '../r10/cases';
import { SERIES } from './series';
import { compaction } from '../../src/copilot/geometry';
import { ROOT, applyStep, compact, fixDoc, linkStats, churn } from './lib';
import { metrics } from '../r10/metrics';
const out: any = { singles: [], series: [] };
// R11_PRODUCT=1: only the product arm (sweep + built-in compactAfter, current code) -> docs/product-*
if (process.env.R11_PRODUCT) {
  for (const c of CASES) { const d = (await applyStep(fixDoc(c.fix), c, 'sweep')).doc; fs.writeFileSync(`${ROOT}/docs/product-${c.id}.json`, JSON.stringify(d)); console.log('product', c.id, JSON.stringify({ ...metrics(fixDoc(c.fix), d, c), ...linkStats(d) })); }
  for (const S of SERIES) { let doc = fixDoc(S.fix); for (const st of S.steps) { const r = await applyStep(doc, st, 'sweep'); doc = r.doc; const bad = r.res.filter(x => !/ok$/.test(x)); if (bad.length) console.log(st.id, bad); } fs.writeFileSync(`${ROOT}/docs/product-${S.id}.json`, JSON.stringify(doc)); const fails = S.steps.flatMap(s => metrics(fixDoc(S.fix), doc, s).intent); console.log('product', S.id, JSON.stringify({ ...linkStats(doc), fails })); }
  process.exit(0);
}
compaction.on = false; // the bench arms below were judged without the built-in compaction
for (const c of CASES) {
  const sw = (await applyStep(fixDoc(c.fix), c, 'sweep')).doc; fs.writeFileSync(`${ROOT}/docs/sweep-${c.id}.json`, JSON.stringify(sw));
  const cp = compact(structuredClone(sw)); fs.writeFileSync(`${ROOT}/docs/compact-${c.id}.json`, JSON.stringify(cp));
  const c2 = compact(structuredClone(sw), 40, { rows: true }); fs.writeFileSync(`${ROOT}/docs/compact2-${c.id}.json`, JSON.stringify(c2));
  for (const [arm, d] of [['sweep', sw], ['compact', cp], ['compact2', c2]] as const) out.singles.push({ arm, id: c.id, ...metrics(fixDoc(c.fix), d, c), ...linkStats(d) });
}
for (const S of SERIES) for (const arm of (process.env.R11_SERIES_ARMS ?? 'push,sweep,compact,compact2').split(',')) {
  let doc = fixDoc(S.fix); const steps: any[] = [];
  for (const st of S.steps) {
    const prev = doc; const r = await applyStep(doc, st, arm === 'push' ? 'push' : 'sweep'); doc = r.doc; if (arm === 'compact') doc = compact(doc); if (arm === 'compact2') doc = compact(doc, 40, { rows: true });
    const bad = r.res.filter(x => !/ok$/.test(x)); const fails = S.steps.slice(0, S.steps.indexOf(st) + 1).flatMap(s => metrics(fixDoc(S.fix), doc, s).intent);
    steps.push({ step: st.id, ...churn(prev, doc), ...linkStats(doc), errs: bad, intentFails: fails });
    console.log(arm.padEnd(7), st.id, JSON.stringify(steps.at(-1)));
  }
  fs.writeFileSync(`${ROOT}/docs/${arm}-${S.id}.json`, JSON.stringify(doc));
  out.series.push({ arm, id: S.id, steps, final: { ...metrics(fixDoc(S.fix), doc, { ...S.steps[0], check: {} }), ...linkStats(doc) } });
}
fs.writeFileSync(`${ROOT}/code.json`, JSON.stringify(out, null, 1));
for (const r of out.singles) console.log(r.arm.padEnd(7), r.id, `ov${r.overlaps} intent ${r.intent.length ? 'FAIL ' + r.intent : 'ok'} moved ${r.movedPct}% align ${r.alignKept} area ${r.area} aspect ${r.aspect} cross ${r.cross} len ${r.linkLen}`);
