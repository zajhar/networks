// Offline end-to-end tests of the agent with AI SDK mock models (`ai/test`): no GCP credentials, no network.
// Run: npm run test:agent   (node:test via tsx)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MockEmbeddingModelV4 } from 'ai/test';
import { GENERATION, mockFast, mockGenerate } from './fixtures/mock-models';
import { generateDiagram, editDiagram } from './pipeline';
import { applyOps } from './ops';
import { autoFix, lintsOf } from './validate';
import { extractRequirements } from './generate';
import { keywordRank, retrieveExample } from './prompt';
import { loadKnowledge } from './knowledge';
import { checkDoc } from '../src/concepts/tier-rails/analysis';

const PROMPT = 'Netflix-style Open Connect PoP on Arista with AWS control plane over Direct Connect, optional studio fabric, DDoS scrubbing, BoM, risks and Day-2.';

test('generateDiagram: stream -> validate -> coverage ops -> render, all offline', async () => {
  const lines: string[] = []; let partials = 0;
  const r = await generateDiagram(PROMPT, { models: { generate: mockGenerate(), fast: mockFast() }, onLine: l => lines.push(l), onPartialDoc: () => partials++ });
  // streaming: every generated line was delivered as a completed line
  assert.equal(lines.length, GENERATION.trimEnd().split('\n').length);
  await new Promise(res => setTimeout(res, 50)); assert.ok(partials > 0, 'progressive partial docs');
  // requirements from the PLAN R-lines
  assert.deepEqual(r.requirements.map(q => q.id), ['R1', 'R2', 'R3', 'R4', 'R5']);
  // doc produced, hard geometry gates
  assert.ok(r.reactFlowDoc.nodes.length > 30 && r.reactFlowDoc.edges.length > 20);
  assert.equal(r.metrics.overlaps, 0); assert.equal(r.metrics.edgesThruBoxes, 0);
  assert.ok(r.gates.pass, r.gates.failures.join(', '));
  // coverage: one round, ops applied, delete rejected, bad ref rolled back, final coverage complete
  assert.equal(r.coverageRounds?.length, 1);
  const ops = r.coverageRounds![0].ops;
  assert.deepEqual(ops.filter(o => o.ok).map(o => o.op), ['add_row', 'add_link', 'add_panel_row']);
  assert.match(ops.find(o => o.op === 'delete_line')!.reason!, /REJECTED/);
  assert.match(ops[4].reason!, /rolled back: UNKNOWN_REF/);
  assert.ok(r.ir.includes('svc ddos "DDoS scrubbing" firewall') && r.ir.includes('Studio sync'));
  assert.ok(r.reactFlowDoc.nodes.some((n: any) => n.id === 'pop.ddos'));
  assert.ok(r.coverage!.every(c => c.covered));
  // usage accounting per step
  assert.deepEqual(r.usage.map(u => u.step), ['generate', 'coverage.check', 'coverage.ops']);
  assert.equal(r.usage.find(u => u.step === 'coverage.check')!.calls, 2);
  assert.equal(r.retrieval?.method, 'keyword');
});

test('compose: delta is merged and the engine re-routes; a delta that breaks a gate is rejected', async () => {
  const base = await generateDiagram(PROMPT, { models: { generate: mockGenerate(), fast: mockFast() } });
  const r = await generateDiagram(PROMPT, { models: { generate: mockGenerate(), fast: mockFast() }, compose: true });
  assert.ok(r.compose?.accepted);
  assert.equal(r.compose!.after.overlaps, 0); assert.equal(r.compose!.after.edgesThruBoxes, 0);
  assert.ok(r.metrics.H < base.metrics.H, `canvas got more compact (${base.metrics.H} -> ${r.metrics.H})`);
  const y = (d: any) => d.nodes.find((n: any) => n.id === 'studio').position.y;
  assert.equal(y(r.reactFlowDoc), 1024); assert.notEqual(y(base.reactFlowDoc), 1024);
  // re-routed: the edge polylines into the moved site changed
  const pts = (d: any) => JSON.stringify(d.edges.filter((e: any) => /^studio\./.test(e.target)).map((e: any) => e.data?.points));
  assert.notEqual(pts(r.reactFlowDoc), pts(base.reactFlowDoc));
  // move the studio onto the PoP column -> overlap -> rejected, code layout kept
  const bad = await generateDiagram(PROMPT, { models: { generate: mockGenerate({ moves: [{ id: 'studio', x: 0, y: 1072 }, { id: 'pop', x: 744 }, { id: 'cp', x: 0 }] }), fast: mockFast() }, compose: true });
  assert.equal(bad.compose?.accepted, false);
  assert.equal(bad.metrics.overlaps, 0);
});

