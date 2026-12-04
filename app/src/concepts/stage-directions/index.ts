// STAGE DIRECTIONS: the LLM pins a few anchors on a 0-100 stage, arranges members with named motifs and
// a few verbs (place/align/apart). This engine resolves it deterministically and reports what it changed.
import type { AppDiagram, DNode, DEdge, LinkKind, Tone } from '../../harness/types';
import { parse, type IR } from './parse';
import { layout, type Box, type XY, type Layout } from './layout';
import { Router, segHitsBox, borderPoint, simplify } from './route';

type E = { id: string; a: string; b: string; kind: LinkKind; label?: string; directed: boolean; mesh?: boolean; meshOf?: { line: number; A: string[]; B: string[]; label?: string; n: number }; bundle?: boolean; pts?: XY[]; floating?: boolean; width?: number };

const KIND_TXT: Record<LinkKind, string> = {
  physical: 'thin grey solid: physical link', lag: 'thick dark solid: LAG / port-channel', overlay: 'violet dashed: overlay (EVPN/VXLAN, BGP)',
  flow: 'orange arrows + numbered steps: traffic flow', mgmt: 'grey dotted: management / telemetry', replication: 'teal dashed: replication',
  peering: 'blue solid: external peering', wan: 'slate long-dash: WAN / DCI / Direct Connect',
};
const FLOW_TONES: (Tone | undefined)[] = [undefined, 'pink', 'purple', 'teal'];

