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

import { analyseDoc, textReport, type Box, type Pt as P } from '../src/concepts/tier-rails/analysis';

const ROOT = path.resolve('..');
const rd = (f: string) => JSON.parse(fs.readFileSync(f, 'utf8'));
const PAD = 40; // margin of the 1:1 page export (shot.ts --native uses the same)

// geometry helpers, problem analysis and the text report live in src/concepts/tier-rails/analysis.ts (shared with agent/).

// ---------- analysis of the code render
export function renderName(cs: string) { return fs.existsSync(`public/out/r3-A-dsl3-${cs}.json`) ? `r3-A-dsl3-${cs}` : `r5-code-${cs}`; }
function analyse(cs: string) {
  const name = renderName(cs);
  return { name, ...analyseDoc(rd(`public/out/${name}.json`), rd(path.join(ROOT, 'runs/r4/eng', cs, 'elements.json'))) };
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

// ---------- text mode (src/concepts/tier-rails/analysis.ts textReport)
const textMode = (an: An) => textReport(an);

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
