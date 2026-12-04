// Tolerant line parser for the STAGE DIRECTIONS IR. Never throws; problems go to `warn`.
import type { IconKind, LinkKind, Tone } from '../../harness/types';
import { ARISTA, type CatalogDevice } from '../../catalog/arista';

export const GAP: Record<string, number> = { xs: 16, s: 40, m: 64, l: 96, xl: 160 };
const TONES = ['neutral', 'blue', 'green', 'amber', 'red', 'purple', 'teal', 'slate', 'pink'];
const ICONS = ['router', 'switch', 'spine', 'leaf', 'server', 'cloud', 'internet', 'firewall', 'storage', 'gpu', 'service', 'controller', 'cdn', 'user', 'queue', 'database'];
const KINDS = ['physical', 'lag', 'overlay', 'flow', 'mgmt', 'replication', 'peering', 'wan'];
const VARIANTS = ['site', 'zone', 'tier', 'plane', 'cluster'];
export const MOTIFS = ['row', 'col', 'grid', 'pyramid', 'ring', 'fan', 'ladder', 'river', 'mirror'] as const;
export type MotifKind = typeof MOTIFS[number];

export type NodeDecl = {
  id: string; label: string; parent?: string; decl: number; line: number;
  model?: string; icon: IconKind; tone?: Tone; sub?: string; badges: string[]; emphasis: boolean; count?: number;
};
export type GroupDecl = { id: string; label: string; parent?: string; decl: number; line: number; tone?: Tone; variant?: 'site' | 'zone' | 'tier' | 'plane' | 'cluster'; caption?: string };
export type Motif = {
  line: number; text: string; kind: MotifKind; target?: string; ids: string[];
  gap?: number; align?: 'start' | 'center' | 'end'; cols?: number; around?: string; from?: string;
  side?: 'top' | 'bottom' | 'left' | 'right'; of?: string; axis?: 'x' | 'y' | 'none';
};
export type Pin = { line: number; text: string; id: string; x: number; y: number };
export type Verb =
  | { line: number; text: string; v: 'place'; id: string; rel: 'above' | 'below' | 'left-of' | 'right-of'; ref: string; gap: number; align: 'start' | 'center' | 'end' }
  | { line: number; text: string; v: 'align'; ids: string[]; on: 'x' | 'y' | 'top' | 'bottom' | 'left' | 'right' }
  | { line: number; text: string; v: 'apart'; a: string; b: string; min: number };
export type Link = { line: number; a: string; b: string; directed: boolean; kind: LinkKind; label?: string; mesh?: boolean; bundleOf?: number };
export type Mesh = { line: number; text: string; A: string[]; B: string[]; directed: boolean; kind: LinkKind; label?: string };
export type Flow = { id: string; title: string; hops: string[]; line: number };
export type Risk = { id: string; on: string[]; sev: string; text: string };
export type Panel = { what: string; dock: 'right' | 'bottom' | 'left'; order: number };

export type IR = {
  title: string; aspect: number; stageName: string; dir: 'TB' | 'LR';
  plan: string[];
  nodes: Map<string, NodeDecl>; groups: Map<string, GroupDecl>;
  motifs: Motif[]; pins: Pin[]; verbs: Verb[]; links: Link[]; meshes: Mesh[];
  flows: Flow[]; risks: Risk[]; boms: { sku: string; qty?: number; role?: string }[]; notes: { text: string; on?: string }[];
  panels: Panel[]; warn: string[];
};

