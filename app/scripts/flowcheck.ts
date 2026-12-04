// Usage: npx tsx scripts/flowcheck.ts [--write] -> compiles the r2 A-dsl/A-json/A-yaml outputs + area-map samples in-process,
// prints per-file lint counts (FLOW_GAP, EDGE_BLOCKED, all lints) and metrics2 hardErrors. --write also writes public/out/r3eng-*.json.
import fs from 'node:fs'; import path from 'node:path';
import { computeMetrics2 } from './metrics2';
const write = process.argv.includes('--write');
const R = path.resolve('../runs');
const jobs: [string, string, string][] = [];
for (const f of fs.readdirSync(`${R}/r2/out`).sort()) {
  const m = f.match(/^A-(dsl|json|yaml)-(p\d)-r\d+\.txt$/); if (!m) continue;
  jobs.push([m[1] === 'dsl' ? 'tier-rails' : `tr-${m[1]}`, `${R}/r2/out/${f}`, `r3eng-${f.replace(/\.txt$/, '')}`]);
}
jobs.push(['area-map', `${R}/area-map/p1.out.txt`, 'r3eng-am-p1'], ['area-map', `${R}/area-map/p2.out.txt`, 'r3eng-am-p2'], ['area-map', `${R}/area-map/dev/dev2.ir`, 'r3eng-am-dev2']);
const tot = { gap: 0, blocked: 0, lints: 0, hard: 0, fail: 0 };
const rows: any[] = [];
for (const [concept, file, out] of jobs) {
  try {
    const mod = await import(path.resolve(`src/concepts/${concept}/index.ts`));
    const doc = await mod.compile(fs.readFileSync(file, 'utf8'));
    const raw = doc.meta?.notes ?? ''; let notes: string[];
    try { const j = JSON.parse(raw); notes = [...(j.repairs ?? []), ...(j.lints ?? [])]; } catch { notes = raw.split('\n').filter((l: string) => l && !l.startsWith('PLAN:')); }
    const gap = notes.filter(l => /FLOW_GAP|FLOW_HOP_NO_LINK/.test(l)).length, blocked = notes.filter(l => /EDGE_BLOCKED/.test(l)).length;
    const byId = new Map(doc.nodes.map((n: any) => [n.id, n]));
    const depth = (n: any): number => n.parentId && byId.has(n.parentId) ? 1 + depth(byId.get(n.parentId)) : 0;
    doc.nodes.sort((a: any, b: any) => depth(a) - depth(b));
    const pid = (path.basename(file).match(/p\d/) ?? ['p1'])[0];
    const m2 = computeMetrics2(doc, pid);
    const flows = doc.edges.filter((e: any) => e.data?.kind === 'flow').length;
    rows.push({ out, gap, blocked, lints: notes.length, hard: m2.hardErrors, flowEdges: flows });
    tot.gap += gap; tot.blocked += blocked; tot.lints += notes.length; tot.hard += m2.hardErrors;
    if (write) {
      fs.writeFileSync(`public/out/${out}.json`, JSON.stringify(doc, null, 1));
      const idxPath = 'public/out/index.json'; const idx = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
      fs.writeFileSync(idxPath, JSON.stringify([...idx.filter((e: any) => e.name !== out), { name: out, concept, title: doc.meta?.title ?? out }].sort((a: any, b: any) => a.name.localeCompare(b.name)), null, 1));
    }
  } catch (e: any) { tot.fail++; rows.push({ out, FAIL: String(e?.message ?? e).slice(0, 120) }); }
}
for (const r of rows) console.log(JSON.stringify(r));
console.log('TOTAL', JSON.stringify(tot));
