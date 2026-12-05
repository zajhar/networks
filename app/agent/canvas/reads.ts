// Read tools: detail on demand, so the per-request snapshot can stay small. All answers are text computed in code.
import { analyseDoc, exportElements, textReport } from '../../src/concepts/tier-rails/analysis';
import type { CanvasState } from '../../src/copilot/protocol';
import { matchSku, type DeviceCatalog } from '../knowledge';
import { buildModel, linkLine, nodeLine, type CanvasModel, type El } from './model';
import { resolveEl } from './ops';

export function findElements(m: CanvasModel, i: { query?: string; kind?: string; group?: string; limit?: number }) {
  const q = i.query?.toLowerCase().trim(); const lim = Math.min(i.limit ?? 30, 80);
  const inGroup = (e: El, g: string): boolean => { let p = e.parent; let k = 0; while (p && k++ < 20) { if (p === g) return true; p = m.byId.get(p)?.parent; } return (e.kind === 'link' && ((e.a ?? '').startsWith(g + '.') || (e.b ?? '').startsWith(g + '.'))); };
  const hits = m.els.filter(e => (!i.kind || e.kind === i.kind) && (!i.group || inGroup(e, i.group))
    && (!q || [e.id, e.label, e.model, e.sub, e.icon, e.row, ...(e.badges ?? [])].some(v => v?.toLowerCase().includes(q))));
  if (!hits.length) return `no match${q ? ` for "${i.query}"` : ''}${i.kind ? ` kind=${i.kind}` : ''}${i.group ? ` in ${i.group}` : ''}`;
  return [`${hits.length} match(es)${hits.length > lim ? `, first ${lim}` : ''}:`, ...hits.slice(0, lim).map(e => describe(e, m))].join('\n');
}
const describe = (e: El, m: CanvasModel) =>
  e.kind === 'node' ? `node ${nodeLine(e)}${e.parent ? ` in ${e.parent}` : ''}${e.row ? ` row ${e.row}` : ''}`
    : e.kind === 'link' ? `link ${linkLine(e, m)}`
    : e.kind === 'group' ? `group ${e.id} "${e.label}" ${e.groupKind ?? ''}${e.parent ? ` in ${e.parent}` : ''}`
    : `${e.kind} ${e.id} "${e.label}"`;

const linksOf = (m: CanvasModel, id: string) => m.els.filter(e => e.kind === 'link' && [e.a, e.b].some(x => x === id || x?.startsWith(id + '.') || (x?.includes(':') && x.split(':')[0] === id.split('.')[0] && m.byId.get(id)?.row === x.split(':')[1])));

export function getElement(m: CanvasModel, id: string, catalog: DeviceCatalog) {
  const e = resolveEl(m, id); const L = [describe(e, m)];
  if (e.kind === 'node') {
    if (e.members) L.push(`drawn as ${e.members.join(' + ')} (redundant pair with peer-link)`);
    if (e.model) { const s = matchSku(e.model, catalog)?.device; if (s) L.push(`catalog ${s.sku}: ${s.family}, series ${s.series}${s.buffer ? `, ${s.buffer} buffer` : ''}; ports ${s.ports.map(p => `${p.count}x${p.speed}`).join(' + ')}; roles ${s.roles.join(', ')}; traits ${s.traits.join(', ')}`); else L.push(`model ${e.model} is not in the catalog`); }
    const ls = linksOf(m, e.id); L.push(`links (${ls.length}): ${ls.map(l => `${l.id} ${l.linkKind}${l.label ? ` "${l.label}"` : ''}`).join('; ') || 'none'}`);
    const fl = m.els.filter(f => f.kind === 'flow' && f.hops?.some(h => h === e.id || e.members?.includes(h))); if (fl.length) L.push(`in flows: ${fl.map(f => f.id).join(', ')}`);
    const risks = m.els.filter(p => p.kind === 'panel' && p.id.includes('risk')).flatMap(p => (p.lines ?? []).filter(x => x.includes(`@${e.id}`))); if (risks.length) L.push(`risks: ${risks.join(' | ')}`);
  } else if (e.kind === 'group') {
    const kids = m.els.filter(x => x.parent === e.id);
    L.push(`contains ${kids.length}: ${kids.map(k => `${k.id}${k.row ? `(${k.row})` : ''}`).join(', ')}`);
    const out = m.els.filter(l => l.kind === 'link' && (((l.a ?? '').startsWith(e.id + '.') || l.a === e.id) !== ((l.b ?? '').startsWith(e.id + '.') || l.b === e.id)));
    L.push(`links leaving the group (${out.length}): ${out.slice(0, 20).map(l => l.id).join(', ') || 'none'}`);
  } else if (e.kind === 'link') {
    for (const end of [e.a, e.b]) { const x = end ? m.byId.get(end) ?? m.els.find(y => y.members?.includes(end)) : undefined; if (x) L.push(`end ${end}: ${describe(x, m)}`); }
  } else if (e.lines?.length) L.push(...e.lines.slice(0, 40).map(l => `  ${l}`));
  else if (e.hops) L.push(`hops: ${e.hops.join(' > ')}`);
  return L.join('\n');
}

