// Canvas write operations. Each op edits a DRAFT copy of the canvas state:
//   engine docs (state.ir): edit the IR text (irtext.ts) -> recompile with user pins (src/copilot/irdoc.ts)
//   plain docs:              edit doc nodes/edges -> relational placement + container growth + re-routing (geometry.ts)
// Ops never take coordinates. They throw OpError with guidance on bad input; the session turns that into a tool result
// and checks hard lints + quality gates with per-op rollback.
import type { AppDiagram, DEdge, DNode, DeviceData, IconKind, LinkKind, Tone } from '../../src/harness/types';
import type { CanvasState, Pins } from '../../src/copilot/protocol';
import { sortParents } from '../../src/copilot/protocol';
import { boxesOf, childrenOf, fitContainers, fitOne, gatesOf, GAP, makeRoom, space, PAD, place, rerouteEdges, rowsOf, separate, settle, shrinkToContent, sizeOf, unionBox, type Side } from '../../src/copilot/geometry';
import { renderIR } from '../../src/copilot/irdoc';
import { measure } from '../../src/concepts/tier-rails/layout';
import { ICONS, matchModel, TONES } from '../../src/concepts/tier-rails/parse';
import { applyOps, applyOpText } from '../ops';
import { hardLints, lintsOf } from '../validate';
import { matchSku, type DeviceCatalog } from '../knowledge';
import { Dsl, OpError, itemToken, siteHeader, specOf, LINK_OPS, type ItemSpec } from './irtext';
import { buildModel, type CanvasModel, type El } from './model';

export { OpError };
export type Draft = { state: CanvasState; changes: string[]; created: string[]; warnings: string[] };
export type Ctx = { catalog: DeviceCatalog };

export const SIDES = ['right', 'left', 'below', 'above'] as const;
export const ROLE_ICONS = ICONS;
export const LINK_KINDS = ['physical', 'lag', 'overlay', 'mgmt', 'replication', 'wan', 'peering'] as const;
const SERVICE_ICONS = new Set(['internet', 'cloud', 'service', 'server', 'storage', 'gpu', 'user', 'database', 'queue', 'cdn', 'controller', 'firewall']);

// ---------------------------------------------------------------- resolution helpers (errors carry guidance)
export function resolveEl(m: CanvasModel, ref: string, kinds?: El['kind'][]): El {
  const r = ref.trim();
  const ok = (e?: El) => !!e && (!kinds || kinds.includes(e.kind));
  let e = m.byId.get(r);
  if (!ok(e)) e = m.els.find(x => x.members?.includes(r)) ?? m.els.find(x => x.id === r.replace(/~grp$/, ''));
  if (!ok(e)) { const c = m.els.filter(x => ok(x) && (x.label.toLowerCase() === r.toLowerCase() || x.id.endsWith('.' + r))); if (c.length === 1) e = c[0]; }
  if (ok(e)) return e!;
  const want = kinds?.join('/') ?? 'element';
  const sug = m.els.filter(x => ok(x) && (x.id.includes(r) || r.includes(x.id.split('.').pop()!) || x.label.toLowerCase().includes(r.toLowerCase()))).slice(0, 5).map(x => x.id);
  throw new OpError(`unknown ${want} "${ref}".${sug.length ? ` Did you mean: ${sug.join(', ')}?` : ' Use find_elements to look it up.'}`);
}
/** readable id from a label: whole words while ≤ 12 chars ("DDoS scrubber" -> ddosscrubber, "Scrubbing center" -> scrubbing) */
export const slug = (s: string) => {
  const words = s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean); let out = '';
  for (const w of words) { if (out && (out + w).length > 12) break; out += w; }
  return out.slice(0, 12) || 'n';
};
const uniq = (base: string, taken: (id: string) => boolean) => { if (!taken(base)) return base; for (let i = 2; ; i++) if (!taken(`${base}${i}`)) return `${base}${i}`; };
const tone = (t?: string) => (t && (TONES as string[]).includes(t) ? (t as Tone) : undefined);
const icon = (t?: string) => (t && (ICONS as string[]).includes(t) ? (t as IconKind) : undefined);

function normModel(raw: string | undefined, ctx: Ctx, d: Draft) {
  if (!raw) return undefined;
  const m = matchSku(raw, ctx.catalog);
  if (!m) { d.warnings.push(`model "${raw}" is not in the device catalog: kept as text, no SKU colour/badges`); return raw; }
  if (m.how !== 'exact') d.warnings.push(`model "${raw}" matched catalog SKU ${m.device.sku} (${m.how})`);
  return m.device.sku;
}

// ---------------------------------------------------------------- commit helpers
async function commitIR(d: Draft, dsl: Dsl, dropPinsOf: string[] = []) {
  const before = d.state.ir!; const text = dsl.text();
  const strip = (l: string) => l.replace(/^L\d+\s+/, '');
  const h0 = new Set(hardLints(await lintsOf(before)).map(strip));
  const added = hardLints(await lintsOf(text)).map(strip).filter(l => !h0.has(l));
  if (added.length) throw new OpError(`rejected by the engine (rolled back): ${added.slice(0, 3).join('; ')}`);
  const pins: Pins = { ...(d.state.pins ?? {}) };
  for (const id of Object.keys(pins)) if (dropPinsOf.some(p => id === p || id.startsWith(p + '.') || id === `${p}~grp`)) delete pins[id];
  const r = await renderIR(text, pins, d.state.doc);
  if (r.droppedPins.length) d.warnings.push(`dropped pins of removed elements: ${r.droppedPins.join(', ')}`);
  d.state = { doc: r.doc, ir: text, ...(Object.keys(r.pins).length ? { pins: r.pins } : {}) };
}
function commitDoc(d: Draft, before: AppDiagram, touched: string[]) { settle(before, d.state.doc, touched); }
const cloneDoc = (doc: AppDiagram): AppDiagram => structuredClone(doc);
const nodeOf = (doc: AppDiagram, id: string) => doc.nodes.find(n => n.id === id);

function plainDeviceData(label: string, model: string | undefined, ic: IconKind | undefined, o: { tone?: Tone; badges?: string[]; sub?: string }): DeviceData {
  const cat = model ? matchModel(model) : undefined;
  const data: DeviceData = {
    label, model, sublabel: o.sub, icon: ic ?? cat?.icon ?? 'switch',
    tone: o.tone ?? (cat ? (cat.series === 'R' ? 'amber' : cat.series === 'X' ? 'blue' : 'slate') : undefined),
    badges: o.badges ?? (cat?.series === 'R' ? ['deep buffer'] : undefined),
  };
  const s = measure(data); data.width = s.w; data.height = s.h;
  return Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) as DeviceData;
}

