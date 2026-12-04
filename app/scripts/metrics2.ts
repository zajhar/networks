// Usage: npx tsx scripts/metrics2.ts <promptId p1..p4> <outName...>
// Round-2 metrics (metrics v2). Prints JSON to stdout and upserts one row per name in ../runs/r2/metrics2.md.
// `computeMetrics2(doc, promptId)` is exported for orch2 / edit-harness. metrics.ts (v1) is untouched and reused
// for hard-error detection (overlaps, edge-through-node, group overlaps, containment, long labels).
//
// SCORE2 (0..100, clamped at 0) — hard errors + real crossings only; NO device-budget, aspect, bends or SKU penalties:
//   score2 = 100 - 10*overlaps
//                - 5*edgeThroughNode   (cap 30)
//                - 5*groupOverlaps     (cap 25)
//                - 5*containment       (no cap)
//                - 2*crossingsReal     (cap 20)
//                - 2*labelTruncation   (cap 10)      labelTruncation = labels > 22 chars (v1 longLabels)
//   hardErrors = overlaps + edgeThroughNode + groupOverlaps + containment
//   overlaps / groupOverlaps / containment / labelTruncation come straight from v1 computeMetrics.
//   edgeThroughNode is v1's rule (segment hits a non-endpoint device box inflated 10px) with one calibration fix:
//   intended mesh/fan edges (rule (b) below) hitting a device of their own two tier rows, and flow overlays (rule (c)),
//   only count when they enter the real (un-inflated) box — grazing the 10px halo there is unavoidable and not an error.
//   v1's raw count is still reported as hard.edgeThroughNodeV1.
//
// crossingsReal = proper segment crossings between two drawn edges, EXCLUDING
//   (a) pairs sharing an endpoint node (as in v1);
//   (b) intended mesh/fan crossings: both edges are non-flow, same link kind, both endpoints inside the same top-level
//       site group, and both connect the same unordered pair of tier rows of that site (rows = clusters of device
//       centre-y within the site, 30px tolerance). Covers tier-rails `mesh` fans (width 1.25), bus drops (1.5/4/8) and
//       pair==pair 2x2 meshes, and the equivalent fans of other concepts;
//   (c) flow overlays: a flow edge (kind=flow) that runs parallel to an existing link (>=80% of its length within
//       22px of that link's polyline) is a drawing of that link, so ALL its crossings are excluded (crossings with the
//       overlaid link itself, and duplicates of the link's own crossings). Flow edges routed free (no link under
//       them) still count.
//   Legend sample edges (source === target) are ignored.
//
// content: devices, pairs (MLAG/HA peer-links), flows (overlay flow chains), flowHops (flow edges), panels present
//   (bom / risks / day2 / notes / legend by note title), flowCards, bomRows, riskCount.
// coverage: requirement checklist from scripts/coverage.json for the prompt, matched over ALL visible text
//   (device label/sublabel/model/badges, group label/caption, note title/lines/table, text nodes, edge labels,
//   meta.title; NOT meta.notes = compiler lints/plan). Item fields (all given criteria must pass):
//     anyOf: [regex]  at least one matches        allOf: [regex]  every one matches
//     minDistinct: N  anyOf must yield >= N distinct matched strings (e.g. "Region 1", "Region 2")
//     panel: 'bom'|'risks'|'day2'|'notes'|'legend'   that panel exists
//     flow: { title?, from?, to? }   some flow chain whose card title matches `title`, OR whose first hop label
//                                    matches `from` and last hop label matches `to` (regexes, case-insensitive)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppDiagram, DNode, DEdge } from '../src/harness/types';
import { computeMetrics } from './metrics';

