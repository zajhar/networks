// Concept A "Tier Rails": line DSL -> deterministic tier/rail engine -> AppDiagram.
import type { AppDiagram, DEdge, DNode, LinkKind, Tone } from '../../harness/types';
import { parse, type Op } from './parse';
import { layout, K, type Ent, type Layout, type LayoutOpts } from './layout';
import { borderToward, containerAnchor, ctr, inflate, rect, offsetPoly, orthoRoute, polyClear, polyLen, Channels, type Obstacle, type P, type Rect } from './geom';

const KIND: Record<Op, LinkKind> = { '--': 'physical', '==': 'lag', '~~': 'overlay', '..': 'mgmt', '>>': 'replication', '-w-': 'wan', '-p-': 'peering' };
type Route = { labelPos?: P; id: string; kind: LinkKind; label?: string; src: string; tgt: string; ua: string; ub: string; da: string; db: string; pts: P[]; floating: boolean; width?: number; group: string; tone?: Tone; blocked?: boolean; detour?: boolean };

export type LayoutOverride = Record<string, { x: number; y: number; w?: number; h?: number }>;
// Edge style policy (see knowledge/32-edge-styles.md):
//   hybrid   straight when clear and not too flat, else obstacle-avoiding orthogonal (the engine behaviour before round 6)
//   auto     (default) per tier pair: straight for short near-vertical drops, orthogonal elbows (shared-trunk "comb") for fan-outs,
//            shallow or long links and inter-site links; full-mesh fans stay straight diagonals
//   ortho    elbows / orthogonal everywhere, meshes always as a bus
//   straight straight at any angle when clear, else orthogonal
//   octi     octilinear (vertical / 45° / vertical) when the gap allows, else orthogonal
export type EdgeStyle = 'hybrid' | 'auto' | 'ortho' | 'straight' | 'octi';
export const EDGE_STYLES: EdgeStyle[] = ['hybrid', 'auto', 'ortho', 'straight', 'octi'];
export type CompileOpts = { override?: LayoutOverride; edges?: EdgeStyle; layout?: LayoutOpts };
const isStyle = (v: unknown): v is EdgeStyle => typeof v === 'string' && (EDGE_STYLES as string[]).includes(v);
// process-wide default: DIAGRAM_EDGES env on the server / CLI, ?edges= in the browser (setDefaultEdgeStyle), else auto
// (round 6: auto beat hybrid 12 W / 2 T / 0 L blind on the tuning set and 7 W / 4 L / 1 T held-out; hybrid = previous engine)
let defaultEdges: EdgeStyle = (() => { const v = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.DIAGRAM_EDGES; return isStyle(v) ? v : 'auto'; })();
export function setDefaultEdgeStyle(v: unknown): EdgeStyle { if (isStyle(v)) defaultEdges = v; return defaultEdges; }
export const defaultEdgeStyle = () => defaultEdges;
// layout options (round 7): 'refined' (default) = LAYOUT_DEFAULT, 'classic' = the engine before round 7 (byte-identical);
// DIAGRAM_LAYOUT env on the server / CLI, ?layout= in the browser (setDefaultLayout), compile(ir, { layout }) per call
export const LAYOUT_DEFAULT: LayoutOpts = { weights: true, reorder: true, mirror: true, labels: true };
const layoutOf = (v: unknown): LayoutOpts | undefined => (v === 'classic' ? {} : v === 'refined' ? LAYOUT_DEFAULT : undefined);
let defaultLayout: LayoutOpts = layoutOf((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.DIAGRAM_LAYOUT) ?? LAYOUT_DEFAULT;
export function setDefaultLayout(v: unknown): LayoutOpts { defaultLayout = layoutOf(v) ?? defaultLayout; return defaultLayout; }

export async function compile(irText: string, opts: CompileOpts = {}): Promise<AppDiagram> {
  const ir = parse(irText);
  const lo = opts.layout ?? defaultLayout;
  const L = layout(ir, lo);
  const lints = ir.lints;
  const { devs, ents } = L;
  const O = opts.override;
  if (O) applyOverride(L, O, lints);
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
  const style: EdgeStyle = opts.edges ?? defaultEdges;
  const devOf = (e: Ent) => e.devs[0] ?? e.id;
  // fan-out per unit and direction (+1 = partners below, -1 = above, 0 = same row), filled from the link list before routing
  const fan = new Map<string, Set<string>>();
  const fanN = (u: string, dir: number) => fan.get(`${u}|${dir}`)?.size ?? 0;
  const elbowPairs = new Set<string>(); // auto: site|tierA|tierB whose links are all drawn as elbows (one style per tier pair)
  const tierKey = (a: Ent, b: Ent) => a.site === b.site && a.tier !== b.tier ? `${a.site}|${[a.tier, b.tier].sort().join('|')}` : '';
  const offAxis = (a: P, b: P) => { const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y); return { fromV: Math.atan2(dx, dy) * 180 / Math.PI, fromH: Math.atan2(dy, dx) * 180 / Math.PI }; };

  // Orthogonal elbow between two entities: port -> track in the gap -> port. Vertical (rows) or horizontal (side by side).
  // Ports: a unit fanning out to >= 2 partners on that side keeps one centre port (shared trunk, org-chart comb); a unit
  // reached from >= 2 partners spreads its ports toward each partner so merging links stay distinguishable.
  const fanW = (u: string, dir: number) => [...(fan.get(`${u}|${dir}`) ?? [])].reduce((n, v) => n + (ents.get(v)?.kind === 'pair' ? 2 : 1), 0);
  const siteInner = L.sites.map(x => ({ id: x.def.id, r: inflate({ x1: x.x, y1: x.y, x2: x.x + x.w, y2: x.y + x.h }, -24) }));
  const elbow = (a: Ent, b: Ent, group: string, obs: Obstacle[]): { pts: P[]; tok: string } | null => {
    const ra = L.entRect(a), rb = L.entRect(b);
    const vert = ra.y2 <= rb.y1 - 20 || rb.y2 <= ra.y1 - 20; const horiz = !vert && (ra.x2 <= rb.x1 - 20 || rb.x2 <= ra.x1 - 20);
    if (!vert && !horiz) return null;
    // work in a frame where the main axis is y (swap x/y for side-by-side)
    const sw = (p: P): P => (vert ? p : { x: p.y, y: p.x });
    const sr = (r: Rect): Rect => (vert ? r : { x1: r.y1, y1: r.x1, x2: r.y2, y2: r.x2 });
    const A = sr(ra), B = sr(rb); const aUp = A.y2 <= B.y1;
    const [U, D, eu, ed] = aUp ? [A, B, a, b] : [B, A, b, a];
    const cu = (U.x1 + U.x2) / 2, cd = (D.x1 + D.x2) / 2;
    const dirU = vert ? 1 : 2, dirD = vert ? -1 : -2;
    const portX = (r: Rect, e: Ent, c: number, partner: number, n: number, trunk: boolean) => {
      // a link to a whole site / group drops straight in when the partner is above it, else lands on the container's centre
      // (clamping to the nearest edge piles every such link into the gap between neighbouring sites: held-out h4)
      // (several such links get ports spread from the centre toward their partners, so they never share a drop: confirm round c1)
      if (isContainer(e)) { if (partner >= r.x1 + 16 && partner <= r.x2 - 16) return partner; const m = (r.x1 + r.x2) / 2, lim = (r.x2 - r.x1) / 2 - 16; return m + Math.max(-lim, Math.min(lim, (partner - m) * 0.15)); }
      if (trunk || n < 2) return c;
      const lim = (r.x2 - r.x1) / 2 - 12; return c + Math.max(-lim, Math.min(lim, (partner - c) * 0.3));
    };
    // upper side: a unit fanning out to >= 2 partners keeps one centre port (shared trunk); a pair member counts as its own port
    const nu = eu.kind === 'member' ? 1 : fanN(unitOf(eu), dirU), nd = fanW(unitOf(ed), dirD) + (eu.kind === 'member' ? 1 : 0);
    const xu = portX(U, eu, cu, cd, nu, nu >= 2), xd = portX(D, ed, cd, xu, nd, false);
    // only links leaving the same trunk port may share its track; links merging into a spread port never do
    const tok = Math.abs(xu - cu) < 0.5 && !isContainer(eu) && (style !== 'auto' || (eu.kind !== 'member' && a.site === b.site)) ? `${group} n:${devOf(eu)}` : group;
    const pu = { x: xu, y: U.y2 }, pd = { x: xd, y: D.y1 };
    const back = (pts: P[]) => { const r = pts.map(sw); return aUp ? r : r.reverse(); };
    if (Math.abs(xu - xd) < 3) { const pts = back([pu, { x: xu, y: pd.y }]); return polyClear(pts, obs) ? { pts, tok } : null; }
    const g1 = U.y2, g2 = D.y1; const mid = Math.round((g1 + g2) / 2 / 2) * 2;
    // between sites the gap is shared by many links: below 64 px their tracks (8 px apart) merge into one band (round 6: big, held-out h4)
    if (style === 'auto' && a.site !== b.site && g2 - g1 < 64) return null;
    for (let k = 0; k < 9; k++) {
      const ym = mid + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 8;
      if (ym < g1 + 10 || ym > g2 - 10) continue;
      const pts = back([pu, { x: xu, y: ym }, { x: xd, y: ym }, pd]);
      const h0 = sw({ x: xu, y: ym }), h1 = sw({ x: xd, y: ym });
      if (channels.busy(h0, h1, tok) || !polyClear(pts, obs)) continue;
      if (channels.busy(sw(pu), sw({ x: xu, y: ym }), tok) || channels.busy(sw({ x: xd, y: ym }), sw(pd), tok)) return null; // a drop already used by another link
      // a trunk between two sites must run in the gap between them, not through a third site's (or their own) interior
      if (a.site !== b.site && siteInner.some(x => polyClear([h0, h1], [{ id: x.id, r: x.r }]) === false)) continue;
      return { pts, tok };
    }
    return null;
  };
  // Octilinear: vertical, one 45-degree run across the gap, vertical (or the same sideways)
  const octi = (a: Ent, b: Ent, obs: Obstacle[]): P[] | null => {
    const ra = L.entRect(a), rb = L.entRect(b);
    const vert = ra.y2 <= rb.y1 - 20 || rb.y2 <= ra.y1 - 20; if (!vert) return null;
    const aUp = ra.y2 <= rb.y1; const [U, D] = aUp ? [ra, rb] : [rb, ra];
    const xu = (U.x1 + U.x2) / 2, xd = (D.x1 + D.x2) / 2; const d = Math.abs(xd - xu); const g1 = U.y2, g2 = D.y1;
    if (d > g2 - g1 - 16) return null;
    const ym = (g1 + g2) / 2; const pts = [{ x: xu, y: g1 }, { x: xu, y: ym - d / 2 }, { x: xd, y: ym + d / 2 }, { x: xd, y: g2 }];
    const r = aUp ? pts : pts.reverse(); return polyClear(r, obs) ? r : null;
  };

  // geometry for one connection between two concrete endpoints (device or container)
  const connect = (a: Ent, b: Ent, group: string, allowOrtho = true, anyAngle = false): { pts: P[]; floating: boolean; blocked?: boolean; detour?: boolean } => {
    const ra = L.entRect(a), rb = L.entRect(b); const ca = isContainer(a), cb = isContainer(b);
    let pa: P, pb: P;
    if (!ca && !cb) { pa = borderToward(ra, ctr(rb)); pb = borderToward(rb, ctr(ra)); }
    else if (!ca) { pb = containerAnchor(rb, ctr(ra)); pa = borderToward(ra, pb); }
    else if (!cb) { pa = containerAnchor(ra, ctr(rb)); pb = containerAnchor(rb, pa); }
    else { pa = containerAnchor(ra, ctr(rb)); pb = containerAnchor(rb, pa); }
    const obs = obstaclesFor(a, b);
    const dx = Math.abs(pb.x - pa.x), dy = Math.abs(pb.y - pa.y);
    const clear = polyClear([pa, pb], obs);
    const straight = { pts: [pa, pb], floating: !ca && !cb };
    if (style !== 'hybrid' && allowOrtho && !anyAngle) {
      const { fromV, fromH } = offAxis(pa, pb); const axis = Math.min(fromV, fromH);
      const take = (r: { pts: P[]; tok: string } | null) => { if (!r) return null; channels.add(r.pts, r.tok); return { pts: r.pts, floating: false }; };
      const takeP = (pts: P[] | null) => { if (!pts) return null; channels.add(pts, group); return { pts, floating: false }; };
      if (clear && axis < 4) return straight; // already (nearly) vertical / horizontal: nothing to straighten
      if (style === 'straight' && clear) return straight;
      if (style === 'ortho') { const r = take(elbow(a, b, group, obs)); if (r) return r; }
      if (style === 'octi') { if (clear && axis <= 10) return straight; const r = takeP(octi(a, b, obs)); if (r) return r; }
      if (style === 'auto') {
        const tk = tierKey(a, b); const len = Math.hypot(pb.x - pa.x, pb.y - pa.y);
        const same = a.site === b.site;
        // straight when clear and steep enough: within one site near-vertical (<= 35 deg) unless the tier pair is drawn as elbows;
        // between sites only short and near-vertical (<= 20 deg) or horizontal (<= 8 deg)
        // a redundant-pair member (dual-homing, 2x2 between pairs) is a small complete bipartite graph: straight X / V like a mesh fan
        // ... also between sites: a shared trunk leaving one member of a pair hides which member serves which partner
        const pairLeg = a.kind === 'member' || b.kind === 'member';
        const okStraight = clear && (pairLeg ? fromV <= 70 : same ? !elbowPairs.has(tk) && (fromV <= 35 || (a.tier === b.tier && fromH <= 12)) : (fromV <= 20 && len < 420) || fromH <= 8);
        if (okStraight) return straight;
        // device-to-device links between sites: elbows would stack 8 px apart in the narrow gap between site rows and read as one
        // band (round 6, 'big'), so they keep the hybrid rule: clear diagonal up to ~70 deg, else the obstacle router with track
        // penalties. Container anchors (a link to a whole site / group) still get an elbow.
        if (!same && !ca && !cb) { if (clear && fromV <= 70) return straight; }
        else { const r = take(elbow(a, b, group, obs)); if (r) return r; }
        if (clear && fromV <= 55) return straight; // elbow impossible (tight gap): a moderate diagonal beats a detour
        if (clear) { // a clear diagonal beats a long orthogonal detour (path length and continuity outrank right angles)
          const s0 = ca ? pa : ctr(ra), t0 = cb ? pb : ctr(rb);
          const soft = a.site !== b.site ? [a.site, b.site].map(id => L.sites.find(x => x.def.id === id)!).map(x => inflate({ x1: x.x, y1: x.y, x2: x.x + x.w, y2: x.y + x.h }, -24)) : undefined;
          const r = orthoRoute(s0, t0, { srcRect: ca ? undefined : ra, tgtRect: cb ? undefined : rb, obstacles: obs, channels, group, soft });
          if (!r || polyLen(r) > 1.3 * len + 80) return straight;
          channels.add(r, group); return { pts: r, floating: false, detour: true };
        }
      }
    } else if (clear && (anyAngle || dy < 8 || dx <= dy * 2.75 || !allowOrtho)) return straight; // hybrid: <= ~70 deg from vertical, or horizontal
    if (!allowOrtho && clear) return straight;
    if (allowOrtho) {
      const s = ca ? pa : ctr(ra), t = cb ? pb : ctr(rb);
      const soft = a.site !== b.site ? [a.site, b.site].map(id => L.sites.find(x => x.def.id === id)!).map(x => inflate({ x1: x.x, y1: x.y, x2: x.x + x.w, y2: x.y + x.h }, -24)) : undefined;
      const r = orthoRoute(s, t, { srcRect: ca ? undefined : ra, tgtRect: cb ? undefined : rb, obstacles: obs, channels, group, soft });
      if (r && r.length >= 2) { channels.add(r, group); return { pts: r, floating: false, detour: true }; }
    }
    const blocked = !polyClear([pa, pb], obs);
    if (blocked) lints.push(`EDGE_BLOCKED ${a.id}->${b.id} drawn straight`);
    return { pts: [pa, pb], floating: !ca && !cb, blocked, detour: blocked };
  };
  const member = (id: string) => ents.get(id)!;
  const nearest = (A: Ent, B: Ent): [Ent, Ent] => {
    const as = A.kind === 'pair' ? A.devs.map(member) : [A], bs = B.kind === 'pair' ? B.devs.map(member) : [B];
    let best: [Ent, Ent] = [as[0], bs[0]], bd = Infinity;
    for (const x of as) for (const y of bs) { const p = ctr(L.entRect(x)), q = ctr(L.entRect(y)); const d = Math.hypot(p.x - q.x, p.y - q.y); if (d < bd - 0.5) { bd = d; best = [x, y]; } }
    return best;
  };

  const routes: Route[] = []; const virt: Route[] = [];
  const nameOf = (e: Ent) => e.kind === 'site' ? L.sites.find(s => s.def.id === e.id)!.def.label : e.kind === 'grp' ? e.cell!.item.label : e.kind === 'pair' ? e.cell!.item.label : devs.get(e.devs[0])?.data.label ?? e.id;
  let eid = 0;
  const addRoute = (a: Ent, b: Ent, kind: LinkKind, label: string | undefined, group: string, extra: Partial<Route> = {}, allowOrtho = true) => {
    const g = connect(a, b, group, allowOrtho);
    routes.push({ id: `e${eid++}`, kind, label, src: rfNode(a), tgt: rfNode(b), ua: unitOf(a), ub: unitOf(b), da: a.devs[0] ?? a.id, db: b.devs[0] ?? b.id, pts: g.pts, floating: g.floating, blocked: g.blocked, detour: g.detour, group, ...extra });
  };

  // pair peer-links
  for (const c of L.cells.values()) if (c.kind === 'pair') {
    const [d1, d2] = c.devs.map(d => d.dev);
    const lbl = ['pop', 'edge', 'ext', 'core'].includes(c.tier) ? 'HA' : 'MLAG';
    const y = d1.ay + d1.h / 2;
    const r1 = rect(d1.ax, d1.ay, d1.w, d1.h), r2 = rect(d2.ax, d2.ay, d2.w, d2.h);
    const side = Math.abs(d2.ay - d1.ay) < 1 && d2.ax >= d1.ax + d1.w; // engine default: members side by side
    const pts = side ? [{ x: d1.ax + d1.w, y }, { x: d2.ax, y }] : [borderToward(r1, ctr(r2)), borderToward(r2, ctr(r1))];
    routes.push({ id: `e${eid++}`, kind: 'lag', label: lbl, src: d1.id, tgt: d2.id, ua: c.id, ub: c.id, da: d1.id, db: d2.id, pts, floating: true, group: c.id, width: 2 });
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
    // a fan member drawn straight would cut through another box (e.g. MLAG pairs on wide leaf rows): use the bus instead
    const fanBlocked = n <= 16 && top.some(t => bot.some(b => {
      const ea = ents.get(t.id)!, eb = ents.get(b.id)!; const ra = L.entRect(ea), rb = L.entRect(eb);
      return !polyClear([borderToward(ra, ctr(rb)), borderToward(rb, ctr(ra))], obstaclesFor(ea, eb));
    }));
    // auto: a mesh of >= 8 links reads better as a labelled bus than as a fan of crossing diagonals (round 6 judges, 'small')
    if (n <= 16 && !fanBlocked && !(style === 'ortho' && n > 1) && !(style === 'auto' && n >= 8)) {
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
      // virtual per-pair routes along the bus/bundle (not drawn) so flows can follow drop -> rail -> drop
      for (const t of top) for (const b of bot) {
        const tx = t.ax + t.w / 2, bx = b.ax + b.w / 2;
        virt.push({ id: `v${virt.length}`, kind, src: t.id, tgt: b.id, ua: unitOf(ents.get(t.id)!), ub: unitOf(ents.get(b.id)!), da: t.id, db: b.id,
          pts: [{ x: tx, y: t.ay + t.h }, { x: tx, y: yb }, { x: bx, y: yb }, { x: bx, y: b.ay }], floating: false, group: grp });
      }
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
  // fan-out per unit (non-mgmt links) and the auto policy's per-tier-pair decision: a tier pair is drawn with elbows when
  // some unit in it fans out to >= 3 partners on the other tier, or when any of its links would be a steep diagonal
  for (const { l, A, B } of linkJobs) {
    if (KIND[l.op] === 'mgmt') continue;
    const ra = L.entRect(A), rb = L.entRect(B);
    const dir = ra.y2 <= rb.y1 - 20 ? 1 : rb.y2 <= ra.y1 - 20 ? -1 : ra.x2 <= rb.x1 - 20 ? 2 : rb.x2 <= ra.x1 - 20 ? -2 : 0;
    for (const [u, v, d] of [[A, B, dir], [B, A, -dir]] as [Ent, Ent, number][]) {
      const k = `${unitOf(u)}|${d}`; if (!fan.has(k)) fan.set(k, new Set()); fan.get(k)!.add(unitOf(v));
    }
  }
  if (style === 'auto') for (const { l, A, B } of linkJobs) {
    if (KIND[l.op] === 'mgmt') continue;
    const tk = tierKey(A, B); if (!tk || A.kind === 'pair' || B.kind === 'pair') continue;
    const ra = L.entRect(A), rb = L.entRect(B); const up = ra.y1 < rb.y1 ? A : B;
    const { fromV } = offAxis(ctr(ra), ctr(rb));
    if (fanN(unitOf(up), 1) >= 3 || fromV > 35) elbowPairs.add(tk);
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
    if (pairs.length > 1 && routes.slice(before).some(r => (style === 'hybrid' || style === 'auto' ? !r.floating : r.detour))) {
      routes.splice(before); const [x, y] = nearest(A, B); addRoute(x, y, kind, l.label, grp);
    }
  }

  // a comb (>= 3 elbows leaving one port with the same kind and label) shows its label once, on the middle branch
  if (style !== 'hybrid') {
    const combs = new Map<string, Route[]>();
    const elbowed = new Set(routes.filter(r => !r.floating && r.pts.length === 4).map(r => `${r.da}|${r.kind}|${r.label}`));
    for (const r of routes) if (r.label && elbowed.has(`${r.da}|${r.kind}|${r.label}`)) { // the comb's elbows plus its straight middle drop
      const end = r.pts[r.pts.length - 1]; const k = `${r.da}|${r.kind}|${r.label}|${Math.round(end.y)}`; if (!combs.has(k)) combs.set(k, []); combs.get(k)!.push(r); }
    for (const rs of combs.values()) if (rs.length >= 3) { const keep = rs.sort((a, b) => a.pts[a.pts.length - 1].x - b.pts[b.pts.length - 1].x)[Math.floor(rs.length / 2)]; rs.forEach(r => { if (r !== keep) r.label = undefined; }); }
  }

  // separate parallel edges between the same two endpoints
  const byPair = new Map<string, Route[]>();
  for (const r of routes) if (r.da && r.db) { const k = [r.da, r.db].sort().join('|'); if (!byPair.has(k)) byPair.set(k, []); byPair.get(k)!.push(r); }
  for (const rs of byPair.values()) if (rs.length > 1) rs.forEach((r, i) => {
    const flip = r.da > r.db ? -1 : 1;
    r.pts = offsetPoly(r.pts, flip * (i - (rs.length - 1) / 2) * 10); r.floating = false;
  });

  // (layout.labels) link labels: first spot along the link (middle first) that clears device boxes, site titles, labels
  // already placed and other links' lines; least-penalty spot otherwise. Without the option the renderer uses the midpoint.
  if (lo.labels) {
    // v2: links between the same two rows choose ONE common fraction (labels stay aligned in a row, as judges preferred),
    // picked to keep the labels off boxes, titles, other labels and crossing lines; a label still colliding with a box or
    // another label then moves on its own
    const devR = [...devs.values()].map(d => inflate({ x1: d.ax, y1: d.ay, x2: d.ax + d.w, y2: d.ay + d.h }, 4));
    const titles = L.sites.map(x => ({ x1: x.x, y1: x.y, x2: x.x + x.def.label.length * 7.8 + 28, y2: x.y + 30 }));
    const placed: Rect[] = [];
    const segOk = (a: P, b: P, r: Rect) => polyClear([a, b], [{ id: '_', r }]);
    const FR = [0.5, 0.4, 0.6, 0.32, 0.68, 0.25, 0.75, 0.18, 0.82];
    const at = (r: Route, f: number) => pointAt(r.pts, f) ?? (r.pts.length === 2 ? { x: r.pts[0].x + (r.pts[1].x - r.pts[0].x) * f, y: r.pts[0].y + (r.pts[1].y - r.pts[0].y) * f } : undefined);
    const box = (r: Route, p: P): Rect => { const w = r.label!.length * 5.6 + 12; return { x1: p.x - w / 2, y1: p.y - 8, x2: p.x + w / 2, y2: p.y + 8 }; };
    const hard = (bx: Rect, extra: Rect[]) => 8 * devR.filter(o => rectsHit(bx, o)).length + 6 * titles.filter(o => rectsHit(bx, o)).length + 6 * [...placed, ...extra].filter(o => rectsHit(bx, o)).length;
    const lines = (r: Route, bx: Rect) => { let n = 0; for (const o of routes) if (o !== r && o.group !== r.group) for (let i = 0; i + 1 < o.pts.length; i++) if (!segOk(o.pts[i], o.pts[i + 1], bx)) n++; return n; };
    const groups = new Map<string, Route[]>();
    for (const r of routes) if (r.label) {
      const a0 = r.pts[0], a1 = r.pts[r.pts.length - 1];
      const k = Math.abs(a0.y - a1.y) < 24 ? `h|${r.id}` : `${Math.round(Math.min(a0.y, a1.y) / 8)}|${Math.round(Math.max(a0.y, a1.y) / 8)}`;
      if (!groups.has(k)) groups.set(k, []); groups.get(k)!.push(r);
    }
    for (const rs of [...groups.values()].sort((a, b) => a.length - b.length)) {
      let best: { f: number; sc: number } | undefined;
      for (const [k, f] of FR.entries()) {
        const bs: Rect[] = []; let sc = k * 0.4;
        for (const r of rs) { const p = at(r, f); if (!p) { sc += 50; continue; } const bx = box(r, p); sc += hard(bx, bs) + 2 * lines(r, bx); bs.push(bx); }
        if (!best || sc < best.sc) best = { f, sc };
        if (sc < 1) break;
      }
      for (const r of rs) {
        let p = at(r, best!.f); if (!p) continue;
        if (hard(box(r, p), []) > 0) { // still on a box / label: this one moves alone
          let alt: { p: P; sc: number } | undefined;
          for (const [k, f] of FR.entries()) { const q = at(r, f); if (!q) continue; const bx = box(r, q); const sc = hard(bx, []) * 4 + lines(r, bx) + k * 0.3; if (!alt || sc < alt.sc) alt = { p: q, sc }; }
          p = alt?.p ?? p;
        }
        r.labelPos = p; placed.push(box(r, p));
      }
    }
  }

  // risks -> badges
  const riskPanel = ir.panels.find(p => p.kind === 'risks' || p.kind === 'risk');
  riskPanel?.items.forEach((it, i) => {
    if (!it.ref) return;
    const e = L.resolve(it.ref);
    if (!e) { lints.push(`L${riskPanel.line} UNKNOWN_REF risk @${it.ref}${didYouMean(it.ref)}`); return; }
    const targets = e.kind === 'site' ? [] : e.kind === 'grp' ? e.devs.slice(0, 1) : e.devs;
    for (const id of targets) { const d = devs.get(id)!; d.data.badges = [`⚠${i + 1}`, ...(d.data.badges ?? [])].slice(0, 3); }
  });

  // ---- flows ----
  // Each declared hop pair u>v is one numbered step. The step follows the LINK GRAPH (links, mesh fans, bus/bundle
  // drops, pair members, container<->member membership): direct link if any, else the shortest linked path, whose
  // intermediate units become implied hops ("via X" on the flow card). Only when no linked path exists is the step
  // routed free (FLOW_GAP). Geometry: offset copy of each traversed link on the right-hand side of travel; flows that
  // share a link in the same direction get separate lanes (6px, 12px, ...). One edge per traversed link, arrowhead only
  // on the last edge of a step, one step badge per step placed clear of device boxes, link labels and other badges.
  const flowEdges: DEdge[] = []; const flowNotes: { title: string; lines: string[]; tone: Tone }[] = [];
  const FLOW_TONES: Tone[] = ['red', 'purple', 'teal', 'amber', 'pink', 'green', 'blue'];
  const explicitTones = new Set(ir.flows.map(f => f.tone).filter(Boolean));
  const freeTones = FLOW_TONES.filter(t => !explicitTones.has(t));
  const usedTones = new Set<Tone>();
  // flow cards: qualify a name with its site when another unit (e.g. a like= clone) carries the same label
  const labelCount = new Map<string, number>();
  for (const e of ents.values()) if (e.kind !== 'member' && e.kind !== 'site') { const n = nameOf(e); labelCount.set(n, (labelCount.get(n) ?? 0) + 1); }
  const fname = (e: Ent) => { const n = nameOf(e); return (labelCount.get(n) ?? 0) > 1 && e.kind !== 'site' ? `${n} (${e.site})` : n; };
  // link graph over units
  type GEdge = { to: string; rs: Route[]; cost: number; member?: boolean };
  const graph = new Map<string, GEdge[]>();
  const gAdd = (a: string, b: string, e: Omit<GEdge, 'to'>) => {
    for (const [x, y] of [[a, b], [b, a]]) {
      if (!graph.has(x)) graph.set(x, []);
      const ex = graph.get(x)!.find(g => g.to === y && !!g.member === !!e.member);
      if (ex) { ex.rs.push(...e.rs); ex.cost = Math.min(ex.cost, e.cost); } else graph.get(x)!.push({ to: y, ...e, rs: [...e.rs] });
    }
  };
  // management links never carry data-plane flows
  const KCOST: Partial<Record<LinkKind, number>> = { overlay: 1.6, replication: 1.6 };
  for (const r of [...routes, ...virt]) if (r.kind !== 'mgmt' && r.ua !== r.ub && r.da && r.db && ents.has(r.ua) && ents.has(r.ub)) gAdd(r.ua, r.ub, { rs: [r], cost: (KCOST[r.kind] ?? 1) + (r.blocked ? 5 : 0) });
  for (const e of ents.values()) {
    if (e.kind === 'child') { const d = devs.get(e.id); if (d && ents.has(d.parent)) gAdd(e.id, d.parent, { rs: [], cost: 0.6, member: true }); }
    else if (e.kind !== 'member' && e.kind !== 'site' && ents.has(e.site)) gAdd(e.id, e.site, { rs: [], cost: 2.5, member: true });
  }
  const siteOfUnit = (u: string) => ents.get(u)?.site;
  const shortest = (from: string, to: string, home?: string): { unit: string; e: GEdge }[] | null => {
    const dist = new Map<string, number>([[from, 0]]); const prev = new Map<string, { unit: string; e: GEdge }>(); const done = new Set<string>();
    for (;;) {
      let cur: string | undefined, cd = Infinity;
      for (const [k, d] of dist) if (!done.has(k) && d < cd) { cd = d; cur = k; }
      if (cur === undefined) return null;
      if (cur === to) break;
      done.add(cur);
      for (const g of graph.get(cur) ?? []) {
        const pen = home && (siteOfUnit(g.to) !== home || siteOfUnit(cur) !== home) ? 6 : 0;
        const nd = cd + g.cost + pen;
        if (nd < (dist.get(g.to) ?? Infinity)) { dist.set(g.to, nd); prev.set(g.to, { unit: cur, e: g }); }
      }
    }
    const path: { unit: string; e: GEdge }[] = [];
    for (let u = to; u !== from;) { const p = prev.get(u)!; path.unshift({ unit: u, e: p.e }); u = p.unit; }
    return path;
  };
  // obstacles for badges: device boxes, link labels
  const avoid: Rect[] = [...devs.values()].map(d => inflate({ x1: d.ax, y1: d.ay, x2: d.ax + d.w, y2: d.ay + d.h }, 3));
  for (const r of routes) if (r.label) {
    const m = r.pts[Math.floor((r.pts.length - 1) / 2)], m2 = r.pts[Math.floor((r.pts.length - 1) / 2) + 1] ?? m;
    const cx = r.labelPos?.x ?? (m.x + m2.x) / 2, cy = r.labelPos?.y ?? (m.y + m2.y) / 2, w = r.label.length * 5.6 + 12;
    avoid.push({ x1: cx - w / 2, y1: cy - 9, x2: cx + w / 2, y2: cy + 9 });
  }
  const badges: Rect[] = [];
  const lanes = new Map<string, number[]>(); // route id + direction -> flow indices in lane order
  ir.flows.forEach((f, fi) => {
    let tone = f.tone && !usedTones.has(f.tone) ? f.tone : freeTones.find(t => !usedTones.has(t)) ?? FLOW_TONES[fi % FLOW_TONES.length];
    usedTones.add(tone);
    const hops = f.hops.map(h => ({ h, e: L.resolve(h) }));
    const bad = hops.filter(x => !x.e); bad.forEach(x => lints.push(`L${f.line} UNKNOWN_REF flow ${x.h}${didYouMean(x.h)}`));
    const hs = hops.filter(x => x.e).map(x => x.e!);
    const lines: string[] = [];
    let cur: string | undefined; let step = 0;
    for (let i = 0; i + 1 < hs.length; i++) {
      const u = hs[i], v = hs[i + 1];
      if (unitOf(u) === unitOf(v)) continue;
      step++;
      const segs: { pts: P[]; src: string; tgt: string }[] = []; const via: string[] = [];
      const home = u.site === v.site ? u.site : undefined;
      const path = shortest(unitOf(u), unitOf(v), home);
      if (path) {
        type Trav = { pts: P[]; src: string; tgt: string; key: string; grp?: string };
        const tr: Trav[] = [];
        path.forEach(({ unit, e }, k) => {
          if (k < path.length - 1 && !((e.member || path[k + 1].e.member) && ['grp', 'site'].includes(ents.get(unit)!.kind))) { const ve = ents.get(unit)!; via.push(ve.site === u.site || ve.site === v.site ? nameOf(ve) : fname(ve)); }
          if (e.member) return;
          const from = k === 0 ? unitOf(u) : path[k - 1].unit;
          const rs = [...e.rs.filter(x => !x.blocked), ...e.rs.filter(x => x.blocked)];
          const r = rs.find(x => cur && (x.da === cur || x.db === cur) && (x.ua === from ? x.da === cur : x.db === cur)) ?? (rs[0].blocked ? undefined : rs[0]) ?? rs.find(x => cur && (x.da === cur || x.db === cur)) ?? rs[0];
          const fwd = r.ua === from;
          let rp = r.pts;
          if (r.blocked && ents.has(r.da) && ents.has(r.db)) {
            // the link itself is drawn straight through a box: give the flow an orthogonal detour instead of inheriting the error
            const n0 = lints.length; const g = connect(ents.get(r.da)!, ents.get(r.db)!, `flowfix-${r.id}`, true);
            if (!g.blocked) rp = g.pts; lints.length = n0;
          }
          const t: Trav = { pts: fwd ? rp : [...rp].reverse(), src: fwd ? r.src : r.tgt, tgt: fwd ? r.tgt : r.src, key: `${r.id}|${fwd ? 1 : 0}`, grp: r.id.startsWith('v') ? r.group : undefined };
          // leaf -> spine -> leaf over the same bus: stay on the rail (drop, rail, drop) instead of climbing into the spine and back
          const prevT = tr[tr.length - 1];
          if (prevT && t.grp && prevT.grp === t.grp && prevT.pts.length === 4 && t.pts.length === 4 && Math.abs(prevT.pts[0].y - t.pts[3].y) < 1)
            tr[tr.length - 1] = { pts: [prevT.pts[0], prevT.pts[1], t.pts[2], t.pts[3]], src: prevT.src, tgt: t.tgt, key: `${prevT.key}>${t.key}` };
          else tr.push(t);
          cur = fwd ? r.db : r.da;
        });
        for (const t of tr) {
          const ln = lanes.get(t.key) ?? []; if (!ln.includes(fi)) ln.push(fi); lanes.set(t.key, ln);
          segs.push({ pts: untangle(cleanPoly(laneOffset(cleanPoly(t.pts), 6 * (ln.indexOf(fi) + 1)))), src: t.src, tgt: t.tgt });
        }
      } else {
        const [x, y] = nearest(cur && u.kind === 'pair' && u.devs.includes(cur) ? member(cur) : u, v);
        const g = connect(x, y, `flow${fi}-${i}`, true, true);
        segs.push({ pts: untangle(cleanPoly(laneOffset(g.pts, 6 * (fi + 1)))), src: rfNode(x), tgt: rfNode(y) }); cur = y.devs[0];
        lints.push(`L${f.line} FLOW_GAP ${u.id}>${v.id} no linked path, routed free`);
      }
      // badge: first free spot along the step (longest segment first)
      const BW = 30, BH = 20; let spot: { k: number; f: number } | undefined;
      const order = segs.map((s, k) => ({ k, l: polyLen(s.pts) })).sort((a, b) => b.l - a.l);
      const fracs = [0.5, 0.36, 0.64, 0.24, 0.76, 0.14, 0.86];
      outer: for (const { k } of order) for (const fr of fracs) {
        const p = pointAt(segs[k].pts, fr); if (!p) continue;
        const bx = { x1: p.x - BW / 2, y1: p.y - BH / 2, x2: p.x + BW / 2, y2: p.y + BH / 2 };
        if (avoid.some(o => rectsHit(bx, o)) || badges.some(o => rectsHit(bx, o))) continue;
        spot = { k, f: fr }; badges.push(bx); break outer;
      }
      if (!spot && order.length) {
        // nothing free: least overlap (device boxes weigh most), else the middle of the longest segment
        const ov = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)) * Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));
        const devR = avoid.slice(0, devs.size); let best = Infinity;
        for (const { k } of order) for (const fr of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
          const p = pointAt(segs[k].pts, fr) ?? (segs[k].pts.length >= 2 ? { x: (segs[k].pts[0].x + segs[k].pts[segs[k].pts.length - 1].x) / 2, y: (segs[k].pts[0].y + segs[k].pts[segs[k].pts.length - 1].y) / 2 } : undefined); if (!p) continue;
          const bx = { x1: p.x - BW / 2, y1: p.y - BH / 2, x2: p.x + BW / 2, y2: p.y + BH / 2 };
          const sc = devR.reduce((a, o) => a + 4 * ov(bx, o), 0) + avoid.slice(devs.size).reduce((a, o) => a + ov(bx, o), 0) + badges.reduce((a, o) => a + 2 * ov(bx, o), 0);
          if (sc < best) { best = sc; spot = { k, f: fr }; }
        }
        spot ??= { k: order[0].k, f: 0.5 };
        const p = pointAt(segs[spot.k].pts, spot.f); if (p) badges.push({ x1: p.x - BW / 2, y1: p.y - BH / 2, x2: p.x + BW / 2, y2: p.y + BH / 2 });
      }
      segs.forEach((s, k) => {
        const hasBadge = spot?.k === k;
        flowEdges.push({ id: `flow-${f.id}-${i}-${k}`, source: s.src, target: s.tgt, type: 'link', zIndex: 5, markerEnd: { type: 'arrowclosed' as never, color: toneHex(tone), width: 16, height: 16 },
          data: { kind: 'flow', tone, step: hasBadge ? step : undefined, arrow: k === segs.length - 1, points: (hasBadge ? labelAt(s.pts, spot!.f) : s.pts).map(p => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 })) } });
      });
      lines.push(`${step}. ${fname(u)} → ${fname(v)}${via.length ? ` (via ${via.join(', ')})` : ''}`);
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
      const pos = { x: left - 24 - Math.ceil(txt.length * 7.4), y: r.y + r.h / 2 - 8 };
      if (O) { // moved layout: a gutter label that would sit on another site is dropped
        const lb = { x1: pos.x, y1: pos.y, x2: pos.x + Math.ceil(txt.length * 7.4), y2: pos.y + 16 };
        if (L.sites.some(s => rectsHit(lb, { x1: s.x, y1: s.y, x2: s.x + s.w, y2: s.y + s.h }))) { lints.push(`OVERRIDE tier label dropped: row ${row} ${r.tier} (collides with a site)`); continue; }
      }
      nodes.push({ id: `tier-${row}-${r.tier}`, type: 'text', position: pos, selectable: false, data: { text: txt, size: 'sm', tone: 'slate' } });
    }
  }
  const topoTop = Math.min(...L.sites.map(s => s.y)), topoRight = Math.max(...L.sites.map(s => s.x + s.w)), topoBottom = Math.max(...L.sites.map(s => s.y + s.h));
  const tpos = O?.title ? { x: O.title.x, y: O.title.y } : { x: minX, y: topoTop - 112 };
  nodes.push({ id: 'title', type: 'text', position: tpos, data: { text: ir.title, size: 'xl' } });
  if (ir.sub) nodes.push({ id: 'subtitle', type: 'text', position: { x: tpos.x, y: tpos.y + 48 }, data: { text: ir.sub, size: 'md', tone: 'slate' } });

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
    const po = O?.[n.id];
    nodes.push({ id: n.id, type: 'note', position: po ? { x: po.x, y: po.y } : { x: nx, y: ny }, width: NW, data: { title: n.title, lines: n.lines, table: n.table, tone: n.tone } });
    ny += h + 16;
  }

  // ---- emit edges
  const edges: DEdge[] = routes.map(r => ({
    id: r.id, source: r.src, target: r.tgt, type: 'link', zIndex: r.kind === 'lag' && r.ua === r.ub ? 2 : 1,
    data: { kind: r.kind, label: r.label, ...(r.labelPos && r.label ? { labelPos: { x: Math.round(r.labelPos.x), y: Math.round(r.labelPos.y) } } : {}), width: r.width, tone: r.tone, points: r.floating ? undefined : r.pts.map(p => ({ x: Math.round(p.x), y: Math.round(p.y) })) },
  }));
  edges.push(...flowEdges);
  if (ir.plan.length) lints.unshift(`PLAN: ${ir.plan.join(' / ')}`);
  return { meta: { title: ir.title, concept: 'tier-rails', prompt: '', notes: lints.join('\n') || undefined }, nodes, edges };
}