// ================================================================ add_node
export type AddNodeIn = { label: string; model?: string; role?: string; group?: string; row?: string; anchor?: string; side?: Side; redundant?: boolean; count?: number; sublabel?: string; badges?: string[]; id?: string };
export async function addNode(d: Draft, i: AddNodeIn, ctx: Ctx) {
  const m = buildModel(d.state);
  const anchor = i.anchor ? resolveEl(m, i.anchor, ['node', 'group']) : undefined;
  const group = i.group ? resolveEl(m, i.group, ['group']) : undefined;
  const model = normModel(i.model, ctx, d); const ic = icon(i.role);
  if (i.role && !ic) d.warnings.push(`role "${i.role}" is not an icon (${ICONS.join(', ')}): ignored`);
  if (m.isIR) {
    const dsl = new Dsl(d.state.ir!); dsl.materializeAll(); const ir = dsl.ir();
    let site: string, cluster: string | undefined, tier: string | undefined;
    if (group) { if (group.groupKind === 'cluster') { cluster = group.id; site = group.parent!; tier = group.row; } else site = group.id; }
    else if (anchor?.kind === 'node') { site = anchor.id.split('.')[0]; }
    else if (anchor?.kind === 'group') { site = anchor.groupKind === 'cluster' ? anchor.parent! : anchor.id; }
    else throw new OpError('say where the node goes: group=<group id> (optionally row=<tier>) or anchor=<node id> + side');
    const s = ir.sites.find(x => x.id === site)!;
    const order = ir.tiers.map(t => t.id);
    const side = i.side ?? 'right';
    if (i.row) tier = i.row.toLowerCase().replace(/^row\s*/, '');
    else if (anchor?.kind === 'node' && anchor.id.startsWith(site + '.')) {
      const at = order.indexOf(anchor.row!);
      tier = side === 'below' ? order[at + 1] ?? anchor.row : side === 'above' ? order[Math.max(0, at - 1)] : anchor.row;
    }
    tier ??= s.rows[s.rows.length - 1]?.tier ?? 'svc';
    const kind: ItemSpec['kind'] = i.redundant ? 'pair' : !model && ic && SERVICE_ICONS.has(ic) ? 'svc' : 'dev';
    const taken = new Set(dsl.ids(ir).keys());
    const id = uniq(slug(i.id?.split('.').pop() ?? i.label), x => taken.has(`${site}.${x}`));
    const tok = itemToken({ kind, id, label: i.label, model, icon: ic, count: i.count, badges: i.badges, sub: i.sublabel });
    const sameRow = anchor?.kind === 'node' && anchor.row === tier && anchor.id.startsWith(site + '.') && (side === 'left' || side === 'right');
    if (cluster && !sameRow) dsl.insertIntoCluster(site, cluster.slice(site.length + 1), tok);
    else dsl.insertItem(site, tier, tok, sameRow ? { anchor: anchor!.id.slice(site.length + 1).replace(/\.[12]$/, ''), after: side === 'right' } : undefined);
    await commitIR(d, dsl);
    const uid = `${site}.${id}`; d.created.push(uid);
    d.changes.push(`Added ${kind === 'pair' ? 'pair' : 'node'} ${uid} "${i.label}"${model ? ` ${model}` : ''} in ${cluster ?? site} (row ${tier})`);
    return;
  }
  // plain doc
  const doc = d.state.doc; const before = cloneDoc(doc);
  const parent = group?.id ?? (anchor ? (anchor.kind === 'group' && !i.side ? anchor.id : anchor.parent) : undefined);
  const data = plainDeviceData(i.label, model, ic, { badges: i.badges, sub: i.sublabel });
  if (i.count && i.count > 1) data.sublabel = [`×${i.count}`, data.sublabel].filter(Boolean).join(' · ');
  const ids = new Set(doc.nodes.map(n => n.id));
  const mk = (suffix = '') => uniq((i.id ?? (parent ? `${parent}.${slug(i.label)}` : slug(i.label))) + suffix, x => ids.has(x));
  const anchorId = anchor && anchor.kind === 'node' && anchor.parent === parent ? anchor.id : undefined;
  const id = mk(); ids.add(id);
  const wasEmpty = !!parent && !doc.nodes.some(n => n.parentId === parent);
  const pos = place(doc, { parent, anchor: anchorId, side: i.side, size: { w: data.width!, h: data.height! }, insert: true });
  doc.nodes.push({ id, type: 'device', parentId: parent, position: pos, data } as DNode);
  const created = [id];
  if (i.redundant) {
    const id2 = mk(); const data2 = { ...data, label: `${i.label} 2` }; data.label = `${i.label} 1`;
    const p2 = place(doc, { parent, anchor: id, side: 'right', size: { w: data.width!, h: data.height! }, insert: true });
    doc.nodes.push({ id: id2, type: 'device', parentId: parent, position: p2, data: data2 } as DNode);
    doc.edges.push({ id: uniqEdge(doc, `${id}--${id2}`), source: id, target: id2, type: 'link', data: { kind: 'lag', label: 'MLAG' } });
    created.push(id2);
  }
  doc.nodes.forEach(n => { if (!n.parentId) delete (n as { parentId?: string }).parentId; });
  if (wasEmpty) shrinkToContent(doc, parent!); // a group created empty has a default size: wrap it around its first node
  commitDoc(d, before, created);
  d.created.push(...created);
  d.changes.push(`Added node${created.length > 1 ? 's' : ''} ${created.join(', ')} "${i.label}"${model ? ` ${model}` : ''}${parent ? ` in ${parent}` : ''}`);
}
const uniqEdge = (doc: AppDiagram, base: string) => uniq(base, x => doc.edges.some(e => e.id === x));

// ================================================================ update_nodes
export type UpdateNodesIn = { ids: string[]; label?: string; model?: string; role?: string; sublabel?: string; badges?: string[]; tone?: string; count?: number; redundant?: boolean };
export async function updateNodes(d: Draft, i: UpdateNodesIn, ctx: Ctx) {
  const m = buildModel(d.state);
  const els = [...new Map(i.ids.map(r => resolveEl(m, r, ['node'])).map(e => [e.id, e])).values()];
  const model = normModel(i.model, ctx, d); const ic = icon(i.role);
  const what = [i.label !== undefined && `label "${i.label}"`, model && `model ${model}`, ic && `role ${ic}`, i.sublabel !== undefined && `sublabel "${i.sublabel}"`, i.badges && `badges [${i.badges.join(', ')}]`, tone(i.tone) && `tone ${i.tone}`, i.count && `count x${i.count}`, i.redundant !== undefined && (i.redundant ? 'made a redundant pair' : 'made single')].filter(Boolean).join(', ');
  if (!what) throw new OpError('nothing to change: give at least one of label, model, role, sublabel, badges, tone, count');
  if (els.length > 1 && i.label) d.warnings.push('the same label was applied to several nodes');
  if (m.isIR) {
    const dsl = new Dsl(d.state.ir!); dsl.materializeAll();
    for (const e of els) {
      const loc = dsl.locate(e.id); const sp = specOf(loc.item);
      if (i.label !== undefined) sp.label = i.label; if (model) sp.model = model; if (ic) sp.icon = ic; if (i.sublabel !== undefined) sp.sub = i.sublabel || undefined;
      if (i.badges) sp.badges = i.badges; if (tone(i.tone)) sp.tone = i.tone; if (i.count) sp.count = i.count;
      if (i.redundant === true) sp.kind = 'pair'; else if (i.redundant === false && sp.kind === 'pair') sp.kind = sp.model ? 'dev' : 'svc';
      dsl.replaceItem(loc.site.id, loc.item.id, itemToken(sp));
    }
    await commitIR(d, dsl);
  } else {
    const doc = d.state.doc; const before = cloneDoc(doc);
    for (const e of els) {
      const n = nodeOf(doc, e.id)!; const old = n.data as DeviceData;
      const nd = plainDeviceData(i.label ?? old.label, model ?? old.model, ic ?? old.icon, { tone: tone(i.tone) ?? (model ? undefined : old.tone), badges: i.badges ?? (model ? undefined : old.badges), sub: i.sublabel ?? old.sublabel });
      n.data = { ...old, ...nd };
      if (i.redundant === true && !doc.edges.some(x => (x.source === n.id || x.target === n.id) && x.data?.kind === 'lag')) {
        // plain docs: a pair is two boxes + a peer link; the twin gets the same links (dual-homed) and sits right of it
        const id2 = uniq(`${n.id}b`, x => doc.nodes.some(y => y.id === x)); const size = sizeOf(n);
        const p2 = place(doc, { parent: n.parentId, anchor: n.id, side: 'right', size, insert: true });
        doc.nodes.push({ ...structuredClone(n), id: id2, position: p2, data: { ...n.data, label: `${(n.data as DeviceData).label} B` } } as DNode);
        for (const x of doc.edges.filter(x => (x.source === n.id || x.target === n.id) && x.data?.kind !== 'flow')) { const c = structuredClone(x) as DEdge; if (c.source === n.id) c.source = id2; else c.target = id2; c.id = uniqEdge(doc, `${c.source}--${c.target}`); doc.edges.push(c); }
        doc.edges.push({ id: uniqEdge(doc, `${n.id}--${id2}`), source: n.id, target: id2, type: 'link', data: { kind: 'lag', label: 'MLAG' } });
        d.created.push(id2); makeRoom(doc, id2); fitContainers(doc, id2);
      } else if (i.redundant === false && !m.isIR) d.warnings.push('plain docs: a pair is two boxes; remove the twin with remove_elements if the user wants a single device');
      makeRoom(doc, n.id);
    }
    commitDoc(d, before, els.map(e => e.id));
  }
  d.changes.push(`Updated ${els.map(e => e.id).join(', ')}: ${what}`);
}

