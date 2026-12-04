// Concept A "Tier Rails": line DSL -> deterministic tier/rail engine -> AppDiagram.
import type { AppDiagram, DEdge, DNode, LinkKind, Tone } from '../../harness/types';
import { parse, type Op } from './parse';
import { layout, type Ent } from './layout';
import { borderToward, containerAnchor, ctr, inflate, offsetPoly, orthoRoute, polyClear, polyLen, Channels, type Obstacle, type P } from './geom';

const KIND: Record<Op, LinkKind> = { '--': 'physical', '==': 'lag', '~~': 'overlay', '..': 'mgmt', '>>': 'replication', '-w-': 'wan', '-p-': 'peering' };
type Route = { id: string; kind: LinkKind; label?: string; src: string; tgt: string; ua: string; ub: string; da: string; db: string; pts: P[]; floating: boolean; width?: number; group: string; tone?: Tone };

export async function compile(irText: string): Promise<AppDiagram> {
  const ir = parse(irText);
  const L = layout(ir);
  const lints = ir.lints;
  const { devs, ents } = L;
  const unitOf = (e: Ent) => (e.kind === 'member' ? e.id.replace(/\.[12]$/, '') : e.id);
  const isContainer = (e: Ent) => e.kind === 'grp' || e.kind === 'site';
  const rfNode = (e: Ent): string => {
    if (e.kind === 'site') return [...devs.values()].find(d => d.site === e.id)?.id ?? '';
    return e.devs[0] ?? '';
  };
  // obstacles: devices, inner groups, sites
  const allObs: (Obstacle & { owner: string[] })[] = [];
  for (const d of devs.values()) allObs.push({ id: d.id, r: inflate({ x1: d.ax, y1: d.ay, x2: d.ax + d.w, y2: d.ay + d.h }, 10), owner: [d.parent, d.site] });
  for (const c of L.cells.values()) if (c.kind === 'grp') allObs.push({ id: c.id, r: inflate({ x1: c.ax, y1: c.ay, x2: c.ax + c.w, y2: c.ay + c.h }, 6), owner: [c.site] });
  for (const s of L.sites) allObs.push({ id: s.def.id, r: inflate({ x1: s.x, y1: s.y, x2: s.x + s.w, y2: s.y + s.h }, 4), owner: [] });
  const ancestors = (e: Ent): string[] => {
    if (e.kind === 'site') return [e.id];
    if (e.kind === 'grp') return [e.id, e.site];
    const d = devs.get(e.devs[0])!; return [d.id, d.parent, d.site];
  };
  const obstaclesFor = (a: Ent, b: Ent) => { const ex = new Set([...ancestors(a), ...ancestors(b)]); return allObs.filter(o => !ex.has(o.id)); };
  const channels = new Channels();

  // geometry for one connection between two concrete endpoints (device or container)
  const connect = (a: Ent, b: Ent, group: string, allowOrtho = true, anyAngle = false): { pts: P[]; floating: boolean } => {
    const ra = L.entRect(a), rb = L.entRect(b); const ca = isContainer(a), cb = isContainer(b);
    let pa: P, pb: P;
    if (!ca && !cb) { pa = borderToward(ra, ctr(rb)); pb = borderToward(rb, ctr(ra)); }
    else if (!ca) { pb = containerAnchor(rb, ctr(ra)); pa = borderToward(ra, pb); }
    else if (!cb) { pa = containerAnchor(ra, ctr(rb)); pb = borderToward(rb, pa); }
    else { pa = containerAnchor(ra, ctr(rb)); pb = containerAnchor(rb, pa); }
    const obs = obstaclesFor(a, b);
    const dx = Math.abs(pb.x - pa.x), dy = Math.abs(pb.y - pa.y);
    const angleOk = anyAngle || dy < 8 || dx <= dy * 2.75; // <= ~70 deg from vertical, or horizontal
    if (polyClear([pa, pb], obs) && (angleOk || !allowOrtho)) return { pts: [pa, pb], floating: !ca && !cb };
    if (allowOrtho) {
      const s = ca ? pa : ctr(ra), t = cb ? pb : ctr(rb);
      const soft = a.site !== b.site ? [a.site, b.site].map(id => L.sites.find(x => x.def.id === id)!).map(x => inflate({ x1: x.x, y1: x.y, x2: x.x + x.w, y2: x.y + x.h }, -24)) : undefined;
      const r = orthoRoute(s, t, { srcRect: ca ? undefined : ra, tgtRect: cb ? undefined : rb, obstacles: obs, channels, group, soft });
      if (r && r.length >= 2) { channels.add(r, group); return { pts: r, floating: false }; }
    }
    if (!polyClear([pa, pb], obs)) lints.push(`EDGE_BLOCKED ${a.id}->${b.id} drawn straight`);
    return { pts: [pa, pb], floating: !ca && !cb };
  };
  const member = (id: string) => ents.get(id)!;
  const nearest = (A: Ent, B: Ent): [Ent, Ent] => {
    const as = A.kind === 'pair' ? A.devs.map(member) : [A], bs = B.kind === 'pair' ? B.devs.map(member) : [B];
    let best: [Ent, Ent] = [as[0], bs[0]], bd = Infinity;
    for (const x of as) for (const y of bs) { const p = ctr(L.entRect(x)), q = ctr(L.entRect(y)); const d = Math.hypot(p.x - q.x, p.y - q.y); if (d < bd - 0.5) { bd = d; best = [x, y]; } }
    return best;
  };

  const routes: Route[] = [];
  const nameOf = (e: Ent) => e.kind === 'site' ? L.sites.find(s => s.def.id === e.id)!.def.label : e.kind === 'grp' ? e.cell!.item.label : e.kind === 'pair' ? e.cell!.item.label : devs.get(e.devs[0])?.data.label ?? e.id;
  let eid = 0;
  const addRoute = (a: Ent, b: Ent, kind: LinkKind, label: string | undefined, group: string, extra: Partial<Route> = {}, allowOrtho = true) => {
    const g = connect(a, b, group, allowOrtho);
    routes.push({ id: `e${eid++}`, kind, label, src: rfNode(a), tgt: rfNode(b), ua: unitOf(a), ub: unitOf(b), da: a.devs[0] ?? a.id, db: b.devs[0] ?? b.id, pts: g.pts, floating: g.floating, group, ...extra });
  };

  // pair peer-links
  for (const c of L.cells.values()) if (c.kind === 'pair') {
    const [d1, d2] = c.devs.map(d => d.dev);
    const lbl = ['pop', 'edge', 'ext', 'core'].includes(c.tier) ? 'HA' : 'MLAG';
    const y = d1.ay + d1.h / 2;
    routes.push({ id: `e${eid++}`, kind: 'lag', label: lbl, src: d1.id, tgt: d2.id, ua: c.id, ub: c.id, da: d1.id, db: d2.id, pts: [{ x: d1.ax + d1.w, y }, { x: d2.ax, y }], floating: true, group: c.id, width: 2 });
  }

  // meshes: fan (<=16) / bus (17..48) / bundle (>48)
  for (const m of ir.meshes) {
    const sid = m.ta.includes('.') ? m.ta.split('.')[0] : m.scope;
    const sl = L.sites.find(s => s.def.id === sid);
    const ta = m.ta.split('.').pop()!, tb = m.tb.split('.').pop()!;
    const ra = sl?.rows.find(r => r.tier === ta), rb = sl?.rows.find(r => r.tier === tb);
    if (!sl || !ra || !rb) { lints.push(`L${m.line} BAD_MESH ${m.ta} ${m.tb}`); continue; }
    const memA = ra.cells.filter(c => c.kind !== 'grp').flatMap(c => c.devs.map(d => d.dev));
    const memB = rb.cells.filter(c => c.kind !== 'grp').flatMap(c => c.devs.map(d => d.dev));
    const n = memA.length * memB.length; const kind = KIND[m.op]; const grp = `mesh${m.line}${sid}`;
    if (!n) continue;
    const [top, bot] = (L.tierIdx.get(ta)! <= L.tierIdx.get(tb)!) ? [memA, memB] : [memB, memA];
    if (n <= 16) {
      let first = true; const mid = Math.floor(top.length / 2);
      for (let i = 0; i < top.length; i++) for (const b of bot) {
        const lab = first && i === mid && b === bot[Math.floor(bot.length / 2)] ? m.label : undefined;
        addRoute(ents.get(top[i].id)!, ents.get(b.id)!, kind, lab, grp, { width: 1.25 }, false);
        if (lab) first = false;
      }
      if (first && m.label) routes[routes.length - 1].label = m.label;
    } else {
      const yTop = Math.max(...top.map(d => d.ay + d.h)), yBot = Math.min(...bot.map(d => d.ay));
      const yb = Math.round((yTop + yBot) / 2 / 8) * 8;
      const xs = [...top, ...bot].map(d => d.ax + d.w / 2);
      if (n <= 48) {
        const label = `full mesh ×${n}${m.label ? ' · ' + m.label : ''}`;
        routes.push({ id: `e${eid++}`, kind, label, src: top[0].id, tgt: bot[0].id, ua: grp, ub: grp, da: '', db: '', pts: [{ x: Math.min(...xs) - 8, y: yb }, { x: Math.max(...xs) + 8, y: yb }], floating: false, group: grp, width: 4 });
        for (const d of top) routes.push({ id: `e${eid++}`, kind, src: d.id, tgt: bot[0].id, ua: grp, ub: grp, da: '', db: '', pts: [{ x: d.ax + d.w / 2, y: d.ay + d.h }, { x: d.ax + d.w / 2, y: yb }], floating: false, group: grp, width: 1.5 });
        for (const d of bot) routes.push({ id: `e${eid++}`, kind, src: top[0].id, tgt: d.id, ua: grp, ub: grp, da: '', db: '', pts: [{ x: d.ax + d.w / 2, y: yb }, { x: d.ax + d.w / 2, y: d.ay }], floating: false, group: grp, width: 1.5 });
      } else {
        const cxT = (Math.min(...top.map(d => d.ax)) + Math.max(...top.map(d => d.ax + d.w))) / 2;
        const cxB = (Math.min(...bot.map(d => d.ax)) + Math.max(...bot.map(d => d.ax + d.w))) / 2;
        routes.push({ id: `e${eid++}`, kind, label: `${n}× full mesh${m.label ? ' · ' + m.label : ''}`, src: top[0].id, tgt: bot[0].id, ua: grp, ub: grp, da: '', db: '', pts: [{ x: cxT, y: yTop }, { x: cxB, y: yBot }], floating: false, group: grp, width: 8 });
      }
      channels.add([{ x: Math.min(...xs), y: yb }, { x: Math.max(...xs), y: yb }], grp);
    }
  }

  // explicit links (shortest/straight first, so later ones route around)
  const linkJobs = ir.links.map(l => {
    const A = L.resolve(l.a, l.scope), B = L.resolve(l.b, l.scope);
    if (!A || !B) { lints.push(`L${l.line} UNKNOWN_REF ${!A ? l.a : l.b}${didYouMean(!A ? l.a : l.b)}`); return null; }
    const d = Math.hypot(ctr(L.entRect(A)).x - ctr(L.entRect(B)).x, ctr(L.entRect(A)).y - ctr(L.entRect(B)).y);
    return { l, A, B, d };
  }).filter((x): x is NonNullable<typeof x> => !!x).sort((a, b) => (a.l.op === '..' ? 1 : 0) - (b.l.op === '..' ? 1 : 0) || a.d - b.d);
  function didYouMean(ref: string) {
    const last = ref.split('.').pop()!; const c = [...ents.keys()].filter(k => k.split('.').includes(last)).slice(0, 3);
    return c.length ? ` (did you mean ${c.join(', ')}?)` : '';
  }
  const summarized: string[] = [];
  for (const { l, A, B } of linkJobs) {
    const kind = KIND[l.op]; const grp = `L${l.line}`;
    if (kind === 'mgmt') {
      // management links must not wrap around whole sites: draw when short, otherwise summarise in the legend
      const [x, y] = nearest(A, B); const g = connect(x, y, grp);
      const p0 = g.pts[0], p1 = g.pts[g.pts.length - 1];
      if (polyLen(g.pts) > 1.5 * (Math.abs(p1.x - p0.x) + Math.abs(p1.y - p0.y)) + 120) { summarized.push(`${nameOf(A)} → ${nameOf(B)}${l.label ? ' (' + l.label + ')' : ''}`); continue; }
      routes.push({ id: `e${eid++}`, kind, label: l.label, src: rfNode(x), tgt: rfNode(y), ua: unitOf(x), ub: unitOf(y), da: x.devs[0] ?? x.id, db: y.devs[0] ?? y.id, pts: g.pts, floating: g.floating, group: grp });
      continue;
    }
    const ra = L.entRect(A), rb = L.entRect(B);
    const horizontal = Math.abs(ctr(ra).y - ctr(rb).y) < 24;
    const vertical = L.rowOf.get(A.site) !== L.rowOf.get(B.site) || A.tier !== B.tier;
    let pairs: [Ent, Ent][];
    if (kind === 'overlay' || kind === 'replication') pairs = [nearest(A, B)];
    else if (A.kind === 'pair' && B.kind === 'pair') {
      if (horizontal || !vertical) pairs = [nearest(A, B)];
      else if (A.site === B.site) pairs = A.devs.flatMap(x => B.devs.map(y => [member(x), member(y)] as [Ent, Ent]));
      else pairs = [[member(A.devs[0]), member(B.devs[0])], [member(A.devs[1]), member(B.devs[1])]];
    } else if (A.kind === 'pair' || B.kind === 'pair') {
      const P = A.kind === 'pair' ? A : B, O = A.kind === 'pair' ? B : A;
      if (horizontal || A.site !== B.site) pairs = [nearest(A, B)];
      else pairs = P.devs.map(x => (P === A ? [member(x), O] : [O, member(x)]) as [Ent, Ent]);
    } else pairs = [[A, B]];
    const before = routes.length;
    pairs.forEach(([x, y], i) => addRoute(x, y, kind, i === 0 ? l.label : undefined, grp));
    // dual-homed V / 2x2 where some leg had to detour: collapse to one consistent route between the nearest members
    if (pairs.length > 1 && routes.slice(before).some(r => !r.floating)) {
      routes.splice(before); const [x, y] = nearest(A, B); addRoute(x, y, kind, l.label, grp);
    }
  }

  // separate parallel edges between the same two endpoints
  const byPair = new Map<string, Route[]>();
  for (const r of routes) if (r.da && r.db) { const k = [r.da, r.db].sort().join('|'); if (!byPair.has(k)) byPair.set(k, []); byPair.get(k)!.push(r); }
  for (const rs of byPair.values()) if (rs.length > 1) rs.forEach((r, i) => {
    const flip = r.da > r.db ? -1 : 1;
    r.pts = offsetPoly(r.pts, flip * (i - (rs.length - 1) / 2) * 10); r.floating = false;
  });

  // risks -> badges
  const riskPanel = ir.panels.find(p => p.kind === 'risks' || p.kind === 'risk');
  riskPanel?.items.forEach((it, i) => {
    if (!it.ref) return;
    const e = L.resolve(it.ref);
    if (!e) { lints.push(`L${riskPanel.line} UNKNOWN_REF risk @${it.ref}${didYouMean(it.ref)}`); return; }
    const targets = e.kind === 'site' ? [] : e.kind === 'grp' ? e.devs.slice(0, 1) : e.devs;
    for (const id of targets) { const d = devs.get(id)!; d.data.badges = [`⚠${i + 1}`, ...(d.data.badges ?? [])].slice(0, 3); }
  });

  // flows: overlay offset parallel to the topology route (or a fresh route), numbered step badges
  const flowEdges: DEdge[] = []; const flowNotes: { title: string; lines: string[]; tone: Tone }[] = [];
  const FLOW_TONES: Tone[] = ['red', 'purple', 'teal'];
  ir.flows.forEach((f, fi) => {
    const tone = f.tone ?? FLOW_TONES[fi % 3]; const off = [8, -8, 16][fi] ?? 0;
    const hops = f.hops.map(h => ({ h, e: L.resolve(h) }));
    const bad = hops.filter(x => !x.e); bad.forEach(x => lints.push(`L${f.line} UNKNOWN_REF flow ${x.h}${didYouMean(x.h)}`));
    const hs = hops.filter(x => x.e).map(x => x.e!);
    const lines: string[] = [];
    let cur: string | undefined;
    for (let i = 0; i + 1 < hs.length; i++) {
      const u = hs[i], v = hs[i + 1];
      const cand = routes.filter(r => r.ua !== r.ub && ((r.ua === unitOf(u) && r.ub === unitOf(v)) || (r.ua === unitOf(v) && r.ub === unitOf(u))));
      let pts: P[] | undefined; let src = '', tgt = '';
      const pick = cand.find(r => cur && (r.da === cur || r.db === cur)) ?? cand[0];
      if (pick) {
        const fwd = pick.ua === unitOf(u);
        pts = fwd ? pick.pts : [...pick.pts].reverse(); src = fwd ? pick.src : pick.tgt; tgt = fwd ? pick.tgt : pick.src; cur = fwd ? pick.db : pick.da;
      } else {
        const [x, y] = nearest(cur && u.kind === 'pair' && u.devs.includes(cur) ? member(cur) : u, v);
        const g = connect(x, y, `flow${fi}-${i}`, true, true);
        pts = g.pts; src = rfNode(x); tgt = rfNode(y); cur = y.devs[0];
        lints.push(`L${f.line} FLOW_GAP ${u.id}>${v.id} no link, routed free`);
      }
      const op = offsetPoly(pts, off);
      flowEdges.push({ id: `flow-${f.id}-${i}`, source: src, target: tgt, type: 'link', zIndex: 5, markerEnd: { type: 'arrowclosed' as never, color: toneHex(tone), width: 16, height: 16 },
        data: { kind: 'flow', tone, step: i + 1, points: labelAt(op, fi === 0 ? 0.28 : 0.72) } });
      lines.push(`${i + 1}. ${nameOf(u)} → ${nameOf(v)}`);
    }
    flowNotes.push({ title: `Flow: ${f.label}`, lines, tone });
  });

  // ---- emit nodes
  const nodes: DNode[] = [];
  for (const s of L.sites) nodes.push({ id: s.def.id, type: 'group', position: { x: s.x, y: s.y }, width: s.w, height: s.h, zIndex: -2,
    data: { label: s.def.label, tone: s.def.tone ?? 'slate', variant: s.def.kind === 'band' ? 'zone' : s.def.kind, caption: s.def.caption } });
  const site = (id: string) => L.sites.find(s => s.def.id === id)!;
  // cluster ids can collide with a device id (e.g. zone `org` holding device `org`): namespace them
  const gid = (id: string) => devs.has(id) ? `${id}~grp` : id;
  for (const c of L.cells.values()) if (c.kind === 'grp') {
    const s = site(c.site);
    nodes.push({ id: gid(c.id), type: 'group', parentId: s.def.id, position: { x: c.ax - s.x, y: c.ay - s.y }, width: c.w, height: c.h, zIndex: -1,
      data: { label: c.item.label, tone: c.item.tone ?? 'slate', variant: 'cluster' } });
  }
  for (const d of devs.values()) {
    const par = d.parent === d.site ? site(d.site) : null; const c = par ? null : L.cells.get(d.parent)!;
    const px = par ? par.x : c!.ax, py = par ? par.y : c!.ay;
    nodes.push({ id: d.id, type: 'device', parentId: par ? d.parent : gid(d.parent), position: { x: d.ax - px, y: d.ay - py }, data: d.data });
  }
  // tier labels in the left gutter of each macro row
  const tierLabel = new Map(ir.tiers.map(t => [t.id, t.label]));
  const minX = Math.min(0, ...L.sites.map(s => s.x));
  for (const [row, rails] of L.rails) {
    const rowSites = L.sites.filter(s => s.def.row === row); const left = Math.min(...rowSites.map(s => s.x));
    for (const r of rails) {
      const txt = (tierLabel.get(r.tier) ?? r.tier).toUpperCase();
      nodes.push({ id: `tier-${row}-${r.tier}`, type: 'text', position: { x: left - 24 - Math.ceil(txt.length * 7.4), y: r.y + r.h / 2 - 8 }, selectable: false, data: { text: txt, size: 'sm', tone: 'slate' } });
    }
  }
  const topoTop = Math.min(...L.sites.map(s => s.y)), topoRight = Math.max(...L.sites.map(s => s.x + s.w)), topoBottom = Math.max(...L.sites.map(s => s.y + s.h));
  nodes.push({ id: 'title', type: 'text', position: { x: minX, y: topoTop - 112 }, data: { text: ir.title, size: 'xl' } });
  if (ir.sub) nodes.push({ id: 'subtitle', type: 'text', position: { x: minX, y: topoTop - 64 }, data: { text: ir.sub, size: 'md', tone: 'slate' } });

  // ---- side rail
  const kindsUsed = new Set(routes.map(r => r.kind));
  const LEG: Partial<Record<LinkKind, string>> = {
    physical: 'thin grey solid — physical link', lag: 'thick dark solid — LAG / MLAG peer-link', overlay: 'violet dashed — overlay (EVPN / BGP)',
    mgmt: 'grey dotted — management / telemetry', replication: 'teal dashed — storage replication', peering: 'blue solid — external peering / transit', wan: 'slate long-dash — WAN / DCI / backbone',
  };
  const legend = [...kindsUsed].map(k => LEG[k]).filter((x): x is string => !!x);
  if (routes.some(r => r.width === 4)) legend.push('thick horizontal rail — collapsed full mesh (bus)');
  const tonesUsed = new Set([...devs.values()].map(d => d.data.tone));
  if (tonesUsed.has('amber')) legend.push('amber device — R-series, deep buffer / VOQ');
  if (tonesUsed.has('blue')) legend.push('blue device — X-series, low latency / high radix');
  if (ir.flows.length) legend.push('numbered arrows — flow steps (see flow cards)');
  if (riskPanel?.items.some(i => i.ref)) legend.push('⚠n badge — risk n (see risks)');
  legend.push('×N — representative node for N instances');
  if (summarized.length) legend.push(`mgmt / telemetry (not drawn): ${summarized.join('; ')}`);
  type NoteSpec = { id: string; title: string; lines?: string[]; table?: { columns: string[]; rows: string[][] }; tone?: Tone };
  const notes: NoteSpec[] = [{ id: 'legend', title: 'Legend', lines: legend, tone: 'slate' }];
  flowNotes.forEach((f, i) => notes.push({ id: `flownote${i}`, title: f.title, lines: f.lines, tone: f.tone }));
  const order = ['bom', 'risks', 'risk', 'day2', 'notes'];
  [...ir.panels].sort((a, b) => (order.indexOf(a.kind) + 9) % 9 - (order.indexOf(b.kind) + 9) % 9).forEach((p, i) => {
    const tone: Tone = p.kind.startsWith('risk') ? 'red' : p.kind === 'bom' ? 'blue' : p.kind === 'day2' ? 'green' : 'slate';
    if (p.columns?.length || p.rows.length) {
      const cols = p.columns?.length ? p.columns : p.rows[0].map((_, j) => `col${j + 1}`);
      notes.push({ id: `panel${i}`, title: p.title, table: { columns: cols, rows: p.rows.map(r => cols.map((_, j) => r[j] ?? '')) }, tone, lines: p.items.length ? p.items.map(x => x.text) : undefined });
    } else notes.push({ id: `panel${i}`, title: p.title, lines: p.items.map((x, j) => (p.kind.startsWith('risk') ? `⚠${j + 1} ${x.text}` : x.text)), tone });
  });
  const NW = 400;
  const estH = (n: NoteSpec) => {
    const per = Math.floor((NW - 40) / 5.9);
    let h = 26 + 24;
    for (const l of n.lines ?? []) h += Math.ceil(Math.max(1, l.length) / per) * 15 + 4;
    if (n.table) {
      const cw = (NW - 24) / n.table.columns.length; const cpl = Math.max(4, Math.floor((cw - 8) / 5.6));
      h += 22; for (const r of n.table.rows) h += Math.max(...r.map(c => Math.ceil(Math.max(1, c.length) / cpl))) * 14 + 8;
    }
    return Math.ceil(h / 8) * 8 + 8;
  };
  const topoH = topoBottom - topoTop;
  let nx = topoRight + 96, ny = topoTop;
  for (const n of notes) {
    const h = estH(n);
    if (ny > topoTop && ny + h > topoTop + Math.max(topoH, 700) * 1.15) { nx += NW + 24; ny = topoTop; }
    nodes.push({ id: n.id, type: 'note', position: { x: nx, y: ny }, width: NW, data: { title: n.title, lines: n.lines, table: n.table, tone: n.tone } });
    ny += h + 16;
  }

  // ---- emit edges
  const edges: DEdge[] = routes.map(r => ({
    id: r.id, source: r.src, target: r.tgt, type: 'link', zIndex: r.kind === 'lag' && r.ua === r.ub ? 2 : 1,
    data: { kind: r.kind, label: r.label, width: r.width, tone: r.tone, points: r.floating ? undefined : r.pts.map(p => ({ x: Math.round(p.x), y: Math.round(p.y) })) },
  }));
  edges.push(...flowEdges);
  if (ir.plan.length) lints.unshift(`PLAN: ${ir.plan.join(' / ')}`);
  return { meta: { title: ir.title, concept: 'tier-rails', prompt: '', notes: lints.join('\n') || undefined }, nodes, edges };
}

