// Canvas geometry for copilot edits on PLAIN React Flow docs (and annotations on engine docs). Pure, browser + node.
// The LLM never sends coordinates: it names an anchor element + side, or a target group. This module turns that into a
// collision-free position (≥ GAP px to every sibling), grows containers to enclose their children, pushes siblings out
// of a grown container's way, and re-routes the edges whose geometry changed with the engine's obstacle-aware router.
import type { AppDiagram, DEdge, DNode } from '../harness/types';
import { absMap, checkDoc, nodeSize, type Box } from '../concepts/tier-rails/analysis';
import { Channels, ctr, inflate, orthoRoute, polyClear, borderToward, containerAnchor, type Obstacle, type P, type Rect } from '../concepts/tier-rails/geom';
import { sortParents } from './protocol';

export type Side = 'right' | 'left' | 'below' | 'above';
/** minimum free gap between sibling boxes */
export const GAP = 24;
const STEP_X = 40, STEP_Y = 64;
/** container padding: header on top for the label */
export const PAD = { top: 52, side: 24, bottom: 24 };

const R = (v: number) => Math.round(v);
const toRect = (b: Box): Rect => ({ x1: b.x, y1: b.y, x2: b.x + b.w, y2: b.y + b.h });
const hit = (a: Box, b: Box, gap = 0) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

export const isAnnotation = (id: string) => id.startsWith('ann.');

/** How an edit that needs room gets it (round 10, plain docs).
 *  sweep (default since round 10): put the new box exactly where asked; everything on the far side of the insertion
 *         line shifts by the same amount (like inserting a spreadsheet column / row), so rows, columns and relative
 *         order stay intact. Blind judges: 6.4-6.7 vs 5.2-5.3 for push (knowledge/36-making-room.md).
 *  push : slide the new box along its side until free; a grown container pushes only the siblings it hits (cascade).
 *         Rollback: DIAGRAM_SPACE=push.
 *  raw  : put it where asked and leave collisions (an LLM or tidy resolves them; experiment only). */