// ================================================================ links
export type AddLinkIn = { from: string; to: string; kind?: string; label?: string };
export async function addLink(d: Draft, i: AddLinkIn) {
  const m = buildModel(d.state);
  const a = resolveEl(m, i.from, ['node', 'group']), b = resolveEl(m, i.to, ['node', 'group']);
  if (a.id === b.id) throw new OpError('a link needs two different endpoints');
  const kind = (LINK_KINDS as readonly string[]).includes(i.kind ?? '') ? i.kind! : 'physical';
  const memberRef = (ref: string, e: El) => (e.members?.includes(ref) ? ref : e.id);
  const ra = memberRef(i.from, a), rb = memberRef(i.to, b);
  const exists = m.els.find(e => e.kind === 'link' && ((e.a === ra && e.b === rb) || (e.a === rb && e.b === ra)) && e.linkKind === kind);
  if (exists) throw new OpError(`link ${exists.id} already connects ${ra} and ${rb} (${kind}). Use update_link to change it.`);
  if (m.isIR) {
    const dsl = new Dsl(d.state.ir!); dsl.materializeAll();
    dsl.insertGlobal(`${ra} ${LINK_OPS[kind]} ${rb}${i.label ? ` "${i.label.replace(/"/g, "'")}"` : ''}`);
    await commitIR(d, dsl);
    d.created.push(`${ra}--${rb}`);
  } else {
    const doc = d.state.doc; const before = cloneDoc(doc);
    const id = uniqEdge(doc, `${ra}--${rb}`);
    doc.edges.push({ id, source: ra, target: rb, type: 'link', data: { kind: kind as LinkKind, ...(i.label ? { label: i.label } : {}) } });
    commitDoc(d, before, []); d.created.push(id);
  }
  d.changes.push(`Added link ${ra} → ${rb} (${kind}${i.label ? `, "${i.label}"` : ''})`);
}

export type UpdateLinkIn = { id: string; kind?: string; label?: string; from?: string; to?: string };
export async function updateLink(d: Draft, i: UpdateLinkIn) {
  const m = buildModel(d.state);
  const l = resolveLink(m, i.id);
  const kind = i.kind && (LINK_KINDS as readonly string[]).includes(i.kind) ? i.kind : undefined;
  if (i.kind && !kind) throw new OpError(`unknown link kind "${i.kind}": use one of ${LINK_KINDS.join(', ')}`);
  const na = i.from ? resolveEl(m, i.from, ['node', 'group']) : undefined, nb = i.to ? resolveEl(m, i.to, ['node', 'group']) : undefined;
  if (m.isIR) {
    const dsl = new Dsl(d.state.ir!); dsl.materializeAll();
    const link = dsl.links().find(x => x.id === l.id); if (!link) throw new OpError(`link ${l.id} is not editable`);
    const idx = link.line - 1; const old = dsl.lines[idx]; const indent = /^\s*/.exec(old)![0];
    const op = kind ? LINK_OPS[kind] : link.op; const label = i.label !== undefined ? i.label : link.label;
    const lab = label ? ` "${label.replace(/"/g, "'")}"` : '';
    if (link.mesh) { if (na || nb) throw new OpError('a mesh connects two whole rows: remove it and add single links instead'); dsl.lines[idx] = `${indent}mesh ${link.ta} ${op} ${link.tb}${lab}`; }
    else {
      const a = na?.id ?? link.a, b = nb?.id ?? link.b; const line = `${a} ${op} ${b}${lab}`;
      if (indent && (na || nb)) { dsl.lines.splice(idx, 1); dsl.insertGlobal(line); } else dsl.lines[idx] = indent + line;
    }
    await commitIR(d, dsl);
  } else {
    const doc = d.state.doc; const before = cloneDoc(doc); const e = doc.edges.find(x => x.id === l.id)!;
    if (na) e.source = na.id; if (nb) e.target = nb.id;
    e.data = { ...(e.data ?? {}), ...(kind ? { kind: kind as LinkKind } : {}), ...(i.label !== undefined ? { label: i.label || undefined } : {}) };
    commitDoc(d, before, []);
  }
  d.changes.push(`Updated link ${l.id}: ${[kind && `kind ${kind}`, i.label !== undefined && `label "${i.label}"`, na && `from ${na.id}`, nb && `to ${nb.id}`].filter(Boolean).join(', ') || 'no change'}`);
}
function resolveLink(m: CanvasModel, ref: string): El {
  const e = m.byId.get(ref); if (e?.kind === 'link') return e;
  const [a, b] = ref.split(/\s*(?:--|->|→)\s*/);
  if (a && b) {
    const c = m.els.filter(x => x.kind === 'link' && ((x.a === a && x.b === b) || (x.a === b && x.b === a) || (x.a?.startsWith(a) && x.b?.startsWith(b))));
    if (c.length === 1) return c[0];
    if (c.length > 1) throw new OpError(`"${ref}" matches several links: ${c.map(x => x.id).join(', ')}`);
  }
  throw new OpError(`unknown link "${ref}". Link ids are listed under LINKS in the canvas snapshot (or use find_elements kind=link).`);
}

// ================================================================ annotations (text / note / panel row)
export type AnnotationIn = { kind: 'text' | 'note' | 'panel_row'; text: string; anchor?: string; side?: Side; title?: string; panel?: string; cells?: string[] };
export async function addAnnotation(d: Draft, i: AnnotationIn) {
  const m = buildModel(d.state);
  if (i.kind === 'panel_row') {
    if (m.isIR) {
      const key = (i.panel ?? 'notes').replace(/^panel:/, '');
      let text: string; try { text = applyOpText(d.state.ir!, { op: 'add_panel_row', panel: key, ...(i.cells?.length ? { cells: i.cells } : { text: i.text }), ...(i.title ? { title: i.title } : {}) } as never); }
      catch (e) { throw new OpError((e as Error).message); }
      const dsl = new Dsl(text); await commitIR(d, dsl);
      d.changes.push(`Added a row to panel ${key}: ${i.cells?.join(' | ') ?? i.text}`); return;
    }
    const doc = d.state.doc; const before = cloneDoc(doc);
    const p = i.panel ? resolveEl(m, i.panel, ['panel']) : m.els.find(e => e.kind === 'panel');
    if (!p) throw new OpError('no panel on this canvas: use kind=note to create one');
    const n = nodeOf(doc, p.id)!; const nd = n.data as { lines?: string[]; table?: { columns: string[]; rows: string[][] } };
    if (nd.table) nd.table.rows.push(nd.table.columns.map((_, k) => i.cells?.[k] ?? (k === 0 ? i.text : '')));
    else nd.lines = [...(nd.lines ?? []), i.text];
    makeRoom(doc, n.id); commitDoc(d, before, [n.id]);
    d.changes.push(`Added a row to panel ${p.id}: ${i.cells?.join(' | ') ?? i.text}`); return;
  }
  const doc = d.state.doc; const before = cloneDoc(doc);
  const anchor = i.anchor ? resolveEl(m, i.anchor, ['node', 'group', 'panel', 'text', 'note', 'link']) : undefined;
  const anchorNode = anchor?.kind === 'link' ? anchor.a : anchor?.members?.[0] ?? anchor?.id;
  const id = uniq(`ann.${slug(i.title ?? i.text).slice(0, 8)}`, x => doc.nodes.some(n => n.id === x));
  // engine docs: annotations live at the top level (sites are recompiled); plain docs: next to the anchor, inside its group
  const parent = !m.isIR && anchorNode ? nodeOf(doc, anchorNode)?.parentId : undefined;
  const node: DNode = i.kind === 'note'
    ? { id, type: 'note', position: { x: 0, y: 0 }, width: 280, data: { title: i.title ?? 'Note', lines: i.text.split('\n'), tone: 'amber', anchor: anchor?.id } } as DNode
    : { id, type: 'text', position: { x: 0, y: 0 }, data: { text: i.text, size: 'md', tone: 'slate', anchor: anchor?.id } } as DNode;
  if (parent) (node as { parentId?: string }).parentId = parent;
  const sameParent = anchorNode && (nodeOf(doc, anchorNode)?.parentId ?? undefined) === (parent ?? undefined);
  node.position = place(doc, { parent, anchor: anchorNode && (sameParent || !parent) ? anchorNode : undefined, side: i.side ?? (anchor ? 'below' : undefined), size: sizeOf(node) });
  doc.nodes.push(node);
  commitDoc(d, before, [id]);
  d.created.push(id);
  d.changes.push(`Added ${i.kind} ${id} "${i.text.slice(0, 60)}"${anchor ? ` ${i.side ?? 'below'} ${anchor.id}` : ' in a free area'}`);
}