type Box = { x: number; y: number; w: number; h: number };
type Pt = { x: number; y: number };
const DEVICE = { w: 150, h: 64 };
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---------- geometry (mirrors metrics.ts; duplicated because v1 does not export polylines) ----------
function nodeSizeLite(n: DNode): { w: number; h: number } {
  if (n.type === 'device') return { w: n.data.width ?? n.width ?? DEVICE.w, h: n.data.height ?? n.height ?? DEVICE.h };
  if (n.type === 'group') return { w: n.width ?? 0, h: n.height ?? 0 };
  return { w: (n as any).width ?? 320, h: (n as any).height ?? 100 }; // notes/text never endpoints of fans; rough is fine
}
const centre = (b: Box): Pt => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
function borderPoint(b: Box, toward: Pt): Pt {
  const c = centre(b), dx = toward.x - c.x, dy = toward.y - c.y;
  if (dx === 0 && dy === 0) return c;
  const s = Math.min((b.w / 2) / Math.abs(dx || 1e-9), (b.h / 2) / Math.abs(dy || 1e-9));
  return { x: c.x + dx * s, y: c.y + dy * s };
}
const crossP = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
function segsCross(p1: Pt, p2: Pt, p3: Pt, p4: Pt): boolean {
  const d1 = crossP(p3, p4, p1), d2 = crossP(p3, p4, p2), d3 = crossP(p1, p2, p3), d4 = crossP(p1, p2, p4);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}
function segHitsBox(a: Pt, b: Pt, r: Box): boolean {
  let t0 = 0, t1 = 1; const dx = b.x - a.x, dy = b.y - a.y;
  const p = [-dx, dx, -dy, dy], q = [a.x - r.x, r.x + r.w - a.x, a.y - r.y, r.y + r.h - a.y];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) { if (q[i] < 0) return false; continue; }
    const t = q[i] / p[i];
    if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t1 - t0 > 1e-6;
}
const inflate = (b: Box, d: number): Box => ({ x: b.x - d, y: b.y - d, w: b.w + 2 * d, h: b.h + 2 * d });
function distPtSeg(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
const distPtPoly = (p: Pt, poly: Pt[]) => { let m = Infinity; for (let i = 1; i < poly.length; i++) m = Math.min(m, distPtSeg(p, poly[i - 1], poly[i])); return m; };
function samplePoly(poly: Pt[], step = 10): Pt[] {
  const out: Pt[] = [];
  for (let i = 1; i < poly.length; i++) {
    const a = poly[i - 1], b = poly[i], L = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.ceil(L / step));
    for (let k = 0; k < n; k++) out.push({ x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n });
  }
  if (poly.length) out.push(poly[poly.length - 1]);
  return out;
}

function geometry(d: AppDiagram) {
  const byId = new Map(d.nodes.map(n => [n.id, n]));
  const absCache = new Map<string, Pt>();
  const abs = (n: DNode, depth = 0): Pt => {
    if (absCache.has(n.id)) return absCache.get(n.id)!;
    const par = n.parentId ? byId.get(n.parentId) : undefined;
    let p = { x: n.position.x, y: n.position.y };
    if (par && depth < 50) { const pp = abs(par, depth + 1); p = { x: p.x + pp.x, y: p.y + pp.y }; }
    absCache.set(n.id, p); return p;
  };
  const box = new Map<string, Box>();
  for (const n of d.nodes) { const p = abs(n), s = nodeSizeLite(n); box.set(n.id, { x: p.x, y: p.y, w: s.w, h: s.h }); }
  const polys = new Map<string, Pt[]>();
  for (const e of d.edges) {
    const sb = box.get(e.source), tb = box.get(e.target);
    let pts: Pt[];
    if (e.data?.points && e.data.points.length >= 2) pts = e.data.points.map(p => ({ x: p.x, y: p.y }));
    else if (!sb || !tb) continue;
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
  }
  const topSite = (id: string): string => {
    let n = byId.get(id), k = 0;
    while (n?.parentId && byId.has(n.parentId) && k++ < 50) n = byId.get(n.parentId);
    return n && n.id !== id ? n.id : '';
  };
  return { byId, box, polys, topSite };
}

// ---------- labels ----------
export function nodeLabel(n: DNode | undefined): string {
  if (!n) return '?';
  const d: any = n.data ?? {};
  return String(d.label ?? d.title ?? d.text ?? n.id);
}
export function makeLabeler(doc: AppDiagram) {
  const byId = new Map(doc.nodes.map(n => [n.id, n]));
  const edgeById = new Map(doc.edges.map(e => [e.id, e]));
  const node = (id: string) => { const n = byId.get(id); return n ? `"${nodeLabel(n)}"${n.parentId && byId.get(n.parentId) ? ` in "${nodeLabel(byId.get(n.parentId))}"` : ''}` : `"${id}"`; };
  const edge = (id: string) => {
    const e = edgeById.get(id); if (!e) return id;
    const k = e.data?.kind ?? 'link';
    return `${k}${e.data?.label ? ` "${e.data.label}"` : ''} ${node(e.source)} -> ${node(e.target)}`;
  };
  return { node, edge, byId, edgeById };
}

