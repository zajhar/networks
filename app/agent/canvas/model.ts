// What the copilot "sees": a uniform element model over both doc kinds, and the compact TEXT snapshot built from it.
// Context engineering (RECIPE "never screenshots, never raw React Flow JSON"): the model gets ids, labels, models,
// group/row membership and logical links, never pixel coordinates. Engine docs show IR units (a pair is ONE element
// `pop.pe`, drawn as pop.pe.1 / pop.pe.2) and IR links; plain docs show nodes, groups and edges as drawn.
import type { AppDiagram } from '../../src/harness/types';
import type { CanvasState, Selection, Viewport } from '../../src/copilot/protocol';
import { boxesOf, gatesOf, rowsOf, unionBox, isAnnotation, type Gates } from '../../src/copilot/geometry';
import type { Box } from '../../src/concepts/tier-rails/analysis';
import { Dsl } from './irtext';
import { xon } from './config';

export type ElKind = 'group' | 'node' | 'link' | 'flow' | 'panel' | 'note' | 'text';
export type El = {
  id: string; kind: ElKind; label: string;
  parent?: string; row?: string;                 // group id; tier (engine) or row N (plain)
  model?: string; icon?: string; sub?: string; badges?: string[]; count?: number; pair?: boolean; members?: string[];
  groupKind?: string; at?: string; tone?: string;
  a?: string; b?: string; linkKind?: string; mesh?: boolean;
  hops?: string[]; lines?: string[]; anchor?: string;
  box?: Box;
};
export type CanvasModel = { isIR: boolean; title: string; els: El[]; byId: Map<string, El>; lints: string[]; gates: Gates; dsl?: Dsl };

const flowIdOf = (edgeId: string) => /^flow-(.+)-\d+-\d+$/.exec(edgeId)?.[1];

