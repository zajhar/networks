import fs from 'node:fs';
import { CanvasSession } from '../../agent/canvas/session';
import { builtinCatalog } from '../../agent/knowledge';
import { compile } from '../../src/concepts/tier-rails/index';
const ir = fs.readFileSync(process.argv[2], 'utf8'); const doc = await compile(ir);
const s = new CanvasSession({ canvas: { doc, ir }, catalog: builtinCatalog() });
console.log(s.snapshot());
