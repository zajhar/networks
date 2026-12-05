// Line-level editing of Tier Rails DSL for the canvas copilot (engine docs). Every edit is a small, deterministic text
// change; the session recompiles the result (with user pins) and rolls the op back if a hard lint or quality gate gets
// worse. The LLM never sees or writes DSL here: tools speak in element ids, and this module maps them to DSL lines.
import { parse, tokenize, type IR, type Item, type SiteDef, type Op } from '../../src/concepts/tier-rails/parse';

/** An error whose message is guidance for the model (returned as a tool result, never thrown to the user). */
export class OpError extends Error {}

export const LINK_OPS: Record<string, Op> = { physical: '--', lag: '==', overlay: '~~', mgmt: '..', replication: '>>', wan: '-w-', peering: '-p-' };
export const OP_KIND: Record<Op, string> = { '--': 'physical', '==': 'lag', '~~': 'overlay', '..': 'mgmt', '>>': 'replication', '-w-': 'wan', '-p-': 'peering' };
const LINK_RE = /^(\s*)(\S+)\s+(-w-|-p-|--|==|~~|\.\.|>>)\s+(\S+)\s*(".*")?\s*$/;
const ROW_RE = /^(\s*)([A-Za-z][\w-]*)\s*:\s*(.*)$/;
const q = (v: string) => `"${v.replace(/"/g, "'")}"`;
const unq = (t: string) => t.replace(/^"/, '').replace(/"$/, '');
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function splitTopLevel(s: string, sep: string): string[] {
  const out: string[] = []; let cur = ''; let inQ = false; let depth = 0;
  for (const ch of s) {
    if (ch === '"') inQ = !inQ; else if (!inQ && ch === '[') depth++; else if (!inQ && ch === ']') depth = Math.max(0, depth - 1);
    if (!inQ && depth === 0 && ch === sep) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out.map(x => x.trim()).filter(Boolean);
}
/** id of one row item token: `pair pe "Label" ...` -> pe; `[g "Label": ...]` -> g */
export function tokenId(tok: string): string {
  const t = tok.trim();
  if (t.startsWith('[')) return (tokenize(t.slice(1).split(':')[0])[0] ?? '').replace(/[^\w-]/g, '');
  const tk = tokenize(t); const kind = (tk[0] ?? '').toLowerCase();
  return ((['dev', 'pair', 'svc'].includes(kind) ? tk[1] : tk[0]) ?? '').replace(/[^\w-]/g, '');
}
const groupParts = (tok: string) => {
  const body = tok.trim().replace(/^\[/, '').replace(/\]\s*$/, '');
  let inQ = false, ci = -1; for (let i = 0; i < body.length; i++) { if (body[i] === '"') inQ = !inQ; else if (!inQ && body[i] === ':') { ci = i; break; } }
  return { head: body.slice(0, ci), kids: body.slice(ci + 1).split(/,(?=\s*(?:dev|pair|svc)\b)/).map(x => x.trim()).filter(Boolean) };
};
const groupToken = (head: string, kids: string[]) => `[${head.trim()}: ${kids.join(', ')}]`;

export type ItemSpec = { kind: 'dev' | 'pair' | 'svc'; id: string; label: string; model?: string; icon?: string; count?: number; emphasis?: boolean; tone?: string; badges?: string[]; sub?: string };
export function itemToken(it: ItemSpec): string {
  const p: string[] = [it.kind, it.id, q(it.label)];
  if (it.model) p.push(it.model);
  if (it.icon) p.push(it.icon); else if (it.kind === 'svc') p.push('service');
  if (it.count && it.count > 1) p.push(`x${it.count}`);
  if (it.emphasis) p.push('!');
  if (it.tone) p.push(`tone=${it.tone}`);
  if (it.badges?.length) p.push(`badge=${q(it.badges.map(b => b.replace(/,/g, ' ')).join(','))}`);
  if (it.sub) p.push(`sub=${q(it.sub)}`);
  return p.join(' ');
}
export const specOf = (it: Item): ItemSpec => ({ kind: it.kind === 'grp' ? 'dev' : it.kind, id: it.id, label: it.label, model: it.model, icon: it.icon, count: it.count, emphasis: it.emphasis, tone: it.tone, badges: it.badges, sub: it.sub });
function rowItemToken(it: Item): string {
  if (it.kind !== 'grp') return itemToken(specOf(it));
  return groupToken(`${it.id} ${q(it.label)}${it.tone ? ` tone=${it.tone}` : ''}${it.cols ? ` cols=${it.cols}` : ''}`, (it.children ?? []).map(c => itemToken(specOf(c))));
}
export function siteHeader(s: Pick<SiteDef, 'id' | 'label' | 'col' | 'row' | 'span' | 'kind' | 'tone' | 'caption' | 'like'>) {
  return [`site ${s.id} ${q(s.label)} at=${s.col},${s.row}`, s.span > 1 ? `span=${s.span}` : '', s.kind && s.kind !== 'site' ? `kind=${s.kind}` : '', s.tone ? `tone=${s.tone}` : '',
    s.caption ? `caption=${q(s.caption)}` : '', s.like ? `like=${s.like}` : ''].filter(Boolean).join(' ');
}

export type IrLink = { id: string; a: string; b: string; op: Op; kind: string; label?: string; line: number; scope?: string; mesh?: boolean; ta?: string; tb?: string };
export type Loc = { site: SiteDef; tier: string; item: Item; grp?: Item; unit: string };

export class Dsl {
  lines: string[];
  constructor(text: string) { this.lines = text.replace(/\r/g, '').replace(/\n+$/, '').split('\n'); }
  text() { return this.lines.join('\n') + '\n'; }
  ir(): IR { return parse(this.text()); }

  // ------------------------------------------------------------ structure lookups
  siteRange(id: string): { start: number; end: number } {
    const start = this.lines.findIndex(l => new RegExp(`^\\s*site\\s+${esc(id)}(\\s|$)`).test(l));
    if (start < 0) throw new OpError(`unknown group ${id}`);
    for (let i = start + 1; i < this.lines.length; i++) { if (/^\s*end\s*$/.test(this.lines[i])) return { start, end: i }; if (/^\s*site\s+\S+/.test(this.lines[i])) { this.lines.splice(i, 0, 'end'); return { start, end: i }; } }
    this.lines.push('end'); return { start, end: this.lines.length - 1 };
  }
  /** every id the engine can resolve: sites, units, pair members, clusters, cluster children */
  ids(ir = this.ir()) {
    const ids = new Map<string, { kind: 'site' | 'dev' | 'pair' | 'svc' | 'member' | 'cluster' | 'child'; site: string; unit: string }>();
    for (const s of ir.sites) {
      ids.set(s.id, { kind: 'site', site: s.id, unit: s.id });
      for (const r of s.rows) for (const it of r.items) {
        const u = `${s.id}.${it.id}`;
        if (it.kind === 'grp') { ids.set(u, { kind: 'cluster', site: s.id, unit: u }); for (const c of it.children ?? []) ids.set(`${s.id}.${c.id}`, { kind: 'child', site: s.id, unit: `${s.id}.${c.id}` }); }
        else { ids.set(u, { kind: it.kind, site: s.id, unit: u }); if (it.kind === 'pair') { ids.set(`${u}.1`, { kind: 'member', site: s.id, unit: u }); ids.set(`${u}.2`, { kind: 'member', site: s.id, unit: u }); } }
      }
    }
    return ids;
  }
  resolve(ref: string, scope?: string, ids = this.ids()) {
    const r = ref.trim();
    if (scope && ids.has(`${scope}.${r}`)) return `${scope}.${r}`;
    return ids.has(r) ? r : undefined;
  }
  links(ir = this.ir()): IrLink[] {
    const ids = this.ids(ir); const out: IrLink[] = []; const seen = new Map<string, number>();
    const add = (l: Omit<IrLink, 'id'>) => {
      const key = l.mesh ? `mesh:${l.scope}:${l.ta}-${l.tb}` : `${l.a}--${l.b}`;
      const rev = l.mesh ? key : `${l.b}--${l.a}`;
      const n = (seen.get(key) ?? 0) + (key !== rev ? seen.get(rev) ?? 0 : 0) + 1; seen.set(key, (seen.get(key) ?? 0) + 1);
      out.push({ ...l, id: n > 1 ? `${key}#${n}` : key });
    };
    for (const l of ir.links) add({ a: this.resolve(l.a, l.scope, ids) ?? l.a, b: this.resolve(l.b, l.scope, ids) ?? l.b, op: l.op, kind: OP_KIND[l.op], label: l.label, line: l.line, scope: l.scope });
    for (const m of ir.meshes) add({ a: `${m.scope}:${m.ta}`, b: `${m.scope}:${m.tb}`, op: m.op, kind: OP_KIND[m.op], label: m.label, line: m.line, scope: m.scope, mesh: true, ta: m.ta, tb: m.tb });
    return out;
  }
  locate(id: string, ir = this.ir()): Loc {
    for (const s of ir.sites) {
      if (!id.startsWith(s.id + '.')) continue;
      const raw = id.slice(s.id.length + 1);
      for (const rest of [raw, raw.replace(/\.[12]$/, '')]) for (const r of s.rows) for (const it of r.items) {
        if (it.id === rest) return { site: s, tier: r.tier, item: it, unit: `${s.id}.${it.id}` };
        for (const c of it.children ?? []) if (c.id === rest) return { site: s, tier: r.tier, item: c, grp: it, unit: `${s.id}.${c.id}` };
      }
    }
    throw new OpError(`unknown node ${id}`);
  }
  /** row line index inside a site block for `tier` (the last one; rows may repeat) or -1 */
  rowLine(site: string, tier: string) {
    const { start, end } = this.siteRange(site); let at = -1;
    for (let i = start + 1; i < end; i++) { const m = ROW_RE.exec(this.lines[i]); if (m && !LINK_RE.test(this.lines[i]) && m[2].toLowerCase() === tier && !/^\s*mesh\b/.test(this.lines[i])) at = i; }
    return at;
  }
  rowLineOf(site: string, itemId: string) {
    const { start, end } = this.siteRange(site);
    for (let i = start + 1; i < end; i++) {
      const m = ROW_RE.exec(this.lines[i]); if (!m || LINK_RE.test(this.lines[i]) || /^\s*mesh\b/.test(this.lines[i])) continue;
      const toks = splitTopLevel(m[3], '|');
      for (const [k, t] of toks.entries()) {
        if (tokenId(t) === itemId) return { line: i, tok: k };
        if (t.trim().startsWith('[')) { const g = groupParts(t); const ci = g.kids.findIndex(c => tokenId(c) === itemId); if (ci >= 0) return { line: i, tok: k, child: ci }; }
      }
    }
    throw new OpError(`node ${site}.${itemId} is not written in the DSL (cloned site?)`);
  }
  private rowParts(i: number) { const m = ROW_RE.exec(this.lines[i])!; return { indent: m[1] || '  ', tier: m[2], toks: splitTopLevel(m[3], '|') }; }
  private setRow(i: number, indent: string, tier: string, toks: string[]) { if (toks.length) this.lines[i] = `${indent}${tier}: ${toks.join(' | ')}`; else this.lines.splice(i, 1); }

  // ------------------------------------------------------------ clones: write out `like=` sites so they can be edited
  materializeAll() {
    for (let guard = 0; guard < 20; guard++) {
      const ir = this.ir(); const s = ir.sites.find(x => x.like && ir.sites.some(y => y.id === x.like)); if (!s) return;
      const src = this.siteRange(s.like!); const own = this.siteRange(s.id);
      const inSrc = (line: number) => line - 1 > src.start && line - 1 < src.end;
      const body: string[] = [];
      for (const r of s.rows) body.push(`  ${r.tier}: ${r.items.map(rowItemToken).join(' | ')}`);
      for (const l of ir.links) if (l.scope === s.id && inSrc(l.line)) body.push(`  ${l.a} ${l.op} ${l.b}${l.label ? ' ' + q(l.label) : ''}`);
      for (const m of ir.meshes) if (m.scope === s.id && inSrc(m.line)) body.push(`  mesh ${m.ta} ${m.op} ${m.tb}${m.label ? ' ' + q(m.label) : ''}`);
      // keep own non-row lines (own links / meshes)
      for (let i = own.start + 1; i < own.end; i++) { const l = this.lines[i]; if (!(ROW_RE.test(l) && !LINK_RE.test(l) && !/^\s*mesh\b/.test(l))) body.push(l); }
      this.lines.splice(own.start, own.end - own.start + 1, siteHeader({ ...s, like: undefined }), ...body, 'end');
    }
  }

  // ------------------------------------------------------------ node edits
  insertItem(site: string, tier: string, token: string, at?: { anchor: string; after: boolean }) {
    if (at) {
      const p = this.rowLineOf(site, at.anchor);
      const r = this.rowParts(p.line);
      if (p.child !== undefined) { const g = groupParts(r.toks[p.tok]); g.kids.splice(p.child + (at.after ? 1 : 0), 0, token); r.toks[p.tok] = groupToken(g.head, g.kids); }
      else r.toks.splice(p.tok + (at.after ? 1 : 0), 0, token);
      this.setRow(p.line, r.indent, r.tier, r.toks); return;
    }
    const i = this.rowLine(site, tier);
    if (i >= 0) { const r = this.rowParts(i); r.toks.push(token); this.setRow(i, r.indent, r.tier, r.toks); return; }
    // new row: keep rows in global tier order inside the block
    const ir = this.ir(); const order = ir.tiers.map(t => t.id); if (!order.includes(tier)) this.addTier(tier);
    const { start, end } = this.siteRange(site); const ti = this.ir().tiers.findIndex(t => t.id === tier);
    let ins = start + 1;
    for (let k = start + 1; k < end; k++) { const m = ROW_RE.exec(this.lines[k]); if (m && !LINK_RE.test(this.lines[k]) && !/^\s*mesh\b/.test(this.lines[k])) { const tk = this.ir().tiers.findIndex(t => t.id === m[2].toLowerCase()); if (tk <= ti) ins = k + 1; } }
    this.lines.splice(ins, 0, `  ${tier}: ${token}`);
  }
  insertIntoCluster(site: string, clusterId: string, token: string) {
    const p = this.rowLineOf(site, clusterId); const r = this.rowParts(p.line);
    const g = groupParts(r.toks[p.tok]); g.kids.push(token); r.toks[p.tok] = groupToken(g.head, g.kids); this.setRow(p.line, r.indent, r.tier, r.toks);
  }
  addTier(tier: string, label = tier) {
    const i = this.lines.findIndex(l => /^\s*tiers\b/.test(l));
    if (i >= 0) this.lines[i] = `${this.lines[i]} ${tier}:${q(label)}`;
    else { const t = this.lines.findIndex(l => /^\s*title\b/.test(l)); this.lines.splice(t + 1, 0, `tiers ext pop edge core spine leaf svc mgmt ${tier}:${q(label)}`); }
  }
  /** remove the token of one item (unit or cluster child); returns the removed token */
  removeItem(site: string, itemId: string): string {
    const p = this.rowLineOf(site, itemId); const r = this.rowParts(p.line); let tok: string;
    if (p.child !== undefined) {
      const g = groupParts(r.toks[p.tok]); tok = g.kids.splice(p.child, 1)[0];
      if (g.kids.length) r.toks[p.tok] = groupToken(g.head, g.kids); else r.toks.splice(p.tok, 1);
    } else tok = r.toks.splice(p.tok, 1)[0];
    this.setRow(p.line, r.indent, r.tier, r.toks);
    return tok;
  }
  /** drop mesh lines whose row became empty (a mesh over a missing row is an engine error) */
  pruneMeshes(): string[] {
    const dead = this.links().filter(l => l.mesh && l.scope && (this.rowLine(l.scope, l.ta!) < 0 || this.rowLine(l.scope, l.tb!) < 0)).sort((a, b) => b.line - a.line);
    for (const l of dead) this.lines.splice(l.line - 1, 1);
    return dead.map(l => `removed mesh ${l.id} (row ${this.rowLine(l.scope!, l.ta!) < 0 ? l.ta : l.tb} is now empty)`);
  }
  replaceItem(site: string, itemId: string, token: string) {
    const p = this.rowLineOf(site, itemId); const r = this.rowParts(p.line);
    if (p.child !== undefined) { const g = groupParts(r.toks[p.tok]); g.kids[p.child] = token; r.toks[p.tok] = groupToken(g.head, g.kids); }
    else r.toks[p.tok] = token;
    this.setRow(p.line, r.indent, r.tier, r.toks);
  }
  setClusterLabel(site: string, clusterId: string, label?: string, tone?: string) {
    const p = this.rowLineOf(site, clusterId); const r = this.rowParts(p.line); const g = groupParts(r.toks[p.tok]);
    const tk = tokenize(g.head); let lbl = tk[1] && tk[1].startsWith('"') ? unq(tk[1]) : clusterId;
    const rest = tk.slice(tk[1]?.startsWith('"') ? 2 : 1).filter(t => !(tone && t.startsWith('tone=')));
    if (label) lbl = label;
    r.toks[p.tok] = groupToken([clusterId, q(lbl), ...rest, tone ? `tone=${tone}` : ''].filter(Boolean).join(' '), g.kids);
    this.setRow(p.line, r.indent, r.tier, r.toks);
  }

  // ------------------------------------------------------------ references (links, flows, risks)
  /** Re-point every reference to `from` (unit, member or child) at `to`; site-local link lines that resolved through the
   *  old site move to the global section with full refs. `to` undefined = delete those links / hops / risk refs. */
  rewriteRefs(from: string, to: string | undefined): string[] {
    const notes: string[] = []; const ids = this.ids();
    const matches = (full?: string) => !!full && (full === from || full.startsWith(from + '.'));
    const mapRef = (full: string) => (to ? to + full.slice(from.length) : undefined);
    let scope: string | undefined; const moveOut: string[] = [];
    for (let i = 0; i < this.lines.length; i++) {
      const l = this.lines[i];
      const sm = /^\s*site\s+(\S+)/.exec(l); if (sm) { scope = sm[1]; continue; }
      if (/^\s*end\s*$/.test(l)) { scope = undefined; continue; }
      const lm = LINK_RE.exec(l);
      if (lm && !/^\s*mesh\b/.test(l)) {
        const fa = this.resolve(lm[2], scope, ids), fb = this.resolve(lm[4], scope, ids);
        if (!matches(fa) && !matches(fb)) continue;
        if (!to) { this.lines.splice(i--, 1); notes.push(`removed link ${fa ?? lm[2]} ${lm[3]} ${fb ?? lm[4]}`); continue; }
        const na = matches(fa) ? mapRef(fa!)! : fa ?? lm[2], nb = matches(fb) ? mapRef(fb!)! : fb ?? lm[4];
        const line = `${na} ${lm[3]} ${nb}${lm[5] ? ' ' + lm[5] : ''}`;
        if (scope) { this.lines.splice(i--, 1); moveOut.push(line); } else this.lines[i] = line;
        continue;
      }
      const fm = /^(\s*flow\b[^:]*:)(.*)$/.exec(l);
      if (fm && !scope) {
        const hops = fm[2].split(/\s*-?>\s*/).map(x => x.trim()).filter(Boolean);
        const next = hops.map(h => (matches(this.resolve(h, undefined, ids)) ? mapRef(this.resolve(h, undefined, ids)!) : h)).filter((h): h is string => !!h);
        if (next.join('>') === hops.join('>')) continue;
        if (next.length < 2) { this.lines.splice(i--, 1); notes.push(`removed flow (${hops.length} hops → ${next.length})`); continue; }
        this.lines[i] = `${fm[1]} ${next.join(' > ')}`; if (!to) notes.push('dropped a flow hop'); continue;
      }
      const rm = /^(\s*[-*]\s*.*?)\s+@([\w.-]+)\s*$/.exec(l);
      if (rm && matches(this.resolve(rm[2], undefined, ids))) { this.lines[i] = to ? `${rm[1]} @${mapRef(rm[2])}` : rm[1]; }
    }
    if (moveOut.length) this.insertGlobal(...moveOut);
    return notes;
  }
  insertGlobal(...ls: string[]) {
    const i = this.lines.findIndex(l => /^(flow|panel)\b/.test(l)); this.lines.splice(i < 0 ? this.lines.length : i, 0, ...ls);
  }
  linkLineIndex(link: IrLink): number { return link.line - 1; }
}
