// Run every case through the code strategies: push (current), sweep (new), tidy (insert raw, then re-layout all), and
// raw (insert where asked, collisions left) as the starting point for the LLM strategies.
import fs from 'node:fs';
import { CanvasSession } from '../../agent/canvas/session';
import { canvasTools } from '../../agent/canvas/tools';
import { builtinCatalog } from '../../agent/knowledge';
import { space, type SpaceMode } from '../../src/copilot/geometry';
import { CASES } from './cases';
import { metrics } from './metrics';
const OUT = '../runs/r10'; fs.mkdirSync(`${OUT}/docs`, { recursive: true });
const fix = (f: string) => JSON.parse(fs.readFileSync(`scripts/r10/fix-${f}.json`, 'utf8'));
const rows: any[] = [];
const V = process.env.R10_V ?? ''; // version suffix for re-runs after code fixes
for (const arm of ['push', 'sweep', 'tidy', 'raw'] as const) {
  space.mode = (arm === 'tidy' ? 'raw' : arm) as SpaceMode;
  for (const c of CASES) {
    const s = new CanvasSession({ canvas: { doc: fix(c.fix) }, catalog: builtinCatalog() }); const t: any = canvasTools(s);
    const res: string[] = [];
    for (const [tool, inp] of c.calls) { const r = await t[tool].execute(inp, { toolCallId: 'x', messages: [] }); res.push(`${tool}: ${r.ok ? 'ok' : r.error}`); }
    if (arm === 'tidy') { const r = await t.tidy_layout.execute({}, { toolCallId: 'x', messages: [] }); res.push(`tidy: ${r.ok ? 'ok' : r.error}`); }
    fs.writeFileSync(`${OUT}/docs/${arm}${V}-${c.id}.json`, JSON.stringify(s.state.doc));
    const m = metrics(fix(c.fix), s.state.doc, c); rows.push({ arm: arm + V, case: c.id, ...m, calls: res });
    console.log(arm.padEnd(5), c.id, JSON.stringify(m), res.filter(x => !/ok$/.test(x)).join(' | '));
  }
}
fs.writeFileSync(`${OUT}/code-arms${V}.json`, JSON.stringify(rows, null, 1));
