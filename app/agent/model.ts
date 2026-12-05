// Model registry, provider selection, per-role call settings, telemetry and usage accounting for the diagram agent.
// Providers (DIAGRAM_PROVIDER):
//   vertex (default) -> @ai-sdk/google-vertex: Gemini on Vertex AI (ADC / service account / GOOGLE_VERTEX_API_KEY express)
//   google           -> @ai-sdk/google: Gemini Developer API (Google AI Studio key in GOOGLE_GENERATIVE_AI_API_KEY)
// The two providers read DIFFERENT providerOptions keys (verified in node_modules/@ai-sdk/google/dist/internal/index.js:
// `config.provider.includes("vertex") ? ["googleVertex", "vertex"] : ["google"]`), so every call goes through
// `callSettings()` / `embedOptions()`, which key the options for the active provider. Thinking depth uses the portable AI
// SDK `reasoning` setting (ai docs 03-ai-sdk-core/26-reasoning: rounds to the closest level the model supports), so a
// level that one model family lacks (e.g. `minimal` on Pro) cannot break a call.
// Nothing here talks to the network at import time: models are created lazily, so tests inject AI SDK mock models
// (`ai/test`) through `AgentModels` and never need credentials.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { createVertex } from '@ai-sdk/google-vertex';
import { createGoogleGenerativeAI, type GoogleLanguageModelOptions } from '@ai-sdk/google';
import type { EmbeddingModel, LanguageModel, LanguageModelUsage } from 'ai';

/** Model ids. Checked LIVE against the Gemini API models endpoint on 2026-12-05 (runs/live/models.json) and the
 *  pricing / models pages (runs/live/REPORT.md). Override per deployment with env vars. */
export const DEFAULT_MODEL_IDS = {
  /** step 1 generate, step 3b coverage ops, step 2 repair, edit ops, step 5 compose: strongest model with thinking */
  generate: 'gemini-3.1-pro-preview',
  /** step 3 requirement check / requirement extraction: cheap flash-lite class */
  fast: 'gemini-3.5-flash-lite',
  /** canvas copilot tool loop: flash class (short, tool-driven, latency-sensitive turns; 3.8 Flash is the
   *  recommended stable Flash and is listed for structured output + tools) */
  copilot: 'gemini-3.8-flash',
  /** step 0 archetype retrieval */
  embed: 'gemini-embedding-001',
} as const;

export type AgentModels = { generate: LanguageModel; fast: LanguageModel; embed?: EmbeddingModel };
export type ModelRole = 'generate' | 'fast' | 'copilot' | 'compose';
export type ProviderName = 'vertex' | 'google';
type Reasoning = 'provider-default' | 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export type AgentEnv = {
  DIAGRAM_PROVIDER?: string;
  DIAGRAM_MODEL?: string; DIAGRAM_FAST_MODEL?: string; DIAGRAM_EMBED_MODEL?: string; DIAGRAM_COPILOT_MODEL?: string;
  DIAGRAM_THINKING_LEVEL?: string; DIAGRAM_FAST_THINKING_LEVEL?: string; DIAGRAM_COPILOT_THINKING_LEVEL?: string; DIAGRAM_COMPOSE_THINKING_LEVEL?: string;
  DIAGRAM_TEMPERATURE?: string;
  GOOGLE_VERTEX_PROJECT?: string; GOOGLE_VERTEX_LOCATION?: string; GOOGLE_VERTEX_API_KEY?: string;
  GOOGLE_GENERATIVE_AI_API_KEY?: string;
};

export const providerName = (env: AgentEnv = process.env): ProviderName => (env.DIAGRAM_PROVIDER === 'google' ? 'google' : 'vertex');

export function modelIds(env: AgentEnv = process.env) {
  return {
    generate: env.DIAGRAM_MODEL || DEFAULT_MODEL_IDS.generate,
    fast: env.DIAGRAM_FAST_MODEL || DEFAULT_MODEL_IDS.fast,
    copilot: env.DIAGRAM_COPILOT_MODEL || DEFAULT_MODEL_IDS.copilot,
    embed: env.DIAGRAM_EMBED_MODEL || DEFAULT_MODEL_IDS.embed,
  };
}

/** The language/embedding model factory for the selected provider. The Google provider reads its key from
 *  GOOGLE_GENERATIVE_AI_API_KEY itself (never passed around or logged here). Vertex location defaults to `global`
 *  (preview Gemini models are usually served only there). */
