// Orthogonal A* edge router on a 16px occupancy grid. Obstacles = device boxes inflated by 12px.
// Cost = length + bend penalty + reuse of a lane in the same orientation + crossing unrelated groups.
import type { Box, XY } from './layout';

const CELL = 16, INFL = 12, BEND = 12, REUSE = 6, FOREIGN = 3, BORDER = 4;

export type RouteWorld = {
  devices: { id: string; box: Box }[];
  groups: { id: string; box: Box; depth: number }[];
};
export type RouteReq = { from: Box; to: Box; allowDev: Set<string>; relatedGroups: Set<string> };

export class Router {
  ox: number; oy: number; nx: number; ny: number;
  own1: Int32Array; own2: Int32Array; grp: Int32Array; edge: Uint8Array; usedH: Uint8Array; usedV: Uint8Array;
  devIds: string[]; grpIds: string[];
  constructor(w: RouteWorld) {
    const all = [...w.devices.map(d => d.box), ...w.groups.map(g => g.box)];
    const x0 = Math.min(...all.map(b => b.x)) - 160, y0 = Math.min(...all.map(b => b.y)) - 160;
    const x1 = Math.max(...all.map(b => b.x + b.w)) + 160, y1 = Math.max(...all.map(b => b.y + b.h)) + 160;
    this.ox = x0; this.oy = y0; this.nx = Math.ceil((x1 - x0) / CELL); this.ny = Math.ceil((y1 - y0) / CELL);
    const N = this.nx * this.ny;
    this.own1 = new Int32Array(N).fill(-1); this.own2 = new Int32Array(N).fill(-1); this.grp = new Int32Array(N).fill(-1);
    this.edge = new Uint8Array(N); this.usedH = new Uint8Array(N); this.usedV = new Uint8Array(N);
    this.devIds = w.devices.map(d => d.id); this.grpIds = w.groups.map(g => g.id);
    w.devices.forEach((d, k) => this.paint(d.box, INFL, c => { if (this.own1[c] < 0) this.own1[c] = k; else this.own2[c] = k; }));
    [...w.groups.map((g, k) => ({ g, k }))].sort((a, b) => a.g.depth - b.g.depth).forEach(({ g, k }) => this.paint(g.box, 0, c => { this.grp[c] = k; }));
    for (const g of w.groups) { // ring of cells along each group border: discourage running along it
      const b = g.box;
      this.paint({ x: b.x, y: b.y, w: b.w, h: 0 }, 10, c => { this.edge[c] = 1; }); this.paint({ x: b.x, y: b.y + b.h, w: b.w, h: 0 }, 10, c => { this.edge[c] = 1; });
      this.paint({ x: b.x, y: b.y, w: 0, h: b.h }, 10, c => { this.edge[c] = 1; }); this.paint({ x: b.x + b.w, y: b.y, w: 0, h: b.h }, 10, c => { this.edge[c] = 1; });
    }
  }
  paint(b: Box, infl: number, f: (c: number) => void) {
    const cx0 = Math.max(0, Math.floor((b.x - infl - this.ox) / CELL)), cx1 = Math.min(this.nx - 1, Math.floor((b.x + b.w + infl - this.ox) / CELL));
    const cy0 = Math.max(0, Math.floor((b.y - infl - this.oy) / CELL)), cy1 = Math.min(this.ny - 1, Math.floor((b.y + b.h + infl - this.oy) / CELL));
    for (let y = cy0; y <= cy1; y++) for (let x = cx0; x <= cx1; x++) f(y * this.nx + x);
  }
  cellOf(p: XY) { return Math.max(0, Math.min(this.ny - 1, Math.floor((p.y - this.oy) / CELL))) * this.nx + Math.max(0, Math.min(this.nx - 1, Math.floor((p.x - this.ox) / CELL))); }
  center(c: number): XY { return { x: this.ox + (c % this.nx) * CELL + CELL / 2, y: this.oy + Math.floor(c / this.nx) * CELL + CELL / 2 }; }

