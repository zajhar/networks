// Geometry helpers + obstacle-aware orthogonal router (sparse visibility grid + Dijkstra with bend cost).
export type P = { x: number; y: number };
export type Rect = { x1: number; y1: number; x2: number; y2: number };
export type Obstacle = { id: string; r: Rect };

export const rect = (x: number, y: number, w: number, h: number): Rect => ({ x1: x, y1: y, x2: x + w, y2: y + h });
export const inflate = (r: Rect, d: number): Rect => ({ x1: r.x1 - d, y1: r.y1 - d, x2: r.x2 + d, y2: r.y2 + d });
export const ctr = (r: Rect): P => ({ x: (r.x1 + r.x2) / 2, y: (r.y1 + r.y2) / 2 });
export const inside = (p: P, r: Rect, eps = 0) => p.x > r.x1 + eps && p.x < r.x2 - eps && p.y > r.y1 + eps && p.y < r.y2 - eps;

// Liang-Barsky: does segment a-b pass through the open rect r?
export function segHits(a: P, b: P, r: Rect): boolean {
  let t0 = 0, t1 = 1; const dx = b.x - a.x, dy = b.y - a.y;
  const ps = [-dx, dx, -dy, dy], qs = [a.x - r.x1, r.x2 - a.x, a.y - r.y1, r.y2 - a.y];
  for (let i = 0; i < 4; i++) {
    if (ps[i] === 0) { if (qs[i] <= 0) return false; continue; }
    const t = qs[i] / ps[i];
    if (ps[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t1 - t0 > 1e-6;
}
export const polyClear = (pts: P[], obs: Obstacle[]) => {
  for (let i = 0; i + 1 < pts.length; i++) for (const o of obs) if (segHits(pts[i], pts[i + 1], o.r)) return false;
  return true;
};

// point where the ray from rect centre toward t leaves the rect (same math as the harness renderer)
export function borderToward(r: Rect, t: P): P {
  const c = ctr(r); const dx = t.x - c.x, dy = t.y - c.y;
  if (dx === 0 && dy === 0) return c;
  const sx = (r.x2 - r.x1) / 2 / Math.abs(dx || 1e-9), sy = (r.y2 - r.y1) / 2 / Math.abs(dy || 1e-9);
  const s = Math.min(sx, sy);
  return { x: c.x + dx * s, y: c.y + dy * s };
}
// container anchor: a point on the container border facing p (vertical drop when p is above/below it)
export function containerAnchor(r: Rect, p: P): P {
  const m = 16;
  if (p.x >= r.x1 + m && p.x <= r.x2 - m) return { x: p.x, y: p.y < r.y1 ? r.y1 : r.y2 };
  if (p.y >= r.y1 + m && p.y <= r.y2 - m) return { x: p.x < r.x1 ? r.x1 : r.x2, y: p.y };
  const c = ctr(r);
  return Math.abs(p.y - c.y) * (r.x2 - r.x1) > Math.abs(p.x - c.x) * (r.y2 - r.y1)
    ? { x: c.x, y: p.y < c.y ? r.y1 : r.y2 } : { x: p.x < c.x ? r.x1 : r.x2, y: c.y };
}

// clip the polyline so it starts on the border of r (when its first point is inside r)
function clipStart(pts: P[], r: Rect): P[] {
  if (!inside(pts[0], r, -0.01)) return pts;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    if (inside(b, r, -0.01)) continue;
    // intersect segment a->b with r border (a inside, b outside)
    let t = 1; const dx = b.x - a.x, dy = b.y - a.y;
    if (dx > 0) t = Math.min(t, (r.x2 - a.x) / dx); if (dx < 0) t = Math.min(t, (r.x1 - a.x) / dx);
    if (dy > 0) t = Math.min(t, (r.y2 - a.y) / dy); if (dy < 0) t = Math.min(t, (r.y1 - a.y) / dy);
    return [{ x: a.x + dx * t, y: a.y + dy * t }, ...pts.slice(i + 1)];
  }
  return pts;
}
export const simplify = (pts: P[]) => {
  const out: P[] = [];
  for (const p of pts) {
    if (out.length && Math.abs(out[out.length - 1].x - p.x) < 0.5 && Math.abs(out[out.length - 1].y - p.y) < 0.5) continue;
    if (out.length >= 2) {
      const a = out[out.length - 2], b = out[out.length - 1];
      if ((Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - p.x) < 0.5) || (Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - p.y) < 0.5)) { out[out.length - 1] = p; continue; }
    }
    out.push(p);
  }
  return out;
};

