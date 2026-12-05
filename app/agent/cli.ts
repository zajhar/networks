// Diagram agent CLI (cwd = app/, or via `npm run agent -- ...`).
//   generate "<prompt>" --out <name> [--compose] [--no-coverage] [--knowledge <dir>] [--mock]
//       -> runs/agent/<name>/{ir.dsl, doc.json, result.json, screen.png} + public/out/agent-<name>.json (viewer: ?d=agent-<name>)
//   edit <name> "<instruction>" [--compose] [--knowledge <dir>] [--mock]
//       -> applies IR ops to runs/agent/<name>/ir.dsl (previous version kept as ir.v<N>.dsl), re-renders
//   knowledge check [dir]   validate catalog.json / rules.md / examples (exit 1 on errors), print token estimates
//   knowledge build [dir]   check + write <dir>/.build/{family-table.md, system-prompt.md, report.json[, embeddings.json]}
// --mock replays the stored P1 answer with ai/test mock models (no GCP credentials needed; the prompt is ignored).
// Screenshots use the existing flow (scripts/shot.ts) and need the dev server on :5173 (`npm run dev`); skipped otherwise.
import fs from 'node:fs'; import path from 'node:path'; import { execSync } from 'node:child_process';
import { generateDiagram, editDiagram, type DiagramResult, type PipelineOpts } from './pipeline';
import { AGENT_DIR, buildFamilyTable, estimateTokens, loadKnowledge } from './knowledge';
import { buildSystemPrompt, exampleVectors } from './prompt';
import { agentModels, credentialsHint, hasCredentials, modelIds, providerName } from './model';

const APP = path.resolve(AGENT_DIR, '..'); const ROOT = path.resolve(APP, '..');
const argv = process.argv.slice(2);
const flag = (f: string) => argv.includes(f);
const opt = (f: string) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
const positional = argv.filter((a, i) => !a.startsWith('--') && !['--out', '--knowledge'].includes(argv[i - 1]));

async function pipelineOpts(): Promise<PipelineOpts> {
  const o: PipelineOpts = { compose: flag('--compose'), coverage: !flag('--no-coverage'), knowledgeDir: opt('--knowledge'),
    onLog: e => console.error(`[${String(e.t).padStart(6)}ms] ${e.step.padEnd(16)} ${e.level === 'warn' ? 'WARN ' : ''}${e.msg}`) };
  if (flag('--mock')) { const m = await import('./fixtures/mock-models'); o.models = { generate: m.mockGenerate(), fast: m.mockFast() }; }
  else { if (!hasCredentials()) console.error(`WARN no credentials for provider ${providerName()} (${credentialsHint()}; or use --mock). Trying anyway...`); console.error(`provider ${providerName()} models ${JSON.stringify(modelIds())}`); }
  return o;
}

async function devServerUp() { try { const r = await fetch('http://localhost:5173/', { signal: AbortSignal.timeout(1500) }); return r.ok; } catch { return false; } }

async function writeOut(name: string, r: DiagramResult) {
  const dir = path.join(ROOT, 'runs/agent', name); fs.mkdirSync(dir, { recursive: true });
  const viewName = `agent-${name}`;
  fs.writeFileSync(path.join(dir, 'ir.dsl'), r.ir);
  fs.writeFileSync(path.join(dir, 'doc.json'), JSON.stringify(r.reactFlowDoc, null, 1));
  const { reactFlowDoc: _doc, ...rest } = r; void _doc;
  fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(rest, null, 1));
  // the existing viewer / shot flow reads public/out/<name>.json + index.json
  fs.writeFileSync(path.join(APP, 'public/out', `${viewName}.json`), JSON.stringify(r.reactFlowDoc, null, 1));
  const idxPath = path.join(APP, 'public/out/index.json'); const idx = fs.existsSync(idxPath) ? JSON.parse(fs.readFileSync(idxPath, 'utf8')) : [];
  fs.writeFileSync(idxPath, JSON.stringify([...idx.filter((e: any) => e.name !== viewName), { name: viewName, concept: 'agent', title: r.reactFlowDoc.meta?.title ?? viewName }].sort((a: any, b: any) => a.name.localeCompare(b.name)), null, 1));
  if (await devServerUp()) {
    execSync(`npx tsx scripts/shot.ts ${viewName}`, { cwd: APP, stdio: 'inherit' });
    fs.copyFileSync(path.join(ROOT, 'screens', `${viewName}.png`), path.join(dir, 'screen.png'));
  } else console.error('dev server not running on :5173: screenshot skipped (npm run dev, then npx tsx scripts/shot.ts ' + viewName + ')');
  console.log(JSON.stringify({ out: path.relative(ROOT, dir), view: `http://localhost:5173/?d=${viewName}`, gates: r.gates, metrics: r.metrics, coverage: r.coverage?.map(c => `${c.id}:${c.covered ? 'ok' : 'MISSING'}`).join(' '), totals: r.totals }, null, 1));
}