  route(r: RouteReq): XY[] | null {
    const allow = new Int8Array(this.devIds.length); this.devIds.forEach((d, k) => { if (r.allowDev.has(d)) allow[k] = 1; });
    const rel = new Int8Array(this.grpIds.length); this.grpIds.forEach((g, k) => { if (r.relatedGroups.has(g)) rel[k] = 1; });
    const blocked = (c: number) => (this.own1[c] >= 0 && !allow[this.own1[c]]) || (this.own2[c] >= 0 && !allow[this.own2[c]]);
    const s = this.cellOf({ x: r.from.x + r.from.w / 2, y: r.from.y + r.from.h / 2 });
    const t = this.cellOf({ x: r.to.x + r.to.w / 2, y: r.to.y + r.to.h / 2 });
    const tx = t % this.nx, ty = Math.floor(t / this.nx);
    const N = this.nx * this.ny;
    const g = new Float32Array(N * 4).fill(Infinity); const prev = new Int32Array(N * 4).fill(-1);
    const heap: [number, number][] = [];
    const push = (f: number, st: number) => { heap.push([f, st]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0]; const last = heap.pop()!; if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, rr = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (rr < heap.length && heap[rr][0] < heap[m][0]) m = rr; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
    const h = (c: number) => Math.abs(c % this.nx - tx) + Math.abs(Math.floor(c / this.nx) - ty);
    for (let d = 0; d < 4; d++) { g[s * 4 + d] = 0; push(h(s), s * 4 + d); }
    let end = -1, iter = 0;
    while (heap.length && iter++ < 600000) {
      const [f, st] = pop(); const c = st >> 2, d = st & 3;
      if (f - h(c) > g[st] + 1e-6) continue;
      if (c === t) { end = st; break; }
      const cx = c % this.nx, cy = Math.floor(c / this.nx);
      for (let nd = 0; nd < 4; nd++) {
        if (nd === ((d + 2) & 3)) continue;
        const x = cx + DX[nd], y = cy + DY[nd];
        if (x < 0 || y < 0 || x >= this.nx || y >= this.ny) continue;
        const nc = y * this.nx + x;
        if (blocked(nc)) continue;
        let cost = 1 + (nd !== d ? BEND : 0);
        if ((nd & 1) === 0 ? this.usedH[nc] : this.usedV[nc]) cost += REUSE;
        if (this.edge[nc]) cost += BORDER;
        const gi = this.grp[nc]; if (gi >= 0 && !rel[gi]) cost += FOREIGN;
        const ns = nc * 4 + nd; const ng = g[st] + cost;
        if (ng < g[ns]) { g[ns] = ng; prev[ns] = st; push(ng + h(nc), ns); }
      }
    }
    if (end < 0) return null;
    const cells: number[] = []; for (let st = end; st >= 0; st = prev[st]) cells.push(st >> 2);
    cells.reverse();
    // mark usage
    for (let i = 1; i < cells.length; i++) { const horiz = Math.abs(cells[i] - cells[i - 1]) === 1; (horiz ? this.usedH : this.usedV)[cells[i]] = 1; (horiz ? this.usedH : this.usedV)[cells[i - 1]] = 1; }
    let pts = simplify(cells.map(c => this.center(c)));
    pts = clipEnds(pts, r.from, r.to);
    return pts;
  }
  mark(pts: XY[]) { // register a straight/explicit polyline as used lanes
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i]; const horiz = a.y === b.y;
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / CELL));
      for (let k = 0; k <= n; k++) { const c = this.cellOf({ x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n }); (horiz ? this.usedH : this.usedV)[c] = 1; }
    }
  }
}

export function simplify(p: XY[]): XY[] {
  const out: XY[] = [];
  for (const q of p) {
    if (out.length >= 2) { const a = out[out.length - 2], b = out[out.length - 1]; if ((a.x === b.x && b.x === q.x) || (a.y === b.y && b.y === q.y)) { out[out.length - 1] = q; continue; } }
    out.push({ ...q });
  }
  return out;
}
const inside = (p: XY, b: Box) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
// point where segment a(inside b) -> c(outside) crosses the border of b (orthogonal segments)
function exitPoint(a: XY, c: XY, b: Box): XY {
  if (a.x === c.x) return { x: a.x, y: c.y > a.y ? b.y + b.h : b.y };
  return { x: c.x > a.x ? b.x + b.w : b.x, y: a.y };
}
export function clipEnds(pts: XY[], S: Box, T: Box): XY[] {
  let i = 0; while (i + 1 < pts.length && inside(pts[i + 1], S)) i++;
  let j = pts.length - 1; while (j - 1 > i && inside(pts[j - 1], T)) j--;
  if (i + 1 >= pts.length) return pts;
  const a = exitPoint(pts[i], pts[i + 1], S);
  const b = exitPoint(pts[j], pts[j - 1], T);
  const mid = pts.slice(i + 1, j);
  let out = [a, ...mid, b];
  if (out.length === 2 && out[0].x !== out[1].x && out[0].y !== out[1].y) out = [a, { x: b.x, y: a.y }, b];
  // centre the first/last segment on the node when close
  const sc = { x: S.x + S.w / 2, y: S.y + S.h / 2 }, tc = { x: T.x + T.w / 2, y: T.y + T.h / 2 };
  if (out.length >= 3) {
    if (out[0].x === out[1].x && Math.abs(out[0].x - sc.x) <= 16) { out[0].x = sc.x; out[1].x = sc.x; }
    else if (out[0].y === out[1].y && Math.abs(out[0].y - sc.y) <= 16) { out[0].y = sc.y; out[1].y = sc.y; }
    const n = out.length - 1;
    if (out[n].x === out[n - 1].x && Math.abs(out[n].x - tc.x) <= 16 && n - 1 > 0) { out[n].x = tc.x; out[n - 1].x = tc.x; }
    else if (out[n].y === out[n - 1].y && Math.abs(out[n].y - tc.y) <= 16 && n - 1 > 0) { out[n].y = tc.y; out[n - 1].y = tc.y; }
  }
  return simplify(out);
}

export function segHitsBox(a: XY, b: XY, r: Box): boolean { // Liang-Barsky
  let t0 = 0, t1 = 1; const dx = b.x - a.x, dy = b.y - a.y;
  const p = [-dx, dx, -dy, dy], q = [a.x - r.x, r.x + r.w - a.x, a.y - r.y, r.y + r.h - a.y];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) { if (q[i] < 0) return false; continue; }
    const t = q[i] / p[i];
    if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return true;
}
export function borderPoint(b: Box, toward: XY): XY {
  const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 }; const dx = toward.x - c.x, dy = toward.y - c.y;
  if (!dx && !dy) return c;
  const s = Math.min((b.w / 2) / Math.abs(dx || 1e-9), (b.h / 2) / Math.abs(dy || 1e-9));
  return { x: c.x + dx * s, y: c.y + dy * s };
}
