// Tool CLI for the agentic (V3) orchestration arm. Every call is logged to ../runs/orch/<run>/trace.jsonl.
// Usage (run id via env RUN=<id>, concept fixed to tier-rails):
//   npx tsx scripts/orch-cli.ts catalog [query]          -> catalog rows matching query (role/model/notes), or all
//   npx tsx scripts/orch-cli.ts compile <dslFile>        -> compiles, returns lint report (score + issues by element id)
//   npx tsx scripts/orch-cli.ts submit <dslFile>         -> final answer (compiles, records, ends the run)
import fs from 'node:fs'; import path from 'node:path';
import { ARISTA } from '../src/catalog/arista';
import { computeMetrics } from './metrics';
const RUN = process.env.RUN ?? 'default';
const dir = path.resolve(`../runs/orch/${RUN}`); fs.mkdirSync(dir, { recursive: true });
const trace = (o: object) => fs.appendFileSync(`${dir}/trace.jsonl`, JSON.stringify({ t: new Date().toISOString(), ...o }) + '\n');
const [cmd, arg] = process.argv.slice(2);
const compiles = () => fs.existsSync(`${dir}/trace.jsonl`) ? fs.readFileSync(`${dir}/trace.jsonl`, 'utf8').split('\n').filter(l => l.includes('"cmd":"compile"')).length : 0;
if (cmd === 'catalog') {
  const q = (arg ?? '').toLowerCase();
  const rows = ARISTA.filter(d => !q || JSON.stringify(d).toLowerCase().includes(q));
  trace({ cmd, q, n: rows.length });
  console.log(rows.map(d => `${d.model} | ${d.series}-series | ${d.buffer} buffer | roles: ${d.roles.join(', ')} | ${d.ports} | ${d.notes}`).join('\n') || 'no match');
} else if (cmd === 'compile' || cmd === 'submit') {
  if (cmd === 'compile' && compiles() >= 4) { console.log('BUDGET EXHAUSTED: max 4 compiles. Call submit with your best file now.'); process.exit(0); }
  const { compile } = await import('../src/concepts/tier-rails/index.ts');
  const text = fs.readFileSync(arg, 'utf8');
  const n = compiles() + 1;
  const doc = await compile(text);
  const m = computeMetrics(doc);
  const name = cmd === 'submit' ? `orch-${RUN}` : `orch-${RUN}-draft${n}`;
  fs.writeFileSync(`public/out/${name}.json`, JSON.stringify(doc, null, 1));
  fs.copyFileSync(arg, `${dir}/${cmd === 'submit' ? 'final' : 'draft' + n}.dsl.txt`);
  trace({ cmd, file: arg, lint: m.lintScore, name });
  const d = m.details as any;
  const issues: string[] = [];
  for (const p of d.overlapPairs ?? []) issues.push(`overlap: ${JSON.stringify(p)}`);
  for (const p of d.containment ?? []) issues.push(`outside parent: ${JSON.stringify(p)}`);
  for (const p of d.groupOverlaps ?? []) issues.push(`group overlap: ${JSON.stringify(p)}`);
  for (const p of d.throughNode ?? []) issues.push(`edge through node: ${JSON.stringify(p)}`);
  for (const [k, v] of Object.entries(d.crossingsPerEdge ?? {}).sort((a: any, b: any) => b[1] - a[1]).slice(0, 8)) if ((v as number) > 0) { const e = doc.edges.find((x: any) => x.id === k); issues.push(`link ${e ? e.source + ' -> ' + e.target : k} has ${v} crossings`); }
  for (const p of d.unknownSku ?? []) issues.push(`unknown SKU: ${JSON.stringify(p)}`);
  for (const p of (d.longLabels ?? []).slice(0, 6)) issues.push(`long label: ${JSON.stringify(p)}`);
  const notes = (doc.meta?.notes ?? '').split('\n').filter((l: string) => /warn|error|skip|unknown|ignored/i.test(l)).slice(0, 10);
  console.log(`LINT SCORE ${m.lintScore}/100 | devices ${m.counts.devices} edges ${m.counts.edges} crossings ${m.crossings} aspect ${m.aspect}`);
  console.log(`penalties: ${JSON.stringify(m.penalties)}`);
  if (notes.length) console.log('compiler warnings:\n' + notes.join('\n'));
  console.log(issues.length ? 'issues:\n' + issues.join('\n') : 'issues: none');
  if (cmd === 'submit') console.log('SUBMITTED. Stop now.');
} else { console.log('commands: catalog [query] | compile <file> | submit <file>'); }
