// Deterministic layout: (1) motif clusters bottom-up inside groups, (2) stage solve for top-level units
// (pins -> verbs -> connectivity fill-in -> weighted projection relaxation -> drop & rerun), (3) hard overlap sweep.
import type { IR, Motif, Verb, NodeDecl } from './parse';
import { GAP } from './parse';

export const PAD = 24, TOP = 48, INTER = 96, SNAP = 8;
export type XY = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };
const snap = (v: number) => Math.round(v / SNAP) * SNAP;

export function nodeSize(n: NodeDecl): { w: number; h: number } {
  const sub = [n.sub, n.count ? `×${n.count}` : ''].filter(Boolean).join(' · ');
  const chars = Math.max(n.label.length * 7, (n.model ?? '').length * 6.5, sub.length * 6, n.badges.slice(0, 3).join('  ').length * 5.2 + 12);
  const w = Math.min(232, Math.max(152, Math.ceil((chars + 64) / 8) * 8));
  const lines = 14 + (n.model ? 13 : 0) + (sub ? 12 : 0) + (n.badges.length ? 16 : 0) + 14;
  return { w, h: lines > 64 ? 80 : 64 };
}

export type Layout = {
  size: Map<string, { w: number; h: number }>;
  rel: Map<string, XY>;          // relative to parent group's top-left (root members: relative to their unit)
  units: { members: string[]; w: number; h: number; motifLine?: number }[];
  unitOf: Map<string, number>;   // root member -> unit
  abs: Map<string, Box>;         // final absolute boxes (after stage solve)
  stage: { W: number; H: number; origin: XY };
  fidelity: { line: number; text: string; status: string }[];
  notes: string[];
  radial: Set<string>;           // "a|b" pairs that should stay straight (ring spokes)
};

type Ctx = { ir: IR; L: Layout; children: Map<string, string[]>; rank: Map<string, number>; done: Set<string>; implicit: Map<string, Motif> };
const ROOT = '';
const ICON_RANK: Record<string, number> = { internet: 0, cloud: 0, user: 0, firewall: 1, router: 1, cdn: 4, spine: 2, switch: 2, leaf: 3, server: 4, gpu: 4, storage: 5, database: 5, service: 4, queue: 4, controller: 6 };

function parentOf(ir: IR, id: string): string { return (ir.nodes.get(id)?.parent ?? ir.groups.get(id)?.parent) ?? ROOT; }
function exists(ir: IR, id: string) { return ir.nodes.has(id) || ir.groups.has(id); }
// direct member of container `cid` that contains `id` (or id itself)
function memberOf(ir: IR, id: string, cid: string): string | null {
  let c = id;
  for (let i = 0; i < 12; i++) { const p = parentOf(ir, c); if (p === cid) return c; if (p === ROOT) return null; c = p; }
  return null;
}

// ---------- primitive arrangements (local coords; return top-left positions) ----------
function row(ids: string[], sz: (i: string) => { w: number; h: number }, gap: number, align: string = 'center') {
  const H = Math.max(...ids.map(i => sz(i).h)); let x = 0; const p = new Map<string, XY>();
  for (const i of ids) { const s = sz(i); p.set(i, { x, y: align === 'start' ? 0 : align === 'end' ? H - s.h : snap((H - s.h) / 2) }); x += s.w + gap; }
  return p;
}
function col(ids: string[], sz: (i: string) => { w: number; h: number }, gap: number, align: string = 'center') {
  const W = Math.max(...ids.map(i => sz(i).w)); let y = 0; const p = new Map<string, XY>();
  for (const i of ids) { const s = sz(i); p.set(i, { x: align === 'start' ? 0 : align === 'end' ? W - s.w : snap((W - s.w) / 2), y }); y += s.h + gap; }
  return p;
}
function grid(ids: string[], sz: (i: string) => { w: number; h: number }, cols: number, gap: number) {
  const cw = Math.max(...ids.map(i => sz(i).w)), ch = Math.max(...ids.map(i => sz(i).h)); const p = new Map<string, XY>();
  ids.forEach((i, k) => { const s = sz(i); p.set(i, { x: (k % cols) * (cw + gap) + snap((cw - s.w) / 2), y: Math.floor(k / cols) * (ch + gap) + snap((ch - s.h) / 2) }); });
  return p;
}
function bbox(p: Map<string, XY>, sz: (i: string) => { w: number; h: number }): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [i, q] of p) { const s = sz(i); x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x + s.w); y1 = Math.max(y1, q.y + s.h); }
  return p.size ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : { x: 0, y: 0, w: 0, h: 0 };
}
function normalize(p: Map<string, XY>, sz: (i: string) => { w: number; h: number }) {
  const b = bbox(p, sz); for (const q of p.values()) { q.x = snap(q.x - b.x); q.y = snap(q.y - b.y); } return bbox(p, sz);
}
const hit = (a: Box, b: Box, g: number) => a.x < b.x + b.w + g && b.x < a.x + a.w + g && a.y < b.y + b.h + g && b.y < a.y + a.h + g;
// push `moving` items until they clear the others (deterministic, axis of least penetration)
function settle(p: Map<string, XY>, sz: (i: string) => { w: number; h: number }, moving: string[], gap: number, dir?: XY) {
  for (let it = 0; it < 80; it++) {
    let moved = false;
    for (const m of moving) {
      const a = { ...p.get(m)!, ...sz(m) };
      for (const [o, q] of p) {
        if (o === m) continue;
        if (moving.includes(o) && moving.indexOf(o) > moving.indexOf(m)) continue;
        const b = { ...q, ...sz(o) };
        if (!hit(a, b, gap - 1)) continue;
        if (dir) { p.get(m)!.x += dir.x * 8; p.get(m)!.y += dir.y * 8; }
        else {
          const ox = Math.min(a.x + a.w + gap - b.x, b.x + b.w + gap - a.x), oy = Math.min(a.y + a.h + gap - b.y, b.y + b.h + gap - a.y);
          const ca = { x: a.x + a.w / 2, y: a.y + a.h / 2 }, cb = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
          if (ox <= oy) p.get(m)!.x += (ca.x >= cb.x ? 1 : -1) * snap(ox + 4); else p.get(m)!.y += (ca.y >= cb.y ? 1 : -1) * snap(oy + 4);
        }
        moved = true; break;
      }
    }
    if (!moved) return;
  }
}

