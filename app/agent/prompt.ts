// Step 0: context assembly (code, ~0 ms + one embedding call).
//   - static, cacheable system prompt: A-dsl3 grammar + rules + worked example + PLAN/R1..Rn contract, with the device
//     FAMILY table generated from the knowledge catalog and optional company rules. Identical bytes for every request, so
//     Vertex implicit caching can serve it from cache (put nothing request-specific in it).
//   - per-request archetype example: embeddings (cosine vs example vectors) with keyword fallback when no embedding model
//     / no credentials. RECIPE step 0: +0.27 when the archetype matches; a WRONG archetype hurts -> `minScore` gate.
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import { cosineSimilarity, embed, embedMany, type EmbeddingModel } from 'ai';
import { AGENT_DIR, buildFamilyTable, estimateTokens, type Example, type Knowledge } from './knowledge';
import { embedOptions, type RunContext } from './model';

export const PROMPTS_DIR = path.join(AGENT_DIR, 'prompts');
export const readPrompt = (name: string) => fs.readFileSync(path.join(PROMPTS_DIR, name), 'utf8').replace(/^<!--[\s\S]*?-->\s*/, '');

export function buildSystemPrompt(k: Knowledge) {
  const rules = k.rules ? `## Company design rules (follow them)\n${k.rules.trim()}\n\n` : '';
  return readPrompt('system.md').replace('{{FAMILY_TABLE}}', buildFamilyTable(k.catalog)).replace('{{COMPANY_RULES}}', rules);
}
export const promptStats = (system: string) => ({ systemChars: system.length, systemTokens: estimateTokens(system) });

// ---------------------------------------------------------------- retrieval
export type Retrieved = { example?: Example; score: number; method: 'embedding' | 'keyword' | 'none'; ranking: { file: string; score: number }[] };

/** What gets embedded for an example: archetype + keywords + its PLAN lines (not the DSL body). */
export const exampleDoc = (e: Example) => [e.archetype, e.keywords.join(', '), ...e.text.split('\n').filter(l => l.startsWith('%%')).map(l => l.replace(/^%%\s*(PLAN:)?\s*/, ''))].join('\n');
const hash = (s: string) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
type EmbIndex = { model: string; items: { file: string; hash: string; vector: number[] }[] };
const memo = new Map<string, number[]>(); // model|hash -> vector (process-lifetime cache)

/** Example vectors: in-memory cache, then the on-disk index written by `cli knowledge build`, then embedMany for the rest. */
export async function exampleVectors(examples: Example[], model: EmbeddingModel, ctx?: RunContext, indexFile?: string) {
  const mid = typeof model === 'string' ? model : model.modelId;
  const disk: EmbIndex | undefined = indexFile && fs.existsSync(indexFile) ? JSON.parse(fs.readFileSync(indexFile, 'utf8')) : undefined;
  const docs = examples.map(e => ({ e, doc: exampleDoc(e) })).map(x => ({ ...x, h: hash(x.doc) }));
  for (const d of docs) { const hit = disk?.model === mid ? disk.items.find(i => i.file === d.e.file && i.hash === d.h) : undefined; if (hit) memo.set(`${mid}|${d.h}`, hit.vector); }
  const missing = docs.filter(d => !memo.has(`${mid}|${d.h}`));
  if (missing.length) {
    const t0 = Date.now();
    const r = await embedMany({ model, values: missing.map(d => d.doc), providerOptions: embedOptions('RETRIEVAL_DOCUMENT'), ...(ctx?.telemetry('retrieve.index') ?? {}) });
    ctx?.record('retrieve', model, { tokens: r.usage?.tokens }, Date.now() - t0);
    missing.forEach((d, i) => memo.set(`${mid}|${d.h}`, r.embeddings[i]));
  }
  return { model: mid, items: docs.map(d => ({ file: d.e.file, hash: d.h, vector: memo.get(`${mid}|${d.h}`)! })) } as EmbIndex;
}

