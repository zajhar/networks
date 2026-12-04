// elk-semantic: pure auto-layout control arm. LLM writes semantics only (line DSL) -> ELK layered -> AppDiagram.
import ELK from 'elkjs/lib/elk.bundled.js';
import type { AppDiagram, DNode, DEdge, LinkKind, Tone, LinkData } from '../../harness/types';
import { ARISTA } from '../../catalog/arista';
import { LINK_STYLE } from '../../harness/theme';
import { parse, roleIcon, type NodeDef, type LinkDef, type Model } from './parse';

type P = { x: number; y: number };
type Box = { x: number; y: number; w: number; h: number };
type ElkNode = { id: string; x?: number; y?: number; width?: number; height?: number; children?: ElkNode[]; edges?: ElkEdge[]; layoutOptions?: Record<string, string>; labels?: { text: string; width: number; height: number }[] };
type ElkEdge = { id: string; sources: string[]; targets: string[]; sections?: { startPoint: P; endPoint: P; bendPoints?: P[] }[] };

const MESH_BUNDLE_THRESHOLD = 16;
const FLOW_TONES: (Tone | undefined)[] = [undefined, 'pink', 'teal', 'purple'];
const PANEL_W = 380, PANEL_GAP = 96;

const ROOT_OPTS: Record<string, string> = {
  'elk.algorithm': 'layered',
  'elk.direction': 'DOWN',
  'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
  'elk.edgeRouting': 'ORTHOGONAL',
  'elk.layered.layering.strategy': 'NETWORK_SIMPLEX',
  'elk.layered.cycleBreaking.strategy': 'MODEL_ORDER',
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
  'elk.layered.crossingMinimization.forceNodeModelOrder': 'true',
  'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
  'elk.layered.nodePlacement.bk.fixedAlignment': 'BALANCED',
  'elk.partitioning.activate': 'true',
  'elk.spacing.nodeNode': '40',
  'elk.layered.spacing.nodeNodeBetweenLayers': '72',
  'elk.spacing.edgeNode': '24',
  'elk.spacing.edgeEdge': '14',
  'elk.layered.spacing.edgeNodeBetweenLayers': '24',
  'elk.layered.spacing.edgeEdgeBetweenLayers': '14',
  'elk.spacing.componentComponent': '72',
  'elk.separateConnectedComponents': 'false',
  'elk.layered.thoroughness': '30',
  'elk.padding': '[top=24,left=24,bottom=24,right=24]',
  'elk.json.edgeCoords': 'ROOT',
};
const GROUP_OPTS: Record<string, string> = {
  'elk.padding': '[top=48,left=24,bottom=24,right=24]',
  'elk.partitioning.activate': 'true',
  'elk.spacing.nodeNode': '40',
  'elk.layered.spacing.nodeNodeBetweenLayers': '72',
};

