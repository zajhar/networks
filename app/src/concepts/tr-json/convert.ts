// Structured diagram object (JSON / YAML) -> tier-rails DSL text. Lenient: coerces shapes, reports problems, never throws.
// The object mirrors the rails DSL 1:1 (see tr-json/PROMPT.md for the schema).
import type { AppDiagram } from '../../harness/types';
import { compile as railsCompile } from '../tier-rails/index';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const OP_BY_KIND: Record<string, string> = {
  physical: '--', phys: '--', link: '--', lag: '==', bundle: '==', overlay: '~~', evpn: '~~', mgmt: '..', management: '..',
  telemetry: '..', replication: '>>', storage: '>>', wan: '-w-', dci: '-w-', backbone: '-w-', peering: '-p-', transit: '-p-',
};
const OPS = ['--', '==', '~~', '..', '>>', '-w-', '-p-'];
export const linkOp = (k: unknown, notes: string[], where: string): string => {
  const s = String(k ?? 'physical').trim().toLowerCase();
  if (OPS.includes(s)) return s;
  const op = OP_BY_KIND[s];
  if (!op) notes.push(`FMT BAD_LINK_KIND "${s}" at ${where}, using physical`);
  return op ?? '--';
};

// quoting helpers: the DSL uses "..." strings; inner quotes become apostrophes
export const q = (s: unknown) => `"${String(s ?? '').replace(/["“”]/g, "'").replace(/\s+/g, ' ').trim()}"`;
export const ident = (s: unknown) => String(s ?? '').trim().replace(/[^\w.-]/g, '_');
const cell = (s: unknown) => String(s ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
const arr = (v: unknown): Any[] => (Array.isArray(v) ? v : v == null ? [] : [v]);
const str = (v: unknown) => (v == null ? '' : String(v));

function attrs(it: Any): string[] {
  const a: Any = { ...(typeof it.attrs === 'object' && it.attrs ? it.attrs : {}), ...it };
  const out: string[] = [];
  if (a.model != null && str(a.model).trim()) out.push(`model=${q(a.model)}`);
  if (a.icon) out.push(`icon=${ident(a.icon)}`);
  const n = Number(a.count);
  if (a.count != null && Number.isFinite(n) && n > 1) out.push(`x${Math.round(n)}`);
  if (a.emphasis === true || a.emphasis === 'true') out.push('!');
  if (a.tone) out.push(`tone=${ident(a.tone)}`);
  const badges = Array.isArray(a.badges) ? a.badges : a.badges ? String(a.badges).split(',') : a.badge ? String(a.badge).split(',') : [];
  if (badges.length) out.push(`badge=${q(badges.map((b: unknown) => str(b).replace(/,/g, ' ').trim()).filter(Boolean).join(','))}`);
  if (a.sub) out.push(`sub=${q(a.sub)}`);
  if (a.cols != null && Number(a.cols) > 0) out.push(`cols=${Math.round(Number(a.cols))}`);
  return out;
}

function item(it: Any, notes: string[], where: string, inGroup = false): string | undefined {
  if (typeof it === 'string') { notes.push(`FMT ITEM_STRING at ${where} passed through as DSL: ${it.slice(0, 40)}`); return it; }
  if (!it || typeof it !== 'object') { notes.push(`FMT BAD_ITEM at ${where}`); return undefined; }
  let kind = str(it.kind ?? it.type).toLowerCase();
  if (['grp', 'group', 'vrf', 'zone'].includes(kind) || (!kind && Array.isArray(it.items))) kind = 'group';
  if (!['dev', 'pair', 'svc', 'group'].includes(kind)) {
    const guess = it.model ? 'dev' : 'svc';
    notes.push(`FMT ITEM_KIND "${kind}" at ${where} (${str(it.id)}), treated as ${guess}`); kind = guess;
  }
  const id = ident(it.id) || `i${Math.random().toString(36).slice(2, 6)}`;
  if (!it.id) notes.push(`FMT ITEM_ID missing at ${where}, generated ${id}`);
  const label = q(it.label ?? it.id);
  if (kind === 'group') {
    if (inGroup) { notes.push(`FMT NESTED_GROUP ${id} at ${where} flattened`); }
    const kids = arr(it.items ?? it.children).map((c, i) => item(c, notes, `${where}.${id}[${i}]`, true)).filter(Boolean);
    if (!kids.length) { notes.push(`FMT EMPTY_GROUP ${id} at ${where}`); return undefined; }
    const ga = attrs({ tone: it.tone, cols: it.cols });
    return `[${id} ${label}${ga.length ? ' ' + ga.join(' ') : ''}: ${kids.join(', ')}]`;
  }
  return [kind, id, label, ...attrs(it)].join(' ');
}

function link(l: Any, notes: string[], where: string): string | undefined {
  if (typeof l === 'string') return l; // already DSL
  if (!l || typeof l !== 'object') { notes.push(`FMT BAD_LINK at ${where}`); return undefined; }
  const a = l.a ?? l.from ?? l.source, b = l.b ?? l.to ?? l.target;
  if (!a || !b) { notes.push(`FMT LINK_ENDS missing at ${where}`); return undefined; }
  const op = linkOp(l.kind ?? l.type ?? l.op, notes, where);
  const lab = l.label ? ` ${q(l.label)}` : '';
  return `${l.mesh === true || l.mesh === 'true' ? 'mesh ' : ''}${ident(a)} ${op} ${ident(b)}${lab}`;
}

function at(v: unknown): [number, number] | undefined {
  if (Array.isArray(v) && v.length >= 2) return [Number(v[0]) || 0, Number(v[1]) || 0];
  if (typeof v === 'string') { const m = v.match(/(\d+)\s*,\s*(\d+)/); if (m) return [+m[1], +m[2]]; }
  if (v && typeof v === 'object') { const o = v as Any; if (o.col != null || o.row != null) return [Number(o.col) || 0, Number(o.row) || 0]; }
  return undefined;
}

// rows: [{tier, items}] (canonical) or { tier: [items] } (tolerated)
function rowsOf(s: Any): { tier: string; items: Any[] }[] {
  const r = s.rows ?? s.tiers;
  if (Array.isArray(r)) return r.map((x: Any) => ({ tier: str(x?.tier ?? x?.id), items: arr(x?.items) }));
  if (r && typeof r === 'object') return Object.entries(r).map(([tier, items]) => ({ tier, items: arr(items) }));
  return [];
}

export function toRails(doc: unknown, notes: string[]): string {
  const d: Any = doc && typeof doc === 'object' ? (Array.isArray(doc) ? doc[0] ?? {} : doc) : {};
  const out: string[] = [];
  for (const p of arr(d.plan)) out.push(`%% ${str(p).replace(/\n/g, ' ')}`);
  if (!arr(d.plan).length) notes.push('FMT NO_PLAN');
  out.push(`title ${q(d.title ?? 'Network diagram')}${d.sub ? ` sub=${q(d.sub)}` : ''}`);
  const tiers = Array.isArray(d.tiers)
    ? d.tiers.map((t: Any) => (typeof t === 'string' ? { id: t, label: t } : { id: t?.id, label: t?.label ?? t?.id }))
    : d.tiers && typeof d.tiers === 'object' ? Object.entries(d.tiers).map(([id, label]) => ({ id, label })) : [];
  if (tiers.length) out.push(`tiers ${tiers.map((t: Any) => `${ident(t.id).toLowerCase()}:${q(t.label)}`).join(' ')}`);
  arr(d.sites).forEach((s: Any, si: number) => {
    if (!s || typeof s !== 'object') { notes.push(`FMT BAD_SITE sites[${si}]`); return; }
    const id = ident(s.id) || `site${si}`;
    const head = [`site ${id} ${q(s.label ?? id)}`];
    const p = at(s.at ?? (s.col != null ? [s.col, s.row] : undefined));
    if (p) head.push(`at=${p[0]},${p[1]}`); else notes.push(`FMT NO_AT site ${id}`);
    if (s.span != null && Number(s.span) > 1) head.push(`span=${Math.round(Number(s.span))}`);
    if (s.kind) head.push(`kind=${ident(s.kind)}`);
    if (s.tone) head.push(`tone=${ident(s.tone)}`);
    if (s.like) head.push(`like=${ident(s.like)}`);
    out.push(head.join(' '));
    for (const r of rowsOf(s)) {
      if (!r.tier) { notes.push(`FMT ROW_NO_TIER in site ${id}`); continue; }
      const items = r.items.map((it, i) => item(it, notes, `${id}.${r.tier}[${i}]`)).filter(Boolean);
      if (items.length) out.push(`  ${ident(r.tier).toLowerCase()}: ${items.join(' | ')}`);
    }
    for (const [i, l] of arr(s.links).entries()) { const x = link(l, notes, `${id}.links[${i}]`); if (x) out.push(`  ${x}`); }
    for (const [i, m] of arr(s.meshes ?? s.mesh).entries()) { const x = link({ ...m, mesh: true }, notes, `${id}.meshes[${i}]`); if (x) out.push(`  ${x}`); }
    out.push('end');
  });
  for (const [i, l] of arr(d.links).entries()) { const x = link(l, notes, `links[${i}]`); if (x) out.push(x); }
  for (const [i, f] of arr(d.flows).entries()) {
    if (!f || typeof f !== 'object') { notes.push(`FMT BAD_FLOW flows[${i}]`); continue; }
    const hops = Array.isArray(f.hops) ? f.hops.map(ident) : str(f.hops).split(/\s*-?>\s*/).map(ident);
    if (hops.filter(Boolean).length < 2) { notes.push(`FMT FLOW_SHORT ${str(f.id)}`); continue; }
    out.push(`flow ${ident(f.id) || `f${i}`} ${q(f.label ?? f.id)}${f.tone ? ` tone=${ident(f.tone)}` : ''}: ${hops.filter(Boolean).join(' > ')}`);
  }
  for (const [i, p] of arr(d.panels).entries()) {
    if (!p || typeof p !== 'object') { notes.push(`FMT BAD_PANEL panels[${i}]`); continue; }
    const kind = ident(p.kind ?? 'notes').toLowerCase();
    const cols = arr(p.columns).map(cell);
    out.push(`panel ${kind} ${q(p.title ?? kind)}${cols.length ? ` table: ${cols.join(' | ')}` : ''}`);
    for (const r of arr(p.rows)) out.push(`  row: ${(Array.isArray(r) ? r : typeof r === 'object' && r ? Object.values(r) : [r]).map(cell).join(' | ')}`);
    for (const it of arr(p.items)) {
      const text = typeof it === 'object' && it ? it.text : it; const ref = typeof it === 'object' && it ? it.ref : undefined;
      out.push(`  - ${q(text)}${ref ? ` @${ident(str(ref).replace(/^@/, ''))}` : ''}`);
    }
  }
  return out.join('\n') + '\n';
}

// Compile DSL text produced by a format adapter; merge format notes; never throw.
export async function compileVia(concept: string, dsl: string, notes: string[]): Promise<AppDiagram> {
  try {
    const doc = await railsCompile(dsl);
    const all = [...notes, ...(doc.meta.notes ? [doc.meta.notes] : [])].join('\n');
    return { ...doc, meta: { ...doc.meta, concept, notes: all || undefined } };
  } catch (e) {
    notes.push(`FMT COMPILE_ERROR ${(e as Error).message}`);
    return { meta: { title: 'Compile error', concept, prompt: '', notes: notes.join('\n') }, nodes: [], edges: [] };
  }
}

// Strip ``` fences / leading prose: keep the text between the first opening and last closing char.
export function stripFences(src: string): string {
  const m = src.match(/```[\w-]*\s*\n([\s\S]*?)```/);
  return (m ? m[1] : src).replace(/^﻿/, '');
}
