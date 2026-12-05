// Round 7: layout-aesthetics experiments. Compiles every case in runs/r6/{cases,holdout} with each layout variant
// (default edge style), writes public/out/r7-<case>-<variant>.json and runs/r7/metrics.jsonl, prints a table.
// Usage: npx tsx scripts/r7-layout.ts [--shot] [variant...]
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { compile } from '../src/concepts/tier-rails/index';
import type { LayoutOpts } from '../src/concepts/tier-rails/layout';
import { checkDoc } from '../src/concepts/tier-rails/analysis';

export const VARIANTS: Record<string, LayoutOpts> = {
  base: {}, w: { weights: true }, r: { reorder: true }, m: { mirror: true }, x: { ext: true }, l: { labels: true },
  best: { weights: true, mirror: true, reorder: true, labels: true },
};
// label quality: label boxes (engine labelPos, else the renderer's midpoint) hitting device boxes / other labels / other lines
function labelStats(doc: any) {
  const abs = new Map<string, { x: number; y: number }>();
  const byId = new Map(doc.nodes.map((n: any) => [n.id, n]));
  const pos = (n: any): { x: number; y: number } => { if (abs.has(n.id)) return abs.get(n.id)!; const p = n.parentId ? pos(byId.get(n.parentId)) : { x: 0, y: 0 }; const r = { x: p.x + n.position.x, y: p.y + n.position.y }; abs.set(n.id, r); return r; };
  const devs = doc.nodes.filter((n: any) => n.type === 'device').map((n: any) => { const p = pos(n); return { x1: p.x, y1: p.y, x2: p.x + n.data.width, y2: p.y + n.data.height }; });
  const center = (id: string) => { const n: any = byId.get(id); const p = pos(n); return { x: p.x + n.data.width / 2, y: p.y + n.data.height / 2 }; };
  const pts = (e: any) => e.data.points ?? [center(e.source), center(e.target)];
  const links = doc.edges.filter((e: any) => e.data?.kind !== 'flow');
  const boxes = links.filter((e: any) => e.data?.label).map((e: any) => {
    const P = pts(e); const m = P[Math.floor((P.length - 1) / 2)], m2 = P[Math.floor((P.length - 1) / 2) + 1] ?? m;
    const c = e.data.labelPos ?? { x: (m.x + m2.x) / 2, y: (m.y + m2.y) / 2 }; const w = e.data.label.length * 5.6 + 12;
    return { e, r: { x1: c.x - w / 2, y1: c.y - 8, x2: c.x + w / 2, y2: c.y + 8 } };
  });
  const hit = (a: any, b: any) => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;
  const segHit = (p: any, q: any, r: any) => { for (let t = 0; t <= 1; t += 0.05) { const x = p.x + (q.x - p.x) * t, y = p.y + (q.y - p.y) * t; if (x > r.x1 && x < r.x2 && y > r.y1 && y < r.y2) return true; } return false; };
  let labelOnBox = 0, labelOnLabel = 0, labelOnLine = 0;
  boxes.forEach((b: any, i: number) => {
    if (devs.some((d: any) => hit(b.r, { x1: d.x1 + 6, y1: d.y1 + 6, x2: d.x2 - 6, y2: d.y2 - 6 }))) labelOnBox++;
    if (boxes.some((o: any, j: number) => j !== i && hit(b.r, o.r))) labelOnLabel++;
    if (links.some((o: any) => o !== b.e && o.source !== b.e.source && (() => { const P = pts(o); for (let k = 0; k + 1 < P.length; k++) if (segHit(P[k], P[k + 1], b.r)) return true; return false; })())) labelOnLine++;
  });
  return { labels: boxes.length, labelOnBox, labelOnLabel, labelOnLine };
}
const ROOT = path.resolve(import.meta.dirname, '../..');
const args = process.argv.slice(2); const shot = args.includes('--shot');
const want = args.filter(a => !a.startsWith('--')); const vs = want.length ? want : Object.keys(VARIANTS);
const cases = ['cases', 'holdout'].flatMap(sub => fs.readdirSync(path.join(ROOT, 'runs/r6', sub)).filter(f => f.endsWith('.txt')).map(f => ({ sub, c: f.replace(/\.txt$/, '') })));
const out: any[] = []; const names: string[] = [];
const idxPath = 'public/out/index.json'; let idx = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
for (const { sub, c } of cases) {
  const ir = fs.readFileSync(path.join(ROOT, 'runs/r6', sub, `${c}.txt`), 'utf8');
  for (const v of vs) {
    const doc = await compile(ir, { layout: VARIANTS[v] }); const name = `r7-${c}-${v}`;
    doc.meta = { ...doc.meta, concept: `tier-rails layout=${v}` };
    fs.writeFileSync(`public/out/${name}.json`, JSON.stringify(doc, null, 1));
    idx = [...idx.filter((e: any) => e.name !== name), { name, concept: `layout-${v}`, title: doc.meta.title }];
    const m: any = checkDoc(doc, name);
    const sites = doc.nodes.filter((n: any) => n.type === 'group');
    const W = Math.max(...sites.map((n: any) => n.position.x + n.width)), H = Math.max(...sites.map((n: any) => n.position.y + n.height));
    out.push({ case: c, sub, v, ...m, ...labelStats(doc), area: Math.round(W * H / 1e4) }); names.push(name);
  }
}
fs.writeFileSync(idxPath, JSON.stringify(idx.sort((a: any, b: any) => a.name.localeCompare(b.name)), null, 1));
fs.mkdirSync(path.join(ROOT, 'runs/r7'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'runs/r7/metrics.jsonl'), out.map(o => JSON.stringify(o)).join('\n') + '\n');
const cols = ['labels', 'labelOnBox', 'labelOnLabel', 'labelOnLine', 'crossLinks', 'acuteX', 'bends', 'diagSegs', 'linkLen', 'area', 'edgesThruBoxes', 'flowsThruBoxes', 'overlaps'];
console.log(['case', 'v', ...cols].join('\t'));
for (const o of out) console.log([o.case, o.v, ...cols.map(k => o[k])].join('\t'));
if (shot) execSync(`printf '%s\\n' ${names.join(' ')} | xargs npx tsx scripts/shot.ts`, { stdio: 'inherit', shell: '/bin/bash' });
