// Round-2 orchestration tool CLI (arms C-agent / C-vision / C-patch ...). Run from app/.
// Env: RUN=<run id> (required), PROMPT=p1..p4 (coverage checklist, default p1), CONCEPT=<concept id> (default tier-rails).
// Every call is logged to ../runs/r2/orch/<RUN>/trace.jsonl.
//   npx tsx scripts/orch2.ts compile <file>  -> compile, save public/out/<RUN>-draftN.json, print score2, hard errors by
//                                              element LABEL, real crossings, coverage missing ids, CONTENT GUARD vs draft1
//   npx tsx scripts/orch2.ts render <file>   -> same as compile + screenshot ../runs/r2/orch/<RUN>/draftN.png (dev server :5173)
//   npx tsx scripts/orch2.ts submit <file>   -> final; refused if it removes any device/flow/panel present in draft1, unless
//                                              the file has a line `%% justify-removal: <reason>`; saves public/out/<RUN>.json
// Budget: at most 4 drafts (compile + render calls together). submit is always allowed.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import type { AppDiagram } from '../src/harness/types';
import { computeMetrics2, describeIssues, content } from './metrics2';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUN = process.env.RUN;
const PROMPT = process.env.PROMPT ?? 'p1';
const CONCEPT = process.env.CONCEPT ?? 'tier-rails';
const MAX_DRAFTS = 4;
const [cmd, file] = process.argv.slice(2);
if (!RUN || !['compile', 'render', 'submit'].includes(cmd ?? '') || !file) {
  console.log('usage: RUN=<id> PROMPT=p1..p4 [CONCEPT=tier-rails] npx tsx scripts/orch2.ts compile|render|submit <file>'); process.exit(1);
}
const dir = path.resolve(APP, '..', 'runs', 'r2', 'orch', RUN); fs.mkdirSync(dir, { recursive: true });
const traceFile = path.join(dir, 'trace.jsonl');
const trace = (o: object) => fs.appendFileSync(traceFile, JSON.stringify({ t: new Date().toISOString(), run: RUN, prompt: PROMPT, concept: CONCEPT, ...o }) + '\n');
const drafts = () => fs.existsSync(traceFile) ? fs.readFileSync(traceFile, 'utf8').split('\n').filter(l => /"cmd":"(compile|render)"/.test(l) && !l.includes('"refused"')).length : 0;

function saveOut(name: string, doc: AppDiagram) {
  const byId = new Map(doc.nodes.map(n => [n.id, n]));
  const depth = (n: any, k = 0): number => n.parentId && byId.has(n.parentId) && k < 50 ? 1 + depth(byId.get(n.parentId), k + 1) : 0;
  doc.nodes.sort((a, b) => depth(a) - depth(b)); // React Flow: parents first
  const out = path.join(APP, 'public/out'); fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(doc, null, 1));
  const idxPath = path.join(out, 'index.json');
  const idx = fs.existsSync(idxPath) ? JSON.parse(fs.readFileSync(idxPath, 'utf8')) : [];
  const entry = { name, concept: CONCEPT, title: doc.meta?.title ?? name };
  fs.writeFileSync(idxPath, JSON.stringify([...idx.filter((e: any) => e.name !== name), entry].sort((a: any, b: any) => a.name.localeCompare(b.name)), null, 1));
}

// content guard: what draft1 had that this doc lost
type Snap = { devices: string[]; flows: string[]; panels: string[] };
const snap = (doc: AppDiagram): Snap => { const c = content(doc); return { devices: c.deviceLabels, flows: c.flowList.map(f => f.title), panels: c.panelList }; };
function guard(doc: AppDiagram) {
  const f = path.join(APP, 'public/out', `${RUN}-draft1.json`);
  if (!fs.existsSync(f)) return null;
  const a = snap(JSON.parse(fs.readFileSync(f, 'utf8'))), b = snap(doc);
  const minus = (x: string[], y: string[]) => x.filter(v => !y.includes(v));
  return { devices: minus(a.devices, b.devices), flows: minus(a.flows, b.flows), panels: minus(a.panels, b.panels) };
}

async function screenshot(name: string, png: string) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 2200, height: 1400 }, deviceScaleFactor: 1.5 });
    await page.goto(`http://localhost:5173/?d=${name}&shot=1`);
    await page.waitForSelector('.react-flow__node', { timeout: 15000 });
    await page.waitForTimeout(900);
    await page.screenshot({ path: png });
  } finally { await browser.close(); }
}

