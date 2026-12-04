// Editing-experiment harness (round 2, axis D). Run from app/. Op format documented in ../runs/r2/edit-ops.md.
//   npx tsx scripts/edit-harness.ts export-rfjson <outName> <dest> [--drop-points]
//       compact React Flow JSON of public/out/<outName>.json for an LLM to edit: one node/edge per line, keeps
//       id/type/position/parentId/width/height/data (+ edge source/target/data); drops measured/selected/dragging/
//       zIndex/markerEnd/meta.notes; rounds numbers. --drop-points also removes edge data.points (floating edges).
//   npx tsx scripts/edit-harness.ts apply-ops <baseDslFile> <opsFile> <destDsl>
//       apply JSON-lines patch ops to a rails DSL file; prints per-op result; exit 1 if any op failed (dest still written).
//   npx tsx scripts/edit-harness.ts diff-content <beforeOut> <afterOut>
//       devices / links / flows / panels added & removed, by label (outs = names in public/out or .json paths).
//   npx tsx scripts/edit-harness.ts import-rfjson <file> <outName>
//       lenient parse of an LLM-edited React Flow JSON (code fences, comments, trailing commas, prose around it),
//       validate (unique ids, parents exist, no cycles, edges reference nodes, known types), fix what is safe
//       (parent-first order, default edge type, markerEnd for flow edges), write public/out/<outName>.json.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import type { AppDiagram, DNode, DEdge } from '../src/harness/types';
import { content, nodeLabel, panelKind } from './metrics2';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(APP, 'public/out');
const loadOut = (n: string): AppDiagram => JSON.parse(fs.readFileSync(n.endsWith('.json') ? n : path.join(OUT, `${n}.json`), 'utf8'));
const rnd = (v: any): any => typeof v === 'number' ? Math.round(v * 10) / 10 : Array.isArray(v) ? v.map(rnd) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, rnd(x)])) : v;

function registerOut(name: string, doc: AppDiagram, concept: string) {
  fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify(doc, null, 1));
  const idxPath = path.join(OUT, 'index.json');
  const idx = fs.existsSync(idxPath) ? JSON.parse(fs.readFileSync(idxPath, 'utf8')) : [];
  fs.writeFileSync(idxPath, JSON.stringify([...idx.filter((e: any) => e.name !== name), { name, concept, title: doc.meta?.title ?? name }].sort((a: any, b: any) => a.name.localeCompare(b.name)), null, 1));
}

// ---------- export ----------
function exportRf(outName: string, dest: string, dropPoints: boolean) {
  const d = loadOut(outName);
  const nodes = d.nodes.map(n => rnd({ id: n.id, type: n.type, parentId: n.parentId, position: n.position, width: n.width, height: n.height, data: n.data }));
  const edges = d.edges.map(e => {
    const data: any = { ...(e.data ?? {}) }; if (dropPoints) delete data.points;
    return rnd({ id: e.id, source: e.source, target: e.target, data });
  });
  const txt = `{"meta":${JSON.stringify({ title: d.meta.title, concept: d.meta.concept })},\n"nodes":[\n${nodes.map(x => JSON.stringify(x)).join(',\n')}\n],\n"edges":[\n${edges.map(x => JSON.stringify(x)).join(',\n')}\n]}\n`;
  fs.writeFileSync(dest, txt);
  console.log(`wrote ${dest}: ${nodes.length} nodes, ${edges.length} edges, ${txt.length} chars (~${Math.round(txt.length / 3.6)} tokens)${dropPoints ? ', points dropped' : ''}`);
}

