// Edge geometry: straight checks, orthogonal gutter router (Dijkstra on a sparse line grid), ports, lanes, offsets, labels.
import type { Box, Pt } from './layout';

export const inflate = (b: Box, d: number): Box => ({ x: b.x - d, y: b.y - d, w: b.w + 2 * d, h: b.h + 2 * d });
export const center = (b: Box): Pt => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
export const contains = (o: Box, i: Box) => i.x >= o.x - 0.5 && i.y >= o.y - 0.5 && i.x + i.w <= o.x + o.w + 0.5 && i.y + i.h <= o.y + o.h + 0.5;
export const boxesHit = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Segment p-q intersects box interior (Liang-Barsky). */
export function segHits(p: Pt, q: Pt, b: Box): boolean {
  let t0 = 0, t1 = 1; const dx = q.x - p.x, dy = q.y - p.y;
  const P = [-dx, dx, -dy, dy], Q = [p.x - b.x, b.x + b.w - p.x, p.y - b.y, b.y + b.h - p.y];
  for (let i = 0; i < 4; i++) {
    if (Math.abs(P[i]) < 1e-9) { if (Q[i] <= 0) return false; continue; }
    const t = Q[i] / P[i];
    if (P[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t1 - t0 > 1e-6 && (t1 - t0) * Math.hypot(dx, dy) > 0.5;
}
export const clear = (p: Pt, q: Pt, obs: Box[]) => obs.every(b => !segHits(p, q, b));

/** Border point of box b on the ray from its centre toward t (mirrors the renderer's floating edge). */
export function borderPt(b: Box, t: Pt): Pt {
  const c = center(b); const dx = t.x - c.x, dy = t.y - c.y;
  if (!dx && !dy) return c;
  const s = Math.min((b.w / 2) / Math.abs(dx || 1e-9), (b.h / 2) / Math.abs(dy || 1e-9));
  return { x: c.x + dx * s, y: c.y + dy * s };
}

/** Axis-aligned straight connection if the boxes overlap on one axis by >= 24px. */
export function axisStraight(S: Box, T: Box, obs: Box[]): Pt[] | null {
  const ox0 = Math.max(S.x, T.x) + 12, ox1 = Math.min(S.x + S.w, T.x + T.w) - 12;
  const sc = center(S), tc = center(T);
  const pick = (lo: number, hi: number, a: number, b: number) => {
    const inA = a >= lo && a <= hi, inB = b >= lo && b <= hi;
    return Math.round(inA && inB ? (Math.abs(a - b) < 1 ? a : (a + b) / 2) : inA ? a : inB ? b : (lo + hi) / 2);
  };
  if (ox1 >= ox0 && (S.y + S.h <= T.y || T.y + T.h <= S.y)) {
    const x = pick(ox0, ox1, sc.x, tc.x); const down = S.y < T.y;
    const p = [{ x, y: down ? S.y + S.h : S.y }, { x, y: down ? T.y : T.y + T.h }];
    if (clear(p[0], p[1], obs)) return p;
  }
  const oy0 = Math.max(S.y, T.y) + 12, oy1 = Math.min(S.y + S.h, T.y + T.h) - 12;
  if (oy1 >= oy0 && (S.x + S.w <= T.x || T.x + T.w <= S.x)) {
    const y = pick(oy0, oy1, sc.y, tc.y); const right = S.x < T.x;
    const p = [{ x: right ? S.x + S.w : S.x, y }, { x: right ? T.x : T.x + T.w, y }];
    if (clear(p[0], p[1], obs)) return p;
  }
  return null;
}

// ---- orthogonal router ----
const DIRS = [{ x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }]; // N E S W
class Heap { a: [number, number][] = []; push(v: [number, number]) { const a = this.a; a.push(v); let i = a.length - 1; while (i) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop() { const a = this.a; const top = a[0]; const last = a.pop()!; if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } } return top; } get size() { return this.a.length; } }

export function orthoRoute(S: Box, T: Box, obstacles: Box[], xLines: number[], yLines: number[], BEND = 160): Pt[] | null {
  const STUB = 16; const sc = center(S), tc = center(T);
  const sides = (b: Box, c: Pt) => [
    { port: { x: c.x, y: b.y }, stub: { x: c.x, y: b.y - STUB }, d: 0 }, { port: { x: b.x + b.w, y: c.y }, stub: { x: b.x + b.w + STUB, y: c.y }, d: 1 },
    { port: { x: c.x, y: b.y + b.h }, stub: { x: c.x, y: b.y + b.h + STUB }, d: 2 }, { port: { x: b.x, y: c.y }, stub: { x: b.x - STUB, y: c.y }, d: 3 }];
  const sS = sides(S, sc), sT = sides(T, tc);
  const xs = [...new Set([...xLines, sc.x, tc.x, ...sS.map(s => s.stub.x), ...sT.map(s => s.stub.x)].map(v => Math.round(v)))].sort((a, b) => a - b);
  const ys = [...new Set([...yLines, sc.y, tc.y, ...sS.map(s => s.stub.y), ...sT.map(s => s.stub.y)].map(v => Math.round(v)))].sort((a, b) => a - b);
  const obs = [...obstacles, S, T];
  const nx = xs.length, ny = ys.length;
  const inside = (x: number, y: number) => obs.some(b => x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h);
  const free = new Uint8Array(nx * ny);
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) free[i * ny + j] = inside(xs[i], ys[j]) ? 0 : 1;
  const segOk = new Map<number, boolean>();
  const edgeOk = (i: number, j: number, d: number, i2: number, j2: number) => {
    const key = ((i * ny + j) * 4 + d); let v = segOk.get(key);
    if (v === undefined) { v = clear({ x: xs[i], y: ys[j] }, { x: xs[i2], y: ys[j2] }, obs); segOk.set(key, v); }
    return v;
  };
  const idx = (p: Pt) => ({ i: xs.indexOf(Math.round(p.x)), j: ys.indexOf(Math.round(p.y)) });
  const dist = new Float64Array(nx * ny * 4).fill(Infinity); const prev = new Int32Array(nx * ny * 4).fill(-1);
  const h = new Heap();
  // prefer the side facing the target
  const facing = (d: number, from: Pt, to: Pt) => { const v = DIRS[d]; return v.x * (to.x - from.x) + v.y * (to.y - from.y) > 0 ? 0 : 90; };
  for (const s of sS) {
    const { i, j } = idx(s.stub); if (i < 0 || j < 0 || !free[i * ny + j] || !clear(s.port, s.stub, obstacles)) continue;
    const st = (i * ny + j) * 4 + s.d; const c = STUB + facing(s.d, sc, tc);
    if (c < dist[st]) { dist[st] = c; h.push([c, st]); }
  }
  const goals = new Map<number, typeof sT[0]>();
  for (const s of sT) { const { i, j } = idx(s.stub); if (i >= 0 && j >= 0 && free[i * ny + j] && clear(s.port, s.stub, obstacles)) goals.set(i * ny + j, s); }
  let best = Infinity, bestSt = -1;
  while (h.size) {
    const [c, st] = h.pop(); if (c > dist[st] || c >= best) continue;
    const cell = st >> 2, d = st & 3, i = Math.floor(cell / ny), j = cell % ny;
    const g = goals.get(cell);
    if (g) { const inward = (g.d + 2) % 4; const tot = c + (d === inward ? 0 : d === g.d ? BEND * 3 : BEND) + facing(inward, tc, sc) * 0; if (tot < best) { best = tot; bestSt = st; } }
    for (let nd = 0; nd < 4; nd++) {
      if (nd === (d + 2) % 4) continue;
      const i2 = i + DIRS[nd].x, j2 = j + DIRS[nd].y; if (i2 < 0 || j2 < 0 || i2 >= nx || j2 >= ny) continue;
      if (!free[i2 * ny + j2] || !edgeOk(i, j, nd, i2, j2)) continue;
      const nc = c + Math.abs(xs[i2] - xs[i]) + Math.abs(ys[j2] - ys[j]) + (nd === d ? 0 : BEND);
      const ns = (i2 * ny + j2) * 4 + nd; if (nc < dist[ns]) { dist[ns] = nc; prev[ns] = st; h.push([nc, ns]); }
    }
  }
  if (bestSt < 0) return null;
  const pts: Pt[] = []; let st = bestSt;
  while (st >= 0) { const cell = st >> 2; pts.push({ x: xs[Math.floor(cell / ny)], y: ys[cell % ny] }); st = prev[st]; }
  pts.reverse();
  const first = sS.find(s => Math.round(s.stub.x) === pts[0].x && Math.round(s.stub.y) === pts[0].y)!;
  const last = goals.get(idx(pts[pts.length - 1]).i * ny + idx(pts[pts.length - 1]).j)!;
  return simplify([first.port, ...pts, last.port]);
}

export function simplify(p: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const q of p) {
    if (out.length && Math.abs(out[out.length - 1].x - q.x) < 0.5 && Math.abs(out[out.length - 1].y - q.y) < 0.5) continue;
    if (out.length >= 2) {
      const a = out[out.length - 2], b = out[out.length - 1];
      if ((Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - q.x) < 0.5) || (Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - q.y) < 0.5)) { out[out.length - 1] = q; continue; }
    }
    out.push({ ...q });
  }
  return out;
}