export function buildModel(state: CanvasState): CanvasModel {
  const doc = state.doc; const abs = boxesOf(doc); const els: El[] = [];
  const nodeById = new Map(doc.nodes.map(n => [n.id, n]));
  let lints: string[] = []; let dsl: Dsl | undefined;
  if (state.ir) {
    dsl = new Dsl(state.ir); const ir = dsl.ir(); lints = ir.lints.filter(l => !/^L\d+ (NO_AT|IGNORED)/.test(l));
    for (const s of ir.sites) {
      els.push({ id: s.id, kind: 'group', label: s.label, groupKind: s.kind, at: `${s.col},${s.row}`, tone: s.tone, box: abs.get(s.id) });
      for (const r of s.rows) for (const it of r.items) {
        const u = `${s.id}.${it.id}`;
        if (it.kind === 'grp') {
          els.push({ id: u, kind: 'group', label: it.label, groupKind: 'cluster', parent: s.id, row: r.tier, tone: it.tone, box: abs.get(u) ?? abs.get(`${u}~grp`) });
          for (const c of it.children ?? []) els.push(unitEl(`${s.id}.${c.id}`, c, u, r.tier));
        } else els.push(unitEl(u, it, s.id, r.tier));
      }
    }
    for (const l of dsl.links(ir)) els.push({ id: l.id, kind: 'link', label: l.label ?? '', a: l.a, b: l.b, linkKind: l.kind, mesh: l.mesh });
    for (const f of ir.flows) els.push({ id: `flow:${f.id}`, kind: 'flow', label: f.label, hops: f.hops });
    for (const p of ir.panels) els.push({ id: `panel:${p.kind}`, kind: 'panel', label: p.title, lines: p.columns?.length || p.rows.length ? [(p.columns ?? []).join(' | '), ...p.rows.map(r => r.join(' | '))] : p.items.map(i => i.text + (i.ref ? ` @${i.ref}` : '')) });
  } else {
    for (const n of doc.nodes) {
      if (/^tier-\d+-/.test(n.id) || isAnnotation(n.id)) continue;
      const d = n.data as Record<string, any>;
      if (n.type === 'group') els.push({ id: n.id, kind: 'group', label: d.label, groupKind: d.variant ?? 'group', parent: n.parentId, tone: d.tone, box: abs.get(n.id) });
      else if (n.type === 'device') els.push({ id: n.id, kind: 'node', label: d.label, parent: n.parentId, model: d.model, icon: d.icon, sub: d.sublabel, badges: d.badges, box: abs.get(n.id) });
      else if (n.type === 'note') els.push({ id: n.id, kind: 'panel', label: d.title ?? n.id, lines: d.table ? [d.table.columns.join(' | '), ...d.table.rows.map((r: string[]) => r.join(' | '))] : d.lines ?? [], parent: n.parentId });
      else if (n.type === 'text' && n.id !== 'title') els.push({ id: n.id, kind: 'text', label: d.text, parent: n.parentId });
    }
    for (const g of [undefined, ...els.filter(e => e.kind === 'group').map(e => e.id)]) rowsOf(doc, g).forEach((r, i) => { for (const n of r) { const e = els.find(x => x.id === n.id); if (e) e.row = `row${i + 1}`; } });
    const flows = new Map<string, string[]>();
    for (const e of doc.edges) {
      const f = e.data?.kind === 'flow' ? flowIdOf(e.id) : undefined;
      if (f) { const h = flows.get(f) ?? []; if (!h.length) h.push(e.source); if (h[h.length - 1] !== e.target) h.push(e.target); flows.set(f, h); continue; }
      els.push({ id: e.id, kind: 'link', label: e.data?.label ?? '', a: e.source, b: e.target, linkKind: e.data?.kind ?? 'physical' });
    }
    for (const [f, hops] of flows) els.push({ id: `flow:${f}`, kind: 'flow', label: f, hops });
  }
  const t = nodeById.get('title'); const title = (t?.data as { text?: string })?.text ?? doc.meta?.title ?? 'Untitled';
  for (const n of doc.nodes) if (isAnnotation(n.id)) { const d = n.data as Record<string, any>; els.push({ id: n.id, kind: n.type === 'note' ? 'note' : 'text', label: d.text ?? d.title ?? '', lines: d.lines, anchor: d.anchor, parent: n.parentId, box: abs.get(n.id) }); }
  return { isIR: !!state.ir, title, els, byId: new Map(els.map(e => [e.id, e])), lints, gates: gatesOf(doc), dsl };

  function unitEl(id: string, it: { kind: string; label: string; model?: string; icon?: string; sub?: string; badges?: string[]; count?: number }, parent: string, tier: string): El {
    const pair = it.kind === 'pair'; const members = pair ? [`${id}.1`, `${id}.2`] : undefined;
    const bs = (members ?? [id]).map(m => abs.get(m)).filter((b): b is Box => !!b);
    const d = (nodeById.get(members?.[0] ?? id)?.data ?? {}) as Record<string, any>;
    return { id, kind: 'node', label: it.label, parent, row: tier, model: it.model, icon: it.icon ?? d.icon, sub: it.sub, badges: d.badges, count: it.count, pair, members, box: bs.length ? unionBox(bs) : undefined };
  }
}

// ---------------------------------------------------------------- formatting
const qq = (s?: string) => (s ? `"${s}"` : '');
export function nodeLine(e: El) {
  return [e.id, qq(e.label), e.pair ? 'pair' : '', e.model ?? '', e.icon && !e.model ? e.icon : '', e.count ? `x${e.count}` : '', e.sub ? `(${e.sub})` : '', e.badges?.length ? `{${e.badges.join(',')}}` : ''].filter(Boolean).join(' ');
}
export const linkLine = (e: El, m: CanvasModel) =>
  m.isIR ? `${e.id} ${e.linkKind}${e.label ? ` "${e.label}"` : ''}${e.mesh ? ' (mesh: every node of one row to every node of the other)' : ''}`
    : `${e.id}: ${e.a} → ${e.b} ${e.linkKind}${e.label ? ` "${e.label}"` : ''}`;

export type SnapshotOpts = { selection?: Selection; viewport?: Viewport; maxNodes?: number; maxLinks?: number };

/** The per-request canvas snapshot (text). Bounded: groups outside the focus (selection, else viewport) are collapsed to
 *  one line when the canvas has more than `maxNodes` nodes; links are capped to `maxLinks` (focus first). */
