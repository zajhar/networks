// IR ops: the only way an LLM changes an existing diagram (coverage step 3b and user edits).
// RECIPE evidence: ops on the IR failed 0/82 times and are ~8× cheaper than JSON edits (knowledge/30 §6).
// Guardrails live in CODE: every op is applied to the DSL text, re-compiled, and rolled back individually if it adds a
// hard error or REMOVES content (devices, links, flows, panel rows). Coverage ops have no delete op at all
// (free loops "deleted content to raise the score", knowledge/30 §4); edits may delete only via `delete_line`.
import { z } from 'zod';
import { parse } from '../src/concepts/tier-rails/parse';
import { hardLints, lintsOf } from './validate';

const LINK_TYPES = ['--', '==', '~~', '..', '>>', '-w-', '-p-'] as const;
const s = () => z.string().min(1);

// ---- strict, code-side schemas (discriminated union = what the apply function accepts)
export const AddSite = z.object({ op: z.literal('add_site'), id: s(), label: s(), at: z.string().regex(/^\d+\s*,\s*\d+$/), span: z.number().int().min(1).max(4).optional(), kind: z.enum(['site', 'zone', 'plane', 'band']).optional(), tone: z.string().optional(), like: z.string().optional(), rows: z.array(s()).optional() });
export const AddRow = z.object({ op: z.literal('add_row'), site: s(), tier: z.string().regex(/^[A-Za-z][\w-]*$/), items: z.array(s()).min(1).max(7) });
export const AddLink = z.object({ op: z.literal('add_link'), a: s(), b: s(), type: z.enum(LINK_TYPES).default('--'), label: z.string().max(40).optional(), site: z.string().optional() });
export const AddFlow = z.object({ op: z.literal('add_flow'), id: s(), label: s(), tone: z.string().optional(), hops: z.array(s()).min(2).max(14) });
export const AddPanelRow = z.object({ op: z.literal('add_panel_row'), panel: s(), cells: z.array(z.string()).optional(), text: z.string().optional(), ref: z.string().optional(), title: z.string().optional(), columns: z.array(z.string()).optional() })
  .refine(o => (o.cells?.length ?? 0) > 0 || !!o.text, 'add_panel_row needs cells or text');
export const ReplaceLine = z.object({ op: z.literal('replace_line'), match: s(), text: s() });
export const DeleteLine = z.object({ op: z.literal('delete_line'), match: s() });
/** Coverage ops: additive only. There is deliberately no delete op in this union. */
export const IrOpSchema = z.discriminatedUnion('op', [AddSite, AddRow, AddLink, AddFlow, AddPanelRow, ReplaceLine]);
/** Edit ops (user-driven): coverage ops + delete_line. */
export const EditOpSchema = z.discriminatedUnion('op', [AddSite, AddRow, AddLink, AddFlow, AddPanelRow, ReplaceLine, DeleteLine]);
export type IrOp = z.infer<typeof EditOpSchema>;

// ---- LLM-facing schema: Gemini structured output uses an OpenAPI subset WITHOUT unions/records, and rejects schemas
// with too many decoding states (no maxItems / integer bounds here; limits are enforced in code)
// (node_modules/@ai-sdk/google-vertex/docs: "z.union / z.record are known not to work"), so the model fills one flat
// object per op and code narrows it with the strict union above.
const opt = z.string().optional();
export const llmOpsSchema = (ops: readonly string[]) => z.object({
  ops: z.array(z.object({
    // a plain string, not an enum: one bad op must be rejected individually by code, not fail the whole batch parse
    op: z.string().describe(`one of: ${ops.join(', ')}`),
    id: opt, label: opt, at: opt.describe('"col,row"'), span: z.number().optional(), kind: opt, tone: opt, like: opt,
    rows: z.array(z.string()).optional().describe('add_site: "tier: item | item" lines'),
    site: opt, tier: opt, items: z.array(z.string()).optional().describe('add_row: DSL item strings'),
    a: opt, b: opt, type: z.enum(LINK_TYPES).optional(),
    hops: z.array(z.string()).optional(),
    panel: opt, cells: z.array(z.string()).optional(), text: opt, ref: opt, title: opt, columns: z.array(z.string()).optional(),
    match: opt,
  })),
});
/** Max ops applied from one LLM answer (enforced in code: Gemini rejects schemas whose array bounds multiply the
 *  constrained-decoding state space, live 400 "too many states", runs/live/REPORT.md). */