export async function compile(irText: string): Promise<AppDiagram> {
  const ir = parse(irText);
  const notes: string[] = [...ir.warn];
  const isGroup = (id: string) => ir.groups.has(id);
  const exists = (id: string) => ir.nodes.has(id) || ir.groups.has(id);
  const kids = new Map<string, string[]>();
  for (const it of [...ir.groups.values(), ...ir.nodes.values()]) if (it.parent) kids.set(it.parent, [...(kids.get(it.parent) ?? []), it.id]);
  const devicesUnder = (id: string): string[] => ir.nodes.has(id) ? [id] : (kids.get(id) ?? []).flatMap(devicesUnder);
  const ancestors = (id: string): string[] => { const out: string[] = []; let p = ir.nodes.get(id)?.parent ?? ir.groups.get(id)?.parent; while (p) { out.push(p); p = ir.groups.get(p)?.parent; } return out; };
  const groupsUnder = (id: string): string[] => isGroup(id) ? [id, ...(kids.get(id) ?? []).flatMap(groupsUnder)] : [];

  // ---- edges: links + meshes ----
  const edges: E[] = [];
  let eid = 0;
  for (const l of ir.links) {
    if (!exists(l.a) || !exists(l.b)) { notes.push(`L${l.line} link ${l.a}-${l.b} dropped: unknown endpoint`); continue; }
    if (l.a === l.b) continue;
    edges.push({ id: `e${eid++}`, a: l.a, b: l.b, kind: l.kind, label: l.label, directed: l.directed, bundle: isGroup(l.a) || isGroup(l.b) });
  }
  for (const m of ir.meshes) {
    const side = (xs: string[]) => xs.filter(x => { if (!exists(x)) notes.push(`L${m.line} mesh: unknown ${x}`); return exists(x); });
    const A = side(m.A), B = side(m.B);
    const da = A.flatMap(devicesUnder), db = B.flatMap(devicesUnder);
    const pairs: [string, string][] = [];
    for (const x of da) for (const y of db) if (x !== y && !pairs.some(p => (p[0] === y && p[1] === x))) pairs.push([x, y]);
    if (!pairs.length) { notes.push(`L${m.line} mesh produced no links`); continue; }
    const meshOf = { line: m.line, A, B, label: m.label, n: pairs.length };
    if (pairs.length <= 16) pairs.forEach((p, k) => edges.push({ id: `e${eid++}`, a: p[0], b: p[1], kind: m.kind, label: k === 0 ? m.label : undefined, directed: m.directed, mesh: true, meshOf }));
    else {
      const ga = A.length === 1 ? A[0] : da[0], gb = B.length === 1 ? B[0] : db[0];
      edges.push({ id: `e${eid++}`, a: ga, b: gb, kind: m.kind, label: `full mesh${m.label ? ' · ' + m.label : ''} (${pairs.length})`, directed: m.directed, bundle: true, width: 5 });
      notes.push(`L${m.line} mesh ${pairs.length} links > 16 -> one bundle edge ${ga}=>${gb}`);
    }
  }

  // ---- layout ----
  const L = layout(ir, edges.map(e => [e.a, e.b]));
  const box = (id: string) => L.abs.get(id)!;
  // normalise so topology starts at (0, 120) leaving room for the title
  const allBoxes = [...L.abs.values()];
  const tx0 = Math.min(...allBoxes.map(b => b.x)), ty0 = Math.min(...allBoxes.map(b => b.y));
  for (const b of L.abs.values()) { b.x -= tx0; b.y -= ty0 - 120; }
  const topo: Box = { x: 0, y: 120, w: Math.max(...allBoxes.map(b => b.x + b.w)), h: Math.max(...allBoxes.map(b => b.y + b.h)) - 120 };

  // ---- routing ----
  const depth = (g: string) => ancestors(g).length;
  const router = new Router({
    devices: [...ir.nodes.keys()].map(id => ({ id, box: box(id) })),
    groups: [...ir.groups.keys()].map(id => ({ id, box: box(id), depth: depth(id) })),
  });
  const devBoxes = [...ir.nodes.keys()].map(id => ({ id, b: box(id) }));
  const clear = (a: XY, b: XY, skip: Set<string>, infl = 6) => !devBoxes.some(d => !skip.has(d.id) && segHitsBox(a, b, { x: d.b.x - infl, y: d.b.y - infl, w: d.b.w + 2 * infl, h: d.b.h + 2 * infl }));
  const straightAligned = (S: Box, T: Box, skip: Set<string>): XY[] | null => {
    const ox0 = Math.max(S.x, T.x), ox1 = Math.min(S.x + S.w, T.x + T.w);
    const sc = { x: S.x + S.w / 2, y: S.y + S.h / 2 }, tc = { x: T.x + T.w / 2, y: T.y + T.h / 2 };
    if (ox1 - ox0 >= 24 && (S.y + S.h <= T.y || T.y + T.h <= S.y)) {
      const x = sc.x >= ox0 + 8 && sc.x <= ox1 - 8 ? sc.x : tc.x >= ox0 + 8 && tc.x <= ox1 - 8 ? tc.x : Math.round((ox0 + ox1) / 2);
      const down = S.y < T.y;
      const p = [{ x, y: down ? S.y + S.h : S.y }, { x, y: down ? T.y : T.y + T.h }];
      if (clear(p[0], p[1], skip)) return p;
    }
    const oy0 = Math.max(S.y, T.y), oy1 = Math.min(S.y + S.h, T.y + T.h);
    if (oy1 - oy0 >= 16 && (S.x + S.w <= T.x || T.x + T.w <= S.x)) {
      const y = sc.y >= oy0 + 8 && sc.y <= oy1 - 8 ? sc.y : tc.y >= oy0 + 8 && tc.y <= oy1 - 8 ? tc.y : Math.round((oy0 + oy1) / 2);
      const right = S.x < T.x;
      const p = [{ x: right ? S.x + S.w : S.x, y }, { x: right ? T.x : T.x + T.w, y }];
      if (clear(p[0], p[1], skip)) return p;
    }
    return null;
  };
  const lints: string[] = [];
  const order = edges.map((e, i) => ({ e, i, d: Math.abs(box(e.a).x - box(e.b).x) + Math.abs(box(e.a).y - box(e.b).y) })).sort((p, q) => (p.e.bundle ? 1 : 0) - (q.e.bundle ? 1 : 0) || p.d - q.d || p.i - q.i).map(x => x.e);
  // pass 1: straight edges (claim lanes first)
  for (const e of order) {
    if (e.bundle) continue;
    const S = box(e.a), T = box(e.b); const skip = new Set([e.a, e.b]);
    const st = straightAligned(S, T, skip);
    if (st) { e.pts = st; router.mark(st); continue; }
    const sc = { x: S.x + S.w / 2, y: S.y + S.h / 2 }, tc = { x: T.x + T.w / 2, y: T.y + T.h / 2 };
    if ((e.mesh || L.radial.has([e.a, e.b].sort().join('|'))) && clear(sc, tc, skip, 4)) e.floating = true;
  }
  // meshes that cannot be drawn as a clean fan collapse into one bundle edge between the two groups
  const meshes = new Map<object, E[]>();
  for (const e of edges) if (e.meshOf) meshes.set(e.meshOf, [...(meshes.get(e.meshOf) ?? []), e]);
  for (const [mo, es] of meshes) {
    const m = mo as NonNullable<E['meshOf']>;
    const bad = es.filter(e => !e.pts && !e.floating).length;
    if (bad > Math.max(1, es.length / 3) && m.A.length === 1 && m.B.length === 1 && isGroup(m.A[0]) && isGroup(m.B[0])) {
      for (const e of es) edges.splice(edges.indexOf(e), 1);
      const nb: E = { id: `e${eid++}`, a: m.A[0], b: m.B[0], kind: es[0].kind, label: `full mesh${m.label ? ' · ' + m.label : ''} (${m.n})`, directed: es[0].directed, bundle: true, width: 5 };
      edges.push(nb); order.push(nb);
      notes.push(`L${m.line} mesh: ${bad}/${es.length} links had no straight path -> drawn as one bundle edge`);
    }
  }
  // pass 2: A*
  for (const e of order) {
    if (!edges.includes(e) || e.pts || e.floating) continue;
    const S = box(e.a), T = box(e.b);
    const allowDev = new Set([...devicesUnder(e.a), ...devicesUnder(e.b)]);
    const related = new Set([...ancestors(e.a), ...ancestors(e.b), ...groupsUnder(e.a), ...groupsUnder(e.b)]);
    const p = router.route({ from: S, to: T, allowDev, relatedGroups: related });
    if (p && p.length >= 2) e.pts = p; else { e.floating = true; lints.push(`ROUTE_FAILED ${e.a}-${e.b} (drawn straight)`); }
  }
  spreadPorts(edges, box);
  // lint: edges through nodes
  for (const e of edges) {
    const pts = e.pts ?? [borderPoint(box(e.a), center(box(e.b))), borderPoint(box(e.b), center(box(e.a)))];
    const skip = new Set([...devicesUnder(e.a), ...devicesUnder(e.b)]);
    for (let i = 1; i < pts.length; i++) if (!clear(pts[i - 1], pts[i], skip, 2)) { lints.push(`EDGE_THROUGH_NODE ${e.a}-${e.b}`); break; }
  }

  // ---- flows ----
  const flowEdges: DEdge[] = [];
  ir.flows.forEach((f, fi) => {
    const hops = f.hops.filter(h => { if (!exists(h)) notes.push(`flow ${f.id}: unknown hop ${h} skipped`); return exists(h); });
    for (let k = 1; k < hops.length; k++) {
      const a = hops[k - 1], b = hops[k];
      const e = edges.find(x => (x.a === a && x.b === b) || (x.a === b && x.b === a))
        ?? edges.find(x => x.bundle && (((devicesUnder(x.a).includes(a) || x.a === a) && (devicesUnder(x.b).includes(b) || x.b === b)) || ((devicesUnder(x.a).includes(b) || x.a === b) && (devicesUnder(x.b).includes(a) || x.b === a))));
      let pts: XY[];
      if (e) {
        pts = e.pts ? e.pts.map(p => ({ ...p })) : [borderPoint(box(e.a), center(box(e.b))), borderPoint(box(e.b), center(box(e.a)))];
        const fwd = e.a === a || devicesUnder(e.a).includes(a);
        if (!fwd) pts.reverse();
        const o = (fwd ? 6 : -6) + fi * 4;
        pts = pts.map(p => ({ x: p.x + o, y: p.y + o }));
      } else {
        notes.push(`FLOW_HOP_NO_LINK ${f.id}: ${a} > ${b} (routed separately)`);
        const r = router.route({ from: box(a), to: box(b), allowDev: new Set([a, b]), relatedGroups: new Set([...ancestors(a), ...ancestors(b)]) });
        pts = r ?? [borderPoint(box(a), center(box(b))), borderPoint(box(b), center(box(a)))];
      }
      pts = badgeNearStart(pts);
      flowEdges.push({ id: `f_${f.id}_${k}`, source: a, target: b, type: 'link', zIndex: 6, data: { kind: 'flow', step: k, tone: FLOW_TONES[fi % FLOW_TONES.length], points: pts, animated: true } });
    }
  });

  // ---- risks -> badges ----
  ir.risks.forEach((r, i) => {
    for (const id of r.on) { const n = ir.nodes.get(id); if (n) n.badges = [`⚠${i + 1}`, ...n.badges]; else if (ir.groups.has(id)) { const g = ir.groups.get(id)!; g.caption = `${g.caption ? g.caption + ' · ' : ''}⚠${i + 1}`; } else notes.push(`risk ${r.id}: unknown anchor ${id}`); }
  });

  // ---- output nodes ----
  const out: DNode[] = [];
  out.push({ id: '__title', type: 'text', position: { x: 0, y: 24 }, data: { text: ir.title, size: 'lg' }, draggable: true, selectable: true });
  if (ir.plan.length) out.push({ id: '__sub', type: 'text', position: { x: 0, y: 64 }, data: { text: ir.plan[0].slice(0, 160), size: 'sm', tone: 'slate' } });
  const relPos = (id: string, parent?: string): XY => { const b = box(id); if (!parent) return { x: b.x, y: b.y }; const p = box(parent); return { x: b.x - p.x, y: b.y - p.y }; };
  for (const g of [...ir.groups.values()].sort((a, b) => depth(a.id) - depth(b.id) || a.decl - b.decl)) {
    const b = box(g.id);
    out.push({ id: g.id, type: 'group', parentId: g.parent, position: relPos(g.id, g.parent), width: b.w, height: b.h, data: { label: g.label, tone: g.tone, variant: g.variant ?? 'zone', caption: g.caption } });
  }
  for (const n of ir.nodes.values()) {
    const b = box(n.id);
    const sub = [n.sub, n.count ? `×${n.count}` : ''].filter(Boolean).join(' · ') || undefined;
    out.push({ id: n.id, type: 'device', parentId: n.parent, position: relPos(n.id, n.parent), data: { label: n.label, model: n.model, sublabel: sub, icon: n.icon, tone: n.tone, emphasis: n.emphasis || undefined, badges: n.badges.length ? n.badges.slice(0, 3) : undefined, width: b.w, height: b.h } });
  }

  // ---- panels ----
  const panels = buildPanels(ir, edges, flowEdges.length > 0);
  const right = panels.filter(p => p.dock !== 'bottom').sort((a, b) => a.order - b.order);
  const bottom = panels.filter(p => p.dock === 'bottom').sort((a, b) => a.order - b.order);
  let py = topo.y; const rx = topo.x + topo.w + 96;
  for (const p of right) { out.push({ id: `__panel_${p.key}`, type: 'note', position: { x: rx, y: py }, width: 340, data: p.data }); py += noteHeight(p.data, 340) + 24; }
  let px = 0; const by = topo.y + topo.h + 96;
  for (const p of bottom) { const w = p.key === 'bom' ? 560 : 360; out.push({ id: `__panel_${p.key}`, type: 'note', position: { x: px, y: by }, width: w, data: p.data }); px += w + 24; }

  // ---- edges out ----
  const dEdges: DEdge[] = edges.map(e => ({
    id: e.id, source: e.bundle ? devicesUnder(e.a)[0] ?? e.a : e.a, target: e.bundle ? devicesUnder(e.b)[0] ?? e.b : e.b, type: 'link' as const, zIndex: 5,
    data: { kind: e.kind, label: e.label, points: e.floating ? undefined : e.pts, width: e.width },
  })).filter(e => ir.nodes.has(e.source) && ir.nodes.has(e.target));

  // ---- read-back report ----
  const report = [
    `STAGE DIRECTIONS read-back · stage ${ir.stageName} ${L.stage.W}x${L.stage.H}px · dir=${ir.dir}`,
    'MINIMAP (60x24, resolved layout; groups = +-|, nodes = ids):',
    minimap(ir, L, topo),
    'FIDELITY:',
    ...L.fidelity.sort((a, b) => a.line - b.line).map(f => `  L${f.line} ${f.text.slice(0, 70)} | ${f.status}`),
    'LINTS:', ...(lints.length ? lints.map(l => '  ' + l) : ['  none']),
    'NOTES:', ...[...notes, ...L.notes].map(n => '  ' + n),
  ].join('\n');

  return { meta: { title: ir.title, concept: 'stage-directions', prompt: '', notes: report }, nodes: out, edges: [...dEdges, ...flowEdges] };
}

