// probe: what does the snapshot show after move_nodes reorders a row?
import fs from 'node:fs';
import { CanvasSession } from '../../agent/canvas/session';
import { moveNodes } from '../../agent/canvas/ops';
import { builtinCatalog } from '../../agent/knowledge';
import { compile } from '../../src/concepts/tier-rails/index';
import { sortParents } from '../../src/concepts/tier-rails/analysis';
const ir = fs.readFileSync('../runs/r8/r8-p2-one-1/ir.dsl', 'utf8'); const doc = await compile(ir); sortParents(doc.nodes);
const s = new CanvasSession({ canvas: { doc, ir }, catalog: builtinCatalog() });
const r = await s.write('move', d => moveNodes(d, { ids: ['dc2.sl'], group: 'dc2', row: 'leaf', anchor: 'dc2.gl', side: 'left' }));
console.log(JSON.stringify(r).slice(0, 300));
console.log(s.state.ir!.split('\n').filter(l => /^\s*leaf:/.test(l)).join('\n'));
console.log(s.snapshot().split('\n').filter(l => /leaf:/.test(l)).join('\n'));
const x = (id: string) => s.state.doc.nodes.find((n: any) => n.id === id)?.position.x;
console.log('drawn', ['dc2.al.1', 'dc2.gl.1', 'dc2.sl.1'].sort((a, b) => x(a)! - x(b)!).join(' < '));