// ---------- crossings v2 ----------
export function crossingsV2(d: AppDiagram) {
  const { byId, box, polys, topSite } = geometry(d);
  const drawn = d.edges.filter(e => polys.has(e.id) && e.source !== e.target);
  // tier rows per site: cluster device centre-y
  const rowOf = new Map<string, string>();
  const bySite = new Map<string, { id: string; y: number }[]>();
  for (const n of d.nodes) if (n.type === 'device') {
    const s = topSite(n.id); const b = box.get(n.id)!;
    if (!bySite.has(s)) bySite.set(s, []); bySite.get(s)!.push({ id: n.id, y: b.y + b.h / 2 });
  }
  for (const [s, arr] of bySite) {
    arr.sort((a, b) => a.y - b.y); let k = 0, last = -Infinity;
    for (const a of arr) { if (a.y - last > 30) k++; last = a.y; rowOf.set(a.id, `${s}#${k}`); }
  }
  const fanKey = (e: DEdge): string | null => {
    if (e.data?.kind === 'flow') return null;
    const s = topSite(e.source), t = topSite(e.target);
    if (!s || s !== t) return null;
    const ra = rowOf.get(e.source), rb = rowOf.get(e.target);
    if (!ra || !rb || ra === rb) return null;
    return `${e.data?.kind ?? 'physical'}|${[ra, rb].sort().join('|')}`;
  };
  // flow edges that overlay an existing link (computed before through-node)
  const overlays = new Map<string, string>(); // flowEdgeId -> overlaid link id
  const links = drawn.filter(e => e.data?.kind !== 'flow');
  for (const f of drawn.filter(e => e.data?.kind === 'flow')) {
    const S = samplePoly(polys.get(f.id)!);
    const cands = [...links].sort((a, b) => {
      const sa = (a.source === f.source && a.target === f.target) || (a.source === f.target && a.target === f.source) ? 0 : 1;
      const sb = (b.source === f.source && b.target === f.target) || (b.source === f.target && b.target === f.source) ? 0 : 1;
      return sa - sb;
    });
    for (const l of cands) {
      const P = polys.get(l.id)!; const near = S.filter(p => distPtPoly(p, P) <= 22).length;
      if (near >= 0.8 * S.length) { overlays.set(f.id, l.id); break; }
    }
  }
  // edge through non-endpoint device (v2): like v1 (device box inflated 10px), except that intended mesh/fan edges
  // hitting a device in one of their own two tier rows, and flow overlays, are tested against the un-inflated box
  // (a fan edge leaving spine 1 diagonally always grazes spine 2's 10px halo; that is not an error).
  const devs = d.nodes.filter(n => n.type === 'device');
  const throughNode: string[] = []; let throughGraze = 0;
  for (const e of drawn) {
    const pts = polys.get(e.id)!; const fk = fanKey(e); const ov = overlays.has(e.id);
    const rows = fk ? [rowOf.get(e.source), rowOf.get(e.target)] : [];
    for (const n of devs) {
      if (n.id === e.source || n.id === e.target) continue;
      const b = box.get(n.id)!;
      const hit = (r: Box) => pts.some((p, i) => i > 0 && segHitsBox(pts[i - 1], p, r));
      if (!hit(inflate(b, 10))) continue;
      const lenient = ov || (fk && rows.includes(rowOf.get(n.id)));
      if (lenient && !hit(b)) { throughGraze++; continue; }
      throughNode.push(`${e.id}>${n.id}`);
    }
  }
  let raw = 0, mesh = 0, flow = 0; const real: { a: string; b: string }[] = [];
  for (let i = 0; i < drawn.length; i++) for (let j = i + 1; j < drawn.length; j++) {
    const e = drawn[i], f = drawn[j];
    if (e.source === f.source || e.source === f.target || e.target === f.source || e.target === f.target) continue;
    const P = polys.get(e.id)!, Q = polys.get(f.id)!;
    let c = 0;
    for (let a = 1; a < P.length; a++) for (let b = 1; b < Q.length; b++) if (segsCross(P[a - 1], P[a], Q[b - 1], Q[b])) c++;
    if (!c) continue;
    raw += c;
    if (overlays.has(e.id) || overlays.has(f.id)) { flow += c; continue; }
    const ka = fanKey(e), kb = fanKey(f);
    if (ka && ka === kb) { mesh += c; continue; }
    for (let k = 0; k < c; k++) real.push({ a: e.id, b: f.id });
  }
  void byId;
  return { raw, meshExcluded: mesh, flowExcluded: flow, real: real.length, pairs: real, flowOverlays: overlays.size, throughNode, throughGraze };
}

