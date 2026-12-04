// Round 5 feedback generators for the LLM layout CORRECTOR (called via llm-engine.ts `feedback` / `sizes`).
// All modes are built from the CODE render of a case (public/out/r3-A-dsl3-<case>.json, else r5-code-<case>.json)
// plus runs/r4/eng/<case>/{elements,engine-layout}.json. Output: runs/r5/fb/<case>/.
//   png    full.png            copy of the current fixed-viewport screenshot (2200x1400 @1.5)  [+ native-1to1.png, measurement only]
//   text   problems.txt        canvas stats, empty regions, per-site bboxes, problems with ids, ASCII occupancy map (<= ~2500 tok)
//   thumb  overview.jpg        1024 px wide JPEG q75 with big site-id labels; crop1/2.jpg (<=1024x1024, 1:1) on worst regions; crops.txt
//   schema schema.png          <=1024 px wide schematic: containers + ids, devices as plain rects, inter-site lines (width ~ #links), ticks
// Images are rendered with Playwright (dev server :5173 for render-based images; setContent for the schema). No new deps.
import fs from 'node:fs'; import path from 'node:path'; import { execSync } from 'node:child_process';
import { chromium, type Page } from 'playwright';

const ROOT = path.resolve('..');
const rd = (f: string) => JSON.parse(fs.readFileSync(f, 'utf8'));
type Box = { x: number; y: number; w: number; h: number };
type P = { x: number; y: number };
const PAD = 40; // margin of the 1:1 page export (shot.ts --native uses the same)

// ---------- geometry helpers (same estimates as llm-engine.ts check)
const NW = 400;
function noteH(d: any, nw = NW) {
  const per = Math.floor((nw - 40) / 5.9); let h = 26 + 24;
  for (const l of d.lines ?? []) h += Math.ceil(Math.max(1, l.length) / per) * 15 + 4;
  if (d.table) { const cw = (nw - 24) / d.table.columns.length; const cpl = Math.max(4, Math.floor((cw - 8) / 5.6));
    h += 22; for (const r of d.table.rows) h += Math.max(...r.map((c: string) => Math.ceil(Math.max(1, c.length) / cpl))) * 14 + 8; }
  return Math.ceil(h / 8) * 8 + 8;
}
const TXT: Record<string, [number, number]> = { sm: [11, 0.66], md: [14, 0.55], lg: [20, 0.58], xl: [28, 0.58] };
const textSize = (d: any) => { const [px, k] = TXT[d.size ?? 'md']; return { w: Math.ceil(d.text.length * px * k), h: Math.ceil(px * 1.35) }; };
function nodeSize(n: any) {
  if (n.type === 'group') return { w: n.width, h: n.height };
  if (n.type === 'device') return { w: n.data.width ?? 150, h: n.data.height ?? 64 };
  if (n.type === 'note') return { w: n.width ?? 320, h: noteH(n.data, n.width ?? 320) };
  return textSize(n.data);
}
function absMap(doc: any) {
  const byId = new Map<string, any>(doc.nodes.map((n: any) => [n.id, n])); const memo = new Map<string, Box>();
  const abs = (id: string): Box => { if (memo.has(id)) return memo.get(id)!; const n = byId.get(id)!; const p = n.parentId ? abs(n.parentId) : { x: 0, y: 0 };
    const s = nodeSize(n); const b = { x: p.x + n.position.x, y: p.y + n.position.y, w: s.w, h: s.h }; memo.set(id, b); return b; };
  for (const n of doc.nodes) abs(n.id);
  return { byId, abs: memo };
}
function segRect(a: P, b: P, r: Box) {
  let t0 = 0, t1 = 1; const dx = b.x - a.x, dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x - r.x], [dx, r.x + r.w - a.x], [-dy, a.y - r.y], [dy, r.y + r.h - a.y]]) {
    if (Math.abs(p) < 1e-9) { if (q <= 0) return false; continue; }
    const t = q / p; if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t1 - t0 > 1e-6;
}
function segX(a: P, b: P, c: P, d: P): P | null {
  const den = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x); if (Math.abs(den) < 1e-9) return null;
  const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / den, u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / den;
  return t > 0.01 && t < 0.99 && u > 0.01 && u < 0.99 ? { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t } : null;
}