export const MAX_LLM_OPS = 30;
export const COVERAGE_OP_NAMES = ['add_site', 'add_row', 'add_link', 'add_flow', 'add_panel_row', 'replace_line'] as const;
export const EDIT_OP_NAMES = [...COVERAGE_OP_NAMES, 'delete_line'] as const;

// ---------------------------------------------------------------- content measure (no-delete guard)
export function contentCounts(dsl: string) {
  const ir = parse(dsl); let devices = 0;
  for (const st of ir.sites) for (const r of st.rows) for (const it of r.items) devices += it.kind === 'grp' ? (it.children?.length ?? 0) : it.kind === 'pair' ? 2 : 1;
  return { sites: ir.sites.length, devices, links: ir.links.length + ir.meshes.length, flows: ir.flows.length, panelRows: ir.panels.reduce((a, p) => a + p.rows.length + p.items.length, 0) };
}
const lostContent = (a: ReturnType<typeof contentCounts>, b: ReturnType<typeof contentCounts>) =>
  (Object.keys(a) as (keyof typeof a)[]).filter(k => b[k] < a[k]).map(k => `${k} ${a[k]}->${b[k]}`);

// ---------------------------------------------------------------- DSL text editing
const q = (v: string) => `"${v.replace(/"/g, "'")}"`;
const isSiteHdr = (l: string) => /^\s*site\s+\S+/.test(l);
function siteBlock(lines: string[], id: string) {
  const start = lines.findIndex(l => new RegExp(`^\\s*site\\s+${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`).test(l));
  if (start < 0) return undefined;
  for (let i = start + 1; i < lines.length; i++) { if (/^\s*end\s*$/.test(lines[i])) return { start, end: i }; if (isSiteHdr(lines[i])) break; }
  return { start, end: undefined as number | undefined };
}
const lastEnd = (lines: string[]) => { for (let i = lines.length - 1; i >= 0; i--) if (/^\s*end\s*$/.test(lines[i]) || isSiteHdr(lines[i])) return i; return lines.findIndex(l => /^\s*tiers\b/.test(l)); };
const firstOf = (lines: string[], re: RegExp) => { const i = lines.findIndex(l => re.test(l) && !/^\s/.test(l)); return i < 0 ? lines.length : i; };