// ---------- container layout (bottom-up) ----------
function layoutContainer(C: Ctx, cid: string): Map<string, XY>[] {
  const { ir, L } = C;
  const kids = C.children.get(cid) ?? [];
  const mir = ir.motifs.find(m => m.kind === 'mirror' && m.target === cid && cid !== ROOT) ?? C.implicit.get(cid);
  if (mir && ir.groups.has(mir.of!)) { // nested groups without their own motifs inherit the mirror
    const aKids = C.children.get(mir.of!) ?? [];
    kids.forEach((k, i) => {
      const ak = aKids[i];
      if (ak && ir.groups.has(k) && ir.groups.has(ak) && !ir.motifs.some(m => m.target === k || (m.kind !== 'mirror' && m.ids.some(x => parentOf(ir, x) === k))))
        C.implicit.set(k, { ...mir, target: k, of: ak, line: 0, text: '' });
    });
  }
  for (const k of kids) if (ir.groups.has(k)) layoutGroup(C, k);
  const sz = (i: string) => L.size.get(i)!;
  const clusters: { pos: Map<string, XY>; line?: number }[] = [];
  const where = new Map<string, number>();
  const used = (id: string) => where.has(id);
  const fid = (m: Motif, status: string) => m.line && L.fidelity.push({ line: m.line, text: m.text, status });
  const dirTB = ir.dir === 'TB';

  // mirror: copy relative arrangement of group A onto this group's members (declaration order)
  if (mir) {
    const A = mir.of!;
    if (!ir.groups.has(A) || A === cid) fid(mir, 'dropped: mirror source is not a group');
    else {
      const aKids = C.children.get(A) ?? [];
      if (!C.done.has(A)) layoutGroup(C, A);
      const aSize = L.size.get(A)!;
      const p = new Map<string, XY>();
      kids.forEach((k, i) => {
        const ak = aKids[i]; if (!ak) return;
        const ap = L.rel.get(ak)!, as = sz(ak), s = sz(k);
        let cx = ap.x + as.w / 2, cy = ap.y + as.h / 2;
        if (mir.axis === 'x') cx = aSize.w - cx; else if (mir.axis === 'y') cy = aSize.h - cy;
        p.set(k, { x: snap(cx - s.w / 2), y: snap(cy - s.h / 2) });
      });
      if (p.size) {
        settle(p, sz, [...p.keys()], 40);
        normalize(p, sz);
        clusters.push({ pos: p, line: mir.line });
        for (const k of p.keys()) where.set(k, clusters.length - 1);
        fid(mir, p.size === kids.length ? 'ok' : `partial: ${p.size}/${kids.length} members mapped`);
      }
    }
  }

  const mine = ir.motifs.filter(m => m.kind !== 'mirror').map(m => {
    // resolve container of motif
    let c: string | null = null;
    if (m.target === 'stage') c = ROOT;
    else if (m.target && ir.groups.has(m.target)) c = m.target;
    else { const f = m.around ?? m.from ?? m.ids[0]; c = f && exists(ir, f) ? parentOf(ir, f) : null; }
    return { m, c };
  }).filter(x => x.c === cid).map(x => x.m);
  const dependent = (m: Motif) => m.kind === 'fan' || (m.kind === 'ring' && used(m.around!));
  const ordered = [...mine.filter(m => !dependent(m)), ...mine.filter(m => dependent(m))];
  for (const m of ordered) {
    const bad: string[] = [];
    const ids: string[] = [];
    for (const raw of m.ids) {
      if (!exists(ir, raw)) { bad.push(`${raw}?`); continue; }
      const mm = memberOf(ir, raw, cid);
      if (!mm) { bad.push(`${raw} not in ${cid || 'stage'}`); continue; }
      if (mm !== raw && !ids.includes(mm)) bad.push(`${raw}->${mm}`);
      if (used(mm) || ids.includes(mm)) { if (mm === raw) bad.push(`${raw} already arranged`); continue; }
      if (m.around === mm || m.from === mm) continue;
      ids.push(mm);
    }
    const anchor = m.around ?? m.from;
    const aMem = anchor && exists(ir, anchor) ? memberOf(ir, anchor, cid) : null;
    if (anchor && !aMem) { fid(m, `dropped: anchor ${anchor} not in ${cid || 'stage'}`); continue; }
    if (!ids.length && !(m.kind === 'ring' && aMem)) { fid(m, `dropped: no usable ids (${bad.join(', ')})`); continue; }
    const gapD = m.kind === 'pyramid' || m.kind === 'river' || m.kind === 'fan' ? GAP.l : m.kind === 'ladder' ? GAP.m : GAP.s;
    const gap = m.gap ?? gapD;
    let p: Map<string, XY>;
    let target = -1;
    switch (m.kind) {
      case 'row': case 'river': p = row(ids, sz, gap, m.align); break;
      case 'col': p = col(ids, sz, gap, m.align); break;
      case 'pyramid': p = dirTB ? col(ids, sz, gap, m.align) : row(ids, sz, gap, m.align); break;
      case 'grid': p = grid(ids, sz, m.cols ?? Math.ceil(Math.sqrt(ids.length)), gap); break;
      case 'ladder': {
        const rows: string[][] = []; for (let i = 0; i < ids.length; i += 2) rows.push(ids.slice(i, i + 2));
        p = new Map(); let y = 0;
        for (const r of rows) { const rp = row(r, sz, 40); const rb = bbox(rp, sz); for (const [k, q] of rp) p.set(k, { x: q.x, y: q.y + y }); y += rb.h + gap; }
        // centre rows
        const W = bbox(p, sz).w; for (const r of rows) { const rb = bbox(new Map(r.map(k => [k, p.get(k)!])), sz); for (const k of r) p.get(k)!.x += snap((W - rb.w) / 2); }
        break;
      }
      case 'ring': {
        const c = aMem!; const cs = sz(c); const n = ids.length;
        const maxW = Math.max(...ids.map(i => sz(i).w)), maxH = Math.max(...ids.map(i => sz(i).h));
        const base = Math.hypot(cs.w, cs.h) / 2 + Math.hypot(maxW, maxH) / 2 + (m.gap ?? GAP.s);
        const chord = n >= 2 ? (maxW + 24) / (2 * Math.sin(Math.PI / n)) : 0;
        const r = Math.max(base, chord);
        const start = n === 2 ? 180 : n === 1 ? 0 : -90;
        const local = new Map<string, XY>();
        ids.forEach((id, k) => { const a = (start + 360 * k / n) * Math.PI / 180, s = sz(id); local.set(id, { x: snap(r * Math.cos(a) - s.w / 2), y: snap(r * Math.sin(a) - s.h / 2) }); });
        for (const id of ids) C.L.radial.add([c, id].sort().join('|'));
        if (used(c)) {
          target = where.get(c)!; const cp = clusters[target].pos.get(c)!;
          p = new Map([...local].map(([k, q]) => [k, { x: q.x + cp.x + cs.w / 2, y: q.y + cp.y + cs.h / 2 }]));
        } else {
          p = new Map([[c, { x: snap(-cs.w / 2), y: snap(-cs.h / 2) }], ...local]);
        }
        break;
      }
      case 'fan': {
        const c = aMem!; const cs = sz(c);
        const side = m.side ?? (dirTB ? 'bottom' : 'right');
        const horiz = side === 'top' || side === 'bottom';
        const lp = horiz ? row(ids, sz, GAP.s) : col(ids, sz, GAP.s);
        const lb = bbox(lp, sz);
        let cp: XY = { x: 0, y: 0 };
        if (used(c)) { target = where.get(c)!; cp = clusters[target].pos.get(c)!; }
        const ox = side === 'right' ? cp.x + cs.w + gap : side === 'left' ? cp.x - gap - lb.w : cp.x + cs.w / 2 - lb.w / 2;
        const oy = side === 'bottom' ? cp.y + cs.h + gap : side === 'top' ? cp.y - gap - lb.h : cp.y + cs.h / 2 - lb.h / 2;
        p = new Map([...lp].map(([k, q]) => [k, { x: snap(q.x + ox), y: snap(q.y + oy) }]));
        if (!used(c)) p.set(c, cp);
        if (target >= 0) {
          const dir = { x: side === 'right' ? 1 : side === 'left' ? -1 : 0, y: side === 'bottom' ? 1 : side === 'top' ? -1 : 0 };
          const merged = new Map([...clusters[target].pos, ...p]);
          // push the whole fan block outwards until clear
          for (let it = 0; it < 60; it++) {
            const clash = ids.some(f => [...clusters[target].pos.keys()].some(o => hit({ ...merged.get(f)!, ...sz(f) }, { ...merged.get(o)!, ...sz(o) }, 39)));
            if (!clash) break;
            for (const f of ids) { merged.get(f)!.x += dir.x * 16; merged.get(f)!.y += dir.y * 16; }
          }
          p = new Map(ids.map(f => [f, merged.get(f)!]));
        }
        break;
      }
      default: p = row(ids, sz, gap);
    }
    if (target >= 0) {
      for (const [k, q] of p) { clusters[target].pos.set(k, q); where.set(k, target); }
      settle(clusters[target].pos, sz, ids, 40);
      normalize(clusters[target].pos, sz);
    } else {
      normalize(p, sz);
      clusters.push({ pos: p, line: m.line });
      for (const k of p.keys()) where.set(k, clusters.length - 1);
    }
    fid(m, bad.length ? `ok, adjusted: ${bad.join(', ')}` : 'ok');
  }

  // leftovers: rows by role rank (root leftovers stay singletons -> separate stage units)
  const left = kids.filter(k => !used(k));
  if (cid === ROOT) { for (const k of left) clusters.push({ pos: new Map([[k, { x: 0, y: 0 }]]) }); return clusters.map(c => c.pos); }
  if (left.length) {
    const byRank = new Map<number, string[]>();
    for (const k of left) { const r = C.rank.get(k) ?? 3; byRank.set(r, [...(byRank.get(r) ?? []), k]); }
    for (const r of [...byRank.keys()].sort((a, b) => a - b)) {
      const ids = byRank.get(r)!;
      const p = dirTB ? (ids.length > 5 ? grid(ids, sz, Math.ceil(Math.sqrt(ids.length * 2)), GAP.s) : row(ids, sz, GAP.s)) : col(ids, sz, GAP.s);
      normalize(p, sz); clusters.push({ pos: p });
    }
    L.notes.push(`auto-arranged in ${cid}: ${left.join(' ')}`);
  }
  // stack clusters by rank (TB: vertically, centred)
  const crank = (c: { pos: Map<string, XY> }) => { const r = [...c.pos.keys()].map(k => C.rank.get(k) ?? 3); return r.reduce((a, b) => a + b, 0) / r.length; };
  const order = clusters.map((c, i) => ({ c, i, r: crank(c) })).sort((a, b) => a.r - b.r || a.i - b.i).map(x => x.c);
  return order.map(c => c.pos);
}

