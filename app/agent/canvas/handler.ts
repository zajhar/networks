// Framework-agnostic HTTP handler for the copilot: Web `Request` in, streaming `Response` out (AI SDK UI message
// stream, SSE). Use it from a Next.js route handler / Vercel Function:
//   export const POST = (req: Request) => handleCanvasChat(req);
// The Vite dev server adapts Node req/res to it (vite.config.ts, POST /api/chat).
import { createAgentUIStream, createUIMessageStream, createUIMessageStreamResponse, type LanguageModel } from 'ai';
import type { CanvasChatBody } from '../../src/copilot/protocol';
import { emptyDoc } from '../../src/copilot/protocol';
import { loadKnowledge, type Knowledge } from '../knowledge';
import { hasVertexCredentials, RunContext, vertexModels, type AgentModels } from '../model';
import { mockFast, mockGenerate } from '../fixtures/mock-models';
import { copilotModel, createCanvasAgent, type CanvasUIMessage } from './agent';
import { mockCopilotModel } from './mock';
import { CanvasSession } from './session';

export type ChatBody = CanvasChatBody & { messages: unknown[] };
export type HandlerOpts = {
  /** force mock mode (scripted mock model + replayed generator); default: body.mock, or DIAGRAM_COPILOT_MOCK=1 */
  mock?: boolean;
  /** inject models (tests); default: Vertex from env */
  model?: LanguageModel; pipelineModels?: AgentModels;
  knowledge?: Knowledge; abortSignal?: AbortSignal;
  onLog?: (msg: string, data?: unknown) => void;
};

let kCache: Promise<Knowledge> | undefined;
const knowledge = () => (kCache ??= loadKnowledge());

/** The UI message stream for one chat request (exported for tests and custom transports). */
export function canvasChatStream(body: ChatBody, o: HandlerOpts = {}) {
  const mock = o.mock ?? (!!body.mock || process.env.DIAGRAM_COPILOT_MOCK === '1');
  return createUIMessageStream<CanvasUIMessage>({
    execute: async ({ writer }) => {
      const k = o.knowledge ?? await knowledge();
      if (!mock && !o.model && !hasVertexCredentials()) throw new Error('No Vertex credentials on this server. Set GOOGLE_VERTEX_PROJECT + ADC (or GOOGLE_VERTEX_API_KEY), or use mock mode.');
      const session = new CanvasSession({
        canvas: body.canvas ?? { doc: emptyDoc() }, selection: body.selection, viewport: body.viewport, catalog: k.catalog,
        onPatch: p => writer.write({ type: 'data-canvas', data: p, transient: true }),
      });
      const ctx = new RunContext(undefined, e => o.onLog?.(`${e.step}: ${e.msg}`, e.data));
      const model = o.model ?? (mock ? mockCopilotModel(session) : copilotModel());
      const pipeline = o.pipelineModels ?? (mock ? { generate: mockGenerate(), fast: mockFast() } : undefined);
      const agent = createCanvasAgent({ session, model, knowledge: k, ctx, deps: { models: () => pipeline ?? vertexModels(), mockPipeline: mock } });
      const stream = await createAgentUIStream({ agent, uiMessages: body.messages, abortSignal: o.abortSignal });
      writer.merge(stream as never); // same chunks; the agent stream is typed without our data part
    },
    onError: e => (e instanceof Error ? e.message : String(e)),
  });
}

export async function handleCanvasChat(req: Request, o: HandlerOpts = {}): Promise<Response> {
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });
  const body = (await req.json()) as ChatBody;
  return createUIMessageStreamResponse({ stream: canvasChatStream(body, { abortSignal: req.signal, ...o }) });
}