// ---------- analysis of the code render
export function renderName(cs: string) { return fs.existsSync(`public/out/r3-A-dsl3-${cs}.json`) ? `r3-A-dsl3-${cs}` : `r5-code-${cs}`; }
function analyse(cs: string) {
  const name = renderName(cs); const doc = rd(`public/out/${name}.json`);
  const el = rd(path.join(ROOT, 'runs/r4/eng', cs, 'elements.json'));
  const { byId, abs } = absMap(doc);
  const siteOf = (id: string): string => { const n = byId.get(id); return n?.parentId ? siteOf(n.parentId) : id; };
  const top = doc.nodes.filter((n: any) => !n.parentId && !/^tier-\d+-/.test(n.id) && n.id !== 'subtitle');
  const sites = top.filter((n: any) => n.type === 'group');
  const panels = top.filter((n: any) => n.type === 'note');
  // canvas = bbox of everything (incl. tier labels), like `check`
  const all = [...abs.values()]; const x0 = Math.min(...all.map(b => b.x)), y0 = Math.min(...all.map(b => b.y));
  const W = Math.max(...all.map(b => b.x + b.w)) - x0, H = Math.max(...all.map(b => b.y + b.h)) - y0;
  const border = (b: Box, tx: number, ty: number) => { const cx = b.x + b.w / 2, cy = b.y + b.h / 2, dx = tx - cx, dy = ty - cy; if (!dx && !dy) return { x: cx, y: cy };
    const s = Math.min((b.w / 2) / Math.abs(dx || 1e-9), (b.h / 2) / Math.abs(dy || 1e-9)); return { x: cx + dx * s, y: cy + dy * s }; };
  const poly = (e: any): P[] => { if (e.data?.points?.length >= 2) return e.data.points;
    const s = abs.get(e.source)!, t = abs.get(e.target)!; return [border(s, t.x + t.w / 2, t.y + t.h / 2), border(t, s.x + s.w / 2, s.y + s.h / 2)]; };
  const boxes = doc.nodes.filter((n: any) => n.type === 'device' || n.type === 'note' || n.id === 'title').map((n: any) => { const b = abs.get(n.id)!; return { id: n.id, b: { x: b.x + 2, y: b.y + 2, w: b.w - 4, h: b.h - 4 } }; });
  const E = doc.edges.filter((e: any) => byId.has(e.source) && byId.has(e.target)).map((e: any) => ({ e, p: poly(e), flow: e.data?.kind === 'flow' }));
  // problems
  const thru: { edge: string; src: string; tgt: string; box: string; flow: boolean; at: P }[] = [];
  for (const { e, p, flow } of E) { const rel = new Set([e.source, e.target]);
    for (const o of boxes) if (!rel.has(o.id) && p.slice(1).some((q: P, i: number) => segRect(p[i], q, o.b))) thru.push({ edge: flow ? e.id.replace(/-\d+-\d+$/, '') : e.id, src: e.source, tgt: e.target, box: o.id, flow, at: { x: o.b.x + o.b.w / 2, y: o.b.y + o.b.h / 2 } }); }
  const cross: { a: string; b: string; key: string; at: P; flow: boolean }[] = [];
  const pairKey = (e: any) => { const a = siteOf(e.source), b = siteOf(e.target); return a === b ? a : [a, b].sort().join('~'); };
  for (let i = 0; i < E.length; i++) for (let j = i + 1; j < E.length; j++) {
    const P1 = E[i].p, Q = E[j].p;
    for (let a = 0; a + 1 < P1.length; a++) for (let b = 0; b + 1 < Q.length; b++) { const x = segX(P1[a], P1[a + 1], Q[b], Q[b + 1]);
      if (x) cross.push({ a: E[i].e.id, b: E[j].e.id, key: [pairKey(E[i].e), pairKey(E[j].e)].sort().join(' x '), at: x, flow: E[i].flow || E[j].flow }); }
  }
  // sibling overlaps + cramped gaps (same parent; top level = sites, panels, title)
  const an_isNote = (id: string) => byId.get(id)?.type === 'note';
  const sib = new Map<string, string[]>();
  for (const n of doc.nodes) { if (/^tier-\d+-/.test(n.id) || n.id === 'subtitle') continue; const k = n.parentId ?? '_'; if (!sib.has(k)) sib.set(k, []); sib.get(k)!.push(n.id); }
  const overl: { a: string; b: string; area: number; at: P }[] = []; const cramped: { a: string; b: string; gap: number; at: P }[] = [];
  for (const ids of sib.values()) for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const A = abs.get(ids[i])!, B = abs.get(ids[j])!;
    const ox = Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x), oy = Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y);
    const at = { x: (Math.max(A.x, B.x) + Math.min(A.x + A.w, B.x + B.w)) / 2, y: (Math.max(A.y, B.y) + Math.min(A.y + A.h, B.y + B.h)) / 2 };
    const notes = an_isNote(ids[i]) && an_isNote(ids[j]); // stacked side-rail panels use 16px by design: not a problem
    if (ox > 0 && oy > 0 && ox * oy > 4) overl.push({ a: ids[i], b: ids[j], area: Math.round(ox * oy), at });
    else if (notes) continue;
    else if (oy > 0 && ox <= 0 && -ox < 24) cramped.push({ a: ids[i], b: ids[j], gap: Math.round(-ox), at });
    else if (ox > 0 && oy <= 0 && -oy < 24) cramped.push({ a: ids[i], b: ids[j], gap: Math.round(-oy), at });
  }
  return { name, doc, el, byId, abs, siteOf, top, sites, panels, x0, y0, W, H, E, thru, cross, overl, cramped };
}
type An = ReturnType<typeof analyse>;

