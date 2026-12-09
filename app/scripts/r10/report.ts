// Metrics for every saved result (code arms + LLM arms) and copies for screenshots (public/out/r10d-<arm>-<case>.json).
import fs from 'node:fs';
import { CASES } from './cases';
import { metrics } from './metrics';
const D = '../runs/r10/docs'; const ARMS = (process.env.R10_ARMS ?? 'push,sweep,tidy,partial1,partial2,full1,full2').split(',');
const rows: any[] = []; const names: string[] = [];
for (const arm of ARMS) for (const c of CASES) {
  const f = `${D}/${arm}-${c.id}.json`; if (!fs.existsSync(f)) continue;
  const doc = JSON.parse(fs.readFileSync(f, 'utf8')); const fix = JSON.parse(fs.readFileSync(`scripts/r10/fix-${c.fix}.json`, 'utf8'));
  rows.push({ arm, case: c.id, ...metrics(fix, doc, c) });
  fs.writeFileSync(`public/out/r10d-${arm}-${c.id}.json`, JSON.stringify(doc)); names.push(`r10d-${arm}-${c.id}`);
}
fs.writeFileSync(`../runs/r10/metrics${process.env.R10_V ?? ''}.json`, JSON.stringify(rows, null, 1));
const arms = [...new Set(rows.map(r => r.arm))];
const avg = (a: any[], k: string) => (a.reduce((s, r) => s + r[k], 0) / a.length);
let md = '| strategy | cases | clean (0 overlaps) | intent kept | moved % | mean shift px | order kept % | alignment kept % | area × |\n|---|---|---|---|---|---|---|---|---|\n';
for (const a of arms) { const r = rows.filter(x => x.arm === a); md += `| ${a} | ${r.length} | ${r.filter(x => !x.overlaps && !x.outOfParent).length}/${r.length} | ${r.filter(x => !x.intent.length).length}/${r.length} | ${avg(r, 'movedPct').toFixed(0)} | ${avg(r, 'meanDisp').toFixed(0)} | ${avg(r, 'orderKept').toFixed(0)} | ${avg(r, 'alignKept').toFixed(0)} | ${avg(r, 'area').toFixed(2)} |\n`; }
fs.writeFileSync(`../runs/r10/metrics${process.env.R10_V ?? ''}.md`, md); console.log(md); fs.writeFileSync('../runs/r10/shots.txt', names.join(' '));
