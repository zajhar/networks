// Round-3 "constructive tool-calling agent" harness: the agent builds a tier-rails diagram incrementally through OPS
// (like AI SDK tool calls) instead of writing the whole DSL at once. Run from app/. Op format: ../runs/r3/ops-build.md.
// Env: RUN=<run id> (required), PROMPT=p1|p2|p3 (coverage checklist, default p1). State: ../runs/r3/orch/<RUN>/state.txt
//   npx tsx scripts/orch3.ts ops <opsFile>  apply an ops batch (JSON lines) to state.txt; per-op ok/FAIL (an op that adds
//                                           compiler errors is reverted), then compact status (no DSL)
//   npx tsx scripts/orch3.ts show           print the current state DSL
//   npx tsx scripts/orch3.ts render         compile + screenshot ../runs/r3/orch/<RUN>/stepN.png (dev server :5173)
//   npx tsx scripts/orch3.ts submit         final.txt + public/out/r3-<RUN>.json + ../screens/r3-<RUN>.png (only if state compiles)
// Budget: max 12 ops calls, 3 render calls. Every call is logged to trace.jsonl.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import type { AppDiagram } from '../src/harness/types';
import { computeMetrics2, describeIssues, coverageItems } from './metrics2';
import { parse, type IR } from '../src/concepts/tier-rails/parse';
import { compile } from '../src/concepts/tier-rails/index';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUN = process.env.RUN; const PROMPT = process.env.PROMPT ?? 'p1';
const MAX_OPS = 12, MAX_RENDER = 3;
const [cmd, opsFile] = process.argv.slice(2);
if (!RUN || !/^[\w.-]+$/.test(RUN) || !['p1', 'p2', 'p3'].includes(PROMPT) || !['ops', 'show', 'render', 'submit'].includes(cmd ?? '') || (cmd === 'ops' && !opsFile)) {
  console.log('usage: RUN=<id> PROMPT=p1|p2|p3 npx tsx scripts/orch3.ts ops <opsFile> | show | render | submit'); process.exit(1);
}
const dir = path.resolve(APP, '..', 'runs', 'r3', 'orch', RUN); fs.mkdirSync(dir, { recursive: true });
const stateFile = path.join(dir, 'state.txt');
if (!fs.existsSync(stateFile)) fs.writeFileSync(stateFile, '');
const traceFile = path.join(dir, 'trace.jsonl');
const trace = (o: object) => fs.appendFileSync(traceFile, JSON.stringify({ t: new Date().toISOString(), run: RUN, prompt: PROMPT, cmd, ...o }) + '\n');
const used = (c: string) => fs.existsSync(traceFile) ? fs.readFileSync(traceFile, 'utf8').split('\n').filter(l => l.includes(`"cmd":"${c}"`) && !l.includes('"refused"')).length : 0;

// ---------- compile + lints ----------
const ERR = /^(UNPARSED|BAD_\w+|NESTED_GROUP|EMPTY_GROUP|ITEM_\w+|DUP_\w+|ROW_OUTSIDE_SITE|UNKNOWN_REF|UNKNOWN_TOKEN|UNKNOWN_ATTR|FLOW_BUDGET)\b/;
type Comp = { doc?: AppDiagram; ir?: IR; errors: string[]; warns: string[]; exc?: string };
async function comp(text: string): Promise<Comp> {
  try {
    const ir = parse(text); const doc = await compile(text);
    const lints = (doc.meta?.notes ?? '').split('\n').filter(l => l && !l.startsWith('PLAN:'));
    const strip = (l: string) => l.replace(/^L\d+\s+/, '');
    return { doc, ir, errors: lints.filter(l => ERR.test(strip(l))), warns: lints.filter(l => !ERR.test(strip(l))) };
  } catch (e: any) { return { errors: [], warns: [], exc: String(e?.message ?? e).slice(0, 200) }; }
}
const noLn = (xs: string[]) => xs.map(l => l.replace(/^L\d+\s+/, ''));
function newOnes(before: string[], after: string[]) { // multiset difference ignoring line numbers
  const m = new Map<string, number>(); for (const x of noLn(before)) m.set(x, (m.get(x) ?? 0) + 1);
  const out: string[] = [];
  for (const [i, x] of noLn(after).entries()) { const n = m.get(x) ?? 0; if (n > 0) m.set(x, n - 1); else out.push(after[i]); }
  return out;
}
const compilesOk = (c: Comp) => !c.exc && !c.errors.length && !!c.ir?.sites.length && !!c.doc?.nodes.some(n => n.type === 'device');

