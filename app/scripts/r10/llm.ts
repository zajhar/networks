// CLI through which an LLM (a Claude subagent) resolves "no room" after an edit was inserted where the user asked.
//   show  <arm> <case>                 arm: partial | full
//   apply <arm> <case> <rep> '<json>'  json: {"moves":[{"id":"x","x":0,"y":0,"w":?,"h":?}]}  (x,y relative to parent)
// Starts from runs/r10/docs/raw-<case>.json (the edit applied at the requested spot, collisions left).
import fs from 'node:fs';
import { boxesOf, gatesOf, fitContainers, rerouteEdges, sizeOf, space } from '../../src/copilot/geometry';
import { CASES } from './cases';
import { metrics } from './metrics';
space.mode = 'raw';
const [cmd, arm, cid, rep, json] = process.argv.slice(2);
const c = CASES.find(x => x.id === cid)!; if (!c || !['partial', 'full'].includes(arm)) { console.log('usage: show|apply partial|full <case> [rep json]'); process.exit(1); }
const V = process.env.R10_V ?? ''; const raw = JSON.parse(fs.readFileSync(`../runs/r10/docs/raw${V}-${cid}.json`, 'utf8'));
const fix = JSON.parse(fs.readFileSync(`scripts/r10/fix-${c.fix}.json`, 'utf8'));
const abs = boxesOf(raw); const byId = new Map(raw.nodes.map((n: any) => [n.id, n]));
const hit = (a: any, b: any, g = 0) => a.x < b.x + b.w + g && b.x < a.x + a.w + g && a.y < b.y + b.h + g && b.y < a.y + a.h + g;
const sibs = (n: any) => raw.nodes.filter((m: any) => (m.parentId ?? '_') === (n.parentId ?? '_') && m.id !== n.id && m.type !== 'text');
const collisions: [string, string][] = [];
for (const n of raw.nodes) if (n.type !== 'text') for (const m of sibs(n)) if (n.id < m.id && hit(abs.get(n.id), abs.get(m.id), 23.5)) collisions.push([n.id, m.id]);
const fixIds = new Set(fix.nodes.map((n: any) => n.id)); const created = raw.nodes.filter((n: any) => !fixIds.has(n.id)).map((n: any) => n.id);
// partial: movable = colliding boxes + new elements + their ancestors + siblings within 120 px of a colliding box
const movable = new Set<string>([...collisions.flat(), ...created]);
for (const id of [...movable]) { let p = (byId.get(id) as any)?.parentId; while (p) { movable.add(p); p = (byId.get(p) as any)?.parentId; } }
for (const id of collisions.flat()) for (const m of sibs(byId.get(id))) if (hit(abs.get(id), abs.get(m.id), 120)) movable.add(m.id);
const line = (n: any) => { const a = abs.get(n.id)!, s = sizeOf(n); return `${n.id} [${n.type}${n.data?.label ? ` "${n.data.label}"` : ''}] parent=${n.parentId ?? '-'} pos=(${Math.round(n.position.x)},${Math.round(n.position.y)}) abs=(${Math.round(a.x)},${Math.round(a.y)}) size=${Math.round(s.w)}x${Math.round(s.h)}${created.includes(n.id) ? ' NEW' : ''}`; };
if (cmd === 'show') {
  console.log(`USER REQUEST: ${c.say}\nThe edit was applied where the user asked; it now needs room.`);
  console.log(`COLLISIONS (siblings closer than 24 px or overlapping): ${collisions.length ? collisions.map(p => p.join(' x ')).join('; ') : 'none (the edit fitted; change nothing unless the result is clearly worse than needed)'}`);
  if (arm === 'full') {
    console.log('\nWHOLE CANVAS (pos = relative to parent, abs = absolute; React Flow, y grows downward). You may re-lay out the WHOLE canvas: give positions (and group sizes if you want) for any elements, ideally every top-level element.');
    for (const n of raw.nodes) console.log(line(n));
  } else {
    const region = [...movable].map(id => abs.get(id)!).reduce((r, b) => ({ x0: Math.min(r.x0, b.x - 300), y0: Math.min(r.y0, b.y - 300), x1: Math.max(r.x1, b.x + b.w + 300), y1: Math.max(r.y1, b.y + b.h + 300) }), { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 });
    console.log('\nYOU MAY MOVE / RESIZE ONLY THESE (the new elements, the colliding boxes, their containers and close neighbours):'); for (const id of movable) console.log(line(byId.get(id)));
    console.log('\nFIXED NEIGHBOURS in the region (must not be moved; do not overlap them):'); for (const n of raw.nodes) { const a = abs.get(n.id)!; if (!movable.has(n.id) && n.type !== 'text' && hit(a, { x: region.x0, y: region.y0, w: region.x1 - region.x0, h: region.y1 - region.y0 })) console.log(line(n)); }
  }
  console.log(`\nRULES: siblings need >= 24 px gap (40 px between groups looks best); children must stay inside their group (group header is 52 px tall, side padding 24); containers grow automatically to fit their children; links are re-routed by code. Answer with: npx tsx scripts/r10/llm.ts apply ${arm} ${cid} <rep> '{"moves":[{"id":"...","x":0,"y":0}]}'  (x,y = pos relative to parent; optional w,h for groups).`);
  process.exit(0);
}
// apply
let moves: any[]; try { moves = JSON.parse(json).moves; if (!Array.isArray(moves)) throw 0; } catch { console.log('ERROR: json must be {"moves":[{"id","x","y"}]}'); process.exit(1); }
const doc = structuredClone(raw); const ids = new Map(doc.nodes.map((n: any) => [n.id, n])); const errs: string[] = [];
for (const m of moves) {
  const n: any = ids.get(m.id); if (!n) { errs.push(`unknown id ${m.id}`); continue; }
  if (arm === 'partial' && !movable.has(m.id)) { errs.push(`${m.id} is fixed in this mode`); continue; }
  if (typeof m.x === 'number' && typeof m.y === 'number') n.position = { x: Math.round(m.x), y: Math.round(m.y) };
  if (n.type === 'group' && typeof m.w === 'number') n.width = Math.round(m.w); if (n.type === 'group' && typeof m.h === 'number') n.height = Math.round(m.h);
}
if (errs.length) { console.log('REJECTED:', errs.join('; ')); process.exit(0); }
for (const n of doc.nodes) if (n.parentId) fitContainers(doc, n.id);
rerouteEdges(doc, doc.edges.map((e: any) => e.id));
const g = gatesOf(doc); const mt = metrics(fix, doc, c);
const tag = `${arm}${rep}-${cid}`; const logf = `../runs/r10/llm-log.jsonl`;
fs.appendFileSync(logf, JSON.stringify({ tag, moves: moves.length, gates: g, ts: Date.now() }) + '\n');
fs.writeFileSync(`../runs/r10/docs/${tag}.json`, JSON.stringify(doc));
console.log(`${g.overlaps === 0 && g.outOfParent === 0 ? 'ACCEPTED' : 'NOT CLEAN'}: ${g.overlaps} overlaps, ${g.outOfParent} children outside their group, ${g.edgesThruBoxes} links through boxes, ${g.cramped} tight gaps (saved as ${tag}; a later apply overwrites it)`);
if (g.overlaps || g.outOfParent) { const a = boxesOf(doc); const bad: string[] = []; for (const n of doc.nodes) if (n.type !== 'text') for (const m of doc.nodes) if (m.type !== 'text' && n.id < m.id && (n.parentId ?? '_') === (m.parentId ?? '_') && hit(a.get(n.id), a.get(m.id), 0)) bad.push(`${n.id} x ${m.id}`); console.log('still overlapping:', bad.join('; ') || '(child outside parent)'); }
