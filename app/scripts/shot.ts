// Usage: npx tsx scripts/shot.ts <outName...>   (dev server must run on :5173)
// Writes ../screens/<outName>.png and prints simple layout metrics (overlaps, edge crossings).
import { chromium } from 'playwright';
import fs from 'node:fs';
const names = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 2200, height: 1400 }, deviceScaleFactor: 1.5 });
for (const n of names) {
  await page.goto(`http://localhost:5173/?d=${n}&shot=1`);
  await page.waitForSelector('.react-flow__node', { timeout: 15000 });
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