// weighted problem points -> best windows (canvas coords)
function worstWindows(an: An, ww: number, wh: number, k = 2) {
  const pts = [...an.thru.map(t => ({ ...t.at, w: 3 })), ...an.overl.map(o => ({ ...o.at, w: 2 })), ...an.cross.map(c => ({ ...c.at, w: 1 })), ...an.cramped.map(c => ({ ...c.at, w: 0.5 }))];
  const clampX = (x: number) => Math.max(an.x0, Math.min(an.x0 + an.W - ww, x)), clampY = (y: number) => Math.max(an.y0, Math.min(an.y0 + an.H - wh, y));
  const out: (Box & { score: number; n: number })[] = [];
  for (let r = 0; r < k; r++) {
    let best: (Box & { score: number; n: number }) | null = null;
    for (const c of pts) {
      const x = Math.round(clampX(c.x - ww / 2)), y = Math.round(clampY(c.y - wh / 2));
      if (out.some(o => Math.max(0, Math.min(o.x + o.w, x + ww) - Math.max(o.x, x)) * Math.max(0, Math.min(o.y + o.h, y + wh) - Math.max(o.y, y)) > 0.3 * ww * wh)) continue;
      const inn = pts.filter(q => q.x >= x && q.x <= x + ww && q.y >= y && q.y <= y + wh);
      const score = inn.reduce((a, q) => a + q.w, 0);
      if (!best || score > best.score) best = { x, y, w: Math.round(Math.min(ww, an.W)), h: Math.round(Math.min(wh, an.H)), score, n: inn.length };
    }
    if (!best || best.score <= 0) break; out.push(best);
  }
  return out;
}

