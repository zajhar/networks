// Framework-agnostic HTTP handler for the copilot: Web `Request` in, streaming `Response` out (AI SDK UI message
// stream, SSE). Use it from a Next.js route handler / Vercel Function:
//   export const POST = (req: Request) => handleCanvasChat(req);
// The Vite dev server adapts Node req/res to it (vite.config.ts, POST /api/chat).
import { createAgentUIStream, createUIMessageStream, createUIMessageStreamResponse, safeValidateUIMessages, type LanguageModel, type UIMessage } from 'ai';
import { z } from 'zod';
import type { CanvasChatBody } from '../../src/copilot/protocol';
import { emptyDoc } from '../../src/copilot/protocol';
import { loadKnowledge, type Knowledge } from '../knowledge';
import { agentModels, credentialsHint, hasCredentials, RunContext, type AgentModels } from '../model';
import { mockFast, mockGenerate } from '../fixtures/mock-models';
import { copilotModel, createCanvasAgent, type CanvasUIMessage } from './agent';
import { mockCopilotModel } from './mock';
import { CanvasSession } from './session';
import { canvasTools } from './tools';
import { buildCopilotSystem } from './prompt';
import { copilotFeatures, type CopilotFeatures } from './config';
import { JOURNAL_WIRE, renderJournal, touchedIds, type Journal } from './journal';
import { mockSummary, planContext, summarise, type CtxMeta } from './context';

export type ChatBody = CanvasChatBody & { messages: unknown[] };
export type HandlerOpts = {
  /** force mock mode (scripted mock model + replayed generator); default: body.mock, or DIAGRAM_COPILOT_MOCK=1 */
  mock?: boolean;
  /** inject models (tests); default: Vertex from env */
  model?: LanguageModel; pipelineModels?: AgentModels;
  knowledge?: Knowledge; abortSignal?: AbortSignal;
  onLog?: (msg: string, data?: unknown) => void;
  /** per-request accounting (usage per step); default: a fresh RunContext */
  ctx?: RunContext;
  /** feature flags; default from env (config.ts) */
  features?: Partial<CopilotFeatures>;
  /** memory summariser override (tests); default: fast model live, deterministic in mock mode */
  summarise?: (prev: string | undefined, covered: UIMessage[]) => Promise<string>;
};

/** Input limits for POST /api/chat (untrusted client input; every request is a paid model call). */
// `messages` is a safety net only: the context budget is managed by pruning + rolling memory (context.ts).
export const LIMITS = { bodyBytes: 6_000_000, messages: 400, userTextChars: 4_000, canvasNodes: 1_500, canvasEdges: 3_000, irChars: 200_000 } as const;

const str = z.string().max(JOURNAL_WIRE.str);
/** The client-computed change journal is untrusted input: strict shape, bounded sizes (rendering escapes text). */
export const JournalSchema = z.object({
  items: z.array(z.object({ op: z.enum(['add', 'remove', 'change', 'member', 'move']), kind: z.string().max(12), id: str, label: str.optional(), field: z.string().max(20).optional(), from: str.optional(), to: str.optional(), with: str.optional() })).max(JOURNAL_WIRE.items),
  total: z.number().int().min(0).max(100_000),
  replaced: z.boolean().optional(),
  undid: z.array(str).max(JOURNAL_WIRE.turns).optional(), redid: z.array(str).max(JOURNAL_WIRE.turns).optional(),
  rejected: z.array(z.object({ op: z.string().max(40), changes: z.array(str).max(20) })).max(JOURNAL_WIRE.turns * 4).optional(),
});
export function parseJournal(j: unknown): Journal | undefined {
  if (j === undefined || j === null) return undefined;
  const r = JournalSchema.safeParse(j); if (!r.success) throw new BadRequest(`invalid journal: ${r.error.message.slice(0, 200)}`);
  return r.data;
}
/** toolCallIds the user approved in the last (assistant) message: an approval continuation. */
export const approvedCalls = (ui: UIMessage[]) => {
  const last = ui[ui.length - 1]; if (last?.role !== 'assistant') return new Set<string>();
  return new Set((last.parts as Array<{ state?: string; toolCallId?: string; approval?: { approved?: boolean } }>).filter(p => p.state === 'approval-responded' && p.approval?.approved && p.toolCallId).map(p => p.toolCallId!));
};
export class BadRequest extends Error {}

/** Structural + size checks of the chat body. Messages are validated with the AI SDK (tool parts against the tool
 *  schemas), so a crafted history cannot smuggle malformed tool calls into the model context. */
export async function checkBody(body: ChatBody, tools: Record<string, unknown>): Promise<UIMessage[]> {
  if (!body || typeof body !== 'object' || !Array.isArray(body.messages)) throw new BadRequest('body must be {messages: UIMessage[], canvas}');
  if (body.messages.length > LIMITS.messages) throw new BadRequest(`too many messages (${body.messages.length} > ${LIMITS.messages}); start a new chat`);
  const c = body.canvas;
  if (c && (!Array.isArray(c.doc?.nodes) || !Array.isArray(c.doc?.edges))) throw new BadRequest('canvas.doc must have nodes[] and edges[]');
  if (c && (c.doc.nodes.length > LIMITS.canvasNodes || c.doc.edges.length > LIMITS.canvasEdges)) throw new BadRequest('canvas too large for the copilot');
  if (c?.ir !== undefined && (typeof c.ir !== 'string' || c.ir.length > LIMITS.irChars)) throw new BadRequest('canvas.ir must be a string under the size limit');
  const v = await safeValidateUIMessages({ messages: body.messages, tools: tools as never });
  if (!v.success) throw new BadRequest(`invalid messages: ${v.error.message.slice(0, 300)}`);
  const last = [...v.data].reverse().find(m => m.role === 'user');
  const chars = last?.parts.reduce((a, p) => a + (p.type === 'text' ? p.text.length : 0), 0) ?? 0;
  if (chars > LIMITS.userTextChars) throw new BadRequest(`message too long (${chars} > ${LIMITS.userTextChars} chars)`);
  return v.data as UIMessage[];
}

