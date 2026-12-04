// Knowledge loader validation + family table + SKU matcher. Run: npm run test:agent
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { buildFamilyTable, builtinCatalog, loadKnowledge, matchSku } from './knowledge';
import { buildSystemPrompt } from './prompt';

const SAMPLE = path.join(path.dirname(new URL(import.meta.url).pathname), 'knowledge.sample');

test('sample knowledge dir loads with 0 errors and feeds the system prompt', async () => {
  const k = await loadKnowledge(SAMPLE);
  assert.deepEqual(k.issues.filter(i => i.level === 'error'), []);
  assert.equal(k.catalog.devices.length, 6); assert.equal(k.examples.length, 1);
  const sys = buildSystemPrompt(k);
  assert.match(sys, /\| 7280R3 fixed \| R \/ deep buffer \|/);
  assert.match(sys, /7280R3A \(36x400G\); 7280R3 \(48x100G \+ 8x400G\)/);
  assert.match(sys, /## Company design rules/); assert.doesNotMatch(sys, /SAMPLE company design rules|\{\{/);
});

test('invalid catalog / examples are reported with file and field path', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kn-'));
  fs.writeFileSync(path.join(dir, 'catalog.json'), JSON.stringify({ vendor: 'X', devices: [
    { sku: '7280R3A', family: 'f', series: 'R', roles: [], ports: [{ count: 36, speed: '400 gig' }] },
    { sku: 'DCS-7280R3A', family: 'f', series: 'R', roles: ['edge'], ports: [{ count: 1, speed: '1G' }] },
  ] }));
  fs.mkdirSync(path.join(dir, 'examples'));
  fs.writeFileSync(path.join(dir, 'examples/bad.txt'), 'title "x"\nsite a "A" at=0,0\n  leaf: dev l1 "L" 7050X4\nend\na.l1 -- a.nope\n');
  const k = await loadKnowledge(dir);
  const at = (p: string) => k.issues.find(i => i.path === p);
  assert.match(at('devices.0.roles')!.message, /least|>=1|too small/i);
  assert.match(at('devices.0.ports.0.speed')!.message, /speed like/);
  assert.match(at('devices.1.sku')!.message, /duplicate SKU/);
  assert.ok(k.issues.every(i => i.file.startsWith(dir)));
  const ex = k.issues.filter(i => i.file.endsWith('bad.txt')).map(i => i.message).join('\n');
  assert.match(ex, /no %% PLAN lines/); assert.match(ex, /UNKNOWN_REF a\.nope/);
  assert.equal(k.catalog.vendor, 'Arista', 'invalid catalog falls back to the built-in one');
});

test('family table groups SKUs by family; SKU matcher: exact, alias, prefix, fuzzy, miss', () => {
  const c = builtinCatalog(); const t = buildFamilyTable(c);
  assert.equal(t.split('\n').filter(l => l.startsWith('| ') && !l.startsWith('| Family')).length, new Set(c.devices.map(d => d.family)).size);
  assert.equal(matchSku('7060X6', c)?.how, 'exact');
  assert.equal(matchSku('DCS-7060X6', c)?.how, 'exact'); // DCS- prefix is normalised away
  assert.equal(matchSku('7280R3A-36S', c)?.device.sku, '7280R3A');
  assert.equal(matchSku('7050X5', c)?.how, 'fuzzy');
  assert.equal(matchSku('QFX5120', c), undefined);
});