// renderer puts the step badge on the middle segment; re-pack the polyline so that segment is a short piece
// near the hop start (keeps flow badges away from link labels, which sit mid-edge)
function badgeNearStart(pts: XY[]): XY[] {
  if (pts.length < 2) return pts;
  const a = pts[0], b = pts[1]; const L = Math.hypot(b.x - a.x, b.y - a.y); if (L < 48) return pts;
  const at = (d: number) => ({ x: a.x + (b.x - a.x) * d / L, y: a.y + (b.y - a.y) * d / L });
  const rest = pts.slice(1); const R = rest.length;
  return [...Array.from({ length: R + 1 }, () => ({ ...a })), at(26), at(30), ...rest];
}
const center = (b: Box): XY => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

// spread multiple routed edges leaving the same node side (16px slots), avoiding straight edges' coordinates
function spreadPorts(edges: E[], box: (id: string) => Box) {
  type End = { e: E; atStart: boolean; side: string; along: number; fixed: boolean };
  const bySide = new Map<string, End[]>();
  for (const e of edges) {
    if (!e.pts || e.bundle) continue;
    for (const atStart of [true, false]) {
      const id = atStart ? e.a : e.b; const b = box(id); const pts = e.pts; const p = atStart ? pts[0] : pts[pts.length - 1];
      const nx = atStart ? pts[1] : pts[pts.length - 2];
      const side = p.y === b.y ? 'T' : p.y === b.y + b.h ? 'B' : p.x === b.x ? 'L' : p.x === b.x + b.w ? 'R' : '';
      if (!side) continue;
      const horiz = side === 'T' || side === 'B';
      const k = `${id}:${side}`;
      bySide.set(k, [...(bySide.get(k) ?? []), { e, atStart, side, along: horiz ? nx.x : nx.y, fixed: pts.length < 3 }]);
    }
  }
  for (const [k, ends] of bySide) {
    const movable = ends.filter(x => !x.fixed); if (!movable.length || ends.length < 2) continue;
    const id = k.slice(0, k.lastIndexOf(':')); const b = box(id); const horiz = movable[0].side === 'T' || movable[0].side === 'B';
    const c = horiz ? b.x + b.w / 2 : b.y + b.h / 2; const half = (horiz ? b.w : b.h) / 2 - 12;
    const fixed = ends.filter(x => x.fixed).map(x => horiz ? (x.atStart ? x.e.pts![0].x : x.e.pts![x.e.pts!.length - 1].x) : (x.atStart ? x.e.pts![0].y : x.e.pts![x.e.pts!.length - 1].y));
    const slots: number[] = [];
    for (let i = 0; slots.length < movable.length && i < 40; i++) {
      for (const s of i === 0 ? [0] : [i, -i]) { const v = c + s * 16; if (Math.abs(v - c) <= half && !fixed.some(f => Math.abs(f - v) < 12) && slots.length < movable.length) slots.push(v); }
    }
    slots.sort((a, b) => a - b);
    movable.sort((a, b) => a.along - b.along);
    movable.forEach((m, i) => {
      const v = slots[i]; if (v == null) return;
      const pts = m.e.pts!; const i0 = m.atStart ? 0 : pts.length - 1, i1 = m.atStart ? 1 : pts.length - 2;
      if (horiz) { pts[i0].x = v; pts[i1].x = v; } else { pts[i0].y = v; pts[i1].y = v; }
      m.e.pts = simplify(pts);
    });
  }
}