// ---------- content ----------
export const PANEL_RE: Record<string, RegExp> = {
  bom: /\bbom\b|bill of materials/i, risks: /risk/i, day2: /day[\s-]?2|operations/i, legend: /legend/i, notes: /notes|design|routing|resilien/i,
};
export function panelKind(title: string): string | null {
  for (const k of ['legend', 'bom', 'risks', 'day2', 'notes']) if (PANEL_RE[k].test(title)) return k;
  if (/^flow/i.test(title)) return 'flow';
  return null;
}
export function content(d: AppDiagram) {
  const byId = new Map(d.nodes.map(n => [n.id, n]));
  const devices = d.nodes.filter(n => n.type === 'device');
  const notes = d.nodes.filter(n => n.type === 'note');
  const pairs = d.edges.filter(e => e.data?.kind === 'lag' && byId.get(e.source)?.type === 'device' && byId.get(e.target)?.type === 'device'
    && byId.get(e.source)!.parentId === byId.get(e.target)!.parentId && /\b(MLAG|HA|peer)\b/i.test(e.data?.label ?? '')).length;
  // flow chains: split at step===1 when steps exist, else connected chains
  const fe = d.edges.filter(e => e.data?.kind === 'flow' && e.source !== e.target);
  const chains: DEdge[][] = [];
  if (fe.some(e => e.data?.step != null)) {
    for (const e of fe) { if (e.data?.step === 1 || !chains.length) chains.push([]); chains[chains.length - 1].push(e); }
  } else {
    const used = new Set<string>();
    for (const e of fe) {
      if (used.has(e.id)) continue;
      if (fe.some(x => x.target === e.source && !used.has(x.id) && x.id !== e.id)) continue; // not a chain head
      const ch = [e]; used.add(e.id);
      for (let cur = e; ;) { const nx = fe.find(x => !used.has(x.id) && x.source === cur.target); if (!nx) break; ch.push(nx); used.add(nx.id); cur = nx; }
      chains.push(ch);
    }
    for (const e of fe) if (!used.has(e.id)) { chains.push([e]); used.add(e.id); }
  }
  const flowTitles = notes.map(n => (n as any).data.title ?? '').filter((t: string) => /^flow/i.test(t));
  const flowList = chains.map((ch, i) => ({
    title: flowTitles[i] ?? `flow#${i + 1}`,
    hops: [nodeLabel(byId.get(ch[0].source)), ...ch.map(e => nodeLabel(byId.get(e.target)))],
  }));
  const panels: Record<string, boolean> = { bom: false, risks: false, day2: false, notes: false, legend: false };
  let bomRows = 0, riskCount = 0;
  for (const n of notes) {
    const nd: any = n.data; const k = panelKind(nd.title ?? '');
    if (!k || k === 'flow') continue;
    panels[k] = true;
    if (k === 'bom') bomRows += nd.table?.rows?.length ?? (nd.lines?.length ?? 0);
    if (k === 'risks') riskCount += nd.table?.rows?.length ?? (nd.lines?.length ?? 0);
  }
  return {
    devices: devices.length, pairs, flows: chains.length, flowHops: fe.length, flowCards: flowTitles.length,
    panels, bomRows, riskCount,
    deviceLabels: [...new Set(devices.map(n => nodeLabel(n)))].sort(),
    flowList,
    panelList: Object.entries(panels).filter(([, v]) => v).map(([k]) => k),
  };
}

