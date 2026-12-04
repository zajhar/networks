// Company knowledge plumbing: device catalog, design rules, reference-design examples.
// Where each kind of knowledge goes (see agent/KNOWLEDGE.md, evidence in knowledge/30 §3 and knowledge/31 step 0):
//   - system prompt (static, cached):  compact FAMILY table built from the catalog + short design rules
//   - per-request retrieval:            reference-design examples (DSL with PLAN), embedding index
//   - code only (never in the prompt):  full SKU list for fuzzy matching, ports/speeds for validation
//   - NOT an agent lookup tool:         catalog-as-tool tested worse than an injected family table (knowledge/30)
// Directory layout (DIAGRAM_KNOWLEDGE_DIR or `--knowledge <dir>`):
//   catalog.json            DeviceCatalog (zod schema below)
//   rules.md                optional, short design rules (bullets), injected into the system prompt
//   examples/*.txt          optional reference designs in the Tier Rails DSL (with %% PLAN lines), must compile with 0 lints
//   examples/index.json     optional [{file, archetype, keywords[]}]; files without an entry get a derived description
import fs from 'node:fs'; import path from 'node:path';
import { z } from 'zod';
import { compile } from '../src/concepts/tier-rails/index';
import { ARISTA } from '../src/catalog/arista';

// ---------------------------------------------------------------- schemas
export const PortGroupSchema = z.object({
  count: z.number().int().positive().describe('number of ports of this speed (max for modular chassis)'),
  speed: z.string().regex(/^\d+(\.\d+)?(\/\d+(\.\d+)?)*[GMT]$/, 'speed like "400G", "10/25G", "1G"'),
  note: z.string().optional().describe('e.g. "PoE", "uplink", "up to (modular)"'),
});
export const DeviceSchema = z.object({
  sku: z.string().min(2).describe('orderable model / SKU, e.g. "7280R3A"'),
  family: z.string().min(1).describe('product family the table groups by, e.g. "7280R3 fixed"'),
  series: z.string().min(1).describe('series / line, e.g. "R", "X", "campus"'),
  buffer: z.enum(['deep', 'shallow']).optional(),
  roles: z.array(z.string().min(1)).min(1).describe('design roles, e.g. ["spine","leaf","peering-edge"]'),
  ports: z.array(PortGroupSchema).min(1),
  traits: z.array(z.string()).default([]).describe('key traits for selection, short: "VOQ", "MACsec", "Tomahawk5"'),
  whenToChoose: z.string().optional().describe('one line: when an architect picks this'),
  aliases: z.array(z.string()).default([]).describe('other spellings / full order codes, e.g. "DCS-7280CR3A-36S"'),
  icon: z.enum(['router', 'spine', 'leaf', 'switch']).optional(),
});
export const DeviceCatalogSchema = z.object({
  vendor: z.string().min(1),
  version: z.string().optional(),
  sample: z.boolean().optional().describe('true = illustrative data, not authoritative'),
  devices: z.array(DeviceSchema).min(1),
}).superRefine((c, ctx) => {
  const seen = new Map<string, number>();
  c.devices.forEach((d, i) => [d.sku, ...d.aliases].forEach((k, j) => {
    const key = normSku(k);
    if (seen.has(key)) ctx.addIssue({ code: 'custom', path: ['devices', i, j === 0 ? 'sku' : 'aliases'], message: `duplicate SKU/alias "${k}" (also devices[${seen.get(key)}])` });
    else seen.set(key, i);
  }));
});
export const ExampleIndexSchema = z.array(z.object({
  file: z.string().regex(/\.txt$/), archetype: z.string().min(3), keywords: z.array(z.string()).default([]),
}));
export type PortGroup = z.infer<typeof PortGroupSchema>;
export type Device = z.infer<typeof DeviceSchema>;
export type DeviceCatalog = z.infer<typeof DeviceCatalogSchema>;
export type Example = { file: string; archetype: string; keywords: string[]; text: string };
export type KnowledgeIssue = { level: 'error' | 'warn'; file: string; path?: string; message: string };
export type Knowledge = { source: string; catalog: DeviceCatalog; rules: string; examples: Example[]; issues: KnowledgeIssue[] };

export const AGENT_DIR = path.dirname(new URL(import.meta.url).pathname);
export const BUILTIN_EXAMPLES_DIR = path.join(AGENT_DIR, 'prompts/examples');
export const estimateTokens = (s: string) => Math.ceil(s.length / 4); // ≈ chars/4 for English + DSL; good enough for budgeting