// ---------- DSL structure helpers ----------
const RE_SITE = /^\s*site\s+([\w-]+)/, RE_END = /^\s*end\s*$/;
const RE_LINK = /^\s*(\S+)\s+(-w-|-p-|--|==|~~|\.\.|>>)\s+(\S+)\s*(".*")?\s*$/;
const RE_FLOW = /^\s*flow\s/, RE_PANEL = /^\s*panel\s/, RE_PITEM = /^\s*(row\s*:|[-*])/;
const RE_ROW = /^\s*([A-Za-z][\w-]*)\s*:\s*(.*)$/;
const q = (s: string) => `"${String(s).replace(/"/g, "'")}"`;
type Block = { id: string; start: number; end: number }; // end = index of the `end` line (or start if body-less)
function sites(L: string[]): Block[] {
  const out: Block[] = [];
  for (let i = 0; i < L.length; i++) {
    const m = L[i].match(RE_SITE); if (!m) continue;
    let e = i;
    for (let j = i + 1; j < L.length; j++) { if (RE_END.test(L[j])) { e = j; break; } if (RE_SITE.test(L[j])) break; }
    out.push({ id: m[1], start: i, end: e }); i = e;
  }
  return out;
}
const inSite = (L: string[], i: number) => sites(L).some(b => i > b.start && i < b.end);
function lastIdx(L: string[], pred: (l: string, i: number) => boolean) { let r = -1; L.forEach((l, i) => { if (pred(l, i)) r = i; }); return r; }
function afterSites(L: string[]) { // insertion index right after the last site block, else after the header lines
  const s = sites(L); if (s.length) return s[s.length - 1].end + 1;
  const first = L.findIndex(l => RE_LINK.test(l) || RE_FLOW.test(l) || RE_PANEL.test(l));
  return first >= 0 ? first : L.length;
}
function globalLinkAt(L: string[]) {
  const s = sites(L); const tail = s.length ? s[s.length - 1].end : -1;
  const li = lastIdx(L, (l, i) => i > tail && RE_LINK.test(l) && !inPanel(L, i));
  if (li >= 0) return li + 1;
  return afterSites(L);
}
function inPanel(L: string[], i: number) { for (let j = i; j >= 0; j--) { if (RE_PANEL.test(L[j])) return true; if (!RE_PITEM.test(L[j])) return false; } return false; }
function flowAt(L: string[]) {
  const fi = lastIdx(L, l => RE_FLOW.test(l)); if (fi >= 0) return fi + 1;
  const pi = L.findIndex(l => RE_PANEL.test(l)); if (pi >= 0) return pi;
  return L.length;
}
function siteOf(L: string[], id: string) { return sites(L).find(b => b.id === id); }
function tierOrder(L: string[]): string[] { try { return parse(L.join('\n')).tiers.map(t => t.id); } catch { return []; } }
function setAttr(header: string, k: string, v: string | number | undefined) {
  if (v === undefined || v === null || v === '') return header;
  const val = k === 'sub' || k === 'caption' ? q(String(v)) : String(v);
  const re = new RegExp(`\\s${k}=("[^"]*"|\\S+)`);
  return re.test(header) ? header.replace(re, ` ${k}=${val}`) : `${header} ${k}=${val}`;
}
const tiersLine = (t: any) => typeof t === 'string' ? (t.trim().startsWith('tiers') ? t.trim() : `tiers ${t.trim()}`)
  : Array.isArray(t) ? `tiers ${t.map((x: any) => typeof x === 'string' ? x : `${x.id}:${q(x.label)}`).join(' ')}`
  : `tiers ${Object.entries(t ?? {}).map(([k, v]) => `${k}:${q(String(v))}`).join(' ')}`;