export type SpaceMode = 'push' | 'sweep' | 'raw';
const envFlag = (k: string) => (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.[k];
const envSpace = () => envFlag('DIAGRAM_SPACE');
export const space = { mode: ((m => (m === 'push' || m === 'raw' ? m : 'sweep'))(envSpace())) as SpaceMode };
export const boxesOf = (doc: AppDiagram) => absMap(doc).abs;
export const sizeOf = (n: DNode) => nodeSize(n);
export const childrenOf = (doc: AppDiagram, parent: string | undefined) => doc.nodes.filter(n => (n.parentId ?? undefined) === parent);

/** Rows inside a container: children clustered by vertical centre (±24 px), top→bottom, each row left→right. */
export function rowsOf(doc: AppDiagram, parent: string | undefined, kinds: string[] = ['device']): DNode[][] {
  const abs = boxesOf(doc);
  const kids = childrenOf(doc, parent).filter(n => kinds.includes(n.type ?? '') && !/^tier-\d+-/.test(n.id));
  const cy = (n: DNode) => { const b = abs.get(n.id)!; return b.y + b.h / 2; };
  const rows: DNode[][] = [];
  for (const n of [...kids].sort((a, b) => cy(a) - cy(b))) {
    const r = rows.find(r => Math.abs(cy(r[0]) - cy(n)) <= 24);
    if (r) r.push(n); else rows.push([n]);
  }
  for (const r of rows) r.sort((a, b) => abs.get(a.id)!.x - abs.get(b.id)!.x);
  return rows;
}

/** Relational placement → RELATIVE position inside `parent`. Never overlaps a sibling (≥ GAP), may be negative
 *  (the container then grows, see fitContainers). */
export function place(doc: AppDiagram, o: { parent?: string; anchor?: string; side?: Side; size: { w: number; h: number }; exclude?: string[]; insert?: boolean }): { x: number; y: number } {
  const abs = boxesOf(doc);
  const pAbs = o.parent ? abs.get(o.parent)! : { x: 0, y: 0, w: 0, h: 0 };
  const sibs = childrenOf(doc, o.parent).filter(n => !(o.exclude ?? []).includes(n.id) && !/^tier-\d+-/.test(n.id)).map(n => ({ id: n.id, b: rel(abs.get(n.id)!, pAbs) }));
  const { w, h } = o.size;
  let side: Side = o.side ?? 'right'; let c: { x: number; y: number };
  const a = o.anchor ? abs.get(o.anchor) : undefined;
  if (a) {
    const ab = rel(a, pAbs);
    c = side === 'right' ? { x: ab.x + ab.w + STEP_X, y: ab.y + (ab.h - h) / 2 }
      : side === 'left' ? { x: ab.x - STEP_X - w, y: ab.y + (ab.h - h) / 2 }
      : side === 'below' ? { x: ab.x + (ab.w - w) / 2, y: ab.y + ab.h + STEP_Y }
      : { x: ab.x + (ab.w - w) / 2, y: ab.y - STEP_Y - h };
  } else if (o.parent) {
    const rows = rowsOf(doc, o.parent, ['device', 'group', 'note', 'text']);
    const last = rows[rows.length - 1];
    if (last?.length) { const lb = rel(abs.get(last[last.length - 1].id)!, pAbs); c = { x: lb.x + lb.w + STEP_X, y: lb.y + (lb.h - h) / 2 }; side = 'right'; }
    else c = { x: PAD.side, y: PAD.top };
  } else {
    // free area: right of everything at the top (top-level), or the origin of an empty canvas
    const tops = sibs.map(s => s.b);
    if (!tops.length) c = { x: 0, y: 0 };
    else { c = { x: Math.max(...tops.map(b => b.x + b.w)) + 2 * STEP_X, y: Math.min(...tops.map(b => b.y)) }; side = 'below'; }
  }
  // inside a group never start left of / above the padding: a wider box centred under a narrower anchor would make
  // fitContainers shift the whole group left by the difference (round 11: WAN Edge at x=-4)
  if (o.parent) c = { x: Math.max(c.x, PAD.side), y: Math.max(c.y, PAD.top) };
  // slide in the placement direction until free (push mode); sweep/raw keep the asked-for spot
  // insert=true (new devices / groups on plain docs): sweep/raw keep the asked-for spot and makeRoom shifts the rest;
  // annotations, moves and engine docs always slide (they cannot push engine-placed nodes)
  for (let i = 0; i < (o.insert && space.mode !== 'push' ? 0 : 200); i++) {
    const me = { x: c.x, y: c.y, w, h };
    const blk = sibs.find(s => hit(me, s.b, GAP - 0.5));
    if (!blk) break;
    const b = blk.b;
    if (side === 'right') c.x = b.x + b.w + STEP_X; else if (side === 'left') c.x = b.x - STEP_X - w;
    else if (side === 'below') c.y = b.y + b.h + GAP + 8; else c.y = b.y - GAP - 8 - h;
  }
  return { x: R(c.x / 4) * 4, y: R(c.y / 4) * 4 };
}
const rel = (b: Box, p: { x: number; y: number }): Box => ({ x: b.x - p.x, y: b.y - p.y, w: b.w, h: b.h });

const isGroup = (n: DNode | undefined) => n?.type === 'group';

/** Grow every container on the parent chain of `id` so it encloses its children with padding; a container that grew
 *  or moved pushes its siblings away (cascade), then its own parent is fitted. Mutates `doc`. Returns ids moved. */
export function fitContainers(doc: AppDiagram, id: string): string[] {
  const moved = new Set<string>();
  const byId = new Map(doc.nodes.map(n => [n.id, n]));
  let cur = byId.get(id)?.parentId;
  let guard = 0;
  while (cur && guard++ < 20) {
    const c = byId.get(cur); if (!isGroup(c)) break;
    if (fitOne(doc, c!)) { moved.add(c!.id); for (const m of resolve(doc, c!.id)) moved.add(m); }
    cur = c!.parentId;
  }
  if (!byId.get(id)?.parentId) for (const m of resolve(doc, id)) moved.add(m);
  return [...moved];
}
/** make room for `id` among its siblings with the active strategy (push / sweep / raw) */
export const makeRoom = (doc: AppDiagram, id: string) => resolve(doc, id);
/** shrink-wrap a container around its children (a group created empty starts at a default size) */
export function shrinkToContent(doc: AppDiagram, id: string) {
  const c = doc.nodes.find(n => n.id === id); const kids = doc.nodes.filter(n => n.parentId === id); if (!c || !kids.length) return;
  const minX = Math.min(...kids.map(k => k.position.x)), minY = Math.min(...kids.map(k => k.position.y));
  for (const k of kids) k.position = { x: k.position.x - minX + PAD.side, y: k.position.y - minY + PAD.top };
  c.width = R(Math.max(...kids.map(k => k.position.x + nodeSize(k).w)) + PAD.side); c.height = R(Math.max(...kids.map(k => k.position.y + nodeSize(k).h)) + PAD.bottom);
}
const resolve = (doc: AppDiagram, id: string) => (space.mode === 'sweep' ? sweep(doc, id) : space.mode === 'raw' ? [] : separate(doc, id));

/** sweep: make room for `fixed` among its siblings by shifting every sibling beyond the insertion line (all rows /
 *  columns, not only the boxes hit), so alignment and order are preserved. Horizontal when the blocked box lies mostly
 *  to the side, vertical when it lies mostly below/above. Repeats until `fixed` is clear. */
export function sweep(doc: AppDiagram, fixed: string): string[] {
  const byId = new Map(doc.nodes.map(n => [n.id, n]));
  const f = byId.get(fixed); if (!f) return [];
  const sibs = doc.nodes.filter(n => n.parentId === f.parentId && n.id !== f.id && !/^tier-\d+-/.test(n.id));
  const box = (n: DNode) => { const s = nodeSize(n); return { x: n.position.x, y: n.position.y, w: s.w, h: s.h }; };
  const SEP = f.parentId ? 40 : 40; const moved = new Set<string>();
  for (let guard = 0; guard < 30; guard++) {
    const A = box(f); const hits = sibs.filter(s => hit(A, box(s), GAP - 0.5)); if (!hits.length) break;
    const B = box(hits[0]);
    const cx = (B.x + B.w / 2) - (A.x + A.w / 2), cy = (B.y + B.h / 2) - (A.y + A.h / 2);
    const horiz = Math.abs(cx) / (A.w + B.w) >= Math.abs(cy) / (A.h + B.h);
    if (horiz && cx >= 0) { const line = Math.min(...hits.filter(h => box(h).x > A.x).map(h => box(h).x), B.x); const dx = A.x + A.w + SEP - line; for (const s of sibs) if (box(s).x >= line - 0.5) { s.position = { x: R(s.position.x + dx), y: s.position.y }; moved.add(s.id); } }
    // blocker on the left / above: the canvas grows right / down only, so `fixed` and everything beyond it move instead
    else if (horiz) { const dx = B.x + B.w + SEP - A.x; for (const s of [f, ...sibs.filter(s => box(s).x >= A.x - 0.5 && s.id !== hits[0].id)]) { s.position = { x: R(s.position.x + dx), y: s.position.y }; moved.add(s.id); } }
    else if (cy >= 0) { const line = Math.min(...hits.filter(h => box(h).y > A.y).map(h => box(h).y), B.y); const dy = A.y + A.h + SEP - line; for (const s of sibs) if (box(s).y >= line - 0.5) { s.position = { x: s.position.x, y: R(s.position.y + dy) }; moved.add(s.id); } }
    else { const dy = B.y + B.h + SEP - A.y; for (const s of [f, ...sibs.filter(s => box(s).y >= A.y - 0.5 && s.id !== hits[0].id)]) { s.position = { x: s.position.x, y: R(s.position.y + dy) }; moved.add(s.id); } }
  }
  return [...moved];
}

/** Fit one container around its children. Returns true if its box changed. */
export function fitOne(doc: AppDiagram, c: DNode): boolean {
  const kids = doc.nodes.filter(n => n.parentId === c.id);
  if (!kids.length) return false;
  const bs = kids.map(k => ({ k, s: nodeSize(k) }));
  const minX = Math.min(...bs.map(b => b.k.position.x)), minY = Math.min(...bs.map(b => b.k.position.y));
  let dx = 0, dy = 0;
  if (minX < PAD.side) dx = PAD.side - minX;
  if (minY < PAD.top) dy = PAD.top - minY;
  if (dx || dy) { for (const k of kids) k.position = { x: k.position.x + dx, y: k.position.y + dy }; c.position = { x: c.position.x - dx, y: c.position.y - dy }; }
  const maxX = Math.max(...bs.map(b => b.k.position.x + b.s.w)), maxY = Math.max(...bs.map(b => b.k.position.y + b.s.h));
  const w0 = (c.width ?? 0) + dx, h0 = (c.height ?? 0) + dy;
  const w = Math.max(w0, maxX + PAD.side), h = Math.max(h0, maxY + PAD.bottom);
  const changed = !!(dx || dy || w !== c.width || h !== c.height);
  c.width = R(w); c.height = R(h);
  return changed;
}

/** Push siblings of `fixed` (same parent) that sit closer than GAP, away along the dominant axis; cascades. */
export function separate(doc: AppDiagram, fixed: string): string[] {
  const byId = new Map(doc.nodes.map(n => [n.id, n]));
  const f = byId.get(fixed); if (!f) return [];
  const sibs = doc.nodes.filter(n => n.parentId === f.parentId && !/^tier-\d+-/.test(n.id));
  const box = (n: DNode) => { const s = nodeSize(n); return { x: n.position.x, y: n.position.y, w: s.w, h: s.h }; };
  const moved = new Set<string>(); const queue = [f.id];
  for (let guard = 0; queue.length && guard < 400; guard++) {
    const a = byId.get(queue.shift()!)!; const A = box(a);
    for (const s of sibs) {
      if (s.id === a.id || s.id === f.id) continue;
      const B = box(s); if (!hit(A, B, GAP - 0.5)) continue;
      // push direction: where B's centre lies relative to A (normalised by size), default right
      const cx = (B.x + B.w / 2) - (A.x + A.w / 2), cy = (B.y + B.h / 2) - (A.y + A.h / 2);
      const horiz = Math.abs(cx) / (A.w + B.w) >= Math.abs(cy) / (A.h + B.h);
      if (horiz) s.position = { x: cx >= 0 ? A.x + A.w + GAP + 16 : A.x - GAP - 16 - B.w, y: s.position.y };
      else s.position = { x: s.position.x, y: cy >= 0 ? A.y + A.h + GAP + 16 : A.y - GAP - 16 - B.h };
      s.position = { x: R(s.position.x), y: R(s.position.y) };
      moved.add(s.id); queue.push(s.id);
    }
  }
  return [...moved];
}

// ---------------------------------------------------------------- routing (engine router, plain docs)
const ancestors = (byId: Map<string, DNode>, id: string) => { const out: string[] = []; let n = byId.get(id); let g = 0; while (n && g++ < 50) { out.push(n.id); n = n.parentId ? byId.get(n.parentId) : undefined; } return out; };

/** Route one edge: straight (floating) if the border-to-border line is clear, otherwise orthogonal around obstacles. */
function routeOne(doc: AppDiagram, e: DEdge, abs: Map<string, Box>, byId: Map<string, DNode>, channels: Channels): P[] | undefined | null {
  const A = abs.get(e.source), B = abs.get(e.target); if (!A || !B) return null;
  const ra = toRect(A), rb = toRect(B);
  const ex = new Set([...ancestors(byId, e.source), ...ancestors(byId, e.target)]);
  const obs: Obstacle[] = [];
  for (const n of doc.nodes) {
    if (ex.has(n.id) || /^tier-\d+-/.test(n.id)) continue;
    const b = abs.get(n.id); if (!b) continue;
    if (n.type === 'group') obs.push({ id: n.id, r: inflate(toRect(b), 6) });
    else obs.push({ id: n.id, r: inflate(toRect(b), 10) });
  }
  const ca = isGroup(byId.get(e.source)), cb = isGroup(byId.get(e.target));
  let pa: P, pb: P;
  if (!ca && !cb) { pa = borderToward(ra, ctr(rb)); pb = borderToward(rb, ctr(ra)); }
  else if (!ca) { pb = containerAnchor(rb, ctr(ra)); pa = borderToward(ra, pb); }
  else if (!cb) { pa = containerAnchor(ra, ctr(rb)); pb = borderToward(rb, pa); }
  else { pa = containerAnchor(ra, ctr(rb)); pb = containerAnchor(rb, pa); }
  if (polyClear([pa, pb], obs)) return !ca && !cb ? undefined : [pa, pb];
  const s = ca ? pa : ctr(ra), t = cb ? pb : ctr(rb);
  const r = orthoRoute(s, t, { srcRect: ca ? undefined : ra, tgtRect: cb ? undefined : rb, obstacles: obs, channels, group: e.id });
  if (r && r.length >= 2) { channels.add(r, e.id); return r; }
  return !ca && !cb ? undefined : [pa, pb];
}

/** Re-route the given edges (ids) in place. Edges with unknown endpoints are left alone (reported as dangling). */
export function rerouteEdges(doc: AppDiagram, ids: Iterable<string>) {
  const set = new Set(ids); if (!set.size) return;
  const abs = boxesOf(doc); const byId = new Map(doc.nodes.map(n => [n.id, n]));
  const channels = new Channels();
  for (const e of doc.edges) if (!set.has(e.id) && e.data?.points?.length) channels.add(e.data.points, e.id);
  for (const e of doc.edges) {
    if (!set.has(e.id)) continue;
    const pts = routeOne(doc, e, abs, byId, channels);
    if (pts === null) continue;
    e.data = { ...(e.data ?? {}), points: pts ? pts.map(p => ({ x: R(p.x), y: R(p.y) })) : undefined };
    if (!e.data.points) delete e.data.points;
  }
}

/** Edges whose geometry is stale after an edit: an endpoint (or an ancestor of it) moved/resized, the edge is new,
 *  or its current polyline now passes through a box. */
export function staleEdges(before: AppDiagram | undefined, after: AppDiagram): string[] {
  const a0 = before ? boxesOf(before) : new Map<string, Box>(); const a1 = boxesOf(after);
  const changed = (id: string) => { const p = a0.get(id), q = a1.get(id); return !p || !q || p.x !== q.x || p.y !== q.y || p.w !== q.w || p.h !== q.h; };
  const old = new Map((before?.edges ?? []).map(e => [e.id, e]));
  const boxes = after.nodes.filter(n => n.type === 'device' || n.type === 'note' || n.type === 'text').map(n => ({ id: n.id, r: inflate(toRect(a1.get(n.id)!), -2) }));
  const out: string[] = [];
  for (const e of after.edges) {
    if (!old.has(e.id) || JSON.stringify(old.get(e.id)!.source + old.get(e.id)!.target) !== JSON.stringify(e.source + e.target) || changed(e.source) || changed(e.target)) { out.push(e.id); continue; }
    const pts = e.data?.points; if (!pts || pts.length < 2) continue;
    if (!polyClear(pts, boxes.filter(b => b.id !== e.source && b.id !== e.target))) out.push(e.id);
  }
  return out;
}

// ---------------------------------------------------------------- quality gates
export type Gates = { overlaps: number; edgesThruBoxes: number; outOfParent: number; dangling: number; cramped: number };
export function gatesOf(doc: AppDiagram): Gates {
  const ids = new Set(doc.nodes.map(n => n.id));
  const dangling = doc.edges.filter(e => !ids.has(e.source) || !ids.has(e.target)).length;
  if (!doc.nodes.length) return { overlaps: 0, edgesThruBoxes: 0, outOfParent: 0, dangling, cramped: 0 };
  const m = checkDoc({ ...doc, edges: doc.edges.filter(e => ids.has(e.source) && ids.has(e.target)) });
  return { overlaps: m.overlaps, edgesThruBoxes: m.edgesThruBoxes, outOfParent: m.outOfParent, dangling, cramped: crampedPairs(doc) };
}
/** sibling device/group pairs closer than GAP (informational; tier labels and stacked side panels excluded) */
function crampedPairs(doc: AppDiagram) {
  const abs = boxesOf(doc); const sib = new Map<string, DNode[]>();
  for (const n of doc.nodes) if (n.type === 'device' || n.type === 'group') { const k = n.parentId ?? '_'; if (!sib.has(k)) sib.set(k, []); sib.get(k)!.push(n); }
  let c = 0;
  for (const ns of sib.values()) for (let i = 0; i < ns.length; i++) for (let j = i + 1; j < ns.length; j++) {
    const a = abs.get(ns[i].id)!, b = abs.get(ns[j].id)!; if (hit(a, b, GAP - 1) && !hit(a, b, 0)) c++;
  }
  return c;
}
export const gatesWorse = (a: Gates, b: Gates) =>
  (['overlaps', 'edgesThruBoxes', 'outOfParent', 'dangling'] as const).filter(k => b[k] > a[k]).map(k => `${k} ${a[k]}→${b[k]}`);

/** Finish a plain-doc edit: fit containers of touched nodes, re-route stale edges, order parents first. */
export function settle(before: AppDiagram | undefined, doc: AppDiagram, touched: string[] = []) {
  for (const id of touched) if (doc.nodes.some(n => n.id === id)) fitContainers(doc, id);
  if (before && compaction.on && space.mode === 'sweep') compactAfter(before, doc, touched);
  doc.nodes = sortParents(doc.nodes);
  rerouteEdges(doc, staleEdges(before, doc));
  return doc;
}

/** Round 11: after an edit, take back the room the edit no longer needs. `DIAGRAM_COMPACT=off` disables it.
 *  Only the containers on the parent chains of what changed (touched, removed) and the top level are compacted:
 *  - a container that has slack beyond its content (e.g. after a removal) shrinks back to the slack it had before;
 *  - an empty band across a WHOLE sibling set (an empty column or row) that is wider than it was before the edit
 *    closes back to max(group gap, its old width). Order, rows and alignment are kept by construction; the user's
 *    own white space is kept because a band never closes below its width before the edit. */
export const compaction = { on: envFlag('DIAGRAM_COMPACT') !== 'off' };
export function compactAfter(before: AppDiagram, doc: AppDiagram, touched: string[]) {
  const now = new Map(doc.nodes.map(n => [n.id, n])), was = new Map(before.nodes.map(n => [n.id, n]));
  const chain = (id: string | undefined, m: Map<string, DNode>): string[] => { const out: string[] = []; let p = id ? m.get(id)?.parentId : undefined; let g = 0; while (p && g++ < 50) { out.push(p); p = m.get(p)?.parentId; } return out; };
  const removed = before.nodes.filter(n => !now.has(n.id)).map(n => n.id);
  const conts = new Set<string>([...touched.flatMap(id => [id, ...chain(id, now)]).filter(id => now.get(id)?.type === 'group'), ...removed.flatMap(id => chain(id, was)).filter(id => now.has(id))]);
  const depth = (id: string) => chain(id, now).length;
  const ext = (kids: DNode[]) => ({ w: Math.max(...kids.map(k => k.position.x + nodeSize(k).w)), h: Math.max(...kids.map(k => k.position.y + nodeSize(k).h)) });
  const closeBands = (parent: string | undefined) => {
    const sib = doc.nodes.filter(n => (n.parentId ?? undefined) === parent && n.type !== 'text' && !isAnnotation(n.id) && !/^tier-\d+-/.test(n.id));
    for (const ax of ['x', 'y'] as const) for (let g = 0; g < 20; g++) {
      const sz = (n: DNode) => (ax === 'x' ? nodeSize(n).w : nodeSize(n).h);
      const order = [...sib].sort((a, b) => a.position[ax] - b.position[ax]); let end = -Infinity, cut = -1;
      for (let i = 0; i < order.length; i++) { const a = order[i].position[ax]; if (i && a - end > 40 + 1) { cut = i; break; } end = Math.max(end, a + sz(order[i])); }
      if (cut < 0) break;
      const L = order.slice(0, cut), Rr = order.slice(cut), a = Rr[0].position[ax];
      const Lb = L.map(n => was.get(n.id)).filter(Boolean) as DNode[], Rb = Rr.map(n => was.get(n.id)).filter(Boolean) as DNode[];
      const old = Lb.length && Rb.length && (Lb[0].parentId ?? undefined) === parent ? Math.min(...Rb.map(n => n.position[ax])) - Math.max(...Lb.map(n => n.position[ax] + nodeSize(n)[ax === 'x' ? 'w' : 'h'])) : 40;
      const d = a - end - Math.max(40, old); if (d <= 1) break;
      for (const n of Rr) n.position = { ...n.position, [ax]: R(n.position[ax] - d) };
    }
  };
  for (const id of [...conts].sort((a, b) => depth(b) - depth(a))) {
    const c = now.get(id)!; const kids = doc.nodes.filter(n => n.parentId === id); if (!kids.length) continue;
    closeBands(id);
    const e = ext(kids), b = was.get(id); const bk = before.nodes.filter(n => n.parentId === id);
    const slack = b && bk.length ? { w: Math.max(PAD.side, (b.width ?? 0) - ext(bk).w), h: Math.max(PAD.bottom, (b.height ?? 0) - ext(bk).h) } : { w: PAD.side, h: PAD.bottom };
    if ((c.width ?? 0) > e.w + slack.w + 1) c.width = R(e.w + slack.w);
    if ((c.height ?? 0) > e.h + slack.h + 1) c.height = R(e.h + slack.h);
  }
  closeBands(undefined);
}

export const unionBox = (bs: Box[]): Box => {
  const x = Math.min(...bs.map(b => b.x)), y = Math.min(...bs.map(b => b.y));
  return { x, y, w: Math.max(...bs.map(b => b.x + b.w)) - x, h: Math.max(...bs.map(b => b.y + b.h)) - y };
};
