// Edge-style policies (round 6): every style keeps the hard geometry gates; auto draws tree fan-outs as combs and leaves
// full-mesh fans and pair dual-homing straight. Run: npm run -s test:agent
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { compile, EDGE_STYLES } from './index';
import { checkDoc } from './analysis';

const CASES = path.resolve(import.meta.dirname, '../../../../runs/r6/cases');
const ir = (c: string) => fs.readFileSync(path.join(CASES, `${c}.txt`), 'utf8');
const links = (doc: any) => doc.edges.filter((e: any) => e.data?.kind !== 'flow');

test('every edge style keeps the hard gates (no link or flow through a box, no blocked edge)', async () => {
  for (const c of ['tree', 'hubspoke', 'small', 'fabric', 'p1', 'p3'])
    for (const s of EDGE_STYLES) {
      const doc = await compile(ir(c), { edges: s }); const m = checkDoc(doc);
      assert.equal(m.edgesThruBoxes, 0, `${c}/${s} edgesThruBoxes`);
      assert.equal(m.flowsThruBoxes, 0, `${c}/${s} flowsThruBoxes`);
      assert.ok(!/EDGE_BLOCKED/.test(doc.meta.notes ?? ''), `${c}/${s} blocked`);
    }
});

test('auto: a parent fanning out to >= 3 children becomes one comb (shared trunk, one label)', async () => {
  const doc = await compile(ir('tree'), { edges: 'auto' });
  const fromDa = links(doc).filter((e: any) => e.source === 'camp.da');
  assert.equal(fromDa.length, 3);
  const trunks = new Set(fromDa.filter((e: any) => e.data.points?.length === 4).map((e: any) => e.data.points[1].y));
  assert.equal(trunks.size, 1, 'siblings share one trunk track');
  assert.equal(fromDa.filter((e: any) => e.data.label).length, 1, 'comb label shown once');
});

test('auto: full-mesh fans and pair dual-homing stay straight; auto is the default', async () => {
  const a = await compile(ir('fabric'), { edges: 'auto' }), h = await compile(ir('fabric'), { edges: 'hybrid' });
  assert.deepEqual(links(a).map((e: any) => e.data.points ?? null), links(h).map((e: any) => e.data.points ?? null));
  assert.deepEqual(await compile(ir('tree'), { edges: 'auto' }), await compile(ir('tree')));
});

test('auto keeps every dual-homed leg that hybrid draws (no information lost)', async () => {
  for (const c of ['tree', 'hubspoke', 'p1']) { // (small: auto draws its 2x4 mesh as a bus, fewer edge objects, same links)
    const a = links(await compile(ir(c), { edges: 'auto' })).length, h = links(await compile(ir(c), { edges: 'hybrid' })).length;
    assert.ok(a >= h, `${c}: auto ${a} < hybrid ${h}`);
  }
});