// ---------- text mode
function textMode(an: An) {
  const { W, H, x0, y0 } = an; const L: string[] = [];
  const R = (v: number) => Math.round(v);
  // occupancy (top-level boxes) at 16 px
  const G = 16, gw = Math.ceil(W / G), gh = Math.ceil(H / G); const occ = new Uint8Array(gw * gh);
  const mark = (b: Box) => { for (let gy = Math.max(0, Math.floor((b.y - y0) / G)); gy < Math.min(gh, Math.ceil((b.y + b.h - y0) / G)); gy++) for (let gx = Math.max(0, Math.floor((b.x - x0) / G)); gx < Math.min(gw, Math.ceil((b.x + b.w - x0) / G)); gx++) occ[gy * gw + gx] = 1; };
  for (const n of an.doc.nodes) if (!n.parentId) mark(an.abs.get(n.id)!);
  const fill = occ.reduce((a, v) => a + v, 0) / (gw * gh);
  const devN = an.doc.nodes.filter((n: any) => n.type === 'device').length;
  L.push(`CASE ${an.el.title?.text ?? ''}`.trim());
  L.push(`CANVAS x=${R(x0)} y=${R(y0)} w=${R(W)} h=${R(H)} | aspect ${(W / H).toFixed(2)} (target ~1.6) | fill ${(fill * 100).toFixed(0)}% of bbox | ${an.sites.length} top containers, ${devN} devices, ${an.panels.length} panels`);
  const sc = Math.min(1600 / W, 1000 / H);
  L.push(`SCALE fit 1600x1000: ${sc.toFixed(2)} -> 13px device text renders at ${(13 * sc).toFixed(1)}px${13 * sc < 8 ? ' (UNREADABLE, <8px: compact the layout)' : 13 * sc < 10 ? ' (small)' : ''}`);
  // largest empty rectangles (iterative maximal rectangle on the grid)
  const free = Uint8Array.from(occ, v => v ? 0 : 1); const empties: Box[] = [];
  for (let k = 0; k < 6; k++) {
    const hgt = new Int32Array(gw); let best = { a: 0, x: 0, y: 0, w: 0, h: 0 };
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) hgt[gx] = free[gy * gw + gx] ? hgt[gx] + 1 : 0;
      const st: number[] = [];
      for (let gx = 0; gx <= gw; gx++) { const hh = gx < gw ? hgt[gx] : 0;
        while (st.length && hgt[st[st.length - 1]] >= hh) { const top = st.pop()!; const h0 = hgt[top]; const left = st.length ? st[st.length - 1] + 1 : 0; const a = h0 * (gx - left);
          if (a > best.a) best = { a, x: left, y: gy - h0 + 1, w: gx - left, h: h0 }; }
        st.push(gx); }
    }
    if (best.a * G * G < Math.max(160 * 160, 0.015 * W * H)) break;
    empties.push({ x: x0 + best.x * G, y: y0 + best.y * G, w: best.w * G, h: best.h * G });
    for (let gy = best.y; gy < best.y + best.h; gy++) for (let gx = best.x; gx < best.x + best.w; gx++) free[gy * gw + gx] = 0;
  }
  L.push(`EMPTY REGIONS (largest free rectangles between top-level boxes, canvas px): ${empties.length ? empties.map(e => `[x=${e.x} y=${e.y} w=${e.w} h=${e.h} = ${(e.w * e.h / (W * H) * 100).toFixed(0)}%]`).join(' ') : 'none significant'}`);
  // full-width / full-height empty bands
  const bands = (n: number, m: number, at: (i: number, j: number) => number) => { const out: [number, number][] = []; let s = -1;
    for (let i = 0; i <= n; i++) { const empty = i < n && [...Array(m).keys()].every(j => !at(i, j)); if (empty && s < 0) s = i; if (!empty && s >= 0) { if ((i - s) * G >= 64) out.push([s * G, (i - s) * G]); s = -1; } } return out; };
  const hb = bands(gh, gw, (i, j) => occ[i * gw + j]), vb = bands(gw, gh, (i, j) => occ[j * gw + i]);
  if (hb.length || vb.length) L.push(`EMPTY BANDS: ${[...hb.map(([s, l]) => `horizontal y=${R(y0 + s)}..${R(y0 + s + l)}`), ...vb.map(([s, l]) => `vertical x=${R(x0 + s)}..${R(x0 + s + l)}`)].join('; ')}`);
  // containers
  L.push('', 'CONTAINERS (id kind x y w h #devices tiers | children clusters):');
  const conts = an.el.containers as any[]; const devCount = (id: string): number => { const c = conts.find(x => x.id === id); return c ? c.children.reduce((a: number, k: string) => a + (conts.some(x => x.id === k) ? devCount(k) : 1), 0) : 0; };
  const siteLines = conts.filter(c => !c.parent);
  for (const c of siteLines.slice(0, 40)) { const b = an.abs.get(c.id)!; const cl = conts.filter(x => x.parent === c.id);
    L.push(`- ${c.id} ${c.kind} ${R(b.x)} ${R(b.y)} ${R(b.w)} ${R(b.h)} #${devCount(c.id)} ${(c.tiers ?? []).join('>')}${cl.length ? ' | ' + cl.slice(0, 6).map(x => { const q = an.abs.get(x.id)!; return `${x.id}(${R(q.x)},${R(q.y)},${R(q.w)}x${R(q.h)})`; }).join(' ') + (cl.length > 6 ? ` +${cl.length - 6}` : '') : ''}`); }
  if (siteLines.length > 40) L.push(`  ... +${siteLines.length - 40} more`);
  L.push('PANELS/TITLE: ' + [...an.panels, ...an.top.filter((n: any) => n.id === 'title')].map((n: any) => { const b = an.abs.get(n.id)!; return `${n.id}(${R(b.x)},${R(b.y)},${R(b.w)}x${R(b.h)})`; }).join(' '));
  // problems
  L.push('', 'PROBLEMS');
  const cap = <T,>(xs: T[], n: number, f: (x: T) => string) => xs.slice(0, n).map(f).join('; ') + (xs.length > n ? `; ... +${xs.length - n} more` : '');
  const tl = an.thru.filter(t => !t.flow), tf = an.thru.filter(t => t.flow);
  L.push(`links through boxes: ${tl.length}${tl.length ? ' - ' + cap(tl, 12, t => `${t.edge} ${t.src}->${t.tgt} crosses ${t.box}`) : ''}`);
  L.push(`flows through boxes: ${tf.length}${tf.length ? ' - ' + cap(tf, 8, t => `${t.edge} crosses ${t.box}`) : ''}`);
  const cl = an.cross.filter(c => !c.flow);
  const groups = new Map<string, { n: number; xs: number[]; ys: number[] }>();
  for (const c of cl) { const g = groups.get(c.key) ?? { n: 0, xs: [], ys: [] }; g.n++; g.xs.push(c.at.x); g.ys.push(c.at.y); groups.set(c.key, g); }
  const gs = [...groups.entries()].sort((a, b) => b[1].n - a[1].n);
  L.push(`link crossings: ${cl.length} (all incl. flows ${an.cross.length}); hotspots by site pair (a~b = link between sites a and b; a = inside a):`);
  for (const [k, g] of gs.slice(0, 10)) L.push(`  ${g.n}x  ${k}  around (${R(g.xs.reduce((a, b) => a + b, 0) / g.n)},${R(g.ys.reduce((a, b) => a + b, 0) / g.n)})`);
  if (gs.length > 10) L.push(`  ... +${gs.length - 10} more groups (${gs.slice(10).reduce((a, g) => a + g[1].n, 0)} crossings)`);
  L.push(`sibling overlaps: ${an.overl.length}${an.overl.length ? ' - ' + cap(an.overl, 10, o => `${o.a}/${o.b} ${o.area}px2`) : ''}`);
  L.push(`cramped gaps <24px: ${an.cramped.length}${an.cramped.length ? ' - ' + cap(an.cramped, 12, o => `${o.a}|${o.b} ${o.gap}px`) : ''}`);
  // ASCII map
  const cols = 80, rows = Math.max(12, Math.min(28, Math.round(cols * (H / W) / 2)));
  const used = new Set<string>(); const letter = new Map<string, string>();
  for (const s of an.sites) { const cand = [...s.id.toLowerCase().replace(/[^a-z]/g, ''), ...'abcdefghijklmnopqrstuvwxyz'].find(ch => !used.has(ch)) ?? '?'; used.add(cand); letter.set(s.id, cand); }
  an.panels.forEach((p: any, i: number) => letter.set(p.id, i < 9 ? String(i + 1) : '+'));
  letter.set('title', '^');
  const cw = W / cols, ch = H / rows; const devBoxes = an.doc.nodes.filter((n: any) => n.type === 'device').map((n: any) => an.abs.get(n.id)!);
  const tops = an.top.filter((n: any) => letter.has(n.id)).map((n: any) => ({ id: n.id, b: an.abs.get(n.id)! })).sort((a: any, b: any) => a.b.w * a.b.h - b.b.w * b.b.h);
  const hit = (b: Box, x: number, y: number) => x < b.x + b.w && x + cw > b.x && y < b.y + b.h && y + ch > b.y;
  const map: string[] = [];
  for (let r = 0; r < rows; r++) { let line = '';
    for (let c = 0; c < cols; c++) { const x = x0 + c * cw, y = y0 + r * ch; const t = tops.find((o: any) => hit(o.b, x, y));
      if (!t) { line += '.'; continue; } const l = letter.get(t.id)!;
      line += an.sites.some((s: any) => s.id === t.id) && devBoxes.some((d: Box) => hit(d, x, y)) ? l.toUpperCase() : l; }
    map.push(line); }
  L.push('', `ASCII MAP ${cols}x${rows}, 1 char = ${R(cw)}x${R(ch)} px; lowercase = container area, UPPERCASE = has a device, digits = panels, ^ = title, . = empty`);
  L.push('legend: ' + [...letter.entries()].map(([id, l]) => `${l}=${id}`).join(' '));
  L.push(...map);
  return L.join('\n') + '\n';
}