function toneHex(t: Tone) {
  return ({ neutral: '#1f2937', slate: '#334155', blue: '#1d4ed8', green: '#15803d', amber: '#b45309', red: '#b91c1c', purple: '#7e22ce', teal: '#0f766e', pink: '#be185d' } as Record<Tone, string>)[t];
}
// The harness places a label at the middle segment of `points`; insert a tiny segment at fraction f and pad so it is the middle one.
function labelAt(pts: P[], f: number): P[] {
  const total = polyLen(pts); if (total < 1) return pts;
  let target = total * f; let k = 0;
  for (; k + 1 < pts.length; k++) { const l = Math.hypot(pts[k + 1].x - pts[k].x, pts[k + 1].y - pts[k].y); if (target <= l) break; target -= l; }
  if (k + 1 >= pts.length) return pts;
  const a = pts[k], b = pts[k + 1]; const l = Math.hypot(b.x - a.x, b.y - a.y) || 1; const e = Math.min(1, l / 4);
  const at = (t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const p1 = at(Math.max(0, (target - e) / l)), p2 = at(Math.min(1, (target + e) / l));
  let pre = [...pts.slice(0, k + 1), p1], suf = [p2, ...pts.slice(k + 1)];
  // middle segment index = floor((n-1)/2) must equal pre.length-1
  while (Math.floor((pre.length + suf.length - 1) / 2) < pre.length - 1) suf = [...suf, suf[suf.length - 1]];
  while (Math.floor((pre.length + suf.length - 1) / 2) > pre.length - 1) pre = [pre[0], ...pre];
  return [...pre, ...suf];
}