/** Spread edge ends that leave the same side of the same box (port spacing 16). Only routes with >= 3 points. */
export function spreadPorts(routes: { pts: Pt[]; sId: string; tId: string; ortho: boolean }[], boxes: Map<string, Box>) {
  const groups = new Map<string, { r: typeof routes[0]; end: 0 | 1 }[]>();
  for (const r of routes) {
    if (!r.ortho || r.pts.length < 3) continue;
    for (const end of [0, 1] as const) {
      const id = end ? r.tId : r.sId; const b = boxes.get(id); if (!b) continue;
      const p = end ? r.pts[r.pts.length - 1] : r.pts[0];
      const side = Math.abs(p.y - b.y) < 1 ? 'N' : Math.abs(p.y - b.y - b.h) < 1 ? 'S' : Math.abs(p.x - b.x) < 1 ? 'W' : 'E';
      const k = `${id}|${side}`; (groups.get(k) ?? groups.set(k, []).get(k)!).push({ r, end });
    }
  }
  for (const [k, list] of groups) {
    if (list.length < 2) continue;
    const [id, side] = k.split('|'); const b = boxes.get(id)!; const vertSide = side === 'N' || side === 'S';
    const far = (e: typeof list[0]) => { const p = e.end ? e.r.pts[e.r.pts.length - 3] ?? e.r.pts[0] : e.r.pts[2] ?? e.r.pts[1]; return vertSide ? p.x : p.y; };
    list.sort((a, c) => far(a) - far(c));
    const span = vertSide ? b.w - 24 : b.h - 16; const step = Math.min(16, span / Math.max(1, list.length - 1));
    list.forEach((e, i) => {
      const off = (i - (list.length - 1) / 2) * step;
      const a = e.end ? e.r.pts.length - 1 : 0, n = e.end ? e.r.pts.length - 2 : 1;
      if (vertSide) { e.r.pts[a].x += off; e.r.pts[n].x += off; } else { e.r.pts[a].y += off; e.r.pts[n].y += off; }
    });
  }
}

