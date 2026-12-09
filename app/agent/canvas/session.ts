// One chat request = one CanvasSession: a server-side WORKING COPY of the client's canvas. Write tools go through
// `write()`, which gives the op a deep-cloned draft, then checks quality gates and either commits (and streams a patch
// to the client) or rolls back with a reason the model can act on. The client stays the source of truth: the next
// request (including an approval continuation) brings the canvas as the user sees it, patches applied.
import type { CanvasPatch, CanvasState, Selection, Viewport } from '../../src/copilot/protocol';
import { diffState, patchIsEmpty } from '../../src/copilot/protocol';
import { gatesOf, gatesWorse, type Gates, space } from '../../src/copilot/geometry';
import { builtinCatalog, type DeviceCatalog } from '../knowledge';
import { buildModel, snapshot, type CanvasModel } from './model';
import { OpError, type Draft } from './ops';
import { xon } from './config';
import { Dsl } from './irtext';
import { lintsOf } from '../validate';
import { checkDesign } from './reads';

export type WriteResult =
  | { ok: true; changes: string[]; created?: string[]; warnings?: string[]; gates: string; newIssues?: string[]; nowOnCanvas?: string[] }
  | { ok: false; error: string; stale?: true };

export class CanvasSession {
  state: CanvasState; selection?: Selection; viewport?: Viewport; catalog: DeviceCatalog;
  rev = 0; patches: CanvasPatch[] = [];
  onPatch?: (p: CanvasPatch) => void;
  /** rendered change journal (journal.ts), shown on top of every snapshot of this request */
  journal?: string;
  /** approval continuation: tool calls the user approved in the last message, and the ids the user touched since
   *  the approval was requested (journal). Those calls re-validate against the current canvas before acting. */
  approved = new Set<string>(); touched = new Set<string>(); userChanged = false;
  private reqId = Math.random().toString(36).slice(2, 8);
  private cache?: { rev: number; m: CanvasModel };
  constructor(o: { canvas: CanvasState; selection?: Selection; viewport?: Viewport; catalog?: DeviceCatalog; onPatch?: (p: CanvasPatch) => void; journal?: string }) {
    this.state = structuredClone(o.canvas); this.selection = o.selection; this.viewport = o.viewport;
    this.catalog = o.catalog ?? builtinCatalog(); this.onPatch = o.onPatch; this.journal = o.journal;
  }
  get isEmpty() { return !this.state.doc.nodes.length; }
  model(): CanvasModel { if (this.cache?.rev !== this.rev) this.cache = { rev: this.rev, m: buildModel(this.state) }; return this.cache.m; }
  snapshot() {
    if (xon('irops') && this.state.ir) {
      const m = this.model();
      const src = new Dsl(this.state.ir); src.materializeAll();
      const snap = `DIAGRAM SOURCE (Tier Rails IR; edit it with edit_ir; %% lines are comments)\n${src.text().trim()}\n\nPROBLEMS: ${m.gates.overlaps} overlaps · ${m.gates.edgesThruBoxes} links through boxes${m.lints.length ? ` · notes: ${m.lints.slice(0, 5).join('; ')}` : ''}`;
      return this.journal ? `${this.journal}\n\n${snap}` : snap;
    }
    let snap = snapshot(this.state, { selection: this.selection, viewport: this.viewport }, this.model());
    if (xon('turnlog') && this.done.length) snap = `ALREADY DONE IN THIS TURN (by you; the snapshot below already includes these changes, never apply them again):\n${this.done.map(x => `- ${x}`).join('\n')}\n\n${snap}`;
    return this.journal ? `${this.journal}\n\n${snap}` : snap;
  }

  /** Stale-approval guard: an APPROVED call (toolCallId in `approved`) whose targets were removed or changed by the
   *  user after the approval was requested is a no-op with a clear result, never an action on stale ids.
   *  `ids` undefined = whole-canvas action (generate / tidy): stale when the user changed anything. */
  staleApproval(toolCallId: string | undefined, ids?: string[]): string | undefined {
    if (!toolCallId || !this.approved.has(toolCallId)) return undefined;
    if (!ids) return this.userChanged ? 'Not done: the user changed the canvas after approving was requested, so this approval is stale. Nothing changed; ask again if it is still wanted.' : undefined;
    const m = this.model();
    const exists = (id: string) => m.byId.has(id) || m.els.some(e => e.members?.includes(id)) || m.byId.has(id.replace(/~grp$/, ''));
    const missing = ids.filter(id => !exists(id)), changed = ids.filter(id => exists(id) && this.touched.has(id));
    if (!missing.length && !changed.length) return undefined;
    return `Not done: since the approval was requested the user ${[missing.length ? `already removed ${missing.join(', ')}` : '', changed.length ? `changed ${changed.join(', ')}` : ''].filter(Boolean).join(' and ')}. Nothing was changed (stale approval). Check the snapshot and ask the user again if still needed.`;
  }