export function modelProvider(env: AgentEnv = process.env): { language: (id: string) => LanguageModel; embedding: (id: string) => EmbeddingModel } {
  if (providerName(env) === 'google') {
    const g = createGoogleGenerativeAI({});
    return { language: id => g(id), embedding: id => g.embeddingModel(id) };
  }
  const v = createVertex({ project: env.GOOGLE_VERTEX_PROJECT, location: env.GOOGLE_VERTEX_LOCATION || 'global' });
  return { language: id => v(id), embedding: id => v.embeddingModel(id) };
}

/** The production model set. `embed` is dropped when DIAGRAM_EMBED_MODEL=off (keyword retrieval only). */
export function agentModels(env: AgentEnv = process.env): AgentModels {
  const p = modelProvider(env); const ids = modelIds(env);
  return { generate: p.language(ids.generate), fast: p.language(ids.fast), embed: ids.embed === 'off' ? undefined : p.embedding(ids.embed) };
}

/** True if credentials for the selected provider are plausibly configured (cheap local check, no network).
 *  google: GOOGLE_GENERATIVE_AI_API_KEY. vertex: Express-mode API key, a service-account key file, or gcloud ADC
 *  (`gcloud auth application-default login`) plus a project id; on GCP runtimes set DIAGRAM_ASSUME_ADC=1. */
export function hasCredentials(env: NodeJS.ProcessEnv = process.env) {
  if (providerName(env) === 'google') return !!env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (env.GOOGLE_VERTEX_API_KEY || env.GOOGLE_APPLICATION_CREDENTIALS || env.DIAGRAM_ASSUME_ADC === '1') return true;
  const adc = path.join(os.homedir(), '.config/gcloud/application_default_credentials.json');
  return !!env.GOOGLE_VERTEX_PROJECT && fs.existsSync(adc);
}
export const credentialsHint = (env: AgentEnv = process.env) => providerName(env) === 'google'
  ? 'DIAGRAM_PROVIDER=google needs GOOGLE_GENERATIVE_AI_API_KEY (Google AI Studio key), e.g. in app/.env loaded with --env-file'
  : 'DIAGRAM_PROVIDER=vertex needs GOOGLE_VERTEX_PROJECT + ADC (`gcloud auth application-default login`) or GOOGLE_VERTEX_API_KEY';

/** Wrap provider-specific options under the key the active provider reads (`google` vs `vertex`). Billing labels
 *  exist on Vertex only (the Developer API rejects/ignores them). */
