// Concept A — AREA MAP compiler: IR text -> AppDiagram. Deterministic; never throws on bad IR.
import type { AppDiagram, DNode, DEdge, LinkKind, LinkData, NoteData, Tone } from '../../harness/types';
import { parse, type Doc, type AreaDecl } from './parse';
import { place, alignAcross, snap, MARGIN, GX, GY, type Box, type Pt, type Placed } from './layout';
import { buildBom, buildRisks, buildFlow, buildNotes, buildLegend, estimateNoteH } from './panels';
import { axisStraight, orthoRoute, borderPt, center, clear, contains, inflate, spreadPorts, assignLanes, offsetPolyline, placeLabel, segHits, boxesHit, simplify } from './route';

type R = { id: string; sId: string; tId: string; sBox: Box; tBox: Box; pts: Pt[]; ortho: boolean; key: string; data: LinkData; mesh: boolean; flow?: boolean };

const SPEED_W: Record<string, number> = { '1G': 1, '10G': 1.5, '25G': 1.5, '40G': 2, '100G': 2, '200G': 2.5, '400G': 3, '800G': 4 };
const PANEL_W: Record<string, number> = { bom: 400, risks: 380, flow: 360, notes: 320, legend: 260 };

export async function compile(irText: string): Promise<AppDiagram> {
  const doc = parse(irText); const rep = doc.repairs; const lints: string[] = [];
  const nodes: DNode[] = []; const edges: DEdge[] = [];

  // ---- risk badges (before measuring, they affect size) ----
  doc.risks.forEach((r, i) => {
    for (const id of r.on) { const n = doc.nodes.get(id); if (n) n.badges.unshift(`⚠${i + 1}`); else if (doc.areas.has(id)) { const a = doc.areas.get(id)!; a.caption = `${a.caption ? a.caption + ' ' : ''}⚠${i + 1}`; } else rep.push(`RISK_ANCHOR ${r.id} on=${id} unknown`); }
  });
  for (const n of doc.nodes.values()) if (n.count && n.count > 1) n.badges.unshift(`×${n.count}`);

  // ---- panels ----
  const panelData = (a: AreaDecl): NoteData => {
    const [kind, arg] = (a.panel ?? '').split(':');
    if (kind === 'bom') return buildBom(doc);
    if (kind === 'risks') return buildRisks(doc);
    if (kind === 'flow') return buildFlow(doc, arg);
    if (kind === 'notes') return buildNotes(doc);
    if (kind === 'legend') return legendData;
    rep.push(`PANEL_UNKNOWN ${a.id} panel=${a.panel} -> notes`); return buildNotes(doc);
  };
  if (doc.notes.length && ![...doc.areas.values()].some(a => a.panel === 'notes')) {
    const host = [...doc.areas.values()].find(a => a.panel === 'risks') ?? [...doc.areas.values()].find(a => a.panel?.startsWith('flow'));
    if (host) rep.push(`NOTES_DOCK ${doc.notes.length} note(s) appended to panel ${host.id}`);
  }
  // legend content depends on encodings used; predict from IR
  const kindsUsed = new Set<LinkKind>(doc.edges.map(e => e.kind)); if (doc.flows.length) kindsUsed.add('flow');
  const extras: string[] = [];
  if (doc.risks.length) extras.push('⚠n  risk anchor (see risks panel)');
  if ([...doc.nodes.values()].some(n => n.count && n.count > 1)) extras.push('×N  representative of N devices');
  if ([...doc.nodes.values()].some(n => n.cat?.buffer === 'deep')) extras.push('VOQ  deep-buffer R-series');
  const kindList = (['physical', 'lag', 'peering', 'wan', 'overlay', 'replication', 'mgmt', 'flow'] as LinkKind[]).filter(k => kindsUsed.has(k));
  const legendData = buildLegend(kindList, extras);
  const legendSize = { w: PANEL_W.legend, h: estimateNoteH(legendData, PANEL_W.legend) };
  const notesHost = doc.notes.length && ![...doc.areas.values()].some(a => a.panel === 'notes') ? ([...doc.areas.values()].find(a => a.panel === 'risks') ?? [...doc.areas.values()].find(a => a.panel?.startsWith('flow'))) : undefined;
  const fullPanel = (a: AreaDecl) => { const d = panelData(a); if (a === notesHost) d.lines = [...(d.lines ?? []), ...doc.notes.map(n => `Note: ${n.text}`)]; return d; };
  const panelSize = (a: AreaDecl) => { const k = (a.panel ?? '').split(':')[0]; const w = PANEL_W[k] ?? 320; return { w, h: estimateNoteH(fullPanel(a), w) }; };

  const P = place(doc, panelSize, legendSize, rep);

  // ---- expand edges ----
  const devicesIn = (aid: string): string[] => [...doc.nodes.values()].filter(n => n.area === aid).map(n => n.id).concat(...[...doc.areas.values()].filter(a => a.parent === aid).map(a => devicesIn(a.id)));
  const resolveEnd = (name: string, forMesh: boolean): { ids: string[]; area?: string } | null => {
    if (doc.nodes.has(name)) return { ids: [name] };
    if (doc.areas.has(name) && !doc.areas.get(name)!.panel) { const ids = devicesIn(name); return ids.length ? (forMesh ? { ids } : { ids: [ids[0]], area: name }) : null; }
    return null;
  };
  type Want = { sId: string; tId: string; sBox: Box; tBox: Box; data: LinkData; mesh: boolean; mg?: number };
  const meshGroups: { aIds: string[]; bIds: string[]; aArea?: string; bArea?: string; base: LinkData; line: number; n: number }[] = [];
  const wants: Want[] = [];
  const adj = new Map<string, Set<string>>();
  const link = (a: string, b: string) => { (adj.get(a) ?? adj.set(a, new Set()).get(a)!).add(b); (adj.get(b) ?? adj.set(b, new Set()).get(b)!).add(a); };
  for (const e of doc.edges) {
    const A = e.a.map(x => [x, resolveEnd(x, e.mesh)] as const), B = e.b.map(x => [x, resolveEnd(x, e.mesh)] as const);
    const bad = [...A, ...B].filter(([, r]) => !r).map(([x]) => x);
    if (bad.length) rep.push(`EDGE_ENDPOINT L${e.line} unknown ${bad.join(',')} dropped`);
    const As = A.filter(([, r]) => r).map(([, r]) => r!), Bs = B.filter(([, r]) => r).map(([, r]) => r!);
    if (!As.length || !Bs.length) continue;
    const base: LinkData = { kind: e.kind, label: e.label ?? e.speed, dashed: e.dashed || undefined };
    if (e.speed && SPEED_W[e.speed.toUpperCase()]) base.width = SPEED_W[e.speed.toUpperCase()];
    if (e.emphasis) base.width = (base.width ?? 2) + 1.5;
    if (e.mesh) {
      const aIds = As.flatMap(r => r.ids), bIds = Bs.flatMap(r => r.ids);
      const pairs: [string, string][] = []; for (const a of aIds) for (const b of bIds) if (a !== b) pairs.push([a, b]);
      const mg = meshGroups.push({ aIds, bIds, aArea: e.a.length === 1 && doc.areas.has(e.a[0]) ? e.a[0] : undefined, bArea: e.b.length === 1 && doc.areas.has(e.b[0]) ? e.b[0] : undefined, base, line: e.line, n: pairs.length }) - 1;
      for (const [a, b] of pairs) link(a, b);
      if (pairs.length <= 16) pairs.forEach(([a, b], i) => wants.push({ sId: a, tId: b, sBox: P.nodeBox.get(a)!, tBox: P.nodeBox.get(b)!, data: { ...base, label: i === 0 ? base.label : undefined }, mesh: true, mg }));
      else wants.push({ sId: aIds[0], tId: bIds[0], sBox: P.nodeBox.get(aIds[0])!, tBox: P.nodeBox.get(bIds[0])!, data: base, mesh: false, mg });
    } else {
      const pairs: [typeof As[0], typeof Bs[0]][] = []; for (const a of As) for (const b of Bs) pairs.push([a, b]);
      if (pairs.length > 16) rep.push(`LINK_FANOUT L${e.line} ${pairs.length} pairs capped at 16`);
      pairs.slice(0, 16).forEach(([a, b], i) => {
        if (a.ids[0] === b.ids[0] && !a.area && !b.area) return;
        wants.push({ sId: a.ids[0], tId: b.ids[0], sBox: a.area ? P.areaBox.get(a.area)! : P.nodeBox.get(a.ids[0])!, tBox: b.area ? P.areaBox.get(b.area)! : P.nodeBox.get(b.ids[0])!, data: { ...base, label: i === 0 ? base.label : undefined }, mesh: false });
        if (!a.area && !b.area) link(a.ids[0], b.ids[0]);
      });
    }
  }

  alignAcross(doc, P, adj, rep);

  // ---- obstacles & routing ----
  const ancestors = (aid: string | undefined): string[] => { const out: string[] = []; let a = aid; while (a) { out.push(a); a = doc.areas.get(a)?.parent; } return out; };
  const areaOfBox = (b: Box) => [...P.areaBox.entries()].filter(([, ab]) => contains(ab, b)).map(([id]) => id);
  const topOf = (aid: string) => ancestors(aid).pop()!;
  const legendBoxFinal: Box | undefined = P.legendBox ?? (() => { const la = [...doc.areas.values()].find(a => a.panel === 'legend'); return la ? P.areaBox.get(la.id) : undefined; })();
  const panelBoxes = [...doc.areas.values()].filter(a => a.panel && P.areaBox.has(a.id)).map(a => P.areaBox.get(a.id)!);
  if (P.legendBox) panelBoxes.push(P.legendBox);
  const { colX, colW, rowY, rowH } = P.grid;
  const gutX = [MARGIN / 2, ...colX.slice(0, -1).map((x, c) => x + colW[c] + GX / 2), colX[colX.length - 1] + colW[colW.length - 1] + MARGIN / 2];
  const gutY = [rowY[0] - GY / 2, ...rowY.slice(0, -1).map((y, r) => y + rowH[r] + GY / 2), rowY[rowY.length - 1] + rowH[rowH.length - 1] + GY / 2];
  const routes: R[] = [];
  let eid = 0;
  const routeOne = (w: Want, key: string, preferOrtho = false, straightOnly = false): { pts: Pt[]; ortho: boolean } | null => {
    const sAreas = areaOfBox(w.sBox), tAreas = areaOfBox(w.tBox);
    const keep = new Set([...sAreas, ...tAreas]);
    const areaObs = [...P.areaBox.entries()].filter(([id, b]) => !keep.has(id) && !doc.areas.get(id)!.panel && !contains(b, w.sBox) && !contains(b, w.tBox) && !contains(w.sBox, b) && !contains(w.tBox, b)).map(([, b]) => inflate(b, 8));
    const devObs = [...P.nodeBox.entries()].filter(([id, b]) => id !== w.sId && id !== w.tId && !contains(w.sBox, b) && !contains(w.tBox, b)).map(([, b]) => inflate(b, 10));
    const obs = [...areaObs, ...devObs, ...panelBoxes.map(b => inflate(b, 8))];
    const sc0 = center(w.sBox), tc0 = center(w.tBox);
    const st = w.mesh && Math.abs(sc0.x - tc0.x) > 8 && Math.abs(sc0.y - tc0.y) > 8 ? null : axisStraight(w.sBox, w.tBox, obs);
    if (st) return { pts: st, ortho: false };
    const sc = center(w.sBox), tc = center(w.tBox);
    // straight candidate: facing-side centres when boxes are separated on an axis (vendor fan), else centre ray
    const S = w.sBox, T = w.tBox; let a: Pt, b: Pt;
    if (S.y + S.h <= T.y || T.y + T.h <= S.y) { const dn = S.y < T.y; a = { x: sc.x, y: dn ? S.y + S.h : S.y }; b = { x: tc.x, y: dn ? T.y : T.y + T.h }; }
    else if (S.x + S.w <= T.x || T.x + T.w <= S.x) { const rt = S.x < T.x; a = { x: rt ? S.x + S.w : S.x, y: sc.y }; b = { x: rt ? T.x : T.x + T.w, y: tc.y }; }
    else { a = borderPt(S, tc); b = borderPt(T, sc); }
    const sTop = sAreas.length ? topOf(sAreas[sAreas.length - 1]) : '', tTop = tAreas.length ? topOf(tAreas[tAreas.length - 1]) : '';
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const obsThin = [...areaObs, ...[...P.nodeBox.entries()].filter(([id, bx]) => id !== w.sId && id !== w.tId && !contains(w.sBox, bx) && !contains(w.tBox, bx)).map(([, bx]) => inflate(bx, 6)), ...panelBoxes];
    if (!preferOrtho && (w.mesh || (sTop && sTop === tTop) || len <= 360) && clear(a, b, obsThin)) return { pts: [a, b], ortho: false };
    if (straightOnly) return null;
    // local lines: around devices in the involved top-level areas
    const xl = [...gutX], yl = [...gutY];
    for (const [id, bx] of P.nodeBox) { const ar = doc.nodes.get(id)!.area; const t = topOf(ar); if (t === sTop || t === tTop) { xl.push(bx.x - 20, bx.x + bx.w + 20); yl.push(bx.y - 24, bx.y + bx.h + 24); } }
    for (const id of [...sAreas, ...tAreas]) { const ab = P.areaBox.get(id)!; xl.push(ab.x - 16, ab.x + ab.w + 16); yl.push(ab.y - 16, ab.y + ab.h + 16); }
    const o = orthoRoute(w.sBox, w.tBox, obs, xl, yl);
    if (o) return { pts: o, ortho: true };
    rep.push(`EDGE_UNROUTED ${key} ${w.sId}->${w.tId} straight fallback`);
    return { pts: [a, b], ortho: false };
  };
  const commonArea = (ids: string[]) => { const as = new Set(ids.map(id => doc.nodes.get(id)!.area)); return as.size === 1 ? [...as][0] : undefined; };
  const bundleWant = (g0: typeof meshGroups[0]): Want => { const g = { ...g0, aArea: g0.aArea ?? commonArea(g0.aIds), bArea: g0.bArea ?? commonArea(g0.bIds) }; return {
    sId: g.aIds[0], tId: g.bIds[0], sBox: g.aArea ? P.areaBox.get(g.aArea)! : hull(g.aIds.map(id => P.nodeBox.get(id)!)), tBox: g.bArea ? P.areaBox.get(g.bArea)! : hull(g.bIds.map(id => P.nodeBox.get(id)!)),
    data: { ...g.base, width: 6, label: `full mesh ${g.aIds.length}×${g.bIds.length}${g.base.label ? ' · ' + g.base.label : ''}` }, mesh: false }; };
  const finalWants: Want[] = []; const doneMg = new Set<number>();
  for (const w of wants) {
    if (w.mg === undefined) { finalWants.push(w); continue; }
    if (doneMg.has(w.mg)) continue; doneMg.add(w.mg);
    const g = meshGroups[w.mg]; const members = wants.filter(x => x.mg === w.mg);
    if (g.n <= 16 && members.every(m => routeOne(m, 'probe', false, true))) { finalWants.push(...members); continue; }
    rep.push(`MESH_BUNDLE L${g.line} ${g.n} links -> 1 bundle edge (${g.n > 16 ? '>16 links' : 'fan would cross nodes'})`);
    finalWants.push(bundleWant(g));
  }
  for (const w of finalWants) {
    const id = `e${eid++}`; const r = routeOne(w, id)!;
    routes.push({ id, sId: w.sId, tId: w.tId, sBox: w.sBox, tBox: w.tBox, pts: r.pts, ortho: r.ortho, key: id, data: w.data, mesh: w.mesh });
  }
  const boxById = new Map<string, Box>(P.nodeBox);
  spreadPorts(routes.map(r => ({ ...r, pts: r.pts })), boxById);
  assignLanes(routes);

  // ---- flows ----
  // Each hop pair a>b is one numbered step. It follows the link graph (drawn links, mesh pairs, links to an area count
  // for every device in it): the direct link if any, else the shortest linked path, whose intermediate devices become
  // implied hops ("via X" in the flow panel). Only with no linked path is the step routed separately (FLOW_HOP_NO_LINK).
  // Geometry: offset copy of each traversed link on the right-hand side of travel; flows sharing a link in the same
  // direction get separate lanes (6px, 12px, ...). One edge per traversed link; arrowhead and badge once per step.
  const FLOW_TONES: (Tone | undefined)[] = [undefined, 'purple', 'teal', 'pink'];
  const flowRoutes: R[] = [];
  type GE = { to: string; r?: R; cost: number };
  const g = new Map<string, GE[]>();
  const gAdd = (a: string, b: string, e: Omit<GE, 'to'>) => { for (const [x, y] of [[a, b], [b, a]]) { if (!g.has(x)) g.set(x, []); g.get(x)!.push({ to: y, ...e }); } };
  const KC: Partial<Record<LinkKind, number>> = { overlay: 1.6, replication: 1.6 };
  for (const r of routes) {
    if (r.data.width === 6 || r.sId === r.tId || r.data.kind === 'mgmt') continue; // mgmt never carries data-plane flows
    const c = KC[r.data.kind ?? 'physical'] ?? 1;
    const sDev = r.sBox === P.nodeBox.get(r.sId), tDev = r.tBox === P.nodeBox.get(r.tId);
    if (sDev && tDev) { gAdd(r.sId, r.tId, { r, cost: c }); continue; }
    // link to an area: usable from/to every device inside that area (geometry ends on the area border)
    const ins = (b: Box) => [...P.nodeBox.entries()].filter(([, nb]) => contains(b, nb)).map(([id]) => id);
    const A = sDev ? [r.sId] : ins(r.sBox), B = tDev ? [r.tId] : ins(r.tBox);
    for (const x of A) for (const y of B) if (x !== y) gAdd(x, y, { r: { ...r, sId: x, tId: y }, cost: c + 0.5 });
  }
  // mesh pairs without a drawn edge of their own (bundled mesh)
  for (const mg of meshGroups) if (mg.base.kind !== 'mgmt') for (const a of mg.aIds) for (const b of mg.bIds) if (a !== b && !(g.get(a) ?? []).some(e => e.to === b)) gAdd(a, b, { cost: 1.2 });
  const topArea = (id: string) => { const n = doc.nodes.get(id); return n ? topOf(n.area) : undefined; };
  const shortest = (from: string, to: string): { unit: string; e: GE }[] | null => {
    const home = topArea(from) === topArea(to) ? topArea(from) : undefined;
    const dist = new Map<string, number>([[from, 0]]); const prev = new Map<string, { unit: string; e: GE }>(); const done = new Set<string>();
    for (;;) {
      let cur: string | undefined, cd = Infinity;
      for (const [k, d] of dist) if (!done.has(k) && d < cd) { cd = d; cur = k; }
      if (cur === undefined) return null;
      if (cur === to) break; done.add(cur);
      for (const e of g.get(cur) ?? []) { const nd = cd + e.cost + (home && (topArea(e.to) !== home || topArea(cur) !== home) ? 6 : 0); if (nd < (dist.get(e.to) ?? Infinity)) { dist.set(e.to, nd); prev.set(e.to, { unit: cur, e }); } }
    }
    const path: { unit: string; e: GE }[] = [];
    for (let u = to; u !== from;) { const p = prev.get(u)!; path.unshift({ unit: u, e: p.e }); u = p.unit; }
    return path;
  };
  // linked pair with no drawn edge of its own (bundled mesh): short Z through the gap between the two boxes, if clear
  const zRoute = (x: string, y: string): Pt[] | null => {
    const S = P.nodeBox.get(x)!, T = P.nodeBox.get(y)!; const sc = center(S), tc = center(T);
    const obs = [...P.nodeBox.entries()].filter(([id]) => id !== x && id !== y).map(([, bx]) => inflate(bx, 6));
    let pts: Pt[] | null = null;
    if (S.y + S.h < T.y || T.y + T.h < S.y) { const dn = S.y < T.y; const y0 = dn ? S.y + S.h : S.y, y1 = dn ? T.y : T.y + T.h; const m = (y0 + y1) / 2; pts = [{ x: sc.x, y: y0 }, { x: sc.x, y: m }, { x: tc.x, y: m }, { x: tc.x, y: y1 }]; }
    else if (S.x + S.w < T.x || T.x + T.w < S.x) { const rt = S.x < T.x; const x0 = rt ? S.x + S.w : S.x, x1 = rt ? T.x : T.x + T.w; const m = (x0 + x1) / 2; pts = [{ x: x0, y: sc.y }, { x: m, y: sc.y }, { x: m, y: tc.y }, { x: x1, y: tc.y }]; }
    if (!pts) return null; pts = simplify(pts);
    for (let k = 0; k + 1 < pts.length; k++) if (!clear(pts[k], pts[k + 1], obs)) return null;
    return pts;
  };
  const lanes = new Map<string, number[]>();
  if (doc.flows.length > 4) rep.push(`FLOW_BUDGET ${doc.flows.length} flows, only the first 4 drawn`);
  doc.flows.slice(0, 4).forEach((f, fi) => {
    f.via = [];
    for (let i = 0; i + 1 < f.hops.length; i++) {
      const a = f.hops[i], b = f.hops[i + 1]; f.via[i] = [];
      if (!doc.nodes.has(a) || !doc.nodes.has(b)) { rep.push(`FLOW_HOP ${f.id} ${a}>${b} unknown node, skipped`); continue; }
      if (a === b) continue;
      const segs: { s: string; t: string; pts: Pt[] }[] = [];
      const path = shortest(a, b);
      if (path) {
        path.forEach(({ unit, e }, k) => {
          const from = k === 0 ? a : path[k - 1].unit;
          if (k < path.length - 1) f.via![i].push(unit);
          let p0: Pt[]; let key: string;
          if (e.r) { const fwd = e.r.sId === from; p0 = fwd ? e.r.pts : e.r.pts.slice().reverse(); key = `${e.r.id}|${fwd ? 1 : 0}`; }
          else { p0 = zRoute(from, unit) ?? routeOne({ sId: from, tId: unit, sBox: P.nodeBox.get(from)!, tBox: P.nodeBox.get(unit)!, data: {}, mesh: false }, `${f.id}-${i}-${k}`, true)!.pts; key = `adj:${from}>${unit}`; }
          const ln = lanes.get(key) ?? []; if (!ln.includes(fi)) ln.push(fi); lanes.set(key, ln);
          segs.push({ s: from, t: unit, pts: offsetPolyline(simplify(p0), 6 * (ln.indexOf(fi) + 1)) });
        });
      } else {
        rep.push(`FLOW_HOP_NO_LINK ${f.id} ${a}>${b} no linked path, routed separately`);
        const r = routeOne({ sId: a, tId: b, sBox: P.nodeBox.get(a)!, tBox: P.nodeBox.get(b)!, data: {}, mesh: false }, `${f.id}-${i}`, true)!;
        segs.push({ s: a, t: b, pts: offsetPolyline(r.pts, 6 * (fi + 1)) });
      }
      const len = (q: Pt[]) => q.slice(1).reduce((acc, p, j) => acc + Math.hypot(p.x - q[j].x, p.y - q[j].y), 0);
      const badgeK = segs.reduce((bi, sg, k) => (len(sg.pts) > len(segs[bi].pts) ? k : bi), 0);
      segs.forEach((sg, k) => flowRoutes.push({ id: `${f.id}-s${i + 1}${segs.length > 1 ? `-${k}` : ''}`, sId: sg.s, tId: sg.t, sBox: P.nodeBox.get(sg.s)!, tBox: P.nodeBox.get(sg.t)!, pts: sg.pts, ortho: false, key: f.id, mesh: false, flow: true,
        data: { kind: 'flow', step: k === badgeK ? i + 1 : undefined, arrow: k === segs.length - 1, tone: FLOW_TONES[fi], animated: true } }));
    }
  });

  // ---- labels ----
  const deviceBoxes = [...P.nodeBox.values()];
  const headerBands = [...P.areaBox.entries()].filter(([id]) => !doc.areas.get(id)!.panel && doc.areas.get(id)!.variant !== 'none').map(([, b]) => ({ x: b.x, y: b.y, w: Math.min(b.w, 400), h: 28 }));
  const avoid = [...deviceBoxes, ...panelBoxes, ...headerBands];
  const taken: Box[] = []; const footnotes: string[] = [];
  for (const r of [...routes, ...flowRoutes]) {
    const text = r.data.label ?? ''; const hasStep = r.data.step != null;
    if (!text && !hasStep) continue;
    const lw = text.length * 6 + 14 + (hasStep ? 19 : 0), lh = 18;
    let pts = r.pts;
    const res = placeLabel(pts, lw, lh, avoid, taken) ?? (hasStep ? placeLabel(pts, lw, lh, avoid, taken, true) : null);
    if (res) { r.pts = res.pts; taken.push(res.box); }
    else if (text) { footnotes.push(`${nm(doc, r.sId)}–${nm(doc, r.tId)}: ${text}`); r.data.label = undefined; rep.push(`LABEL_MOVED ${r.id} "${text}" -> legend footnote`); }
    pts = r.pts; void pts;
  }
  if (footnotes.length) legendData.lines = [...(legendData.lines ?? []), ...footnotes];

  // ---- emit nodes ----
  const drawn = (aid: string | undefined): string | undefined => { let a = aid; while (a) { const d = doc.areas.get(a)!; if (!d.panel && d.variant !== 'none' && P.areaBox.has(a)) return a; a = d.parent; } return undefined; };
  nodes.push({ id: '_title', type: 'text', position: { x: MARGIN, y: MARGIN }, data: { text: doc.title, size: 'xl' } } as DNode);
  nodes.push({ id: '_subtitle', type: 'text', position: { x: MARGIN, y: MARGIN + 40 }, data: { text: `Area-map layout · ${doc.nodes.size} devices · ${P.resolvedMap.length}×${P.resolvedMap[0]?.length ?? 0} areas grid · generated ${new Date().toISOString().slice(0, 10)}`, size: 'sm', tone: 'slate' } } as DNode);
  const rel = (b: Box, parent?: string) => { if (!parent) return { x: b.x, y: b.y }; const pb = P.areaBox.get(parent)!; return { x: b.x - pb.x, y: b.y - pb.y }; };
  const gid = (id?: string) => id && doc.nodes.has(id) ? `${id}~grp` : id; // area id colliding with a node id
  const areaList = [...P.areaBox.keys()].sort((a, b) => ancestors(a).length - ancestors(b).length);
  for (const aid of areaList) {
    const a = doc.areas.get(aid)!; const b = P.areaBox.get(aid)!;
    if (a.panel) {
      const d = a.panel === 'legend' ? legendData : fullPanel(a);
      nodes.push({ id: `panel_${aid}`, type: 'note', position: { x: b.x, y: b.y }, width: b.w, data: d } as DNode);
      continue;
    }
    if (a.variant === 'none') continue;
    const parent = drawn(a.parent);
    nodes.push({ id: gid(aid)!, type: 'group', ...(parent ? { parentId: gid(parent) } : {}), position: rel(b, parent), width: b.w, height: b.h,
      data: { label: a.label || aid, tone: a.tone ?? 'slate', variant: a.variant, caption: a.caption } } as DNode);
  }
  for (const n of doc.nodes.values()) {
    const b = P.nodeBox.get(n.id); if (!b) continue;
    const parent = drawn(n.area);
    const sub = n.sub ?? (n.cat ? undefined : undefined);
    nodes.push({ id: n.id, type: 'device', ...(parent ? { parentId: gid(parent) } : {}), position: rel(b, parent),
      data: { label: n.label, model: n.model, sublabel: sub, icon: n.icon, tone: n.tone, emphasis: n.emphasis || undefined, badges: n.badges.length ? n.badges : undefined, width: b.w, height: b.h } } as DNode);
  }
  if (P.legendBox) nodes.push({ id: '_legend', type: 'note', position: { x: P.legendBox.x, y: P.legendBox.y }, width: P.legendBox.w, data: legendData } as DNode);
  // legend line samples (edges drawn over the legend note; self-loop on the note as anchor)
  const lgBox = legendBoxFinal; const lgId = P.legendBox ? '_legend' : (() => { const la = [...doc.areas.values()].find(a => a.panel === 'legend'); return la ? `panel_${la.id}` : undefined; })();
  if (lgBox && lgId) kindList.forEach((k, i) => {
    const y = lgBox.y + 3 + 10 + 20.5 + i * 16.3 + 7.5;
    edges.push({ id: `_lg_${k}`, source: lgId, target: lgId, type: 'link', zIndex: 1000, data: { kind: k, points: [{ x: lgBox.x + 26, y }, { x: lgBox.x + 62, y }] } } as DEdge);
  });

  // ---- emit edges ----
  for (const r of routes) edges.push({ id: r.id, source: r.sId, target: r.tId, type: 'link', data: { ...r.data, points: r.pts.map(p => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 })) } });
  for (const r of flowRoutes) edges.push({ id: r.id, source: r.sId, target: r.tId, type: 'link', zIndex: 500, data: { ...r.data, points: r.pts.map(p => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 })) } });

  // ---- lints & metrics ----
  const metrics = computeMetrics(P, routes, taken, doc);
  for (const [aid, b] of P.areaBox) {
    const a = doc.areas.get(aid)!; if (a.panel) continue;
    const ids = [...doc.nodes.values()].filter(n => n.area === aid).map(n => P.nodeBox.get(n.id)!);
    const fill = ids.reduce((s, x) => s + x.w * x.h, 0) / (b.w * b.h);
    if (ids.length && fill < 0.12) lints.push(`AREA_SPARSE ${aid} ${(fill * 100).toFixed(0)}% fill`);
  }
  const ratio = P.width / P.height; if (Math.abs(ratio - doc.frame) / doc.frame > 0.25) lints.push(`ASPECT ${ratio.toFixed(2)} vs ${doc.frame.toFixed(2)}`);
  if (doc.nodes.size > 25) lints.push(`NODE_BUDGET ${doc.nodes.size} > 25 visible devices`);
  for (const r of routes) if (r.ortho && r.pts.length - 2 > 3) lints.push(`LONG_EDGE ${r.id} ${nm(doc, r.sId)}->${nm(doc, r.tId)} ${r.pts.length - 2} bends`);

  const notes = { concept: 'area-map', repairs: rep, lints, resolvedMap: P.resolvedMap.map(r => r.join(' ')), metrics, plan: doc.plan, ir: irText };
  return { meta: { title: doc.title, concept: 'area-map', prompt: '', notes: JSON.stringify(notes) }, nodes, edges };
}