// ================================================================ groups
export type CreateGroupIn = { label: string; members?: string[]; parent?: string; anchor?: string; side?: Side; tone?: string; id?: string };
export async function createGroup(d: Draft, i: CreateGroupIn) {
  const m = buildModel(d.state);
  const members = (i.members ?? []).map(r => resolveEl(m, r, ['node', 'group']));
  const parentEl = i.parent ? resolveEl(m, i.parent, ['group']) : undefined;
  if (m.isIR) {
    const dsl = new Dsl(d.state.ir!); dsl.materializeAll(); const ir = dsl.ir();
    const site = parentEl?.groupKind === 'cluster' ? parentEl.parent : parentEl?.id;
    if (site) { // cluster inside a site: members must be nodes of that site on ONE row
      if (!members.length) throw new OpError('a cluster inside a site needs members (node ids of one row)');
      const rows = new Set(members.map(e => e.row)); if (members.some(e => e.kind !== 'node' || !e.id.startsWith(site + '.')) || rows.size > 1) throw new OpError(`cluster members must be nodes of ${site} on the same row`);
      const gid = uniq(slug(i.id?.split('.').pop() ?? i.label), x => dsl.ids(ir).has(`${site}.${x}`));
      const firstLoc = dsl.locate(members[0].id);
      const toks = members.map(e => dsl.removeItem(site, dsl.locate(e.id).item.id));
      const rest = dsl.ir().sites.find(s => s.id === site)!.rows.find(r => r.tier === firstLoc.tier)?.items ?? [];
      const token = `[${gid} "${i.label.replace(/"/g, "'")}"${tone(i.tone) ? ` tone=${i.tone}` : ''}: ${toks.join(', ')}]`;
      dsl.insertItem(site, firstLoc.tier, token, rest.length ? { anchor: rest[0].id, after: false } : undefined);
      await commitIR(d, dsl);
      d.created.push(`${site}.${gid}`); d.changes.push(`Created cluster ${site}.${gid} "${i.label}" with ${members.map(e => e.id).join(', ')}`); return;
    }
    // new site on the macro grid
    const sid = uniq(slug(i.id ?? i.label), x => ir.sites.some(s => s.id === x) || dsl.ids(ir).has(x));
    const cell = gridCell(ir.sites, i.anchor ? resolveEl(m, i.anchor, ['group']).id.split('.')[0] : undefined, i.side ?? 'below');
    if (!members.length) throw new OpError('a new group on an engine doc needs at least one member (move existing nodes into it), or add nodes after creating a cluster. Tip: create it with members, then add_node group=<new id>.');
    applyGrid(dsl, ir.sites, cell.shift);
    const at = dsl.lines.findIndex(l => /^(flow|panel)\b/.test(l) || (!/^\s/.test(l) && /^\S+\s+(-w-|-p-|--|==|~~|\.\.|>>)\s+\S+/.test(l)));
    dsl.lines.splice(at < 0 ? dsl.lines.length : at, 0, siteHeader({ id: sid, label: i.label, col: cell.col, row: cell.row, span: 1, kind: 'site', tone: tone(i.tone) }), 'end');
    const moved = moveIntoSite(dsl, members, sid);
    await commitIR(d, dsl, members.map(e => e.id));
    d.created.push(sid); d.changes.push(`Created group ${sid} "${i.label}" at grid ${cell.col},${cell.row}${moved.length ? ` with ${moved.join(', ')}` : ''}`); return;
  }
  // plain doc
  // No explicit parent but members that sit inside a group: the tool contract says "a new TOP-LEVEL group placed
  // relative to anchor + side" (live S09: the old code nested it inside the members' group and ignored anchor/side).
  // Create the empty top-level group at anchor/side, then move the members into it.
  if (!parentEl && (i.anchor || i.side) && members.length && members.some(e => nodeOf(d.state.doc, e.id)?.parentId)) {
    await createGroup(d, { ...i, members: [] });
    const gid = d.created[d.created.length - 1];
    await moveNodes(d, { ids: members.map(e => e.id), group: gid });
    return;
  }
  const doc = d.state.doc; const before = cloneDoc(doc);
  const parent = parentEl?.id ?? (members[0] ? nodeOf(doc, members[0].id)?.parentId : undefined);
  if (members.some(e => (nodeOf(doc, e.id)?.parentId ?? undefined) !== (parent ?? undefined))) throw new OpError('all members must currently be in the same group (move them first with move_nodes)');
  const id = uniq(i.id ?? (parent ? `${parent}.${slug(i.label)}` : slug(i.label)), x => doc.nodes.some(n => n.id === x));
  const abs = boxesOf(doc); const pAbs = parent ? abs.get(parent)! : { x: 0, y: 0 };
  let g: DNode;
  if (members.length) {
    const bb = unionBox(members.map(e => abs.get(e.id)!));
    g = { id, type: 'group', position: { x: bb.x - pAbs.x - PAD.side, y: bb.y - pAbs.y - PAD.top }, width: bb.w + 2 * PAD.side, height: bb.h + PAD.top + PAD.bottom, zIndex: -1, data: { label: i.label, tone: tone(i.tone) ?? 'slate', variant: parent ? 'cluster' : 'site' } } as DNode;
    for (const e of members) { const n = nodeOf(doc, e.id)!; const a = abs.get(e.id)!; n.position = { x: a.x - (bb.x - PAD.side), y: a.y - (bb.y - PAD.top) }; (n as { parentId?: string }).parentId = id; }
  } else {
    // sweep/raw: start at the size of one device slot, so the room made now is the room needed later (a 320x200
    // placeholder made sweep open a gap that stayed after the group shrank to its first node; round 10)
    const size = space.mode === 'push' ? { w: 320, h: 200 } : { w: PAD.side * 2 + 150, h: PAD.top + 64 + PAD.bottom };
    const anchor = i.anchor ? resolveEl(m, i.anchor, ['group', 'node']) : undefined;
    const pos = place(doc, { parent, anchor: anchor?.id, side: i.side ?? 'right', size, insert: true });
    g = { id, type: 'group', position: pos, width: size.w, height: size.h, zIndex: -1, data: { label: i.label, tone: tone(i.tone) ?? 'slate', variant: parent ? 'cluster' : 'site' } } as DNode;
  }
  if (parent) (g as { parentId?: string }).parentId = parent;
  doc.nodes.push(g); doc.nodes = sortParents(doc.nodes);
  makeRoom(doc, id); fitContainers(doc, id);
  commitDoc(d, before, [id]);
  d.created.push(id); d.changes.push(`Created group ${id} "${i.label}"${members.length ? ` with ${members.map(e => e.id).join(', ')}` : ''}`);
}

