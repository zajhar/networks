// Parity check: each format's worked example must compile to the same AppDiagram as the rails DSL example.
// Run: cd app && npx tsx ../runs/r2/formats-dev/check.mts
import fs from 'node:fs'; import path from 'node:path';
import { compile as rails } from '../../../app/src/concepts/tier-rails/index';
import * as json from '../../../app/src/concepts/tr-json/index';
import * as yaml from '../../../app/src/concepts/tr-yaml/index';
import * as mermaid from '../../../app/src/concepts/tr-mermaid/index';

const dir = path.dirname(new URL(import.meta.url).pathname);
const rd = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8');
// the worked example must also be byte-identical to the one embedded in each PROMPT.md
const promptExample = (concept: string, fence: string) => {
  const f = path.join(dir, `../../../app/src/concepts/${concept}/PROMPT.md`); if (!fs.existsSync(f)) return ''; const p = fs.readFileSync(f, 'utf8');
  const m = p.match(new RegExp('## Worked example[^\\n]*\\n```' + fence + '\\n([\\s\\S]*?)```'));
  return m ? m[1] : '';
};
const summary = (d: Awaited<ReturnType<typeof rails>>) => {
  const byType: Record<string, number> = {}; for (const n of d.nodes) byType[n.type ?? '?'] = (byType[n.type ?? '?'] ?? 0) + 1;
  const byKind: Record<string, number> = {}; for (const e of d.edges) { const k = String(e.data?.kind); byKind[k] = (byKind[k] ?? 0) + 1; }
  return { nodes: d.nodes.length, edges: d.edges.length, byType, byKind };
};
const strip = (d: Awaited<ReturnType<typeof rails>>) => JSON.stringify({ nodes: d.nodes, edges: d.edges });

const ref = await rails(rd('bank.rails'));
console.log('tier-rails (control)', JSON.stringify(summary(ref)));
console.log('  notes:', (ref.meta.notes ?? '').split('\n').filter(l => !l.startsWith('PLAN')).join(' | ') || '-');
let ok = true;
for (const [name, mod, file, fence] of [['tr-json', json, 'bank.json', 'json'], ['tr-yaml', yaml, 'bank.yaml', 'yaml'], ['tr-mermaid', mermaid, 'bank.mmd', 'mermaid']] as const) {
  const src = rd(file);
  const inPrompt = promptExample(name, fence);
  const notes: string[] = [];
  const dsl = mod.toDsl(src, notes);
  fs.writeFileSync(path.join(dir, `${name}.out.rails`), dsl);
  const d = await mod.compile(src);
  const s = summary(d);
  const same = strip(d) === strip(ref);
  ok &&= same && inPrompt.trim() === src.trim();
  console.log(`${name.padEnd(20)} ${JSON.stringify(s)}`);
  console.log(`  counts ${s.nodes === ref.nodes.length && s.edges === ref.edges.length ? 'MATCH' : 'DIFF'} | full nodes+edges ${same ? 'IDENTICAL' : 'DIFFERENT'} | prompt example ${inPrompt.trim() === src.trim() ? 'in sync' : 'OUT OF SYNC'}`);
  const fmt = notes.filter(n => n.startsWith('FMT'));
  console.log('  format notes:', fmt.join(' | ') || '-');
  const other = (d.meta.notes ?? '').split('\n').filter(l => l && !l.startsWith('FMT') && !l.startsWith('PLAN'));
  console.log('  engine notes:', other.join(' | ') || '-');
}
// robustness: malformed inputs must not throw
const bad: [string, typeof json.compile, string][] = [
  ['json trailing commas + comments + fence', json.compile, '```json\n' + rd('bank.json').replace(/\]\s*\n\s*\}/g, '],\n}').replace('"title"', '// c\n"title"') + '\n```'],
  ['json truncated', json.compile, rd('bank.json').slice(0, 3000)],
  ['json garbage', json.compile, 'sorry, no'],
  ['yaml bad indent', yaml.compile, rd('bank.yaml').replace('    label: DC1 Primary', '   label: DC1 Primary')],
  ['yaml garbage', yaml.compile, ': : ['],
  ['mermaid fenced + inline defs', mermaid.compile, '```mermaid\n' + rd('bank.mmd') + '\nnet_isp["Dual ISP"] --> dc1_be\n```'],
  ['mermaid garbage', mermaid.compile, 'graph LR\n  a --> b'],
];
for (const [n, f, s] of bad) {
  try { const d = await f(s); console.log(`robust ${n}: ${d.nodes.length} nodes, ${d.edges.length} edges; notes: ${(d.meta.notes ?? '').split('\n').filter(l => l.startsWith('FMT')).slice(0, 3).join(' | ') || '-'}`); }
  catch (e) { ok = false; console.log(`robust ${n}: THREW ${(e as Error).message}`); }
}
console.log(ok ? 'PARITY OK' : 'PARITY FAILED');
