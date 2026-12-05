// One chat request = one CanvasSession: a server-side WORKING COPY of the client's canvas. Write tools go through
// `write()`, which gives the op a deep-cloned draft, then checks quality gates and either commits (and streams a patch
// to the client) or rolls back with a reason the model can act on. The client stays the source of truth: the next
// request (including an approval continuation) brings the canvas as the user sees it, patches applied.
import type { CanvasPatch, CanvasState, Selection, Viewport } from '../../src/copilot/protocol';
import { diffState, patchIsEmpty } from '../../src/copilot/protocol';
import { gatesOf, gatesWorse, type Gates } from '../../src/copilot/geometry';
import { builtinCatalog, type DeviceCatalog } from '../knowledge';
import { buildModel, snapshot, type CanvasModel } from './model';
import { OpError, type Draft } from './ops';

export type WriteResult =
  | { ok: true; changes: string[]; created?: string[]; warnings?: string[]; gates: string }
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
    const snap = snapshot(this.state, { selection: this.selection, viewport: this.viewport }, this.model());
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
    if (worse.length && !o.allowWorse) return { ok: false, error: `rolled back: the change would add ${worse.join(', ')}. Try another side (below / above / left / right) or another anchor or group; do not run tidy_layout unless the user asked for it.` };
    const patch = diffState(before, d.state, this.rev + 1, op, d.changes);
    if (patchIsEmpty(patch)) return { ok: true, changes: d.changes.length ? d.changes : ['no visible change'], warnings: d.warnings.length ? d.warnings : undefined, gates: fmt(g1) };
    // optimistic concurrency: the client applies the patch only on the version it was computed on
    patch.baseVersion = before.version ?? ''; patch.version = `a${this.reqId}.${this.rev + 1}`;
    d.state.version = patch.version;
    this.state = d.state; this.rev++; this.patches.push(patch); this.onPatch?.(patch);
    return { ok: true, changes: d.changes, ...(d.created.length ? { created: d.created } : {}), ...(d.warnings.length ? { warnings: d.warnings } : {}), gates: fmt(g1) + (worse.length ? ` (worse: ${worse.join(', ')})` : '') };
  }
}
const fmt = (g: Gates) => `${g.overlaps} overlaps, ${g.edgesThruBoxes} links through boxes, ${g.dangling} dangling links${g.cramped ? `, ${g.cramped} tight gaps` : ''}`;