/** Unit-level link graph (mgmt links excluded: they never carry traffic). Pair members map to the pair unit. */
function graph(m: CanvasModel) {
  const unit = (x: string) => m.byId.has(x) ? x : m.els.find(e => e.members?.includes(x))?.id ?? x;
  const g = new Map<string, { to: string; via: string }[]>();
  const add = (a: string, b: string, via: string) => { for (const [x, y] of [[a, b], [b, a]]) { if (!g.has(x)) g.set(x, []); g.get(x)!.push({ to: y, via }); } };
  for (const l of m.els) {
    if (l.kind !== 'link' || l.linkKind === 'mgmt' || !l.a || !l.b) continue;
    if (l.mesh) { const [s, ta] = l.a.split(':'), tb = l.b.split(':')[1]; const A = m.els.filter(e => e.kind === 'node' && e.parent === s && e.row === ta), B = m.els.filter(e => e.kind === 'node' && e.parent === s && e.row === tb); for (const x of A) for (const y of B) add(x.id, y.id, l.id); continue; }
    add(unit(l.a), unit(l.b), l.id);
  }
  // a node inside a group reaches the group (group-level links such as "ops.cvp .. pop")
  for (const e of m.els) if (e.kind === 'node' && e.parent) { let p: string | undefined = e.parent; let k = 0; while (p && k++ < 5) { if (g.has(p)) add(e.id, p, 'member'); p = m.byId.get(p)?.parent; } }
  return { g, unit };
}

export function tracePath(m: CanvasModel, from: string, to: string) {
  const a = resolveEl(m, from, ['node', 'group']).id, b = resolveEl(m, to, ['node', 'group']).id;
  const { g } = graph(m); const prev = new Map<string, { n: string; via: string }>([[a, { n: '', via: '' }]]); const q = [a];
  while (q.length) { const x = q.shift()!; if (x === b) break; for (const y of g.get(x) ?? []) if (!prev.has(y.to)) { prev.set(y.to, { n: x, via: y.via }); q.push(y.to); } }
  if (!prev.has(b)) return `no linked path from ${a} to ${b} (management links ignored)`;
  const path: string[] = []; const vias: string[] = []; for (let x = b; x !== a; x = prev.get(x)!.n) { path.unshift(x); vias.unshift(prev.get(x)!.via); } path.unshift(a);
  return `path (${path.length - 1} hops): ${path.map(id => `${id}${m.byId.get(id)?.pair ? ' (pair)' : ''}`).join(' > ')}\nvia links: ${vias.join(', ')}`;
}

/** Design facts computed in code (the model explains them; it does not have to derive them from the snapshot):
 *  single points of failure (articulation nodes that are not redundant pairs), BoM vs drawn device counts, lints. */
