// AREA MAP IR parser: tolerant line DSL -> normalised document. Never throws; every repair is logged.
import { ARISTA, type CatalogDevice } from '../../catalog/arista';
import type { IconKind, LinkKind, Tone } from '../../harness/types';

export type Attrs = Record<string, string>;
export type AreaDecl = {
  id: string; label: string; tone?: Tone; variant: 'site' | 'zone' | 'tier' | 'plane' | 'cluster' | 'none';
  layout: string; justify: string; valign: string; density: string; parent?: string;
  at?: { r: number; c: number; w: number; h: number }; panel?: string; idx: number; caption?: string;
};
export type NodeDecl = {
  id: string; label: string; area: string; model?: string; cat?: CatalogDevice; icon: IconKind; tone?: Tone;
  sub?: string; badges: string[]; emphasis: boolean; count?: number; tier: number; order?: number; idx: number;
};
export type EdgeDecl = { a: string[]; b: string[]; directed: boolean; mesh: boolean; kind: LinkKind; label?: string; speed?: string; dashed: boolean; emphasis: boolean; line: number };
export type FlowDecl = { id: string; title: string; hops: string[]; via?: string[][] }; // via[i]: implied hops of step i+1 (set by the router)
export type RiskDecl = { id: string; on: string[]; sev: string; text: string };
export type Doc = {
  plan: string[]; title: string; frame: number; map: string[][];
  areas: Map<string, AreaDecl>; nodes: Map<string, NodeDecl>; edges: EdgeDecl[]; flows: FlowDecl[]; risks: RiskDecl[];
  bom: { sku: string; qty: number; role?: string }[]; notes: { text: string; on?: string }[];
  aligns: { a: string; b: string; axis: 'x' | 'y' }[]; repairs: string[];
};

const TONES: Tone[] = ['neutral', 'blue', 'green', 'amber', 'red', 'purple', 'teal', 'slate', 'pink'];
const ICONS: IconKind[] = ['router', 'switch', 'spine', 'leaf', 'server', 'cloud', 'internet', 'firewall', 'storage', 'gpu', 'service', 'controller', 'cdn', 'user', 'queue', 'database'];
const KINDS: LinkKind[] = ['physical', 'lag', 'overlay', 'flow', 'mgmt', 'replication', 'peering', 'wan'];
const KIND_ALIAS: Record<string, LinkKind> = { cable: 'physical', bgp: 'peering', evpn: 'overlay', vxlan: 'overlay', oob: 'mgmt', telemetry: 'mgmt', dci: 'wan', transit: 'wan', repl: 'replication', mlag: 'lag' };
const ICON_ALIAS: Record<string, IconKind> = { app: 'service', api: 'service', db: 'database', cloudvision: 'controller', cvp: 'controller', isp: 'internet', users: 'user', client: 'user', bucket: 'storage', fw: 'firewall', host: 'server', compute: 'server', tor: 'leaf', core: 'spine', kafka: 'queue', mq: 'queue' };
const FRAMES: Record<string, number> = { '16:9': 16 / 9, '4:3': 4 / 3, a4l: 1.414, wide: 2.2, '3:2': 1.5 };