// ---------- browser helpers
async function openRender(page: Page, name: string) {
  await page.goto(`http://localhost:5173/?d=${name}&shot=1&api=1`);
  await page.waitForSelector('.react-flow__node', { timeout: 20000 }); await page.waitForTimeout(800);
  return page.evaluate(() => { const rf = (window as any).__rf; return rf.getNodesBounds(rf.getNodes()); }) as Promise<{ x: number; y: number; width: number; height: number }>;
}
async function view(page: Page, w: number, h: number, x: number, y: number, zoom: number) {
  await page.setViewportSize({ width: Math.round(w), height: Math.round(h) }); await page.waitForTimeout(250);
  await page.evaluate(([x, y, z]) => (window as any).__rf.setViewport({ x, y, zoom: z }), [x, y, zoom]); await page.waitForTimeout(500);
}

async function thumbMode(an: An, dir: string, page: Page) {
  const b = await openRender(page, an.name);
  // overview: whole render at 1024 px wide, with large site-id labels
  const OW = 1024, z = OW / (b.width + 2 * PAD), OH = Math.ceil((b.height + 2 * PAD) * z);
  await view(page, OW, OH, (-b.x + PAD) * z, (-b.y + PAD) * z, z);
  const labels = [...an.sites, ...an.panels].map((n: any) => { const q = an.abs.get(n.id)!; return { id: n.id, x: (q.x - b.x + PAD) * z, y: (q.y - b.y + PAD) * z, site: n.type === 'group' }; });
  await page.evaluate((ls) => { const o = document.createElement('div'); o.id = '__ov'; o.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:9999';
    for (const l of ls) { const d = document.createElement('div'); d.textContent = l.id;
      d.style.cssText = `position:absolute;left:${l.x + 2}px;top:${l.y + 2}px;font:700 ${l.site ? 18 : 13}px/1 Inter,system-ui,sans-serif;color:${l.site ? '#b91c1c' : '#475569'};background:rgba(255,255,255,.85);padding:2px 4px;border:1px solid ${l.site ? '#b91c1c' : '#94a3b8'};border-radius:3px`;
      o.appendChild(d); }
    document.body.appendChild(o); }, labels);
  await page.screenshot({ path: path.join(dir, 'overview.jpg'), type: 'jpeg', quality: 75 });
  await page.evaluate(() => document.getElementById('__ov')?.remove());
  // crops: 1:1 at native resolution around the worst problem regions
  const wins = worstWindows(an, Math.min(1024, an.W), Math.min(1024, an.H));
  const lines: string[] = [`overview.jpg: whole canvas x=${Math.round(b.x)} y=${Math.round(b.y)} w=${Math.round(b.width)} h=${Math.round(b.height)} scaled to ${OW}x${OH} px (1 px = ${(1 / z).toFixed(2)} canvas px; image px (u,v) -> canvas (${Math.round(b.x - PAD)} + u*${(1 / z).toFixed(3)}, ${Math.round(b.y - PAD)} + v*${(1 / z).toFixed(3)}))`];
  for (const f of fs.readdirSync(dir).filter(f => /^crop\d\.jpg$/.test(f))) fs.rmSync(path.join(dir, f));
  for (let i = 0; i < wins.length; i++) { const w = wins[i];
    await view(page, w.w, w.h, -w.x, -w.y, 1);
    await page.screenshot({ path: path.join(dir, `crop${i + 1}.jpg`), type: 'jpeg', quality: 80 });
    lines.push(`crop${i + 1}.jpg: canvas rectangle x=${w.x} y=${w.y} w=${w.w} h=${w.h} at 1:1 (image px (u,v) -> canvas (${w.x}+u, ${w.y}+v)); ${w.n} problem points (links through boxes / overlaps / crossings / cramped gaps), score ${w.score}`); }
  if (!wins.length) lines.push('no problem regions found: no crops');
  fs.writeFileSync(path.join(dir, 'crops.txt'), lines.join('\n') + '\n');
}