// Shared usage of channels so different links get different tracks (greedy track assignment via cost).
export class Channels {
  h = new Map<number, { a: number; b: number; g: string }[]>();
  v = new Map<number, { a: number; b: number; g: string }[]>();
  add(pts: P[], g: string) {
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1];
      if (Math.abs(a.y - b.y) < 0.5) push(this.h, Math.round(a.y), Math.min(a.x, b.x), Math.max(a.x, b.x), g);
      else if (Math.abs(a.x - b.x) < 0.5) push(this.v, Math.round(a.x), Math.min(a.y, b.y), Math.max(a.y, b.y), g);
    }
    function push(m: Map<number, { a: number; b: number; g: string }[]>, k: number, a: number, b: number, g: string) {
      if (!m.has(k)) m.set(k, []); m.get(k)!.push({ a, b, g });
    }
  }
  // g may hold several space-separated tokens (link group + endpoint ids): segments that share a token may share a track
  // (siblings of one parent share its trunk, like an org-chart bus); everything else must keep its own track.
  busy(a: P, b: P, g: string): boolean {
    const horiz = Math.abs(a.y - b.y) < 0.5;
    const m = horiz ? this.h : this.v; const lo = horiz ? Math.min(a.x, b.x) : Math.min(a.y, b.y), hi = horiz ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
    const k = Math.round(horiz ? a.y : a.x); const mine = g.split(' ');
    for (let d = -5; d <= 5; d++) for (const s of m.get(k + d) ?? []) if (s.a < hi - 1 && s.b > lo + 1 && !shares(s.g, mine)) return true;
    return false;
  }
}

const shares = (g: string, mine: string[]) => g === mine.join(' ') || g.split(' ').some(t => mine.includes(t));