/** Separate collinear overlapping interior segments of different edges into lanes 10px apart. */
export function assignLanes(routes: { pts: Pt[]; ortho: boolean; key: string }[]) {
  type Seg = { r: typeof routes[0]; k: number; vert: boolean; c: number; lo: number; hi: number };
  const segs: Seg[] = [];
  for (const r of routes) {
    if (!r.ortho) continue;
    for (let k = 1; k < r.pts.length - 2; k++) {
      const a = r.pts[k], b = r.pts[k + 1]; const vert = Math.abs(a.x - b.x) < 0.5;
      segs.push({ r, k, vert, c: vert ? a.x : a.y, lo: vert ? Math.min(a.y, b.y) : Math.min(a.x, b.x), hi: vert ? Math.max(a.y, b.y) : Math.max(a.x, b.x) });
    }
  }
  const used = new Set<Seg>();
  for (const s of segs) {
    if (used.has(s)) continue;
    const grp = [s]; used.add(s);
    for (const t of segs) if (!used.has(t) && t.vert === s.vert && Math.abs(t.c - s.c) < 2 && grp.some(g => t.lo < g.hi - 1 && g.lo < t.hi - 1) && !grp.some(g => g.r === t.r)) { grp.push(t); used.add(t); }
    if (grp.length < 2) continue;
    // order lanes by where each edge comes from, to avoid lane crossings
    const from = (g: Seg) => { const p = g.r.pts[g.k - 1]; return g.vert ? p.x : p.y; };
    grp.sort((a, b) => from(a) - from(b));
    grp.forEach((g, i) => {
      const off = (i - (grp.length - 1) / 2) * 10;
      const a = g.r.pts[g.k], b = g.r.pts[g.k + 1];
      if (g.vert) { a.x += off; b.x += off; } else { a.y += off; b.y += off; }
    });
  }
}