type PanelOut = { key: string; dock: string; order: number; data: { title?: string; lines?: string[]; table?: { columns: string[]; rows: string[][] }; tone?: Tone } };
function buildPanels(ir: IR, edges: E[], hasFlows: boolean): PanelOut[] {
  const want = ir.panels.length ? ir.panels : [
    { what: 'legend', dock: 'right' as const, order: 1 }, ...ir.flows.map((f, i) => ({ what: `flow:${f.id}`, dock: 'right' as const, order: 2 + i })),
    { what: 'risks', dock: 'right' as const, order: 10 }, { what: 'bom', dock: 'right' as const, order: 11 }, { what: 'notes', dock: 'right' as const, order: 12 }];
  // always include legend/bom/risks/flows even if the LLM forgot to dock them
  const have = new Set(want.map(w => w.what));
  const extra = [...(have.has('legend') ? [] : [{ what: 'legend', dock: 'right' as const, order: 0 }]),
    ...ir.flows.filter(f => !have.has(`flow:${f.id}`)).map((f, i) => ({ what: `flow:${f.id}`, dock: 'right' as const, order: 50 + i })),
    ...(ir.risks.length && !have.has('risks') ? [{ what: 'risks', dock: 'right' as const, order: 60 }] : []),
    ...(!have.has('bom') ? [{ what: 'bom', dock: 'right' as const, order: 70 }] : []),
    ...(ir.notes.length && !have.has('notes') ? [{ what: 'notes', dock: 'right' as const, order: 80 }] : [])];
  const out: PanelOut[] = [];
  for (const p of [...want, ...extra]) {
    if (p.what === 'legend') {
      const kinds = [...new Set(edges.map(e => e.kind))]; if (hasFlows && !kinds.includes('flow')) kinds.push('flow');
      const lines = kinds.map(k => KIND_TXT[k]);
      if (edges.some(e => e.bundle)) lines.push('very thick line: bundled full mesh between groups');
      const tones = new Map<string, string[]>();
      for (const g of ir.groups.values()) if (g.tone) tones.set(g.tone, [...(tones.get(g.tone) ?? []), g.label.split('·')[0].trim()]);
      for (const [t, ls] of tones) lines.push(`${t} area: ${ls.slice(0, 3).join(', ')}`);
      if ([...ir.nodes.values()].some(n => n.badges.includes('VOQ'))) lines.push('VOQ badge: deep-buffer R-series (VOQ)');
      if (ir.risks.length) lines.push('⚠n badge: see Risks panel');
      out.push({ key: 'legend', dock: p.dock, order: p.order, data: { title: 'Legend', lines } });
    } else if (p.what.startsWith('flow:')) {
      const f = ir.flows.find(x => x.id === p.what.slice(5)); if (!f) continue;
      const lab = (id: string) => ir.nodes.get(id)?.label ?? ir.groups.get(id)?.label ?? id;
      const lines = f.hops.slice(1).map((h, i) => `${i + 1}. ${lab(f.hops[i])} → ${lab(h)}`);
      out.push({ key: p.what.replace(':', '_'), dock: p.dock, order: p.order, data: { title: `Flow: ${f.title}`, lines, tone: 'amber' } });
    } else if (p.what === 'risks') {
      if (!ir.risks.length) continue;
      out.push({ key: 'risks', dock: p.dock, order: p.order, data: { title: 'Top risks', tone: 'red', lines: ir.risks.map((r, i) => `⚠${i + 1} [${r.sev}] ${r.text}`) } });
    } else if (p.what === 'bom') {
      const rows = new Map<string, { qty: number; roles: Set<string> }>();
      for (const n of ir.nodes.values()) {
        if (!n.model) continue;
        const r = rows.get(n.model) ?? { qty: 0, roles: new Set<string>() };
        r.qty += n.count ?? 1; const g = n.parent ? ir.groups.get(n.parent)?.label : n.label; if (g) r.roles.add(g.split('·')[0].trim());
        rows.set(n.model, r);
      }
      for (const b of ir.boms) { const r = rows.get(b.sku) ?? { qty: 0, roles: new Set<string>() }; if (b.qty != null) r.qty = b.qty; if (b.role) r.roles = new Set([b.role]); rows.set(b.sku, r); }
      if (!rows.size) continue;
      out.push({ key: 'bom', dock: p.dock, order: p.order, data: { title: 'Bill of materials (representative)', table: { columns: ['Model', 'Qty', 'Role'], rows: [...rows].map(([m, r]) => [m, String(r.qty), [...r.roles].join(', ')]) } } });
    } else if (p.what === 'notes') {
      if (!ir.notes.length) continue;
      out.push({ key: 'notes', dock: p.dock, order: p.order, data: { title: 'Notes', lines: ir.notes.map(n => (n.on ? `[${n.on}] ` : '') + n.text) } });
    }
  }
  return out;
}