const nm = (doc: Doc, id: string) => doc.nodes.get(id)?.label ?? id;
function hull(bs: Box[]): Box { const x = Math.min(...bs.map(b => b.x)), y = Math.min(...bs.map(b => b.y)); return { x, y, w: Math.max(...bs.map(b => b.x + b.w)) - x, h: Math.max(...bs.map(b => b.y + b.h)) - y }; }

function computeMetrics(P: Placed, routes: R[], labels: Box[], doc: Doc) {
  const dev = [...P.nodeBox.entries()];
  let overlaps = 0; for (let i = 0; i < dev.length; i++) for (let j = i + 1; j < dev.length; j++) if (boxesHit(dev[i][1], dev[j][1])) overlaps++;
  let through = 0; for (const r of routes) for (let k = 0; k + 1 < r.pts.length; k++) for (const [id, b] of dev) if (id !== r.sId && id !== r.tId && !contains(r.sBox, b) && !contains(r.tBox, b) && segHits(r.pts[k], r.pts[k + 1], inflate(b, 2))) through++;
  let crossings = 0;
  const segs = routes.flatMap(r => r.pts.slice(0, -1).map((p, k) => ({ r, p, q: r.pts[k + 1] })));
  const inter = (a: Pt, b: Pt, c: Pt, d: Pt) => { const o = (p: Pt, q: Pt, s: Pt) => Math.sign((q.x - p.x) * (s.y - p.y) - (q.y - p.y) * (s.x - p.x)); return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0; };
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) { const A = segs[i], B = segs[j]; if (A.r === B.r || (A.r.mesh && B.r.mesh)) continue; if ([A.r.sId, A.r.tId].some(x => x === B.r.sId || x === B.r.tId)) continue; if (inter(A.p, A.q, B.p, B.q)) crossings++; }
  const real = routes.map(r => r.pts.filter((p, i, a) => i === 0 || Math.hypot(p.x - a[i - 1].x, p.y - a[i - 1].y) > 2).length);
  const bendsMean = real.length ? real.reduce((s, n) => s + Math.max(0, n - 2), 0) / real.length : 0;
  const xs = dev.map(([, b]) => b.x + b.w / 2), ys = dev.map(([, b]) => b.y + b.h / 2);
  const aligned = dev.filter((_, i) => xs.some((x, j) => j !== i && Math.abs(x - xs[i]) <= 2) || ys.some((y, j) => j !== i && Math.abs(y - ys[i]) <= 2)).length / Math.max(1, dev.length);
  let labelHits = 0; for (const l of labels) if (dev.some(([, b]) => boxesHit(l, b))) labelHits++;
  void doc; void snap;
  return { overlaps, edgeThroughNode: through, crossings, bendsMean: +bendsMean.toFixed(2), alignment: +aligned.toFixed(2), labelCollisions: labelHits, edges: routes.length, size: `${Math.round(P.width)}x${Math.round(P.height)}` };
}