  /** Run one write op on a draft. Rollback when the op throws, adds a hard lint (engine docs), or makes a quality gate
   *  worse (overlaps, links through boxes, dangling links, children outside their group). */
  async write(op: string, fn: (d: Draft) => Promise<void> | void, o: { allowWorse?: boolean } = {}): Promise<WriteResult> {
    // parallel tool calls (one model step) run one after the other, each on the latest committed state: otherwise two
    // drafts of the same base overwrite each other (lost update; found live, conversation B03)
    const run = this.queue.then(() => this.writeNow(op, fn, o)); this.queue = run.then(() => undefined, () => undefined); return run;
  }
  private queue: Promise<void> = Promise.resolve();
  /** turnlog: changes committed in this request (round 9) */
  done: string[] = [];
  private async writeNow(op: string, fn: (d: Draft) => Promise<void> | void, o: { allowWorse?: boolean }): Promise<WriteResult> {
    const before = this.state;
    const d: Draft = { state: structuredClone(before), changes: [], created: [], warnings: [] };
    try { await fn(d); }
    catch (e) {
      if (e instanceof OpError) return { ok: false, error: e.message };
      return { ok: false, error: `internal error, nothing changed: ${(e as Error)?.message ?? e}` };
    }
    const g0: Gates = gatesOf(before.doc), g1 = gatesOf(d.state.doc);
    const worse = gatesWorse(g0, g1);
    if (worse.length && !o.allowWorse && space.mode !== 'raw') return { ok: false, error: `rolled back: the change would add ${worse.join(', ')}. Try another side (below / above / left / right) or another anchor or group; do not run tidy_layout unless the user asked for it.` };
    const patch = diffState(before, d.state, this.rev + 1, op, d.changes);
    if (patchIsEmpty(patch)) return { ok: true, changes: d.changes.length ? d.changes : ['no visible change'], warnings: d.warnings.length ? d.warnings : undefined, gates: fmt(g1) };
    // optimistic concurrency: the client applies the patch only on the version it was computed on
    patch.baseVersion = before.version ?? ''; patch.version = `a${this.reqId}.${this.rev + 1}`;
    d.state.version = patch.version;
    const m0 = this.model(); this.done.push(...d.changes);
    this.state = d.state; this.rev++; this.patches.push(patch); this.onPatch?.(patch);
    const extra: Record<string, string[]> = {};
    if (xon('consist') && before.ir && d.state.ir) { const c = await consistencyDelta(m0, before.ir, this.model(), d.state.ir); if (c.length) extra.newIssues = c; }
    if (xon('seq')) extra.nowOnCanvas = echo(this.model(), [...d.changes, ...d.created].join(' '));
    // round 10: say which existing groups moved to make room, so the agent can tell the user ("DC-B moved right")
    if (!before.ir) { const p0 = new Map(before.doc.nodes.map(n => [n.id, n.position])); const sh = d.state.doc.nodes.filter(n => n.type === 'group' && p0.has(n.id) && !d.created.includes(n.id) && (Math.abs(p0.get(n.id)!.x - n.position.x) > 8 || Math.abs(p0.get(n.id)!.y - n.position.y) > 8)).map(n => { const p = p0.get(n.id)!, q = n.position; const dx = q.x - p.x, dy = q.y - p.y; return `${n.id} ${Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up')} ${Math.round(Math.max(Math.abs(dx), Math.abs(dy)))} px`; }); if (sh.length) extra.shifted = sh.length > 8 ? [...sh.slice(0, 8), `+${sh.length - 8} more`] : sh; }
    return { ok: true, changes: d.changes, ...(d.created.length ? { created: d.created } : {}), ...(d.warnings.length ? { warnings: d.warnings } : {}), gates: fmt(g1) + (worse.length ? ` (worse: ${worse.join(', ')})` : ''), ...extra };
  }
}
const fmt = (g: Gates) => `${g.overlaps} overlaps, ${g.edgesThruBoxes} links through boxes, ${g.dangling} dangling links${g.cramped ? `, ${g.cramped} tight gaps` : ''}`;

