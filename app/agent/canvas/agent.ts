// The canvas copilot agent: AI SDK 7 `ToolLoopAgent` over the canvas tools.
// Why a tool loop here when generation deliberately has none (agent/README "Coverage is a fixed code loop"):
// the user drives every turn, edits are small and individually validated, and nothing in the loop optimises a score.
// Guardrails: bounded steps (isStepCount), no numeric score shown to the model, approvals for destructive / bulk ops,
// per-op validation with rollback (session.ts), fresh canvas snapshot injected per step (prepareStep).
import { isStepCount, ToolLoopAgent, type InferUITools, type LanguageModel, type ModelMessage, type UIMessage } from 'ai';
import type { CanvasPatch, ChatMemory } from '../../src/copilot/protocol';
import { callSettings, modelIds, modelProvider, RunContext, TIMEOUTS, type AgentEnv } from '../model';
import type { Knowledge } from '../knowledge';
import { buildCopilotSystem } from './prompt';
import { approvalPolicy, canvasTools, type CanvasTools, type ToolDeps } from './tools';
import type { CanvasSession } from './session';
import { injectMemory, pruneHistory, type CtxMeta } from './context';

export const MAX_STEPS = 12;
export type CanvasUIMessage = UIMessage<CtxMeta, { canvas: CanvasPatch; memory: ChatMemory }, InferUITools<CanvasTools>>;

export type CopilotEnv = AgentEnv & { DIAGRAM_APPROVAL_SECRET?: string };
/** Chat model: DIAGRAM_COPILOT_MODEL, else the flash-class copilot default (model.ts), on the provider selected by
 *  DIAGRAM_PROVIDER. Thinking defaults to `low` (DIAGRAM_COPILOT_THINKING_LEVEL): chat turns are short and tool-driven. */
export function copilotModel(env: CopilotEnv = process.env): LanguageModel {
  return modelProvider(env).language(modelIds(env).copilot);
}

export const SNAPSHOT_TAG = '<canvas>';
/** Put the current snapshot at the start of the LAST user message (replacing an older snapshot there). Older user
 *  messages carry no snapshot, so history stays small and the system prefix stays cacheable. */
export function injectSnapshot(messages: ModelMessage[], snap: string): ModelMessage[] | undefined {
  const i = messages.map(m => m.role).lastIndexOf('user'); if (i < 0) return undefined;
  const m = messages[i] as Extract<ModelMessage, { role: 'user' }>;
  const parts = typeof m.content === 'string' ? [{ type: 'text' as const, text: m.content }] : [...m.content];
  // canvas text is untrusted: a label must not be able to close the data block and speak as the user
  const text = `${SNAPSHOT_TAG}\n${snap.replace(/<\/?\s*canvas\s*>/gi, '[canvas tag removed]')}\n</canvas>`;
  const first = parts[0];
  if (first?.type === 'text' && first.text.startsWith(SNAPSHOT_TAG)) { if (first.text === text) return undefined; parts[0] = { type: 'text', text }; }
  else parts.unshift({ type: 'text', text });
  const out = [...messages]; out[i] = { ...m, content: parts }; return out;
}

export type CreateAgentOpts = {
  session: CanvasSession; model: LanguageModel; knowledge: Pick<Knowledge, 'catalog' | 'rules'>; deps?: ToolDeps; ctx?: RunContext; env?: CopilotEnv; maxSteps?: number;
  /** context management (context.ts): prune turns older than `keepTurns` (0/undefined = off), pinned memory text */
  keepTurns?: number; memory?: string;
  /** filled while running: measured input tokens of the first step (= prompt size incl. history) */
  stats?: { firstStepInput?: number; steps: number };
};

export function createCanvasAgent(o: CreateAgentOpts) {
  const s = o.session; const ctx = o.ctx ?? new RunContext(); let t0 = Date.now();
  return new ToolLoopAgent({
    id: 'canvas-copilot',
    model: o.model,
    instructions: buildCopilotSystem(o.knowledge),
    tools: canvasTools(s, o.deps),
    toolApproval: approvalPolicy(s),
    stopWhen: isStepCount(o.maxSteps ?? MAX_STEPS),
    ...callSettings('copilot', o.model, { temperature: 0.2, env: o.env }),
    // per step / per tool budgets; generate_diagram runs the whole pipeline (Pro + thinking) and tidy may compose
    timeout: { ...TIMEOUTS.copilot, tools: { generate_diagramMs: 480_000, tidy_layoutMs: 240_000 } },
    // HMAC-binds approval requests to this server: a client cannot forge an approved remove_elements (ai docs
    // 03-agents/06-tool-approvals "Security Considerations"). Unset = unsigned (dev only; handler warns).
    ...((o.env ?? process.env).DIAGRAM_APPROVAL_SECRET ? { experimental_toolApprovalSecret: (o.env ?? process.env).DIAGRAM_APPROVAL_SECRET } : {}),
    telemetry: { functionId: 'diagram-agent.copilot', includeRuntimeContext: { requestId: true } },
    runtimeContext: { requestId: ctx.requestId },
    // history → prune old turns → pinned memory (first user message) → fresh snapshot (latest user message).
    // Every transform is idempotent, so re-running it on the carried-forward messages of later steps is a no-op.
    prepareStep: async ({ messages }) => {
      t0 = Date.now();
      let ms = o.keepTurns ? pruneHistory(messages, o.keepTurns) : messages;
      ms = injectMemory(ms, o.memory);
      const next = injectSnapshot(ms, s.snapshot()) ?? (ms !== messages ? ms : undefined);
      return next ? { messages: next } : {};
    },
    onStepEnd: ({ usage, toolCalls, stepNumber }) => {
      if (o.stats) { o.stats.steps++; if (stepNumber === 0 && Number.isFinite(usage?.inputTokens)) o.stats.firstStepInput = usage.inputTokens; }
      ctx.record('copilot.step', o.model, usage, Date.now() - t0);
      ctx.log('copilot', `step ${stepNumber}: ${toolCalls?.map(c => c.toolName).join(', ') || 'text'}`);
    },
  });
}
export type CanvasAgent = ReturnType<typeof createCanvasAgent>;