export type UpdateGroupIn = { id: string; label?: string; tone?: string };
export async function updateGroup(d: Draft, i: UpdateGroupIn) {
  const m = buildModel(d.state); const g = resolveEl(m, i.id, ['group']);
  if (!i.label && !tone(i.tone)) throw new OpError('nothing to change: give label and/or tone');
  if (m.isIR) {
    const dsl = new Dsl(d.state.ir!); dsl.materializeAll();
    if (g.groupKind === 'cluster') dsl.setClusterLabel(g.parent!, g.id.slice(g.parent!.length + 1), i.label, tone(i.tone));
    else { const s = dsl.ir().sites.find(x => x.id === g.id)!; const r = dsl.siteRange(g.id); dsl.lines[r.start] = siteHeader({ ...s, label: i.label ?? s.label, tone: tone(i.tone) ?? s.tone }); }
    await commitIR(d, dsl);
  } else {
    const n = nodeOf(d.state.doc, g.id)!; n.data = { ...n.data, ...(i.label ? { label: i.label } : {}), ...(tone(i.tone) ? { tone: tone(i.tone) } : {}) } as never;
  }
  d.changes.push(`Updated group ${g.id}: ${[i.label && `label "${i.label}"`, tone(i.tone) && `tone ${i.tone}`].filter(Boolean).join(', ')}`);
}

// ================================================================ remove (destructive: approval required by the agent)
export async function removeElements(d: Draft, ids: string[]) {
  const m = buildModel(d.state);
  const els = [...new Map(ids.map(r => { try { return resolveEl(m, r); } catch { return resolveLink(m, r); } }).map(e => [e.id, e])).values()];
  if (m.isIR) {
    const dsl = new Dsl(d.state.ir!); dsl.materializeAll();
    const drop: string[] = [];
    for (const e of els) {
      if (e.kind === 'link') { const l = dsl.links().find(x => x.id === e.id); if (!l) throw new OpError(`link ${e.id} cannot be removed`); dsl.lines.splice(l.line - 1, 1); d.changes.push(`Removed link ${e.id}`); continue; }
      if (e.kind === 'node') { const loc = dsl.locate(e.id); const refs = dsl.rewriteRefs(e.id, undefined); dsl.removeItem(loc.site.id, loc.item.id); d.changes.push(`Removed node ${e.id} "${e.label}"`, ...refs); drop.push(e.id); continue; }
      if (e.kind === 'group' && e.groupKind === 'cluster') {
        const kids = m.els.filter(x => x.parent === e.id);
        for (const k of kids) d.changes.push(...dsl.rewriteRefs(k.id, undefined)); // while the ids still resolve
        dsl.removeItem(e.parent!, kids[0]?.id.slice(e.parent!.length + 1) ?? ''); for (const k of kids.slice(1)) dsl.removeItem(e.parent!, k.id.slice(e.parent!.length + 1));
        d.changes.push(`Removed cluster ${e.id} and its ${kids.length} nodes`); drop.push(e.id); continue;
      }
      if (e.kind === 'group') { const refs = dsl.rewriteRefs(e.id, undefined); const r = dsl.siteRange(e.id); dsl.lines.splice(r.start, r.end - r.start + 1); d.changes.push(`Removed group ${e.id} "${e.label}"`, ...refs); drop.push(e.id); continue; }
      if (e.kind === 'panel') { const k = e.id.replace(/^panel:/, ''); const at = dsl.lines.findIndex(l => new RegExp(`^panel\\s+${k}\\b`, 'i').test(l)); let end = at + 1; while (end < dsl.lines.length && /^\s*(row\s*:|-|\*)/.test(dsl.lines[end])) end++; dsl.lines.splice(at, end - at); d.changes.push(`Removed panel ${e.id}`); continue; }
      if (e.kind === 'flow') { const at = dsl.lines.findIndex(l => new RegExp(`^flow\\s+${e.id.replace(/^flow:/, '')}\\b`).test(l)); dsl.lines.splice(at, 1); d.changes.push(`Removed flow ${e.id}`); continue; }
      if (e.kind === 'text' || e.kind === 'note') { d.state.doc.nodes = d.state.doc.nodes.filter(n => n.id !== e.id); d.changes.push(`Removed ${e.kind} ${e.id}`); continue; }
    }
    d.changes.push(...dsl.pruneMeshes());
    await commitIR(d, dsl, drop);
    return;
  }
  const doc = d.state.doc; const before = cloneDoc(doc);
  const gone = new Set<string>();
  const sub = (id: string) => { gone.add(id); for (const c of doc.nodes.filter(n => n.parentId === id)) sub(c.id); };
  for (const e of els) {
    if (e.kind === 'link') { doc.edges = doc.edges.filter(x => x.id !== e.id); d.changes.push(`Removed link ${e.id} (${e.a} → ${e.b})`); continue; }
    if (e.kind === 'flow') { const f = e.id.replace(/^flow:/, ''); doc.edges = doc.edges.filter(x => !x.id.startsWith(`flow-${f}-`)); d.changes.push(`Removed flow ${e.id}`); continue; }
    sub(e.id); d.changes.push(`Removed ${e.kind} ${e.id} "${e.label}"${e.kind === 'group' ? ` with ${[...gone].length - 1} nested elements` : ''}`);
  }
  const lost = doc.edges.filter(e => gone.has(e.source) || gone.has(e.target));
  doc.nodes = doc.nodes.filter(n => !gone.has(n.id)); doc.edges = doc.edges.filter(e => !lost.includes(e));
  if (lost.length) d.changes.push(`Removed ${lost.length} attached link(s): ${lost.slice(0, 6).map(e => e.id).join(', ')}${lost.length > 6 ? '…' : ''}`);
  if (d.state.pins) for (const id of gone) delete d.state.pins[id];
  commitDoc(d, before, []);
}