// ---------- import ----------
function lenientParse(raw: string): any {
  let s = raw.replace(/^﻿/, '');
  const fence = s.match(/```(?:json)?\s*\n([\s\S]*?)```/); if (fence) s = fence[1];
  const a = s.indexOf('{'), b = s.lastIndexOf('}'); if (a >= 0 && b > a) s = s.slice(a, b + 1);
  try { return JSON.parse(s); } catch { /* fall through */ }
  // strip comments outside strings, trailing commas
  let out = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { out += c; if (c === '\\') { out += s[++i] ?? ''; } else if (c === '"') q = false; continue; }
    if (c === '"') { q = true; out += c; continue; }
    if (c === '/' && s[i + 1] === '/') { while (i < s.length && s[i] !== '\n') i++; out += '\n'; continue; }
    if (c === '/' && s[i + 1] === '*') { i = s.indexOf('*/', i + 2); if (i < 0) break; i++; continue; }
    out += c;
  }
  out = out.replace(/,(\s*[}\]])/g, '$1');
  return JSON.parse(out);
}
function importRf(file: string, outName: string) {
  const errors: string[] = [], warns: string[] = [];
  let j: any;
  try { j = lenientParse(fs.readFileSync(file, 'utf8')); } catch (e: any) { console.log(`INVALID: cannot parse JSON: ${e.message}`); process.exit(1); }
  if (Array.isArray(j?.nodes) === false || Array.isArray(j?.edges) === false) { console.log('INVALID: expected {nodes:[...], edges:[...]}'); process.exit(1); }
  const TYPES = ['device', 'group', 'note', 'text'];
  const nodes: DNode[] = []; const ids = new Set<string>();
  for (const n of j.nodes) {
    if (!n || typeof n.id !== 'string') { errors.push(`node without string id: ${JSON.stringify(n).slice(0, 80)}`); continue; }
    if (ids.has(n.id)) { errors.push(`duplicate node id ${n.id}`); continue; }
    if (!TYPES.includes(n.type)) errors.push(`node ${n.id}: unknown type ${n.type}`);
    if (typeof n.position?.x !== 'number' || typeof n.position?.y !== 'number') errors.push(`node ${n.id}: missing numeric position`);
    if (n.type === 'group' && (!n.width || !n.height)) warns.push(`group ${n.id}: no width/height`);
    if (n.type === 'device' && !n.data?.label) warns.push(`device ${n.id}: no label`);
    ids.add(n.id); nodes.push({ ...n, data: n.data ?? {} });
  }
  const byId = new Map(nodes.map(n => [n.id, n]));
  for (const n of nodes) if (n.parentId) {
    if (!byId.has(n.parentId)) { errors.push(`node ${n.id}: parent ${n.parentId} does not exist`); continue; }
    if (byId.get(n.parentId)!.type !== 'group') warns.push(`node ${n.id}: parent ${n.parentId} is not a group`);
    const seen = new Set([n.id]); let c: string | undefined = n.parentId;
    while (c) { if (seen.has(c)) { errors.push(`node ${n.id}: parent cycle`); break; } seen.add(c); c = byId.get(c)?.parentId; }
  }
  const edges: DEdge[] = []; const eids = new Set<string>();
  for (const e of j.edges) {
    if (!e || !e.source || !e.target) { errors.push(`edge without source/target: ${JSON.stringify(e).slice(0, 80)}`); continue; }
    let id = String(e.id ?? `e-${e.source}-${e.target}`); if (eids.has(id)) { warns.push(`duplicate edge id ${id}, renamed`); id += `-${eids.size}`; }
    eids.add(id);
    if (!byId.has(e.source)) errors.push(`edge ${id}: source ${e.source} does not exist`);
    if (!byId.has(e.target)) errors.push(`edge ${id}: target ${e.target} does not exist`);
    const ed: DEdge = { ...e, id, type: 'link', data: e.data ?? {} };
    if (ed.data?.kind === 'flow' && !ed.markerEnd) ed.markerEnd = { type: 'arrowclosed' as never, width: 16, height: 16 };
    if (ed.data?.kind === 'flow' && ed.zIndex == null) ed.zIndex = 5;
    edges.push(ed);
  }
  const depth = (n: DNode, k = 0): number => n.parentId && byId.has(n.parentId) && k < 50 ? 1 + depth(byId.get(n.parentId)!, k + 1) : 0;
  nodes.sort((a, b) => depth(a) - depth(b));
  for (const n of nodes) if (n.type === 'group' && n.zIndex == null) n.zIndex = -2 + Math.min(1, depth(n));
  if (warns.length) console.log('warnings:\n  ' + warns.slice(0, 20).join('\n  '));
  if (errors.length) { console.log(`INVALID (${errors.length} errors):\n  ` + errors.slice(0, 30).join('\n  ')); process.exit(1); }
  const doc: AppDiagram = { meta: { title: j.meta?.title ?? outName, concept: j.meta?.concept ?? 'rfjson-edit', prompt: '' }, nodes, edges };
  registerOut(outName, doc, 'rfjson-edit');
  console.log(`OK: wrote public/out/${outName}.json (${nodes.length} nodes, ${edges.length} edges)`);
}