async function schemaMode(an: An, dir: string, page: Page) {
  const M = 44; const s = Math.min(1, (1024 - 2 * M) / an.W); const IW = Math.round(an.W * s + 2 * M), IH = Math.round(an.H * s + 2 * M);
  const X = (x: number) => (x - an.x0) * s + M, Y = (y: number) => (y - an.y0) * s + M;
  const esc = (t: string) => t.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!));
  const PAL = ['#dbeafe', '#dcfce7', '#fef3c7', '#fce7f3', '#ede9fe', '#ccfbf1', '#fee2e2', '#e0e7ff', '#f1f5f9', '#ecfccb'];
  const o: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" width="${IW}" height="${IH}" viewBox="0 0 ${IW} ${IH}" font-family="Inter,system-ui,sans-serif"><rect width="100%" height="100%" fill="#fff"/>`];
  // ticks
  const step = [100, 200, 250, 500, 1000, 2000, 2500, 5000].find(v => an.W / v <= 12) ?? 10000;
  o.push(`<rect x="${M}" y="${M}" width="${an.W * s}" height="${an.H * s}" fill="none" stroke="#cbd5e1"/>`);
  for (let v = Math.ceil(an.x0 / step) * step; v <= an.x0 + an.W; v += step) o.push(`<line x1="${X(v)}" y1="${M - 6}" x2="${X(v)}" y2="${M}" stroke="#64748b"/><text x="${X(v)}" y="${M - 9}" font-size="10" text-anchor="middle" fill="#475569">${v}</text><line x1="${X(v)}" y1="${IH - M}" x2="${X(v)}" y2="${IH - M + 6}" stroke="#64748b"/>`);
  for (let v = Math.ceil(an.y0 / step) * step; v <= an.y0 + an.H; v += step) o.push(`<line x1="${M - 6}" y1="${Y(v)}" x2="${M}" y2="${Y(v)}" stroke="#64748b"/><text x="${M - 8}" y="${Y(v) + 3}" font-size="10" text-anchor="end" fill="#475569">${v}</text><line x1="${IW - M}" y1="${Y(v)}" x2="${IW - M + 6}" y2="${Y(v)}" stroke="#64748b"/>`);
  const R = (b: Box) => `x="${X(b.x).toFixed(1)}" y="${Y(b.y).toFixed(1)}" width="${Math.max(2, b.w * s).toFixed(1)}" height="${Math.max(2, b.h * s).toFixed(1)}"`;
  an.sites.forEach((n: any, i: number) => o.push(`<rect ${R(an.abs.get(n.id)!)} fill="${PAL[i % PAL.length]}" stroke="#334155" stroke-width="1.2" rx="3"/>`));
  for (const n of an.doc.nodes) if (n.type === 'group' && n.parentId) o.push(`<rect ${R(an.abs.get(n.id)!)} fill="none" stroke="#64748b" stroke-dasharray="3 2"/>`);
  for (const n of an.doc.nodes) if (n.type === 'device') o.push(`<rect ${R(an.abs.get(n.id)!)} fill="#475569" rx="1"/>`);
  for (const n of [...an.panels, ...an.top.filter((t: any) => t.id === 'title')]) o.push(`<rect ${R(an.abs.get(n.id)!)} fill="#f8fafc" stroke="#94a3b8" stroke-dasharray="4 3"/>`);
  // inter-site connections: one line per site pair, width ~ number of logical links
  const pairs = new Map<string, { n: number; a: P[]; b: P[] }>();
  const dc = (id: string) => { const q = an.abs.get(id)!; return { x: q.x + q.w / 2, y: q.y + q.h / 2 }; };
  for (const e of an.el.edges as any[]) { let a = an.siteOf(e.source), b = an.siteOf(e.target); if (a === b) continue;
    let [sa, sb] = [e.source, e.target]; if (a > b) { [a, b] = [b, a]; [sa, sb] = [sb, sa]; }
    const k = `${a}|${b}`; const g = pairs.get(k) ?? { n: 0, a: [], b: [] }; g.n++; g.a.push(dc(sa)); g.b.push(dc(sb)); pairs.set(k, g); }
  const avg = (ps: P[]) => ({ x: X(ps.reduce((s, p) => s + p.x, 0) / ps.length), y: Y(ps.reduce((s, p) => s + p.y, 0) / ps.length) });
  for (const [, g] of pairs) { const p = avg(g.a), q = avg(g.b); const n = g.n;
    o.push(`<line x1="${p.x}" y1="${p.y}" x2="${q.x}" y2="${q.y}" stroke="#dc2626" stroke-opacity=".75" stroke-width="${Math.min(10, 1.5 + n * 1.2)}" stroke-linecap="round"/>`,
      `<text x="${(p.x + q.x) / 2}" y="${(p.y + q.y) / 2 - 4}" font-size="11" font-weight="700" fill="#991b1b" text-anchor="middle" paint-order="stroke" stroke="#fff" stroke-width="3">${n}</text>`); }
  // id labels last (on top)
  for (const n of [...an.sites, ...an.panels, ...an.top.filter((t: any) => t.id === 'title')]) { const b = an.abs.get(n.id)!;
    o.push(`<text x="${X(b.x) + 3}" y="${Y(b.y) + 13}" font-size="${n.type === 'group' ? 13 : 10}" font-weight="700" fill="${n.type === 'group' ? '#0f172a' : '#64748b'}" paint-order="stroke" stroke="#fff" stroke-width="3">${esc(n.id)}</text>`); }
  o.push(`<text x="${M}" y="${IH - 10}" font-size="10" fill="#475569">canvas px (ticks every ${step}); 1 image px = ${(1 / s).toFixed(2)} canvas px; red line = links between two sites, drawn between the mean positions of the linked devices (width and number = link count)</text></svg>`);
  const svg = o.join('');
  fs.writeFileSync(path.join(dir, 'schema.svg'), svg);
  await page.setViewportSize({ width: IW, height: IH });
  await page.setContent(`<html><body style="margin:0">${svg}</body></html>`);
  await page.screenshot({ path: path.join(dir, 'schema.png'), clip: { x: 0, y: 0, width: IW, height: IH } });
}