// ---------- coverage ----------
type CovItem = { id: string; label: string; anyOf?: string[]; allOf?: string[]; minDistinct?: number; panel?: string; flow?: { title?: string; from?: string; to?: string } };
let COV: Record<string, CovItem[]> | undefined;
export function coverageItems(promptId: string): CovItem[] {
  COV ??= JSON.parse(fs.readFileSync(path.join(APP_DIR, 'scripts/coverage.json'), 'utf8'));
  const items = COV![promptId];
  if (!items) throw new Error(`no coverage checklist for prompt "${promptId}" in scripts/coverage.json`);
  return items;
}
export function allText(d: AppDiagram): string {
  const out: string[] = [d.meta?.title ?? ''];
  for (const n of d.nodes) {
    const x: any = n.data ?? {};
    for (const k of ['label', 'sublabel', 'model', 'title', 'text', 'caption']) if (x[k]) out.push(String(x[k]));
    for (const b of x.badges ?? []) out.push(String(b));
    for (const l of x.lines ?? []) out.push(String(l));
    if (x.table) { out.push(x.table.columns.join(' | ')); for (const r of x.table.rows) out.push(r.join(' | ')); }
  }
  for (const e of d.edges) if (e.data?.label) out.push(e.data.label);
  return out.join('\n');
}
export function coverage(d: AppDiagram, promptId: string, c = content(d)) {
  const text = allText(d);
  const items = coverageItems(promptId);
  const res = items.map(it => {
    let ok = true;
    if (it.anyOf) {
      const res = it.anyOf.map(r => new RegExp(r, 'gi'));
      if (it.minDistinct) {
        const seen = new Set<string>();
        for (const re of res) for (const m of text.matchAll(re)) seen.add(m[0].toLowerCase().replace(/\s+/g, ' ').trim());
        ok &&= seen.size >= it.minDistinct;
      } else ok &&= res.some(re => re.test(text));
    }
    if (it.allOf) ok &&= it.allOf.every(r => new RegExp(r, 'i').test(text));
    if (it.panel) ok &&= !!(c.panels as any)[it.panel];
    if (it.flow) {
      const t = it.flow.title ? new RegExp(it.flow.title, 'i') : null, f = it.flow.from ? new RegExp(it.flow.from, 'i') : null, to = it.flow.to ? new RegExp(it.flow.to, 'i') : null;
      ok &&= c.flowList.some(fl => (t && t.test(fl.title)) || (!!(f || to) && (!f || f.test(fl.hops[0])) && (!to || to.test(fl.hops[fl.hops.length - 1]))));
    }
    return { id: it.id, ok };
  });
  const matched = res.filter(r => r.ok).length;
  return { matched, total: res.length, rate: Math.round(matched / Math.max(1, res.length) * 100) / 100, missing: res.filter(r => !r.ok).map(r => r.id) };
}

// ---------- main ----------
export function computeMetrics2(doc: AppDiagram, promptId?: string) {
  const v1 = computeMetrics(doc);
  const cx = crossingsV2(doc);
  const c = content(doc);
  const cov = promptId ? coverage(doc, promptId, c) : null;
  const pen = {
    overlaps: 10 * v1.overlaps,
    edgeThroughNode: Math.min(30, 5 * cx.throughNode.length),
    groupOverlaps: Math.min(25, 5 * v1.groupOverlaps),
    containment: 5 * v1.containment,
    crossingsReal: Math.min(20, 2 * cx.real),
    labelTruncation: Math.min(10, 2 * v1.longLabels),
  };
  const score2 = Math.max(0, 100 - Object.values(pen).reduce((a, b) => a + b, 0));
  const { deviceLabels, flowList, panelList, ...counts } = c;
  return {
    title: doc.meta?.title,
    score2, lintV1: v1.lintScore,
    hardErrors: v1.overlaps + cx.throughNode.length + v1.groupOverlaps + v1.containment,
    hard: { overlaps: v1.overlaps, edgeThroughNode: cx.throughNode.length, edgeThroughNodeV1: v1.edgeThroughNode, grazesIgnored: cx.throughGraze, groupOverlaps: v1.groupOverlaps, containment: v1.containment },
    crossings: { raw: cx.raw, meshExcluded: cx.meshExcluded, flowExcluded: cx.flowExcluded, real: cx.real, flowOverlayEdges: cx.flowOverlays },
    crossingsReal: cx.real,
    labelTruncation: v1.longLabels,
    penalties: pen,
    content: counts,
    coverage: cov,
    details: {
      overlapPairs: v1.details.overlapPairs, throughNode: cx.throughNode, groupOverlaps: v1.details.groupOverlaps,
      containment: v1.details.containment, crossingPairs: cx.pairs, longLabels: v1.details.longLabels,
      deviceLabels, flowList, panelList,
    },
  };
}
export type Metrics2 = ReturnType<typeof computeMetrics2>;

