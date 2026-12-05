// Pure (no fs / no browser) geometry analysis of a compiled Tier Rails diagram, shared by
//   scripts/llm-engine.ts (export / route / check), scripts/r5-feedback.ts (text report) and agent/ (pipeline steps 5–7).
// Everything works on in-memory objects: IR text -> AppDiagram doc -> elements / engine layout / metrics / text report.
import { compile } from './index';
import { parse } from './parse';
import { layout } from './layout';

export type Box = { x: number; y: number; w: number; h: number };
export type Pt = { x: number; y: number };
export type Item = { x: number; y: number; w?: number; h?: number };
export type EngineLayout = { items: Record<string, Item> };
export type LayoutDelta = { items?: Record<string, Partial<Item>> };

const KINDOP: Record<string, string> = { '--': 'physical', '==': 'lag', '~~': 'overlay', '..': 'mgmt', '>>': 'replication', '-w-': 'wan', '-p-': 'peering' };
const PSEUDO_W = new Set([4, 1.5, 8]); // bus rail, bus drops, bundle (see tier-rails index.ts mesh section)

// ---- sizes (same estimates as the engine)
export const NW = 400;
export function noteH(d: any, nw = NW) {
  const per = Math.floor((nw - 40) / 5.9); let h = 26 + 24;
  for (const l of d.lines ?? []) h += Math.ceil(Math.max(1, l.length) / per) * 15 + 4;
  if (d.table) { const cw = (nw - 24) / d.table.columns.length; const cpl = Math.max(4, Math.floor((cw - 8) / 5.6));
    h += 22; for (const r of d.table.rows) h += Math.max(...r.map((c: string) => Math.ceil(Math.max(1, c.length) / cpl))) * 14 + 8; }
  return Math.ceil(h / 8) * 8 + 8;
}
const TXT: Record<string, [number, number]> = { sm: [11, 0.66], md: [14, 0.55], lg: [20, 0.58], xl: [28, 0.58] };
export const textSize = (d: any) => { const [px, k] = TXT[d.size ?? 'md']; return { w: Math.ceil(d.text.length * px * k), h: Math.ceil(px * 1.35) }; };
export function nodeSize(n: any): { w: number; h: number } {
  if (n.type === 'group') return { w: n.width, h: n.height };
  if (n.type === 'device') return { w: n.data.width ?? 150, h: n.data.height ?? 64 };
  if (n.type === 'note') return { w: n.width ?? 320, h: noteH(n.data, n.width ?? 320) };
  return textSize(n.data);
}
export function absMap(doc: any) {
  const byId = new Map<string, any>(doc.nodes.map((n: any) => [n.id, n]));
  const memo = new Map<string, Box>();
  const abs = (id: string): Box => {
    if (memo.has(id)) return memo.get(id)!;
    const n = byId.get(id)!; const p = n.parentId ? abs(n.parentId) : { x: 0, y: 0 }; const s = nodeSize(n);
    const b = { x: p.x + n.position.x, y: p.y + n.position.y, w: s.w, h: s.h }; memo.set(id, b); return b;
  };
  for (const n of doc.nodes) abs(n.id);
  return { byId, abs: memo };
}
export const sortParents = (nodes: any[]) => {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const depth = (n: any): number => n.parentId && byId.has(n.parentId) ? 1 + depth(byId.get(n.parentId)) : 0;
  return nodes.sort((a, b) => depth(a) - depth(b));
};
export function segRect(a: Pt, b: Pt, r: Box) { // Liang-Barsky, open interior
  let t0 = 0, t1 = 1; const dx = b.x - a.x, dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x - r.x], [dx, r.x + r.w - a.x], [-dy, a.y - r.y], [dy, r.y + r.h - a.y]]) {
    if (Math.abs(p) < 1e-9) { if (q <= 0) return false; continue; }
    const t = q / p; if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t1 - t0 > 1e-6;
}
export function segX(a: Pt, b: Pt, c: Pt, d: Pt): Pt | null {
  const den = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x); if (Math.abs(den) < 1e-9) return null;
  const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / den, u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / den;
  return t > 0.01 && t < 0.99 && u > 0.01 && u < 0.99 ? { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t } : null;
}
const border = (b: Box, tx: number, ty: number) => { const cx = b.x + b.w / 2, cy = b.y + b.h / 2, dx = tx - cx, dy = ty - cy; if (!dx && !dy) return { x: cx, y: cy };
  const s = Math.min((b.w / 2) / Math.abs(dx || 1e-9), (b.h / 2) / Math.abs(dy || 1e-9)); return { x: cx + dx * s, y: cy + dy * s }; };
