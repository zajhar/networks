// Tolerant line parser for the elk-semantic DSL. Never throws; collects warnings.
import type { IconKind, LinkKind, Tone, GroupData } from '../../harness/types';

export type GroupDef = { id: string; label: string; variant: NonNullable<GroupData['variant']>; tone?: Tone; caption?: string; parent?: string };
export type NodeDef = {
  id: string; label: string; parent?: string; model?: string; role?: string; tier: number; icon?: IconKind;
  tone?: Tone; emphasis?: boolean; count?: string; badges?: string[]; sub?: string; order: number;
};
export type LinkDef = { a: string; b: string; kind: LinkKind; speed?: string; label?: string; directed: boolean; meshId?: string };
export type MeshDef = { id: string; src: string[]; dst: string[]; kind: LinkKind; speed?: string; label?: string };
export type FlowDef = { id: string; name: string; tone?: Tone; hops: { node: string; text?: string }[] };
export type PanelDef = { kind: 'bom' | 'risks' | 'notes'; title: string; lines: string[]; table?: { columns: string[]; rows: string[][] } };
export type Model = {
  title: string; subtitle?: string; plan: string;
  groups: GroupDef[]; nodes: NodeDef[]; links: LinkDef[]; meshes: MeshDef[]; flows: FlowDef[]; panels: PanelDef[];
  warnings: string[];
};

export const LINK_KINDS: LinkKind[] = ['physical', 'lag', 'overlay', 'flow', 'mgmt', 'replication', 'peering', 'wan'];
const TONES: Tone[] = ['neutral', 'blue', 'green', 'amber', 'red', 'purple', 'teal', 'slate', 'pink'];
const ICONS: IconKind[] = ['router', 'switch', 'spine', 'leaf', 'server', 'cloud', 'internet', 'firewall', 'storage', 'gpu', 'service', 'controller', 'cdn', 'user', 'queue', 'database'];
const GROUP_KW = ['site', 'zone', 'tier', 'plane', 'cluster', 'group', 'region', 'pop'];
const KIND_ALIAS: Record<string, LinkKind> = { dci: 'wan', bgp: 'peering', evpn: 'overlay', vxlan: 'overlay', oob: 'mgmt', repl: 'replication', cable: 'physical', uplink: 'physical' };

// Named tier ranks (lower = higher on the page)
export const TIER_NAMES: Record<string, number> = {
  external: 0, internet: 0, cloud: 0, user: 0, users: 0, wan: 0,
  edge: 1, peering: 1, border: 1, dci: 1, firewall: 1,
  core: 2, superspine: 2, spine: 2,
  leaf: 3, tor: 3, access: 3,
  service: 4, services: 4, server: 4, compute: 4, storage: 4, app: 4,
  mgmt: 5, management: 5, oob: 5,
};

function roleTier(role = ''): number {
  const r = role.toLowerCase();
  if (/internet|isp|ixp|transit|cloud|aws|user|viewer|client|wan-cloud/.test(r)) return 0;
  if (/edge|peering|border|dci|firewall|wan|branch/.test(r)) return 1;
  if (/super|core|spine/.test(r)) return 2;
  if (/leaf|tor|access/.test(r)) return 3;
  if (/mgmt|oob|controller|cloudvision|cvp|telemetry/.test(r)) return 5;
  return 4;
}

export function roleIcon(role = '', label = '', model?: string, catalogIcon?: IconKind): IconKind {
  const s = `${role} ${label}`.toLowerCase();
  const pick: [RegExp, IconKind][] = [
    [/firewall|fw\b/, 'firewall'], [/internet|isp|transit|ixp/, 'internet'], [/cloud|aws|azure|gcp|wan-cloud|mpls/, 'cloud'],
    [/user|viewer|client|customer/, 'user'], [/cdn|oca|cache|edge-node/, 'cdn'], [/gpu|transcod|training/, 'gpu'],
    [/database|\bdb\b|ledger|metadata|core banking/, 'database'], [/storage|object|s3|array|nas/, 'storage'],
    [/queue|kafka|bus/, 'queue'], [/controller|cloudvision|cvp|automation|telemetry/, 'controller'],
  ];
  if (!model) for (const [re, ic] of pick) if (re.test(s)) return ic;
  if (catalogIcon) {
    if (/spine/.test(s)) return 'spine';
    if (/leaf|tor/.test(s)) return 'leaf';
    return catalogIcon;
  }
  for (const [re, ic] of pick) if (re.test(s)) return ic;
  if (/spine/.test(s)) return 'spine';
  if (/leaf|tor/.test(s)) return 'leaf';
  if (/router|edge|peering|border|dci|wan|core/.test(s)) return 'router';
  if (/switch|access|oob/.test(s)) return 'switch';
  if (/server|compute|app|worker/.test(s)) return 'server';
  return 'service';
}

