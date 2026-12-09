// Usage: npx tsx scripts/shot.ts [--native] <outName...>   (dev server must run on :5173)
//   --native: 1:1 export (1 canvas unit = 1 px, DPR 1, 40 px margin) -> ../screens/<outName>-native.png
// Writes ../screens/<outName>.png and prints simple layout metrics (overlaps, edge crossings).
import { chromium } from 'playwright';
import fs from 'node:fs';
const args = process.argv.slice(2); const native = args.includes('--native'); const names = args.filter(a => a !== '--native');
const browser = await chromium.launch();
if (native) {
  const pg = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  for (const n of names) {
    await pg.goto(`http://localhost:${process.env.SHOT_PORT ?? 5173}/?d=${n}&shot=1&api=1`);
    await pg.waitForSelector('.react-flow__node', { timeout: 15000 }); await pg.waitForTimeout(900);
    const b = await pg.evaluate(() => { const rf = (window as any).__rf; return rf.getNodesBounds(rf.getNodes()); });
    const PAD = 40, W = Math.ceil(b.width + 2 * PAD), H = Math.ceil(b.height + 2 * PAD);
    await pg.setViewportSize({ width: W, height: H }); await pg.waitForTimeout(300);
    await pg.evaluate(([x, y]) => (window as any).__rf.setViewport({ x, y, zoom: 1 }), [-b.x + PAD, -b.y + PAD]);
    await pg.waitForTimeout(600);
    await pg.screenshot({ path: `../screens/${n}-native.png` });
    console.log(n, 'native', W, 'x', H, fs.statSync(`../screens/${n}-native.png`).size, 'bytes');
  }
  await browser.close(); process.exit(0);
}
const page = await browser.newPage({ viewport: { width: 2200, height: 1400 }, deviceScaleFactor: 1.5 });
for (const n of names) {
  let ok = false;
  for (let attempt = 0; attempt < 3 && !ok; attempt++) {
    try { await page.goto(`http://localhost:${process.env.SHOT_PORT ?? 5173}/?d=${n}&shot=1`); await page.waitForSelector('.react-flow__node', { timeout: 20000 }); ok = true; }
    catch { console.error(`${n}: load timeout, retry ${attempt + 1}`); }
  }
  if (!ok) { console.error(`${n}: FAILED`); continue; }
  await page.waitForTimeout(900);
  await page.screenshot({ path: `../screens/${n}.png` });
  // metrics from DOM
  const m = await page.evaluate(() => {
    const rects = [...document.querySelectorAll('.react-flow__node-device, .react-flow__node-note')].map(e => e.getBoundingClientRect());
    let overlaps = 0;
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i], b = rects[j];
      if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) overlaps++;
    }
    return { nodes: rects.length, overlaps, edges: document.querySelectorAll('.react-flow__edge').length };
  });
  console.log(n, JSON.stringify(m));
}
await browser.close();
fs.existsSync('../screens') || fs.mkdirSync('../screens');
