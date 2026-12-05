// Layout: sizing -> per-site order-preserving centring (PAV) -> shared tier rails per macro row -> macro grid -> cross-site alignment.
import type { DeviceData, IconKind, Tone } from '../../harness/types';
import type { IR, Item, SiteDef } from './parse';
import { rect, type Rect } from './geom';

export const K = { INTRA: 40, PAIR: 48, TIER: 112, SITE_X: 96, SITE_Y: 104, PAD_X: 32, PAD_TOP: 64, PAD_BOT: 40, GPAD: 16, GHEAD: 34, GGAP: 24 };
const snap = (v: number) => Math.round(v / 8) * 8;
const snapUp = (v: number) => Math.ceil(v / 8) * 8;

export type Dev = { id: string; unit: string; site: string; tier: string; parent: string; data: DeviceData; w: number; h: number; ax: number; ay: number; item: Item };
export type Cell = {
  id: string; kind: Item['kind']; tier: string; site: string; w: number; h: number; cx: number;
  devs: { dev: Dev; dx: number; dy: number }[]; item: Item; ax: number; ay: number;
};
export type SiteL = { def: SiteDef; x: number; y: number; w: number; h: number; cw: number; contentX: number; rows: { tier: string; cells: Cell[] }[] };
export type Ent = { id: string; kind: 'dev' | 'pair' | 'grp' | 'site' | 'member' | 'child' | 'svc'; site: string; tier?: string; cell?: Cell; devs: string[]; off: number };
export type Layout = {
  sites: SiteL[]; devs: Map<string, Dev>; cells: Map<string, Cell>; ents: Map<string, Ent>;
  rails: Map<number, { tier: string; y: number; h: number }[]>; // macro row -> rails (absolute y)
  rowOf: Map<string, number>; tierIdx: Map<string, number>;
  resolve: (ref: string, scope?: string) => Ent | undefined; entRect: (e: Ent) => Rect;
};

const TIER_ICON: Record<string, IconKind> = { ext: 'internet', internet: 'internet', pop: 'router', edge: 'router', core: 'router', spine: 'spine', leaf: 'leaf', svc: 'service', mgmt: 'controller' };
const textW = (s: string | undefined, px: number) => (s ? s.length * px : 0);

function deviceData(it: Item, tier: string, groupTone: Tone | undefined, member?: 1 | 2): DeviceData {
  const cat = it.cat;
  const tone: Tone | undefined = it.tone ?? (cat ? (cat.series === 'R' ? 'amber' : cat.series === 'X' ? 'blue' : 'slate') : undefined) ?? groupTone;
  const cnt = it.count ? (it.kind === 'pair' ? `×${it.count} pairs` : `×${it.count}`) : undefined;
  const sub = [cnt, it.sub].filter(Boolean).join(' · ') || undefined;
  return {
    label: member ? `${it.label} ${member}` : it.label,
    model: it.model, sublabel: sub,
    icon: it.icon ?? cat?.icon ?? (it.kind === 'svc' ? 'service' : TIER_ICON[tier] ?? 'switch'),
    tone, emphasis: it.emphasis || undefined,
    badges: it.badges ?? (cat?.series === 'R' ? ['deep buffer'] : undefined),
  };
}
export const measure = (d: DeviceData) => {
  const badges = (d.badges ?? []).slice(0, 3).reduce((s, b) => s + b.length * 5 + 11, 0);
  const t = Math.max(textW(d.label, 7.0), textW(d.model, 6.4), textW(d.sublabel, 5.8), badges);
  const lines = 1 + (d.model ? 1 : 0) + (d.sublabel ? 1 : 0) + (d.badges?.length ? 1 : 0);
  return { w: Math.min(248, Math.max(144, snapUp(64 + t))), h: lines >= 4 ? 72 : 64 };
};

