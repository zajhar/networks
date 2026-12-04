// Geometry: node measure, inner area layouts, map repair, track sizing, placement, cross-area alignment.
import type { Doc, AreaDecl, NodeDecl } from './parse';
import { mkArea } from './parse';

export type Box = { x: number; y: number; w: number; h: number };
export type Pt = { x: number; y: number };
export const snap = (v: number) => Math.round(v / 8) * 8;
export const PAD = 24, HEAD = 32, GX = 80, GY = 88, MARGIN = 48, TITLE_H = 88;

export function measureNode(n: NodeDecl): { w: number; h: number } {
  const sub = n.sub ?? '';
  const chars = Math.max(n.label.length * 1.0, (n.model ?? '').length * 0.9, sub.length * 0.85, n.badges.length * 9);
  const w = Math.min(232, Math.max(152, snap(chars * 7 + 64)));
  const lines = 1 + (n.model ? 1 : 0) + (sub || n.count ? 1 : 0) + (n.badges.length || n.count ? 1 : 0);
  return { w, h: lines >= 4 ? 72 : 64 };
}

type Item = { id: string; isArea: boolean; w: number; h: number; tier: number; order: number };
export type Inner = { w: number; h: number; pos: Map<string, Pt>; rows: string[][] };

function gaps(a: AreaDecl) { const g = a.density === 'tight' ? 24 : a.density === 'airy' ? 64 : 40; return { gx: g, gy: a.density === 'tight' ? 32 : a.density === 'airy' ? 72 : 48 }; }

/** Lay out items inside an area content box. availW (optional) lets justify=between spread rows. */
export function innerLayout(a: AreaDecl, items: Item[], rep: string[], availW?: number): Inner {
  const pos = new Map<string, Pt>(); const rows: string[][] = [];
  if (!items.length) return { w: 0, h: 0, pos, rows };
  const { gx, gy } = gaps(a);
  const between = a.justify === 'between' && availW !== undefined;
  const rowOf = (list: Item[], y: number, totalW?: number) => {
    const sw = list.reduce((s, i) => s + i.w, 0); let g = gx;
    let x0 = 0;
    if (totalW !== undefined && list.length) {
      if (between && list.length > 1) g = Math.max(gx, Math.min(gx * 6, (totalW - sw) / (list.length - 1)));
      x0 = (totalW - (sw + g * (list.length - 1))) / 2;
    }
    const rh = Math.max(...list.map(i => i.h)); let x = x0;
    for (const i of list) { pos.set(i.id, { x: snap(x), y: snap(y + (rh - i.h) / 2) }); x += i.w + g; }
    rows.push(list.filter(i => !i.isArea).map(i => i.id));
    return { w: sw + g * (list.length - 1), h: rh };
  };
  const stackRows = (groups: Item[][], gyy: number) => {
    // measure, then centre each row on the widest
    const widths = groups.map(g => g.reduce((s, i) => s + i.w, 0) + gx * (g.length - 1));
    const W = Math.max(availW ?? 0, ...widths); let y = 0;
    for (const g of groups) { const r = rowOf(g, y, W); y += r.h + gyy; }
    return { w: Math.max(...widths), h: y - gyy };
  };
  let lay = a.layout; let n = 0;
  const gm = lay.match(/^grid:?(\d+)?$/); if (gm) { n = +(gm[1] ?? 0) || Math.ceil(Math.sqrt(items.length)); lay = 'grid'; }
  if (lay.startsWith('hub')) {
    const hubId = lay.split(':')[1]; const hub = items.find(i => i.id === hubId) ?? items[0];
    if (hubId && hub.id !== hubId) rep.push(`HUB_MISSING area ${a.id} hub "${hubId}" -> ${hub.id}`);
    return ringLayout(items.filter(i => i !== hub), hub, gx, gy, pos, rows);
  }
  if (lay === 'ring') return ringLayout(items, undefined, gx, gy, pos, rows);
  if (lay === 'col') {
    const W = Math.max(...items.map(i => i.w)); let y = 0;
    for (const i of items) { pos.set(i.id, { x: snap((W - i.w) / 2), y }); rows.push(i.isArea ? [] : [i.id]); y += i.h + gy * 0.67; y = snap(y); }
    return { w: W, h: y - snap(gy * 0.67), pos, rows };
  }
  if (lay === 'grid' || lay === 'pair') {
    const k = lay === 'pair' ? 2 : n; const groups: Item[][] = [];
    for (let i = 0; i < items.length; i += k) groups.push(items.slice(i, i + k));
    // grid: uniform cells so columns align
    if (lay === 'grid') {
      const cw = Math.max(...items.map(i => i.w)), ch = Math.max(...items.map(i => i.h));
      groups.forEach((g, r) => g.forEach((it, c) => pos.set(it.id, { x: snap(c * (cw + gx) + (cw - it.w) / 2), y: snap(r * (ch + gy * 0.67) + (ch - it.h) / 2) })));
      groups.forEach(g => rows.push(g.filter(i => !i.isArea).map(i => i.id)));
      const cols = Math.min(k, items.length);
      return { w: cols * cw + (cols - 1) * gx, h: snap(groups.length * ch + (groups.length - 1) * gy * 0.67), pos, rows };
    }
    const r = stackRows(groups, gy); return { ...r, pos, rows };
  }
  if (lay === 'tiers') {
    const tiers = [...new Set(items.map(i => i.tier))].sort((x, y) => x - y);
    const r = stackRows(tiers.map(t => items.filter(i => i.tier === t)), gy + 24); return { ...r, pos, rows };
  }
  if (lay !== 'row') rep.push(`LAYOUT_UNKNOWN area ${a.id} "${a.layout}" -> row`);
  const r = stackRows([items], gy); return { ...r, pos, rows };
}