const polyOf = (abs: Map<string, Box>) => (e: any): Pt[] => { if (e.data?.points?.length >= 2) return e.data.points;
  const s = abs.get(e.source)!, t = abs.get(e.target)!; return [border(s, t.x + t.w / 2, t.y + t.h / 2), border(t, s.x + s.w / 2, s.y + s.h / 2)]; };

// ================= export: IR text -> doc + LLM-facing element list + absolute engine layout
export async function exportElements(irText: string) {
  const doc = await compile(irText); sortParents(doc.nodes);
  const ir = parse(irText); const L = layout(ir);
  const { byId, abs } = absMap(doc);
  const tierLabel = new Map(ir.tiers.map(t => [t.id, t.label]));
  const tierOrder = [...L.tierIdx.entries()].sort((a, b) => a[1] - b[1]).map(([t]) => t);
  const gid = (id: string) => L.devs.has(id) ? `${id}~grp` : id;

  // containers
  const kids = new Map<string, string[]>();
  for (const n of doc.nodes as any[]) if (n.parentId) { if (!kids.has(n.parentId)) kids.set(n.parentId, []); kids.get(n.parentId)!.push(n.id); }
  const containers: any[] = [];
  for (const s of L.sites) containers.push({ id: s.def.id, label: s.def.label, kind: s.def.kind ?? 'site', parent: null, tiers: s.rows.map(r => r.tier), children: kids.get(s.def.id) ?? [] });
  for (const c of L.cells.values()) if (c.kind === 'grp') containers.push({ id: gid(c.id), label: c.item.label, kind: 'cluster', parent: c.site, children: kids.get(gid(c.id)) ?? [] });
  const nodes = (doc.nodes as any[]).filter(n => n.type === 'device').map(n => ({ id: n.id, label: n.data.label, parent: n.parentId, tier: L.devs.get(n.id)?.tier, w: n.data.width ?? 150, h: n.data.height ?? 64 }));
  const panels = (doc.nodes as any[]).filter(n => n.type === 'note').map(n => ({ id: n.id, title: n.data.title, w: n.width ?? NW, h: noteH(n.data, n.width ?? NW) }));
  const tn = byId.get('title'), sn = byId.get('subtitle');
  const ts = textSize(tn.data), ss = sn ? textSize(sn.data) : { w: 0, h: 0 };
  const title = { id: 'title', text: tn.data.text, w: Math.max(ts.w, ss.w), h: sn ? 48 + ss.h : ts.h, note: sn ? 'subtitle is drawn inside this box' : undefined };

  // logical edges: engine edges minus bus/bundle pseudo-edges, plus the logical mesh links those replaced
  const edges: any[] = [];
  for (const e of doc.edges as any[]) if (e.data?.kind !== 'flow' && !PSEUDO_W.has(e.data?.width)) edges.push({ id: e.id, source: e.source, target: e.target, kind: e.data.kind, label: e.data.label });
  const pseudoPairs = new Set((doc.edges as any[]).filter(e => e.data?.width === 4 || e.data?.width === 8).map(e => `${e.source}|${e.target}`));
  for (const m of ir.meshes) {
    const sid = m.ta.includes('.') ? m.ta.split('.')[0] : m.scope; const sl = L.sites.find(s => s.def.id === sid);
    const ta = m.ta.split('.').pop()!, tb = m.tb.split('.').pop()!;
    const ra = sl?.rows.find(r => r.tier === ta), rb = sl?.rows.find(r => r.tier === tb); if (!sl || !ra || !rb) continue;
    const memA = ra.cells.filter(c => c.kind !== 'grp').flatMap(c => c.devs.map(d => d.dev.id));
    const memB = rb.cells.filter(c => c.kind !== 'grp').flatMap(c => c.devs.map(d => d.dev.id));
    const [top, bot] = (L.tierIdx.get(ta)! <= L.tierIdx.get(tb)!) ? [memA, memB] : [memB, memA];
    if (!top.length || !bot.length || !pseudoPairs.has(`${top[0]}|${bot[0]}`)) continue; // drawn as fan: already in edges
    const kind = KINDOP[m.op]; const n = top.length * bot.length;
    if (n <= 16) { let k = 0; for (const t of top) for (const b of bot) edges.push({ id: `m${m.line}${sid}-${k}`, source: t, target: b, kind, label: k++ === 0 ? m.label : undefined, mesh: true }); }
    else edges.push({ id: `m${m.line}${sid}`, source: top[0], target: bot[0], kind, label: `full mesh ${top.length}x${bot.length}${m.label ? ' · ' + m.label : ''}`, mesh: 'collapsed' });
  }
  // flows: hops = engine's actual step endpoints (one numbered step per consecutive hop pair)
  const flowSteps = new Map<string, Map<number, any[]>>();
  for (const e of doc.edges as any[]) { const mm = /^flow-(.+)-(\d+)-(\d+)$/.exec(e.id); if (!mm || e.data?.kind !== 'flow') continue;
    if (!flowSteps.has(mm[1])) flowSteps.set(mm[1], new Map()); const fs_ = flowSteps.get(mm[1])!; const i = +mm[2]; if (!fs_.has(i)) fs_.set(i, []); fs_.get(i)!.push({ k: +mm[3], e }); }
  const flows: any[] = []; const flowAux: any[] = [];
  for (const f of ir.flows) {
    const st = flowSteps.get(f.id); if (!st) continue;
    const steps = [...st.entries()].sort((a, b) => a[0] - b[0]).map(([, es]) => es.sort((a: any, b: any) => a.k - b.k));
    const hops = [steps[0][0].e.source, ...steps.map(es => es[es.length - 1].e.target)];
    for (let i = 1; i < steps.length; i++) if (steps[i][0].e.source !== hops[i]) hops[i] = steps[i][0].e.source; // continuity: next step's start
    flows.push({ id: f.id, label: f.label, hops });
    flowAux.push({ id: f.id, tone: steps[0][0].e.data.tone, markerEnd: steps[0][0].e.markerEnd });
  }
  const tiers: Record<string, string> = {}; for (const t of tierOrder) tiers[t] = tierLabel.get(t) ?? t;
  const all = [...abs.values()]; const bx = Math.min(...all.map(b => b.x)), by = Math.min(...all.map(b => b.y));
  const area = (Math.max(...all.map(b => b.x + b.w)) - bx) * (Math.max(...all.map(b => b.y + b.h)) - by);
  const W = Math.round(Math.sqrt(area * 1.6) / 100) * 100;
  const elements = {
    canvas: { aspect: '16:10', approxW: W, approxH: Math.round(W / 1.6 / 100) * 100, units: 'px, absolute, top-left origin' },
    tiers, // tier order top->bottom with display names (hint)
    title, containers, nodes, panels,
    edges: edges.map(e => Object.fromEntries(Object.entries(e).filter(([, v]) => v !== undefined))),
    flows,
  };
  // aux (not for the LLM): flow tones, site macro rows, tier labels
  const tierNodes = (doc.nodes as any[]).filter(n => /^tier-\d+-/.test(n.id)).map(n => ({ id: n.id, row: +n.id.split('-')[1], tier: n.id.split('-').slice(2).join('-') }));
  const aux = { flows: flowAux, siteRow: Object.fromEntries(L.sites.map(s => [s.def.id, s.def.row])), tierNodes };
  // engine layout (absolute)
  const items: Record<string, Item> = {};
  for (const c of containers) { const b = abs.get(c.id)!; items[c.id] = { x: b.x, y: b.y, w: b.w, h: b.h }; }
  for (const n of nodes) { const b = abs.get(n.id)!; items[n.id] = { x: b.x, y: b.y }; }
  for (const p of panels) { const b = abs.get(p.id)!; items[p.id] = { x: b.x, y: b.y }; }
  const tb = abs.get('title')!; items.title = { x: tb.x, y: tb.y };
  return { doc, elements, aux, engineLayout: { items } as EngineLayout };
}
export type Elements = Awaited<ReturnType<typeof exportElements>>['elements'];
/** elements.json as written by llm-engine.ts export: one element per line (diff- and LLM-friendly). */
export function formatElements(elements: Record<string, any>) {
  const line = (o: any) => JSON.stringify(o);
  return '{\n' + Object.entries(elements).map(([k, v]) => Array.isArray(v) ? `"${k}":[\n${v.map(line).join(',\n')}\n]` : `"${k}":${line(v)}`).join(',\n') + '\n}\n';
}

