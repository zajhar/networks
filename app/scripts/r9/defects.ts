// Count design defects left in generated IRs (after code validation, before any LLM repair).
import fs from 'node:fs';
import { CanvasSession } from '../../agent/canvas/session';
import { builtinCatalog } from '../../agent/knowledge';
import { compile } from '../../src/concepts/tier-rails/index';
import { lintsOf, hardLints } from '../../agent/validate';
import { buildModel } from '../../agent/canvas/model';
import { checkDesign } from '../../agent/canvas/reads';
for (const f of process.argv.slice(2)) {
  const ir = fs.readFileSync(f, 'utf8'); const doc = await compile(ir);
  const s = new CanvasSession({ canvas: { doc, ir }, catalog: builtinCatalog() });
  const lints = await lintsOf(ir); const d = checkDesign(buildModel((s as any).state ?? (s as any).canvasState?.() ?? { doc, ir }));
  console.log(`## ${f.split('/').slice(-2)[0]} | lints ${lints.length} (hard ${hardLints(lints).length})`);
  for (const l of lints) console.log('  L ' + l.slice(0, 140));
  for (const l of (Array.isArray(d) ? d : String(d).split('\n'))) if (l) console.log('  D ' + String(l).slice(0, 160));
}