// ---------------------------------------------------------------- built-in catalog (the app's mock device DB)
const parsePorts = (s: string): PortGroup[] => {
  const out: PortGroup[] = [];
  for (const m of s.matchAll(/(\d+)(?:\/\d+)?x(\d+(?:\/\d+)?G)(\s*PoE)?/g)) out.push({ count: +m[1], speed: m[2], note: [/up to/.test(s) ? 'up to (modular)' : '', m[3] ? 'PoE' : ''].filter(Boolean).join(', ') || undefined });
  return out.length ? out : [{ count: 1, speed: '1G', note: s }];
};
const SERIES_WHEN: Record<string, string> = {
  R: 'deep buffer: peering, Internet edge, DCI/WAN, storage and incast-heavy leaves',
  X: 'low latency, high radix: spines, compute/GPU leaves, latency-sensitive tiers',
  campus: 'OOB management, campus access',
  wan: 'WAN aggregation',
};
export function builtinCatalog(): DeviceCatalog {
  return {
    vendor: 'Arista', version: 'app mock DB (src/catalog/arista.ts)', sample: true,
    devices: ARISTA.map(d => ({ sku: d.model, family: d.family, series: d.series, buffer: d.buffer, roles: d.roles, ports: parsePorts(d.ports),
      traits: d.notes.split(/,\s*/), whenToChoose: SERIES_WHEN[d.series], aliases: [`DCS-${d.model}`], icon: d.icon })),
  };
}

// ---------------------------------------------------------------- loader + validation
const zIssues = (file: string, err: z.ZodError): KnowledgeIssue[] => err.issues.map(i => ({ level: 'error', file, path: i.path.join('.'), message: i.message }));

/** Validate one reference design: must have %% plan lines and compile with 0 lints. */
export async function checkExample(file: string, text: string): Promise<KnowledgeIssue[]> {
  const out: KnowledgeIssue[] = [];
  if (!/^\s*%%/m.test(text)) out.push({ level: 'error', file, message: 'no %% PLAN lines (examples must show the PLAN, knowledge/30 §3: −0.80 without PLAN)' });
  try {
    const doc = await compile(text);
    const lints = (doc.meta.notes ?? '').split('\n').filter(l => l && !l.startsWith('PLAN:'));
    for (const l of lints) out.push({ level: 'error', file, message: `lint: ${l}` });
  } catch (e: any) { out.push({ level: 'error', file, message: `compile failed: ${e?.message ?? e}` }); }
  return out;
}

function describeExample(file: string, text: string) {
  const title = /^title\s+"([^"]+)"/m.exec(text)?.[1] ?? file.replace(/\.txt$/, '');
  const plan = text.split('\n').filter(l => l.startsWith('%%')).map(l => l.replace(/^%%\s*(PLAN:)?\s*/, '')).join(' ');
  return { archetype: title, keywords: [], plan };
}

export async function loadExamples(dir: string, issues: KnowledgeIssue[]): Promise<Example[]> {
  if (!fs.existsSync(dir)) return [];
  let index: z.infer<typeof ExampleIndexSchema> = [];
  const ip = path.join(dir, 'index.json');
  if (fs.existsSync(ip)) {
    try { const r = ExampleIndexSchema.safeParse(JSON.parse(fs.readFileSync(ip, 'utf8'))); if (r.success) index = r.data; else issues.push(...zIssues(ip, r.error)); }
    catch (e: any) { issues.push({ level: 'error', file: ip, message: `invalid JSON: ${e.message}` }); }
  }
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.txt')).sort();
  for (const e of index) if (!files.includes(e.file)) issues.push({ level: 'error', file: ip, message: `index entry ${e.file} has no file` });
  const out: Example[] = [];
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    issues.push(...await checkExample(path.join(dir, f), text));
    const meta = index.find(e => e.file === f) ?? describeExample(f, text);
    out.push({ file: f, archetype: meta.archetype, keywords: meta.keywords, text });
  }
  return out;
}

/** Load a knowledge directory; with no dir: built-in catalog + built-in examples, no company rules. Never throws on bad
 *  content: every problem becomes an issue with file + field path (callers decide; `knowledge check` exits non-zero). */