// ================================================================ move nodes (into/out of a group, reorder in a row)
export type MoveNodesIn = { ids: string[]; group?: string; row?: string; anchor?: string; side?: Side };
export async function moveNodes(d: Draft, i: MoveNodesIn) {
  const m = buildModel(d.state);
  const els = i.ids.map(r => resolveEl(m, r, ['node', 'group']));
  const target = i.group ? resolveEl(m, i.group, ['group']) : undefined;
  const anchor = i.anchor ? resolveEl(m, i.anchor, ['node', 'group']) : undefined;
  if (!target && !anchor) throw new OpError('say where to: group=<group id> and/or anchor=<node id> + side (left/right to reorder within a row)');
  if (m.isIR) {
    const dsl = new Dsl(d.state.ir!); dsl.materializeAll();
    const tSite = target ? (target.groupKind === 'cluster' ? target.parent! : target.id) : anchor!.kind === 'group' && anchor!.groupKind !== 'cluster' ? anchor!.id : anchor!.id.split('.')[0];
    const tCluster = target?.groupKind === 'cluster' ? target.id.slice(tSite.length + 1) : undefined;
    const renamed: string[] = [];
    for (const e of els) {
      if (e.kind === 'group' && e.groupKind !== 'cluster') throw new OpError(`${e.id} is a top-level group: use arrange_groups to move it`);
      const loc = dsl.locate(e.id); const fromSite = loc.site.id;
      let newId = loc.item.id;
      if (fromSite !== tSite && dsl.ids().has(`${tSite}.${newId}`)) newId = uniq(newId, x => dsl.ids().has(`${tSite}.${x}`));
      // re-point links / flows / risk refs while the old ids still resolve, then move the token
      if (fromSite !== tSite || newId !== loc.item.id) { d.changes.push(...dsl.rewriteRefs(`${fromSite}.${loc.item.id}`, `${tSite}.${newId}`)); renamed.push(`${e.id} → ${tSite}.${newId}`); }
      const tok = dsl.removeItem(fromSite, loc.item.id);
      const token = newId === loc.item.id ? tok : tok.replace(new RegExp(`^(\\[?\\s*(?:dev|pair|svc)?\\s*)${loc.item.id}\\b`), `$1${newId}`);
      const side = i.side ?? 'right';
      const aOk = anchor && anchor.id.startsWith(tSite + '.') && anchor.id !== e.id && (side === 'left' || side === 'right');
      if (tCluster && !aOk) dsl.insertIntoCluster(tSite, tCluster, token);
      else dsl.insertItem(tSite, (i.row ?? (aOk ? anchor!.row : undefined) ?? loc.tier).toLowerCase(), token, aOk ? { anchor: anchor!.id.slice(tSite.length + 1).replace(/\.[12]$/, ''), after: side === 'right' } : undefined);
    }
    d.changes.push(...dsl.pruneMeshes());
    await commitIR(d, dsl, els.map(e => e.id));
    d.changes.push(`Moved ${els.map(e => e.id).join(', ')}${target ? ` into ${target.id}` : ''}${anchor ? ` ${i.side ?? 'right'} of ${anchor.id}` : ''}${renamed.length ? ` (new ids: ${renamed.join(', ')})` : ''}`);
    return;
  }
  const doc = d.state.doc; const before = cloneDoc(doc);
  const tParent = target?.id ?? (anchor ? (anchor.kind === 'group' && !i.side ? anchor.id : anchor.parent) : undefined);
  const targetWasEmpty = !!tParent && !doc.nodes.some(n => n.parentId === tParent);
  for (const e of els) {
    const n = nodeOf(doc, e.id)!; const fromParent = n.parentId;
    if (tParent && (tParent === e.id || ancestorsOf(doc, tParent).includes(e.id))) throw new OpError(`cannot move ${e.id} into itself`);
    const sameRow = anchor && anchor.kind === 'node' && anchor.parent === fromParent && anchor.row === e.row && fromParent === tParent && (i.side === 'left' || i.side === 'right' || !i.side);
    if (sameRow) { reflowRow(doc, fromParent, e.id, anchor!.id, (i.side ?? 'right') === 'right'); continue; }
    (n as { parentId?: string }).parentId = tParent; if (!tParent) delete (n as { parentId?: string }).parentId;
    n.position = place(doc, { parent: tParent, anchor: anchor && anchor.parent === tParent ? anchor.id : undefined, side: i.side, size: sizeOf(n), exclude: [n.id] });
    doc.nodes = sortParents(doc.nodes);
    fitContainers(doc, n.id);
    if (d.state.pins) delete d.state.pins[e.id];
  }
  if (targetWasEmpty && space.mode !== 'push') shrinkToContent(doc, tParent!); // a new empty group wraps around what moved in
  commitDoc(d, before, els.map(e => e.id));
  d.changes.push(`Moved ${els.map(e => e.id).join(', ')}${tParent ? ` into ${tParent}` : ''}${anchor ? ` ${i.side ?? 'right'} of ${anchor.id}` : ''}`);
}
const ancestorsOf = (doc: AppDiagram, id: string) => { const out: string[] = []; let n = nodeOf(doc, id); let g = 0; while (n?.parentId && g++ < 50) { out.push(n.parentId); n = nodeOf(doc, n.parentId); } return out; };
/** reorder inside one inferred row: re-space the row left→right with its original start x and min gap */
function reflowRow(doc: AppDiagram, parent: string | undefined, id: string, anchor: string, after: boolean) {
  const row = rowsOf(doc, parent).find(r => r.some(n => n.id === anchor) && r.some(n => n.id === id)); if (!row) return;
  const x0 = Math.min(...row.map(n => n.position.x));
  const order = row.filter(n => n.id !== id); const k = order.findIndex(n => n.id === anchor);
  order.splice(after ? k + 1 : k, 0, row.find(n => n.id === id)!);
  let x = x0; for (const n of order) { n.position = { x, y: n.position.y }; x += sizeOf(n).w + 40; }
}

// ================================================================ arrange top-level groups
export const RELATIONS = ['left_of', 'right_of', 'above', 'below', 'swap', 'same_row'] as const;
export type ArrangeIn = { group: string; relation: typeof RELATIONS[number]; target: string };
export async function arrangeGroups(d: Draft, i: ArrangeIn) {
  const m = buildModel(d.state);
  const g = resolveEl(m, i.group, ['group']), t = resolveEl(m, i.target, ['group']);
  if (g.id === t.id) throw new OpError('group and target must differ');
  if (m.isIR) {
    if (g.groupKind === 'cluster' || t.groupKind === 'cluster') {
      if (g.parent !== t.parent || !['left_of', 'right_of', 'swap'].includes(i.relation)) throw new OpError('clusters can only be reordered within their site row: relation left_of / right_of / swap with a cluster or node of the same site');
      await moveNodes(d, { ids: [g.id], anchor: t.id, side: i.relation === 'left_of' ? 'left' : 'right' }); return;
    }
    const dsl = new Dsl(d.state.ir!); dsl.materializeAll(); const sites = dsl.ir().sites;
    const G = sites.find(s => s.id === g.id)!, T = sites.find(s => s.id === t.id)!;
    const pos = new Map(sites.map(s => [s.id, { col: s.col, row: s.row, span: s.span, band: s.kind === 'band' }]));
    const P = pos.get(G.id)!, Q = pos.get(T.id)!;
    const occupied = (col: number, row: number, span: number, except: string[]) => [...pos.entries()].some(([id, p]) => !except.includes(id) && p.row === row && (p.band || (col < p.col + p.span && p.col < col + span)));
    if (i.relation === 'swap') { const a = { col: P.col, row: P.row }; P.col = Q.col; P.row = Q.row; Q.col = a.col; Q.row = a.row; }
    else if (i.relation === 'left_of' || i.relation === 'right_of' || i.relation === 'same_row') {
      const others = [...pos.entries()].filter(([id, p]) => id !== G.id && p.row === Q.row && !p.band);
      let col = i.relation === 'left_of' ? Q.col : i.relation === 'right_of' ? Q.col + Q.span : Math.max(0, ...others.map(([, p]) => p.col + p.span));
      if (i.relation === 'left_of' && Q.col - P.span >= 0 && !occupied(Q.col - P.span, Q.row, P.span, [G.id])) col = Q.col - P.span;
      else if (occupied(col, Q.row, P.span, [G.id])) for (const [, p] of others) if (p.col >= col) p.col += P.span;
      P.col = col; P.row = Q.row;
    } else {
      const row = i.relation === 'below' ? Q.row + 1 : Q.row - 1;
      if (row < 0 || occupied(Q.col, row, P.span, [G.id])) { const ins = i.relation === 'below' ? Q.row + 1 : Q.row; for (const [id, p] of pos) if (id !== G.id && p.row >= ins) p.row += 1; P.row = ins; }
      else P.row = row;
      P.col = Q.col;
    }
    // compact: remove empty macro rows, shift columns left in rows that have a gap at 0
    const rowsUsed = [...new Set([...pos.values()].map(p => p.row))].sort((a, b) => a - b);
    for (const p of pos.values()) p.row = rowsUsed.indexOf(p.row);
    for (const r of new Set([...pos.values()].map(p => p.row))) { const inRow = [...pos.values()].filter(p => p.row === r && !p.band); const min = Math.min(...inRow.map(p => p.col)); if (min > 0) inRow.forEach(p => (p.col -= min)); }
    for (const s of sites) { const p = pos.get(s.id)!; if (p.col !== s.col || p.row !== s.row) { const r = dsl.siteRange(s.id); dsl.lines[r.start] = siteHeader({ ...s, col: p.col, row: p.row }); } }
    await commitIR(d, dsl, [g.id, ...(i.relation === 'swap' ? [t.id] : [])]);
    d.changes.push(`Moved group ${g.id} ${i.relation.replace('_', ' ')} ${t.id} (grid ${P.col},${P.row})`); return;
  }
  const doc = d.state.doc; const before = cloneDoc(doc);
  const G = nodeOf(doc, g.id)!, T = nodeOf(doc, t.id)!;
  if ((G.parentId ?? '') !== (T.parentId ?? '')) throw new OpError('both groups must have the same parent');
  const gs = sizeOf(G), ts = sizeOf(T); const gap = 2 * GAP + 16;
  if (i.relation === 'swap') { const a = { ...G.position }; G.position = { ...T.position }; T.position = a; }
  else if (i.relation === 'left_of') G.position = { x: T.position.x - gap - gs.w, y: T.position.y };
  else if (i.relation === 'right_of') G.position = { x: T.position.x + ts.w + gap, y: T.position.y };
  else if (i.relation === 'above') G.position = { x: T.position.x, y: T.position.y - gap - gs.h };
  else if (i.relation === 'below') G.position = { x: T.position.x, y: T.position.y + ts.h + gap };
  else G.position = { x: G.position.x, y: T.position.y };
  makeRoom(doc, G.id); if (i.relation === 'swap') makeRoom(doc, T.id);
  if (G.parentId) fitContainers(doc, G.id);
  if (d.state.pins) { delete d.state.pins[G.id]; if (i.relation === 'swap') delete d.state.pins[T.id]; }
  commitDoc(d, before, [G.id]);
  d.changes.push(`Moved group ${g.id} ${i.relation.replace('_', ' ')} ${t.id}`);
}

