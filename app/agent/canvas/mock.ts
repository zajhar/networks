// Mock mode: an AI SDK mock model (`ai/test` MockLanguageModelV4) that plays a SCRIPTED copilot, so the whole loop
// (tool calls, approvals, patches, undo) runs without GCP credentials. It reads the live session to pick real ids.
// This is a demo/test double, not a model: it recognises a few request shapes by keywords.
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import type { CanvasSession } from './session';
import { SNAPSHOT_TAG } from './agent';

type Prompt = { role: string; content: any }[];
type Call = { tool: string; input: Record<string, unknown> };
type Turn = { text: string; results: { toolName: string; output: any }[] };

const usage = (i: number, o: number) => ({ inputTokens: { total: i, noCache: i, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: o, text: o, reasoning: undefined } });

/** latest user text (without the injected snapshot) + tool results that followed it */
export function currentTurn(prompt: Prompt): Turn {
  const i = prompt.map(m => m.role).lastIndexOf('user');
  const um = prompt[i]; const parts = typeof um?.content === 'string' ? [{ type: 'text', text: um.content }] : um?.content ?? [];
  const text = parts.filter((p: any) => p.type === 'text' && !p.text.startsWith(SNAPSHOT_TAG)).map((p: any) => p.text).join('\n');
  const results = prompt.slice(i + 1).filter(m => m.role === 'tool').flatMap(m => m.content).filter((p: any) => p.type === 'tool-result')
    .map((p: any) => ({ toolName: p.toolName, output: p.output?.type === 'json' ? p.output.value : p.output?.type === 'execution-denied' ? { denied: true } : p.output?.value }));
  return { text, results };
}

/** The script: given the user text and the results so far, return the next tool call or the final text. */
export function scriptedStep(s: CanvasSession, turn: Turn): Call | string {
  const t = turn.text.toLowerCase(); const r = turn.results; const n = r.length; const m = s.model();
  const groups = m.els.filter(e => e.kind === 'group' && !e.parent);
  const raw = s.selection?.nodes?.[0]; // a pair member (pop.ol.1) selects its pair unit (pop.ol)
  const sel = raw && (m.byId.has(raw) ? raw : m.els.find(e => e.members?.includes(raw))?.id ?? raw);
  const firstNode = (g?: string) => m.els.find(e => e.kind === 'node' && (!g || e.parent === g));
  const fmt = (o: any) => (typeof o === 'string' ? o : o?.ok === false ? `not done: ${o.error}` : o?.changes ? o.changes.map((c: string) => `- ${c}`).join('\n') : JSON.stringify(o));
  const summary = () => `Mock copilot (scripted, no LLM). Done:\n${r.map(x => (x.output?.denied ? `- ${x.toolName}: not approved, nothing changed` : fmt(x.output))).join('\n')}`;

  if (s.isEmpty || /\b(generate|new diagram|draw me|design a)\b/.test(t)) {
    if (n === 0) return { tool: 'generate_diagram', input: { prompt: turn.text.length >= 10 ? turn.text : 'Netflix-style Open Connect PoP with AWS control plane' } };
    return summary();
  }
  if (/\b(remove|delete)\b/.test(t)) {
    if (n === 0) {
      const named = m.els.filter(e => e.kind === 'node' || e.kind === 'group').find(e => t.includes(e.label.toLowerCase()) || t.includes(e.id))?.id;
      const target = (/\b(this|these|selected|selection)\b/.test(t) ? sel ?? named : named ?? sel) ?? m.els.filter(e => e.kind === 'node').pop()?.id;
      return { tool: 'remove_elements', input: { ids: [target], reason: 'requested by the user' } };
    }
    return summary();
  }
  if (/\btidy\b|clean up the layout/.test(t)) return n === 0 ? { tool: 'tidy_layout', input: {} } : summary();
  if (/\b(like|copy of|third|another site|extend)\b/.test(t)) {
    if (n === 0) { const src = groups.find(g => t.includes(g.label.toLowerCase()) || t.includes(g.id)) ?? groups[0]; return { tool: 'extend_site', input: { source: src.id, label: `${src.label} (copy)` } }; }
    return summary();
  }
  if (/\?\s*$|\b(what|why|explain|is the|spof|single point|consistent|how many)\b/.test(t)) {
    if (n === 0) return { tool: 'check_design', input: {} };
    return `Mock answer (scripted, no LLM), from check_design:\n${String(r[0].output)}`;
  }
  // default: a 3-op edit (node, link, annotation)
  const g = sel ? m.byId.get(sel)?.parent ?? groups[0]?.id : groups[0]?.id;
  const anchor = sel && m.byId.get(sel)?.kind === 'node' ? sel : firstNode(g)?.id;
  const label = /add (?:an? )?(.+?)(?: to| in| next| and|$)/.exec(t)?.[1]?.slice(0, 30) ?? 'Edge firewall';
  if (n === 0) return { tool: 'add_node', input: { label: label.replace(/\b\w/g, c => c.toUpperCase()), role: 'firewall', group: g, anchor, side: 'right' } };
  const created = r[0].output?.created?.[0];
  if (n === 1 && created && anchor) return { tool: 'add_link', input: { from: anchor, to: created, kind: 'physical', label: '2x100G' } };
  if (n === 2 && created) return { tool: 'add_annotation', input: { kind: 'text', text: 'added by the copilot (mock)', anchor: created, side: 'below' } };
  return summary();
}

let callSeq = 0;
/** Mock language model bound to a session. `onCall` sees each scripted decision (tests). */
export function mockCopilotModel(s: CanvasSession, onCall?: (c: Call | string) => void) {
  return new MockLanguageModelV4({
    modelId: 'mock-copilot',
    doStream: async (opts: any) => {
      const step = scriptedStep(s, currentTurn(opts.prompt as Prompt)); onCall?.(step);
      const chunks: any[] = typeof step === 'string'
        ? [{ type: 'text-start', id: 't' }, ...(step.match(/[\s\S]{1,40}/g) ?? []).map(delta => ({ type: 'text-delta', id: 't', delta })), { type: 'text-end', id: 't' },
          { type: 'finish', finishReason: { unified: 'stop', raw: undefined }, usage: usage(1200, 80) }]
        : [{ type: 'tool-call', toolCallId: `mock-${++callSeq}`, toolName: step.tool, input: JSON.stringify(step.input) },
          { type: 'finish', finishReason: { unified: 'tool-calls', raw: undefined }, usage: usage(1200, 40) }];
      return { stream: simulateReadableStream({ chunks, chunkDelayInMs: 5 }) };
    },
  });
}