function ringLayout(spokes: Item[], hub: Item | undefined, gx: number, gy: number, pos: Map<string, Pt>, rows: string[][]): Inner {
  // 3x3 compass grid: hub centre, spokes W,E,N,S,NW,NE,SW,SE (aligned, orthogonal-friendly). >8 spokes -> extra rows.
  const order: [number, number][] = hub ? [[1, 0], [1, 2], [0, 1], [2, 1], [0, 0], [0, 2], [2, 0], [2, 2]] : [[0, 1], [1, 2], [2, 1], [1, 0], [0, 0], [0, 2], [2, 2], [2, 0]];
  const all = hub ? [hub, ...spokes] : spokes;
  const cw = Math.max(...all.map(i => i.w)), ch = Math.max(...all.map(i => i.h));
  const cells: [Item, number, number][] = [];
  if (hub) cells.push([hub, 1, 1]);
  spokes.forEach((s, i) => { const o = order[i] ?? [3 + Math.floor((i - 8) / 3), (i - 8) % 3]; cells.push([s, o[0], o[1]]); });
  const usedR = [...new Set(cells.map(c => c[1]))].sort(), usedC = [...new Set(cells.map(c => c[2]))].sort();
  const gyy = gy * 0.75;
  for (const [it, r, c] of cells) {
    const ri = usedR.indexOf(r), ci = usedC.indexOf(c);
    pos.set(it.id, { x: snap(ci * (cw + gx) + (cw - it.w) / 2), y: snap(ri * (ch + gyy) + (ch - it.h) / 2) });
  }
  for (const r of usedR) rows.push(cells.filter(c => c[1] === r && !c[0].isArea).map(c => c[0].id));
  return { w: usedC.length * cw + (usedC.length - 1) * gx, h: snap(usedR.length * ch + (usedR.length - 1) * gyy), pos, rows: [] };
}

export type Placed = {
  areaBox: Map<string, Box>; nodeBox: Map<string, Box>; contentBox: Map<string, Box>;
  rowsByArea: Map<string, string[][]>; resolvedMap: string[][]; grid: { colX: number[]; colW: number[]; rowY: number[]; rowH: number[] };
  topAreas: string[]; legendBox?: Box; width: number; height: number;
};

