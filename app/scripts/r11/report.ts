// Round 11 report: metrics per arm for single edits and for series; copies docs to public/out/r11-<arm>-<id>.json.
import fs from 'node:fs';
import { CASES } from '../r10/cases';
import { SERIES } from './series';
import { ROOT, fixDoc, load, linkStats } from './lib';
import { metrics } from '../r10/metrics';
const code = load(`${ROOT}/code.json`); const names: string[] = []; let md = '';
const avg = (a: any[], k: string) => a.length ? a.reduce((s, r) => s + (r[k] ?? 0), 0) / a.length : NaN;
const SA = ['sweep', 'compact', 'compact2', 'h11', 'h12', 'full1', 'full2']; const rows: any[] = [];
for (const arm of SA) for (const c of CASES) { const f = `${ROOT}/docs/${arm}-${c.id}.json`; if (!fs.existsSync(f)) continue; const d = load(f);
  rows.push({ arm, id: c.id, ...metrics(fixDoc(c.fix), d, c), ...linkStats(d) }); fs.writeFileSync(`public/out/r11-${arm}-${c.id}.json`, JSON.stringify(d)); names.push(`r11-${arm}-${c.id}`); }
md += '## Single edits\n\n| arm | n | clean | intent | moved % | align % | area × | crossings | link len | bends |\n|---|---|---|---|---|---|---|---|---|---|\n';
for (const a of SA) { const r = rows.filter(x => x.arm === a); if (!r.length) continue; md += `| ${a} | ${r.length} | ${r.filter(x => !x.overlaps && !x.outOfParent).length} | ${r.filter(x => !x.intent.length).length} | ${avg(r, 'movedPct').toFixed(0)} | ${avg(r, 'alignKept').toFixed(0)} | ${avg(r, 'area').toFixed(2)} | ${avg(r, 'cross').toFixed(1)} | ${avg(r, 'linkLen').toFixed(0)} | ${avg(r, 'bends').toFixed(1)} |\n`; }
const SR = ['push', 'sweep', 'compact', 'compact2', 'h11', 'h12', 'h31', 'h32', 'fend1', 'fend2']; const srows: any[] = [];
for (const arm of SR) for (const S of SERIES) {
  const f = `${ROOT}/docs/${arm}-${S.id}.json`; if (!fs.existsSync(f)) continue; const d = load(f);
  const fails = S.steps.flatMap(s => metrics(fixDoc(S.fix), d, s).intent); const base = metrics(fixDoc(S.fix), d, { ...S.steps[0], check: {} });
  let churn = 0, polishes = 0, edits = 0;
  const cs = code.series.find((x: any) => x.arm === arm && x.id === S.id);
  if (cs) { churn = cs.steps.reduce((s: number, x: any) => s + x.mean, 0); edits = cs.steps.filter((x: any) => x.errs.length).length; }
  else { const st = load(`${ROOT}/state/${arm}-${S.id}.json`); churn = st.hist.reduce((s: number, x: any) => s + (x.mean ?? 0), 0); polishes = st.hist.filter((x: any) => x.kind === 'polish').length; edits = st.hist.filter((x: any) => x.kind === 'edit' && x.res.some((r: string) => !/ok$/.test(r))).length; if (st.i < S.steps.length) fails.push(`unfinished at step ${st.i}`); }
  srows.push({ arm, id: S.id, ...linkStats(d), area: base.area, alignKept: base.alignKept, orderKept: base.orderKept, intentFails: fails.length, failedEdits: edits, churn, polishes, clean: !base.overlaps && !base.outOfParent });
  fs.writeFileSync(`public/out/r11-${arm}-${S.id}.json`, JSON.stringify(d)); names.push(`r11-${arm}-${S.id}`);
}
md += '\n## Series (final state after 7 edits)\n\n| arm | series | clean | requests unmet | failed edits | polishes | churn px (sum of per-step mean shift) | area × start | aspect | align kept % | order kept % | crossings | link len |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|\n';
for (const r of srows) md += `| ${r.arm} | ${r.id} | ${r.clean ? 'yes' : 'NO'} | ${r.intentFails} | ${r.failedEdits} | ${r.polishes} | ${r.churn} | ${r.area} | ${r.aspect} | ${r.alignKept} | ${r.orderKept} | ${r.cross} | ${r.linkLen} |\n`;
fs.writeFileSync(`${ROOT}/metrics.json`, JSON.stringify({ rows, srows }, null, 1)); fs.writeFileSync(`${ROOT}/metrics.md`, md); fs.writeFileSync(`${ROOT}/shots.txt`, names.join(' ')); console.log(md);