export function snapshot(state: CanvasState, o: SnapshotOpts = {}, m = buildModel(state)): string {
  const L: string[] = []; const maxNodes = o.maxNodes ?? 60, maxLinks = o.maxLinks ?? 50;
  const nodes = m.els.filter(e => e.kind === 'node'), groups = m.els.filter(e => e.kind === 'group'), links = m.els.filter(e => e.kind === 'link');
  const flows = m.els.filter(e => e.kind === 'flow'), panels = m.els.filter(e => e.kind === 'panel'), texts = m.els.filter(e => e.kind === 'text' || e.kind === 'note');
  L.push(`CANVAS ${qq(m.title)} · ${m.isIR ? 'engine doc (Tier Rails IR: rows are tiers; the engine lays out and routes)' : 'plain doc (hand-made React Flow canvas: rows are inferred from positions)'}`);
  L.push(`size: ${groups.length} groups, ${nodes.length} nodes, ${links.length} links, ${flows.length} flows, ${panels.length} panels, ${texts.length} notes/texts`);
  if (!state.doc.nodes.length) L.push('The canvas is EMPTY.');
  // focus
  const topOf = (id?: string): string | undefined => { let e = id ? m.byId.get(id) : undefined; let g = 0; while (e?.parent && g++ < 20) e = m.byId.get(e.parent); return e?.id; };
  const sel = (o.selection?.nodes ?? []).map(id => m.byId.get(id) ?? m.els.find(e => e.members?.includes(id))).filter((e): e is El => !!e);
  const selLinks = (o.selection?.edges ?? []).map(id => m.byId.get(id)).filter((e): e is El => !!e);
  L.push(`SELECTION: ${sel.length || selLinks.length ? [...sel.map(e => `${e.id} (${e.kind} ${qq(e.label)}${e.parent ? ` in ${e.parent}` : ''})`), ...selLinks.map(e => `${e.id} (link)`)].join(', ') : 'none'}`);
  let inView: Set<string> | undefined;
  if (o.viewport && o.viewport.zoom > 0) {
    const v = o.viewport; const r = { x: -v.x / v.zoom, y: -v.y / v.zoom, w: v.width / v.zoom, h: v.height / v.zoom };
    const vis = groups.filter(g => !g.parent && g.box && g.box.x < r.x + r.w && r.x < g.box.x + g.box.w && g.box.y < r.y + r.h && r.y < g.box.y + g.box.h).map(g => g.id);
    const all = groups.filter(g => !g.parent).length;
    L.push(`VIEWPORT: ${vis.length === all ? 'whole canvas visible' : `shows ${vis.join(', ') || 'no groups'}`} (zoom ${v.zoom.toFixed(2)})`);
    if (vis.length < all) inView = new Set(vis);
  }
  const focus = new Set<string>(sel.length ? sel.map(e => topOf(e.id)!).filter(Boolean) : inView ?? []);
  const collapse = nodes.length > maxNodes && focus.size > 0 ? (gid: string) => !focus.has(gid) : nodes.length > maxNodes ? (gid: string) => groups.filter(g => !g.parent).indexOf(m.byId.get(gid)!) >= 3 : () => false;
  // groups tree + nodes by row
  L.push('', 'GROUPS AND NODES (node: id "label" [pair] model|role [xN] (sublabel) {badges}; rows top→bottom, left→right):');
  const childGroups = (gid?: string) => groups.filter(g => g.parent === gid);
  const nodesIn = (gid?: string) => nodes.filter(n => n.parent === gid);
  const countIn = (gid: string): number => nodesIn(gid).length + childGroups(gid).reduce((a, g) => a + countIn(g.id), 0);
  let collapsed = 0;
  const mirrored = (g: El) => { if (!xon('snap2') || g.parent) return false;
    for (const r of new Set(nodes.filter(n => n.parent === g.id).map(n => n.row))) { const it = nodes.filter(n => n.parent === g.id && n.row === r && n.box); if (it.length >= 2) return it[0].box!.x > it[it.length - 1].box!.x; } return false; };
  const emitGroup = (g: El, ind: string) => {
    const head = `${ind}${g.id} ${qq(g.label)} ${g.groupKind ?? 'group'}${g.at ? ` at=${g.at}` : ''}${g.row && g.groupKind === 'cluster' ? ` row=${g.row}` : ''}${mirrored(g) ? ' [DRAWN MIRRORED: on screen its rows read right-to-left; the lists here are in source order, so "left" on screen = later in the list]' : ''}`;
    if (!g.parent && collapse(g.id)) { L.push(`${head} — ${countIn(g.id)} nodes (collapsed; find_elements group=${g.id})`); collapsed++; return; }
    L.push(head);
    emitRows(nodesIn(g.id), childGroups(g.id), ind + '  ');
  };
  const emitRows = (ns: El[], gs: El[], ind: string) => {
    const rows = [...new Set([...ns.map(n => n.row ?? ''), ...gs.map(c => c.row ?? '')])];
    for (const r of rows) {
      const items = ns.filter(n => (n.row ?? '') === r);
      if (items.length) L.push(`${ind}${r || 'nodes'}: ${items.map(nodeLine).join(' | ')}`);
      for (const c of gs.filter(c => (c.row ?? '') === r)) emitGroup(c, ind);
    }
  };
  for (const g of childGroups(undefined)) emitGroup(g, '');
  if (nodesIn(undefined).length) { L.push('(top level, no group)'); emitRows(nodesIn(undefined), [], '  '); }
  // links
  const inFocus = (id?: string) => !collapsed || focus.has(topOf(id) ?? '') || (!focus.size && !collapse(topOf(id) ?? ''));
  const shown = links.filter(l => inFocus(l.a?.split(':')[0]) || inFocus(l.b?.split(':')[0]));
  L.push('', `LINKS (${m.isIR ? 'id = a--b' : 'id: a → b'} kind "label"):`);
  for (const l of shown.slice(0, maxLinks)) L.push(linkLine(l, m));
  if (shown.length > maxLinks || shown.length < links.length) L.push(`... ${links.length - Math.min(shown.length, maxLinks)} more links (find_elements kind=link)`);
  if (flows.length) { L.push('', 'FLOWS:'); for (const f of flows) L.push(`${f.id} ${qq(f.label)}: ${(f.hops ?? []).join(' > ')}`); }
  if (panels.length && xon('snap2')) { L.push('', 'PANELS (all rows):'); for (const p of panels) { L.push(`${p.id} ${qq(p.label)}:`); for (const l of (p.lines ?? []).slice(0, 16)) L.push(`  ${l.slice(0, 140)}`); } }
  else if (panels.length) { L.push('', 'PANELS:'); for (const p of panels) L.push(`${p.id} ${qq(p.label)} (${p.lines?.length ?? 0} lines${p.lines?.[0] ? `; first: ${p.lines[0].slice(0, 60)}` : ''})`); }
  if (xon('snap2')) {
    const mg = links.filter(l => l.linkKind === 'mgmt'); const tops = groups.filter(g => !g.parent);
    if (mg.length) { const reached = new Set(mg.flatMap(l => [l.a, l.b]).map(x => topOf(x?.split(':')[0]) ?? x?.split('.')[0])); L.push('', `MANAGEMENT COVERAGE: mgmt links reach ${tops.filter(g => reached.has(g.id)).map(g => g.id).join(', ') || 'none'}; no mgmt link: ${tops.filter(g => !reached.has(g.id)).map(g => g.id).join(', ') || 'none'}`); }
  }
  if (texts.length) { L.push('', 'ANNOTATIONS:'); for (const t of texts.slice(0, 20)) L.push(`${t.id} ${t.kind} ${qq(t.label.slice(0, 80))}${t.anchor ? ` near ${t.anchor}` : ''}`); }
  const g = m.gates;
  L.push('', `PROBLEMS: ${g.overlaps} overlaps · ${g.edgesThruBoxes} links through boxes · ${g.dangling} dangling links · ${g.outOfParent} outside their group${m.lints.length ? ` · notes: ${m.lints.slice(0, 5).map(l => l.replace(/^L\d+\s+/, '')).join('; ')}${m.lints.length > 5 ? ` (+${m.lints.length - 5})` : ''}` : ''}`);
  return L.join('\n');
}
export const estimateTokens = (s: string) => Math.ceil(s.length / 4);
export type { AppDiagram };
