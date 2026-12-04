// Tier Rails DSL parser: forgiving, line-based, reports lints with line numbers.
import type { IconKind, Tone } from '../../harness/types';
import { ARISTA, type CatalogDevice } from '../../catalog/arista';

export type ItemKind = 'dev' | 'pair' | 'svc' | 'grp';
export type Item = {
  kind: ItemKind; id: string; label: string; model?: string; cat?: CatalogDevice; icon?: IconKind;
  count?: number; emphasis?: boolean; tone?: Tone; badges?: string[]; sub?: string;
  children?: Item[]; cols?: number; line: number;
};
export type SiteKind = 'site' | 'zone' | 'plane' | 'band';
export type SiteDef = {
  id: string; label: string; col: number; row: number; span: number; kind: SiteKind; tone?: Tone;
  like?: string; caption?: string; rows: { tier: string; items: Item[] }[]; line: number; hasAt: boolean;
};
export type Op = '--' | '==' | '~~' | '..' | '>>' | '-w-' | '-p-';
export type LinkDef = { a: string; b: string; op: Op; label?: string; scope?: string; line: number };
export type MeshDef = { scope?: string; ta: string; tb: string; op: Op; label?: string; line: number };
export type FlowDef = { id: string; label: string; tone?: Tone; hops: string[]; line: number };
export type PanelDef = { kind: string; title: string; columns?: string[]; rows: string[][]; items: { text: string; ref?: string }[]; line: number };
export type IR = {
  title: string; sub?: string; tiers: { id: string; label: string }[]; sites: SiteDef[];
  links: LinkDef[]; meshes: MeshDef[]; flows: FlowDef[]; panels: PanelDef[]; plan: string[]; lints: string[];
};

export const ICONS: IconKind[] = ['router', 'switch', 'spine', 'leaf', 'server', 'cloud', 'internet', 'firewall', 'storage', 'gpu', 'service', 'controller', 'cdn', 'user', 'queue', 'database'];
export const TONES: Tone[] = ['neutral', 'blue', 'green', 'amber', 'red', 'purple', 'teal', 'slate', 'pink'];
const ICON_ALIAS: Record<string, IconKind> = {
  db: 'database', web: 'service', app: 'service', api: 'service', compute: 'server', host: 'server', vm: 'server',
  users: 'user', client: 'user', isp: 'internet', ixp: 'internet', wan: 'cloud', aws: 'cloud', s3: 'storage',
  disk: 'storage', nas: 'storage', fw: 'firewall', lb: 'service', cache: 'cdn', edge: 'cdn', mq: 'queue', kafka: 'queue',
  cvp: 'controller', mgmt: 'controller', gpus: 'gpu', switch: 'switch', router: 'router',
};
const OPS: Op[] = ['-w-', '-p-', '--', '==', '~~', '..', '>>'];
const DEFAULT_TIERS = ['ext', 'pop', 'edge', 'core', 'spine', 'leaf', 'svc', 'mgmt'];

const lev = (a: string, b: string) => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
};
export function matchModel(raw: string): CatalogDevice | undefined {
  const t = raw.toUpperCase().replace(/^DCS-/, '').replace(/[^0-9A-Z]/g, '');
  const exact = ARISTA.find(d => d.model.toUpperCase() === t);
  if (exact) return exact;
  const pre = ARISTA.filter(d => t.startsWith(d.model.toUpperCase())).sort((a, b) => b.model.length - a.model.length)[0];
  if (pre) return pre;
  const near = ARISTA.map(d => ({ d, s: lev(d.model.toUpperCase(), t) })).sort((a, b) => a.s - b.s)[0];
  return near && near.s <= 1 ? near.d : undefined;
}
const looksLikeModel = (t: string) => /^(DCS-)?\d{3,4}[A-Z0-9-]*$/i.test(t) || !!matchModel(t);
const toIcon = (t: string): IconKind | undefined => {
  const k = t.toLowerCase();
  return (ICONS as string[]).includes(k) ? (k as IconKind) : ICON_ALIAS[k] ?? ICON_ALIAS[k.replace(/s$/, '')];
};

