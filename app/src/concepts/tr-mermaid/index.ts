// Concept "tr-mermaid": rails semantics written as a Mermaid flowchart -> rails DSL -> tier-rails engine.
// Conventions (see PROMPT.md): top-level subgraph = site, nested `site__tier` subgraph = tier row, subgraph inside a tier = group,
// node ids `site_local`, `:::dev|pair|svc` classes, attributes in trailing `%%` comments using rails attr tokens,
// link style -> kind (--- physical, === lag, -.- overlay) overridable by a trailing `%% wan|peering|mgmt|replication|…`,
// a link between two tier subgraphs of one site = full mesh, title/tiers/flow/panel as `%%` directive lines.
import type { AppDiagram } from '../../harness/types';
import { compileVia, linkOp, q, stripFences } from '../tr-json/convert';

type Kind = 'dev' | 'pair' | 'svc';
type MNode = { mid: string; site: string; local: string; label: string; attrs: string[]; kind?: Kind; isGroup?: boolean; children?: MNode[]; line: number };
type Row = { tier: string; items: MNode[] };
type MSite = { id: string; label: string; attrs: string[]; rows: Row[]; links: string[]; line: number };
type Ctx = { type: 'site' | 'tier' | 'group' | 'skip'; site?: MSite; row?: Row; group?: MNode };

const KINDS: Kind[] = ['dev', 'pair', 'svc'];
const MODEL_RE = /^(DCS-)?\d{3,4}[A-Z0-9-]*$/i;
const LINK_WORDS = new Set(['physical', 'phys', 'link', 'lag', 'bundle', 'overlay', 'evpn', 'mgmt', 'management', 'telemetry', 'replication', 'storage', 'wan', 'dci', 'backbone', 'peering', 'transit']);

