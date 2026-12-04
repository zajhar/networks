// Model registry, provider options, telemetry and usage accounting for the diagram agent.
// Provider: Gemini on Vertex AI via @ai-sdk/google-vertex (auth = Google ADC / service account / GOOGLE_VERTEX_API_KEY).
// Nothing here talks to the network at import time: models are created lazily, so tests inject AI SDK mock models
// (`ai/test`) through `AgentModels` and never need GCP credentials.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { createVertex } from '@ai-sdk/google-vertex';
import type { GoogleLanguageModelOptions } from '@ai-sdk/google';
import type { EmbeddingModel, LanguageModel, LanguageModelUsage } from 'ai';

/** Model ids. Defaults come from the model-id union of @ai-sdk/google 4.0.132 / @ai-sdk/google-vertex 5.0.154
 *  (`GoogleVertexModelId`, `GoogleVertexEmbeddingModelId`, and the "Model Capabilities" tables in
 *  node_modules/@ai-sdk/google-vertex/docs/16-google-vertex.mdx). Override per deployment with env vars. */
export const DEFAULT_MODEL_IDS = {
  /** step 1 generate, step 3b coverage ops, step 2 repair, edit ops, step 5 compose: strong model with thinking */
  generate: 'gemini-3.1-pro-preview',
  /** step 3 requirement check / requirement extraction: cheap flash-lite class */
  fast: 'gemini-3.5-flash-lite',
  /** step 0 archetype retrieval */
  embed: 'gemini-embedding-001',
} as const;

export type AgentModels = { generate: LanguageModel; fast: LanguageModel; embed?: EmbeddingModel };
export type ModelRole = 'generate' | 'fast';
type ThinkingLevel = NonNullable<NonNullable<GoogleLanguageModelOptions['thinkingConfig']>['thinkingLevel']>;

export type AgentEnv = {
  DIAGRAM_MODEL?: string; DIAGRAM_FAST_MODEL?: string; DIAGRAM_EMBED_MODEL?: string;
  DIAGRAM_THINKING_LEVEL?: string; DIAGRAM_FAST_THINKING_LEVEL?: string;
  GOOGLE_VERTEX_PROJECT?: string; GOOGLE_VERTEX_LOCATION?: string; GOOGLE_VERTEX_API_KEY?: string;
};

export function modelIds(env: AgentEnv = process.env) {
  return {
    generate: env.DIAGRAM_MODEL || DEFAULT_MODEL_IDS.generate,
    fast: env.DIAGRAM_FAST_MODEL || DEFAULT_MODEL_IDS.fast,
    embed: env.DIAGRAM_EMBED_MODEL || DEFAULT_MODEL_IDS.embed,
  };
}

/** Vertex provider from env. Location defaults to `global` (preview Gemini models are usually served only there). */
export function vertexProvider(env: AgentEnv = process.env) {
  return createVertex({
    project: env.GOOGLE_VERTEX_PROJECT,
    location: env.GOOGLE_VERTEX_LOCATION || 'global',
  });
}

/** The production model set. `embed` is dropped when DIAGRAM_EMBED_MODEL=off (keyword retrieval only). */
export function vertexModels(env: AgentEnv = process.env): AgentModels {
  const v = vertexProvider(env); const ids = modelIds(env);
  return { generate: v(ids.generate), fast: v(ids.fast), embed: ids.embed === 'off' ? undefined : v.embeddingModel(ids.embed) };
}

/** True if Vertex credentials are plausibly configured (cheap local check, no network): Express-mode API key,
 *  a service-account key file, or gcloud ADC (`gcloud auth application-default login`) plus a project id.
 *  On GCP runtimes (Cloud Run, GKE) the metadata server provides ADC: set DIAGRAM_ASSUME_ADC=1 there. */
export function hasVertexCredentials(env: NodeJS.ProcessEnv = process.env) {
  if (env.GOOGLE_VERTEX_API_KEY || env.GOOGLE_APPLICATION_CREDENTIALS || env.DIAGRAM_ASSUME_ADC === '1') return true;
  const adc = path.join(os.homedir(), '.config/gcloud/application_default_credentials.json');
  return !!env.GOOGLE_VERTEX_PROJECT && fs.existsSync(adc);
}

/** Shared providerOptions per role. Thinking: a fixed level for generation (RECIPE step 1: "fixed thinking budget"),
 *  low for cheap checks. Gemini 3.x models take `thinkingLevel`; older 2.5 models take `thinkingBudget`. */
export function providerOptionsFor(role: ModelRole, env: AgentEnv = process.env, extra: GoogleLanguageModelOptions = {}) {
  const level = (role === 'generate' ? env.DIAGRAM_THINKING_LEVEL || 'high' : env.DIAGRAM_FAST_THINKING_LEVEL || 'low') as ThinkingLevel;
  const vertex: GoogleLanguageModelOptions = {
    thinkingConfig: { thinkingLevel: level, includeThoughts: false },
    // Billing labels let you split Vertex cost per pipeline step in Cloud Billing reports.
    labels: { app: 'diagram-agent', role },
    ...extra,
  };
  return { vertex } as Record<string, any>;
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
    e.inputTokens += lu?.inputTokens ?? lu?.tokens ?? 0;
    e.cachedInputTokens += lu?.inputTokenDetails?.cacheReadTokens ?? 0;
    e.outputTokens += lu?.outputTokens ?? 0;
    e.reasoningTokens += lu?.outputTokenDetails?.reasoningTokens ?? 0;
  }
  totals() {
    return this.usage.reduce((a, u) => ({ calls: a.calls + u.calls, inputTokens: a.inputTokens + u.inputTokens, cachedInputTokens: a.cachedInputTokens + u.cachedInputTokens, outputTokens: a.outputTokens + u.outputTokens, ms: a.ms + u.ms }),
      { calls: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, ms: 0 });
  }
}