function toneHex(t: Tone) {
  return ({ neutral: '#1f2937', slate: '#334155', blue: '#1d4ed8', green: '#15803d', amber: '#b45309', red: '#b91c1c', purple: '#7e22ce', teal: '#0f766e', pink: '#be185d' } as Record<Tone, string>)[t];
}
const rectsHit = (a: Rect, b: Rect) => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;
// drop near-duplicate points, collinear middle points and reversals (spikes), so overlays never backtrack
function cleanPoly(pts: P[]): P[] {
  let out = pts.slice();
  for (let changed = true; changed;) {
    changed = false; const res: P[] = [];
    for (const p of out) {
      if (res.length && Math.hypot(p.x - res[res.length - 1].x, p.y - res[res.length - 1].y) < 1) { if (res.length > 1) { res[res.length - 1] = p; changed = true; } continue; }
      if (res.length >= 2) {
        const a = res[res.length - 2], b = res[res.length - 1];
        const cr = (b.x - a.x) * (p.y - b.y) - (b.y - a.y) * (p.x - b.x);
        const l1 = Math.hypot(b.x - a.x, b.y - a.y), l2 = Math.hypot(p.x - b.x, p.y - b.y);
        if (Math.abs(cr) < 0.02 * l1 * l2 + 0.5) { res[res.length - 1] = p; changed = true; if (Math.hypot(p.x - a.x, p.y - a.y) < 1) res.pop(); continue; }
      }
      res.push(p);
    }
    out = res;
  }
  return out.length >= 2 ? out : pts.slice(0, 2);
}
// sideways offset with clamped miter (no spikes at sharp turns); positive = right-hand side of travel on screen
function laneOffset(pts: P[], d: number): P[] {
  const n = (a: P, b: P) => { const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1; return { x: -dy / l, y: dx / l }; };
  return pts.map((q, i) => {
    const n1 = i > 0 ? n(pts[i - 1], q) : null, n2 = i < pts.length - 1 ? n(q, pts[i + 1]) : null;
    if (n1 && n2) { const dot = n1.x * n2.x + n1.y * n2.y; const k = d / (1 + Math.max(dot, -0.6)); return { x: q.x + (n1.x + n2.x) * k, y: q.y + (n1.y + n2.y) * k }; }
    const m = (n1 ?? n2)!; return { x: q.x + m.x * d, y: q.y + m.y * d };
  });
}
// remove self-intersection loops: when segment i crosses a later non-adjacent segment j, cut the loop at the crossing
function untangle(pts: P[]): P[] {
  let out = pts.slice();
  for (let guard = 0; guard < 20; guard++) {
    let hit = false;
    outer: for (let i = 0; i + 1 < out.length; i++) for (let j = i + 2; j + 1 < out.length; j++) {
      const a = out[i], b = out[i + 1], c = out[j], d = out[j + 1];
      const den = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x); if (Math.abs(den) < 1e-9) continue;
      const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / den, u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / den;
      if (t > 1e-6 && t < 1 - 1e-6 && u > 1e-6 && u < 1 - 1e-6) { out = [...out.slice(0, i + 1), { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, ...out.slice(j + 1)]; hit = true; break outer; }
    }
    if (!hit) break;
  }
  return out;
}
function pointAt(pts: P[], f: number): P | undefined {
  const total = polyLen(pts); if (total < 30) return undefined;
  let t = total * f;
  for (let k = 0; k + 1 < pts.length; k++) { const l = Math.hypot(pts[k + 1].x - pts[k].x, pts[k + 1].y - pts[k].y); if (t <= l) return { x: pts[k].x + (pts[k + 1].x - pts[k].x) * (t / (l || 1)), y: pts[k].y + (pts[k + 1].y - pts[k].y) * (t / (l || 1)) }; t -= l; }
  return undefined;
}
// The harness places a label at the middle segment of `points`; insert a tiny segment at fraction f and split other
// segments (never duplicate points: a zero-length last segment would mis-orient the arrowhead) so it is the middle one.
function labelAt(pts: P[], f: number): P[] {
  const total = polyLen(pts); if (total < 1) return pts;
  let target = total * f; let k = 0;
  for (; k + 1 < pts.length; k++) { const l = Math.hypot(pts[k + 1].x - pts[k].x, pts[k + 1].y - pts[k].y); if (target <= l) break; target -= l; }
  if (k + 1 >= pts.length) return pts;
  const a = pts[k], b = pts[k + 1]; const l = Math.hypot(b.x - a.x, b.y - a.y) || 1; const e = Math.min(1, l / 4);
  const at = (t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const p1 = at(Math.max(0, (target - e) / l)), p2 = at(Math.min(1, (target + e) / l));
  let pre = [...pts.slice(0, k + 1), p1], suf = [p2, ...pts.slice(k + 1)];
  const split = (q: P[]) => { let bi = 0, bl = -1; for (let i = 0; i + 1 < q.length; i++) { const ll = Math.hypot(q[i + 1].x - q[i].x, q[i + 1].y - q[i].y); if (ll > bl) { bl = ll; bi = i; } }
    return [...q.slice(0, bi + 1), { x: (q[bi].x + q[bi + 1].x) / 2, y: (q[bi].y + q[bi + 1].y) / 2 }, ...q.slice(bi + 1)]; };
  for (let g = 0; g < 60 && Math.floor((pre.length + suf.length - 1) / 2) < pre.length - 1; g++) suf = split(suf);
  for (let g = 0; g < 60 && Math.floor((pre.length + suf.length - 1) / 2) > pre.length - 1; g++) pre = split(pre);
  return [...pre, ...suf];
}

// Layout override (absolute canvas coords, ids as emitted in the doc: devices, sites, clusters (`id~grp` when the id collides
// with a device), notes, title). Applied after the engine's own layout and before routing. Containers keep the given box but
// grow to enclose their (possibly moved) children; pair cells follow their members; tier rails are re-derived (a rail whose
// devices no longer share a y within 24 px loses its gutter label).
function applyOverride(L: Layout, O: LayoutOverride, lints: string[]) {
  const num = (v: unknown): v is number => typeof v === 'number' && isFinite(v);
  const gid = (id: string) => (L.devs.has(id) ? `${id}~grp` : id);
  for (const d of L.devs.values()) { const o = O[d.id]; if (o && num(o.x) && num(o.y)) { d.ax = o.x; d.ay = o.y; } }
  const bb = (rs: { x: number; y: number; w: number; h: number }[]) => {
    const x = Math.min(...rs.map(r => r.x)), y = Math.min(...rs.map(r => r.y));
    return { x, y, w: Math.max(...rs.map(r => r.x + r.w)) - x, h: Math.max(...rs.map(r => r.y + r.h)) - y };
  };
  const union = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) => bb([a, b]);
  for (const c of L.cells.values()) {
    const ds = c.devs.map(d => ({ x: d.dev.ax, y: d.dev.ay, w: d.dev.w, h: d.dev.h }));
    if (!ds.length) continue;
    if (c.kind === 'grp') {
      const o = O[gid(c.id)]; let b = o && num(o.x) && num(o.y) && num(o.w) && num(o.h) ? { x: o.x, y: o.y, w: o.w, h: o.h } : { x: c.ax, y: c.ay, w: c.w, h: c.h };
      const k = bb(ds); b = union(b, { x: k.x - K.GPAD, y: k.y - K.GHEAD, w: k.w + 2 * K.GPAD, h: k.h + K.GHEAD + K.GPAD });
      c.ax = b.x; c.ay = b.y; c.w = b.w; c.h = b.h;
    } else { const k = bb(ds); c.ax = k.x; c.ay = k.y; c.w = k.w; c.h = k.h; }
  }
  for (const s of L.sites) {
    const o = O[s.def.id]; let b = o && num(o.x) && num(o.y) && num(o.w) && num(o.h) ? { x: o.x, y: o.y, w: o.w, h: o.h } : { x: s.x, y: s.y, w: s.w, h: s.h };
    const cs = s.rows.flatMap(r => r.cells.map(c => ({ x: c.ax, y: c.ay, w: c.w, h: c.h })));
    if (cs.length) { const k = bb(cs); const g = union(b, { x: k.x - 24, y: k.y - 56, w: k.w + 48, h: k.h + 80 });
      if (g.w > b.w + 0.5 || g.h > b.h + 0.5) lints.push(`OVERRIDE grew ${s.def.id} to enclose its children`); b = g; }
    s.x = b.x; s.y = b.y; s.w = b.w; s.h = b.h;
  }
  // tier rails: keep a rail (and its gutter label) only where that tier's devices in that macro row still share a y
  for (const [row, rails] of L.rails) {
    const keep: typeof rails = [];
    for (const r of rails) {
      const cs = [...L.cells.values()].filter(c => c.tier === r.tier && L.rowOf.get(c.site) === row);
      if (!cs.length) continue;
      const cys = cs.map(c => c.ay + c.h / 2);
      if (Math.max(...cys) - Math.min(...cys) > 24) { lints.push(`OVERRIDE tier label dropped: row ${row} ${r.tier} (not one rail)`); continue; }
      const cy = cys.reduce((a, b) => a + b, 0) / cys.length;
      keep.push(cys.every(v => Math.abs(v - (r.y + r.h / 2)) <= 6) ? r : { ...r, y: cy - r.h / 2 }); // unchanged rail keeps its exact label spot
    }
    L.rails.set(row, keep);
  }
}