// whitespace tokenizer that keeps "quoted strings" (also key="quoted") as single tokens
export function tokenize(s: string): string[] {
  const out: string[] = []; let cur = ''; let q = false;
  for (const ch of s) {
    if (ch === '"') { q = !q; cur += ch; continue; }
    if (!q && /\s/.test(ch)) { if (cur) out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
const unq = (t: string) => t.replace(/^"/, '').replace(/"$/, '');
const isQ = (t: string) => t.startsWith('"');
// split at a separator char that is outside quotes and brackets
function splitTop(s: string, sep: string): string[] {
  const out: string[] = []; let cur = ''; let q = false; let depth = 0;
  for (const ch of s) {
    if (ch === '"') q = !q;
    else if (!q && ch === '[') depth++;
    else if (!q && ch === ']') depth = Math.max(0, depth - 1);
    if (!q && depth === 0 && ch === sep) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out.map(x => x.trim()).filter(Boolean);
}
function firstTop(s: string, sep: string): number {
  let q = false;
  for (let i = 0; i < s.length; i++) { if (s[i] === '"') q = !q; else if (!q && s[i] === sep) return i; }
  return -1;
}
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

export function parse(src: string): IR {
  const text = src.replace(/[“”]/g, '"').replace(/\r/g, '').replace(/^\s*```[a-z]*\s*$/gim, '');
  const ir: IR = { title: 'Network diagram', tiers: [], sites: [], links: [], meshes: [], flows: [], panels: [], plan: [], lints: [] };
  const lint = (ln: number, code: string, msg: string) => ir.lints.push(`L${ln} ${code} ${msg}`);
  let site: SiteDef | undefined; let panel: PanelDef | undefined;
  const lines = text.split('\n');

  const parseItem = (raw: string, ln: number): Item | undefined => {
    raw = raw.trim();
    if (raw.startsWith('[')) {
      const body = raw.replace(/^\[/, '').replace(/\]\s*$/, '');
      const ci = firstTop(body, ':');
      if (ci < 0) { lint(ln, 'BAD_GROUP', `group without ":" -> ${clip(raw, 40)}`); return undefined; }
      const head = tokenize(body.slice(0, ci));
      const g: Item = { kind: 'grp', id: head[0] ?? `g${ln}`, label: head[1] && isQ(head[1]) ? unq(head[1]) : head[0] ?? 'group', line: ln, children: [] };
      for (const t of head.slice(isQ(head[1] ?? '') ? 2 : 1)) applyAttr(g, t, ln);
      const parts = body.slice(ci + 1).split(/,(?=\s*(?:dev|pair|svc)\b)/);
      for (const p of parts) { const it = parseItem(p, ln); if (it) { if (it.kind === 'grp') lint(ln, 'NESTED_GROUP', 'groups cannot nest'); else g.children!.push(it); } }
      if (!g.children!.length) { lint(ln, 'EMPTY_GROUP', g.id); return undefined; }
      return g;
    }
    const tk = tokenize(raw);
    if (!tk.length) return undefined;
    let kind = tk[0].toLowerCase() as ItemKind; let i = 1;
    if (!['dev', 'pair', 'svc'].includes(kind)) { lint(ln, 'ITEM_KIND', `"${tk[0]}" is not dev|pair|svc, treated as dev`); kind = 'dev'; i = 0; }
    const id = (tk[i] ?? '').replace(/[^\w-]/g, '');
    if (!id) { lint(ln, 'ITEM_ID', `missing id in ${clip(raw, 40)}`); return undefined; }
    i++;
    const it: Item = { kind, id, label: id, line: ln };
    if (tk[i] && isQ(tk[i])) { it.label = unq(tk[i]); i++; }
    for (; i < tk.length; i++) applyAttr(it, tk[i], ln);
    return it;
  };

  function applyAttr(it: Item, t: string, ln: number) {
    let m: RegExpMatchArray | null;
    if ((m = t.match(/^[x×](\d+)$/i))) { it.count = +m[1]; return; }
    if (t === '!') { it.emphasis = true; return; }
    if (/^@\d+$/.test(t)) return; // column hint: accepted, ordering already encodes it
    const eq = t.indexOf('=');
    if (eq > 0) {
      const k = t.slice(0, eq).toLowerCase(), v = unq(t.slice(eq + 1));
      if (k === 'tone') { if ((TONES as string[]).includes(v)) it.tone = v as Tone; else lint(ln, 'BAD_TONE', v); }
      else if (k === 'badge' || k === 'badges') it.badges = v.split(',').map(b => clip(b.replace(/-/g, ' ').trim(), 14)).filter(Boolean);
      else if (k === 'model') setModel(it, v);
      else if (k === 'icon') it.icon = toIcon(v) ?? 'service';
      else if (k === 'cols') it.cols = Math.max(1, +v || 1);
      else if (k === 'sub' || k === 'note') it.sub = clip(v, 26);
      else if (k === 'label') it.label = v;
      else if (k === 'count') it.count = +v || undefined;
      else lint(ln, 'UNKNOWN_ATTR', t);
      return;
    }
    if (isQ(t)) { it.sub = clip(unq(t), 26); return; }
    const ic = toIcon(t);
    if (it.kind === 'svc' && ic && !it.icon) { it.icon = ic; return; }
    if (looksLikeModel(t)) { setModel(it, t); return; }
    if (ic) { it.icon = ic; return; }
    lint(ln, 'UNKNOWN_TOKEN', `${t} (in ${it.id})`);
  }
  function setModel(it: Item, v: string) {
    const c = matchModel(v);
    it.cat = c; it.model = c ? c.model : v;
    if (!c) ir.lints.push(`L${it.line} UNKNOWN_MODEL ${v} kept as text`);
  }

  for (let li = 0; li < lines.length; li++) {
    const ln = li + 1; const raw = lines[li]; const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('%%') || line.startsWith('//') || line.startsWith('#')) { ir.plan.push(line.replace(/^(%%|\/\/|#)\s*/, '')); continue; }
    // panel items
    if (panel && (/^row\s*:/i.test(line) || line.startsWith('-') || line.startsWith('*'))) {
      if (/^row\s*:/i.test(line)) panel.rows.push(line.replace(/^row\s*:/i, '').split('|').map(c => c.trim()));
      else {
        const body = line.replace(/^[-*]\s*/, '');
        const m = body.match(/^(.*?)(?:\s+@([\w.-]+))?\s*$/)!;
        panel.items.push({ text: unq(m[1].trim()), ref: m[2] });
      }
      continue;
    }
    panel = undefined;
    const tk = tokenize(line); const kw = tk[0].toLowerCase();
    if (kw === 'title') {
      if (tk[1]) ir.title = unq(tk.slice(1).filter(t => !/^sub=/.test(t)).join(' '));
      const s = tk.find(t => /^sub=/.test(t)); if (s) ir.sub = unq(s.slice(4));
      continue;
    }
    if (kw === 'tiers') {
      for (const t of tk.slice(1)) {
        const ci = t.indexOf(':');
        const id = (ci > 0 ? t.slice(0, ci) : t).toLowerCase();
        ir.tiers.push({ id, label: ci > 0 ? unq(t.slice(ci + 1)) : id });
      }
      continue;
    }
    if (kw === 'site') {
      const s: SiteDef = { id: (tk[1] ?? `site${ln}`).replace(/[^\w-]/g, ''), label: tk[1] ?? '', col: 0, row: 0, span: 1, kind: 'site', rows: [], line: ln, hasAt: false };
      let j = 2;
      if (tk[2] && isQ(tk[2])) { s.label = unq(tk[2]); j = 3; }
      for (; j < tk.length; j++) {
        const t = tk[j]; const eq = t.indexOf('='); const k = eq > 0 ? t.slice(0, eq).toLowerCase() : t; const v = eq > 0 ? unq(t.slice(eq + 1)) : '';
        if (k === 'at') { const m = v.match(/(\d+)\s*,\s*(\d+)/); if (m) { s.col = +m[1]; s.row = +m[2]; s.hasAt = true; } else lint(ln, 'BAD_AT', v); }
        else if (k === 'span') s.span = Math.max(1, +v || 1);
        else if (k === 'kind') s.kind = (['site', 'zone', 'plane', 'band'].includes(v) ? v : 'site') as SiteKind;
        else if (k === 'tone') { if ((TONES as string[]).includes(v)) s.tone = v as Tone; }
        else if (k === 'like') s.like = v;
        else if (k === 'caption' || k === 'sub') s.caption = v;
        else if (k === 'order') { /* order=auto not implemented in MVP */ lint(ln, 'IGNORED', 'order=auto not supported, LLM order kept'); }
        else lint(ln, 'UNKNOWN_ATTR', t);
      }
      if (ir.sites.some(x => x.id === s.id)) { lint(ln, 'DUP_SITE', s.id); s.id += '_' + ln; }
      ir.sites.push(s); site = s;
      continue;
    }
    if (kw === 'end') { site = undefined; continue; }
    if (kw === 'flow') {
      const ci = firstTop(line, ':');
      if (ci < 0) { lint(ln, 'BAD_FLOW', 'missing ":"'); continue; }
      const h = tokenize(line.slice(0, ci));
      const f: FlowDef = { id: h[1] ?? `f${ln}`, label: h[1] ?? 'flow', hops: [], line: ln };
      for (const t of h.slice(2)) { if (isQ(t)) f.label = unq(t); else if (/^tone=/.test(t)) { const v = unq(t.slice(5)); if ((TONES as string[]).includes(v)) f.tone = v as Tone; } }
      f.hops = line.slice(ci + 1).split(/\s*-?>\s*/).map(x => x.trim()).filter(Boolean);
      if (f.hops.length > 10) { lint(ln, 'FLOW_LONG', `${f.hops.length} hops, truncated to 10`); f.hops = f.hops.slice(0, 10); }
      if (ir.flows.length >= 3) lint(ln, 'FLOW_BUDGET', 'more than 3 flows'); else ir.flows.push(f);
      continue;
    }
    if (kw === 'panel') {
      const ci = line.search(/\btable\s*:/i);
      const head = tokenize(ci >= 0 ? line.slice(0, ci) : line);
      panel = { kind: (head[1] ?? 'notes').toLowerCase(), title: head[2] ? unq(head.slice(2).join(' ')) : head[1] ?? 'Notes', rows: [], items: [], line: ln };
      if (ci >= 0) panel.columns = line.slice(ci).replace(/^table\s*:/i, '').split('|').map(c => c.trim()).filter(Boolean);
      ir.panels.push(panel);
      continue;
    }
    if (kw === 'mesh') {
      const m = line.match(/^mesh\s+(\S+)\s+(-w-|-p-|--|==|~~|\.\.|>>)\s+(\S+)\s*(".*")?/i);
      if (!m) { lint(ln, 'BAD_MESH', clip(line, 50)); continue; }
      ir.meshes.push({ scope: site?.id, ta: m[1], tb: m[3], op: m[2] as Op, label: m[4] ? clip(unq(m[4]), 28) : undefined, line: ln });
      continue;
    }
    // link?
    const lm = line.match(/^(\S+)\s+(-w-|-p-|--|==|~~|\.\.|>>)\s+(\S+)\s*(".*")?\s*$/);
    if (lm && OPS.includes(lm[2] as Op)) {
      ir.links.push({ a: lm[1], b: lm[3], op: lm[2] as Op, label: lm[4] ? clip(unq(lm[4]), 22) : undefined, scope: site?.id, line: ln });
      continue;
    }
    // tier row
    const rm = line.match(/^([A-Za-z][\w-]*)\s*:\s*(.*)$/);
    if (rm) {
      if (!site) { lint(ln, 'ROW_OUTSIDE_SITE', clip(line, 40)); continue; }
      const tier = rm[1].toLowerCase();
      const items = splitTop(rm[2], '|').map(p => parseItem(p, ln)).filter((x): x is Item => !!x);
      let row = site.rows.find(r => r.tier === tier);
      if (!row) { row = { tier, items: [] }; site.rows.push(row); }
      row.items.push(...items);
      if (row.items.length > 7) lint(ln, 'ROW_WIDTH', `${site.id}.${tier}=${row.items.length} cells (max 7)`);
      continue;
    }
    lint(ln, 'UNPARSED', clip(line, 60));
  }

  // tiers: declared order, then any tier seen in rows
  if (!ir.tiers.length) for (const t of DEFAULT_TIERS) ir.tiers.push({ id: t, label: t });
  for (const s of ir.sites) for (const r of s.rows) if (!ir.tiers.some(t => t.id === r.tier)) {
    ir.lints.push(`L${s.line} UNKNOWN_TIER ${r.tier} appended at bottom`);
    ir.tiers.push({ id: r.tier, label: r.tier });
  }
  expandClones(ir);
  // auto-place sites without at=
  let maxRow = Math.max(0, ...ir.sites.filter(s => s.hasAt).map(s => s.row));
  for (const s of ir.sites) if (!s.hasAt) { s.row = ++maxRow; ir.lints.push(`L${s.line} NO_AT ${s.id} placed at 0,${s.row}`); }
  return ir;
}

function expandClones(ir: IR) {
  const byId = new Map(ir.sites.map(s => [s.id, s]));
  const done = new Set<string>();
  const cloneItem = (it: Item): Item => ({ ...it, badges: it.badges && [...it.badges], children: it.children?.map(cloneItem) });
  const expand = (s: SiteDef, stack: string[]) => {
    if (!s.like || done.has(s.id)) return;
    const src = byId.get(s.like);
    if (!src || stack.includes(src.id)) { ir.lints.push(`L${s.line} BAD_LIKE ${s.like}`); done.add(s.id); return; }
    expand(src, [...stack, s.id]);
    const own = s.rows; s.rows = src.rows.map(r => ({ tier: r.tier, items: r.items.map(cloneItem) }));
    for (const r of own) { const t = s.rows.find(x => x.tier === r.tier); if (t) t.items.push(...r.items); else s.rows.push(r); }
    s.tone ??= src.tone; if (s.kind === 'site') s.kind = src.kind;
    if (s.span === 1) s.span = src.span;
    const isLocal = (ref: string) => !byId.has(ref.split('.')[0]) || ref.split('.')[0] === src.id;
    const re = (ref: string) => (ref.split('.')[0] === src.id ? s.id + ref.slice(src.id.length) : ref);
    for (const l of [...ir.links]) if (l.scope === src.id && isLocal(l.a) && isLocal(l.b))
      ir.links.push({ ...l, a: re(l.a), b: re(l.b), scope: s.id });
    for (const m of [...ir.meshes]) if (m.scope === src.id && !m.ta.includes('.') && !m.tb.includes('.')) ir.meshes.push({ ...m, scope: s.id });
    done.add(s.id);
  };
  for (const s of ir.sites) expand(s, []);
}