export function keywordRank(prompt: string, examples: Example[]) {
  const p = ` ${prompt.toLowerCase().replace(/[^a-z0-9+/.-]+/g, ' ')} `;
  return examples.map(e => ({ file: e.file, score: e.keywords.filter(k => p.includes(` ${k.toLowerCase()} `) || p.includes(` ${k.toLowerCase()}s `)).length }))
    .sort((a, b) => b.score - a.score);
}

export type RetrieveOpts = { embedModel?: EmbeddingModel; minScore?: number; minMargin?: number; minKeywordHits?: number; indexFile?: string; ctx?: RunContext };
/** Most similar archetype example (or none if nothing is similar enough: a wrong example hurts, knowledge/30 §3). */
export async function retrieveExample(prompt: string, examples: Example[], o: RetrieveOpts = {}): Promise<Retrieved> {
  if (!examples.length) return { score: 0, method: 'none', ranking: [] };
  if (o.embedModel) {
    try {
      const idx = await exampleVectors(examples, o.embedModel, o.ctx, o.indexFile);
      const t0 = Date.now();
      const q = await embed({ model: o.embedModel, value: prompt, providerOptions: embedOptions('RETRIEVAL_QUERY'), ...(o.ctx?.telemetry('retrieve.query') ?? {}) });
      o.ctx?.record('retrieve', o.embedModel, { tokens: q.usage?.tokens }, Date.now() - t0);
      const ranking = idx.items.map(i => ({ file: i.file, score: Math.round(cosineSimilarity(q.embedding, i.vector) * 1000) / 1000 })).sort((a, b) => b.score - a.score);
      const best = ranking[0]; const margin = best.score - (ranking[1]?.score ?? 0);
      // Live (gemini-embedding-001, P1): all 5 archetypes scored 0.736-0.753 with a tie at the top, so an absolute
      // threshold says nothing. Require a clear winner; otherwise fall through to the keyword ranking below.
      if (best.score >= (o.minScore ?? 0.5) && margin >= (o.minMargin ?? 0.02)) {
        o.ctx?.log('retrieve', `embedding: best ${best.file} ${best.score} (margin ${margin.toFixed(3)})`, ranking);
        return { example: examples.find(e => e.file === best.file), score: best.score, method: 'embedding', ranking };
      }
      o.ctx?.log('retrieve', `embedding: no clear winner (best ${best.file} ${best.score}, margin ${margin.toFixed(3)}): keyword fallback`, ranking);
    } catch (e: any) {
      o.ctx?.log('retrieve', `embedding failed, keyword fallback: ${e?.message ?? e}`, undefined, 'warn');
    }
  }
  const ranking = keywordRank(prompt, examples); const best = ranking[0]; const ok = best.score >= (o.minKeywordHits ?? 2);
  o.ctx?.log('retrieve', `keyword: best ${best.file} ${best.score} hits${ok ? '' : ' (too few, no example)'}`);
  return { example: ok ? examples.find(e => e.file === best.file) : undefined, score: best.score, method: 'keyword', ranking };
}

/** The per-request user message: retrieved archetype example (as a second example) + the user's request.
 *  Kept OUT of the system prompt so the system prefix stays byte-identical (cacheable). */
export function buildUserMessage(prompt: string, r: Retrieved, brief?: string) {
  const ex = r.example ? `## Second example (closest archetype: ${r.example.archetype}) — reuse its structure only where it fits\n\`\`\`\n${r.example.text.trim()}\n\`\`\`\n\n` : '';
  const notes = brief ? `## Architect's design notes (context for your decisions, NOT a list of things to draw: draw what the user request needs)\n${brief.trim()}\n\n` : '';
  return `${ex}${notes}## User request\n${prompt.trim()}\n\nWrite the requirement checklist (%% R1..), the %% PLAN lines, then the DSL.`;
}
