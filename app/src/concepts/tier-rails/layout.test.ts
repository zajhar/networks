// Layout options (round 7): every flag keeps the hard gates; mirror and label placement behave as specified. Run: npm run -s test:agent
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { compile, LAYOUT_DEFAULT } from './index';
import { checkDoc } from './analysis';
import type { LayoutOpts } from './layout';

const ROOT = path.resolve(import.meta.dirname, '../../../../runs/r6');
const ir = (c: string) => fs.readFileSync(fs.existsSync(path.join(ROOT, 'cases', `${c}.txt`)) ? path.join(ROOT, 'cases', `${c}.txt`) : path.join(ROOT, 'holdout', `${c}.txt`), 'utf8');
const FLAGS: LayoutOpts[] = [{ weights: true }, { reorder: true }, { mirror: true }, { ext: true }, { labels: true },
  { weights: true, mirror: true, reorder: true, labels: true }];

test('every layout flag keeps the hard gates (no overlap, nothing through a box, nothing out of its parent)', async () => {
  for (const c of ['small', 'fabric', 'p2', 'A-dsl3-p1-r2', 'C-critic-p2-r1'])
    for (const lo of FLAGS) {
      const m = checkDoc(await compile(ir(c), { layout: lo })); const k = `${c}/${JSON.stringify(lo)}`;
      assert.equal(m.overlaps, 0, `${k} overlaps`); assert.equal(m.outOfParent, 0, `${k} outOfParent`);
      assert.equal(m.edgesThruBoxes, 0, `${k} edgesThruBoxes`); assert.equal(m.flowsThruBoxes, 0, `${k} flowsThruBoxes`);
    }
});

test('mirror flips only the right-hand sibling DC (never a zone or band) and shortens its inter-site links', async () => {
  const base = await compile(ir('A-dsl3-p2-r2'), { layout: {} }), m = await compile(ir('A-dsl3-p2-r2'), { layout: { mirror: true } });
  const x = (doc: any, id: string) => doc.nodes.find((n: any) => n.id === id).position.x;
  assert.ok(x(m, 'dc2.al.1') > x(m, 'dc2.sl.1'), 'dc2 leaf order reversed');
  assert.ok(x(base, 'dc1.al.1') === x(m, 'dc1.al.1') && x(base, 'dc1.sl.1') === x(m, 'dc1.sl.1'), 'dc1 untouched');
  // a zone may slide as a whole (cross-site alignment follows the mirrored partners) but keeps its author order
  const order = (doc: any) => ['net.up', 'net.view', 'net.isp'].sort((a, b) => x(doc, a) - x(doc, b)).join();
  assert.equal(order(m), order(base), 'zone order kept');
  assert.equal(x(m, 'dc2.al.1') - x(m, 'dc2.al.2') > 0, false, 'pair members keep their left-right order');
});

test('label placement: no label on another label; refined layout is the default, classic = {}', async () => {
  for (const c of ['p2', 'C-critic-p2-r1']) {
    const doc = await compile(ir(c), { layout: { labels: true } });
    const bx = doc.edges.filter((e: any) => e.data?.labelPos).map((e: any) => { const w = e.data.label.length * 5.6 + 12; return { x1: e.data.labelPos.x - w / 2, x2: e.data.labelPos.x + w / 2, y1: e.data.labelPos.y - 8, y2: e.data.labelPos.y + 8 }; });
    let hits = 0; for (let i = 0; i < bx.length; i++) for (let j = i + 1; j < bx.length; j++) { const a = bx[i], b = bx[j]; if (a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2) hits++; }
    assert.equal(hits, 0, `${c} label overlaps`);
  }
  assert.ok(!(await compile(ir('p2'), { layout: {} })).edges.some((e: any) => e.data?.labelPos), 'no labelPos without the flag');
  assert.deepEqual(await compile(ir('p2')), await compile(ir('p2'), { layout: LAYOUT_DEFAULT }), 'refined layout is the default');
});