export function place(doc: Doc, panelSize: (a: AreaDecl, w?: number) => { w: number; h: number }, legendSize: { w: number; h: number }, rep: string[]): Placed {
  const areas = doc.areas;
  // ---- children lists ----
  for (const a of areas.values()) if (a.parent && (!areas.has(a.parent) || a.parent === a.id)) { rep.push(`AREA_PARENT ${a.id} in=${a.parent} unknown -> top level`); a.parent = undefined; }
  const kids = new Map<string, Item[]>();
  const nodeSize = new Map<string, { w: number; h: number }>();
  for (const n of doc.nodes.values()) nodeSize.set(n.id, measureNode(n));
  const sizeCache = new Map<string, { w: number; h: number; inner: Inner }>();
  const itemsOf = (aid: string): Item[] => {
    if (kids.has(aid)) return kids.get(aid)!;
    const list: (Item & { idx: number })[] = [];
    for (const n of doc.nodes.values()) if (n.area === aid) { const s = nodeSize.get(n.id)!; list.push({ id: n.id, isArea: false, w: s.w, h: s.h, tier: n.tier, order: n.order ?? 1e9, idx: n.idx }); }
    for (const a of areas.values()) if (a.parent === aid) { const s = areaSize(a.id); list.push({ id: a.id, isArea: true, w: s.w, h: s.h, tier: 0, order: 1e9, idx: a.idx }); }
    list.sort((x, y) => (x.order - y.order) || (x.idx - y.idx));
    kids.set(aid, list); return list;
  };
  const chrome = (a: AreaDecl) => a.variant === 'none' ? { px: 0, top: 0, bottom: 0 } : { px: PAD, top: HEAD, bottom: PAD };
  function areaSize(aid: string): { w: number; h: number; inner: Inner } {
    if (sizeCache.has(aid)) return sizeCache.get(aid)!;
    const a = areas.get(aid)!;
    if (a.panel) { const s = panelSize(a); const r = { ...s, inner: { w: s.w, h: s.h, pos: new Map(), rows: [] } }; sizeCache.set(aid, r); return r; }
    const inner = innerLayout(a, itemsOf(aid), rep);
    const c = chrome(a);
    const labelW = a.label.length * 7.5 + 40;
    const r = { w: snap(Math.max(inner.w + 2 * c.px, a.variant === 'none' ? 0 : labelW, 160)), h: snap(Math.max(inner.h, 48) + c.top + c.bottom), inner };
    sizeCache.set(aid, r); return r;
  }

  // ---- map repair ----
  let map = doc.map.map(r => r.slice());
  if (map.length > 6 || map.some(r => r.length > 6)) rep.push(`MAP_TOO_BIG ${map.length}x${Math.max(...map.map(r => r.length))} (cap 6x6) kept`);
  if (map.length > 8) map = map.slice(0, 8);
  let C = Math.max(0, ...map.map(r => r.length));
  map = map.map(r => { if (r.length < C) rep.push(`MAP_RAGGED row "${r.join(' ')}" padded`); return [...r, ...Array(C - r.length).fill('.')]; });
  // unknown cell names
  for (const r of map) for (let c = 0; c < r.length; c++) if (r[c] !== '.' && !areas.has(r[c])) {
    const hasKids = [...doc.nodes.values()].some(n => n.area === r[c]);
    if (hasKids) { areas.set(r[c], mkArea(r[c], 999)); } else { rep.push(`MAP_UNKNOWN cell "${r[c]}" -> .`); r[c] = '.'; }
  }
  for (const a of areas.values()) if (a.parent && map.some(r => r.includes(a.id))) { rep.push(`MAP_NESTED ${a.id} has in= and map cells; map wins`); a.parent = undefined; }
  // rectangles
  const rect = new Map<string, { r0: number; c0: number; r1: number; c1: number }>();
  const ids = [...new Set(map.flat())].filter(x => x !== '.');
  for (const id of ids) {
    let r0 = 99, c0 = 99, r1 = -1, c1 = -1;
    map.forEach((row, r) => row.forEach((v, c) => { if (v === id) { r0 = Math.min(r0, r); r1 = Math.max(r1, r); c0 = Math.min(c0, c); c1 = Math.max(c1, c); } }));
    let ok = true; let filled = 0;
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) { if (map[r][c] !== id && map[r][c] !== '.') ok = false; if (map[r][c] === '.') filled++; }
    if (ok) {
      if (filled) rep.push(`MAP_FILL ${id} non-rectangular -> bbox r${r0 + 1}c${c0 + 1} ${c1 - c0 + 1}x${r1 - r0 + 1}`);
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) map[r][c] = id;
      rect.set(id, { r0, c0, r1, c1 });
    } else {
      // largest all-id rectangle
      let best = { r0, c0, r1: r0, c1: c0, a: 0 };
      for (let a0 = r0; a0 <= r1; a0++) for (let b0 = c0; b0 <= c1; b0++) for (let a1 = a0; a1 <= r1; a1++) for (let b1 = b0; b1 <= c1; b1++) {
        let all = true; for (let r = a0; r <= a1 && all; r++) for (let c = b0; c <= b1; c++) if (map[r][c] !== id) { all = false; break; }
        const ar = (a1 - a0 + 1) * (b1 - b0 + 1); if (all && ar > best.a) best = { r0: a0, c0: b0, r1: a1, c1: b1, a: ar };
      }
      map.forEach((row, r) => row.forEach((v, c) => { if (v === id && (r < best.r0 || r > best.r1 || c < best.c0 || c > best.c1)) map[r][c] = '.'; }));
      rect.set(id, best); rep.push(`MAP_SPLIT ${id} overlapped other areas -> kept largest rectangle r${best.r0 + 1}c${best.c0 + 1}`);
    }
  }
  // at= escape hatch and missing areas
  const top = [...areas.values()].filter(a => !a.parent);
  for (const a of top) {
    if (rect.has(a.id)) continue;
    if (a.at) {
      const { r, c, w, h } = a.at;
      while (map.length < r + h) map.push(Array(C).fill('.'));
      if (C < c + w) { map = map.map(row => [...row, ...Array(c + w - C).fill('.')]); C = c + w; }
      let free = true; for (let i = r; i < r + h; i++) for (let j = c; j < c + w; j++) if (map[i][j] !== '.') free = false;
      if (free) { for (let i = r; i < r + h; i++) for (let j = c; j < c + w; j++) map[i][j] = a.id; rect.set(a.id, { r0: r, c0: c, r1: r + h - 1, c1: c + w - 1 }); continue; }
      rep.push(`AT_TAKEN ${a.id} cells busy -> appended`);
    }
  }
  const missing = top.filter(a => !rect.has(a.id) && (a.panel || itemsOf(a.id).length));
  for (const a of top) if (!rect.has(a.id) && !missing.includes(a)) rep.push(`AREA_EMPTY ${a.id} not in map and empty -> dropped`);
  if (missing.length) {
    rep.push(`MAP_APPEND ${missing.map(a => a.id).join(',')} not in map -> new bottom row`);
    if (C === 0) C = missing.length;
    const row: string[] = Array(Math.max(C, missing.length)).fill('.');
    if (missing.length > C) { map = map.map(r => [...r, ...Array(missing.length - C).fill('.')]); C = missing.length; }
    const span = Math.floor(C / missing.length);
    missing.forEach((a, i) => { const c0 = i * span, c1 = i === missing.length - 1 ? C - 1 : c0 + span - 1; for (let c = c0; c <= c1; c++) row[c] = a.id; rect.set(a.id, { r0: map.length, c0, r1: map.length, c1 }); });
    map.push(row);
  }
  const R = map.length;

  // ---- track sizing ----
  const colW = Array(C).fill(0), rowH = Array(R).fill(0);
  const sz = new Map<string, { w: number; h: number }>();
  for (const id of rect.keys()) sz.set(id, areaSize(id));
  const entries = [...rect.entries()];
  for (const [axisW, tracks, g, lo, hi] of [['w', colW, GX, 'c0', 'c1'], ['h', rowH, GY, 'r0', 'r1']] as const) {
    const sorted = entries.slice().sort((x, y) => (x[1][hi] - x[1][lo]) - (y[1][hi] - y[1][lo]));
    for (const [id, rc] of sorted) {
      const need = sz.get(id)![axisW]; const span = rc[hi] - rc[lo] + 1;
      const have = tracks.slice(rc[lo], rc[hi] + 1).reduce((s, v) => s + v, 0) + g * (span - 1);
      if (need > have) { const add = (need - have) / span; for (let t = rc[lo]; t <= rc[hi]; t++) tracks[t] += add; }
    }
    for (let t = 0; t < tracks.length; t++) tracks[t] = snap(Math.max(tracks[t], 32) + 4);
  }
  // ---- stretch toward frame aspect: grow '.'/panel tracks first, topology tracks max 1.25x ----
  const isSoft = (axis: 'c' | 'r', t: number) => {
    const cells = axis === 'c' ? map.map(r => r[t]) : map[t];
    return cells.every(v => v === '.' || !!areas.get(v)?.panel);
  };
  const totW = () => colW.reduce((s, v) => s + v, 0) + GX * (C - 1);
  const totH = () => rowH.reduce((s, v) => s + v, 0) + GY * (R - 1) + TITLE_H;
  const target = doc.frame; const ratio0 = totW() / totH();
  const grow = (tracks: number[], axis: 'c' | 'r', need: number) => {
    const soft = tracks.map((_, t) => isSoft(axis, t)); const base = tracks.slice();
    for (const pass of [0, 1]) {
      const cand = tracks.map((_, t) => t).filter(t => pass === 0 ? soft[t] : !soft[t]);
      if (!cand.length || need <= 0) continue;
      const cap = (t: number) => (pass === 0 ? base[t] * 1.6 : base[t] * 1.25) - tracks[t];
      const room = cand.reduce((s, t) => s + Math.max(0, cap(t)), 0); if (room <= 0) continue;
      const f = Math.min(1, need / room);
      for (const t of cand) { const add = snap(Math.max(0, cap(t)) * f); tracks[t] += add; need -= add; }
    }
  };
  if (ratio0 < target / 1.15) grow(colW, 'c', target * totH() - totW());
  else if (ratio0 > target * 1.15) grow(rowH, 'r', (totW() / target - totH()));
  const ratio1 = totW() / totH();
  if (Math.abs(ratio1 - ratio0) > 0.01) rep.push(`STRETCH aspect ${ratio0.toFixed(2)} -> ${ratio1.toFixed(2)} (frame ${target.toFixed(2)})`);

  const colX: number[] = [], rowY: number[] = [];
  { let x = MARGIN; for (let c = 0; c < C; c++) { colX.push(x); x += colW[c] + GX; } }
  { let y = MARGIN + TITLE_H; for (let r = 0; r < R; r++) { rowY.push(y); y += rowH[r] + GY; } }

  // ---- place ----
  const areaBox = new Map<string, Box>(), nodeBox = new Map<string, Box>(), contentBox = new Map<string, Box>(), rowsByArea = new Map<string, string[][]>();
  const placeArea = (aid: string, box: Box) => {
    areaBox.set(aid, box); const a = areas.get(aid)!; if (a.panel) return;
    const c = chrome(a);
    const cb = { x: box.x + c.px, y: box.y + c.top, w: box.w - 2 * c.px, h: box.h - c.top - c.bottom };
    contentBox.set(aid, cb);
    const inner = a.justify === 'between' ? innerLayout(a, itemsOf(aid), [], cb.w) : areaSize(aid).inner;
    const ox = a.justify === 'between' ? 0 : a.justify === 'start' ? 0 : a.justify === 'end' ? cb.w - inner.w : (cb.w - inner.w) / 2;
    const oy = a.valign === 'top' ? 0 : a.valign === 'bottom' ? cb.h - inner.h : (cb.h - inner.h) / 2;
    rowsByArea.set(aid, inner.rows);
    for (const it of itemsOf(aid)) {
      const p = inner.pos.get(it.id)!; const x = snap(cb.x + ox + p.x), y = snap(cb.y + oy + p.y);
      if (it.isArea) placeArea(it.id, { x, y, w: it.w, h: it.h }); else nodeBox.set(it.id, { x, y, w: it.w, h: it.h });
    }
  };
  for (const [id, rc] of rect) {
    placeArea(id, { x: colX[rc.c0], y: rowY[rc.r0], w: colX[rc.c1] + colW[rc.c1] - colX[rc.c0], h: rowY[rc.r1] + rowH[rc.r1] - rowY[rc.r0] });
  }
  // ---- legend docking: declared panel=legend wins; else biggest free '.' block; else bottom-right strip ----
  let legendBox: Box | undefined;
  const legendArea = [...areas.values()].find(a => a.panel === 'legend' && areaBox.has(a.id));
  if (!legendArea) {
    let best: Box | undefined;
    // any rectangle of '.' cells (prefer bottom-right, then smallest)
    for (let r0 = 0; r0 < R; r0++) for (let c0 = 0; c0 < C; c0++) for (let r1 = r0; r1 < R; r1++) for (let c1 = c0; c1 < C; c1++) {
      let all = true; for (let r = r0; r <= r1 && all; r++) for (let c = c0; c <= c1; c++) if (map[r][c] !== '.') { all = false; break; }
      if (!all) continue;
      const b = { x: colX[c0], y: rowY[r0], w: colX[c1] + colW[c1] - colX[c0], h: rowY[r1] + rowH[r1] - rowY[r0] };
      if (b.w < legendSize.w || b.h < legendSize.h) continue;
      const score = (q: Box) => (q.y + q.h) * 2 + (q.x + q.w) - (q.w * q.h) / 5000;
      if (!best || score(b) > score(best)) best = b;
    }
    if (best) legendBox = { x: best.x + best.w - legendSize.w, y: best.y + best.h - legendSize.h, ...legendSize };
    else { const W = totW(); const y = rowY[R - 1] + rowH[R - 1] + 40; legendBox = { x: MARGIN + W - legendSize.w, y, ...legendSize }; rep.push('LEGEND_DOCK no legend area / free cell -> bottom-right strip'); }
  }
  return { areaBox, nodeBox, contentBox, rowsByArea, resolvedMap: map, grid: { colX, colW, rowY, rowH }, topAreas: [...rect.keys()], legendBox, width: totW() + 2 * MARGIN, height: totH() + 2 * MARGIN };
}