// ================= delta merge (LLM moves -> absolute override for compile)
/** Merge a position DELTA onto the engine layout; a moved container drags its unlisted descendants by the same offset. */
export function mergeDelta(base: Record<string, Item>, el: { containers: any[] }, delta: LayoutDelta | undefined) {
  const D: Record<string, Partial<Item>> = delta?.items ?? {};
  const kids = new Map<string, string[]>(el.containers.map((c: any) => [c.id, c.children]));
  const out: Record<string, Item> = structuredClone(base); const unknown: string[] = [];
  const drag = (id: string, dx: number, dy: number) => { for (const k of kids.get(id) ?? []) { if (D[k]) continue; out[k].x += dx; out[k].y += dy; drag(k, dx, dy); } };
  for (const [id, it] of Object.entries(D)) {
    if (!base[id]) { unknown.push(id); continue; }
    const n = { ...out[id] }; for (const k of ['x', 'y', 'w', 'h'] as const) if (typeof it[k] === 'number' && isFinite(it[k]!)) (n as any)[k] = Math.round(it[k]!);
    const dx = n.x - base[id].x, dy = n.y - base[id].y; out[id] = n;
    if ((dx || dy) && kids.has(id)) drag(id, dx, dy);
  }
  return { items: out, unknown };
}

// ================= check: geometry quality gates on a compiled doc
export type CheckMetrics = {
  name: string; overlaps: number; overlapArea: number; outOfParent: number; edgesThruBoxes: number; flowsThruBoxes: number;
  linksThruForeignContainers: number; crossLinks: number; crossAll: number; W: number; H: number; aspect: number; fill: number;
  scale1600: number; scaleFit1600x1000: number;
  // edge-style metrics (links only, flows excluded): bends, diagonal segments, crossings at < 30 deg, total link length
  bends: number; diagSegs: number; acuteX: number; linkLen: number; linkEdges: number;
};
export function checkDoc(doc: any, name = ''): CheckMetrics {
  const { byId, abs } = absMap(doc);
  const ov = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  // sibling overlaps
  const sib = new Map<string, string[]>();
  for (const n of doc.nodes) { const k = n.parentId ?? '_'; if (!sib.has(k)) sib.set(k, []); sib.get(k)!.push(n.id); }
  let overlaps = 0, overlapArea = 0;
  for (const ids of sib.values()) for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) { const a = ov(abs.get(ids[i])!, abs.get(ids[j])!); if (a > 4) { overlaps++; overlapArea += a; } }
  let outOfParent = 0;
  for (const n of doc.nodes) if (n.parentId) { const c = abs.get(n.id)!, p = abs.get(n.parentId)!; if (c.x < p.x - 1 || c.y < p.y - 1 || c.x + c.w > p.x + p.w + 1 || c.y + c.h > p.y + p.h + 1) outOfParent++; }
  // edge geometry as rendered
  const poly = polyOf(abs);
  const anc = (id: string): string[] => { const n = byId.get(id); return n?.parentId ? [id, ...anc(n.parentId)] : [id]; };
  const boxes = doc.nodes.filter((n: any) => n.type === 'device' || n.type === 'note' || n.id === 'title').map((n: any) => { const b = abs.get(n.id)!; return { id: n.id, b: { x: b.x + 2, y: b.y + 2, w: b.w - 4, h: b.h - 4 } }; });
  const conts = doc.nodes.filter((n: any) => n.type === 'group').map((n: any) => { const b = abs.get(n.id)!; return { id: n.id, b: { x: b.x + 4, y: b.y + 4, w: b.w - 8, h: b.h - 8 } }; });
  const E = doc.edges.filter((e: any) => byId.has(e.source) && byId.has(e.target)).map((e: any) => ({ e, p: poly(e), flow: e.data?.kind === 'flow' }));
  let thruLink = 0, thruFlow = 0, thruCont = 0;
  for (const { e, p, flow } of E) {
    const rel = new Set([e.source, e.target]); const ancs = new Set([...anc(e.source), ...anc(e.target)]);
    const hit = boxes.filter((o: any) => !rel.has(o.id) && p.slice(1).some((q: any, i: number) => segRect(p[i], q, o.b))).length;
    if (flow) thruFlow += hit; else thruLink += hit;
    if (!flow) thruCont += conts.filter((o: any) => !ancs.has(o.id) && p.slice(1).some((q: any, i: number) => segRect(p[i], q, o.b))).length;
  }
  let xLinks = 0, xAll = 0, acuteX = 0;
  const ang = (a: Pt, b: Pt, c: Pt, d: Pt) => { const u = Math.atan2(b.y - a.y, b.x - a.x), v = Math.atan2(d.y - c.y, d.x - c.x); let t = Math.abs(u - v) % Math.PI; if (t > Math.PI / 2) t = Math.PI - t; return t * 180 / Math.PI; };
  for (let i = 0; i < E.length; i++) for (let j = i + 1; j < E.length; j++) {
    let c = 0; const P = E[i].p, Q = E[j].p; const links = !E[i].flow && !E[j].flow;
    for (let a = 0; a + 1 < P.length; a++) for (let b = 0; b + 1 < Q.length; b++) if (segX(P[a], P[a + 1], Q[b], Q[b + 1])) { c++; if (links && ang(P[a], P[a + 1], Q[b], Q[b + 1]) < 30) acuteX++; }
    xAll += c; if (links) xLinks += c;
  }
  let bends = 0, diagSegs = 0, linkLen = 0;
  for (const { p, flow } of E) if (!flow) {
    for (let i = 0; i + 1 < p.length; i++) { const dx = Math.abs(p[i + 1].x - p[i].x), dy = Math.abs(p[i + 1].y - p[i].y); linkLen += Math.hypot(dx, dy); if (dx > 3 && dy > 3 && Math.hypot(dx, dy) > 20) diagSegs++; }
    for (let i = 1; i + 1 < p.length; i++) { const a = p[i - 1], b = p[i], c = p[i + 1]; if (Math.hypot(b.x - a.x, b.y - a.y) > 3 && Math.hypot(c.x - b.x, c.y - b.y) > 3 && ang(a, b, b, c) > 8) bends++; }
  }
  // canvas
  const all = [...abs.values()]; const x0 = Math.min(...all.map(b => b.x)), y0 = Math.min(...all.map(b => b.y));
  const W = Math.max(...all.map(b => b.x + b.w)) - x0, H = Math.max(...all.map(b => b.y + b.h)) - y0;
  const G = 8, gw = Math.ceil(W / G), gh = Math.ceil(H / G); const grid = new Uint8Array(gw * gh);
  for (const n of doc.nodes) if (!n.parentId) { const b = abs.get(n.id)!;
    for (let gy = Math.floor((b.y - y0) / G); gy < Math.ceil((b.y + b.h - y0) / G); gy++) for (let gx = Math.floor((b.x - x0) / G); gx < Math.ceil((b.x + b.w - x0) / G); gx++) if (gx >= 0 && gy >= 0 && gx < gw && gy < gh) grid[gy * gw + gx] = 1; }
  const fill = grid.reduce((a, v) => a + v, 0) / (gw * gh);
  const r2 = (v: number) => Math.round(v * 1000) / 1000;
  return { name, overlaps, overlapArea: Math.round(overlapArea), outOfParent, edgesThruBoxes: thruLink, flowsThruBoxes: thruFlow, linksThruForeignContainers: thruCont,
    crossLinks: xLinks, crossAll: xAll, W: Math.round(W), H: Math.round(H), aspect: r2(W / H), fill: r2(fill), scale1600: r2(1600 / W), scaleFit1600x1000: r2(Math.min(1600 / W, 1000 / H)),
    bends, diagSegs, acuteX, linkLen: Math.round(linkLen), linkEdges: E.filter((x: any) => !x.flow).length };
}