type RouteOpts = { srcRect?: Rect; tgtRect?: Rect; obstacles: Obstacle[]; channels: Channels; group: string; extraX?: number[]; extraY?: number[]; soft?: Rect[] };
// Orthogonal route from s to t (s/t may lie inside their own rects which are NOT obstacles).
export function orthoRoute(s: P, t: P, o: RouteOpts): P[] | null {
  const obs = o.obstacles;
  const xsSet = new Set<number>([s.x, t.x, ...(o.extraX ?? [])]); const ysSet = new Set<number>([s.y, t.y, ...(o.extraY ?? [])]);
  const M = 14;
  const minX = Math.min(s.x, t.x) - 700, maxX = Math.max(s.x, t.x) + 700, minY = Math.min(s.y, t.y) - 500, maxY = Math.max(s.y, t.y) + 500;
  const near = obs.filter(ob => ob.r.x2 > minX && ob.r.x1 < maxX && ob.r.y2 > minY && ob.r.y1 < maxY);
  for (const ob of near) { xsSet.add(ob.r.x1 - M); xsSet.add(ob.r.x2 + M); ysSet.add(ob.r.y1 - M); ysSet.add(ob.r.y2 + M); }
  // gap midlines between neighbouring obstacles
  for (let i = 0; i < near.length; i++) for (let j = 0; j < near.length; j++) {
    if (i === j) continue; const a = near[i].r, b = near[j].r;
    if (a.x2 < b.x1 && a.y1 < b.y2 && b.y1 < a.y2 && b.x1 - a.x2 < 400) xsSet.add((a.x2 + b.x1) / 2);
    if (a.y2 < b.y1 && a.x1 < b.x2 && b.x1 < a.x2 && b.y1 - a.y2 < 400) ysSet.add((a.y2 + b.y1) / 2);
  }
  const q = (v: number) => Math.round(v * 2) / 2;
  const xs = [...new Set([...xsSet].map(q))].filter(x => x >= minX && x <= maxX).sort((a, b) => a - b);
  const ys = [...new Set([...ysSet].map(q))].filter(y => y >= minY && y <= maxY).sort((a, b) => a - b);
  const NX = xs.length, NY = ys.length;
  const sx = xs.indexOf(q(s.x)), sy = ys.indexOf(q(s.y)), tx = xs.indexOf(q(t.x)), ty = ys.indexOf(q(t.y));
  if (sx < 0 || sy < 0 || tx < 0 || ty < 0) return null;
  const pt = (ix: number, iy: number) => ({ x: xs[ix], y: ys[iy] });
  // a grid point inside an obstacle is unusable (unless it is in src/tgt rect)
  const free = new Uint8Array(NX * NY);
  for (let ix = 0; ix < NX; ix++) for (let iy = 0; iy < NY; iy++) {
    const p = pt(ix, iy); let ok = true;
    for (const ob of near) if (inside(p, ob.r)) { ok = false; break; }
    free[iy * NX + ix] = ok ? 1 : 0;
  }
  const BEND = 70, BUSY = 400;
  const N = NX * NY * 4; const dist = new Float64Array(N).fill(Infinity); const prev = new Int32Array(N).fill(-1);
  const DX = [1, -1, 0, 0], DY = [0, 0, 1, -1];
  // binary heap
  const heap: number[] = []; const hk: number[] = [];
  const hpush = (id: number, k: number) => { heap.push(id); hk.push(k); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (hk[p] <= hk[i]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; [hk[p], hk[i]] = [hk[i], hk[p]]; i = p; } };
  const hpop = () => { const top = heap[0], tk = hk[0]; const lid = heap.pop()!, lk = hk.pop()!; if (heap.length) { heap[0] = lid; hk[0] = lk; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && hk[l] < hk[m]) m = l; if (r < heap.length && hk[r] < hk[m]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; [hk[m], hk[i]] = [hk[i], hk[m]]; i = m; } } return [top, tk]; };
  for (let d = 0; d < 4; d++) { const id = (sy * NX + sx) * 4 + d; dist[id] = 0; hpush(id, 0); }
  let goal = -1;
  while (heap.length) {
    const [id, k] = hpop(); if (k > dist[id]) continue;
    const cell = id >> 2, d = id & 3, ix = cell % NX, iy = (cell / NX) | 0;
    if (ix === tx && iy === ty) { goal = id; break; }
    for (let nd = 0; nd < 4; nd++) {
      if ((d ^ 1) === nd && !(ix === sx && iy === sy)) continue; // no U-turn
      const jx = ix + DX[nd], jy = iy + DY[nd];
      if (jx < 0 || jy < 0 || jx >= NX || jy >= NY) continue;
      if (!free[jy * NX + jx] && !(jx === tx && jy === ty)) continue;
      const a = pt(ix, iy), b = pt(jx, jy);
      let hit = false; for (const ob of near) if (segHits(a, b, ob.r)) { hit = true; break; }
      if (hit) continue;
      let len = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
      if (o.soft) { const mp = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; for (const r of o.soft) if (inside(mp, r)) { len *= 2.5; break; } }
      const cost = k + len + (nd !== d && !(ix === sx && iy === sy) ? BEND : 0) + (o.channels.busy(a, b, o.group) ? BUSY + len : 0);
      const nid = (jy * NX + jx) * 4 + nd;
      if (cost < dist[nid]) { dist[nid] = cost; prev[nid] = id; hpush(nid, cost); }
    }
  }
  if (goal < 0) return null;
  const path: P[] = []; for (let c = goal; c >= 0; c = prev[c]) { const cell = c >> 2; path.push(pt(cell % NX, (cell / NX) | 0)); if (prev[c] < 0) break; }
  path.reverse();
  let res = simplify(path);
  if (o.srcRect) res = clipStart(res, o.srcRect);
  if (o.tgtRect) res = clipStart([...res].reverse(), o.tgtRect).reverse();
  return simplify(res);
}

// offset a polyline sideways by d (miter join); used for parallel links and flow overlays
export function offsetPoly(pts: P[], d: number): P[] {
  if (pts.length < 2 || !d) return pts;
  const nrm = (a: P, b: P) => { const dx = b.x - a.x, dy = b.y - a.y; const L = Math.hypot(dx, dy) || 1; return { x: -dy / L, y: dx / L }; };
  return pts.map((p, i) => {
    const n1 = i > 0 ? nrm(pts[i - 1], p) : nrm(p, pts[i + 1]);
    const n2 = i < pts.length - 1 ? nrm(p, pts[i + 1]) : n1;
    const dot = n1.x * n2.x + n1.y * n2.y; const k = d / (1 + dot || 1);
    return { x: p.x + (n1.x + n2.x) * k, y: p.y + (n1.y + n2.y) * k };
  });
}
export const polyLen = (pts: P[]) => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - pts[i].x, p.y - pts[i].y), 0);
