// Round 8: does a separate "design the network first" call help the DSL call? (knowledge/34-two-stage-brief.md)
//   one    production step 1: ONE call writes R1..Rn + PLAN + DSL
//   notes  call 1: free architect design notes (A to Z, <=500 words); call 2: step 1 with the notes as context
//   dec    call 1: compact design decisions only (<=15 bullets, no extras); call 2: step 1 with them as context
// Coverage loop and compose are OFF in every variant, so only generation differs. Repair (validate) stays on.
// Run (cwd app/): npx tsx --env-file=.env scripts/r8-brief.ts [variants] [--reps 2] [--prompts p1,p2,p3,p4]
import fs from 'node:fs'; import path from 'node:path';
import { generateText } from 'ai';
import { generateDiagram } from '../agent/pipeline';
import { agentModels, callSettings, RunContext, TIMEOUTS } from '../agent/model';
import { loadKnowledge, buildFamilyTable } from '../agent/knowledge';

const ROOT = path.resolve(import.meta.dirname, '../..'); const OUT = path.join(ROOT, 'runs/r8');
const argv = process.argv.slice(2); const opt = (f: string) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
const variants = argv.filter((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'));
const V = variants.length ? variants : ['one', 'notes', 'dec'];
const reps = Number(opt('--reps') ?? 2); const prompts = (opt('--prompts') ?? 'p1,p2,p3,p4').split(',');

const ROLE = 'You are a senior Arista network architect. You design; someone else will draw the diagram from your notes.';
const BRIEF: Record<string, string> = {
  notes: `${ROLE}
Design the network for the request end to end: sites, tiers per site, device roles with Arista families/SKUs and counts,
redundancy, inter-site links and speeds, routing/overlay, the 2-3 traffic flows that matter, risks. Bullets, at most
500 words. No diagram syntax, no coordinates.`,
  dec: `${ROLE}
Write ONLY the design decisions a diagram author needs, at most 15 short bullets (<= 200 words): sites; tiers per site
with device family and count; redundancy (pairs); inter-site links with speed; the 2-3 key end-to-end flows. Do not add
components the user did not ask for unless redundancy or the request needs them. No diagram syntax.`,
};

const models = agentModels(); const k = await loadKnowledge(); const table = buildFamilyTable(k.catalog);
fs.mkdirSync(OUT, { recursive: true });
const idxPath = path.join(ROOT, 'app/public/out/index.json');

async function one(p: string, v: string, rep: number) {
  const name = `r8-${p}-${v}-${rep}`; const dir = path.join(OUT, name);
  if (fs.existsSync(path.join(dir, 'result.json'))) return console.error(`skip ${name}`);
  const prompt = fs.readFileSync(path.join(ROOT, 'runs/prompts', `${p}.txt`), 'utf8');
  const t0 = Date.now(); let brief: string | undefined; const bctx = new RunContext();
  if (v !== 'one') {
    const r = await generateText({ model: models.generate, instructions: `${BRIEF[v]}\n\n## Device families\n${table}`, prompt,
      maxOutputTokens: 16000, timeout: TIMEOUTS.generate, ...callSettings('generate', models.generate, { temperature: 0.4 }) });
    bctx.record('brief', models.generate, r.totalUsage, Date.now() - t0); brief = r.text;
  }
  const res = await generateDiagram(prompt, { coverage: false, compose: false, knowledge: k, models, designBrief: brief });
  fs.mkdirSync(dir, { recursive: true });
  if (brief) fs.writeFileSync(path.join(dir, 'brief.md'), brief);
  fs.writeFileSync(path.join(dir, 'ir.dsl'), res.ir);
  const usage = [...bctx.usage, ...res.usage];
  const doc = res.reactFlowDoc;
  const row = { name, p, v, rep, ms: Date.now() - t0, usage, gates: res.gates, req: res.requirements.length,
    nodes: doc.nodes.filter((n: any) => n.type !== 'group').length, edges: doc.edges.length, dslLines: res.ir.split('\n').length,
    briefWords: brief ? brief.split(/\s+/).length : 0, crossLinks: (res.metrics as any)?.crossLinks, hardLeft: res.validation.dropped.length };
  fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify({ ...row, requirements: res.requirements, plan: res.plan }, null, 1));
  fs.writeFileSync(path.join(ROOT, 'app/public/out', `${name}.json`), JSON.stringify(doc, null, 1));
  const idx = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
  fs.writeFileSync(idxPath, JSON.stringify([...idx.filter((e: any) => e.name !== name), { name, concept: 'agent', title: doc.meta?.title ?? name }].sort((a: any, b: any) => a.name.localeCompare(b.name)), null, 1));
  fs.appendFileSync(path.join(OUT, 'runs.jsonl'), JSON.stringify(row) + '\n');
  console.error(`done ${name} ${Math.round(row.ms / 1000)}s nodes=${row.nodes} gates=${res.gates.pass}`);
}

const jobs = prompts.flatMap(p => V.flatMap(v => Array.from({ length: reps }, (_, r) => () => one(p, v, r + 1))));
let next = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  while (next < jobs.length) {
    const j = jobs[next++];
    for (let a = 0; a < 2; a++) { try { await j(); break; } catch (e: any) { console.error(`FAIL (try ${a + 1}): ${String(e?.message ?? e).slice(0, 200)}`); } }
  }
}));