export async function loadKnowledge(dir: string | undefined = process.env.DIAGRAM_KNOWLEDGE_DIR): Promise<Knowledge> {
  const issues: KnowledgeIssue[] = [];
  if (!dir) return { source: 'builtin', catalog: builtinCatalog(), rules: '', examples: await loadExamples(BUILTIN_EXAMPLES_DIR, issues), issues };
  const abs = path.resolve(dir);
  if (!fs.existsSync(abs)) return { source: abs, catalog: builtinCatalog(), rules: '', examples: [], issues: [{ level: 'error', file: abs, message: 'knowledge directory not found' }] };
  let catalog = builtinCatalog();
  const cp = path.join(abs, 'catalog.json');
  if (fs.existsSync(cp)) {
    try { const r = DeviceCatalogSchema.safeParse(JSON.parse(fs.readFileSync(cp, 'utf8'))); if (r.success) catalog = r.data; else issues.push(...zIssues(cp, r.error)); }
    catch (e: any) { issues.push({ level: 'error', file: cp, message: `invalid JSON: ${e.message}` }); }
  } else issues.push({ level: 'warn', file: cp, message: 'missing: using the built-in catalog' });
  const rp = path.join(abs, 'rules.md');
  const rules = fs.existsSync(rp) ? fs.readFileSync(rp, 'utf8').replace(/<!--[\s\S]*?-->/g, '').trim() : '';
  if (estimateTokens(rules) > 1500) issues.push({ level: 'warn', file: rp, message: `${estimateTokens(rules)} tokens: keep design rules short (≈≤1.5k); long rule lists dilute the prompt (knowledge/30 §3: v3 rules ≈ −0.45)` });
  const exDir = path.join(abs, 'examples');
  const examples = fs.existsSync(exDir) ? await loadExamples(exDir, issues) : await loadExamples(BUILTIN_EXAMPLES_DIR, []);
  return { source: abs, catalog, rules, examples, issues };
}

// ---------------------------------------------------------------- family table (prompt) + SKU matcher (code)
const portStr = (ps: PortGroup[]) => ps.map(p => `${p.note?.includes('up to') ? '≤' : ''}${p.count}x${p.speed}${p.note?.includes('PoE') ? ' PoE' : ''}`).join(' + ');

/** Compact family-selection table for the system prompt: one row per family, SKUs listed with port summary.
 *  Not the full SKU database: ports/aliases/order codes stay in code for matching and validation. */
export function buildFamilyTable(catalog: DeviceCatalog) {
  const fams = new Map<string, Device[]>();
  for (const d of catalog.devices) { if (!fams.has(d.family)) fams.set(d.family, []); fams.get(d.family)!.push(d); }
  const esc = (s: string) => s.replace(/\|/g, '/');
  const rows = [...fams.entries()].map(([fam, ds]) => {
    const d0 = ds[0]; const roles = [...new Set(ds.flatMap(d => d.roles))].join(', ');
    const traits = [...new Set(ds.flatMap(d => d.traits))].slice(0, 5).join(', ');
    return `| ${esc(fam)} | ${esc(d0.series)}${d0.buffer ? ` / ${d0.buffer} buffer` : ''} | ${esc(roles)} | ${esc(traits)} | ${esc(d0.whenToChoose ?? '')} | ${ds.map(d => `${d.sku} (${portStr(d.ports)})`).join('; ')} |`;
  });
  return [
    `## ${catalog.vendor} device families (use these SKUs)`,
    'Choose the family by role and traits, then write one of its SKUs as MODEL. Do not invent SKUs.',
    '',
    '| Family | Series | Roles | Key traits | Choose when | SKUs (ports) |',
    '|---|---|---|---|---|---|',
    ...rows,
  ].join('\n');
}

export const normSku = (s: string) => s.toUpperCase().replace(/^DCS-/, '').replace(/[^0-9A-Z]/g, '');
const lev = (a: string, b: string) => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
};
export type SkuMatch = { device: Device; how: 'exact' | 'alias' | 'prefix' | 'fuzzy' };
/** Fuzzy SKU match against the FULL catalog (exact > alias > longest prefix > edit distance ≤ 1). */
export function matchSku(raw: string, catalog: DeviceCatalog): SkuMatch | undefined {
  const t = normSku(raw); if (t.length < 3) return undefined;
  const exact = catalog.devices.find(d => normSku(d.sku) === t); if (exact) return { device: exact, how: 'exact' };
  const alias = catalog.devices.find(d => d.aliases.some(a => normSku(a) === t)); if (alias) return { device: alias, how: 'alias' };
  const pre = catalog.devices.filter(d => t.startsWith(normSku(d.sku))).sort((a, b) => b.sku.length - a.sku.length)[0];
  if (pre) return { device: pre, how: 'prefix' };
  const near = catalog.devices.map(d => ({ d, s: lev(normSku(d.sku), t) })).sort((a, b) => a.s - b.s)[0];
  return near && near.s <= 1 ? { device: near.d, how: 'fuzzy' } : undefined;
}
