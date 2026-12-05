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
  | { ok: false; error: string };

export class CanvasSession {
  state: CanvasState; selection?: Selection; viewport?: Viewport; catalog: DeviceCatalog;
  rev = 0; patches: CanvasPatch[] = [];
  onPatch?: (p: CanvasPatch) => void;
  private cache?: { rev: number; m: CanvasModel };
  constructor(o: { canvas: CanvasState; selection?: Selection; viewport?: Viewport; catalog?: DeviceCatalog; onPatch?: (p: CanvasPatch) => void }) {
    this.state = structuredClone(o.canvas); this.selection = o.selection; this.viewport = o.viewport;
    this.catalog = o.catalog ?? builtinCatalog(); this.onPatch = o.onPatch;
  }
  get isEmpty() { return !this.state.doc.nodes.length; }
  model(): CanvasModel { if (this.cache?.rev !== this.rev) this.cache = { rev: this.rev, m: buildModel(this.state) }; return this.cache.m; }
  snapshot() { return snapshot(this.state, { selection: this.selection, viewport: this.viewport }, this.model()); }

  /** Run one write op on a draft. Rollback when the op throws, adds a hard lint (engine docs), or makes a quality gate
   *  worse (overlaps, links through boxes, dangling links, children outside their group). */
  async write(op: string, fn: (d: Draft) => Promise<void> | void, o: { allowWorse?: boolean } = {}): Promise<WriteResult> {
    const before = this.state;
    const d: Draft = { state: structuredClone(before), changes: [], created: [], warnings: [] };
    try { await fn(d); }
    catch (e) {
      if (e instanceof OpError) return { ok: false, error: e.message };
      return { ok: false, error: `internal error, nothing changed: ${(e as Error)?.message ?? e}` };
    }
    const g0: Gates = gatesOf(before.doc), g1 = gatesOf(d.state.doc);
    const worse = gatesWorse(g0, g1);
    if (worse.length && !o.allowWorse) return { ok: false, error: `rolled back: the change would add ${worse.join(', ')}. Try another anchor/side or group, or tidy_layout first.` };
    const patch = diffState(before, d.state, this.rev + 1, op, d.changes);
    if (patchIsEmpty(patch)) return { ok: true, changes: d.changes.length ? d.changes : ['no visible change'], warnings: d.warnings.length ? d.warnings : undefined, gates: fmt(g1) };
    this.state = d.state; this.rev++; this.patches.push(patch); this.onPatch?.(patch);
    return { ok: true, changes: d.changes, ...(d.created.length ? { created: d.created } : {}), ...(d.warnings.length ? { warnings: d.warnings } : {}), gates: fmt(g1) + (worse.length ? ` (worse: ${worse.join(', ')})` : '') };
  }
}
const fmt = (g: Gates) => `${g.overlaps} overlaps, ${g.edgesThruBoxes} links through boxes, ${g.dangling} dangling links${g.cramped ? `, ${g.cramped} tight gaps` : ''}`;
