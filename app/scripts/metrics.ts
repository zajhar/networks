// Usage: npx tsx scripts/metrics.ts <outName...>
// Concept-agnostic layout metrics computed from public/out/<name>.json (AppDiagram).
// Prints one JSON object per diagram to stdout and upserts one row per name in ../runs/metrics.md.
// `computeMetrics(d)` is exported so lint/orch-cli can reuse the exact same function (knowledge/12 §4.1).
//
// Geometry model (mirrors src/harness/nodes.tsx + edges.tsx):
//   - absolute position = sum of positions along the parentId chain
//   - device: data.width/height ?? 150x64; group: node.width/height; note: node.width ?? 320, height estimated
//     from title/lines/table (wrapping at ~0.55em per char); text: chars x 0.6em, lines x 1.3em
//   - edge: data.points polyline if present; else path=orthogonal|smooth -> step polyline via midpoint;
//     else straight centre-to-centre segment clipped to both boxes (floating edge).
//
// LINT SCORE (0..100) = 100 minus weighted penalties, clamped at 0:
//   overlaps (device/note/text boxes intersect, raw)   x10
//   containment (child exits parent box minus 8px)    x5
//   groupOverlaps (sibling groups partially overlap)  x5, capped at 25
//   edgeThroughNode (segment hits non-endpoint device box inflated 10px)  x5, capped at 30
//   crossings (excluding pairs sharing an endpoint)   x2, capped at 30
//   longLabels (labels > 22 chars)                    x1, capped at 10
//   unknownSku (model given but not in ARISTA)        x5, capped at 20
//   devices > 25                                      x2 per extra, capped at 20
//   aspect outside 1.3..2.0                           -5
//   bendsMean > 1                                     -5
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppDiagram, DNode, DEdge } from '../src/harness/types';
import { ARISTA } from '../src/catalog/arista';

type Box = { x: number; y: number; w: number; h: number };
type Pt = { x: number; y: number };
const DEVICE = { w: 150, h: 64 };
const LABEL_MAX = 22;

// ---------- sizes ----------
function wrapLines(text: string, widthPx: number, fontPx: number): number {
  const perLine = Math.max(1, Math.floor(widthPx / (fontPx * 0.5)));
  return Math.max(1, Math.ceil(text.length / perLine));
}
function noteHeight(n: DNode & { type: 'note' }, w: number): number {
  const d = n.data;
  let h = 20 + 4; // padding 10+10, borders 1+3
  if (d.title) h += wrapLines(d.title, w - 24, 12) * 12 * 1.3 + 6;
  for (const l of d.lines ?? []) h += wrapLines(l, w - 24 - 16, 11) * 11 * 1.4 + 3;
  if (d.table) {
    // auto table layout: column width roughly proportional to its longest cell
    const cols = d.table.columns.map((c, j) => Math.max(c.length, ...d.table!.rows.map(r => String(r[j] ?? '').length), 4));
    const tot = cols.reduce((a, b) => a + b, 0);
    const colW = cols.map(c => (w - 24) * c / tot - 8);
    const rowH = (cells: string[]) => Math.max(1, ...cells.map((c, j) => wrapLines(String(c), colW[j] ?? 60, 10.5))) * 10.5 * 1.25 + 7;
    h += rowH(d.table.columns) + d.table.rows.reduce((s, r) => s + rowH(r), 0) + 4;
  }
  return h;
}
function nodeSize(n: DNode): { w: number; h: number } {
  switch (n.type) {
    case 'device': return { w: n.data.width ?? n.width ?? DEVICE.w, h: n.data.height ?? n.height ?? DEVICE.h };
    case 'group': return { w: n.width ?? 0, h: n.height ?? 0 };
    case 'note': { const w = n.width ?? 320; return { w, h: n.height ?? noteHeight(n, w) }; }
    case 'text': {
      const fs = { sm: 11, md: 14, lg: 20, xl: 28 }[n.data.size ?? 'md'];
      const lines = String(n.data.text ?? '').split('\n');
      return { w: Math.max(...lines.map(l => l.length)) * fs * 0.6, h: lines.length * fs * 1.3 };
    }
    default: return { w: (n as any).width ?? DEVICE.w, h: (n as any).height ?? DEVICE.h };
  }
}

