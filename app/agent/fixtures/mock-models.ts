// Deterministic AI SDK mock models (`ai/test`) for offline tests and `cli.ts --mock` demos. No network, no credentials.
// They replay a stored REAL answer of the A-dsl3 prompt (runs/r3/out/A-dsl3-p1-r1.txt, P1 "Netflix Open Connect") with an
// R1..R5 checklist prepended, and answer the structured-output steps (coverage ops, compose, edit) for that diagram.
import fs from 'node:fs'; import path from 'node:path';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';

export const GENERATION = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), 'p1-generation.txt'), 'utf8');

const usage = (i: number, o: number) => ({ inputTokens: { total: i, noCache: i, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: o, text: o, reasoning: undefined } });
const textResult = (text: string) => ({ content: [{ type: 'text' as const, text }], finishReason: { unified: 'stop' as const, raw: undefined }, usage: usage(100, 50), warnings: [] });
const promptText = (opts: any) => JSON.stringify(opts.prompt);

export const COVERAGE_OPS = { ops: [
  { op: 'add_row', site: 'pop', tier: 'svc', items: ['svc ddos "DDoS scrubbing" firewall'] },
  { op: 'add_link', site: 'pop', a: 'pe', type: '--', b: 'ddos', label: 'scrub 2x100G' },
  { op: 'add_panel_row', panel: 'risks', text: 'Scrubbing capacity below attack peak', ref: 'pop.ddos' },
  { op: 'delete_line', match: 'Studio sync' },            // not in the coverage schema: must be REJECTED
  { op: 'add_link', a: 'pop.nope', type: '--', b: 'net.isp' }, // unknown ref: must be rolled back
] };

/** generate model: streams the stored DSL; answers structured calls by recognising the step's prompt. */
export function mockGenerate(compose: object = { moves: [{ id: 'studio', y: 1024 }, { id: 'ops', y: 1608 }] }) {
  return new MockLanguageModelV4({
    modelId: 'mock-gemini-pro',
    doStream: async () => ({
      stream: simulateReadableStream({ chunks: [
        { type: 'text-start', id: 't' },
        ...(GENERATION.match(/[\s\S]{1,37}/g) ?? []).map(delta => ({ type: 'text-delta' as const, id: 't', delta })),
        { type: 'text-end', id: 't' },
        { type: 'finish', finishReason: { unified: 'stop', raw: undefined }, logprobs: undefined, usage: usage(6000, 2400) },
      ] }),
    }),
    doGenerate: async (opts) => {
      const p = promptText(opts);
      if (p.includes('Missing requirements')) return textResult(JSON.stringify(COVERAGE_OPS));
      if (p.includes('ENGINE LAYOUT')) return textResult(JSON.stringify(compose));
      if (p.includes('Change request')) return textResult(JSON.stringify({ ops: [{ op: 'add_link', a: 'net.tr', type: '-p-', b: 'cp.dxe', label: 'backup transit' }, { op: 'delete_line', match: 'Studio sync' }] }));
      throw new Error('unexpected generate call: ' + p.slice(0, 200));
    },
  });
}
/** fast model: coverage check. First check: R4 missing; after ops: everything covered. */
export function mockFast() {
  let n = 0;
  return new MockLanguageModelV4({
    modelId: 'mock-gemini-flash-lite',
    doGenerate: async () => {
      n++;
      const results = ['R1', 'R2', 'R3', 'R4', 'R5'].map(id => ({ id, covered: id !== 'R4' || n > 1, evidence: id === 'R4' && n === 1 ? 'no DDoS / scrubbing element' : 'present' }));
      return textResult(JSON.stringify({ results }));
    },
  });
}