// split "stmt %% comment" at the first %% outside quotes
function splitComment(s: string): [string, string] {
  let qd = false;
  for (let i = 0; i < s.length - 1; i++) { if (s[i] === '"') qd = !qd; else if (!qd && s[i] === '%' && s[i + 1] === '%') return [s.slice(0, i).trim(), s.slice(i + 2).trim()]; }
  return [s.trim(), ''];
}
function tokens(s: string): string[] {
  const out: string[] = []; let cur = ''; let qd = false;
  for (const ch of s) { if (ch === '"') { qd = !qd; cur += ch; continue; } if (!qd && /\s/.test(ch)) { if (cur) out.push(cur); cur = ''; continue; } cur += ch; }
  if (cur) out.push(cur);
  return out;
}
const normAttrs = (c: string) => c.replace(/\bat\s*=\s*\(?\s*(\d+)\s*,\s*(\d+)(?:\s*\))?/i, 'at=$1,$2').replace(/\s*=\s*/g, '=');
const cleanLabel = (s: string) => s.replace(/<\/?(b|i|strong|em|small|span)[^>]*>/gi, '').replace(/&amp;/g, '&').replace(/#quot;/g, "'").trim();

// endpoint: id [shape] [:::class]
const ID_RE = /^[A-Za-z_][\w]*(?:-(?![-.>])[\w]+)*(?:\.[12](?!\w))?/;
function readShape(s: string): { label?: string; rest: string } {
  const open = s.match(/^(\(\(\(|\[\[|\[\(|\(\[|\(\(|\{\{|\[\/|\[\\|\[|\(|\{|>)/);
  if (!open) return { rest: s };
  let r = s.slice(open[0].length).trimStart(); let label: string;
  if (r.startsWith('"')) { const e = r.indexOf('"', 1); label = r.slice(1, e < 0 ? undefined : e); r = e < 0 ? '' : r.slice(e + 1); }
  else { const e = r.search(/[\/\\]?[\])}]/); label = r.slice(0, e < 0 ? undefined : e); r = e < 0 ? '' : r.slice(e); }
  r = r.replace(/^\s*[\/\\]?[\])}]+/, '');
  return { label: label.trim(), rest: r };
}
type End = { id: string; label?: string; cls?: string };
function readEnds(s: string): { ends: End[]; rest: string } | undefined {
  const ends: End[] = []; let r = s;
  for (;;) {
    r = r.trimStart(); const m = r.match(ID_RE); if (!m) return ends.length ? { ends, rest: r } : undefined;
    r = r.slice(m[0].length); const sh = readShape(r); r = sh.rest;
    const c = r.match(/^:::([\w-]+)/); if (c) r = r.slice(c[0].length);
    ends.push({ id: m[0], label: sh.label, cls: c?.[1] });
    const amp = r.match(/^\s*&\s*/); if (!amp) return { ends, rest: r };
    r = r.slice(amp[0].length);
  }
}
// connector with optional label; returns style + label
function readConn(s: string): { style: 'physical' | 'lag' | 'overlay' | 'none'; label?: string; rest: string } | undefined {
  const r = s.trimStart();
  const A = r.match(/^<?(--|==|-\.)\s*(?:"([^"]*)"|([^"\-=.>|\s][^"]*?))\s*(-{2,}[>ox]?|={2,}[>ox]?|\.-+[>ox]?)/);
  const B = !A && r.match(/^<?(-{2,}[->ox]?|={2,}[=>ox]?|-\.+-[>ox]?|~~~)\s*(?:\|\s*"?([^|"]*)"?\s*\|)?/);
  const m = A || B; if (!m) return undefined;
  const sym = m[1]; const style = sym === '~~~' ? 'none' : sym.includes('=') ? 'lag' : sym.includes('.') ? 'overlay' : 'physical';
  const label = A ? (A[2] ?? A[3])?.trim() : (B as RegExpMatchArray)[2]?.trim();
  return { style, label: label || undefined, rest: r.slice(m[0].length) };
}

export function toDsl(src: string, notes: string[] = []): string {
  const lines = stripFences(src).replace(/[“”]/g, '"').replace(/\r/g, '').split('\n');
  const plan: string[] = []; let title = ''; let sub = ''; let tiersLine = '';
  const sites: MSite[] = []; const reg = new Map<string, MNode>(); const subIds = new Map<string, { site: MSite; tier?: string }>();
  const stack: Ctx[] = []; const globalLinks: { a: string; b: string; op: string; label?: string; line: number }[] = [];
  const directives: { kind: 'flow' | 'panel' | 'pline'; text: string; line: number }[] = [];
  const classKinds = new Map<string, Kind>(); const floating: MNode[] = [];
  let seenHeader = false; let seenSubgraph = false; let inPanel = false;
  let lastEl: { attrs: string[]; isLink?: { kind: string[] } } | undefined; let lastHadComment = true;
  const declaredTiers = new Set<string>(); const tierLabels = new Map<string, string>();

  // front matter title
  let start = 0;
  if (lines.findIndex(l => l.trim()) >= 0 && lines[lines.findIndex(l => l.trim())].trim() === '---') {
    const s0 = lines.findIndex(l => l.trim()); const e = lines.findIndex((l, i) => i > s0 && l.trim() === '---');
    if (e > 0) { for (const l of lines.slice(s0 + 1, e)) { const m = l.match(/^\s*title\s*:\s*(.*)$/); if (m) title = m[1].replace(/^["']|["']$/g, ''); } start = e + 1; }
  }
  // pre-scan tiers so subgraph classification can use them
  for (const l of lines) { const m = l.trim().match(/^%%\s*tiers\s*:?\s+(.*)$/i); if (m) for (const t of tokens(m[1])) declaredTiers.add(t.split(':')[0].toLowerCase()); }

  const top = () => stack[stack.length - 1];
  const curSite = () => [...stack].reverse().find(c => c.site)?.site;
  const localOf = (site: MSite, mid: string) => (mid.startsWith(site.id + '_') && mid.length > site.id.length + 1 ? mid.slice(site.id.length + 1).replace(/^_/, '') : mid);
  const rowFor = (site: MSite, tier: string) => { let r = site.rows.find(x => x.tier === tier); if (!r) { r = { tier, items: [] }; site.rows.push(r); } return r; };
  const fallbackTier = () => (declaredTiers.has('svc') ? 'svc' : [...declaredTiers].pop() ?? 'svc');

  const define = (e: End, ln: number, comment: string): MNode | undefined => {
    let n = reg.get(e.id);
    if (n) { if (e.cls && KINDS.includes(e.cls as Kind)) n.kind = e.cls as Kind; return n; }
    const site = curSite(); const t = top();
    n = { mid: e.id, site: site?.id ?? '', local: site ? localOf(site, e.id) : e.id, label: e.id, attrs: [], line: ln };
    if (e.cls && KINDS.includes(e.cls as Kind)) n.kind = e.cls as Kind;
    const parts = (e.label ?? '').split(/<br\s*\/?>|\\n/i).map(cleanLabel).filter(Boolean);
    if (parts.length) n.label = parts[0];
    for (const tk of tokens(normAttrs(comment))) {
      const low = tk.toLowerCase();
      if (KINDS.includes(low as Kind)) n.kind = low as Kind; else n.attrs.push(tk);
    }
    const hasModel = () => n!.attrs.some(a => MODEL_RE.test(a) || /^model=/i.test(a));
    for (const p of parts.slice(1)) { if (MODEL_RE.test(p) && !hasModel()) n.attrs.push(p); else if (!n.attrs.some(a => /^sub=/.test(a))) n.attrs.push(`sub=${q(p)}`); }
    reg.set(e.id, n);
    if (site && site.rows.some(r => r.items.some(i => i.local === n!.local))) notes.push(`FMT DUP_LOCAL_ID L${ln} ${e.id} -> ${n.local} already used in ${site.id}`);
    if (t?.type === 'group' && t.group) t.group.children!.push(n);
    else if (t?.type === 'tier' && t.row) t.row.items.push(n);
    else if (t?.type === 'site' && t.site) { notes.push(`FMT NODE_OUTSIDE_TIER L${ln} ${e.id} put in tier ${fallbackTier()}`); rowFor(t.site, fallbackTier()).items.push(n); }
    else { floating.push(n); }
    return n;
  };

  for (let li = start; li < lines.length; li++) {
    const ln = li + 1; const line = lines[li].trim();
    if (!line) continue;
    if (line.startsWith('%%{')) continue;
    if (line.startsWith('%%')) {
      const c = line.replace(/^%%\s*/, '');
      if (inPanel && (/^row\s*:/i.test(c) || /^[-*]\s/.test(c))) { directives.push({ kind: 'pline', text: c, line: ln }); continue; }
      inPanel = false;
      if (/^title\b/i.test(c)) {
        const body = c.replace(/^title\s*:?\s*/i, ''); const sm = body.match(/\bsub\s*=\s*"([^"]*)"/i);
        if (sm) sub = sm[1]; title = body.replace(/\bsub\s*=\s*"[^"]*"/i, '').trim().replace(/^"|"$/g, ''); continue;
      }
      if (/^sub(title)?\s*[:=]/i.test(c)) { sub = c.replace(/^sub(title)?\s*[:=]\s*/i, '').replace(/^"|"$/g, ''); continue; }
      if (/^tiers\b/i.test(c)) { tiersLine = 'tiers ' + c.replace(/^tiers\s*:?\s*/i, ''); continue; }
      if (/^flow\b/i.test(c)) { directives.push({ kind: 'flow', text: c, line: ln }); continue; }
      if (/^panel\b/i.test(c)) { directives.push({ kind: 'panel', text: c, line: ln }); inPanel = true; continue; }
      if (/^plan\b/i.test(c) || !seenSubgraph) { plan.push(c); continue; }
      // standalone attr line right after an element that had no trailing comment
      if (lastEl && !lastHadComment) {
        for (const tk of tokens(normAttrs(c))) { if (lastEl.isLink && LINK_WORDS.has(tk.toLowerCase().replace(/^kind=/, ''))) lastEl.isLink.kind.push(tk); else lastEl.attrs.push(tk); }
        lastHadComment = true; continue;
      }
      plan.push(c); continue;
    }
    inPanel = false;
    const [stmt, comment] = splitComment(line);
    if (/^(flowchart|graph)\b/i.test(stmt)) { seenHeader = true; continue; }
    if (/^(classDef|style|linkStyle|click|direction|accTitle|accDescr)\b/.test(stmt)) continue;
    const cm = stmt.match(/^class\s+([\w,\s-]+?)\s+([\w-]+)\s*;?$/);
    if (cm) { if (KINDS.includes(cm[2] as Kind)) for (const id of cm[1].split(',')) classKinds.set(id.trim(), cm[2] as Kind); continue; }
    if (/^end\b/.test(stmt)) { if (!stack.length) notes.push(`FMT STRAY_END L${ln}`); stack.pop(); lastEl = undefined; continue; }
    if (/^subgraph\b/.test(stmt)) {
      seenSubgraph = true;
      const m = stmt.match(/^subgraph\s+(?:([\w-]+)\s*)?(?:\[\s*"?(.*?)"?\s*\]|"(.*?)")?\s*$/);
      const label = cleanLabel(m?.[2] ?? m?.[3] ?? m?.[1] ?? 'group');
      const id = m?.[1] ?? label.toLowerCase().replace(/\W+/g, '_');
      const attrs = tokens(normAttrs(comment));
      const parent = top(); const site = curSite();
      if (!parent) {
        const s: MSite = { id, label, attrs, rows: [], links: [], line: ln };
        if (sites.some(x => x.id === id)) notes.push(`FMT DUP_SITE L${ln} ${id}`);
        sites.push(s); subIds.set(id, { site: s }); stack.push({ type: 'site', site: s }); lastEl = { attrs: s.attrs };
      } else if (parent.type === 'site' && site) {
        const dbl = id.includes('__') ? id.split('__').pop()!.toLowerCase() : undefined;
        const loc = localOf(site, id).toLowerCase();
        const tier = dbl ?? (declaredTiers.has(loc) ? loc : declaredTiers.has(label.toLowerCase()) ? label.toLowerCase() : undefined);
        if (tier) {
          const row = rowFor(site, tier); subIds.set(id, { site, tier });
          if (!tiersLine && !declaredTiers.has(tier)) declaredTiers.add(tier);
          stack.push({ type: 'tier', site, row }); lastEl = undefined;
          if (!tiersLine && label && label.toLowerCase() !== tier) tierLabels.set(tier, label);
        } else {
          notes.push(`FMT GROUP_OUTSIDE_TIER L${ln} ${id} put in tier ${fallbackTier()}`);
          const g: MNode = { mid: id, site: site.id, local: localOf(site, id), label, attrs, isGroup: true, children: [], line: ln };
          reg.set(id, g); rowFor(site, fallbackTier()).items.push(g); stack.push({ type: 'group', site, group: g }); lastEl = g;
        }
      } else if (parent.type === 'tier' && site && parent.row) {
        const g: MNode = { mid: id, site: site.id, local: localOf(site, id), label, attrs, isGroup: true, children: [], line: ln };
        reg.set(id, g); parent.row.items.push(g); stack.push({ type: 'group', site, group: g }); lastEl = g;
      } else if (parent.type === 'group') {
        notes.push(`FMT NESTED_GROUP L${ln} ${id} flattened into ${parent.group?.mid}`);
        stack.push({ ...parent }); lastEl = undefined;
      } else { stack.push({ type: 'skip' }); lastEl = undefined; }
      lastHadComment = !!comment;
      continue;
    }
    // node definitions and/or links
    const first = readEnds(stmt);
    if (!first) { notes.push(`FMT UNPARSED L${ln} ${stmt.slice(0, 50)}`); continue; }
    const groups: End[][] = [first.ends]; const conns: NonNullable<ReturnType<typeof readConn>>[] = [];
    let rest = first.rest;
    for (;;) {
      if (!rest.trim()) break;
      const c = readConn(rest); if (!c) { notes.push(`FMT UNPARSED_TAIL L${ln} ${rest.trim().slice(0, 30)}`); break; }
      const nx = readEnds(c.rest); if (!nx) { notes.push(`FMT LINK_NO_TARGET L${ln}`); break; }
      conns.push(c); groups.push(nx.ends); rest = nx.rest;
    }
    if (!conns.length) {
      // pure node definition(s); the trailing comment holds attrs
      const defs = groups[0].map(e => define(e, ln, comment)).filter(Boolean) as MNode[];
      lastEl = defs[defs.length - 1]; lastHadComment = !!comment; continue;
    }
    for (const g of groups) for (const e of g) if (e.label != null && !reg.has(e.id) && !subIds.has(e.id)) define(e, ln, '');
    const words = tokens(comment.replace(/kind\s*=\s*/gi, ''));
    const kindWord = words.find(w => LINK_WORDS.has(w.toLowerCase()));
    const linkRec = { kind: kindWord ? [kindWord] : [] as string[] };
    const scope = curSite();
    for (let i = 0; i < conns.length; i++) {
      if (conns[i].style === 'none') continue;
      for (const a of groups[i]) for (const b of groups[i + 1]) {
        globalLinks.push({ a: a.id, b: b.id, op: '', label: conns[i].label, line: ln });
        const L = globalLinks[globalLinks.length - 1] as typeof globalLinks[number] & { rec?: typeof linkRec; style?: string; scope?: string };
        L.rec = linkRec; L.style = conns[i].style; L.scope = scope?.id;
      }
    }
    lastEl = { attrs: [], isLink: linkRec }; lastHadComment = !!comment;
  }
  if (!seenHeader) notes.push('FMT NO_FLOWCHART_HEADER');
  if (stack.length) notes.push(`FMT UNCLOSED_SUBGRAPH ${stack.length}`);
  for (const [id, k] of classKinds) { const n = reg.get(id); if (n && !n.isGroup) n.kind = k; }
  if (floating.length) {
    notes.push(`FMT NODE_OUTSIDE_SITE ${floating.map(n => n.mid).join(',')} -> auto site "other"`);
    const s: MSite = { id: 'other', label: 'Other', attrs: [], rows: [{ tier: fallbackTier(), items: floating }], links: [], line: 0 };
    sites.push(s); for (const n of floating) n.site = 'other';
  }

  // reference resolution: mermaid id -> rails ref
  const siteIds = sites.map(s => s.id).sort((a, b) => b.length - a.length);
  const resolve = (mid: string, ln: number): { site?: string; local?: string; tier?: string; ref: string } => {
    const mm = mid.match(/^(.+)\.([12])$/);
    if (mm && !mid.slice(0, -2).includes('.')) { const r = resolve(mm[1], ln); return { ...r, ref: `${r.ref}.${mm[2]}` }; }
    if (sites.some(s => s.id === mid)) return { site: mid, ref: mid };
    const tm = mid.match(/^(.+?)__(\w+)$/); const ts = tm && sites.find(s => s.id === tm[1]);
    if (tm && ts && ts.rows.some(r => r.tier === tm[2].toLowerCase())) return { site: ts.id, tier: tm[2].toLowerCase(), ref: `${ts.id}.${tm[2]}` };
    const sg = subIds.get(mid); if (sg?.tier) return { site: sg.site.id, tier: sg.tier, ref: `${sg.site.id}.${sg.tier}` };
    const n = reg.get(mid); if (n && n.site) return { site: n.site, local: n.local, ref: `${n.site}.${n.local}` };
    if (mid.includes('.')) return { site: mid.split('.')[0], local: mid.split('.').slice(1).join('.'), ref: mid };
    const s = siteIds.find(id => mid.startsWith(id + '_'));
    if (s) { const local = mid.slice(s.length + 1).replace(/^_/, ''); return { site: s, local, ref: `${s}.${local}` }; }
    notes.push(`FMT UNKNOWN_REF L${ln} ${mid}`); return { ref: mid };
  };

  // links -> site-local or global
  const outGlobal: string[] = [];
  for (const l of globalLinks as (typeof globalLinks[number] & { rec: { kind: string[] }; style: string })[]) {
    const kind = l.rec.kind[0] ?? l.style;
    const op = linkOp(kind.replace(/^kind=/i, ''), notes, `L${l.line}`);
    const A = resolve(l.a, l.line), B = resolve(l.b, l.line);
    const lab = l.label ? ` ${q(l.label)}` : '';
    if (A.tier || B.tier) {
      if (A.tier && B.tier && A.site === B.site) sites.find(s => s.id === A.site)!.links.push(`mesh ${A.tier} ${op} ${B.tier}${lab}`);
      else notes.push(`FMT TIER_LINK L${l.line} ${l.a}-${l.b}: only tier-to-tier of the same site (mesh) is supported`);
      continue;
    }
    if (A.site && A.site === B.site && A.local && B.local) sites.find(s => s.id === A.site)?.links.push(`${A.local} ${op} ${B.local}${lab}`) ?? outGlobal.push(`${A.ref} ${op} ${B.ref}${lab}`);
    else outGlobal.push(`${A.ref} ${op} ${B.ref}${lab}`);
  }

  // emit rails DSL
  const out: string[] = plan.map(p => `%% ${p}`);
  if (!plan.length) notes.push('FMT NO_PLAN');
  out.push(`title ${q(title || 'Network diagram')}${sub ? ` sub=${q(sub)}` : ''}`);
  if (tiersLine) out.push(tiersLine);
  else if (declaredTiers.size) out.push(`tiers ${[...declaredTiers].map(t => `${t}:${q(tierLabels.get(t) ?? t)}`).join(' ')}`);
  const itemText = (n: MNode): string => {
    if (n.isGroup) {
      const kids = (n.children ?? []).map(itemText);
      return `[${n.local} ${q(n.label)}${n.attrs.length ? ' ' + n.attrs.join(' ') : ''}: ${kids.join(', ')}]`;
    }
    const kind = n.kind ?? (n.attrs.some(a => MODEL_RE.test(a) || /^model=/i.test(a)) ? 'dev' : 'svc');
    return [kind, n.local, q(n.label), ...n.attrs].join(' ');
  };
  for (const s of sites) {
    out.push(`site ${s.id} ${q(s.label)}${s.attrs.length ? ' ' + s.attrs.join(' ') : ''}`);
    for (const r of s.rows) {
      const items = r.items.filter(n => !n.isGroup || n.children!.length);
      for (const g of r.items) if (g.isGroup && !g.children!.length) notes.push(`FMT EMPTY_GROUP ${g.mid}`);
      if (items.length) out.push(`  ${r.tier}: ${items.map(itemText).join(' | ')}`);
    }
    for (const l of s.links) out.push(`  ${l}`);
    out.push('end');
  }
  out.push(...outGlobal);
  for (const d of directives) {
    if (d.kind === 'flow') {
      const ci = (() => { let qd = false; for (let i = 0; i < d.text.length; i++) { if (d.text[i] === '"') qd = !qd; else if (!qd && d.text[i] === ':') return i; } return -1; })();
      if (ci < 0) { notes.push(`FMT BAD_FLOW L${d.line}`); continue; }
      const hops = d.text.slice(ci + 1).split(/\s*(?:-->|->|>)\s*/).map(h => h.trim()).filter(Boolean).map(h => resolve(h, d.line).ref);
      out.push(`${d.text.slice(0, ci).trim()}: ${hops.join(' > ')}`);
    } else if (d.kind === 'panel') out.push(d.text);
    else out.push('  ' + d.text.replace(/@([\w.-]+)\s*$/, (_, r: string) => '@' + resolve(r, d.line).ref));
  }
  return out.join('\n') + '\n';
}
export async function compile(text: string): Promise<AppDiagram> {
  const notes: string[] = [];
  let dsl = '';
  try { dsl = toDsl(text, notes); } catch (e) { notes.push(`FMT CONVERT_ERROR ${(e as Error).message}`); }
  return compileVia('tr-mermaid', dsl, notes);
}