function stack(clusters: Map<string, XY>[], sz: (i: string) => { w: number; h: number }, tb: boolean): Map<string, XY> {
  const out = new Map<string, XY>();
  const boxes = clusters.map(c => bbox(c, sz));
  const W = Math.max(0, ...boxes.map(b => b.w)), H = Math.max(0, ...boxes.map(b => b.h));
  let off = 0;
  clusters.forEach((c, i) => {
    const b = boxes[i];
    for (const [k, q] of c) out.set(k, tb ? { x: q.x + snap((W - b.w) / 2), y: q.y + off } : { x: q.x + off, y: q.y + snap((H - b.h) / 2) });
    off += (tb ? b.h : b.w) + GAP.l;
  });
  return out;
}

function layoutGroup(C: Ctx, gid: string) {
  if (C.done.has(gid)) return; C.done.add(gid);
  const { ir, L } = C; const g = ir.groups.get(gid)!;
  const sz = (i: string) => L.size.get(i)!;
  const clusters = layoutContainer(C, gid);
  const p = stack(clusters, sz, ir.dir === 'TB');
  const b = normalize(p, sz);
  const labelW = Math.ceil(((g.label.length * 7.4) + (g.caption ? g.caption.length * 5.6 + 8 : 0) + 32) / 8) * 8;
  const innerW = Math.max(b.w, labelW - 2 * PAD);
  const dx = snap((innerW - b.w) / 2);
  for (const [k, q] of p) L.rel.set(k, { x: q.x + PAD + dx, y: q.y + TOP });
  L.size.set(gid, { w: snap(innerW + 2 * PAD), h: snap((p.size ? b.h : 32) + TOP + PAD) });
}