export async function feedback(cs: string, mode: string) {
  const an = analyse(cs); const dir = path.join(ROOT, 'runs/r5/fb', cs); fs.mkdirSync(dir, { recursive: true });
  const modes = mode === 'all' ? ['png', 'text', 'thumb', 'schema'] : [mode];
  if (modes.includes('png')) {
    const shot = path.join(ROOT, 'screens', `${an.name}.png`); if (!fs.existsSync(shot)) execSync(`npx tsx scripts/shot.ts ${an.name}`, { stdio: 'inherit' });
    fs.copyFileSync(shot, path.join(dir, 'full.png'));
    execSync(`npx tsx scripts/shot.ts --native ${an.name}`, { stdio: 'inherit' }); // measurement only: what a 1:1 PNG would cost
    fs.renameSync(path.join(ROOT, 'screens', `${an.name}-native.png`), path.join(dir, 'native-1to1.png'));
  }
  if (modes.includes('text')) fs.writeFileSync(path.join(dir, 'problems.txt'), textMode(an));
  if (modes.some(m => m === 'thumb' || m === 'schema')) {
    const browser = await chromium.launch(); const page = await browser.newPage({ viewport: { width: 1024, height: 800 }, deviceScaleFactor: 1 });
    if (modes.includes('thumb')) await thumbMode(an, dir, page);
    if (modes.includes('schema')) await schemaMode(an, dir, page);
    await browser.close();
  }
  console.log(`feedback ${cs} (${an.name}) [${modes.join(',')}] -> ${path.relative(ROOT, dir)}`);
}

