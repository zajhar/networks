// Round 6: edge-style policies. Compiles every case in runs/r6/cases with each EdgeStyle, writes public/out/r6-<case>-<style>.json,
// prints geometry metrics (runs/r6/metrics.jsonl) and, with --shot, screenshots via scripts/shot.ts (dev server on :5173).
// Usage: npx tsx scripts/r6-edges.ts [--shot] [--dir=cases|holdout] [case...]
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { compile, EDGE_STYLES } from '../src/concepts/tier-rails/index';
import { checkDoc } from '../src/concepts/tier-rails/analysis';

const ROOT = path.resolve(import.meta.dirname, '../..');
const args = process.argv.slice(2); const shot = args.includes('--shot');
const sub = args.find(a => a.startsWith('--dir='))?.slice(6) ?? 'cases'; // runs/r6/<sub>: cases (tuning) or holdout
const dir = path.join(ROOT, 'runs/r6', sub);
const cases = args.filter(a => !a.startsWith('--')).length ? args.filter(a => !a.startsWith('--')) : fs.readdirSync(dir).filter(f => f.endsWith('.txt')).map(f => f.replace(/\.txt$/, ''));
const out: any[] = []; const names: string[] = [];
const idxPath = 'public/out/index.json'; let idx = fs.existsSync(idxPath) ? JSON.parse(fs.readFileSync(idxPath, 'utf8')) : [];
for (const c of cases) {
  const ir = fs.readFileSync(path.join(dir, `${c}.txt`), 'utf8');
  for (const s of EDGE_STYLES) {
    const t0 = performance.now(); const doc = await compile(ir, { edges: s }); const ms = Math.round(performance.now() - t0);
    const name = `r6-${c}-${s}`; doc.meta = { ...doc.meta, concept: `tier-rails edges=${s}` };
    fs.writeFileSync(`public/out/${name}.json`, JSON.stringify(doc, null, 1));
    idx = [...idx.filter((e: any) => e.name !== name), { name, concept: `edges-${s}`, title: doc.meta.title }];
    const m = checkDoc(doc, name); const lints = (doc.meta.notes ?? '').split('\n').filter(l => /EDGE_BLOCKED|FLOW_GAP/.test(l)).length;
    out.push({ case: c, style: s, ms, ...m, blockedOrGap: lints }); names.push(name);
  }
}
fs.writeFileSync(idxPath, JSON.stringify(idx.sort((a: any, b: any) => a.name.localeCompare(b.name)), null, 1));
fs.mkdirSync(path.join(ROOT, 'runs/r6'), { recursive: true });
fs.writeFileSync(path.join(ROOT, sub === 'cases' ? 'runs/r6/metrics.jsonl' : `runs/r6/metrics-${sub}.jsonl`), out.map(o => JSON.stringify(o)).join('\n') + '\n');
const cols = ['linkEdges', 'crossLinks', 'acuteX', 'bends', 'diagSegs', 'linkLen', 'edgesThruBoxes', 'flowsThruBoxes', 'linksThruForeignContainers', 'blockedOrGap', 'ms'];
console.log(['case', 'style', ...cols].join('\t'));
for (const o of out) console.log([o.case, o.style, ...cols.map(k => o[k])].join('\t'));
if (shot) execSync(`npx tsx scripts/shot.ts ${names.join(' ')}`, { stdio: 'inherit' });