// ---------- ops ----------
function applyOp(L: string[], op: any): string { // mutates L, returns '' or an error
  const need = (...ks: string[]) => { const miss = ks.filter(k => op[k] === undefined || op[k] === ''); if (miss.length) throw new Error(`missing field(s): ${miss.join(', ')}`); };
  switch (op.op) {
    case 'title': {
      need('text');
      const line = `title ${q(op.text)}${op.sub ? ` sub=${q(op.sub)}` : ''}`;
      const i = L.findIndex(l => /^\s*title\s/.test(l));
      if (i >= 0) L[i] = line; else L.splice(0, 0, line);
      return '';
    }
    case 'tiers': {
      need('tiers'); const line = tiersLine(op.tiers);
      const i = L.findIndex(l => /^\s*tiers\s/.test(l));
      if (i >= 0) L[i] = line; else { const t = L.findIndex(l => /^\s*title\s/.test(l)); L.splice(t + 1, 0, line); }
      return '';
    }
    case 'plan': { need('text'); const t = lastIdx(L, (l, i) => /^\s*(title|tiers|%%)/.test(l) && !inSite(L, i)); L.splice(t + 1, 0, ...String(op.text).split('\n').map(x => `%% ${x.replace(/^%%\s*/, '')}`)); return ''; }
    case 'add_site': {
      let block: string[];
      if (op.text) {
        block = String(op.text).replace(/\s+$/, '').split('\n');
        if (!RE_SITE.test(block[0])) return 'text must start with "site ID ..."';
        if (!RE_END.test(block[block.length - 1])) block.push('end');
      } else {
        need('id', 'label', 'at');
        let h = `site ${op.id} ${q(op.label)} at=${String(op.at).replace(/\s/g, '')}`;
        for (const k of ['span', 'kind', 'tone', 'like']) h = setAttr(h, k, op[k]);
        if (op.caption) h = setAttr(h, 'caption', op.caption);
        const rows: string[] = Array.isArray(op.rows) ? op.rows : op.rows ? String(op.rows).split('\n') : [];
        block = [h, ...rows.map(r => '  ' + r.trim()), 'end'];
      }
      const id = block[0].match(RE_SITE)![1];
      if (siteOf(L, id)) return `site ${id} already exists (use set_site / add_row)`;
      let at = afterSites(L);
      if (op.before) { const b = siteOf(L, op.before); if (b) at = b.start; }
      L.splice(at, 0, ...block); return '';
    }
    case 'set_site': {
      need('id'); const b = siteOf(L, op.id); if (!b) return `no site ${op.id}`;
      let h = L[b.start];
      if (op.label) h = h.replace(/^(\s*site\s+[\w-]+\s+)"[^"]*"/, `$1${q(op.label)}`);
      for (const k of ['at', 'span', 'kind', 'tone', 'like', 'caption']) h = setAttr(h, k, k === 'at' && op.at ? String(op.at).replace(/\s/g, '') : op[k]);
      L[b.start] = h; return '';
    }
    case 'delete_site': {
      need('id'); const b = siteOf(L, op.id); if (!b) return `no site ${op.id}`;
      L.splice(b.start, b.end - b.start + 1); return '';
    }
    case 'add_row': case 'add_items': {
      need('site', 'tier', 'items'); const b = siteOf(L, op.site); if (!b) return `no site ${op.site} (add_site first)`;
      if (b.end === b.start) { L.splice(b.start + 1, 0, 'end'); b.end = b.start + 1; }
      const items = (Array.isArray(op.items) ? op.items : [op.items]).map((x: string) => String(x).trim()).join(' | ');
      const tier = String(op.tier).toLowerCase();
      const rows: { i: number; tier: string }[] = [];
      for (let i = b.start + 1; i < b.end; i++) { const m = L[i].match(RE_ROW); if (m && !RE_LINK.test(L[i]) && !/^\s*mesh\s/.test(L[i])) rows.push({ i, tier: m[1].toLowerCase() }); }
      const ex = rows.find(r => r.tier === tier);
      if (ex) { L[ex.i] = `${L[ex.i].replace(/\s+$/, '')} | ${items}`; return ''; }
      const order = tierOrder(L); const rank = (t: string) => { const k = order.indexOf(t); return k < 0 ? 999 : k; };
      const nxt = rows.find(r => rank(r.tier) > rank(tier));
      const at = nxt ? nxt.i : rows.length ? rows[rows.length - 1].i + 1 : b.start + 1;
      L.splice(at, 0, `  ${tier}: ${items}`); return '';
    }
    case 'add_link': case 'add_mesh': {
      const texts: string[] = [];
      if (op.text) texts.push(...String(op.text).split('\n').map(s => s.trim()).filter(Boolean));
      else if (op.op === 'add_mesh') { need('site', 'from', 'to'); texts.push(`mesh ${op.from} ${op.type ?? '--'} ${op.to}${op.label ? ' ' + q(op.label) : ''}`); }
      else { need('a', 'b'); texts.push(`${op.a} ${op.type ?? '--'} ${op.b}${op.label ? ' ' + q(op.label) : ''}`); }
      for (const t of texts) {
        if (/^mesh\s/.test(t)) { if (!op.site) return 'mesh needs "site"'; if (!/^mesh\s+\S+\s+(-w-|-p-|--|==|~~|\.\.|>>)\s+\S+\s*(".*")?$/.test(t)) return `bad mesh syntax: ${t}`; }
        else if (!RE_LINK.test(t)) return `bad link syntax (A OP B "label", OP one of -- == ~~ .. >> -w- -p-): ${t}`;
      }
      if (op.site) {
        const b = siteOf(L, op.site); if (!b) return `no site ${op.site}`;
        if (b.end === b.start) { L.splice(b.start + 1, 0, 'end'); b.end = b.start + 1; }
        L.splice(b.end, 0, ...texts.map(t => '  ' + t));
      } else L.splice(globalLinkAt(L), 0, ...texts);
      return '';
    }
    case 'add_flow': {
      let line: string;
      if (op.text) line = String(op.text).trim().startsWith('flow') ? String(op.text).trim() : `flow ${String(op.text).trim()}`;
      else { need('id', 'label', 'hops'); const hops = Array.isArray(op.hops) ? op.hops : String(op.hops).split(/\s*>\s*/); line = `flow ${op.id} ${q(op.label)}${op.tone ? ` tone=${op.tone}` : ''}: ${hops.join(' > ')}`; }
      L.splice(flowAt(L), 0, line); return '';
    }
    case 'add_panel': {
      need('kind', 'title');
      if (L.some(l => RE_PANEL.test(l) && l.includes(q(op.title)))) return `panel "${op.title}" already exists`;
      const cols = op.columns ? (Array.isArray(op.columns) ? op.columns.join(' | ') : String(op.columns)) : '';
      L.push(`panel ${op.kind} ${q(op.title)}${cols ? ` table: ${cols}` : ''}`);
      for (const r of op.rows ?? []) L.push(Array.isArray(r) ? `  row: ${r.join(' | ')}` : `  - ${q(r)}`);
      return '';
    }
    case 'add_panel_row': {
      need('panel');
      const hs = L.map((l, i) => [l, i] as const).filter(([l]) => RE_PANEL.test(l));
      let hit = hs.filter(([l]) => l.trim().split(/\s+/)[1] === op.panel);
      if (hit.length !== 1) hit = hs.filter(([l]) => l.includes(String(op.panel)));
      if (hit.length !== 1) return `"panel" must name exactly one panel by kind or title (found ${hit.length}): ${op.panel}`;
      let at = hit[0][1] + 1; while (at < L.length && RE_PITEM.test(L[at])) at++;
      const rows: string[] = [];
      if (op.cells) rows.push(`  row: ${(Array.isArray(op.cells) ? op.cells : [op.cells]).join(' | ')}`);
      for (const r of op.rows ?? []) rows.push(Array.isArray(r) ? `  row: ${r.join(' | ')}` : `  - ${q(r)}`);
      if (op.text) rows.push(`  - ${q(op.text)}${op.ref ? ' @' + op.ref : ''}`);
      if (!rows.length) return 'give "cells" (table row), "rows" or "text" (+ optional "ref")';
      L.splice(at, 0, ...rows); return '';
    }
    // ---- line-level ops (as in runs/r2/edit-ops.md) ----
    case 'add_line': {
      need('after', 'text'); const texts = String(op.text).split('\n');
      const exact = L.map((l, i) => [l.trim(), i] as const).filter(([l]) => l === String(op.after).trim()).map(([, i]) => i);
      if (exact.length > 1) return `"after" matches ${exact.length} lines exactly; make it unique`;
      if (exact.length === 1) { const i = exact[0]; const ind = /^\s+/.test(L[i]) || RE_SITE.test(L[i]) ? '  ' : ''; L.splice(i + 1, 0, ...texts.map(t => (/^\s/.test(t) ? '' : ind) + t)); return ''; }
      const b = siteOf(L, String(op.after).trim()); if (!b) return `"after" is neither an exact existing line nor a site id: ${op.after}`;
      if (b.end === b.start) { L.splice(b.start + 1, 0, 'end'); b.end = b.start + 1; }
      L.splice(b.end, 0, ...texts.map(t => (/^\s/.test(t) ? t : '  ' + t))); return '';
    }
    case 'replace_line': case 'delete_line': {
      need('match'); const hits = L.map((l, i) => [l, i] as const).filter(([l]) => l.includes(op.match)).map(([, i]) => i);
      if (!hits.length) return `no line contains "${op.match}"`;
      if (hits.length > 1 && !op.all) return `"${op.match}" matches ${hits.length} lines; make it unique or set all:true`;
      if (op.op === 'replace_line') need('text');
      for (const i of [...hits].reverse()) {
        if (op.op === 'delete_line') L.splice(i, 1);
        else { const ind = /^\s/.test(op.text) ? '' : (L[i].match(/^\s*/)?.[0] ?? ''); L.splice(i, 1, ...String(op.text).split('\n').map((t: string) => ind + t)); }
      }
      return '';
    }
    default: return `unknown op "${op.op}"`;
  }
}
function readOps(file: string): { op: any; src: string; err?: string }[] {
  const raw = fs.readFileSync(file, 'utf8').replace(/^\s*```\w*\s*$/gm, '').trim();
  if (raw.startsWith('[')) { try { return JSON.parse(raw).map((o: any) => ({ op: o, src: JSON.stringify(o) })); } catch { /* fall back to lines */ } }
  return raw.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('//') && !l.startsWith('#'))
    .map(l => { try { return { op: JSON.parse(l.replace(/,\s*$/, '')), src: l }; } catch (e: any) { return { op: null, src: l, err: `bad JSON: ${e.message}` }; } });
}

// ---------- status ----------
const outBuf: string[] = []; const say = (x: string) => outBuf.push(x);
const flush = () => { console.log(outBuf.join('\n')); outBuf.length = 0; };
function status(text: string, c: Comp) {
  const lines = text.split('\n').filter(l => l.trim()).length;
  if (c.exc) { say(`STATUS: ${lines} lines | COMPILE EXCEPTION: ${c.exc}`); return {}; }
  const ir = c.ir!, doc = c.doc!; const m = computeMetrics2(doc, PROMPT); const k = m.content;
  const ok = compilesOk(c);
  say(`STATUS: ${lines} lines | compiles: ${c.exc || c.errors.length ? 'NO' : 'yes'} | submit-ready: ${ok ? 'yes' : 'no'}${ir.sites.length ? '' : ' (no sites yet)'}`);
  say(`title: ${ir.title}${ir.sub ? ` | sub: ${ir.sub}` : ''} | tiers: ${ir.tiers.map(t => t.id).join(' ')}`);
  const ids = (s: IR['sites'][number]) => s.rows.map(r => `${r.tier}(${r.items.map(it => it.kind === 'grp' ? `[${it.id}:${it.children!.map(x => x.id).join(',')}]` : it.id).join(',')})`).join(' ');
  say(`sites ${ir.sites.length}:`); for (const s of ir.sites) say(`  ${s.id} at=${s.col},${s.row}${s.span > 1 ? ` span=${s.span}` : ''}${s.kind !== 'site' ? ` ${s.kind}` : ''}${s.like ? ` like=${s.like}` : ''}: ${ids(s) || '(empty)'}`);
  const panels = ir.panels.map(p => `${p.kind}(${p.rows.length + p.items.length})`).join(' ');
  say(`counts: devices ${k.devices} boxes (pairs ${k.pairs}) | links ${ir.links.length} + mesh ${ir.meshes.length} | flows ${ir.flows.length} (${ir.flows.map(f => `${f.id}:${f.hops.length} hops`).join(', ')}) | panels ${panels || 'none'}`);
  say(`layout: SCORE2 ${m.score2}/100 | hard errors ${m.hardErrors} | real crossings ${m.crossingsReal} | long labels ${m.labelTruncation}`);
  const iss = describeIssues(doc, m);
  if (iss.hard.length) say('  ' + iss.hard.slice(0, 5).join('\n  ') + (iss.hard.length > 5 ? `\n  ... ${iss.hard.length - 5} more` : ''));
  if (c.errors.length) say(`compile ERRORS (${c.errors.length}):\n  ` + c.errors.slice(0, 10).join('\n  '));
  if (c.warns.length) say(`warnings (${c.warns.length}):\n  ` + c.warns.slice(0, 8).join('\n  ') + (c.warns.length > 8 ? `\n  ... ${c.warns.length - 8} more` : ''));
  const cov = m.coverage!; const items = coverageItems(PROMPT);
  const miss = new Set(cov.missing);
  if (!process.env.NOCOV) say(`coverage ${cov.matched}/${cov.total} | hit: ${items.filter(i => !miss.has(i.id)).map(i => i.id).join(', ') || '-'}`);
  if (miss.size && !process.env.NOCOV) say(`  MISSING: ${items.filter(i => miss.has(i.id)).map(i => `${i.id} (${i.label})`).join('; ')}`);
  return { score2: m.score2, hardErrors: m.hardErrors, crossingsReal: m.crossingsReal, coverage: { matched: cov.matched, total: cov.total, missing: cov.missing }, devices: k.devices, sites: ir.sites.length, links: ir.links.length, meshes: ir.meshes.length, flows: ir.flows.length, panels: ir.panels.length, errors: c.errors.length };
}

function saveOut(name: string, doc: AppDiagram) {
  const byId = new Map(doc.nodes.map(n => [n.id, n]));
  const depth = (n: any, k = 0): number => n.parentId && byId.has(n.parentId) && k < 50 ? 1 + depth(byId.get(n.parentId), k + 1) : 0;
  doc.nodes.sort((a, b) => depth(a) - depth(b));
  const out = path.join(APP, 'public/out'); fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(doc, null, 1));
  const idxPath = path.join(out, 'index.json');
  const idx = fs.existsSync(idxPath) ? JSON.parse(fs.readFileSync(idxPath, 'utf8')) : [];
  fs.writeFileSync(idxPath, JSON.stringify([...idx.filter((e: any) => e.name !== name), { name, concept: 'tier-rails', title: doc.meta?.title ?? name }].sort((a: any, b: any) => a.name.localeCompare(b.name)), null, 1));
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

// ---------- commands ----------
const t0 = performance.now();
const state = fs.readFileSync(stateFile, 'utf8');
if (cmd === 'show') {
  trace({ lines: state.split('\n').length });
  console.log(state.trim() ? state.replace(/\s+$/, '') : '(state is empty)');
} else if (cmd === 'ops') {
  const n = used('ops');
  if (n >= MAX_OPS) { trace({ file: opsFile, refused: 'budget' }); console.log(`BUDGET EXHAUSTED: max ${MAX_OPS} ops calls. render once if allowed, then submit.`); process.exit(0); }
  if (!fs.existsSync(opsFile)) { trace({ file: opsFile, refused: 'no-file' }); console.log(`no such ops file: ${opsFile}`); process.exit(1); }
  const ops = readOps(opsFile);
  let L = state.replace(/\r/g, '').replace(/\s+$/, '').split('\n'); if (L.length === 1 && !L[0].trim()) L = [];
  let cur = await comp(L.join('\n'));
  let ok = 0, fail = 0;
  for (const { op, src, err } of ops) {
    let res = err ?? '', warn: string[] = [];
    if (!res) {
      const next = [...L];
      try { res = applyOp(next, op); } catch (e: any) { res = e.message; }
      if (!res) {
        const c = await comp(next.join('\n'));
        if (c.exc) res = `compile exception: ${c.exc} (op reverted)`;
        else {
          const ne = newOnes(cur.errors, c.errors);
          if (ne.length) res = `reverted, it adds compile error(s): ${ne.slice(0, 3).join('; ')}`;
          else { warn = newOnes(cur.warns, c.warns); L = next; cur = c; }
        }
      }
    }
    if (res) { fail++; console.log(`FAIL ${src.slice(0, 110)}\n     -> ${res}`); }
    else { ok++; console.log(`ok   ${src.slice(0, 110)}${warn.length ? `\n     warn: ${warn.slice(0, 3).join('; ')}` : ''}`); }
  }
  const text = L.join('\n').replace(/\n{3,}/g, '\n\n');
  fs.writeFileSync(stateFile, text + '\n');
  fs.writeFileSync(path.join(dir, `state-${n + 1}.txt`), text + '\n');
  fs.copyFileSync(opsFile, path.join(dir, `batch-${n + 1}.ops`));
  console.log(`OPS CALL ${n + 1}/${MAX_OPS}: ${ok}/${ok + fail} ops applied`);
  const st = status(text, cur);
  trace({ file: opsFile, call: n + 1, ok, fail, ...st, ms: Math.round(performance.now() - t0) });
  flush();
} else if (cmd === 'render') {
  const n = used('render');
  if (n >= MAX_RENDER) { trace({ refused: 'budget' }); console.log(`BUDGET EXHAUSTED: max ${MAX_RENDER} renders. Submit.`); process.exit(0); }
  const c = await comp(state);
  if (c.exc || !c.doc?.nodes.some(x => x.type === 'device')) { trace({ refused: 'nothing-to-render', exc: c.exc }); console.log(`cannot render: ${c.exc ?? 'no devices yet'}`); process.exit(0); }
  const step = used('ops'); let tag = `step${step}`; if (fs.existsSync(path.join(dir, `${tag}.png`))) tag += `-${n + 1}`;
  const name = `r3-${RUN}-${tag}`; saveOut(name, c.doc); const png = path.join(dir, `${tag}.png`);
  await screenshot(name, png);
  console.log(`RENDER ${n + 1}/${MAX_RENDER} (after ops call ${step})`);
  const st = status(state, c);
  trace({ render: n + 1, name, png, ...st, ms: Math.round(performance.now() - t0) });
  flush(); console.log(`PNG: ${png}`);
} else if (cmd === 'submit') {
  const c = await comp(state);
  if (!compilesOk(c)) {
    trace({ refused: 'not-compiling', exc: c.exc, errors: c.errors.slice(0, 5) });
    console.log(`SUBMIT REFUSED: state does not compile cleanly (${c.exc ?? (c.errors.length ? c.errors.length + ' compile errors' : 'no sites/devices')}).`);
    if (c.errors.length) console.log('  ' + c.errors.slice(0, 8).join('\n  '));
    process.exit(0);
  }
  fs.writeFileSync(path.join(dir, 'final.txt'), state);
  const name = `r3-${RUN}`; saveOut(name, c.doc!);
  const shots = path.resolve(APP, '..', 'screens'); fs.mkdirSync(shots, { recursive: true });
  const png = path.join(shots, `${name}.png`); await screenshot(name, png);
  const st = status(state, c);
  trace({ name, png, opsCalls: used('ops'), renders: used('render'), ...st, ms: Math.round(performance.now() - t0) });
  flush(); console.log(`SUBMITTED ${name}: public/out/${name}.json, ${png}. Stop now.`);
}