/** rough size of the 18 tool declarations in the prompt (measured: system + tools ≈ 5.4k tokens live) */
const TOOL_TOKENS_EST = 2300;
let kCache: Promise<Knowledge> | undefined;
const knowledge = () => (kCache ??= loadKnowledge());

/** The UI message stream for one chat request (exported for tests and custom transports). */
export function canvasChatStream(body: ChatBody, o: HandlerOpts = {}) {
  const mock = o.mock ?? (!!body.mock || process.env.DIAGRAM_COPILOT_MOCK === '1');
  return createUIMessageStream<CanvasUIMessage>({
    execute: async ({ writer }) => {
      const k = o.knowledge ?? await knowledge();
      if (!mock && !o.model && !hasCredentials()) throw new Error(`No model credentials on this server: ${credentialsHint()}. Or use mock mode.`);
      if (!mock && !process.env.DIAGRAM_APPROVAL_SECRET) o.onLog?.('WARN DIAGRAM_APPROVAL_SECRET is unset: tool approvals are not signed (dev only)');
      const f = { ...copilotFeatures(), ...o.features };
      const journal = f.journal ? parseJournal(body.journal) : undefined;
      const session = new CanvasSession({
        canvas: body.canvas ?? { doc: emptyDoc() }, selection: body.selection, viewport: body.viewport, catalog: k.catalog,
        onPatch: p => writer.write({ type: 'data-canvas', data: p, transient: true }), journal: renderJournal(journal),
      });
      const ctx = o.ctx ?? new RunContext(undefined, e => o.onLog?.(`${e.step}: ${e.msg}`, e.data));
      const model = o.model ?? (mock ? mockCopilotModel(session) : copilotModel());
      const pipeline = o.pipelineModels ?? (mock ? { generate: mockGenerate(), fast: mockFast() } : undefined);
      const deps = { models: () => pipeline ?? agentModels(), mockPipeline: mock, staleApprovals: f.staleApprovals };
      const uiMessages = await checkBody(body, canvasTools(session, deps));
      // approval continuation: approved calls re-validate against the current canvas + what the user touched since
      session.approved = approvedCalls(uiMessages);
      session.touched = touchedIds(journal); session.userChanged = !!journal;

      // context: drop turns covered by the memory; grow the memory when the history is over budget
      const plan = planContext(uiMessages, body.memory, f);
      let memory = plan.memory;
      if (plan.summarize) {
        try {
          const text = o.summarise ? await o.summarise(memory?.text, plan.summarize.covered)
            : mock ? mockSummary(memory?.text, plan.summarize.covered)
            : await summarise((pipeline ?? agentModels()).fast, memory?.text, plan.summarize.covered, { ctx, abortSignal: o.abortSignal });
          memory = { text, upTo: plan.summarize.upTo, turns: plan.summarize.turns };
          writer.write({ type: 'data-memory', data: memory, transient: true });
          ctx.log('copilot', `memory: ${memory.turns} turns summarised (${text.length} chars), history est. ${plan.estHistory} tokens`);
        } catch (e) { ctx.log('copilot', `memory summary failed, falling back to pruning: ${(e as Error).message}`, undefined, 'warn'); }
      }
      const history = memory && memory !== plan.memory ? uiMessages.slice(uiMessages.findIndex(m => m.id === memory!.upTo)) : plan.history;
      const stats = { steps: 0 } as { firstStepInput?: number; steps: number };
      const agent = createCanvasAgent({ session, model, knowledge: k, ctx, deps, keepTurns: f.prune ? f.keepTurns : undefined, memory: memory?.text, stats });
      const estOverhead = Math.ceil(buildCopilotSystem(k).length / 4) + Math.ceil(session.snapshot().length / 4) + TOOL_TOKENS_EST;
      const stream = await createAgentUIStream({
        agent, uiMessages: history, abortSignal: o.abortSignal,
        // measured prompt size (first step) + our estimates: the next request calibrates its history estimate with it
        messageMetadata: ({ part }) => (part.type === 'finish' ? { promptTokens: stats.firstStepInput, estOverhead, estHistory: plan.estHistory } satisfies CtxMeta : undefined),
      });
      writer.merge(stream as never); // same chunks; the agent stream is typed without our data part
    },
    onError: e => (e instanceof Error ? e.message : String(e)),
  });
}

export async function handleCanvasChat(req: Request, o: HandlerOpts = {}): Promise<Response> {
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > LIMITS.bodyBytes) return new Response('payload too large', { status: 413 });
  const raw = await req.text();
  if (raw.length > LIMITS.bodyBytes) return new Response('payload too large', { status: 413 });
  let body: ChatBody;
  try { body = JSON.parse(raw) as ChatBody; } catch { return new Response('invalid JSON', { status: 400 }); }
  if (!body || !Array.isArray(body.messages)) return new Response('body must be {messages, canvas}', { status: 400 });
  return createUIMessageStreamResponse({ stream: canvasChatStream(body, { abortSignal: req.signal, ...o }) });
}