export function keyed(opts: GoogleLanguageModelOptions & Record<string, unknown>, env: AgentEnv = process.env): Record<string, any> {
  if (providerName(env) === 'google') { const { labels: _l, ...rest } = opts; void _l; return { google: rest }; }
  return { vertex: opts };
}
/** Embedding options (taskType) keyed for the active provider. */
export const embedOptions = (taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY', env: AgentEnv = process.env) => keyed({ taskType } as any, env);

/** compose = layout delta on the generate model: `high` spent 25k thinking tokens / 142 s live on P1 for ~34 moves. */
const DEFAULT_REASONING: Record<ModelRole, Reasoning> = { generate: 'high', fast: 'low', copilot: 'low', compose: 'low' };
const ENV_REASONING: Record<ModelRole, keyof AgentEnv> = { generate: 'DIAGRAM_THINKING_LEVEL', fast: 'DIAGRAM_FAST_THINKING_LEVEL', copilot: 'DIAGRAM_COPILOT_THINKING_LEVEL', compose: 'DIAGRAM_COMPOSE_THINKING_LEVEL' };
/** Per-call timeouts (AI SDK `timeout`, ms). Generation with high thinking on Pro can take minutes; Google advises
 *  generous client timeouts (504 = raise the timeout). `chunkMs` catches streams that stall after output started. */
export const TIMEOUTS = {
  generate: { totalMs: 420_000, chunkMs: 120_000 },
  ops: { totalMs: 240_000 },
  check: { totalMs: 90_000 },
  copilot: { totalMs: 300_000, stepMs: 120_000, toolMs: 60_000 },
} as const;

/** Gemini 3+ (and the -latest aliases): Google recommends keeping temperature at its default 1.0; lower values can
 *  cause looping / degraded reasoning, and 3.6+ / Gemini 4 ignore it (prompting-strategies page, see REVIEW.md). Older or unknown models keep the
 *  per-call temperature that was tuned for them (tests use mock models and keep theirs). */
export const prefersDefaultTemperature = (modelId: string) => /^(models\/)?gemini-(\d{2,}|[3-9])(\.\d+)?-|^(models\/)?gemini-(pro|flash|flash-lite)-latest$/.test(modelId);
const modelIdOf = (m: LanguageModel | undefined) => (typeof m === 'string' ? m : (m as { modelId?: string } | undefined)?.modelId ?? '');

/** Per-role call settings for generateText / streamText / ToolLoopAgent: portable `reasoning`, provider options under
 *  the right key, temperature policy, retries. `temperature` is the value tuned for non-Gemini-3 models. */
export function callSettings(role: ModelRole, model?: LanguageModel, o: { temperature?: number; env?: AgentEnv; extra?: GoogleLanguageModelOptions } = {}) {
  const env = o.env ?? process.env;
  const reasoning = ((env[ENV_REASONING[role]] as string | undefined) || DEFAULT_REASONING[role]) as Reasoning;
  const envT = env.DIAGRAM_TEMPERATURE !== undefined && env.DIAGRAM_TEMPERATURE !== '' ? Number(env.DIAGRAM_TEMPERATURE) : undefined;
  const temperature = envT ?? (prefersDefaultTemperature(modelIdOf(model)) ? undefined : o.temperature);
  return {
    reasoning,
    ...(temperature !== undefined ? { temperature } : {}),
    // 429 / 5xx are retried by the SDK with exponential backoff (default 2); 3 = 4 attempts per call.
    maxRetries: 3,
    providerOptions: keyed({ thinkingConfig: { includeThoughts: false }, labels: { app: 'diagram-agent', role }, ...(o.extra ?? {}) }, env),
  };
}

// ---------------------------------------------------------------- telemetry + usage
export type StepUsage = {
  step: string; model: string; calls: number; inputTokens: number; cachedInputTokens: number;
  outputTokens: number; reasoningTokens: number; ms: number;
};
export type LogEntry = { t: number; step: string; level: 'info' | 'warn'; msg: string; data?: unknown };

/** Per-request accounting: one entry per pipeline step, merged across calls of the same step. */
export class RunContext {
  readonly requestId: string;
  readonly usage: StepUsage[] = [];
  readonly logs: LogEntry[] = [];
  private t0 = Date.now();
  private onLog?: (e: LogEntry) => void;
  constructor(requestId = `diag-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, onLog?: (e: LogEntry) => void) { this.requestId = requestId; this.onLog = onLog; }

  log(step: string, msg: string, data?: unknown, level: 'info' | 'warn' = 'info') {
    const e: LogEntry = { t: Date.now() - this.t0, step, level, msg, data }; this.logs.push(e); this.onLog?.(e);
  }
  /** AI SDK v7 telemetry options for one call: functionId per step + request metadata via runtimeContext.
   *  Spans are only emitted when an integration is registered (registerTelemetry(new OpenTelemetry()) from @ai-sdk/otel). */
  telemetry(step: string) {
    return {
      telemetry: { functionId: `diagram-agent.${step}`, includeRuntimeContext: { requestId: true, step: true } },
      runtimeContext: { requestId: this.requestId, step },
    };
  }
  record(step: string, model: LanguageModel | EmbeddingModel | undefined, u: Partial<LanguageModelUsage> | { tokens?: number } | undefined, ms: number) {
    const id = typeof model === 'string' ? model : (model as any)?.modelId ?? 'unknown';
    let e = this.usage.find(x => x.step === step);
    if (!e) { e = { step, model: id, calls: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0, ms: 0 }; this.usage.push(e); }
    e.calls++; e.ms += ms;
    const lu = u as Partial<LanguageModelUsage> & { tokens?: number };
    // providers may omit a count (embeddings: usage.tokens undefined/NaN on the Developer API): never poison totals
    const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
    e.inputTokens += n(lu?.inputTokens) || n(lu?.tokens);
    e.cachedInputTokens += n(lu?.inputTokenDetails?.cacheReadTokens);
    e.outputTokens += n(lu?.outputTokens);
    e.reasoningTokens += n(lu?.outputTokenDetails?.reasoningTokens);
  }
  totals() {
    return this.usage.reduce((a, u) => ({ calls: a.calls + u.calls, inputTokens: a.inputTokens + u.inputTokens, cachedInputTokens: a.cachedInputTokens + u.cachedInputTokens, outputTokens: a.outputTokens + u.outputTokens, ms: a.ms + u.ms }),
      { calls: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, ms: 0 });
  }
}