/** Parallel offset of a polyline by d (miter joins). Positive d = right of travel direction. */
export function offsetPolyline(p: Pt[], d: number): Pt[] {
  const n = (a: Pt, b: Pt) => { const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1; return { x: -dy / l, y: dx / l }; };
  return p.map((q, i) => {
    const n1 = i > 0 ? n(p[i - 1], q) : null, n2 = i < p.length - 1 ? n(q, p[i + 1]) : null;
    if (n1 && n2) { const dot = n1.x * n2.x + n1.y * n2.y; const k = d / (1 + Math.max(dot, -0.8)); return { x: q.x + (n1.x + n2.x) * k, y: q.y + (n1.y + n2.y) * k }; }
    const m = (n1 ?? n2)!; return { x: q.x + m.x * d, y: q.y + m.y * d };
  });
}

/** Choose a label spot that avoids boxes and earlier labels, then insert collinear points so the renderer's
 *  "midpoint of the middle segment" rule lands there. Returns null if nothing is free. */
export function placeLabel(pts: Pt[], lw: number, lh: number, avoid: Box[], taken: Box[], allowAny = false): { pts: Pt[]; box: Box } | null {
  const cands: { i: number; t: number; len: number }[] = [];
  for (let i = 0; i < pts.length - 1; i++) { const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y); for (const t of [0.5, 0.38, 0.62, 0.26, 0.74, 0.15, 0.85]) cands.push({ i, t, len }); }
  const mid = Math.floor((pts.length - 1) / 2);
  cands.sort((a, b) => (Number(b.i === mid) - Number(a.i === mid)) * 0 + (b.len - a.len) || Math.abs(a.t - 0.5) - Math.abs(b.t - 0.5));
  for (const c of cands) {
    const a = pts[c.i], b = pts[c.i + 1];
    const along = Math.abs(b.x - a.x) > Math.abs(b.y - a.y) ? lw : lh;
    if (c.len < along + 12 && !allowAny) continue;
    const L = { x: a.x + (b.x - a.x) * c.t, y: a.y + (b.y - a.y) * c.t };
    const box = { x: L.x - lw / 2, y: L.y - lh / 2, w: lw, h: lh };
    if (avoid.some(o => boxesHit(inflate(box, 3), o)) || taken.some(o => boxesHit(inflate(box, 2), o))) continue;
    return { pts: insertAt(pts, c.i, L), box };
  }
  return null;
}

export function insertAt(pts: Pt[], i: number, L: Pt): Pt[] {
  const a = pts[i], b = pts[i + 1]; const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
  let out = [...pts.slice(0, i + 1), { x: L.x - ux * 0.5, y: L.y - uy * 0.5 }, { x: L.x + ux * 0.5, y: L.y + uy * 0.5 }, ...pts.slice(i + 1)];
  // tiny segment index = i+1; renderer uses floor((N-1)/2). Pad by splitting the longest segment on the short side
  // (never duplicate endpoints: a zero-length last segment mis-orients a flow arrowhead).
  let seg = i + 1;
  const splitIn = (lo: number, hi: number) => { // split the longest segment k in [lo, hi)
    let bk = lo, bl = -1; for (let k = lo; k < hi; k++) { const l = Math.hypot(out[k + 1].x - out[k].x, out[k + 1].y - out[k].y); if (l > bl) { bl = l; bk = k; } }
    out = [...out.slice(0, bk + 1), { x: (out[bk].x + out[bk + 1].x) / 2, y: (out[bk].y + out[bk + 1].y) / 2 }, ...out.slice(bk + 1)];
  };
  for (let guard = 0; guard < 40; guard++) {
    const m = Math.floor((out.length - 1) / 2);
    if (m === seg) break;
    if (m < seg) splitIn(seg + 1, out.length - 1);
    else { splitIn(0, seg); seg++; }
  }
  return out;
}