// isotonic regression (pool adjacent violators), weighted; returns non-decreasing fit
function pav(t: number[], w: number[]): number[] {
  const bl: { v: number; w: number; n: number }[] = [];
  t.forEach((v, i) => {
    bl.push({ v, w: w[i], n: 1 });
    while (bl.length > 1 && bl[bl.length - 2].v > bl[bl.length - 1].v) {
      const b = bl.pop()!, a = bl[bl.length - 1];
      a.v = (a.v * a.w + b.v * b.w) / (a.w + b.w); a.w += b.w; a.n += b.n;
    }
  });
  return bl.flatMap(b => Array(b.n).fill(b.v));
}
// place cells in order with min gaps, as close as possible to desired centres
function placeRow(cells: Cell[], desired: number[], weights: number[]) {
  const o: number[] = [0];
  for (let i = 1; i < cells.length; i++) o.push(o[i - 1] + (cells[i - 1].w + cells[i].w) / 2 + K.INTRA);
  const z = pav(desired.map((d, i) => d - o[i]), weights);
  cells.forEach((c, i) => (c.cx = o[i] + z[i]));
}

// Round 7 layout options (knowledge/33-layout-aesthetics.md; blind-judged, the default set is LAYOUT_DEFAULT)
//   weights  neighbour pull by link role: a host/service follows its uplink switch (x3), service-to-service links pull weakly (x0.3)
//   reorder  barycentric reordering inside rows, kept per site only when it removes link crossings
//   mirror   the right-hand of two linked sites in one macro row is drawn mirrored when that shortens its links to other
//            sites by > 10 %: sibling DCs face each other across the DCI (AVD dual-DC convention)
//   ext      (experimental, not in the default) zone units (users, ISPs, clouds) sorted and nudged toward their partners
//   labels   (compile) link labels placed along the link, aligned per row pair, clear of boxes, other labels and crossings
// Rejected in round 7 and removed: adaptive tier gap (judges prefer compact tiers), site boxes fitted to content
// (judges prefer equal-height boxes per row; freed space also changed routes)
export type LayoutOpts = { weights?: boolean; reorder?: boolean; mirror?: boolean; ext?: boolean; labels?: boolean };
export function layout(ir: IR, lo: LayoutOpts = {}): Layout {
  const lints = ir.lints;
  const tierIdx = new Map(ir.tiers.map((t, i) => [t.id, i]));
  const devs = new Map<string, Dev>(); const cells = new Map<string, Cell>(); const ents = new Map<string, Ent>();
  // 1. build devices (measure) and cells
  const pending: { dev: Dev; it: Item }[] = [];
  const mkDev = (id: string, unit: string, site: string, tier: string, parent: string, it: Item, gt?: Tone, member?: 1 | 2) => {
    const data = deviceData(it, tier, gt, member); const m = measure(data);
    const d: Dev = { id, unit, site, tier, parent, data, w: m.w, h: m.h, ax: 0, ay: 0, item: it };
    devs.set(id, d); pending.push({ dev: d, it }); return d;
  };
  const sitesL: SiteL[] = [];
  const maxCol = Math.max(1, ...ir.sites.map(s => (s.kind === 'band' ? 1 : s.col + s.span)));
  for (const s of ir.sites) {
    if (s.kind === 'band') { s.col = 0; s.span = maxCol; }
    ents.set(s.id, { id: s.id, kind: 'site', site: s.id, devs: [], off: 0 });
    const rows = [...s.rows].sort((a, b) => tierIdx.get(a.tier)! - tierIdx.get(b.tier)!);
    const sl: SiteL = { def: s, x: 0, y: 0, w: 0, h: 0, cw: 0, contentX: 0, rows: [] };
    for (const r of rows) {
      const rc: Cell[] = [];
      for (const it of r.items) {
        const uid = `${s.id}.${it.id}`;
        if (ents.has(uid)) { lints.push(`L${it.line} DUP_ID ${uid} skipped`); continue; }
        const cell: Cell = { id: uid, kind: it.kind, tier: r.tier, site: s.id, w: 0, h: 0, cx: 0, devs: [], item: it, ax: 0, ay: 0 };
        if (it.kind === 'pair') {
          const d1 = mkDev(`${uid}.1`, uid, s.id, r.tier, s.id, it, undefined, 1), d2 = mkDev(`${uid}.2`, uid, s.id, r.tier, s.id, it, undefined, 2);
          cell.devs = [{ dev: d1, dx: 0, dy: 0 }, { dev: d2, dx: 0, dy: 0 }];
          ents.set(uid, { id: uid, kind: 'pair', site: s.id, tier: r.tier, cell, devs: [d1.id, d2.id], off: 0 });
          ents.set(d1.id, { id: d1.id, kind: 'member', site: s.id, tier: r.tier, cell, devs: [d1.id], off: 0 });
          ents.set(d2.id, { id: d2.id, kind: 'member', site: s.id, tier: r.tier, cell, devs: [d2.id], off: 0 });
        } else if (it.kind === 'grp') {
          for (const ch of it.children!) {
            const cid = `${s.id}.${ch.id}`;
            if (ents.has(cid)) { lints.push(`L${ch.line} DUP_ID ${cid} skipped`); continue; }
            const d = mkDev(cid, cid, s.id, r.tier, uid, ch, it.tone);
            cell.devs.push({ dev: d, dx: 0, dy: 0 });
            ents.set(cid, { id: cid, kind: 'child', site: s.id, tier: r.tier, cell, devs: [cid], off: 0 });
          }
          ents.set(uid, { id: uid, kind: 'grp', site: s.id, tier: r.tier, cell, devs: cell.devs.map(d => d.dev.id), off: 0 });
        } else {
          const d = mkDev(uid, uid, s.id, r.tier, s.id, it);
          cell.devs = [{ dev: d, dx: 0, dy: 0 }];
          ents.set(uid, { id: uid, kind: it.kind === 'svc' ? 'svc' : 'dev', site: s.id, tier: r.tier, cell, devs: [uid], off: 0 });
        }
        cells.set(uid, cell); rc.push(cell);
      }
      if (rc.length) sl.rows.push({ tier: r.tier, cells: rc });
    }
    sitesL.push(sl);
  }
  // uniform width/height per tier across the whole diagram (reference-design look)
  const tw = new Map<string, number>(), th = new Map<string, number>();
  for (const { dev } of pending) { tw.set(dev.tier, Math.max(tw.get(dev.tier) ?? 0, dev.w)); th.set(dev.tier, Math.max(th.get(dev.tier) ?? 0, dev.h)); }
  for (const { dev } of pending) { dev.w = tw.get(dev.tier)!; dev.h = th.get(dev.tier)!; dev.data.width = dev.w; dev.data.height = dev.h; }
  // cell sizes + internal offsets
  for (const c of cells.values()) {
    if (c.kind === 'pair') {
      const [a, b] = c.devs; c.w = a.dev.w * 2 + K.PAIR; c.h = a.dev.h; b.dx = a.dev.w + K.PAIR;
    } else if (c.kind === 'grp') {
      const n = c.devs.length; const cols = Math.min(n, c.item.cols ?? n); const rowsN = Math.ceil(n / cols);
      const cw = c.devs[0].dev.w, ch = c.devs[0].dev.h;
      c.devs.forEach((d, i) => { d.dx = K.GPAD + (i % cols) * (cw + K.GGAP); d.dy = K.GHEAD + Math.floor(i / cols) * (ch + K.GGAP); });
      c.w = Math.max(snapUp(c.item.label.length * 6.6 + 32), K.GPAD * 2 + cols * cw + (cols - 1) * K.GGAP);
      if (c.w > K.GPAD * 2 + cols * cw + (cols - 1) * K.GGAP) { const extra = (c.w - (K.GPAD * 2 + cols * cw + (cols - 1) * K.GGAP)) / 2; c.devs.forEach(d => (d.dx += extra)); }
      c.h = K.GHEAD + rowsN * ch + (rowsN - 1) * K.GGAP + K.GPAD;
    } else { c.w = c.devs[0].dev.w; c.h = c.devs[0].dev.h; }
    for (const d of c.devs) { const e = ents.get(d.dev.id); if (e && (e.kind === 'member' || e.kind === 'child')) e.off = d.dx + d.dev.w / 2 - c.w / 2; }
  }

  const resolve = (ref: string, scope?: string): Ent | undefined => {
    const r = ref.trim().replace(/[,;]$/, '');
    if (scope && ents.has(`${scope}.${r}`)) return ents.get(`${scope}.${r}`);
    return ents.get(r);
  };

  // 2. per-site horizontal placement: anchor row packed, sweep away from anchor with PAV centring
  type Nb = { cell: Cell; myOff: number; otherOff: number; w: number };
  const nbrs = new Map<string, Nb[]>();
  const isHost = (e: Ent) => e.kind === 'svc' || e.kind === 'grp' || e.kind === 'child';
  const addNb = (a: Ent, b: Ent) => {
    if (!a.cell || !b.cell || a.cell === b.cell || a.cell.site !== b.cell.site) return;
    const w = !lo.weights ? 1 : isHost(a) !== isHost(b) ? 3 : isHost(a) && isHost(b) ? 0.3 : 1;
    if (!nbrs.has(a.cell.id)) nbrs.set(a.cell.id, []); if (!nbrs.has(b.cell.id)) nbrs.set(b.cell.id, []);
    nbrs.get(a.cell.id)!.push({ cell: b.cell, myOff: a.off, otherOff: b.off, w });
    nbrs.get(b.cell.id)!.push({ cell: a.cell, myOff: b.off, otherOff: a.off, w });
  };
  for (const l of ir.links) { if (l.op === '..' || l.op === '~~') continue; const a = resolve(l.a, l.scope), b = resolve(l.b, l.scope); if (a && b) addNb(a, b); }
  for (const m of ir.meshes) {
    const sid = m.ta.includes('.') ? m.ta.split('.')[0] : m.scope; if (!sid) continue;
    const sl = sitesL.find(s => s.def.id === sid); if (!sl) continue;
    const ra = sl.rows.find(r => r.tier === m.ta.split('.').pop()), rb = sl.rows.find(r => r.tier === m.tb.split('.').pop());
    if (!ra || !rb) continue;
    for (const a of ra.cells) for (const b of rb.cells) if (a.kind !== 'grp' && b.kind !== 'grp') addNb(ents.get(a.id)!, ents.get(b.id)!);
  }
  for (const sl of sitesL) {
    const R = sl.rows; if (!R.length) continue;
    const rowW = (r: { cells: Cell[] }) => r.cells.reduce((s, c) => s + c.w, 0) + (r.cells.length - 1) * K.INTRA;
    let anchor = 0; R.forEach((r, i) => { if (rowW(r) > rowW(R[anchor]) + 0.5) anchor = i; });
    const rowIndex = new Map<string, number>(); R.forEach((r, i) => r.cells.forEach(c => rowIndex.set(c.id, i)));
    const run = (reorder: boolean) => {
      // init: every row packed, centred on 0
      for (const r of R) { let x = -rowW(r) / 2; for (const c of r.cells) { c.cx = x + c.w / 2; x += c.w + K.INTRA; } }
      const sweep = (i: number) => {
        const r = R[i];
        const closer = (j: number) => (i < anchor ? j > i && j <= anchor : j < i && j >= anchor);
        const des: number[] = [], wts: number[] = [];
        for (const c of r.cells) {
          const ns = nbrs.get(c.id) ?? [];
          let use = ns.filter(n => closer(rowIndex.get(n.cell.id) ?? -1));
          if (!use.length) use = ns.filter(n => rowIndex.get(n.cell.id) !== i);
          const W = use.reduce((s, n) => s + n.w, 0);
          if (use.length) { des.push(use.reduce((s, n) => s + n.w * (n.cell.cx + n.otherOff - n.myOff), 0) / W); wts.push(1); }
          else { des.push(c.cx); wts.push(0.15); }
        }
        if (reorder && r.cells.length > 1) {
          // barycentric order: linked cells sorted by their desired centre, unlinked cells keep their slots
          const idx = r.cells.map((_, k) => k).filter(k => wts[k] === 1);
          const sorted = [...idx].sort((p, q) => des[p] - des[q] || p - q);
          const cells = [...r.cells], d2 = [...des], w2 = [...wts];
          idx.forEach((slot, k) => { cells[slot] = r.cells[sorted[k]]; d2[slot] = des[sorted[k]]; w2[slot] = wts[sorted[k]]; });
          r.cells.splice(0, r.cells.length, ...cells); placeRow(r.cells, d2, w2); return;
        }
        placeRow(r.cells, des, wts);
      };
      for (let i = anchor - 1; i >= 0; i--) sweep(i);
      for (let i = anchor + 1; i < R.length; i++) sweep(i);
      // second, lighter pass so rows above the anchor can also follow rows below (and vice versa)
      for (let i = anchor - 1; i >= 0; i--) sweep(i);
    };
    // crossings between straight cell-to-cell links of this site (row index as y)
    const crossings = () => {
      const segs: [number, number, number, number][] = [];
      for (const r of R) for (const c of r.cells) for (const n of nbrs.get(c.id) ?? []) {
        const i = rowIndex.get(c.id)!, j = rowIndex.get(n.cell.id); if (j === undefined || j <= i) continue;
        segs.push([c.cx + n.myOff, i, n.cell.cx + n.otherOff, j]);
      }
      let x = 0;
      for (let p = 0; p < segs.length; p++) for (let q = p + 1; q < segs.length; q++) {
        const [a1, i1, b1, j1] = segs[p], [a2, i2, b2, j2] = segs[q];
        if (i1 !== i2 || j1 !== j2) continue; // only links spanning the same rows can be compared simply
        if ((a1 - a2) * (b1 - b2) < -1) x++;
      }
      return x;
    };
    if (lo.reorder) {
      const orig = R.map(r => [...r.cells]);
      run(false); const base = crossings();
      run(true); const after = crossings();
      if (after >= base) { R.forEach((r, i) => r.cells.splice(0, r.cells.length, ...orig[i])); run(false); }
    } else run(false);
    const minL = Math.min(...R.flatMap(r => r.cells.map(c => c.cx - c.w / 2)));
    const maxR = Math.max(...R.flatMap(r => r.cells.map(c => c.cx + c.w / 2)));
    for (const r of R) for (const c of r.cells) c.cx -= minL;
    sl.cw = maxR - minL;
  }

  // 3. tier rails per macro row (shared by all sites of that row)
  const rowsIdx = [...new Set(sitesL.map(s => s.def.row))].sort((a, b) => a - b);
  const railsRel = new Map<number, { tier: string; y: number; h: number }[]>(); const rowH = new Map<number, number>();
  for (const r of rowsIdx) {
    const ss = sitesL.filter(s => s.def.row === r);
    const tiers = [...new Set(ss.flatMap(s => s.rows.map(x => x.tier)))].sort((a, b) => tierIdx.get(a)! - tierIdx.get(b)!);
    let y = K.PAD_TOP; const rl: { tier: string; y: number; h: number }[] = [];
    for (let ti = 0; ti < tiers.length; ti++) {
      const t = tiers[ti];
      const h = Math.max(...ss.flatMap(s => s.rows.filter(x => x.tier === t).flatMap(x => x.cells.map(c => c.h))));
      rl.push({ tier: t, y, h }); y += h + K.TIER;
    }
    railsRel.set(r, rl); rowH.set(r, snapUp(tiers.length ? y - K.TIER + K.PAD_BOT : K.PAD_TOP + 48));
  }

  // 4. macro grid
  const ncols = Math.max(1, ...sitesL.map(s => s.def.col + s.def.span));
  const nat = (s: SiteL) => Math.max(snapUp(s.cw + 2 * K.PAD_X), snapUp(s.def.label.length * 7.8 + 48));
  const colW = Array(ncols).fill(0);
  for (const s of sitesL) if (s.def.span === 1) colW[s.def.col] = Math.max(colW[s.def.col], nat(s));
  for (const s of [...sitesL].filter(s => s.def.span > 1).sort((a, b) => a.def.span - b.def.span)) {
    const have = colW.slice(s.def.col, s.def.col + s.def.span).reduce((a, b) => a + b, 0) + (s.def.span - 1) * K.SITE_X;
    const need = nat(s) - have;
    if (need > 0) for (let c = s.def.col; c < s.def.col + s.def.span; c++) colW[c] += snapUp(need / s.def.span);
  }
  const colX: number[] = []; let cx = 0; for (let c = 0; c < ncols; c++) { colX.push(cx); cx += colW[c] + (colW[c] ? K.SITE_X : 0); }
  const rowY = new Map<number, number>(); let ry = 0; for (const r of rowsIdx) { rowY.set(r, ry); ry += rowH.get(r)! + K.SITE_Y; }
  for (const s of sitesL) {
    s.x = colX[s.def.col]; s.y = rowY.get(s.def.row)!;
    s.w = colW.slice(s.def.col, s.def.col + s.def.span).reduce((a, b) => a + b, 0) + (s.def.span - 1) * K.SITE_X;
    s.h = rowH.get(s.def.row)!;
    s.contentX = s.x + snap((s.w - s.cw) / 2);
  }
  const rails = new Map<number, { tier: string; y: number; h: number }[]>();
  for (const r of rowsIdx) rails.set(r, railsRel.get(r)!.map(x => ({ ...x, y: rowY.get(r)! + x.y })));

  const place = () => {
    for (const s of sitesL) for (const r of s.rows) {
      const rl = railsRel.get(s.def.row)!.find(x => x.tier === r.tier)!;
      for (const c of r.cells) {
        c.ax = snap(s.contentX + c.cx - c.w / 2); c.ay = s.y + rl.y + snap((rl.h - c.h) / 2);
        for (const d of c.devs) { d.dev.ax = c.ax + d.dx; d.dev.ay = c.ay + d.dy; }
      }
    }
  };
  place();

  // 4b. (lo.mirror) mirror a site when that shortens its inter-site links (links to sites in other macro rows count half:
  // the cross-site alignment below can slide those)
  if (lo.mirror) {
    const ext = ir.links.flatMap(l => { if (l.op === '..') return []; const a = resolve(l.a, l.scope), b = resolve(l.b, l.scope); return a && b && a.site !== b.site ? [[a, b]] : []; }) as [Ent, Ent][];
    const cxOf = (e: Ent) => {
      if (e.kind === 'site') { const s = sitesL.find(x => x.def.id === e.id)!; return s.x + s.w / 2; }
      return e.cell ? e.cell.ax + e.cell.w / 2 + e.off : NaN;
    };
    const rowOfSite = (id: string) => sitesL.find(x => x.def.id === id)!.def.row;
    const cost = () => ext.reduce((t, [a, b]) => { const d = Math.abs(cxOf(a) - cxOf(b)); return t + (Number.isFinite(d) ? d * (rowOfSite(a.site) === rowOfSite(b.site) ? 1 : 0.5) : 0); }, 0);
    const flip = (s: SiteL) => { for (const r of s.rows) { for (const c of r.cells) c.cx = s.cw - c.cx; r.cells.reverse(); } place(); };
    for (const s of sitesL) {
      // only the right-hand one of two linked sites in the same macro row (sibling DCs joined by a DCI); zones / bands keep author order
      const sib = (o: string) => { const t = sitesL.find(x => x.def.id === o)!; return t.def.row === s.def.row && t.def.col < s.def.col; };
      if (s.def.kind === 'band' || s.def.kind === 'zone' || !ext.some(([a, b]) => (a.site === s.def.id && sib(b.site)) || (b.site === s.def.id && sib(a.site)))) continue;
      const before = cost(); flip(s);
      if (cost() > before * 0.9 - 8) flip(s); // keep only a clear gain
    }
  }

  // 5. cross-site alignment: an upper site slides its content so linked units sit straight above their partners
  const rowOf = new Map(sitesL.map(s => [s.def.id, s.def.row]));
  const absCx = (e: Ent) => (e.cell ? e.cell.ax + e.cell.w / 2 + e.off : NaN);
  const shiftSite = (s: SiteL, dir: 1 | -1) => {
    const ds: number[] = [];
    for (const l of ir.links) {
      if (l.op === '..' || l.op === '~~') continue;
      const a = resolve(l.a, l.scope), b = resolve(l.b, l.scope); if (!a || !b || !a.cell || !b.cell) continue;
      for (const [u, v] of [[a, b], [b, a]] as const) {
        if (u.site !== s.def.id || v.site === s.def.id) continue;
        const vs = sitesL.find(x => x.def.id === v.site)!;
        if (vs.def.kind === 'band') continue;
        if (dir === 1 ? vs.def.row <= s.def.row : vs.def.row >= s.def.row) continue;
        ds.push(absCx(v) - absCx(u));
      }
    }
    if (!ds.length) return false;
    let d = ds.reduce((a, b) => a + b, 0) / ds.length;
    const lo = s.x + K.PAD_X - s.contentX, hi = s.x + s.w - K.PAD_X - (s.contentX + s.cw);
    d = Math.max(lo, Math.min(hi, d));
    if (Math.abs(d) < 1) return true;
    s.contentX = snap(s.contentX + d); place(); return true;
  };
  const aligned = new Set<string>();
  for (const r of [...rowsIdx].reverse()) for (const s of sitesL.filter(x => x.def.row === r)) if (shiftSite(s, 1)) aligned.add(s.def.id);
  for (const r of rowsIdx) for (const s of sitesL.filter(x => x.def.row === r)) if (!aligned.has(s.def.id)) shiftSite(s, -1);

  // 5b. (lo.ext) zone units without links inside their site follow their partners in other sites
  if (lo.ext) {
    const partnersOf = new Map<string, number[]>();
    const cxAbs = (e: Ent) => (e.kind === 'site' ? (() => { const t = sitesL.find(x => x.def.id === e.id)!; return t.x + t.w / 2; })() : e.cell ? e.cell.ax + e.cell.w / 2 + e.off : NaN);
    for (const l of ir.links) {
      if (l.op === '..') continue;
      const a = resolve(l.a, l.scope), b = resolve(l.b, l.scope); if (!a || !b || a.site === b.site) continue;
      for (const [u, v] of [[a, b], [b, a]] as const) if (u.cell) { const x = cxAbs(v); if (Number.isFinite(x)) { if (!partnersOf.has(u.cell.id)) partnersOf.set(u.cell.id, []); partnersOf.get(u.cell.id)!.push(x - u.off); } }
    }
    for (const s of sitesL.filter(x => x.def.kind === 'zone')) for (const r of s.rows) {
      const key = (c: Cell) => { const p = partnersOf.get(c.id); return p && !nbrs.get(c.id)?.some(n => n.cell.tier !== c.tier) ? p.reduce((a, b) => a + b, 0) / p.length : undefined; };
      const ks = r.cells.map(key); const idx = ks.map((k, i) => (k === undefined ? -1 : i)).filter(i => i >= 0);
      if (!idx.length) continue;
      const sorted = [...idx].sort((p, q) => ks[p]! - ks[q]! || p - q); const cells = [...r.cells];
      idx.forEach((slot, k) => { cells[slot] = r.cells[sorted[k]]; });
      r.cells.splice(0, r.cells.length, ...cells);
      const des = r.cells.map(c => { const k = key(c); return k === undefined ? c.cx : k - s.contentX; });
      placeRow(r.cells, des, r.cells.map(c => (key(c) === undefined ? 0.15 : 1)));
      // keep the row inside the site's content box
      const lo2 = Math.min(...r.cells.map(c => c.cx - c.w / 2)), hi2 = Math.max(...r.cells.map(c => c.cx + c.w / 2));
      const minX = s.x + K.PAD_X - s.contentX, maxX = s.x + s.w - K.PAD_X - s.contentX;
      const sh = hi2 - lo2 > maxX - minX ? minX - lo2 : lo2 < minX ? minX - lo2 : hi2 > maxX ? maxX - hi2 : 0;
      for (const c of r.cells) c.cx += sh;
    }
    place();
  }

  const entRect = (e: Ent): Rect => {
    if (e.kind === 'site') { const s = sitesL.find(x => x.def.id === e.id)!; return rect(s.x, s.y, s.w, s.h); }
    if (e.kind === 'grp' || e.kind === 'pair') return rect(e.cell!.ax, e.cell!.ay, e.cell!.w, e.cell!.h);
    const d = devs.get(e.devs[0])!; return rect(d.ax, d.ay, d.w, d.h);
  };
  return { sites: sitesL, devs, cells, ents, rails, rowOf, tierIdx, resolve, entRect };
}