/** Apply ONE op to DSL text (no checks). Throws with a short reason when the op cannot be placed. */
export function applyOpText(dsl: string, op: IrOp): string {
  const lines = dsl.replace(/\n+$/, '').split('\n');
  const ins = (at: number, ...ls: string[]) => { lines.splice(at, 0, ...ls); };
  switch (op.op) {
    case 'add_site': {
      if (siteBlock(lines, op.id)) throw new Error(`site ${op.id} exists`);
      const hdr = [`site ${op.id} ${q(op.label)} at=${op.at.replace(/\s/g, '')}`, op.span && op.span > 1 ? `span=${op.span}` : '', op.kind ? `kind=${op.kind}` : '', op.tone ? `tone=${op.tone}` : '', op.like ? `like=${op.like}` : ''].filter(Boolean).join(' ');
      ins(lastEnd(lines) + 1, hdr, ...(op.rows ?? []).map(r => `  ${r.trim()}`), 'end'); break;
    }
    case 'add_row': {
      const b = siteBlock(lines, op.site); if (!b) throw new Error(`unknown site ${op.site}`);
      ins(b.end ?? b.start + 1, `  ${op.tier}: ${op.items.map(i => i.trim()).join(' | ')}`); break;
    }
    case 'add_link': {
      const l = `${op.a} ${op.type} ${op.b}${op.label ? ' ' + q(op.label) : ''}`;
      if (op.site) { const b = siteBlock(lines, op.site); if (!b) throw new Error(`unknown site ${op.site}`); ins(b.end ?? b.start + 1, `  ${l}`); }
      else ins(firstOf(lines, /^(flow|panel)\b/), l);
      break;
    }
    case 'add_flow': {
      if (lines.some(l => new RegExp(`^\\s*flow\\s+${op.id}\\b`).test(l))) throw new Error(`flow ${op.id} exists`);
      ins(firstOf(lines, /^panel\b/), `flow ${op.id} ${q(op.label)}${op.tone ? ` tone=${op.tone}` : ''}: ${op.hops.join(' > ')}`); break;
    }
    case 'add_panel_row': {
      const key = op.panel.toLowerCase();
      let h = lines.findIndex(l => { const m = /^\s*panel\s+(\S+)\s*(?:"([^"]*)")?/i.exec(l); return !!m && (m[1].toLowerCase() === key || (m[2] ?? '').toLowerCase() === key); });
      const row = op.cells?.length ? `  row: ${op.cells.map(c => c.replace(/\|/g, '/')).join(' | ')}` : `  - ${q(op.text!)}${op.ref ? ` @${op.ref}` : ''}`;
      if (h < 0) { // create the panel at the end
        const cols = op.columns?.length ? ` table: ${op.columns.join(' | ')}` : '';
        lines.push(`panel ${/^[a-z0-9]+$/.test(key) ? key : 'notes'} ${q(op.title ?? op.panel)}${cols}`, row); break;
      }
      let i = h + 1; while (i < lines.length && /^\s*(row\s*:|-|\*)/i.test(lines[i])) i++;
      ins(i, row); break;
    }
    case 'replace_line': case 'delete_line': {
      const hits = lines.map((l, i) => [l, i] as const).filter(([l]) => l.includes(op.match));
      if (hits.length !== 1) throw new Error(`match "${op.match}" hits ${hits.length} lines (need exactly 1)`);
      const [l, i] = hits[0];
      if (op.op === 'delete_line') lines.splice(i, 1); else lines[i] = (/^\s*/.exec(l)![0]) + op.text.trim();
      break;
    }
  }
  return lines.join('\n') + '\n';
}

export type OpResult = { i: number; op: string; ok: boolean; reason?: string };
export type ApplyResult = { dsl: string; results: OpResult[]; applied: number; rejected: number };

/** Apply ops one by one with per-op rollback. `allowDelete` only for user edits. Unknown / delete ops are REJECTED. */
export async function applyOps(dsl: string, rawOps: unknown[], o: { allowDelete?: boolean } = {}): Promise<ApplyResult> {
  const schema = o.allowDelete ? EditOpSchema : IrOpSchema;
  let cur = dsl; const results: OpResult[] = [];
  let curHard = hardLints(await lintsOf(cur)).map(stripLine); let curCount = contentCounts(cur);
  for (const [i, raw] of rawOps.entries()) {
    const name = String((raw as any)?.op ?? '?');
    const clean = Object.fromEntries(Object.entries(raw as object).filter(([, v]) => v !== undefined && v !== null && v !== ''));
    const p = schema.safeParse(clean);
    if (!p.success) { results.push({ i, op: name, ok: false, reason: /delete/.test(name) && !o.allowDelete ? 'REJECTED: delete ops are not allowed here' : `invalid: ${p.error.issues.map(x => `${x.path.join('.')} ${x.message}`).join('; ')}` }); continue; }
    let next: string;
    try { next = applyOpText(cur, p.data as IrOp); } catch (e: any) { results.push({ i, op: name, ok: false, reason: e.message }); continue; }
    const hard = hardLints(await lintsOf(next)).map(stripLine);
    const added = hard.filter(h => !curHard.includes(h));
    if (added.length) { results.push({ i, op: name, ok: false, reason: `rolled back: ${added.join('; ')}` }); continue; }
    const count = contentCounts(next); const lost = lostContent(curCount, count);
    if (lost.length && !(o.allowDelete && name === 'delete_line')) { results.push({ i, op: name, ok: false, reason: `rolled back: removes content (${lost.join(', ')})` }); continue; }
    cur = next; curHard = hard; curCount = count; results.push({ i, op: name, ok: true });
  }
  return { dsl: cur, results, applied: results.filter(r => r.ok).length, rejected: results.filter(r => !r.ok).length };
}
const stripLine = (l: string) => l.replace(/^L\d+\s+/, '');