// ---- macro grid helpers for new sites on engine docs
function gridCell(sites: { id: string; col: number; row: number; span: number; kind: string }[], anchor: string | undefined, side: Side) {
  const maxRow = Math.max(-1, ...sites.map(s => s.row));
  if (!anchor) return { col: 0, row: maxRow + 1, shift: undefined };
  const a = sites.find(s => s.id === anchor)!;
  const free = (c: number, r: number) => !sites.some(s => s.row === r && (s.kind === 'band' || (c < s.col + s.span && s.col <= c)));
  if (side === 'right') return free(a.col + a.span, a.row) ? { col: a.col + a.span, row: a.row } : { col: a.col + a.span, row: a.row, shift: { row: a.row, fromCol: a.col + a.span } };
  if (side === 'left') return a.col > 0 && free(a.col - 1, a.row) ? { col: a.col - 1, row: a.row } : { col: a.col, row: a.row, shift: { row: a.row, fromCol: a.col } };
  if (side === 'below') return free(a.col, a.row + 1) ? { col: a.col, row: a.row + 1 } : { col: a.col, row: a.row + 1, shift: { insertRow: a.row + 1 } };
  return a.row > 0 && free(a.col, a.row - 1) ? { col: a.col, row: a.row - 1 } : { col: a.col, row: a.row, shift: { insertRow: a.row } };
}
type Shift = { row?: number; fromCol?: number; insertRow?: number } | undefined;
function applyGrid(dsl: Dsl, sites: ReturnType<Dsl['ir']>['sites'], shift: Shift) {
  if (!shift) return;
  for (const s of sites) {
    let { col, row } = s;
    if (shift.insertRow !== undefined && s.row >= shift.insertRow) row += 1;
    if (shift.row !== undefined && s.row === shift.row && s.col >= shift.fromCol! && s.kind !== 'band') col += 1;
    if (col !== s.col || row !== s.row) { const r = dsl.siteRange(s.id); dsl.lines[r.start] = siteHeader({ ...s, col, row }); }
  }
}
function moveIntoSite(dsl: Dsl, members: El[], sid: string) {
  const out: string[] = [];
  for (const e of members) {
    if (e.kind === 'group' && e.groupKind !== 'cluster') throw new OpError(`${e.id} is a site; sites cannot be nested`);
    const loc = dsl.locate(e.id);
    dsl.rewriteRefs(`${loc.site.id}.${loc.item.id}`, `${sid}.${loc.item.id}`); // while the old ids still resolve
    const tok = dsl.removeItem(loc.site.id, loc.item.id);
    dsl.insertItem(sid, loc.tier, tok); out.push(`${e.id} → ${sid}.${loc.item.id}`);
  }
  return out;
}

// ================================================================ extend site ("add a third PoP like PoP 1")
export type ExtendIn = { source: string; label: string; id?: string; side?: Side; copyExternalLinks?: boolean };
export async function extendSite(d: Draft, i: ExtendIn) {
  const m = buildModel(d.state); const src = resolveEl(m, i.source, ['group']);
  if (src.parent) throw new OpError(`${src.id} is nested: extend_site copies a top-level group`);
  if (m.isIR) {
    const dsl = new Dsl(d.state.ir!); dsl.materializeAll(); const ir = dsl.ir();
    const sid = uniq(slug(i.id ?? i.label), x => ir.sites.some(s => s.id === x) || dsl.ids(ir).has(x));
    const cell = gridCell(ir.sites, src.id, i.side ?? 'right'); applyGrid(dsl, ir.sites, cell.shift);
    const S = ir.sites.find(s => s.id === src.id)!;
    const r = dsl.siteRange(src.id);
    dsl.lines.splice(r.end + 1, 0, siteHeader({ id: sid, label: i.label, col: cell.col, row: cell.row, span: S.span, kind: S.kind, tone: S.tone, like: src.id }), 'end');
    let ext = 0;
    if (i.copyExternalLinks !== false) for (const l of dsl.links()) {
      if (l.mesh) continue;
      const inA = l.a.startsWith(src.id + '.') || l.a === src.id, inB = l.b.startsWith(src.id + '.') || l.b === src.id;
      if (inA === inB) continue;
      const re = (x: string) => (x === src.id || x.startsWith(src.id + '.') ? sid + x.slice(src.id.length) : x);
      dsl.insertGlobal(`${re(l.a)} ${l.op} ${re(l.b)}${l.label ? ` "${l.label.replace(/"/g, "'")}"` : ''}`); ext++;
    }
    await commitIR(d, dsl);
    d.created.push(sid); d.changes.push(`Added group ${sid} "${i.label}" like ${src.id} (grid ${cell.col},${cell.row})${ext ? `, copied ${ext} external link(s)` : ''}`); return;
  }
  const doc = d.state.doc; const before = cloneDoc(doc);
  const sid = uniq(slug(i.id ?? i.label), x => doc.nodes.some(n => n.id === x));
  const sub: DNode[] = []; const walk = (id: string) => { const n = nodeOf(doc, id)!; sub.push(n); for (const c of childrenOf(doc, id)) walk(c.id); }; walk(src.id);
  const map = new Map(sub.map(n => [n.id, n.id === src.id ? sid : n.id.startsWith(src.id + '.') ? sid + n.id.slice(src.id.length) : `${sid}.${n.id}`]));
  for (const n of sub) { const c = structuredClone(n); c.id = map.get(n.id)!; if (c.parentId) c.parentId = map.get(c.parentId) ?? c.parentId; if (n.id === src.id) (c.data as { label: string }).label = i.label; doc.nodes.push(c); }
  const S = nodeOf(doc, sid)!; const ss = sizeOf(S);
  const side = i.side ?? 'right'; const T = nodeOf(doc, src.id)!;
  // sweep/raw: exactly next to the source (40 px group gap, same as create_group), then makeRoom shifts what is beyond
  const gap = space.mode === 'push' ? 2 * GAP + 16 : 40 - ss.w + sizeOf(T).w;
  S.position = side === 'right' ? { x: T.position.x + ss.w + gap, y: T.position.y } : side === 'left' ? { x: T.position.x - ss.w - 2 * GAP - 16, y: T.position.y } : side === 'below' ? { x: T.position.x, y: T.position.y + ss.h + 2 * GAP + 16 } : { x: T.position.x, y: T.position.y - ss.h - 2 * GAP - 16 };
  let ext = 0;
  for (const e of [...doc.edges]) {
    const a = map.has(e.source), b = map.has(e.target); if (!a && !b) continue;
    if (e.data?.kind === 'flow') continue;
    if (a !== b && i.copyExternalLinks === false) continue;
    if (a !== b) ext++;
    const c = structuredClone(e) as DEdge; c.source = map.get(e.source) ?? e.source; c.target = map.get(e.target) ?? e.target; c.id = uniqEdge(doc, `${c.source}--${c.target}`); doc.edges.push(c);
  }
  doc.nodes = sortParents(doc.nodes);
  makeRoom(doc, sid);
  commitDoc(d, before, [sid]);
  rerouteEdges(doc, doc.edges.filter(e => e.source.startsWith(sid) || e.target.startsWith(sid)).map(e => e.id));
  d.created.push(sid); d.changes.push(`Added group ${sid} "${i.label}" as a copy of ${src.id} (${sub.length - 1} elements${ext ? `, ${ext} external links` : ''})`);
}