// ---------- stage solve ----------
type U = { x?: number; y?: number; w: number; h: number; wt: number; src: string; depth: number };

export function layout(ir: IR, edgesByEnds: [string, string][]): Layout {
  const firstStatus = new Map<object, string>();
  const L: Layout = { size: new Map(), rel: new Map(), units: [], unitOf: new Map(), abs: new Map(), stage: { W: 0, H: 0, origin: { x: 0, y: 0 } }, fidelity: [], notes: [], radial: new Set() };
  const children = new Map<string, string[]>();
  const all = [...ir.groups.values(), ...ir.nodes.values()].sort((a, b) => a.decl - b.decl);
  for (const it of all) { const p = it.parent ?? ROOT; children.set(p, [...(children.get(p) ?? []), it.id]); }
  for (const n of ir.nodes.values()) L.size.set(n.id, nodeSize(n));
  // rank: nodes from icon; groups = min rank of descendants
  const rank = new Map<string, number>();
  const rk = (id: string): number => {
    if (rank.has(id)) return rank.get(id)!;
    const n = ir.nodes.get(id);
    const r = n ? (ICON_RANK[n.icon] ?? 3) : Math.min(3, ...(children.get(id) ?? []).map(rk));
    rank.set(id, r); return r;
  };
  for (const it of all) rk(it.id);
  const C: Ctx = { ir, L, children, rank, done: new Set(), implicit: new Map() };
  const rootClusters = layoutContainer(C, ROOT);
  const sz = (i: string) => L.size.get(i)!;
  for (const c of rootClusters) {
    const b = normalize(c, sz);
    const ui = L.units.length;
    L.units.push({ members: [...c.keys()], w: b.w, h: b.h });
    for (const [k, q] of c) { L.rel.set(k, q); L.unitOf.set(k, ui); }
  }
  // unit-local boxes for every item
  const local = new Map<string, Box>();
  const walk = (id: string, ox: number, oy: number) => {
    const r = L.rel.get(id)!; const s = sz(id); const b = { x: ox + r.x, y: oy + r.y, w: s.w, h: s.h };
    local.set(id, b); for (const k of children.get(id) ?? []) walk(k, b.x, b.y);
  };
  for (const u of L.units) for (const m of u.members) walk(m, 0, 0);
  const unitOfAny = (id: string): number => { let c = id; for (let i = 0; i < 12; i++) { const p = parentOf(ir, c); if (p === ROOT) return L.unitOf.get(c) ?? -1; c = p; } return -1; };

  // unit adjacency from edges
  const nU = L.units.length;
  const adj: number[][] = Array.from({ length: nU }, () => new Array(nU).fill(0));
  for (const [a, b] of edgesByEnds) { const ua = unitOfAny(a), ub = unitOfAny(b); if (ua >= 0 && ub >= 0 && ua !== ub) { adj[ua][ub]++; adj[ub][ua]++; } }

  // stage size from content
  const area = L.units.reduce((s, u) => s + (u.w + INTER) * (u.h + INTER), 0);
  const a = ir.aspect;
  let W = Math.sqrt(area * a / 0.5);
  W = Math.max(W, 1200, Math.max(...L.units.map(u => u.w)) * 1.25, Math.max(...L.units.map(u => u.h)) * 1.2 * a);
  const H = W / a;
  L.stage.W = Math.round(W); L.stage.H = Math.round(H);

  // statements: mirror implies "place B beside A"
  const mirrorVerbs: Verb[] = ir.motifs.filter(m => m.kind === 'mirror' && m.of).map(m => ({ line: m.line, text: m.text + ' (stage: beside source)', v: 'place' as const, id: m.target!, rel: m.axis === 'y' ? 'below' as const : 'right-of' as const, ref: m.of!, gap: m.gap ?? GAP.xl, align: 'center' as const }));
  const verbs0 = [...ir.verbs, ...mirrorVerbs];
  let dropped = new Set<Verb>();
  let result: { us: U[]; status: Map<object, string> } | null = null;
  for (let pass = 0; pass < 3; pass++) {
    result = solve(verbs0.filter(v => !dropped.has(v)));
    const viol = verbs0.filter(v => !dropped.has(v) && (result!.status.get(v) ?? '').startsWith('violated'));
    if (!viol.length || pass === 2) break;
    for (const v of viol) dropped.add(v);
  }
  const { us, status } = result!;
  for (const p of ir.pins) L.fidelity.push({ line: p.line, text: p.text, status: status.get(p) ?? 'ok' });
  for (const v of verbs0) L.fidelity.push({ line: v.line, text: v.text, status: dropped.has(v) ? `DROPPED (${(firstStatus.get(v) ?? 'unsatisfiable').replace(/^violated:?\s*/, '')})` : status.get(v) ?? 'ok' });

  // absolute boxes
  for (let i = 0; i < nU; i++) for (const m of L.units[i].members) {
    const r = L.rel.get(m)!; L.rel.set(m, { x: snap(us[i].x! + r.x), y: snap(us[i].y! + r.y) });
  }
  const absWalk = (id: string, ox: number, oy: number) => {
    const r = L.rel.get(id)!; const s = sz(id); const b = { x: ox + r.x, y: oy + r.y, w: s.w, h: s.h };
    L.abs.set(id, b); for (const k of children.get(id) ?? []) absWalk(k, b.x, b.y);
  };
  for (const u of L.units) for (const m of u.members) absWalk(m, 0, 0);
  return L;

  // ---- inner: one solve pass for a given active verb set ----
  function solve(verbs: Verb[]) {
    const us: U[] = L.units.map(u => ({ w: u.w, h: u.h, wt: 1, src: 'fill', depth: 0 }));
    const status = new Map<object, string>();
    const pinT = new Map<number, { cx: number; cy: number; pin: object; bx: Box }>();
    for (const p of ir.pins) {
      if (!exists(ir, p.id)) { status.set(p, 'DROPPED (unknown id)'); continue; }
      const u = unitOfAny(p.id); if (u < 0) { status.set(p, 'DROPPED (unknown id)'); continue; }
      if (pinT.has(u)) { status.set(p, `DROPPED (cluster already pinned)`); continue; }
      const b = local.get(p.id)!; const cx = p.x / 100 * W, cy = p.y / 100 * H;
      pinT.set(u, { cx, cy, pin: p, bx: b });
      Object.assign(us[u], { x: cx - b.x - b.w / 2, y: cy - b.y - b.h / 2, wt: 6, src: 'pin', depth: 0 });
    }
    const full = (u: U) => u.x != null && u.y != null;
    const pending = [...verbs.filter(v => v.v !== 'apart')];
    const cons: Verb[] = [];
    const boxOf = (id: string): Box | null => { const u = unitOfAny(id); if (u < 0 || !full(us[u])) return null; const b = local.get(id)!; return { x: us[u].x! + b.x, y: us[u].y! + b.y, w: b.w, h: b.h }; };
    const tryVerb = (v: Verb): 'done' | 'wait' => {
      if (v.v === 'place') {
        if (!exists(ir, v.id) || !exists(ir, v.ref)) { status.set(v, 'violated: unknown id'); return 'done'; }
        const ux = unitOfAny(v.id), uy = unitOfAny(v.ref);
        if (ux === uy) { status.set(v, 'violated: both in the same container/cluster (use a motif instead)'); return 'done'; }
        const rb = boxOf(v.ref); if (!rb) return 'wait';
        const X = us[ux];
        if (full(X)) { cons.push(v); return 'done'; }
        if (us[uy].depth + 1 > 2) { status.set(v, 'violated: VERB_CHAIN deeper than 2'); return 'done'; }
        const b = local.get(v.id)!;
        let tx: number, ty: number;
        const ax = v.align === 'start' ? rb.x : v.align === 'end' ? rb.x + rb.w - b.w : rb.x + rb.w / 2 - b.w / 2;
        const ay = v.align === 'start' ? rb.y : v.align === 'end' ? rb.y + rb.h - b.h : rb.y + rb.h / 2 - b.h / 2;
        if (v.rel === 'below') { tx = ax; ty = rb.y + rb.h + v.gap; }
        else if (v.rel === 'above') { tx = ax; ty = rb.y - v.gap - b.h; }
        else if (v.rel === 'right-of') { tx = rb.x + rb.w + v.gap; ty = ay; }
        else { tx = rb.x - v.gap - b.w; ty = ay; }
        const keepX = X.src === 'align' && X.x != null, keepY = X.src === 'align' && X.y != null;
        Object.assign(X, { x: keepX ? X.x : tx - b.x, y: keepY ? X.y : ty - b.y, wt: 3, src: 'verb', depth: us[uy].depth + 1 });
        cons.push(v); return 'done';
      }
      if (v.v === 'align') {
        const ids = v.ids.filter(i => exists(ir, i));
        if (ids.length < 2) { status.set(v, 'violated: unknown ids'); return 'done'; }
        const axisX = ['x', 'left', 'right'].includes(v.on);
        const ref = ids.find(i => { const u = us[unitOfAny(i)]; return axisX ? u.x != null : u.y != null; });
        if (!ref) return 'wait';
        const ru = us[unitOfAny(ref)]; const rb = local.get(ref)!;
        const key = (b: Box, o: number) => v.on === 'x' ? o + b.x + b.w / 2 : v.on === 'y' ? o + b.y + b.h / 2 : v.on === 'left' ? o + b.x : v.on === 'right' ? o + b.x + b.w : v.on === 'top' ? o + b.y : o + b.y + b.h;
        const target = key(rb, axisX ? ru.x! : ru.y!);
        for (const i of ids) {
          const u = us[unitOfAny(i)]; const b = local.get(i)!;
          if ((axisX ? u.x : u.y) != null) continue;
          const o = target - key(b, 0);
          if (axisX) u.x = o; else u.y = o;
          if (u.src === 'fill') { u.src = 'align'; u.wt = 2; }
        }
        cons.push(v); return 'done';
      }
      return 'done';
    };
    for (let guard = 0; guard < 400; guard++) {
      let progress = true;
      while (progress) { progress = false; for (const v of [...pending]) if (tryVerb(v) === 'done') { pending.splice(pending.indexOf(v), 1); progress = true; } }
      const open = us.map((u, i) => ({ u, i })).filter(x => !full(x.u));
      if (!open.length) break;
      // fill-in: most connected to placed units first
      const score = (i: number) => us.reduce((s, u, j) => s + (full(u) ? adj[i][j] : 0), 0);
      open.sort((p, q) => score(q.i) - score(p.i) || p.i - q.i);
      fillIn(open[0].i, us);
    }
    for (const v of pending) status.set(v, 'violated: reference never placed');
    relax(us, cons, verbs.filter(v => v.v === 'apart'), pinT, status);
    // residuals
    for (const [u, t] of pinT) {
      const cx = us[u].x! + t.bx.x + t.bx.w / 2, cy = us[u].y! + t.bx.y + t.bx.h / 2;
      const d = Math.hypot((cx - t.cx) / W * 100, (cy - t.cy) / H * 100);
      status.set(t.pin, d <= 6 ? `ok (Δ${d.toFixed(1)}u)` : `moved ${d.toFixed(0)}u (pushed by non-overlap)`);
    }
    for (const v of verbs) {
      if (status.has(v)) continue;
      const res = residual(v, us);
      status.set(v, res == null ? 'ok' : `violated: ${res}`);
    }
    for (const v of verbs) if (!firstStatus.has(v) && (status.get(v) ?? '').startsWith('violated')) firstStatus.set(v, status.get(v)!);
    return { us, status };
  }

  function boxU(us: U[], id: string): Box { const u = unitOfAny(id); const b = local.get(id)!; return { x: us[u].x! + b.x, y: us[u].y! + b.y, w: b.w, h: b.h }; }
  function residual(v: Verb, us: U[]): string | null {
    if (v.v === 'place') {
      const a = boxU(us, v.id), r = boxU(us, v.ref);
      const ok = v.rel === 'below' ? a.y >= r.y + r.h + 8 : v.rel === 'above' ? a.y + a.h <= r.y - 8 : v.rel === 'right-of' ? a.x >= r.x + r.w + 8 : a.x + a.w <= r.x - 8;
      return ok ? null : `${v.id} is not ${v.rel} ${v.ref}`;
    }
    if (v.v === 'align') {
      const ax = ['x', 'left', 'right'].includes(v.on);
      const key = (b: Box) => v.on === 'x' ? b.x + b.w / 2 : v.on === 'y' ? b.y + b.h / 2 : v.on === 'left' ? b.x : v.on === 'right' ? b.x + b.w : v.on === 'top' ? b.y : b.y + b.h;
      const ks = v.ids.filter(i => exists(ir, i)).map(i => key(boxU(us, i)));
      const d = Math.max(...ks) - Math.min(...ks);
      return d <= 8 ? null : `misaligned by ${Math.round(d)}px${ax ? '' : ''}`;
    }
    if (v.v === 'apart') {
      const ua = unitOfAny(v.a), ub = unitOfAny(v.b);
      if (ua < 0 || ub < 0) return 'unknown id';
      if (ua === ub) return 'same cluster/container (apart only works between separate top-level items)';
      const A = boxU(us, v.a), B = boxU(us, v.b);
      const dx = Math.max(B.x - (A.x + A.w), A.x - (B.x + B.w)), dy = Math.max(B.y - (A.y + A.h), A.y - (B.y + B.h));
      return Math.max(dx, dy) >= v.min - 8 ? null : `only ${Math.round(Math.max(dx, dy))}px apart`;
    }
    return null;
  }

  function fillIn(i: number, us: U[]) {
    const u = us[i];
    const placed = us.map((q, j) => ({ q, j })).filter(x => x.q.x != null && x.q.y != null && x.j !== i);
    const box = (q: U): Box => ({ x: q.x!, y: q.y!, w: q.w, h: q.h });
    const clash = (x: number, y: number) => placed.reduce((s, p) => {
      const b = box(p.q); const ox = Math.min(x + u.w + INTER, b.x + b.w + INTER) - Math.max(x, b.x), oy = Math.min(y + u.h + INTER, b.y + b.h + INTER) - Math.max(y, b.y);
      return s + (ox > 0 && oy > 0 ? ox * oy : 0);
    }, 0);
    const nbr = placed.filter(p => adj[i][p.j] > 0);
    let cands: XY[] = [];
    if (nbr.length) {
      const tw = nbr.reduce((s, p) => s + adj[i][p.j], 0);
      const bx = nbr.reduce((s, p) => s + (p.q.x! + p.q.w / 2) * adj[i][p.j], 0) / tw;
      const by = nbr.reduce((s, p) => s + (p.q.y! + p.q.h / 2) * adj[i][p.j], 0) / tw;
      const top = Math.min(...nbr.map(p => p.q.y!)), bot = Math.max(...nbr.map(p => p.q.y! + p.q.h));
      const lft = Math.min(...nbr.map(p => p.q.x!)), rgt = Math.max(...nbr.map(p => p.q.x! + p.q.w));
      const below = { x: bx - u.w / 2, y: bot + INTER }, above = { x: bx - u.w / 2, y: top - INTER - u.h };
      const right = { x: rgt + INTER, y: by - u.h / 2 }, left = { x: lft - INTER - u.w, y: by - u.h / 2 };
      const r = Math.min(...L.units[i].members.map(m => rank.get(m) ?? 3));
      cands = ir.dir === 'LR' ? [right, below, above, left] : r === 0 ? [above, right, left, below] : [below, right, left, above];
    } else if (!placed.length) cands = [{ x: W / 2 - u.w / 2, y: H / 2 - u.h / 2 }];
    else for (let gy = 1; gy <= 9; gy++) for (let gx = 1; gx <= 9; gx++) cands.push({ x: gx * W / 10 - u.w / 2, y: gy * H / 10 - u.h / 2 });
    if (u.x != null) cands = cands.map(c => ({ x: u.x!, y: c.y }));
    if (u.y != null) cands = cands.map(c => ({ x: c.x, y: u.y! }));
    let best = cands[0], bs = Infinity;
    for (const c of cands) {
      const s = clash(c.x, c.y);
      // prefer inside the stage
      const out = Math.max(0, -c.x) + Math.max(0, c.x + u.w - W) + Math.max(0, -c.y) + Math.max(0, c.y + u.h - H);
      const sc = s + out * 50;
      if (sc < bs - 1) { bs = sc; best = c; }
    }
    if (!nbr.length && placed.length) { // empty-region pick: maximise clearance
      let bc = -Infinity;
      for (const c of cands) {
        const cl = Math.min(...placed.map(p => { const b = box(p.q); return Math.max(b.x - (c.x + u.w), c.x - (b.x + b.w), b.y - (c.y + u.h), c.y - (b.y + b.h)); }));
        const inside = c.x >= 0 && c.y >= 0 && c.x + u.w <= W && c.y + u.h <= H;
        const sc = cl + (inside ? 0 : -1e5);
        if (sc > bc + 1) { bc = sc; best = c; }
      }
    }
    u.x = best.x; u.y = best.y;
    if (u.src !== 'align') { u.src = 'fill'; u.wt = 1; }
  }

  function relax(us: U[], cons: Verb[], aparts: Verb[], pinT: Map<number, { cx: number; cy: number; bx: Box }>, status: Map<object, string>) {
    const n = us.length;
    const gapM: number[][] = Array.from({ length: n }, () => new Array(n).fill(INTER));
    for (const v of aparts) {
      if (v.v !== 'apart') continue;
      if (!exists(ir, v.a) || !exists(ir, v.b)) { status.set(v, 'violated: unknown id'); continue; }
      const a = unitOfAny(v.a), b = unitOfAny(v.b);
      if (a === b) { status.set(v, 'violated: same cluster/container (apart only works between separate top-level items)'); continue; }
      gapM[a][b] = gapM[b][a] = Math.max(gapM[a][b], v.min);
    }
    const mv = (i: number, dx: number, dy: number) => { us[i].x! += dx; us[i].y! += dy; };
    const sep = (hard: boolean) => {
      let m = 0;
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        const A = us[i], B = us[j]; const g = gapM[i][j];
        const dcx = (B.x! + B.w / 2) - (A.x! + A.w / 2), dcy = (B.y! + B.h / 2) - (A.y! + A.h / 2);
        const ox = (A.w + B.w) / 2 + g - Math.abs(dcx), oy = (A.h + B.h) / 2 + g - Math.abs(dcy);
        if (ox <= 0.5 || oy <= 0.5) continue;
        const wi = 1 / A.wt, wj = 1 / B.wt, s = wi + wj;
        const f = hard ? 1 : 0.6;
        if (ox * H / W <= oy) { const sg = dcx > 0 || (dcx === 0 && i < j) ? 1 : -1; mv(i, -sg * ox * f * wi / s, 0); mv(j, sg * ox * f * wj / s, 0); m = Math.max(m, ox); }
        else { const sg = dcy > 0 || (dcy === 0 && i < j) ? 1 : -1; mv(i, 0, -sg * oy * f * wi / s); mv(j, 0, sg * oy * f * wj / s); m = Math.max(m, oy); }
      }
      return m;
    };
    // a pin yields (on that axis only) to an align/place it takes part in; the pin residual is still reported
    const freeX = new Set<number>(), freeY = new Set<number>();
    for (const v of cons) {
      if (v.v === 'align') { const ax = ['x', 'left', 'right'].includes(v.on); for (const i of v.ids.filter(i => exists(ir, i)).slice(1)) (ax ? freeX : freeY).add(unitOfAny(i)); }
      if (v.v === 'place') { const vert = v.rel === 'below' || v.rel === 'above'; (vert ? freeX : freeY).add(unitOfAny(v.id)); }
    }
    for (let it = 0; it < 300; it++) {
      // pins pull back softly
      for (const [u, t] of pinT) { const cx = us[u].x! + t.bx.x + t.bx.w / 2, cy = us[u].y! + t.bx.y + t.bx.h / 2; mv(u, freeX.has(u) ? 0 : (t.cx - cx) * 0.3, freeY.has(u) ? 0 : (t.cy - cy) * 0.3); }
      for (const v of cons) project(v, us);
      const m = sep(false);
      if (m < 0.5 && it > 20) break;
    }
    for (let it = 0; it < 400; it++) if (sep(true) < 0.5) break;
  }
  function project(v: Verb, us: U[]) {
    if (v.v === 'place') {
      const ia = unitOfAny(v.id), ib = unitOfAny(v.ref); if (ia === ib) return;
      const a = boxU(us, v.id), r = boxU(us, v.ref);
      const wa = 1 / us[ia].wt, wb = 1 / us[ib].wt, s = wa + wb;
      let dx = 0, dy = 0;
      if (v.rel === 'below') dy = Math.max(0, r.y + r.h + v.gap - a.y);
      if (v.rel === 'above') dy = Math.min(0, r.y - v.gap - (a.y + a.h));
      if (v.rel === 'right-of') dx = Math.max(0, r.x + r.w + v.gap - a.x);
      if (v.rel === 'left-of') dx = Math.min(0, r.x - v.gap - (a.x + a.w));
      if (v.rel === 'below' || v.rel === 'above') dx = (v.align === 'start' ? r.x - a.x : v.align === 'end' ? r.x + r.w - a.x - a.w : r.x + r.w / 2 - a.x - a.w / 2);
      else dy = (v.align === 'start' ? r.y - a.y : v.align === 'end' ? r.y + r.h - a.y - a.h : r.y + r.h / 2 - a.y - a.h / 2);
      us[ia].x! += dx * wa / s * 0.5; us[ia].y! += dy * wa / s * 0.5; us[ib].x! -= dx * wb / s * 0.5; us[ib].y! -= dy * wb / s * 0.5;
    } else if (v.v === 'align') {
      const ids = v.ids.filter(i => exists(ir, i));
      const axisX = ['x', 'left', 'right'].includes(v.on);
      const key = (b: Box) => v.on === 'x' ? b.x + b.w / 2 : v.on === 'y' ? b.y + b.h / 2 : v.on === 'left' ? b.x : v.on === 'right' ? b.x + b.w : v.on === 'top' ? b.y : b.y + b.h;
      const ks = ids.map(i => ({ u: unitOfAny(i), k: key(boxU(us, i)) }));
      const tw = ks.reduce((s, q) => s + us[q.u].wt, 0);
      const mean = ks.reduce((s, q) => s + q.k * us[q.u].wt, 0) / tw;
      const seen = new Set<number>();
      for (const q of ks) { if (seen.has(q.u)) continue; seen.add(q.u); const d = (mean - q.k) * 0.5; if (axisX) us[q.u].x! += d; else us[q.u].y! += d; }
    }
  }
}