async function knowledgeCmd(sub: string, dir?: string) {
  const k = await loadKnowledge(dir);
  for (const i of k.issues) console.log(`${i.level.toUpperCase().padEnd(5)} ${path.relative(process.cwd(), i.file)}${i.path ? ` [${i.path}]` : ''}: ${i.message}`);
  const table = buildFamilyTable(k.catalog); const sys = buildSystemPrompt(k);
  const report = {
    source: k.source, devices: k.catalog.devices.length, families: new Set(k.catalog.devices.map(d => d.family)).size, sample: !!k.catalog.sample,
    tokens: { familyTable: estimateTokens(table), rules: estimateTokens(k.rules), systemPrompt: estimateTokens(sys), examples: Object.fromEntries(k.examples.map(e => [e.file, estimateTokens(e.text)])) },
    note: 'tokens ≈ chars/4. The system prompt is a byte-identical prefix on every call: with Vertex implicit caching repeated requests bill it at the cached-token rate.',
    errors: k.issues.filter(i => i.level === 'error').length, warnings: k.issues.filter(i => i.level === 'warn').length,
  };
  if (sub === 'build' && dir) {
    const out = path.join(path.resolve(dir), '.build'); fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'family-table.md'), table + '\n'); fs.writeFileSync(path.join(out, 'system-prompt.md'), sys);
    if (hasCredentials() && modelIds().embed !== 'off' && k.examples.length) {
      const idx = await exampleVectors(k.examples, agentModels().embed!); fs.writeFileSync(path.join(out, 'embeddings.json'), JSON.stringify(idx));
      (report as any).embeddings = `${idx.items.length} example vectors (${idx.model})`;
    } else (report as any).embeddings = 'skipped (no credentials or DIAGRAM_EMBED_MODEL=off): computed lazily on first request, keyword fallback offline';
    fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 1));
  }
  console.log(JSON.stringify(report, null, 1));
  if (report.errors) process.exit(1);
}

const [cmd, ...rest] = positional;
if (cmd === 'generate' && rest[0]) {
  const name = opt('--out') ?? `d${Date.now().toString(36)}`;
  await writeOut(name, await generateDiagram(rest.join(' '), await pipelineOpts()));
} else if (cmd === 'edit' && rest[0] && rest[1]) {
  const dir = path.join(ROOT, 'runs/agent', rest[0]); const irPath = path.join(dir, 'ir.dsl');
  if (!fs.existsSync(irPath)) { console.error(`no ${path.relative(ROOT, irPath)}: run generate first`); process.exit(1); }
  const ir = fs.readFileSync(irPath, 'utf8');
  let v = 1; while (fs.existsSync(path.join(dir, `ir.v${v}.dsl`))) v++; fs.writeFileSync(path.join(dir, `ir.v${v}.dsl`), ir);
  await writeOut(rest[0], await editDiagram(ir, rest.slice(1).join(' '), await pipelineOpts()));
} else if (cmd === 'knowledge' && (rest[0] === 'check' || rest[0] === 'build')) {
  await knowledgeCmd(rest[0], rest[1] ?? process.env.DIAGRAM_KNOWLEDGE_DIR);
} else {
  console.error('usage: generate "<prompt>" --out <name> [--compose] [--no-coverage] [--knowledge <dir>] [--mock]\n       edit <name> "<instruction>" [--compose] [--knowledge <dir>] [--mock]\n       knowledge check|build [dir]');
  process.exit(1);
}