// ================================================================ tidy layout
export type TidyIn = { scope?: string; resetPins?: boolean };
export async function tidyEngine(d: Draft, i: TidyIn) {
  const m = buildModel(d.state); const scope = i.scope ? resolveEl(m, i.scope, ['group']) : undefined;
  const pins = { ...(d.state.pins ?? {}) }; let dropped = 0;
  for (const id of Object.keys(pins)) {
    const inScope = scope ? id.startsWith(scope.id + '.') : true;
    if (i.resetPins ? (scope ? inScope || id === scope.id : true) : (scope ? inScope : false)) { delete pins[id]; dropped++; }
  }
  if (m.isIR) {
    const r = await renderIR(d.state.ir!, pins, d.state.doc);
    d.state = { doc: r.doc, ir: d.state.ir, ...(Object.keys(r.pins).length ? { pins: r.pins } : {}) };
    d.changes.push(`Re-ran the engine layout${scope ? ` for ${scope.id}` : ''}; ${Object.keys(r.pins).length} user pin(s) kept${dropped ? `, ${dropped} released` : ''}`);
    return;
  }
  const doc = d.state.doc; const before = cloneDoc(doc); d.state.pins = Object.keys(pins).length ? pins : undefined;
  const pinned = new Set(Object.keys(pins));
  const tidyIn = (parent: string | undefined) => {
    for (const g of childrenOf(doc, parent).filter(n => n.type === 'group')) tidyIn(g.id);
    if (parent === undefined && scope) return;
    const rows = rowsOf(doc, parent, ['device', 'group', 'note', 'text']);
    let y = parent ? PAD.top : Math.min(0, ...rows.flat().map(n => n.position.y));
    const x0 = parent ? PAD.side : Math.min(0, ...rows.flat().map(n => n.position.x));
    for (const r of rows) {
      const h = Math.max(...r.map(n => sizeOf(n).h)); let x = x0;
      for (const n of r) { if (!pinned.has(n.id)) n.position = { x, y: y + (h - sizeOf(n).h) / 2 }; x = n.position.x + sizeOf(n).w + (parent ? 40 : 96); }
      y += h + (parent ? 64 : 104);
    }
    if (parent) { const c = nodeOf(doc, parent)!; c.width = 0; c.height = 0; fitOne(doc, c); }
  };
  if (scope) { tidyIn(scope.id); separate(doc, scope.id); } else tidyIn(undefined);
  for (const n of doc.nodes.filter(n => n.type === 'group' && !n.parentId)) separate(doc, n.id);
  doc.nodes = sortParents(doc.nodes);
  rerouteEdges(doc, doc.edges.map(e => e.id));
  commitDoc(d, before, []);
  d.changes.push(`Tidied ${scope ? scope.id : 'the whole canvas'}: rows re-spaced, containers fitted, all links re-routed${pinned.size ? `; ${pinned.size} pinned node(s) kept in place` : ''}`);
}

export const gatesSummary = (doc: AppDiagram) => { const g = gatesOf(doc); return `${g.overlaps} overlaps, ${g.edgesThruBoxes} links through boxes, ${g.dangling} dangling, ${g.outOfParent} outside parent`; };

// ================================================================ round 9 experiment ops (flags in config.ts xon)
/** irops: a batch of IR line ops (agent/ops.ts, the one-call edit format) applied atomically: all or nothing. */
export async function applyIrOpsDraft(d: Draft, ops: unknown[]) {
  if (!d.state.ir) throw new OpError('edit_ir works on engine docs only');

  const src = new Dsl(d.state.ir); src.materializeAll(); // same diagram, clones written out (what the snapshot shows)
  const r = await applyOps(src.text(), ops, { allowDelete: true });
  const bad = r.results.filter(x => !x.ok);
  if (bad.length) throw new OpError(`nothing applied (all-or-nothing): ${bad.map(x => `op ${x.i} ${x.op}: ${x.reason}`).join('; ').slice(0, 600)}`);
  await commitIR(d, new Dsl(r.dsl));
  d.changes.push(...r.results.map(x => `op ${x.i} ${x.op} applied`));
}
/** tools2: create or replace a flow (hops = node ids in order). */
export async function setFlow(d: Draft, i: { id?: string; label: string; hops: string[]; tone?: string }) {
  if (!d.state.ir) throw new OpError('set_flow works on engine docs only');
  const m = buildModel(d.state); const hops = i.hops.map(h => resolveEl(m, h, ['node', 'group']).id);
  const dsl = new Dsl(d.state.ir); dsl.materializeAll();
  const fid = (i.id ?? slug(i.label)).replace(/^flow:/, '');
  const line = `flow ${fid} ${JSON.stringify(i.label)}${i.tone ? ` tone=${i.tone}` : ''}: ${hops.join(' > ')}`;
  const at = dsl.lines.findIndex(l => new RegExp(`^flow\\s+${fid}\\b`).test(l));
  if (at >= 0) { const old = /tone=(\w+)/.exec(dsl.lines[at])?.[1]; dsl.lines[at] = i.tone || !old ? line : line.replace(':', ` tone=${old}:`); d.changes.push(`Replaced flow flow:${fid}: ${hops.join(' > ')}`); }
  else { const k = dsl.lines.findIndex(l => /^panel\b/.test(l)); dsl.lines.splice(k < 0 ? dsl.lines.length : k, 0, line); d.changes.push(`Added flow flow:${fid}: ${hops.join(' > ')}`); d.created.push(`flow:${fid}`); }
  await commitIR(d, dsl);
  const gaps = (await lintsOf(d.state.ir!)).filter(l => /FLOW_GAP/.test(l) && l.includes(fid));
  if (gaps.length) d.warnings.push(`hops without a drawn link (drawn as a free curve): ${gaps.map(g => g.replace(/^L\d+\s+FLOW_GAP\s+/, '')).join('; ')}`);
}
/** tools2: replace or remove one row of a side panel (BoM row, risk, note), matched by text. */
export async function editPanelRow(d: Draft, i: { panel: string; match: string; action: 'replace' | 'remove'; cells?: string[]; text?: string }) {
  if (!d.state.ir) throw new OpError('edit_panel_row works on engine docs only');
  const key = i.panel.replace(/^panel:/, ''); const lines = d.state.ir.split('\n');
  const at = lines.findIndex(l => new RegExp(`^panel\\s+${key}\\b`, 'i').test(l)); if (at < 0) throw new OpError(`no panel ${i.panel}`);
  let end = at + 1; while (end < lines.length && /^\s*(row\s*:|-|\*)/.test(lines[end])) end++;
  const hits = []; for (let k = at + 1; k < end; k++) if (lines[k].toLowerCase().includes(i.match.toLowerCase())) hits.push(k);
  if (hits.length !== 1) throw new OpError(`match "${i.match}" found ${hits.length} rows in ${i.panel}; use a unique piece of the row text. Rows: ${lines.slice(at + 1, end).map(l => l.trim()).join(' / ').slice(0, 500)}`);
  const k = hits[0]; const old = lines[k].trim();
  if (i.action === 'remove') { lines.splice(k, 1); d.changes.push(`Removed panel row: ${old}`); }
  else {
    const isRow = /^\s*row\s*:/.test(lines[k]);
    if (isRow) { if (!i.cells?.length) throw new OpError('table panel: give cells (one value per column)'); lines[k] = `  row: ${i.cells.join(' | ')}`; }
    else { if (!i.text) throw new OpError('list panel: give text'); const ref = / @[\w.:-]+\s*$/.exec(lines[k])?.[0] ?? ''; lines[k] = `  - ${JSON.stringify(i.text)}${ref}`; }
    d.changes.push(`Replaced panel row: ${old} -> ${lines[k].trim()}`);
  }
  await commitIR(d, new Dsl(lines.join('\n')));
}