const strip = (t: string) => t.replace(/^\s*```[\w-]*\s*$/gm, '');
const textW = (s: string, px: number) => s.length * px * 0.58;

function catalogMatch(model?: string) {
  if (!model) return undefined;
  const k = model.toUpperCase().replace(/^DCS-|^ARISTA\s*/i, '').replace(/\s+/g, '');
  return ARISTA.find(d => d.model.toUpperCase() === k) ?? ARISTA.find(d => k.startsWith(d.model.toUpperCase())) ?? ARISTA.find(d => d.model.toUpperCase().startsWith(k));
}

function deviceSize(n: NodeDef & { sublabel?: string }) {
  const w = Math.max(textW(n.label, 12), textW(n.model ?? '', 10.5), textW(n.sublabel ?? '', 10)) + 70;
  return { w: Math.round(Math.min(240, Math.max(150, w)) / 8) * 8, h: n.badges?.length ? 72 : 64 };
}

function speedWidth(kind: LinkKind, speed?: string) {
  if (!speed || !['physical', 'lag', 'peering', 'wan'].includes(kind)) return undefined;
  const m = speed.match(/(\d+(?:\.\d+)?)\s*[GT]?$/i); if (!m) return undefined;
  const g = /T$/i.test(speed) ? Number(m[1]) * 1000 : Number(m[1]);
  return g >= 400 ? 3.5 : g >= 100 ? 2.75 : g >= 25 ? 2 : 1.5;
}

function globRe(p: string) { return new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 'i'); }

export async function compile(irText: string): Promise<AppDiagram> {
  const model: Model = parse(strip(irText));
  const warn = (s: string) => model.warnings.push(s);
  const groupById = new Map(model.groups.map(g => [g.id, g]));
  const childrenOf = (gid?: string) => ({ groups: model.groups.filter(g => g.parent === gid), nodes: model.nodes.filter(n => n.parent === gid) });
  const descendants = (gid: string): NodeDef[] => [...childrenOf(gid).nodes, ...childrenOf(gid).groups.flatMap(g => descendants(g.id))];

  // ---- normalize devices
  type Dev = NodeDef & { icon2: ReturnType<typeof roleIcon>; sublabel?: string; size: { w: number; h: number } };
  const devs = new Map<string, Dev>();
  for (const n of model.nodes) {
    const cat = catalogMatch(n.model);
    if (n.model && !cat) warn(`model ${n.model} not in catalog (${n.id})`);
    const sub = [n.sub ?? (n.role ? n.role.replace(/[-_]/g, ' ') : undefined), n.count].filter(Boolean).join(' · ') || undefined;
    const d: Dev = { ...n, model: cat?.model ?? n.model, icon2: n.icon ?? roleIcon(n.role, n.label, n.model, cat?.icon), sublabel: sub, size: { w: 0, h: 0 } };
    d.size = deviceSize(d);
    devs.set(n.id, d);
  }
  if (!devs.size) warn('no nodes parsed');

  // ---- resolve endpoints (group id -> representative device)
  const resolve = (id: string): string | undefined => {
    if (devs.has(id)) return id;
    if (groupById.has(id)) { const ds = descendants(id).sort((a, b) => a.tier - b.tier || a.order - b.order); if (ds[0]) return ds[0].id; }
    const ci = [...devs.keys()].find(k => k.toLowerCase() === id.toLowerCase());
    if (ci) return ci;
    warn(`unknown node ${id}`); return undefined;
  };
  const expand = (pat: string): string[] => {
    if (groupById.has(pat)) { const ds = descendants(pat); const top = Math.min(...ds.map(n => n.tier)); return ds.filter(n => n.tier === top).map(n => n.id); }
    if (pat.includes('*')) { const re = globRe(pat); return [...devs.keys()].filter(k => re.test(k)); }
    const r = resolve(pat); return r ? [r] : [];
  };

  // ---- links + meshes
  type L = LinkDef & { id: string; bundled?: boolean };
  const links: L[] = [];
  const pairKey = (a: string, b: string) => [a, b].sort().join('|');
  const have = new Set<string>();
  model.links.forEach(l => {
    const a = resolve(l.a), b = resolve(l.b); if (!a || !b || a === b) return;
    const k = pairKey(a, b) + '|' + l.kind; if (have.has(k)) return; have.add(k);
    links.push({ ...l, a, b, id: `l${links.length}` });
  });
  type MeshInfo = { id: string; src: string[]; dst: string[]; kind: LinkKind; speed?: string; label?: string; bundled: boolean };
  const meshes: MeshInfo[] = [];
  for (const ms of model.meshes) {
    let src = [...new Set(ms.src.flatMap(expand))], dst = [...new Set(ms.dst.flatMap(expand))].filter(x => !src.includes(x));
    if (!src.length || !dst.length) { warn(`mesh ${ms.src}->${ms.dst} matched nothing`); continue; }
    const avg = (ids: string[]) => ids.reduce((s, i) => s + devs.get(i)!.tier, 0) / ids.length;
    if (avg(src) > avg(dst)) [src, dst] = [dst, src];
    const mi: MeshInfo = { id: ms.id, src, dst, kind: ms.kind, speed: ms.speed, label: ms.label, bundled: src.length * dst.length > MESH_BUNDLE_THRESHOLD };
    meshes.push(mi);
    for (const s of src) for (const t of dst) {
      const k = pairKey(s, t) + '|' + ms.kind; if (have.has(k)) continue; have.add(k);
      links.push({ a: s, b: t, kind: ms.kind, speed: ms.speed, label: ms.label, directed: false, meshId: ms.id, id: `l${links.length}`, bundled: mi.bundled });
    }
  }

  // ---- ELK graph
  const elkNodeOf = new Map<string, ElkNode>();
  const buildLevel = (gid?: string): ElkNode[] => {
    const out: ElkNode[] = [];
    // declaration order: interleave groups and nodes by first appearance
    const { groups, nodes } = childrenOf(gid);
    const items: { order: number; el: ElkNode }[] = [];
    for (const n of nodes) {
      const d = devs.get(n.id)!;
      const el: ElkNode = { id: n.id, width: d.size.w, height: d.size.h, layoutOptions: { 'elk.partitioning.partition': String(d.tier) } };
      elkNodeOf.set(n.id, el); items.push({ order: n.order, el });
    }
    for (const g of groups) {
      const kids = buildLevel(g.id);
      if (!kids.length) continue;
      const minTier = Math.min(...descendants(g.id).map(n => n.tier));
      const el: ElkNode = { id: g.id, children: kids, layoutOptions: { ...GROUP_OPTS, 'elk.partitioning.partition': String(minTier) }, labels: [{ text: g.label, width: textW(g.label, 13), height: 16 }] };
      elkNodeOf.set(g.id, el);
      const firstOrder = Math.min(...descendants(g.id).map(n => n.order));
      items.push({ order: firstOrder, el });
    }
    return items.sort((a, b) => a.order - b.order).map(i => i.el).concat(out);
  };
  const root: ElkNode = { id: 'root', layoutOptions: ROOT_OPTS, children: buildLevel(undefined), edges: [] };
  const elkLinks = links.filter(l => devs.get(l.a)!.tier !== devs.get(l.b)!.tier);
  for (const l of elkLinks) {
    const [s, t] = devs.get(l.a)!.tier < devs.get(l.b)!.tier ? [l.a, l.b] : [l.b, l.a];
    root.edges!.push({ id: l.id, sources: [s], targets: [t] });
  }

  const elk = new ELK();
  let laid: ElkNode;
  try { laid = await elk.layout(root as never) as unknown as ElkNode; }
  catch (e) {
    warn(`ELK failed (${(e as Error).message}); retrying without partitions`);
    const strip = (n: ElkNode) => { if (n.layoutOptions) { delete n.layoutOptions['elk.partitioning.partition']; n.layoutOptions['elk.partitioning.activate'] = 'false'; } n.children?.forEach(strip); };
    strip(root); laid = await elk.layout(root as never) as unknown as ElkNode;
  }

  // ---- absolute boxes
  const abs = new Map<string, Box>(); const rel = new Map<string, Box>();
  const walk = (n: ElkNode, ox: number, oy: number) => {
    for (const c of n.children ?? []) {
      const b = { x: c.x ?? 0, y: c.y ?? 0, w: c.width ?? 0, h: c.height ?? 0 };
      rel.set(c.id, b); abs.set(c.id, { ...b, x: ox + b.x, y: oy + b.y });
      walk(c, ox + b.x, oy + b.y);
    }
  };
  walk(laid, 0, 0);
  const routes = new Map<string, P[]>();
  const collectEdges = (n: ElkNode) => { for (const e of n.edges ?? []) { const s = e.sections?.[0]; if (s) routes.set(e.id, [s.startPoint, ...(s.bendPoints ?? []), s.endPoint]); } n.children?.forEach(collectEdges); };
  collectEdges(laid);

  // ---- polish: restore declaration order within a row (same parent + tier + y), permuting x slots.
  // ELK crossing minimisation sometimes mirrors a row; editors expect "spine-1" left of "spine-2".
  const moved = new Set<string>(); const movedDx = new Map<string, number>();
  const rows = new Map<string, Dev[]>();
  for (const d of devs.values()) { const b = abs.get(d.id); if (!b) continue; const k = `${d.parent}|${d.tier}|${Math.round(b.y)}`; rows.set(k, [...(rows.get(k) ?? []), d]); }
  for (const row of rows.values()) {
    if (row.length < 2) continue;
    const ids = new Set(row.map(d => d.id));
    if (links.some(l => ids.has(l.a) && ids.has(l.b))) continue; // intra-row links: adjacency chosen by ELK matters
    const ws = row.map(d => d.size.w); if (Math.max(...ws) - Math.min(...ws) > 16) continue;
    const slots = row.map(d => abs.get(d.id)!.x + abs.get(d.id)!.w / 2).sort((a, b) => a - b);
    const want = [...row].sort((a, b) => a.order - b.order);
    want.forEach((d, i) => {
      const b = abs.get(d.id)!; const dx = slots[i] - (b.x + b.w / 2);
      if (Math.abs(dx) < 1) return;
      b.x += dx; rel.get(d.id)!.x += dx; moved.add(d.id); movedDx.set(d.id, dx);
    });
  }
  // keep ELK's route, only slide the end segments that attach to a moved node
  if (moved.size) for (const l of elkLinks) {
    const r = routes.get(l.id); if (!r) continue;
    const [s0, t0] = devs.get(l.a)!.tier < devs.get(l.b)!.tier ? [l.a, l.b] : [l.b, l.a];
    const slide = (end: 'start' | 'end', dx: number) => {
      if (r.length === 2) { // straight route: turn into a dog-leg so the other end stays attached
        const [a, b] = r; const my = (a.y + b.y) / 2;
        r.splice(0, 2, a, { x: a.x, y: my }, { x: b.x, y: my }, b);
      }
      const i = end === 'start' ? 0 : r.length - 1, j = end === 'start' ? 1 : r.length - 2;
      const vertical = Math.abs(r[i].x - r[j].x) < 1;
      r[i] = { ...r[i], x: r[i].x + dx };
      if (vertical) r[j] = { ...r[j], x: r[j].x + dx };
    };
    if (moved.has(s0)) slide('start', movedDx.get(s0)!);
    if (moved.has(t0)) slide('end', movedDx.get(t0)!);
  }

  // ---- emit nodes
  const nodes: DNode[] = [];
  const emitGroup = (gid?: string) => {
    for (const g of childrenOf(gid).groups) {
      const b = rel.get(g.id); if (!b) continue;
      nodes.push({ id: g.id, type: 'group', parentId: gid, position: { x: b.x, y: b.y }, width: b.w, height: b.h, data: { label: g.label, tone: g.tone, variant: g.variant, caption: g.caption }, zIndex: -1 } as DNode);
      emitGroup(g.id);
    }
  };
  emitGroup(undefined);
  for (const d of devs.values()) {
    const b = rel.get(d.id); if (!b) continue;
    nodes.push({ id: d.id, type: 'device', parentId: d.parent && rel.has(d.parent) ? d.parent : undefined, position: { x: b.x, y: b.y },
      data: { label: d.label, model: d.model, sublabel: d.sublabel, icon: d.icon2, tone: d.tone, emphasis: d.emphasis, badges: d.badges, width: d.size.w, height: d.size.h } });
  }

  // ---- edges
  const edges: DEdge[] = [];
  const usedKinds = new Set<LinkKind>();
  const center = (id: string) => { const b = abs.get(id)!; return { x: b.x + b.w / 2, y: b.y + b.h / 2 }; };
  const borderPt = (id: string, toward: P): P => {
    const b = abs.get(id)!; const c = center(id); const dx = toward.x - c.x, dy = toward.y - c.y;
    if (!dx && !dy) return c;
    const s = Math.min((b.w / 2) / Math.abs(dx || 1e-9), (b.h / 2) / Math.abs(dy || 1e-9));
    return { x: c.x + dx * s, y: c.y + dy * s };
  };
  const linkLabel = (l: { speed?: string; label?: string }) => [l.speed, l.label].filter(Boolean).join(' · ') || undefined;
  const hopRoute = new Map<string, P[]>(); // pairKey -> polyline (oriented a->b as stored with key `${a}>${b}`)
  const setHop = (a: string, b: string, pts: P[]) => { hopRoute.set(`${a}>${b}`, pts); hopRoute.set(`${b}>${a}`, [...pts].reverse()); };

  for (const l of links) {
    if (l.bundled) continue;
    usedKinds.add(l.kind);
    const data: LinkData = { kind: l.kind, label: l.meshId ? undefined : linkLabel(l), width: speedWidth(l.kind, l.speed) };
    const r = routes.get(l.id);
    if (r && !l.meshId) {
      const [s] = devs.get(l.a)!.tier < devs.get(l.b)!.tier ? [l.a] : [l.b];
      data.points = r; setHop(s, s === l.a ? l.b : l.a, r);
    } else {
      // mesh (canonical straight lines) and same-tier links: straight, border to border
      const ca = center(l.a), cb = center(l.b);
      const pts = [borderPt(l.a, cb), borderPt(l.b, ca)];
      const blocked = !l.meshId && Math.abs(ca.y - cb.y) <= 8 && [...devs.keys()].some(id => {
        if (id === l.a || id === l.b) return false; const b = abs.get(id); if (!b) return false;
        return b.y < ca.y && b.y + b.h > ca.y && b.x + b.w > Math.min(ca.x, cb.x) && b.x < Math.max(ca.x, cb.x);
      });
      if (blocked) {
        // same row with nodes in between: U-route under the row
        const by = Math.max(abs.get(l.a)!.y + abs.get(l.a)!.h, abs.get(l.b)!.y + abs.get(l.b)!.h) + 14;
        const pa = { x: ca.x + 20 * Math.sign(cb.x - ca.x), y: abs.get(l.a)!.y + abs.get(l.a)!.h }, pb = { x: cb.x - 20 * Math.sign(cb.x - ca.x), y: abs.get(l.b)!.y + abs.get(l.b)!.h };
        data.points = [pa, { x: pa.x, y: by }, { x: pb.x, y: by }, pb];
      } else if (!l.meshId && Math.abs(ca.y - cb.y) > 8 && Math.abs(ca.x - cb.x) > 8) {
        // same-tier but different y (other site): orthogonal dog-leg
        const midY = Math.min(abs.get(l.a)!.y, abs.get(l.b)!.y) - 18;
        const pa = { x: ca.x, y: abs.get(l.a)!.y }, pb = { x: cb.x, y: abs.get(l.b)!.y };
        data.points = [pa, { x: pa.x, y: midY }, { x: pb.x, y: midY }, pb];
      } else data.points = pts;
      setHop(l.a, l.b, data.points);
    }
    edges.push({ id: l.id, source: l.a, target: l.b, type: 'link', data });
  }
  // mesh labels for small meshes: one label chip on the first edge
  for (const mi of meshes.filter(m => !m.bundled)) {
    const first = edges.find(e => links.find(l => l.id === e.id)?.meshId === mi.id);
    if (first?.data) first.data.label = linkLabel(mi) ?? `full mesh ${mi.src.length}×${mi.dst.length}`;
  }
  // bundled meshes -> bus bar
  for (const mi of meshes.filter(m => m.bundled)) {
    usedKinds.add(mi.kind);
    const sb = Math.max(...mi.src.map(i => abs.get(i)!.y + abs.get(i)!.h)), tt = Math.min(...mi.dst.map(i => abs.get(i)!.y));
    const busY = Math.round((sb + tt) / 2);
    const xs = [...mi.src, ...mi.dst].map(i => center(i).x);
    const w = speedWidth(mi.kind, mi.speed);
    for (const s of mi.src) edges.push({ id: `${mi.id}-s-${s}`, source: s, target: mi.dst[0], type: 'link', data: { kind: mi.kind, width: w, points: [{ x: center(s).x, y: abs.get(s)!.y + abs.get(s)!.h }, { x: center(s).x, y: busY }] } });
    for (const t of mi.dst) edges.push({ id: `${mi.id}-t-${t}`, source: mi.src[0], target: t, type: 'link', data: { kind: mi.kind, width: w, points: [{ x: center(t).x, y: busY }, { x: center(t).x, y: abs.get(t)!.y }] } });
    edges.push({ id: `${mi.id}-bus`, source: mi.src[0], target: mi.dst[0], type: 'link', data: { kind: mi.kind, width: 5, label: `full mesh ${mi.src.length}×${mi.dst.length}${mi.speed ? ' · ' + mi.speed : ''}${mi.label ? ' · ' + mi.label : ''}`, points: [{ x: Math.min(...xs) - 12, y: busY }, { x: Math.max(...xs) + 12, y: busY }] } });
    for (const s of mi.src) for (const t of mi.dst) setHop(s, t, [{ x: center(s).x, y: abs.get(s)!.y + abs.get(s)!.h }, { x: center(s).x, y: busY }, { x: center(t).x, y: busY }, { x: center(t).x, y: abs.get(t)!.y }]);
  }

  // ---- flows: overlay polylines along existing routes, offset, with step badges
  const flowLines: string[][] = [];
  model.flows.forEach((f, fi) => {
    const tone = f.tone ?? FLOW_TONES[fi % FLOW_TONES.length];
    const off = 6 + fi * 5;
    const hops = f.hops.map(h => ({ ...h, id: resolve(h.node) })).filter(h => h.id && abs.has(h.id!)) as { node: string; text?: string; id: string }[];
    const lines: string[] = [];
    for (let i = 0; i + 1 < hops.length; i++) {
      const a = hops[i].id, b = hops[i + 1].id;
      let pts = hopRoute.get(`${a}>${b}`);
      const linked = !!pts;
      if (!pts) pts = [borderPt(a, center(b)), borderPt(b, center(a))];
      pts = badgeEarly(pts.map(p => ({ x: p.x + off, y: p.y + off * 0.6 })));
      edges.push({ id: `${f.id}-${i}`, source: a, target: b, type: 'link', zIndex: 5, data: { kind: 'flow', tone, step: i + 1, dashed: !linked, points: pts } } as DEdge);
      lines.push(`${i + 1}. ${devs.get(a)!.label} → ${devs.get(b)!.label}${hops[i + 1].text ? ' — ' + hops[i + 1].text : ''}`);
    }
    if (lines.length) { usedKinds.add('flow'); flowLines.push([f.name, ...lines]); }
  });

  // ---- title, side panel, legend
  const topo = { x0: Math.min(...[...abs.values()].map(b => b.x)), y0: Math.min(...[...abs.values()].map(b => b.y)), x1: Math.max(...[...abs.values()].map(b => b.x + b.w)) };
  if (!Number.isFinite(topo.x0)) Object.assign(topo, { x0: 0, y0: 0, x1: 0 });
  nodes.push({ id: '__title', type: 'text', position: { x: topo.x0, y: topo.y0 - 76 }, data: { text: model.title, size: 'lg' } });
  if (model.subtitle) nodes.push({ id: '__subtitle', type: 'text', position: { x: topo.x0, y: topo.y0 - 44 }, data: { text: model.subtitle, size: 'sm', tone: 'slate' } });

  const px = topo.x1 + PANEL_GAP; let py = topo.y0;
  const lineH = (s: string) => Math.ceil(s.length / 56) * 15 + 3;
  const addNote = (id: string, title: string, lines: string[], tone?: Tone, table?: { columns: string[]; rows: string[][] }) => {
    nodes.push({ id, type: 'note', position: { x: px, y: py }, width: PANEL_W, data: { title, lines, table, tone } });
    let h = 46 + lines.reduce((s, l) => s + lineH(l), 0);
    if (table) h += 22 + table.rows.reduce((s, r) => s + Math.max(...r.map((c, j) => Math.ceil(c.length / Math.max(8, 52 / table.columns.length * (j === table.columns.length - 1 ? 1.6 : 0.8))))) * 14 + 7, 0);
    py += Math.ceil(h / 8) * 8 + 24;
  };
  flowLines.forEach((fl, i) => addNote(`__flow${i}`, `Flow: ${fl[0]}`, fl.slice(1), (model.flows[i]?.tone ?? FLOW_TONES[i % FLOW_TONES.length]) ?? 'amber'));
  for (const [i, p] of model.panels.entries()) {
    const tone: Tone | undefined = p.kind === 'risks' ? 'red' : p.kind === 'bom' ? 'blue' : 'slate';
    addNote(`__panel${i}`, p.title, p.lines, tone, p.table);
  }
  // legend: real line swatches (edges with absolute points) + text labels
  const kinds = LINK_KINDS_ORDER.filter(k => usedKinds.has(k));
  if (kinds.length && devs.size) {
    const any = [...devs.keys()][0];
    const lh = 22, h = 44 + kinds.length * lh;
    nodes.push({ id: '__legend', type: 'group', position: { x: px, y: py }, width: PANEL_W, height: h, data: { label: 'Legend', variant: 'zone', tone: 'slate' }, zIndex: -1 } as DNode);
    kinds.forEach((k, i) => {
      const y = py + 46 + i * lh;
      edges.push({ id: `__lg-${k}`, source: any, target: any, type: 'link', data: { kind: k, points: [{ x: px + 16, y }, { x: px + 76, y }] } });
      nodes.push({ id: `__lgt-${k}`, type: 'text', parentId: '__legend', position: { x: 88, y: 46 + i * lh - 8 }, data: { text: LEGEND_TEXT[k], size: 'sm' } });
    });
    py += h + 24;
  }

  const notes = [model.plan ? `PLAN:\n${model.plan.slice(0, 1200)}` : '', model.warnings.length ? `WARNINGS (${model.warnings.length}):\n${model.warnings.slice(0, 40).join('\n')}` : ''].filter(Boolean).join('\n\n');
  return { meta: { title: model.title, concept: 'elk-semantic', prompt: '', notes: notes || undefined }, nodes, edges };
}

// The renderer puts the edge chip at the middle segment (where the link's own label sits).
// Move the flow step badge to ~30% of the first segment by splitting it and padding the start.
function badgeEarly(pts: P[]): P[] {
  if (pts.length < 2) return pts;
  const [p0, p1] = pts; const q = { x: p0.x + (p1.x - p0.x) * 0.6, y: p0.y + (p1.y - p0.y) * 0.6 };
  const rest = [q, ...pts.slice(1)];
  const k = rest.length + 1; // points after padding p0 c times: c + rest.length; need floor((c+rest-1)/2) = c-1
  const c = Math.max(1, k - 1);
  return [...Array(c).fill(p0), ...rest];
}

const LINK_KINDS_ORDER: LinkKind[] = ['physical', 'lag', 'peering', 'wan', 'overlay', 'replication', 'mgmt', 'flow'];
const LEGEND_TEXT: Record<LinkKind, string> = {
  physical: 'Physical link (weight = speed)', lag: 'LAG / port-channel', peering: 'External BGP peering / transit',
  wan: 'WAN / DCI', overlay: 'Overlay (EVPN / VXLAN / tunnel)', replication: 'Storage replication', mgmt: 'Management / OOB', flow: 'Traffic flow (numbered steps)',
};
void LINK_STYLE;