// ---------------------------------------------------------------- round 9 experiments (config.ts xon)
/** consist: design facts that got WORSE with this write (a report, not a score): broken flow hops, newly unlinked
 *  nodes, risks that lost their anchor, BoM drift, meshes or flows that disappeared. */
async function consistencyDelta(m0: CanvasModel, ir0: string, m1: CanvasModel, ir1: string): Promise<string[]> {
  const out: string[] = [];
  const gaps = (l: string[]) => l.filter(x => /FLOW_GAP/.test(x)).map(x => x.replace(/^L\d+\s+FLOW_GAP\s+/, ''));
  const g0 = new Set(gaps(await lintsOf(ir0))); for (const g of gaps(await lintsOf(ir1))) if (!g0.has(g)) out.push(`flow hop ${g}: the two hops are not linked any more (fix the flow with its hops, or tell the user)`);
  const linked = (m: CanvasModel) => { const s = new Set<string>(); for (const e of m.els) if (e.kind === 'link') for (const x of [e.a, e.b]) if (x) { s.add(x); s.add(x.split('.').slice(0, 2).join('.')); } return s; };
  const l0 = linked(m0), l1 = linked(m1);
  const unl = m1.els.filter(e => e.kind === 'node' && l0.has(e.id) && !l1.has(e.id) && !e.id.startsWith('ann.')).map(e => `${e.id} "${e.label}"`);
  if (unl.length) out.push(`now unlinked (no link left): ${unl.join(', ')} — tell the user or reconnect them if the request implies it`);
  for (const f of m0.els.filter(e => e.kind === 'flow')) { const n = m1.byId.get(f.id); if (!n) out.push(`flow ${f.id} was removed`); else if ((n.hops ?? []).join('>') !== (f.hops ?? []).join('>')) out.push(`flow ${f.id} is now ${(n.hops ?? []).join(' > ')} (was ${(f.hops ?? []).join(' > ')})`); }
  const refs = (m: CanvasModel) => m.els.filter(e => e.kind === 'panel').flatMap(p => (p.lines ?? []).filter(l => / @[\w.:-]+$/.test(l)).map(l => l.replace(/ @[\w.:-]+$/, '')));
  const r1 = new Set(refs(m1)); for (const r of refs(m0)) if (!r1.has(r)) out.push(`risk/note lost its anchor: "${r.slice(0, 80)}"`);
  const bom = (m: CanvasModel) => checkDesign(m).split('\n').find(l => l.startsWith('BoM ')) ?? '';
  const b0 = bom(m0), b1 = bom(m1); if (b1 !== b0 && !/consistent$/.test(b1)) out.push(`${b1} (update the BoM rows if the user expects a consistent BoM, or mention it)`);
  for (const e of m0.els.filter(e => e.kind === 'link' && e.mesh)) if (!m1.byId.has(e.id)) out.push(`mesh ${e.id} disappeared (a whole tier-to-tier wiring)`);
  return out;
}
/** seq: the rows of every group the write touched, as they are NOW, so the next step does not plan on stale state. */
function echo(m: CanvasModel, text: string): string[] {
  const ids = new Set((text.match(/\b[a-z][\w-]*(\.[\w-]+)+/gi) ?? []).map(x => x.split('.')[0]));
  const out: string[] = [];
  for (const g of m.els.filter(e => e.kind === 'group' && !e.parent && ids.has(e.id))) {
    const rows = new Map<string, string[]>();
    for (const n of m.els.filter(e => e.kind === 'node' && (e.parent === g.id || m.byId.get(e.parent ?? '')?.parent === g.id))) { const r = n.row ?? ''; rows.set(r, [...(rows.get(r) ?? []), n.id]); }
    out.push(`${g.id}: ${[...rows].map(([r, l]) => `${r}: ${l.join(', ')}`).join(' | ')}`);
  }
  return out.slice(0, 6);
}