// ---------- geometry ----------
const inflate = (b: Box, d: number): Box => ({ x: b.x - d, y: b.y - d, w: b.w + 2 * d, h: b.h + 2 * d });
const boxesIntersect = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const contains = (outer: Box, inner: Box) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
const centre = (b: Box): Pt => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
function borderPoint(b: Box, toward: Pt): Pt {
  const c = centre(b), dx = toward.x - c.x, dy = toward.y - c.y;
  if (dx === 0 && dy === 0) return c;
  const s = Math.min((b.w / 2) / Math.abs(dx || 1e-9), (b.h / 2) / Math.abs(dy || 1e-9));
  return { x: c.x + dx * s, y: c.y + dy * s };
}
const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
// proper intersection (touching at endpoints / collinear overlap not counted)
function segsCross(p1: Pt, p2: Pt, p3: Pt, p4: Pt): boolean {
  const d1 = cross(p3, p4, p1), d2 = cross(p3, p4, p2), d3 = cross(p1, p2, p3), d4 = cross(p1, p2, p4);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}
function segHitsBox(a: Pt, b: Pt, r: Box): boolean {
  // Liang-Barsky clip
  let t0 = 0, t1 = 1; const dx = b.x - a.x, dy = b.y - a.y;
  const p = [-dx, dx, -dy, dy], q = [a.x - r.x, r.x + r.w - a.x, a.y - r.y, r.y + r.h - a.y];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) { if (q[i] < 0) return false; continue; }
    const t = q[i] / p[i];
    if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t1 - t0 > 1e-6;
}
const segAngle = (a: Pt, b: Pt, c: Pt, d: Pt) => {
  const v1 = Math.atan2(b.y - a.y, b.x - a.x), v2 = Math.atan2(d.y - c.y, d.x - c.x);
  let ang = Math.abs(v1 - v2) * 180 / Math.PI % 180; if (ang > 90) ang = 180 - ang; return ang;
};