export function checkDesign(m: CanvasModel) {
  const L: string[] = [];
  const { g } = graph(m);
  // Tarjan articulation points on the undirected unit graph
  const disc = new Map<string, number>(), low = new Map<string, number>(); const ap = new Set<string>(); let t = 0;
  const dfs = (u: string, parent?: string) => {
    disc.set(u, ++t); low.set(u, t); let kids = 0;
    for (const { to: v } of g.get(u) ?? []) {
      if (!disc.has(v)) { kids++; dfs(v, u); low.set(u, Math.min(low.get(u)!, low.get(v)!)); if (parent !== undefined && low.get(v)! >= disc.get(u)!) ap.add(u); }
      else if (v !== parent) low.set(u, Math.min(low.get(u)!, disc.get(v)!));
    }
    if (parent === undefined && kids > 1) ap.add(u);
  };
  for (const n of g.keys()) if (!disc.has(n)) dfs(n);
  const spof = [...ap].filter(id => { const e = m.byId.get(id); return e?.kind === 'node' && !e.pair && (e.count ?? 1) <= 1; });
  L.push(`SPOF candidates (single, non-redundant nodes whose failure splits the linked topology): ${spof.length ? spof.map(id => `${id} "${m.byId.get(id)!.label}"`).join(', ') : 'none'}`);
  const pairsCut = [...ap].filter(id => m.byId.get(id)?.pair); if (pairsCut.length) L.push(`redundant pairs on a cut path (ok if both members are healthy): ${pairsCut.join(', ')}`);
  const isolated = m.els.filter(e => e.kind === 'node' && !g.has(e.id)); if (isolated.length) L.push(`unlinked nodes: ${isolated.slice(0, 15).map(e => e.id).join(', ')}`);
  // BoM consistency
  const bom = m.els.find(e => e.kind === 'panel' && /bom|bill/i.test(e.id + e.label));
  const drawn = new Map<string, number>();
  for (const e of m.els) if (e.kind === 'node' && e.model) drawn.set(e.model, (drawn.get(e.model) ?? 0) + (e.pair ? 2 : 1) * (e.count ?? 1));
  if (bom?.lines?.length) {
    const head = bom.lines[0].split('|').map(s => s.trim().toLowerCase()); const mi = head.findIndex(h => /model|sku/.test(h)), qi = head.findIndex(h => /qty|count|quantity/.test(h));
    if (mi >= 0 && qi >= 0) {
      const listed = new Map<string, number>(); for (const r of bom.lines.slice(1)) { const c = r.split('|').map(s => s.trim()); const k = c[mi]; listed.set(k, (listed.get(k) ?? 0) + (parseInt(c[qi]) || 0)); }
      const all = new Set([...listed.keys(), ...drawn.keys()]);
      const diff = [...all].filter(k => (listed.get(k) ?? 0) !== (drawn.get(k) ?? 0)).map(k => `${k}: BoM ${listed.get(k) ?? 0} vs drawn ${drawn.get(k) ?? 0}`);
      L.push(`BoM (${bom.id}) vs drawn boxes (pair = 2, xN = N): ${diff.length ? diff.join('; ') : 'consistent'}`);
      L.push('note: a BoM may legitimately list more units than drawn (representative nodes); flag only real gaps');
    } else L.push(`BoM panel ${bom.id} has no Model/Qty columns`);
  } else L.push(`no BoM panel; drawn models: ${[...drawn.entries()].map(([k, v]) => `${k}×${v}`).join(', ') || 'none'}`);
  if (m.lints.length) L.push(`engine notes: ${m.lints.slice(0, 8).join('; ')}`);
  L.push(`layout gates: ${m.gates.overlaps} overlaps, ${m.gates.edgesThruBoxes} links through boxes, ${m.gates.dangling} dangling links`);
  return L.join('\n');
}

/** Geometry report (text + ASCII map), the R5 "text" feedback mode. No numeric score: problems are listed by id. */
export async function layoutReport(state: CanvasState) {
  if (!state.doc.nodes.length) return 'empty canvas';
  if (state.ir) { const { elements } = await exportElements(state.ir); return textReport(analyseDoc(state.doc, elements)); }
  const groups = state.doc.nodes.filter(n => n.type === 'group');
  const el = { title: { text: (state.doc.nodes.find(n => n.id === 'title')?.data as { text?: string })?.text ?? state.doc.meta.title }, containers: groups.map(g => ({ id: g.id, label: (g.data as { label: string }).label, kind: 'group', parent: g.parentId ?? null, children: state.doc.nodes.filter(n => n.parentId === g.id).map(n => n.id) })) };
  return textReport(analyseDoc(state.doc, el));
}
export { buildModel };