// ================= analysis for the composition corrector (problems with ids + positions)
export function analyseDoc(doc: any, el: any) {
  const { byId, abs } = absMap(doc);
  const siteOf = (id: string): string => { const n = byId.get(id); return n?.parentId ? siteOf(n.parentId) : id; };
  const top = doc.nodes.filter((n: any) => !n.parentId && !/^tier-\d+-/.test(n.id) && n.id !== 'subtitle');
  const sites = top.filter((n: any) => n.type === 'group');
  const panels = top.filter((n: any) => n.type === 'note');
  // canvas = bbox of everything (incl. tier labels), like `check`
  const all = [...abs.values()]; const x0 = Math.min(...all.map(b => b.x)), y0 = Math.min(...all.map(b => b.y));
  const W = Math.max(...all.map(b => b.x + b.w)) - x0, H = Math.max(...all.map(b => b.y + b.h)) - y0;
  const poly = polyOf(abs);
  const boxes = doc.nodes.filter((n: any) => n.type === 'device' || n.type === 'note' || n.id === 'title').map((n: any) => { const b = abs.get(n.id)!; return { id: n.id, b: { x: b.x + 2, y: b.y + 2, w: b.w - 4, h: b.h - 4 } }; });
  const E = doc.edges.filter((e: any) => byId.has(e.source) && byId.has(e.target)).map((e: any) => ({ e, p: poly(e), flow: e.data?.kind === 'flow' }));
  // problems
  const thru: { edge: string; src: string; tgt: string; box: string; flow: boolean; at: Pt }[] = [];
  for (const { e, p, flow } of E) { const rel = new Set([e.source, e.target]);
    for (const o of boxes) if (!rel.has(o.id) && p.slice(1).some((q: Pt, i: number) => segRect(p[i], q, o.b))) thru.push({ edge: flow ? e.id.replace(/-\d+-\d+$/, '') : e.id, src: e.source, tgt: e.target, box: o.id, flow, at: { x: o.b.x + o.b.w / 2, y: o.b.y + o.b.h / 2 } }); }
  const cross: { a: string; b: string; key: string; at: Pt; flow: boolean }[] = [];
  const pairKey = (e: any) => { const a = siteOf(e.source), b = siteOf(e.target); return a === b ? a : [a, b].sort().join('~'); };
  for (let i = 0; i < E.length; i++) for (let j = i + 1; j < E.length; j++) {
    const P1 = E[i].p, Q = E[j].p;
    for (let a = 0; a + 1 < P1.length; a++) for (let b = 0; b + 1 < Q.length; b++) { const x = segX(P1[a], P1[a + 1], Q[b], Q[b + 1]);
      if (x) cross.push({ a: E[i].e.id, b: E[j].e.id, key: [pairKey(E[i].e), pairKey(E[j].e)].sort().join(' x '), at: x, flow: E[i].flow || E[j].flow }); }
  }
  // sibling overlaps + cramped gaps (same parent; top level = sites, panels, title)
  const isNote = (id: string) => byId.get(id)?.type === 'note';
  const sib = new Map<string, string[]>();
  for (const n of doc.nodes) { if (/^tier-\d+-/.test(n.id) || n.id === 'subtitle') continue; const k = n.parentId ?? '_'; if (!sib.has(k)) sib.set(k, []); sib.get(k)!.push(n.id); }
  const overl: { a: string; b: string; area: number; at: Pt }[] = []; const cramped: { a: string; b: string; gap: number; at: Pt }[] = [];
  for (const ids of sib.values()) for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const A = abs.get(ids[i])!, B = abs.get(ids[j])!;
    const ox = Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x), oy = Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y);
    const at = { x: (Math.max(A.x, B.x) + Math.min(A.x + A.w, B.x + B.w)) / 2, y: (Math.max(A.y, B.y) + Math.min(A.y + A.h, B.y + B.h)) / 2 };
    const notes = isNote(ids[i]) && isNote(ids[j]); // stacked side-rail panels use 16px by design: not a problem
    if (ox > 0 && oy > 0 && ox * oy > 4) overl.push({ a: ids[i], b: ids[j], area: Math.round(ox * oy), at });
    else if (notes) continue;
    else if (oy > 0 && ox <= 0 && -ox < 24) cramped.push({ a: ids[i], b: ids[j], gap: Math.round(-ox), at });
    else if (ox > 0 && oy <= 0 && -oy < 24) cramped.push({ a: ids[i], b: ids[j], gap: Math.round(-oy), at });
  }
  return { doc, el, byId, abs, siteOf, top, sites, panels, x0, y0, W, H, E, thru, cross, overl, cramped };
}
export type Analysis = ReturnType<typeof analyseDoc>;