// ---------- metrics ----------
export function computeMetrics(d: AppDiagram) {
  const byId = new Map(d.nodes.map(n => [n.id, n]));
  const absCache = new Map<string, Pt>();
  const abs = (n: DNode, seen = new Set<string>()): Pt => {
    if (absCache.has(n.id)) return absCache.get(n.id)!;
    const par = n.parentId ? byId.get(n.parentId) : undefined;
    let p = { x: n.position.x, y: n.position.y };
    if (par && !seen.has(par.id)) { seen.add(n.id); const pp = abs(par, seen); p = { x: p.x + pp.x, y: p.y + pp.y }; }
    absCache.set(n.id, p); return p;
  };
  const box = new Map<string, Box>();
  for (const n of d.nodes) { const p = abs(n), s = nodeSize(n); box.set(n.id, { x: p.x, y: p.y, w: s.w, h: s.h }); }
  const devices = d.nodes.filter(n => n.type === 'device');
  const notes = d.nodes.filter(n => n.type === 'note');
  const groups = d.nodes.filter(n => n.type === 'group');
  const leaves = d.nodes.filter(n => n.type !== 'group');
  const isAncestor = (a: string, b: string) => { // is a an ancestor of b
    for (let c = byId.get(b)?.parentId, i = 0; c && i < 50; c = byId.get(c)?.parentId, i++) if (c === a) return true;
    return false;
  };
  const depthOf = (n: DNode) => { let k = 0; for (let c = n.parentId; c && k < 50; c = byId.get(c)?.parentId) k++; return k; };

  // overlaps between non-group nodes
  const overlapPairs: string[] = []; let nearOverlaps = 0;
  for (let i = 0; i < leaves.length; i++) for (let j = i + 1; j < leaves.length; j++) {
    const a = box.get(leaves[i].id)!, b = box.get(leaves[j].id)!;
    if (boxesIntersect(a, b)) overlapPairs.push(`${leaves[i].id}~${leaves[j].id}`);
    else if (boxesIntersect(inflate(a, 4), inflate(b, 4))) nearOverlaps++; // closer than 8px gap
  }
  // containment
  const containment: string[] = [];
  for (const n of d.nodes) {
    if (!n.parentId) continue;
    const pb = byId.has(n.parentId) ? box.get(n.parentId)! : undefined;
    if (!pb) { containment.push(`${n.id}(missing parent ${n.parentId})`); continue; }
    if (!contains(inflate(pb, -8), box.get(n.id)!)) containment.push(n.id);
  }
  // sibling groups partially overlapping
  const groupOverlaps: string[] = [];
  for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
    const g = groups[i], h = groups[j];
    if ((g.parentId ?? '') !== (h.parentId ?? '')) continue;
    const a = box.get(g.id)!, b = box.get(h.id)!;
    // partial only: full geometric nesting (one inside the other) is not counted
    if (boxesIntersect(a, b) && !contains(a, b) && !contains(b, a)) groupOverlaps.push(`${g.id}~${h.id}`);
  }

  // edge geometry
  const polys = new Map<string, Pt[]>();
  let bendsTotal = 0, bendsMax = 0; const dangling: string[] = [];
  for (const e of d.edges) {
    const sb = box.get(e.source), tb = box.get(e.target);
    let pts: Pt[];
    if (e.data?.points && e.data.points.length >= 2) pts = e.data.points.map(p => ({ x: p.x, y: p.y }));
    else if (!sb || !tb) { dangling.push(e.id); continue; }
    else {
      const sc = centre(sb), tc = centre(tb);
      if (e.data?.path === 'orthogonal' || e.data?.path === 'smooth') {
        const vertical = Math.abs(tc.y - sc.y) >= Math.abs(tc.x - sc.x);
        if (vertical) {
          const a = { x: sc.x, y: sc.y + Math.sign(tc.y - sc.y) * sb.h / 2 }, b = { x: tc.x, y: tc.y - Math.sign(tc.y - sc.y) * tb.h / 2 };
          const my = (a.y + b.y) / 2;
          pts = Math.abs(a.x - b.x) < 1 ? [a, b] : [a, { x: a.x, y: my }, { x: b.x, y: my }, b];
        } else {
          const a = { x: sc.x + Math.sign(tc.x - sc.x) * sb.w / 2, y: sc.y }, b = { x: tc.x - Math.sign(tc.x - sc.x) * tb.w / 2, y: tc.y };
          const mx = (a.x + b.x) / 2;
          pts = Math.abs(a.y - b.y) < 1 ? [a, b] : [a, { x: mx, y: a.y }, { x: mx, y: b.y }, b];
        }
      } else pts = [borderPoint(sb, tc), borderPoint(tb, sc)];
    }
    polys.set(e.id, pts);
    const bends = pts.length - 2; bendsTotal += bends; bendsMax = Math.max(bendsMax, bends);
  }
  const drawn = d.edges.filter(e => polys.has(e.id));

  // edge through non-endpoint device
  const throughNode: string[] = [];
  for (const e of drawn) {
    const pts = polys.get(e.id)!;
    for (const n of devices) {
      if (n.id === e.source || n.id === e.target) continue;
      const r = inflate(box.get(n.id)!, 10);
      if (pts.some((p, i) => i > 0 && segHitsBox(pts[i - 1], p, r))) throughNode.push(`${e.id}>${n.id}`);
    }
  }
  // crossings (pairs sharing an endpoint node are skipped)
  let crossings = 0, minCrossAngle = 90; const perEdge: Record<string, number> = {};
  for (let i = 0; i < drawn.length; i++) for (let j = i + 1; j < drawn.length; j++) {
    const e = drawn[i], f = drawn[j];
    if (e.source === f.source || e.source === f.target || e.target === f.source || e.target === f.target) continue;
    const P = polys.get(e.id)!, Q = polys.get(f.id)!;
    for (let a = 1; a < P.length; a++) for (let b = 1; b < Q.length; b++) {
      if (!segsCross(P[a - 1], P[a], Q[b - 1], Q[b])) continue;
      crossings++; perEdge[e.id] = (perEdge[e.id] ?? 0) + 1; perEdge[f.id] = (perEdge[f.id] ?? 0) + 1;
      minCrossAngle = Math.min(minCrossAngle, segAngle(P[a - 1], P[a], Q[b - 1], Q[b]));
    }
  }

  // bbox over all top-level content (groups include their children)
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of d.nodes) { const b = box.get(n.id)!; x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
  for (const pts of polys.values()) for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  const W = x1 - x0, H = y1 - y0, diag = Math.hypot(W, H) || 1;
  const lens = drawn.map(e => { const p = polys.get(e.id)!; let s = 0; for (let i = 1; i < p.length; i++) s += Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y); return s; });
  const meanLen = lens.length ? lens.reduce((a, b) => a + b, 0) / lens.length : 0;

  // tones
  const tones = new Set<string>();
  for (const n of d.nodes) { const t = (n.data as any)?.tone; if (t) tones.add(t); }
  for (const e of d.edges) if (e.data?.tone) tones.add(e.data.tone);

  // catalog
  const catalog = new Set(ARISTA.map(c => c.model.toUpperCase()));
  const withModel = devices.filter(n => n.type === 'device' && n.data.model);
  const unknownSku = withModel.filter(n => n.type === 'device' && !catalog.has(n.data.model!.trim().toUpperCase())).map(n => `${n.id}:${(n.data as any).model}`);

  // labels at truncation risk
  const longLabels: string[] = [];
  for (const n of devices) if (n.type === 'device') {
    if ((n.data.label ?? '').length > LABEL_MAX) longLabels.push(`node ${n.id}: ${n.data.label}`);
    if ((n.data.sublabel ?? '').length > LABEL_MAX) longLabels.push(`sub ${n.id}: ${n.data.sublabel}`);
  }
  for (const e of d.edges) if ((e.data?.label ?? '').length > LABEL_MAX) longLabels.push(`edge ${e.id}: ${e.data!.label}`);

  const aspect = H ? W / H : 0;
  const bendsMean = drawn.length ? bendsTotal / drawn.length : 0;
  const pen = {
    overlaps: overlapPairs.length * 10,
    containment: containment.length * 5,
    groupOverlaps: Math.min(25, groupOverlaps.length * 5),
    edgeThroughNode: Math.min(30, throughNode.length * 5),
    crossings: Math.min(30, crossings * 2),
    longLabels: Math.min(10, longLabels.length),
    unknownSku: Math.min(20, unknownSku.length * 5),
    deviceBudget: Math.min(20, Math.max(0, devices.length - 25) * 2),
    aspect: aspect < 1.3 || aspect > 2.0 ? 5 : 0,
    bends: bendsMean > 1 ? 5 : 0,
  };
  const lintScore = Math.max(0, 100 - Object.values(pen).reduce((a, b) => a + b, 0));
  const r2 = (x: number) => Math.round(x * 100) / 100;

  return {
    title: d.meta?.title,
    counts: { devices: devices.length, notes: notes.length, groups: groups.length, depthMax: Math.max(0, ...d.nodes.map(depthOf)), edges: d.edges.length, danglingEdges: dangling.length },
    overlaps: overlapPairs.length, nearOverlaps8px: nearOverlaps,
    containment: containment.length, groupOverlaps: groupOverlaps.length,
    edgeThroughNode: throughNode.length,
    crossings, crossingsPerEdge: r2(drawn.length ? crossings / drawn.length : 0), minCrossAngle: crossings ? r2(minCrossAngle) : null,
    bendsTotal, bendsMean: r2(bendsMean), bendsMax,
    meanEdgeLenNorm: r2(meanLen / diag),
    aspect: r2(aspect), bbox: { x: Math.round(x0), y: Math.round(y0), w: Math.round(W), h: Math.round(H) },
    tones: [...tones].sort(), tonesCount: tones.size,
    catalog: { withModel: withModel.length, matched: withModel.length - unknownSku.length, matchRate: withModel.length ? r2((withModel.length - unknownSku.length) / withModel.length) : null },
    unknownSku: unknownSku.length,
    longLabels: longLabels.length,
    lintScore, penalties: pen,
    details: { overlapPairs, containment, groupOverlaps, throughNode, crossingsPerEdge: perEdge, unknownSku, longLabels, danglingEdges: dangling },
  };
}
export type Metrics = ReturnType<typeof computeMetrics>;