type Tok = { bare?: string; quoted?: string; key?: string; val?: string };
function tokenize(s: string): Tok[] {
  const out: Tok[] = [];
  for (const m of s.matchAll(/[^\s"=]+="[^"]*"|"[^"]*"|\S+/g)) {
    const t = m[0];
    if (t.startsWith('"')) out.push({ quoted: t.slice(1, -1) });
    else {
      const kv = /^([A-Za-z][\w-]*)=(.*)$/.exec(t);
      if (kv) out.push({ key: kv[1].toLowerCase(), val: kv[2].replace(/^"|"$/g, '') });
      else out.push({ bare: t });
    }
  }
  return out;
}
const attrs = (toks: Tok[]) => Object.fromEntries(toks.filter(t => t.key).map(t => [t.key!, t.val!]));
const bares = (toks: Tok[]) => toks.filter(t => t.bare).map(t => t.bare!);
const firstQuoted = (toks: Tok[]) => toks.find(t => t.quoted != null)?.quoted;
const gapOf = (v: string | undefined, d?: number) => v == null ? d : GAP[v] ?? (Number.isFinite(+v) ? Math.max(0, Math.min(240, +v)) : d);

// "pe[1..3]" -> [pe1,pe2,pe3]; "a,b" -> [a,b]
export function expandIds(s: string): string[] {
  const out: string[] = [];
  for (const part of s.split(',').map(x => x.trim()).filter(Boolean)) {
    const m = /^(.*)\[(\d+)\.\.(\d+)\](.*)$/.exec(part);
    if (m) { const a = +m[2], b = +m[3]; for (let i = a; i <= b && i - a < 64; i++) out.push(`${m[1]}${i}${m[4]}`); }
    else out.push(part);
  }
  return out;
}

export function findSku(raw: string): CatalogDevice | undefined {
  const k = raw.toUpperCase().replace(/[^0-9A-Z]/g, '');
  return ARISTA.find(d => d.model.toUpperCase() === k)
    ?? ARISTA.filter(d => k.startsWith(d.model.toUpperCase()) || d.model.toUpperCase().startsWith(k)).sort((a, b) => b.model.length - a.model.length)[0];
}

function guessIcon(id: string, label: string): IconKind {
  const s = (id + ' ' + label).toLowerCase();
  const rules: [RegExp, IconKind][] = [[/internet|ixp|transit|isp|wan\b/, 'internet'], [/cloud|aws|azure|gcp/, 'cloud'], [/firewall|fw\b/, 'firewall'],
    [/storage|nas|san|object|s3/, 'storage'], [/db|database|metadata/, 'database'], [/gpu|transcod/, 'gpu'], [/queue|kafka|bus/, 'queue'],
    [/cdn|cache|oca/, 'cdn'], [/user|viewer|client|branch/, 'user'], [/cvp|cloudvision|controller|mgmt|ops/, 'controller'],
    [/spine/, 'spine'], [/leaf|tor/, 'leaf'], [/router|edge|pe\d|border|core|dci/, 'router'], [/server|host|compute|worker|app/, 'server']];
  return rules.find(r => r[0].test(s))?.[1] ?? 'switch';
}

export function parse(irText: string): IR {
  const ir: IR = { title: 'Untitled', aspect: 16 / 9, stageName: '16:9', dir: 'TB', plan: [], nodes: new Map(), groups: new Map(), motifs: [], pins: [], verbs: [], links: [], meshes: [], flows: [], risks: [], boms: [], notes: [], panels: [], warn: [] };
  const text = irText.replace(/```[a-zA-Z]*\s*\n?/g, '').replace(/\r/g, '');
  let decl = 0;
  const lines = text.split('\n');
  lines.forEach((raw, i) => {
    const line = i + 1;
    const s = raw.replace(/\s+\/\/.*$/, '').trim();
    if (!s) return;
    if (s.startsWith('#')) { if (ir.plan.length < 20) ir.plan.push(s.replace(/^#+\s?/, '')); return; }
    const w = s.split(/\s+/)[0].toLowerCase();
    const bad = (why: string) => ir.warn.push(`L${line} skipped (${why}): ${s.slice(0, 80)}`);
    try {
      if (w === 'title') { ir.title = firstQuoted(tokenize(s)) ?? s.slice(6).trim(); return; }
      if (w === 'stage') {
        const t = tokenize(s); const a = attrs(t); const b = bares(t).slice(1);
        const name = b[0] ?? '16:9'; ir.stageName = name;
        ir.aspect = name === '4:3' ? 4 / 3 : name === 'wide' ? 2.2 : name === 'square' ? 1 : 16 / 9;
        if ((a.dir ?? '').toUpperCase() === 'LR') ir.dir = 'LR';
        return;
      }
      if (w === 'group') {
        const t = tokenize(s); const a = attrs(t); const id = bares(t)[1];
        if (!id) return bad('missing id');
        if (ir.groups.has(id) || ir.nodes.has(id)) return bad('duplicate id');
        ir.groups.set(id, { id, label: firstQuoted(t) ?? id, parent: a.in, decl: decl++, line,
          tone: TONES.includes(a.tone) ? a.tone as Tone : undefined, variant: VARIANTS.includes(a.variant) ? a.variant as any : undefined, caption: a.caption });
        return;
      }
      if (w === 'node') {
        const t = tokenize(s); const a = attrs(t); const idSpec = bares(t)[1];
        if (!idSpec) return bad('missing id');
        const flags = bares(t).slice(2).map(x => x.toLowerCase());
        const ids = expandIds(idSpec);
        const rm = /\[(\d+)\.\./.exec(idSpec); const start = rm ? +rm[1] : 1;
        ids.forEach((id, j) => {
          if (ir.groups.has(id) || ir.nodes.has(id)) { ir.warn.push(`L${line} duplicate id ${id} ignored`); return; }
          const label = (firstQuoted(t) ?? id).replace(/\{i\}/g, String(start + j));
          const sku = a.sku ? findSku(a.sku) : undefined;
          if (a.sku && !sku) ir.warn.push(`L${line} unknown sku "${a.sku}" for ${id} (kept as text)`);
          const icon: IconKind = ICONS.includes(a.icon) ? a.icon as IconKind : sku ? sku.icon : guessIcon(id, label);
          const badges = (a.badges ?? '').split(',').map(x => x.trim()).filter(Boolean);
          if (sku?.buffer === 'deep' && !badges.includes('VOQ')) badges.push('VOQ');
          ir.nodes.set(id, { id, label, parent: a.in, decl: decl++, line, model: sku?.model ?? a.sku, icon,
            tone: TONES.includes(a.tone) ? a.tone as Tone : undefined, sub: a.sub, badges, emphasis: flags.includes('emphasis') || a.emphasis === 'true',
            count: a.count ? Math.max(1, parseInt(a.count) || 1) : undefined });
        });
        return;
      }
      if ((MOTIFS as readonly string[]).includes(w)) {
        if (w === 'mirror') {
          const t = tokenize(s); const a = attrs(t); const b = bares(t);
          const ofIx = b.indexOf('of');
          if (b.length < 4 || ofIx !== 2) return bad('expected: mirror <groupB> of <groupA> axis=x|y');
          ir.motifs.push({ line, text: s, kind: 'mirror', target: b[1], ids: [], of: b[3], axis: a.axis === 'y' ? 'y' : a.axis === 'none' ? 'none' : 'x', gap: gapOf(a.gap) });
          return;
        }
        const ci = s.indexOf(':');
        if (ci < 0) return bad('motif needs "kind [group] [attrs]: ids"');
        const head = tokenize(s.slice(0, ci)), tail = tokenize(s.slice(ci + 1));
        const a = { ...attrs(head), ...attrs(tail) };
        const ids = bares(tail).flatMap(expandIds);
        const target = bares(head)[1];
        const m: Motif = { line, text: s, kind: w as MotifKind, target, ids, gap: gapOf(a.gap),
          align: ['start', 'center', 'end'].includes(a.align) ? a.align as any : undefined,
          cols: a.cols ? Math.max(1, parseInt(a.cols) || 1) : undefined, around: a.around, from: a.from,
          side: ['top', 'bottom', 'left', 'right'].includes(a.side) ? a.side as any : undefined };
        if (w === 'ring' && !m.around) return bad('ring needs around=<id>');
        if (w === 'fan' && !m.from) return bad('fan needs from=<id>');
        if (!ids.length) return bad('no ids');
        ir.motifs.push(m);
        return;
      }
      if (w === 'pin') {
        const t = tokenize(s); const a = attrs(t); const id = bares(t)[1];
        const x = parseFloat(a.x), y = parseFloat(a.y);
        if (!id || !Number.isFinite(x) || !Number.isFinite(y)) return bad('expected: pin <id> x=0..100 y=0..100');
        ir.pins.push({ line, text: s, id, x: Math.max(0, Math.min(100, x)), y: Math.max(0, Math.min(100, y)) });
        return;
      }
      if (w === 'place') {
        const t = tokenize(s); const a = attrs(t); const b = bares(t);
        const rel = b[2] as any;
        if (b.length < 4 || !['above', 'below', 'left-of', 'right-of'].includes(rel)) return bad('expected: place <id> above|below|left-of|right-of <id>');
        ir.verbs.push({ line, text: s, v: 'place', id: b[1], rel, ref: b[3], gap: gapOf(a.gap, 96)!, align: ['start', 'center', 'end'].includes(a.align) ? a.align as any : 'center' });
        return;
      }
      if (w === 'align') {
        const t = tokenize(s); const a = attrs(t); const ids = bares(t).slice(1).flatMap(expandIds);
        const on = (a.on ?? 'y') as any;
        if (ids.length < 2 || !['x', 'y', 'top', 'bottom', 'left', 'right'].includes(on)) return bad('expected: align <id> <id>.. on=x|y');
        ir.verbs.push({ line, text: s, v: 'align', ids, on });
        return;
      }
      if (w === 'apart') {
        const t = tokenize(s); const a = attrs(t); const b = bares(t);
        if (b.length < 3) return bad('expected: apart <id> <id> min=s|m|l|xl');
        ir.verbs.push({ line, text: s, v: 'apart', a: b[1], b: b[2], min: gapOf(a.min, 160)! });
        return;
      }
      if (w === 'distribute' || w === 'order' || w === 'near') return bad(`verb "${w}" not supported in this engine; use a motif`);
      if (w === 'link' || w === 'mesh') {
        const m = /^(link|mesh)\s+(\S+)\s*(<?->|--|<-)\s*(\S+)(.*)$/i.exec(s);
        if (!m) return bad('expected: link a -- b | link a -> b');
        let [, , A, op, B, rest] = m;
        if (op === '<-') [A, B] = [B, A];
        const t = tokenize(rest); const a = attrs(t);
        const kind = (KINDS.includes(a.kind) ? a.kind : 'physical') as LinkKind;
        const label = firstQuoted(t) ?? a.label;
        const directed = op.includes('>') || op === '<-';
        if (w === 'mesh') ir.meshes.push({ line, text: s, A: expandIds(A), B: expandIds(B), directed, kind, label });
        else for (const x of expandIds(A)) for (const y of expandIds(B)) ir.links.push({ line, a: x, b: y, directed, kind, label });
        return;
      }
      if (w === 'flow') {
        const m = /^flow\s+(\S+)\s+"([^"]*)"\s*:\s*(.+)$/i.exec(s);
        if (!m) return bad('expected: flow id "title" : a > b > c');
        ir.flows.push({ id: m[1], title: m[2], hops: m[3].split('>').map(x => x.trim()).filter(Boolean), line });
        return;
      }
      if (w === 'risk') {
        const t = tokenize(s); const a = attrs(t);
        ir.risks.push({ id: bares(t)[1] ?? `r${ir.risks.length + 1}`, on: expandIds(a.on ?? ''), sev: a.sev ?? 'med', text: firstQuoted(t) ?? '' });
        return;
      }
      if (w === 'bom') {
        const t = tokenize(s); const a = attrs(t); const sku = bares(t)[1];
        if (!sku) return bad('expected: bom <sku> qty=N');
        ir.boms.push({ sku: findSku(sku)?.model ?? sku, qty: a.qty ? parseInt(a.qty) : undefined, role: a.role });
        return;
      }
      if (w === 'note') { const t = tokenize(s); ir.notes.push({ text: firstQuoted(t) ?? '', on: attrs(t).on }); return; }
      if (w === 'panel') {
        const t = tokenize(s); const a = attrs(t); const what = bares(t)[1];
        if (!what) return bad('expected: panel bom|risks|legend|notes|flow:<id>');
        ir.panels.push({ what, dock: a.dock === 'bottom' ? 'bottom' : a.dock === 'left' ? 'left' : 'right', order: parseInt(a.order ?? '') || ir.panels.length + 1 });
        return;
      }
      bad('unknown statement');
    } catch (e) { bad(String(e)); }
  });
  // validate parents
  for (const g of ir.groups.values()) if (g.parent && (!ir.groups.has(g.parent) || g.parent === g.id)) { ir.warn.push(`L${g.line} group ${g.id}: unknown in=${g.parent}, made top-level`); g.parent = undefined; }
  for (const g of ir.groups.values()) { // break cycles
    const seen = new Set<string>(); let c: string | undefined = g.id;
    while (c) { if (seen.has(c)) { ir.warn.push(`group cycle at ${g.id}, made top-level`); g.parent = undefined; break; } seen.add(c); c = ir.groups.get(c)?.parent; }
  }
  for (const n of ir.nodes.values()) if (n.parent && !ir.groups.has(n.parent)) { ir.warn.push(`L${n.line} node ${n.id}: unknown in=${n.parent}, made top-level`); n.parent = undefined; }
  return ir;
}
