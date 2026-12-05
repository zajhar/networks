// Framework-agnostic HTTP handler for the copilot: Web `Request` in, streaming `Response` out (AI SDK UI message
// stream, SSE). Use it from a Next.js route handler / Vercel Function:
//   export const POST = (req: Request) => handleCanvasChat(req);
// The Vite dev server adapts Node req/res to it (vite.config.ts, POST /api/chat).
import { createAgentUIStream, createUIMessageStream, createUIMessageStreamResponse, safeValidateUIMessages, type LanguageModel, type UIMessage } from 'ai';
import type { CanvasChatBody } from '../../src/copilot/protocol';
import { emptyDoc } from '../../src/copilot/protocol';
import { loadKnowledge, type Knowledge } from '../knowledge';
import { agentModels, credentialsHint, hasCredentials, RunContext, type AgentModels } from '../model';
import { mockFast, mockGenerate } from '../fixtures/mock-models';
import { copilotModel, createCanvasAgent, type CanvasUIMessage } from './agent';
import { mockCopilotModel } from './mock';
import { CanvasSession } from './session';
import { canvasTools } from './tools';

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
};

/** Input limits for POST /api/chat (untrusted client input; every request is a paid model call). */
export const LIMITS = { bodyBytes: 6_000_000, messages: 60, userTextChars: 4_000, canvasNodes: 1_500, canvasEdges: 3_000, irChars: 200_000 } as const;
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
      const session = new CanvasSession({
        canvas: body.canvas ?? { doc: emptyDoc() }, selection: body.selection, viewport: body.viewport, catalog: k.catalog,
        onPatch: p => writer.write({ type: 'data-canvas', data: p, transient: true }),
      });
      const ctx = o.ctx ?? new RunContext(undefined, e => o.onLog?.(`${e.step}: ${e.msg}`, e.data));
      const model = o.model ?? (mock ? mockCopilotModel(session) : copilotModel());
      const pipeline = o.pipelineModels ?? (mock ? { generate: mockGenerate(), fast: mockFast() } : undefined);
      const deps = { models: () => pipeline ?? agentModels(), mockPipeline: mock };
      const uiMessages = await checkBody(body, canvasTools(session, deps));
      const agent = createCanvasAgent({ session, model, knowledge: k, ctx, deps });
      const stream = await createAgentUIStream({ agent, uiMessages, abortSignal: o.abortSignal });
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