// ---------- markdown table ----------
const HEADER = '| name | devices | notes | edges | overlaps | containment | groupOvl | edgeThruNode | crossings | cross/edge | bends | lenNorm | aspect | bbox | tones | catalog | longLabels | lintScore | updated |';
const SEP = '|' + HEADER.split('|').slice(1, -1).map(() => '---').join('|') + '|';
function row(name: string, m: Metrics) {
  const cat = m.catalog.withModel ? `${m.catalog.matched}/${m.catalog.withModel} (${Math.round((m.catalog.matchRate ?? 0) * 100)}%)` : 'n/a';
  return `| ${name} | ${m.counts.devices} | ${m.counts.notes} | ${m.counts.edges} | ${m.overlaps} | ${m.containment} | ${m.groupOverlaps} | ${m.edgeThroughNode} | ${m.crossings} | ${m.crossingsPerEdge} | ${m.bendsTotal} | ${m.meanEdgeLenNorm} | ${m.aspect} | ${m.bbox.w}x${m.bbox.h} | ${m.tonesCount} | ${cat} | ${m.longLabels} | **${m.lintScore}** | ${new Date().toISOString().slice(0, 16).replace('T', ' ')} |`;
}
function upsertMarkdown(file: string, rows: Map<string, string>) {
  const intro = '# Layout metrics\n\nGenerated by `app/scripts/metrics.ts` (weights documented at the top of that file). One row per output name; re-running replaces the row.\n\n';
  const existing = new Map<string, string>();
  if (fs.existsSync(file)) for (const l of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = l.match(/^\|\s*([^|\s]+)\s*\|/);
    if (m && l !== HEADER && !l.startsWith('|---') && m[1] !== 'name') existing.set(m[1], l);
  }
  for (const [k, v] of rows) existing.set(k, v);
  const body = [...existing.keys()].sort().map(k => existing.get(k)!);
  fs.writeFileSync(file, intro + [HEADER, SEP, ...body].join('\n') + '\n');
}

// ---------- CLI ----------
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const names = process.argv.slice(2);
  if (!names.length) { console.error('usage: npx tsx scripts/metrics.ts <outName...>'); process.exit(1); }
  const rows = new Map<string, string>(); const all: Record<string, Metrics> = {};
  for (const n of names) {
    const f = path.join(appDir, 'public/out', `${n}.json`);
    if (!fs.existsSync(f)) { console.error(`missing ${f}`); process.exitCode = 1; continue; }
    const m = computeMetrics(JSON.parse(fs.readFileSync(f, 'utf8')) as AppDiagram);
    all[n] = m; rows.set(n, row(n, m));
  }
  console.log(JSON.stringify(all, null, 1));
  if (rows.size) {
    const md = path.join(appDir, '..', 'runs', 'metrics.md');
    upsertMarkdown(md, rows);
    console.error(`updated ${md}`);
  }
}