// ---------- ops ----------
type OpLine = { op: 'add_line'; after: string; text: string } | { op: 'replace_line'; match: string; text: string; all?: boolean }
  | { op: 'delete_line'; match: string; all?: boolean } | { op: 'add_site'; text: string; before?: string };
function siteRange(lines: string[], siteId: string): [number, number] | null {
  const s = lines.findIndex(l => new RegExp(`^\\s*site\\s+${siteId.replace(/[^\w-]/g, '')}(\\s|$)`).test(l));
  if (s < 0) return null;
  for (let i = s + 1; i < lines.length; i++) {
    if (/^\s*end\s*$/.test(lines[i])) return [s, i];            // insert before `end`
    if (/^\s*site\s/.test(lines[i])) break;
  }
  // body-less site (e.g. `site dc2 ... like=dc1`): body = following indented lines
  let e = s + 1; while (e < lines.length && /^\s+\S/.test(lines[e])) e++;
  return [s, e];
}
function applyOps(baseFile: string, opsFile: string, dest: string) {
  let lines = fs.readFileSync(baseFile, 'utf8').replace(/\r/g, '').split('\n');
  const raw = fs.readFileSync(opsFile, 'utf8').replace(/^\s*```\w*\s*$/gm, '');
  const ops: { op: OpLine | null; src: string; err?: string }[] = raw.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('//') && !l.startsWith('#'))
    .map(l => { try { return { op: JSON.parse(l.replace(/,\s*$/, '')), src: l }; } catch (e: any) { return { op: null, src: l, err: `bad JSON: ${e.message}` }; } });
  let ok = 0, fail = 0;
  const find = (match: string) => lines.map((l, i) => [l, i] as const).filter(([l]) => l.includes(match)).map(([, i]) => i);
  const indentFor = (i: number) => (lines[i]?.match(/^\s*/)?.[0] ?? '');
  for (const { op, src, err } of ops) {
    let res = err ?? '';
    if (op && !res) {
      if (op.op === 'add_line') {
        const exact = lines.map((l, i) => [l.trim(), i] as const).filter(([l]) => l === op.after.trim()).map(([, i]) => i);
        const texts = op.text.split('\n');
        if (exact.length === 1) {
          const i = exact[0]; const inside = /^\s+/.test(lines[i]) || /^\s*site\s/.test(lines[i]);
          lines.splice(i + 1, 0, ...texts.map(t => (inside && !/^\s/.test(t) ? '  ' : '') + t));
        } else if (exact.length > 1) res = `"after" matches ${exact.length} lines exactly; make it unique`;
        else {
          const r = siteRange(lines, op.after.trim());
          if (!r) res = `"after" is neither an exact existing line nor a site id: ${op.after}`;
          else lines.splice(r[1], 0, ...texts.map(t => (/^\s/.test(t) ? t : '  ' + t)));
        }
      } else if (op.op === 'replace_line' || op.op === 'delete_line') {
        const hits = find(op.match);
        if (!hits.length) res = `no line contains "${op.match}"`;
        else if (hits.length > 1 && !op.all) res = `"${op.match}" matches ${hits.length} lines (${hits.map(h => h + 1).join(',')}); make it unique or set all:true`;
        else for (const i of [...hits].reverse()) {
          if (op.op === 'delete_line') lines.splice(i, 1);
          else { const ind = /^\s/.test(op.text) ? '' : indentFor(i); lines.splice(i, 1, ...op.text.split('\n').map(t => ind + t)); }
        }
      } else if (op.op === 'add_site') {
        const block = op.text.replace(/\s+$/, '').split('\n');
        if (!/^\s*site\s+\S+/.test(block[0])) res = 'add_site text must start with "site ID ..."';
        else {
          if (block.length > 1 && !/^\s*end\s*$/.test(block[block.length - 1]) && !/like=/.test(block[0])) block.push('end');
          let at = -1;
          if (op.before) { const r = siteRange(lines, op.before); if (r) at = r[0]; }
          if (at < 0) { // after the last site block
            let lastSite = -1; lines.forEach((l, i) => { if (/^\s*site\s/.test(l)) lastSite = i; });
            if (lastSite < 0) at = lines.findIndex(l => /^\s*(flow|panel)\s/.test(l));
            else { const r = siteRange(lines, lines[lastSite].trim().split(/\s+/)[1]); at = r ? (/^\s*end\s*$/.test(lines[r[1]] ?? '') ? r[1] + 1 : r[1]) : lastSite + 1; }
            if (at < 0) at = lines.length;
          }
          lines.splice(at, 0, ...block);
        }
      } else res = `unknown op ${(op as any).op}`;
    }
    if (res) { fail++; console.log(`FAIL ${src.slice(0, 100)}\n     -> ${res}`); } else { ok++; console.log(`ok   ${src.slice(0, 100)}`); }
  }
  fs.writeFileSync(dest, lines.join('\n'));
  console.log(`${ok}/${ok + fail} ops applied -> ${dest}`);
  if (fail) process.exitCode = 1;
}

// ---------- diff ----------
function contentSets(d: AppDiagram) {
  const byId = new Map(d.nodes.map(n => [n.id, n]));
  const c = content(d);
  const ms = (xs: string[]) => { const m = new Map<string, number>(); for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1); return m; };
  const L = (id: string) => nodeLabel(byId.get(id));
  const devices = ms(d.nodes.filter(n => n.type === 'device').map(n => nodeLabel(n) + ((n.data as any).model ? ` [${(n.data as any).model}]` : '')));
  const links = ms(d.edges.filter(e => e.data?.kind !== 'flow' && e.source !== e.target).map(e => `${e.data?.kind ?? 'link'}: ${[L(e.source), L(e.target)].sort().join(' — ')}`));
  const flows = ms(c.flowList.map(f => `${f.title}: ${f.hops.join(' > ')}`));
  const groups = ms(d.nodes.filter(n => n.type === 'group').map(n => nodeLabel(n)));
  const panels = ms(d.nodes.filter(n => n.type === 'note').map(n => `${panelKind((n.data as any).title ?? '') ?? 'note'}: ${(n.data as any).title ?? ''}`));
  return { devices, groups, links, flows, panels };
}
function diffContent(a: string, b: string) {
  const A = contentSets(loadOut(a)), B = contentSets(loadOut(b));
  const result: Record<string, { added: string[]; removed: string[] }> = {};
  for (const k of Object.keys(A) as (keyof typeof A)[]) {
    const added: string[] = [], removed: string[] = [];
    for (const [x, n] of B[k]) { const d = n - (A[k].get(x) ?? 0); if (d > 0) added.push(d > 1 ? `${x} (x${d})` : x); }
    for (const [x, n] of A[k]) { const d = n - (B[k].get(x) ?? 0); if (d > 0) removed.push(d > 1 ? `${x} (x${d})` : x); }
    result[k] = { added: added.sort(), removed: removed.sort() };
    console.log(`${k}: +${added.length} -${removed.length}`);
    for (const x of added.sort()) console.log(`  + ${x}`);
    for (const x of removed.sort()) console.log(`  - ${x}`);
  }
  return result;
}

// ---------- CLI ----------
const [cmd, ...args] = process.argv.slice(2);
if (cmd === 'export-rfjson' && args.length >= 2) exportRf(args[0], args[1], args.includes('--drop-points'));
else if (cmd === 'import-rfjson' && args.length === 2) importRf(args[0], args[1]);
else if (cmd === 'apply-ops' && args.length === 3) applyOps(args[0], args[1], args[2]);
else if (cmd === 'diff-content' && args.length === 2) diffContent(args[0], args[1]);
else { console.log('usage: edit-harness.ts export-rfjson <outName> <dest> [--drop-points] | apply-ops <baseDsl> <opsFile> <destDsl> | diff-content <beforeOut> <afterOut> | import-rfjson <file> <outName>'); process.exit(1); }