/** Cross-area alignment: shift whole node rows (never permute) so they sit under their connected neighbours above. */
export function alignAcross(doc: Doc, P: Placed, adj: Map<string, Set<string>>, rep: string[]) {
  const areaOrder = [...P.rowsByArea.keys()].sort((a, b) => P.areaBox.get(a)!.y - P.areaBox.get(b)!.y);
  let moved = 0;
  for (const aid of areaOrder) {
    const a = doc.areas.get(aid)!; if (a.justify === 'between' || a.layout.startsWith('hub') || a.layout === 'ring') continue;
    const ab = P.areaBox.get(aid)!; const cb = P.contentBox.get(aid)!;
    for (const row of P.rowsByArea.get(aid)!) {
      if (!row.length) continue;
      const deltas: number[] = [];
      for (const id of row) {
        const nb = [...(adj.get(id) ?? [])].map(o => P.nodeBox.get(o)).filter((b): b is Box => !!b && b.y + b.h <= ab.y - 8);
        if (!nb.length) continue;
        const me = P.nodeBox.get(id)!; deltas.push(nb.reduce((s, b) => s + b.x + b.w / 2, 0) / nb.length - (me.x + me.w / 2));
      }
      if (!deltas.length) continue;
      let d = deltas.reduce((s, v) => s + v, 0) / deltas.length;
      const minX = Math.min(...row.map(id => P.nodeBox.get(id)!.x)), maxX = Math.max(...row.map(id => P.nodeBox.get(id)!.x + P.nodeBox.get(id)!.w));
      d = Math.max(cb.x - minX, Math.min(cb.x + cb.w - maxX, d)); d = snap(d);
      if (Math.abs(d) >= 8) { for (const id of row) P.nodeBox.get(id)!.x += d; moved++; }
    }
  }
  for (const al of doc.aligns) {
    const A = P.nodeBox.get(al.a), B = P.nodeBox.get(al.b);
    if (!A || !B) { rep.push(`ALIGN_MISSING ${al.a} with ${al.b}`); continue; }
    const area = doc.nodes.get(al.a)!.area; const cb = P.contentBox.get(area)!;
    const row = P.rowsByArea.get(area)?.find(r => r.includes(al.a)) ?? [al.a];
    if (al.axis === 'x') {
      let d = (B.x + B.w / 2) - (A.x + A.w / 2);
      const minX = Math.min(...row.map(id => P.nodeBox.get(id)!.x)), maxX = Math.max(...row.map(id => P.nodeBox.get(id)!.x + P.nodeBox.get(id)!.w));
      d = Math.max(cb.x - minX, Math.min(cb.x + cb.w - maxX, d));
      for (const id of row) P.nodeBox.get(id)!.x += d;
    } else {
      const d = Math.max(cb.y - A.y, Math.min(cb.y + cb.h - A.y - A.h, (B.y + B.h / 2) - (A.y + A.h / 2))); A.y += d;
    }
  }
  if (moved) rep.push(`ALIGN_ROWS shifted ${moved} row(s) under connected neighbours`);
}