// ---------- payload table
function imgDims(f: string): { w: number; h: number } {
  const b = fs.readFileSync(f);
  if (b[0] === 0x89) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  for (let i = 2; i < b.length;) { if (b[i] !== 0xff) { i++; continue; } const m = b[i + 1]; const len = b.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) }; i += 2 + len; }
  return { w: 0, h: 0 };
}
// ESTIMATE: the model first downscales to long side <= 1568 px and <= ~1.15 MP, then bills 258 tokens per started 768x768 tile.
export function imgTokens(w: number, h: number) {
  const k = Math.min(1, 1568 / Math.max(w, h), Math.sqrt(1.15e6 / (w * h))); const W = Math.round(w * k), H = Math.round(h * k);
  return 258 * Math.ceil(W / 768) * Math.ceil(H / 768);
}
const MODES: Record<string, string[]> = { png: ['full.png'], 'png-1:1': ['native-1to1.png'], text: ['problems.txt'], thumb: ['overview.jpg', 'crop1.jpg', 'crop2.jpg', 'crops.txt'], schema: ['schema.png'] };
export function sizes(cases: string[]) {
  const base = path.join(ROOT, 'runs/r5/fb'); if (!cases.length) cases = fs.readdirSync(base).filter(f => fs.statSync(path.join(base, f)).isDirectory());
  const rows: any[] = [];
  for (const cs of cases) for (const [m, files] of Object.entries(MODES)) {
    let bytes = 0, tok = 0; const px: string[] = [];
    for (const f of files) { const p = path.join(base, cs, f); if (!fs.existsSync(p)) continue; const sz = fs.statSync(p).size; bytes += sz;
      if (/\.(png|jpg)$/.test(f)) { const d = imgDims(p); px.push(`${d.w}x${d.h}`); tok += imgTokens(d.w, d.h); } else tok += Math.ceil(fs.readFileSync(p, 'utf8').length / 4); }
    rows.push({ case: cs, mode: m, bytes, px: px.join('+') || '-', tokens: tok });
  }
  const pad = (s: any, n: number) => String(s).padEnd(n);
  const out = ['| case | mode | bytes | px | ~tokens |', '|---|---|---|---|---|', ...rows.map(r => `| ${r.case} | ${r.mode} | ${r.bytes} | ${r.px} | ${r.tokens} |`)];
  const norm = rows.filter(r => r.case !== 'big'); const mean = (m: string, k: string) => { const xs = norm.filter(r => r.mode === m); return xs.length ? Math.round(xs.reduce((a, r) => a + r[k], 0) / xs.length) : 0; };
  out.push('', '| mode | mean bytes (6 cases) | mean ~tokens (6) | big bytes | big px | big ~tokens |', '|---|---|---|---|---|---|');
  for (const m of Object.keys(MODES)) { const b = rows.find(r => r.case === 'big' && r.mode === m); out.push(`| ${m} | ${mean(m, 'bytes')} | ${mean(m, 'tokens')} | ${b?.bytes ?? '-'} | ${b?.px ?? '-'} | ${b?.tokens ?? '-'} |`); }
  out.push('', 'tokens: text = chars/4; images = ESTIMATE: downscale to long side <=1568 px and <=1.15 MP, then 258 tokens per started 768x768 tile.');
  fs.writeFileSync(path.join(base, 'sizes.md'), out.join('\n') + '\n'); fs.writeFileSync(path.join(base, 'sizes.json'), JSON.stringify(rows, null, 1));
  console.log(out.join('\n')); void pad;
}