function noteHeight(d: PanelOut['data'], w: number) {
  const cpl = Math.max(20, Math.floor((w - 40) / 5.9));
  let h = 26 + (d.title ? 24 : 0);
  for (const l of d.lines ?? []) h += Math.ceil(l.length / cpl) * 15 + 3;
  if (d.table) { h += 22; for (const r of d.table.rows) h += Math.max(...r.map((c, i) => Math.ceil(c.length / (i === 2 ? 30 : 14)))) * 14 + 7; }
  return Math.ceil(h / 8) * 8 + 8;
}

function minimap(ir: IR, L: Layout, topo: Box): string {
  const CW = 60, CH = 24; const g: string[][] = Array.from({ length: CH }, () => new Array(CW).fill('.'));
  const sx = (x: number) => Math.max(0, Math.min(CW - 1, Math.round((x - topo.x) / topo.w * (CW - 1))));
  const sy = (y: number) => Math.max(0, Math.min(CH - 1, Math.round((y - topo.y) / topo.h * (CH - 1))));
  const depth = (id: string) => { let d = 0, p = ir.groups.get(id)?.parent; while (p) { d++; p = ir.groups.get(p)?.parent; } return d; };
  for (const id of [...ir.groups.keys()].sort((a, b) => depth(a) - depth(b))) {
    const b = L.abs.get(id)!; const x0 = sx(b.x), x1 = sx(b.x + b.w), y0 = sy(b.y), y1 = sy(b.y + b.h);
    for (let x = x0; x <= x1; x++) { g[y0][x] = '-'; g[y1][x] = '-'; }
    for (let y = y0; y <= y1; y++) { g[y][x0] = '|'; g[y][x1] = '|'; }
    g[y0][x0] = g[y0][x1] = g[y1][x0] = g[y1][x1] = '+';
    for (let y = y0 + 1; y < y1; y++) for (let x = x0 + 1; x < x1; x++) g[y][x] = ' ';
    const lab = `[${id}]`; for (let i = 0; i < lab.length && x0 + 1 + i < x1; i++) g[y0][x0 + 1 + i] = lab[i];
  }
  for (const n of ir.nodes.values()) {
    const b = L.abs.get(n.id)!; const y = sy(b.y + b.h / 2); const x0 = sx(b.x); const w = Math.max(1, sx(b.x + b.w) - x0);
    const s = n.id.slice(0, Math.max(1, w)); for (let i = 0; i < s.length; i++) if (x0 + i < CW) g[y][x0 + i] = s[i];
  }
  return g.map(r => '  ' + r.join('')).join('\n');
}