// Human-readable issue list (labels instead of ids) — used by orch2.
export function describeIssues(doc: AppDiagram, m: Metrics2) {
  const L = makeLabeler(doc);
  const hard: string[] = [];
  for (const p of m.details.overlapPairs) { const [a, b] = p.split('~'); hard.push(`OVERLAP: ${L.node(a)} overlaps ${L.node(b)}`); }
  for (const p of m.details.throughNode) { const i = p.lastIndexOf('>'); hard.push(`EDGE THROUGH NODE: ${L.edge(p.slice(0, i))} passes through ${L.node(p.slice(i + 1))}`); }
  for (const p of m.details.groupOverlaps) { const [a, b] = p.split('~'); hard.push(`GROUP OVERLAP: ${L.node(a)} overlaps ${L.node(b)}`); }
  for (const p of m.details.containment) hard.push(`OUTSIDE PARENT: ${p.includes('(') ? p : L.node(p)} sticks out of its group`);
  const crossings = m.details.crossingPairs.map(p => `CROSSING: ${L.edge(p.a)}  X  ${L.edge(p.b)}`);
  return { hard, crossings };
}

// ---------- markdown ----------
const HEADER = '| name | prompt | score2 | hardErr | ovl | thru | grpOvl | contain | xReal | xRaw | xMesh | xFlow | longLbl | devices | pairs | flows | hops | panels | bomRows | risks | coverage | missing | lintV1 | updated |';
const SEP = '|' + HEADER.split('|').slice(1, -1).map(() => '---').join('|') + '|';
function row(name: string, pid: string, m: Metrics2) {
  const c = m.content; const cov = m.coverage;
  return `| ${name} | ${pid} | **${m.score2}** | ${m.hardErrors} | ${m.hard.overlaps} | ${m.hard.edgeThroughNode} | ${m.hard.groupOverlaps} | ${m.hard.containment} | ${m.crossings.real} | ${m.crossings.raw} | ${m.crossings.meshExcluded} | ${m.crossings.flowExcluded} | ${m.labelTruncation} | ${c.devices} | ${c.pairs} | ${c.flows} | ${c.flowHops} | ${m.details.panelList.join(',')} | ${c.bomRows} | ${c.riskCount} | ${cov ? `${cov.matched}/${cov.total}` : 'n/a'} | ${cov?.missing.join(', ') ?? ''} | ${m.lintV1} | ${new Date().toISOString().slice(0, 16).replace('T', ' ')} |`;
}
export function upsertMetrics2(rows: Map<string, string>) {
  const file = path.join(APP_DIR, '..', 'runs', 'r2', 'metrics2.md');
  const intro = '# Metrics v2 (round 2)\n\nGenerated by `app/scripts/metrics2.ts` (formula documented at the top of that file). score2 = hard errors + real crossings + label truncation only. One row per output name; re-running replaces the row.\n\n';
  const existing = new Map<string, string>();
  if (fs.existsSync(file)) for (const l of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = l.match(/^\|\s*([^|\s]+)\s*\|/);
    if (m && l !== HEADER && !l.startsWith('|---') && m[1] !== 'name') existing.set(m[1], l);
  }
  for (const [k, v] of rows) existing.set(k, v);
  const body = [...existing.keys()].sort().map(k => existing.get(k)!);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, intro + [HEADER, SEP, ...body].join('\n') + '\n');
  return file;
}
export function metricsRow(name: string, pid: string, m: Metrics2) { return row(name, pid, m); }

// ---------- CLI ----------
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [pid, ...names] = process.argv.slice(2);
  if (!pid || !names.length) { console.error('usage: npx tsx scripts/metrics2.ts <promptId> <outName...>'); process.exit(1); }
  const rows = new Map<string, string>(); const all: Record<string, Metrics2> = {};
  for (const n of names) {
    const f = path.join(APP_DIR, 'public/out', `${n}.json`);
    if (!fs.existsSync(f)) { console.error(`missing ${f}`); process.exitCode = 1; continue; }
    const m = computeMetrics2(JSON.parse(fs.readFileSync(f, 'utf8')) as AppDiagram, pid);
    all[n] = m; rows.set(n, row(n, pid, m));
  }
  console.log(JSON.stringify(all, null, 1));
  if (rows.size) console.error(`updated ${upsertMetrics2(rows)}`);
}