/** Text geometry report + ASCII occupancy map for the composition corrector (R5 "text" feedback mode, ≈1–2.5k tokens). */
export function textReport(an: Analysis) {
  const { W, H, x0, y0 } = an; const L: string[] = [];
  const R = (v: number) => Math.round(v);
  // occupancy (top-level boxes) at 16 px
  const G = 16, gw = Math.ceil(W / G), gh = Math.ceil(H / G); const occ = new Uint8Array(gw * gh);
  const mark = (b: Box) => { for (let gy = Math.max(0, Math.floor((b.y - y0) / G)); gy < Math.min(gh, Math.ceil((b.y + b.h - y0) / G)); gy++) for (let gx = Math.max(0, Math.floor((b.x - x0) / G)); gx < Math.min(gw, Math.ceil((b.x + b.w - x0) / G)); gx++) occ[gy * gw + gx] = 1; };
  for (const n of an.doc.nodes) if (!n.parentId) mark(an.abs.get(n.id)!);
  const fill = occ.reduce((a, v) => a + v, 0) / (gw * gh);
  const devN = an.doc.nodes.filter((n: any) => n.type === 'device').length;
  L.push(`CASE ${an.el.title?.text ?? ''}`.trim());
  L.push(`CANVAS x=${R(x0)} y=${R(y0)} w=${R(W)} h=${R(H)} | aspect ${(W / H).toFixed(2)} (target ~1.6) | fill ${(fill * 100).toFixed(0)}% of bbox | ${an.sites.length} top containers, ${devN} devices, ${an.panels.length} panels`);
  const sc = Math.min(1600 / W, 1000 / H);
  L.push(`SCALE fit 1600x1000: ${sc.toFixed(2)} -> 13px device text renders at ${(13 * sc).toFixed(1)}px${13 * sc < 8 ? ' (UNREADABLE, <8px: compact the layout)' : 13 * sc < 10 ? ' (small)' : ''}`);
  // largest empty rectangles (iterative maximal rectangle on the grid)
  const free = Uint8Array.from(occ, v => v ? 0 : 1); const empties: Box[] = [];
  for (let k = 0; k < 6; k++) {
    const hgt = new Int32Array(gw); let best = { a: 0, x: 0, y: 0, w: 0, h: 0 };
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) hgt[gx] = free[gy * gw + gx] ? hgt[gx] + 1 : 0;
      const st: number[] = [];
      for (let gx = 0; gx <= gw; gx++) { const hh = gx < gw ? hgt[gx] : 0;
        while (st.length && hgt[st[st.length - 1]] >= hh) { const top = st.pop()!; const h0 = hgt[top]; const left = st.length ? st[st.length - 1] + 1 : 0; const a = h0 * (gx - left);
          if (a > best.a) best = { a, x: left, y: gy - h0 + 1, w: gx - left, h: h0 }; }
        st.push(gx); }
    }
    if (best.a * G * G < Math.max(160 * 160, 0.015 * W * H)) break;
    empties.push({ x: x0 + best.x * G, y: y0 + best.y * G, w: best.w * G, h: best.h * G });
    for (let gy = best.y; gy < best.y + best.h; gy++) for (let gx = best.x; gx < best.x + best.w; gx++) free[gy * gw + gx] = 0;
  }
  L.push(`EMPTY REGIONS (largest free rectangles between top-level boxes, canvas px): ${empties.length ? empties.map(e => `[x=${e.x} y=${e.y} w=${e.w} h=${e.h} = ${(e.w * e.h / (W * H) * 100).toFixed(0)}%]`).join(' ') : 'none significant'}`);
  // full-width / full-height empty bands
  const bands = (n: number, m: number, at: (i: number, j: number) => number) => { const out: [number, number][] = []; let s = -1;
    for (let i = 0; i <= n; i++) { const empty = i < n && [...Array(m).keys()].every(j => !at(i, j)); if (empty && s < 0) s = i; if (!empty && s >= 0) { if ((i - s) * G >= 64) out.push([s * G, (i - s) * G]); s = -1; } } return out; };
  const hb = bands(gh, gw, (i, j) => occ[i * gw + j]), vb = bands(gw, gh, (i, j) => occ[j * gw + i]);
  if (hb.length || vb.length) L.push(`EMPTY BANDS: ${[...hb.map(([s, l]) => `horizontal y=${R(y0 + s)}..${R(y0 + s + l)}`), ...vb.map(([s, l]) => `vertical x=${R(x0 + s)}..${R(x0 + s + l)}`)].join('; ')}`);
  // containers
  L.push('', 'CONTAINERS (id kind x y w h #devices tiers | children clusters):');
  const conts = an.el.containers as any[]; const devCount = (id: string): number => { const c = conts.find(x => x.id === id); return c ? c.children.reduce((a: number, k: string) => a + (conts.some(x => x.id === k) ? devCount(k) : 1), 0) : 0; };
  const siteLines = conts.filter(c => !c.parent);
  for (const c of siteLines.slice(0, 40)) { const b = an.abs.get(c.id)!; const cl = conts.filter(x => x.parent === c.id);
    L.push(`- ${c.id} ${c.kind} ${R(b.x)} ${R(b.y)} ${R(b.w)} ${R(b.h)} #${devCount(c.id)} ${(c.tiers ?? []).join('>')}${cl.length ? ' | ' + cl.slice(0, 6).map(x => { const q = an.abs.get(x.id)!; return `${x.id}(${R(q.x)},${R(q.y)},${R(q.w)}x${R(q.h)})`; }).join(' ') + (cl.length > 6 ? ` +${cl.length - 6}` : '') : ''}`); }
  if (siteLines.length > 40) L.push(`  ... +${siteLines.length - 40} more`);
  L.push('PANELS/TITLE: ' + [...an.panels, ...an.top.filter((n: any) => n.id === 'title')].map((n: any) => { const b = an.abs.get(n.id)!; return `${n.id}(${R(b.x)},${R(b.y)},${R(b.w)}x${R(b.h)})`; }).join(' '));
  // problems
  L.push('', 'PROBLEMS');
  const cap = <T,>(xs: T[], n: number, f: (x: T) => string) => xs.slice(0, n).map(f).join('; ') + (xs.length > n ? `; ... +${xs.length - n} more` : '');
  const tl = an.thru.filter(t => !t.flow), tf = an.thru.filter(t => t.flow);
  L.push(`links through boxes: ${tl.length}${tl.length ? ' - ' + cap(tl, 12, t => `${t.edge} ${t.src}->${t.tgt} crosses ${t.box}`) : ''}`);
  L.push(`flows through boxes: ${tf.length}${tf.length ? ' - ' + cap(tf, 8, t => `${t.edge} crosses ${t.box}`) : ''}`);
  const cl = an.cross.filter(c => !c.flow);
  const groups = new Map<string, { n: number; xs: number[]; ys: number[] }>();
  for (const c of cl) { const g = groups.get(c.key) ?? { n: 0, xs: [], ys: [] }; g.n++; g.xs.push(c.at.x); g.ys.push(c.at.y); groups.set(c.key, g); }
  const gs = [...groups.entries()].sort((a, b) => b[1].n - a[1].n);
  L.push(`link crossings: ${cl.length} (all incl. flows ${an.cross.length}); hotspots by site pair (a~b = link between sites a and b; a = inside a):`);
  for (const [k, g] of gs.slice(0, 10)) L.push(`  ${g.n}x  ${k}  around (${R(g.xs.reduce((a, b) => a + b, 0) / g.n)},${R(g.ys.reduce((a, b) => a + b, 0) / g.n)})`);
  if (gs.length > 10) L.push(`  ... +${gs.length - 10} more groups (${gs.slice(10).reduce((a, g) => a + g[1].n, 0)} crossings)`);
  L.push(`sibling overlaps: ${an.overl.length}${an.overl.length ? ' - ' + cap(an.overl, 10, o => `${o.a}/${o.b} ${o.area}px2`) : ''}`);
  L.push(`cramped gaps <24px: ${an.cramped.length}${an.cramped.length ? ' - ' + cap(an.cramped, 12, o => `${o.a}|${o.b} ${o.gap}px`) : ''}`);
  // ASCII map
  const cols = 80, rows = Math.max(12, Math.min(28, Math.round(cols * (H / W) / 2)));
  const used = new Set<string>(); const letter = new Map<string, string>();
  for (const s of an.sites) { const cand = [...s.id.toLowerCase().replace(/[^a-z]/g, ''), ...'abcdefghijklmnopqrstuvwxyz'].find(ch => !used.has(ch)) ?? '?'; used.add(cand); letter.set(s.id, cand); }
  an.panels.forEach((p: any, i: number) => letter.set(p.id, i < 9 ? String(i + 1) : '+'));
  letter.set('title', '^');
  const cw = W / cols, ch = H / rows; const devBoxes = an.doc.nodes.filter((n: any) => n.type === 'device').map((n: any) => an.abs.get(n.id)!);
  const tops = an.top.filter((n: any) => letter.has(n.id)).map((n: any) => ({ id: n.id, b: an.abs.get(n.id)! })).sort((a: any, b: any) => a.b.w * a.b.h - b.b.w * b.b.h);
  const hit = (b: Box, x: number, y: number) => x < b.x + b.w && x + cw > b.x && y < b.y + b.h && y + ch > b.y;
  const map: string[] = [];
  for (let r = 0; r < rows; r++) { let line = '';
    for (let c = 0; c < cols; c++) { const x = x0 + c * cw, y = y0 + r * ch; const t = tops.find((o: any) => hit(o.b, x, y));
      if (!t) { line += '.'; continue; } const l = letter.get(t.id)!;
      line += an.sites.some((s: any) => s.id === t.id) && devBoxes.some((d: Box) => hit(d, x, y)) ? l.toUpperCase() : l; }
    map.push(line); }
  L.push('', `ASCII MAP ${cols}x${rows}, 1 char = ${R(cw)}x${R(ch)} px; lowercase = container area, UPPERCASE = has a device, digits = panels, ^ = title, . = empty`);
  L.push('legend: ' + [...letter.entries()].map(([id, l]) => `${l}=${id}`).join(' '));
  L.push(...map);
  return L.join('\n') + '\n';
}