export function tokenize(line: string): string[] {
  const out: string[] = []; let cur = ''; let q = false;
  for (const ch of line) {
    if (ch === '"' || ch === '“' || ch === '”') { q = !q; cur += '"'; continue; }
    if (!q && /\s/.test(ch)) { if (cur) out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
const unq = (s: string) => s.replace(/^"|"$/g, '');

function splitAttrs(toks: string[]) {
  const attrs: Attrs = {}; const flags = new Set<string>(); let label: string | undefined; const bare: string[] = [];
  for (const t of toks) {
    const m = t.match(/^([a-zA-Z_]+)=(.*)$/);
    if (m) attrs[m[1].toLowerCase()] = unq(m[2]);
    else if (t.startsWith('"')) label = label === undefined ? unq(t) : label + ' ' + unq(t);
    else bare.push(t);
  }
  for (const b of bare) flags.add(b.toLowerCase());
  return { attrs, flags, label };
}

export function expandRange(id: string): { ids: string[]; idx: number[] } {
  const m = id.match(/^(.*)\[(\d+)\.\.(\d+)\](.*)$/);
  if (!m) return { ids: [id], idx: [0] };
  const a = +m[2], b = Math.min(+m[3], +m[2] + 31); const ids: string[] = [], idx: number[] = [];
  for (let i = a; i <= b; i++) { ids.push(`${m[1]}${i}${m[4]}`); idx.push(i); }
  return { ids, idx };
}

export function resolveSku(sku: string): CatalogDevice | undefined {
  const s = sku.toUpperCase().replace(/^DCS-/, '').replace(/[^0-9A-Z]/g, '');
  const exact = ARISTA.find(d => d.model.toUpperCase() === s);
  if (exact) return exact;
  // longest catalog model that is a prefix of sku, or sku prefix of model
  const cands = ARISTA.filter(d => s.startsWith(d.model.toUpperCase()) || d.model.toUpperCase().startsWith(s)).sort((a, b) => b.model.length - a.model.length);
  return cands[0];
}

const tone = (v: string | undefined, rep: string[], ctx: string): Tone | undefined => {
  if (!v) return undefined; const t = v.toLowerCase() as Tone;
  if (TONES.includes(t)) return t; rep.push(`BAD_TONE ${ctx} "${v}" dropped`); return undefined;
};

export function parse(irText: string): Doc {
  const doc: Doc = { plan: [], title: 'Untitled', frame: 16 / 9, map: [], areas: new Map(), nodes: new Map(), edges: [], flows: [], risks: [], bom: [], notes: [], aligns: [], repairs: [] };
  const rep = doc.repairs;
  const text = irText.replace(/^\s*```[a-z]*\s*$/gim, '');
  const lines = text.split(/\r?\n/);
  let inMap = false; let declIdx = 0;
  const nodeLines: { toks: string[]; ln: number }[] = [];
  const edgeLines: { toks: string[]; ln: number; mesh: boolean }[] = [];
  for (let ln = 0; ln < lines.length; ln++) {
    const raw = lines[ln]; const line = raw.trim();
    if (!line) continue;
    if (inMap) {
      if (/^end\b/i.test(line)) { inMap = false; continue; }
      if (/[="]|--|->|>|:/.test(line) || line.split(/\s+/).length > 8 || /^(title|frame)\b/.test(line)) { inMap = false; rep.push('MAP_NO_END map closed implicitly'); }
      else { doc.map.push(line.split(/[\s|]+/).filter(Boolean)); continue; }
    }
    if (line.startsWith('#') || line.startsWith('//')) { if (!doc.map.length && !doc.areas.size) doc.plan.push(line.replace(/^(#|\/\/)\s?/, '')); continue; }
    const toks = tokenize(line); const kw = toks[0].toLowerCase();
    try {
      if (kw === 'title') doc.title = unq(toks.slice(1).join(' '));
      else if (kw === 'frame') doc.frame = FRAMES[(toks[1] ?? '').toLowerCase()] ?? (rep.push(`BAD_FRAME "${toks[1]}" -> 16:9`), 16 / 9);
      else if (kw === 'map') { if (doc.map.length) rep.push('MAP_TWICE second map appended'); inMap = true; }
      else if (kw === 'area') {
        const id = toks[1]; const { attrs, label } = splitAttrs(toks.slice(2));
        if (!id) { rep.push(`L${ln + 1} area without id`); continue; }
        let at: AreaDecl['at'];
        if (attrs.at) {
          const m = attrs.at.match(/r(\d+)c(\d+)/i); const s = (attrs.span ?? '1x1').match(/(\d+)x(\d+)/);
          if (m) at = { r: +m[1] - 1, c: +m[2] - 1, w: s ? +s[1] : 1, h: s ? +s[2] : 1 };
          else rep.push(`BAD_AT area ${id} "${attrs.at}" ignored`);
        }
        const variant = (attrs.variant ?? (attrs.panel ? 'none' : 'zone')).toLowerCase();
        doc.areas.set(id, {
          id, label: label ?? attrs.label ?? '', tone: tone(attrs.tone, rep, `area ${id}`),
          variant: (['site', 'zone', 'tier', 'plane', 'cluster', 'none'].includes(variant) ? variant : 'zone') as AreaDecl['variant'],
          layout: (attrs.layout ?? 'row').toLowerCase(), justify: attrs.justify ?? 'center', valign: attrs.valign ?? 'center',
          density: attrs.density ?? 'normal', parent: attrs.in, at, panel: attrs.panel, idx: declIdx++, caption: attrs.caption,
        });
        for (const k of Object.keys(attrs)) if (!['tone', 'variant', 'layout', 'justify', 'valign', 'density', 'in', 'at', 'span', 'panel', 'label', 'caption'].includes(k)) rep.push(`UNKNOWN_ATTR area ${id} ${k}`);
      }
      else if (kw === 'node') nodeLines.push({ toks, ln });
      else if (kw === 'link' || kw === 'mesh') edgeLines.push({ toks, ln, mesh: kw === 'mesh' });
      else if (kw === 'flow') {
        const m = line.match(/^flow\s+(\S+)\s+"([^"]*)"\s*:\s*(.+)$/i) ?? line.match(/^flow\s+(\S+)\s*:\s*(.+)$/i);
        if (!m) { rep.push(`L${ln + 1} BAD_FLOW`); continue; }
        const hops = (m.length === 4 ? m[3] : m[2]).split(/\s*(?:>|->|→)\s*/).map(s => s.trim()).filter(Boolean);
        doc.flows.push({ id: m[1], title: m.length === 4 ? m[2] : m[1], hops });
      }
      else if (kw === 'risk') {
        const { attrs, label } = splitAttrs(toks.slice(2));
        doc.risks.push({ id: toks[1], on: (attrs.on ?? '').split(',').filter(Boolean), sev: (attrs.sev ?? 'med').toLowerCase(), text: label ?? '' });
      }
      else if (kw === 'bom') {
        const { attrs } = splitAttrs(toks.slice(2));
        doc.bom.push({ sku: toks[1], qty: parseInt(attrs.qty ?? '1') || 1, role: attrs.role });
      }
      else if (kw === 'note') { const { attrs, label } = splitAttrs(toks.slice(1)); if (label) doc.notes.push({ text: label, on: attrs.on }); }
      else if (kw === 'align') {
        const m = line.match(/^align\s+(\S+)\s+with\s+(\S+)(?:\s+on=(x|y))?/i);
        if (m) doc.aligns.push({ a: m[1], b: m[2], axis: (m[3] ?? 'x') as 'x' | 'y' }); else rep.push(`L${ln + 1} BAD_ALIGN`);
      }
      else if (kw === 'end') { /* stray */ }
      else if (/^[a-z0-9_.\-\s]+$/i.test(line) && doc.map.length === 0 && !doc.areas.size && toks.length > 1 && toks.length <= 6) {
        rep.push(`L${ln + 1} map row without "map" keyword accepted`); doc.map.push(toks);
      }
      else rep.push(`L${ln + 1} SKIPPED "${line.slice(0, 50)}"`);
    } catch (e) { rep.push(`L${ln + 1} ERROR ${(e as Error).message}`); }
  }

  // Nodes (after areas, so in= can be validated)
  const firstArea = [...doc.areas.values()].find(a => !a.panel)?.id;
  for (const { toks, ln } of nodeLines) {
    const { attrs, flags, label } = splitAttrs(toks.slice(2));
    const r = expandRange(toks[1] ?? `n${ln}`);
    let area: string | undefined = attrs.in;
    if (!area || !doc.areas.has(area) || doc.areas.get(area)!.panel) {
      if (area && !doc.areas.has(area)) {
        // auto-create area that only appears in the map
        if (doc.map.some(row => row.includes(area!))) { doc.areas.set(area!, mkArea(area!, declIdx++)); rep.push(`AREA_AUTO ${area} (used by node, not declared)`); }
        else { rep.push(`NODE_AREA ${toks[1]} in=${area} unknown -> ${firstArea}`); area = firstArea; }
      } else { rep.push(`NODE_AREA ${toks[1]} ${area ? 'in panel area' : 'missing in='} -> ${firstArea}`); area = firstArea; }
    }
    if (!area) { area = '_main'; if (!doc.areas.has(area)) doc.areas.set(area, mkArea(area, declIdx++)); }
    const cat = attrs.sku ? resolveSku(attrs.sku) : undefined;
    if (attrs.sku && !cat) rep.push(`SKU_UNKNOWN ${toks[1]} "${attrs.sku}" kept as text`);
    else if (cat && cat.model.toUpperCase() !== attrs.sku!.toUpperCase()) rep.push(`SKU_FUZZY ${toks[1]} "${attrs.sku}" -> ${cat.model}`);
    let icon: IconKind = cat?.icon ?? 'switch';
    if (attrs.icon) { const k = attrs.icon.toLowerCase(); const ic = (ICONS.includes(k as IconKind) ? k : ICON_ALIAS[k]) as IconKind | undefined; if (ic) icon = ic; else rep.push(`BAD_ICON ${toks[1]} "${attrs.icon}"`); }
    else if (!cat) icon = 'service';
    const badges: string[] = [];
    if (attrs.badges) badges.push(...attrs.badges.split(',').map(s => s.trim()).filter(Boolean));
    if (cat?.buffer === 'deep' && !badges.some(b => /voq|deep/i.test(b))) badges.unshift('VOQ');
    r.ids.forEach((id, k) => {
      if (doc.nodes.has(id)) rep.push(`DUP_NODE ${id} redefined`);
      const lab = (label ?? id).replaceAll('{i}', String(r.idx[k]));
      doc.nodes.set(id, {
        id, label: lab, area: area!, model: cat?.model ?? attrs.sku, cat, icon, tone: tone(attrs.tone, rep, `node ${id}`),
        sub: attrs.sub?.replaceAll('{i}', String(r.idx[k])), badges: [...badges], emphasis: flags.has('emphasis'),
        count: attrs.count ? parseInt(attrs.count) || undefined : undefined, tier: parseInt(attrs.tier ?? '0') || 0,
        order: attrs.order ? +attrs.order : undefined, idx: declIdx++,
      });
    });
    for (const k of Object.keys(attrs)) if (!['in', 'sku', 'icon', 'tone', 'sub', 'badges', 'count', 'tier', 'order', 'pair', 'label'].includes(k)) rep.push(`UNKNOWN_ATTR node ${toks[1]} ${k}`);
  }

  // Edges
  for (const { toks, ln, mesh } of edgeLines) {
    const opI = toks.findIndex((t, i) => i > 0 && /^(->|--|<->|→|—)$/.test(t));
    if (opI < 2) { rep.push(`L${ln + 1} BAD_EDGE "${toks.join(' ').slice(0, 50)}"`); continue; }
    const aS = toks.slice(1, opI).join(''), bS = toks[opI + 1];
    if (!bS) { rep.push(`L${ln + 1} BAD_EDGE no target`); continue; }
    const { attrs, flags, label } = splitAttrs(toks.slice(opI + 2));
    const ends = (s: string) => s.split(',').filter(Boolean).flatMap(x => expandRange(x).ids);
    const k = (attrs.kind ?? 'physical').toLowerCase();
    const kind: LinkKind = (KINDS.includes(k as LinkKind) ? k : KIND_ALIAS[k]) as LinkKind ?? (rep.push(`BAD_KIND L${ln + 1} "${k}" -> physical`), 'physical');
    doc.edges.push({ a: ends(aS), b: ends(bS), directed: toks[opI] === '->' || toks[opI] === '→', mesh, kind, label: label ?? attrs.label, speed: attrs.speed, dashed: flags.has('dashed'), emphasis: flags.has('emphasis'), line: ln + 1 });
  }
  return doc;
}

export function mkArea(id: string, idx: number): AreaDecl {
  return { id, label: id, variant: 'zone', layout: 'row', justify: 'center', valign: 'center', density: 'normal', idx };
}
