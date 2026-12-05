// UI smoke of the copilot conversation features in MOCK mode (no model calls). Dev server must run on :5173.
//   npx tsx scripts/ui-smoke-copilot.ts
// Checks: canvas lock banner while a request runs, manual rename → journal in the next request body, chat + memory +
// canvas persisted in localStorage and restored on reload, "New chat" clears the conversation.
import { chromium } from 'playwright';
const browser = await chromium.launch(); const pg = await browser.newPage({ viewport: { width: 1500, height: 900 } });
const bodies: any[] = [];
pg.on('request', r => { if (r.url().endsWith('/api/chat') && r.method() === 'POST') bodies.push(JSON.parse(r.postData() ?? '{}')); });
const fail: string[] = []; const ok = (c: boolean, m: string) => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}`); if (!c) fail.push(m); };
await pg.goto('http://localhost:5173/?copilot'); await pg.evaluate(() => localStorage.clear()); await pg.reload();
await pg.selectOption('select', 'campus'); await pg.waitForSelector('.react-flow__node'); await pg.waitForTimeout(500);
const send = async (t: string) => {
  await pg.fill('input[placeholder^="Ask"]', t); await pg.keyboard.press('Enter');
  const sawLock = await pg.waitForSelector('text=copilot is editing', { timeout: 3000 }).then(() => true, () => false);
  await pg.waitForSelector('button:has-text("Send")', { timeout: 20000 }); await pg.waitForTimeout(300); return sawLock;
};
ok(await send("what's the SPOF?"), 'lock banner shown while the request runs');
ok(bodies[0] && bodies[0].journal === undefined, 'first turn: no journal');
ok(await pg.locator('text=copilot is editing').count() === 0, 'unlocked after the turn');
pg.once('dialog', d => void d.accept('Core A'));
await pg.locator('.react-flow__node', { hasText: 'Core 1' }).first().dblclick(); await pg.waitForTimeout(300);
await send("what's the SPOF now?");
const j = bodies.at(-1)?.journal;
ok(!!j?.items?.some((i: any) => i.op === 'change' && i.id === 'core.r1' && i.to === 'Core A'), `journal reports the rename: ${JSON.stringify(j?.items)}`);
ok(typeof bodies.at(-1)?.canvas?.version === 'string', 'canvas carries a version');
const n = await pg.locator('aside >> text=Mock answer').count();
await pg.reload(); await pg.waitForSelector('.react-flow__node'); await pg.waitForTimeout(500);
ok(await pg.locator('aside >> text=Mock answer').count() === n && n > 0, `chat restored after reload (${n} answers)`);
ok(await pg.locator('.react-flow__node', { hasText: 'Core A' }).count() > 0, 'canvas restored after reload');
await send("what's the SPOF after reload?");
ok(!bodies.at(-1)?.journal, 'restored baseline: no spurious journal after reload');
await pg.click('button:has-text("New chat")'); await pg.waitForTimeout(200);
ok(await pg.locator('aside >> text=Mock answer').count() === 0, 'new chat clears the conversation');
await browser.close();
console.log(fail.length ? `${fail.length} FAILED` : 'UI smoke: all pass'); process.exit(fail.length ? 1 : 0);