test('editDiagram: IR ops applied in code; user-requested delete allowed', async () => {
  const r = await editDiagram(GENERATION, 'add a backup transit link to the DX edge and drop the studio sync link', { models: { generate: mockGenerate(), fast: mockFast() } });
  assert.deepEqual(r.editOps?.map(o => o.ok), [true, true]);
  assert.ok(r.ir.includes('net.tr -p- cp.dxe "backup transit"') && !r.ir.includes('Studio sync'));
  assert.ok(r.gates.pass, r.gates.failures.join(', '));
});

test('applyOps: coverage mode rejects deletes and content-removing replace_line', async () => {
  const r = await applyOps(GENERATION, [
    { op: 'delete_line', match: 'Studio sync' },
    { op: 'replace_line', match: 'dev oob "OOB mgmt"', text: 'svc: svc cvp "CloudVision" controller | svc avd "AVD + GitOps" service' }, // drops 2 boxes
    { op: 'add_flow', id: 'up', label: 'Studio upload', hops: ['studio.ed', 'studio.sl', 'studio.ssp', 'cp.dxe'] },
  ]);
  assert.equal(r.results[0].ok, false); assert.match(r.results[0].reason!, /REJECTED/);
  assert.equal(r.results[1].ok, false); assert.match(r.results[1].reason!, /removes content \(devices/);
  assert.equal(r.results[2].ok, true);
});

test('validate.autoFix: x10k counts, single-suggestion refs, SKU alias match from the company catalog', async () => {
  const k = await loadKnowledge(undefined);
  const catalog = { ...k.catalog, devices: k.catalog.devices.map(d => d.sku === '7280R3A' ? { ...d, aliases: [...d.aliases, 'DCS-7280CR3A-36S'] } : d) };
  const dsl = GENERATION.replace('server x400', 'server x10k').replace('aws.dx -- cp.dxe', 'aws.dx -- dxe').replace('pair dxe "DX edge" 7280R3A', 'pair dxe "DX edge" DCS-7280CR3A-36S');
  const before = await lintsOf(dsl);
  assert.ok(before.some(l => /UNKNOWN_REF dxe/.test(l)) && before.some(l => /UNKNOWN_MODEL DCS-7280CR3A-36S/.test(l)) && before.some(l => /UNKNOWN_TOKEN x10k/.test(l)));
  const { dsl: fixed, repairs } = await autoFix(dsl, catalog);
  assert.ok(fixed.includes('server x10000') && fixed.includes('aws.dx -- cp.dxe') && fixed.includes('pair dxe "DX edge" 7280R3A '), repairs.join('\n'));
  assert.deepEqual(await lintsOf(fixed), []);
});

test('extractRequirements tolerates R1: / R2. / R3) forms', () => {
  assert.deepEqual(extractRequirements('%% R1: a\n%% R2. b\n%%R3) c\n%% PLAN: x\nsite a'), [{ id: 'R1', text: 'a' }, { id: 'R2', text: 'b' }, { id: 'R3', text: 'c' }]);
});

test('retrieval: keyword fallback and embedding ranking with a mock embedding model', async () => {
  const { examples } = await loadKnowledge(undefined);
  assert.equal(keywordRank('AI training cluster with 2048 GPUs, RoCEv2 lossless backend fabric', examples)[0].file, 'hpc-storage.txt');
  // deterministic "embedding": 2 dims (mentions multicloud?, constant) -> cosine ranks the multicloud example first
  const vec = (t: string) => [/multicloud/i.test(t) ? 1 : 0, 0.2];
  const embed = new MockEmbeddingModelV4({ modelId: 'mock-embed', doEmbed: async ({ values }) => ({ embeddings: values.map(v => vec(v)), warnings: [] }) });
  const r = await retrieveExample('hybrid multicloud with AWS and Azure regions', examples, { embedModel: embed });
  assert.equal(r.method, 'embedding'); assert.equal(r.example?.file, 'multicloud.txt');
});

test('checkDoc on the stored generation: hard gates hold without any LLM', async () => {
  const { compile } = await import('../src/concepts/tier-rails/index');
  const m = checkDoc(await compile(GENERATION));
  assert.equal(m.overlaps, 0); assert.equal(m.edgesThruBoxes, 0);
});