type Tok = { k?: string; v: string; q: boolean };
function tokenize(s: string): Tok[] {
  const out: Tok[] = [];
  const re = /([A-Za-z_][\w.-]*)=(?:"([^"]*)"|'([^']*)'|(\S+))|"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m[1]) out.push({ k: m[1].toLowerCase(), v: m[2] ?? m[3] ?? m[4] ?? '', q: m[2] != null || m[3] != null });
    else if (m[5] != null || m[6] != null) out.push({ v: m[5] ?? m[6] ?? '', q: true });
    else out.push({ v: m[7], q: false });
  }
  return out;
}
const isSpeed = (v: string) => /^(\d+\s*[x×*]\s*)?\d+(\.\d+)?\s*[GMT](b|bps|E)?$/i.test(v);
const normSpeed = (v: string) => v.replace(/\s+/g, '').replace(/[x*]/i, '×').replace(/(bps|b|E)$/i, '');
const asTone = (v?: string): Tone | undefined => (v && TONES.includes(v.toLowerCase() as Tone) ? (v.toLowerCase() as Tone) : undefined);
const asKind = (v: string): LinkKind | undefined => {
  const l = v.toLowerCase();
  return LINK_KINDS.includes(l as LinkKind) ? (l as LinkKind) : KIND_ALIAS[l];
};

function parseLinkAttrs(toks: Tok[], warn: (s: string) => void) {
  let kind: LinkKind | undefined, speed: string | undefined; const labels: string[] = [];
  for (const t of toks) {
    if (t.k === 'kind' || t.k === 'type') kind = asKind(t.v) ?? kind;
    else if (t.k === 'speed' || t.k === 'bw') speed = normSpeed(t.v);
    else if (t.k === 'label') labels.push(t.v);
    else if (t.k) warn(`unknown link attr ${t.k}`);
    else if (t.q) labels.push(t.v);
    else if (asKind(t.v)) kind = asKind(t.v);
    else if (isSpeed(t.v)) speed = normSpeed(t.v);
    else labels.push(t.v);
  }
  return { kind, speed, label: labels.join(' ') || undefined };
}