const t0 = performance.now();
const text = fs.readFileSync(file, 'utf8');
if (cmd !== 'submit' && drafts() >= MAX_DRAFTS) {
  trace({ cmd, file, refused: 'budget' });
  console.log(`BUDGET EXHAUSTED: max ${MAX_DRAFTS} compiles/renders. Call submit with your best file now.`); process.exit(0);
}
const mod = await import(path.join(APP, 'src/concepts', CONCEPT, 'index.ts'));
const doc: AppDiagram = await mod.compile(text);
const m = computeMetrics2(doc, PROMPT);
const issues = describeIssues(doc, m);
const g = guard(doc);
const lost = g ? [...g.devices.map(x => `device "${x}"`), ...g.flows.map(x => `flow "${x}"`), ...g.panels.map(x => `panel ${x}`)] : [];

if (cmd === 'submit') {
  const justify = text.split('\n').find(l => /^\s*%%\s*justify-removal\s*:/i.test(l));
  if (lost.length && !justify) {
    trace({ cmd, file, refused: 'content-loss', lost, score2: m.score2 });
    console.log(`SUBMIT REFUSED: compared with draft1 this file removes ${lost.length} item(s):\n  - ${lost.join('\n  - ')}`);
    console.log('Restore them, or add a line `%% justify-removal: <why>` if the removal is intended, then submit again.');
    process.exit(0);
  }
  saveOut(RUN, doc);
  fs.copyFileSync(file, path.join(dir, 'final.txt'));
  trace({ cmd, file, name: RUN, score2: m.score2, hardErrors: m.hardErrors, crossingsReal: m.crossingsReal, coverage: m.coverage, content: m.content, lost, justify: justify?.trim(), ms: Math.round(performance.now() - t0) });
  console.log(`SUBMITTED ${RUN}: SCORE2 ${m.score2}/100 | coverage ${m.coverage!.matched}/${m.coverage!.total}${lost.length ? ` | removals justified: ${justify!.trim()}` : ''}. Stop now.`);
  process.exit(0);
}

const n = drafts() + 1;
const name = `${RUN}-draft${n}`;
saveOut(name, doc);
fs.copyFileSync(file, path.join(dir, `draft${n}.txt`));
let png: string | undefined;
if (cmd === 'render') { png = path.join(dir, `draft${n}.png`); await screenshot(name, png); }
trace({ cmd, file, name, draft: n, score2: m.score2, hardErrors: m.hardErrors, crossingsReal: m.crossingsReal, coverage: m.coverage, content: m.content, lost, png, ms: Math.round(performance.now() - t0) });

const c = m.content;
console.log(`DRAFT ${n}/${MAX_DRAFTS} | SCORE2 ${m.score2}/100 | hard errors ${m.hardErrors} | real crossings ${m.crossingsReal} | long labels ${m.labelTruncation}`);
console.log(`content: devices ${c.devices}, pairs ${c.pairs}, flows ${c.flows} (${c.flowHops} hops), panels ${m.details.panelList.join(',') || 'none'}, BoM rows ${c.bomRows}, risks ${c.riskCount}`);
console.log(`coverage ${m.coverage!.matched}/${m.coverage!.total}${m.coverage!.missing.length ? ' | MISSING: ' + m.coverage!.missing.join(', ') : ''}`);
const lints = (doc.meta?.notes ?? '').split('\n').filter(l => l && !l.startsWith('PLAN:')).slice(0, 12);
if (lints.length) console.log('compiler warnings:\n  ' + lints.join('\n  '));
console.log(issues.hard.length ? 'hard errors:\n  ' + issues.hard.join('\n  ') : 'hard errors: none');
console.log(issues.crossings.length ? 'real crossings:\n  ' + issues.crossings.slice(0, 12).join('\n  ') + (issues.crossings.length > 12 ? `\n  ... ${issues.crossings.length - 12} more` : '') : 'real crossings: none');
if (m.details.longLabels.length) console.log('long labels (>22 chars, may truncate):\n  ' + m.details.longLabels.slice(0, 6).join('\n  '));
if (n === 1) console.log('CONTENT GUARD: this is draft1 (baseline for the guard).');
else console.log(lost.length ? `CONTENT GUARD: removed since draft1:\n  - ${lost.join('\n  - ')}` : 'CONTENT GUARD: nothing removed since draft1.');
if (png) console.log(`PNG: ${png}`);
if (n >= MAX_DRAFTS) console.log('Draft budget used up: submit next.');