export function parse(raw: string): Model {
  const text = raw.replace(/^\s*```[\w-]*\s*$/gm, '');
  const m: Model = { title: 'Network diagram', plan: '', groups: [], nodes: [], links: [], meshes: [], flows: [], panels: [], warnings: [] };
  let lines = text.split(/\r?\n/);
  const di = lines.findIndex(l => /^\s*(#+\s*)?DIAGRAM\s*:?\s*$/i.test(l));
  if (di >= 0) {
    m.plan = lines.slice(0, di).filter(l => !/^\s*(#+\s*)?PLAN\s*:?\s*$/i.test(l)).join('\n').trim();
    lines = lines.slice(di + 1);
  }
  // split inline blocks: `zone x "X" { node a ... }` -> separate lines (braces outside quotes only)
  lines = lines.flatMap(l => {
    const out: string[] = []; let cur = ''; let q = false;
    for (const ch of l) {
      if (ch === '"') q = !q;
      if (!q && ch === '{') { out.push(cur + ' {'); cur = ''; continue; }
      if (!q && ch === '}') { if (cur.trim()) out.push(cur); out.push('}'); cur = ''; continue; }
      cur += ch;
    }
    if (cur.trim() || !out.length) out.push(cur);
    return out;
  });
  const stack: string[] = []; // group ids; '__panel' for panel blocks
  let panel: PanelDef | null = null;
  const seen = new Set<string>();
  let order = 0;
  lines.forEach((rawLine, li) => {
    const warn = (s: string) => m.warnings.push(`L${li + 1}: ${s}`);
    let line = rawLine.replace(/\s+(\/\/|%%).*$/, '').trim();
    if (!line || /^(\/\/|%%|#)/.test(line)) return;
    if (/^(PLAN|DIAGRAM)\s*:?$/i.test(line)) return;
    // inside a panel block: raw content until "}"
    if (panel) {
      if (line === '}') { m.panels.push(panel); panel = null; return; }
      const content = line.replace(/^[-*•]\s*/, '');
      if (panel.kind === 'bom' && content.includes('|')) {
        const cells = content.split('|').map(c => c.trim()).filter((c, i, a) => c || (i > 0 && i < a.length - 1));
        if (cells.every(c => /^:?-{2,}:?$/.test(c))) return; // markdown separator
        if (!panel.table) {
          if (/model|qty|quantity|role|sku/i.test(content)) { panel.table = { columns: cells, rows: [] }; return; }
          panel.table = { columns: ['Model', 'Qty', 'Role', 'Notes'].slice(0, Math.max(2, cells.length)), rows: [] };
        }
        panel.table.rows.push(cells);
      } else panel.lines.push(content);
      return;
    }
    if (line === '}') { if (stack.length) stack.pop(); else warn('unbalanced }'); return; }
    const opensBlock = /\{\s*$/.test(line);
    if (opensBlock) line = line.replace(/\{\s*$/, '').trim();
    const head = line.split(/\s+/)[0].toLowerCase().replace(/:$/, '');

    // panels
    if (['bom', 'risks', 'notes', 'note', 'legend'].includes(head)) {
      const toks = tokenize(line).slice(1);
      const kind = head === 'bom' ? 'bom' : head === 'risks' ? 'risks' : 'notes';
      const title = toks.find(t => t.q)?.v ?? (kind === 'bom' ? 'Bill of materials' : kind === 'risks' ? 'Top risks' : 'Notes');
      const p: PanelDef = { kind, title, lines: [] };
      if (opensBlock) panel = p;
      else { const rest = line.replace(/^\S+\s*(:)?\s*/, '').replace(/^"[^"]*"\s*:?\s*/, ''); if (rest) p.lines.push(rest); m.panels.push(p); }
      return;
    }
    if (head === 'title' || head === 'subtitle') {
      const v = line.replace(/^\S+\s*:?\s*/, '').replace(/^"(.*)"$/, '$1');
      if (head === 'title') m.title = v; else m.subtitle = v;
      return;
    }
    if (head === 'direction' || head === 'layout') { warn('layout hints ignored (engine decides)'); return; }

    // groups
    if (GROUP_KW.includes(head)) {
      const toks = tokenize(line).slice(1);
      const id = toks[0]?.v; if (!id) { warn('group without id'); if (opensBlock) stack.push('__bad'); return; }
      const g: GroupDef = { id, label: id, variant: (['site', 'zone', 'tier', 'plane', 'cluster'].includes(head) ? head : head === 'region' || head === 'pop' ? 'site' : 'zone') as GroupDef['variant'], parent: stack.filter(s => s !== '__bad').at(-1) };
      for (const t of toks.slice(1)) {
        if (t.k === 'tone' || t.k === 'color') g.tone = asTone(t.v);
        else if (t.k === 'caption' || t.k === 'desc') g.caption = t.v;
        else if (t.k === 'label') g.label = t.v;
        else if (t.k === 'variant') g.variant = t.v as GroupDef['variant'];
        else if (t.q && g.label === id) g.label = t.v;
        else if (t.q) g.caption = t.v;
      }
      if (seen.has(id)) warn(`duplicate id ${id}`); seen.add(id);
      m.groups.push(g);
      if (opensBlock) stack.push(id);
      return;
    }

    // flows
    if (head === 'flow') {
      const ci = line.indexOf(':', 4);
      let hdr = ci >= 0 ? line.slice(4, ci) : line.slice(4);
      let path = ci >= 0 ? line.slice(ci + 1) : '';
      if (!path && line.includes('->')) { const ai = line.search(/\S+\s*->/); hdr = line.slice(4, ai); path = line.slice(ai); }
      const ht = tokenize(hdr);
      const f: FlowDef = { id: `flow${m.flows.length + 1}`, name: '', hops: [] };
      for (const t of ht) {
        if (t.k === 'tone' || t.k === 'color') f.tone = asTone(t.v);
        else if (t.q) f.name = t.v;
        else if (!t.k) { if (!f.name && ht.length === 1) f.name = t.v; else f.id = t.v; }
      }
      f.name ||= f.id;
      for (const seg of path.split(/\s*->\s*/)) {
        const st = tokenize(seg.trim()); if (!st.length) continue;
        f.hops.push({ node: st[0].v, text: st.slice(1).map(x => x.v).join(' ') || undefined });
      }
      if (f.hops.length < 2) warn('flow needs >=2 nodes'); else m.flows.push(f);
      return;
    }

    // mesh
    if (head === 'mesh') {
      const mm = line.match(/^mesh\s+(.+?)\s*(->|--|<->)\s*(\S+(?:\s*,\s*\S+)*)\s*(.*)$/i);
      if (!mm) { warn(`bad mesh: ${line}`); return; }
      const a = parseLinkAttrs(tokenize(mm[4]), warn);
      m.meshes.push({ id: `mesh${m.meshes.length + 1}`, src: mm[1].split(/\s*,\s*/), dst: mm[3].split(/\s*,\s*/), kind: a.kind ?? 'physical', speed: a.speed, label: a.label });
      return;
    }

    // links (possibly chained)
    if (/\s(->|--|<->|-->)\s/.test(` ${line} `)) {
      const parts = line.split(/\s+(?:->|--|<->|-->)\s+/);
      const directed = /->/.test(line);
      const ids = parts.map((p, i) => (i === parts.length - 1 ? p.trim().split(/\s+/)[0] : p.trim()));
      const attrText = parts[parts.length - 1].trim().split(/\s+/).slice(1).join(' ');
      const a = parseLinkAttrs(tokenize(attrText), warn);
      for (let i = 0; i + 1 < ids.length; i++) {
        if (ids[i].includes('*') || ids[i + 1].includes('*')) { m.meshes.push({ id: `mesh${m.meshes.length + 1}`, src: [ids[i]], dst: [ids[i + 1]], kind: a.kind ?? 'physical', speed: a.speed, label: a.label }); continue; }
        m.links.push({ a: ids[i], b: ids[i + 1], kind: a.kind ?? 'physical', speed: a.speed, label: a.label, directed });
      }
      return;
    }

    // nodes: "node id "Label" attrs"  or  "id "Label" attrs"
    const toks = tokenize(line);
    const start = head === 'node' || head === 'device' ? 1 : 0;
    const id = toks[start]?.v;
    if (!id || toks[start].q || toks[start].k) { warn(`unparsed: ${line.slice(0, 60)}`); return; }
    if (start === 0 && !(toks[1]?.q || toks[1]?.k)) { warn(`unparsed: ${line.slice(0, 60)}`); return; }
    const n: NodeDef = { id, label: id, parent: stack.filter(s => s !== '__bad').at(-1), tier: NaN, order: order++ };
    let tierRaw: string | undefined;
    for (const t of toks.slice(start + 1)) {
      if (!t.k) {
        if (t.q && n.label === id) n.label = t.v;
        else if (t.v.toLowerCase() === 'emphasis' || t.v === '!') n.emphasis = true;
        else if (/^[x×]\d+$/i.test(t.v)) n.count = t.v.replace(/^x/i, '×');
        else if (t.q) n.sub = t.v;
        continue;
      }
      switch (t.k) {
        case 'model': n.model = t.v; break;
        case 'role': n.role = t.v; break;
        case 'tier': case 'rank': tierRaw = t.v; break;
        case 'icon': if (ICONS.includes(t.v as IconKind)) n.icon = t.v as IconKind; else warn(`unknown icon ${t.v}`); break;
        case 'tone': case 'color': n.tone = asTone(t.v); break;
        case 'emphasis': case 'highlight': n.emphasis = !/^(false|no|0)$/i.test(t.v); break;
        case 'count': case 'qty': n.count = t.v.replace(/^x/i, '×').replace(/^(\d)/, '×$1'); break;
        case 'badges': case 'tags': n.badges = t.v.split(',').map(s => s.trim()).filter(Boolean); break;
        case 'sub': case 'sublabel': case 'desc': n.sub = t.v; break;
        case 'label': n.label = t.v; break;
        default: warn(`unknown node attr ${t.k}`);
      }
    }
    if (tierRaw != null) {
      const num = Number(tierRaw);
      n.tier = Number.isFinite(num) ? Math.max(0, Math.min(12, Math.round(num))) : TIER_NAMES[tierRaw.toLowerCase()] ?? NaN;
      if (!Number.isFinite(n.tier)) warn(`unknown tier ${tierRaw}`);
    }
    if (!Number.isFinite(n.tier)) n.tier = roleTier(n.role ?? n.label);
    if (seen.has(id)) { warn(`duplicate id ${id}`); return; }
    seen.add(id);
    m.nodes.push(n);
  });
  if (panel) m.panels.push(panel);
  if (stack.length) m.warnings.push(`unclosed groups: ${stack.join(',')}`);
  return m;
}
