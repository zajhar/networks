// Change journal: what the USER changed on the canvas since the agent last saw it (end of its last turn / abort /
// approval pause). Browser-safe (the client computes it; the server validates + renders it).
//
// It is a DIFF baseline → current over the copilot's element model (model.ts), not an event log, so drag-then-drag-back
// or add-then-delete nets to nothing. Rules (README "Edge cases"):
//  - moves come from user pins (drags) only, summarised per element / group, ignored under MOVE_MIN_PX; children that
//    moved with their dragged group are not listed; geometry the engine/router changed (edge points, re-layout) never is;
//  - removed / added groups and nodes absorb their contents and attached links ("with 3 nodes, 2 links");
//  - labels are DATA: the renderer quotes, strips newlines/tags and truncates them (prompt-injection safe);
//  - big diffs (replaced / regenerated diagram, > JOURNAL_MAX_ITEMS) collapse to one line + "snapshot is authoritative".
import type { CanvasState } from '../../src/copilot/protocol';
import { absPos } from '../../src/copilot/protocol';
import { buildModel, type CanvasModel, type El } from './model';

export const MOVE_MIN_PX = 8;
export const JOURNAL_MAX_ITEMS = 25;
/** hard caps of the wire format (validated on the server) */
export const JOURNAL_WIRE = { items: 200, str: 200, turns: 10 } as const;

export type JournalItem = {
  op: 'add' | 'remove' | 'change' | 'member' | 'move';
  kind: string; id: string; label?: string;
  /** change: field name; member: from/to group; move: to = direction text */
  field?: string; from?: string; to?: string;
  /** add/remove: absorbed contents, e.g. "3 nodes, 2 links" */
  with?: string;
};
export type Journal = {
  items: JournalItem[];
  /** number of items before the wire cap */
  total: number;
  /** the canvas was replaced / regenerated (doc kind flipped, or new title and little overlap) */
  replaced?: boolean;
  /** labels of agent turns the user undid / redid since the baseline */
  undid?: string[]; redid?: string[];
  /** agent patches the client rejected (version mismatch: the user edited during the turn) */
  rejected?: { op: string; changes: string[] }[];
};

const s60 = (s?: string) => (s ?? '').slice(0, 80);
const anc = (m: CanvasModel, e: El, set: Set<string>) => { let p = e.parent, g = 0; while (p && g++ < 30) { if (set.has(p)) return true; p = m.byId.get(p)?.parent; } return false; };
const endIn = (m: CanvasModel, ref: string | undefined, set: Set<string>) => {
  if (!ref) return false; const id = ref.split(':')[0]; if (set.has(id)) return true;
  const e = m.byId.get(id) ?? m.els.find(x => x.members?.includes(id)); return !!e && (set.has(e.id) || anc(m, e, set));
};
const dir = (dx: number, dy: number) => [Math.abs(dx) >= MOVE_MIN_PX ? `${dx > 0 ? 'right' : 'left'} ${Math.round(Math.abs(dx))}px` : '', Math.abs(dy) >= MOVE_MIN_PX ? `${dy > 0 ? 'down' : 'up'} ${Math.round(Math.abs(dy))}px` : ''].filter(Boolean).join(', ');

/** Element-level diff a → b (both full canvas states). */
export function diffCanvas(a: CanvasState, b: CanvasState): { items: JournalItem[]; replaced: boolean } {
  const ma = buildModel(a), mb = buildModel(b); const items: JournalItem[] = [];
  const structural = (m: CanvasModel) => m.els.filter(e => e.kind === 'node' || e.kind === 'group').map(e => e.id);
  const ia = new Set(structural(ma)), ib = new Set(structural(mb));
  const common = [...ia].filter(x => ib.has(x)).length;
  const replaced = !!a.ir !== !!b.ir || (ma.title !== mb.title && common < 0.5 * Math.max(ia.size, ib.size, 1));

  // removed / added (contents of a removed/added group and links attached to removed/added nodes are absorbed)
  const side = (from: CanvasModel, to: CanvasModel, op: 'remove' | 'add') => {
    const gone = from.els.filter(e => !to.byId.has(e.id));
    const goneBoxes = new Set(gone.filter(e => e.kind === 'group' || e.kind === 'node').map(e => e.id));
    for (const e of gone) {
      if ((e.kind === 'group' || e.kind === 'node' || e.kind === 'text' || e.kind === 'note') && anc(from, e, goneBoxes)) continue;
      if (e.kind === 'link' && (endIn(from, e.a, goneBoxes) || endIn(from, e.b, goneBoxes))) continue;
      const it: JournalItem = { op, kind: e.kind, id: e.id, label: s60(e.label) };
      if (e.kind === 'link') { it.from = e.a; it.to = e.b; }
      if (e.parent && e.kind !== 'link') it.from = e.parent;
      const inside = e.kind === 'group' ? from.els.filter(x => (x.kind === 'node') && anc(from, x, new Set([e.id]))).length : 0;
      const links = e.kind === 'group' || e.kind === 'node' ? from.els.filter(x => x.kind === 'link' && (endIn(from, x.a, new Set([e.id])) || endIn(from, x.b, new Set([e.id])))).length : 0;
      const w = [inside ? `${inside} node${inside > 1 ? 's' : ''}` : '', links ? `${links} link${links > 1 ? 's' : ''}` : ''].filter(Boolean).join(', ');
      if (w) it.with = w;
      items.push(it);
    }
  };
  side(ma, mb, 'remove'); side(mb, ma, 'add');

  // changed fields (ids present on both sides)
  const F: Record<string, (keyof El)[]> = { node: ['label', 'model', 'icon', 'sub', 'count', 'pair'], group: ['label', 'tone'], link: ['label', 'linkKind', 'a', 'b'], text: ['label'], note: ['label'], panel: ['lines'], flow: ['hops'] };
  const show = (v: unknown) => (Array.isArray(v) ? `${v.length} item(s)` : v === undefined || v === '' ? '(none)' : String(v));
  for (const e of mb.els) {
    const o = ma.byId.get(e.id); if (!o || o.kind !== e.kind) continue;
    for (const f of F[e.kind] ?? []) {
      if (JSON.stringify(o[f] ?? null) === JSON.stringify(e[f] ?? null)) continue;
      const name = f === 'icon' ? 'role' : f === 'sub' ? 'sublabel' : f === 'linkKind' ? 'kind' : f === 'lines' ? 'rows' : f;
      items.push({ op: 'change', kind: e.kind, id: e.id, label: s60(e.label), field: name, from: s60(show(o[f])), to: s60(show(e[f])) });
    }
    if ((e.kind === 'node' || e.kind === 'group') && (o.parent ?? '') !== (e.parent ?? '')) items.push({ op: 'member', kind: e.kind, id: e.id, label: s60(e.label), from: o.parent ?? '(top level)', to: e.parent ?? '(top level)' });
  }

  // moves = user drags (pins), per element; a child that moved with its dragged group is not listed
  const pa = a.pins ?? {}, pb = b.pins ?? {};
  const moved = new Map<string, { el: El; dx: number; dy: number }>();
  for (const [id, p] of Object.entries(pb)) {
    const q = pa[id]; if (q && Math.abs(q.x - p.x) < 1 && Math.abs(q.y - p.y) < 1) continue;
    const A = q ?? absPos(a.doc, id); if (!A) continue;
    const dx = p.x - A.x, dy = p.y - A.y; if (Math.hypot(dx, dy) < MOVE_MIN_PX) continue;
    const el = mb.byId.get(id) ?? mb.els.find(e => e.members?.includes(id)) ?? mb.byId.get(id.replace(/~grp$/, ''));
    if (!el || !ma.byId.has(el.id) || moved.has(el.id)) continue;
    moved.set(el.id, { el, dx, dy });
  }
  for (const { el, dx, dy } of moved.values()) {
    let p = el.parent, g = 0, withParent = false;
    while (p && g++ < 30) { const pm = moved.get(p); if (pm && Math.abs(pm.dx - dx) < MOVE_MIN_PX && Math.abs(pm.dy - dy) < MOVE_MIN_PX) { withParent = true; break; } p = mb.byId.get(p)?.parent; }
    if (withParent) continue;
    items.push({ op: 'move', kind: el.kind, id: el.id, label: s60(el.label), to: dir(dx, dy), ...(el.parent ? { from: el.parent } : {}) });
  }
  return { items, replaced };
}

export type JournalExtras = Pick<Journal, 'undid' | 'redid' | 'rejected'>;
/** Client side: the journal to send with a request, or undefined when there is nothing to say (or no baseline yet). */
export function buildJournal(baseline: CanvasState | undefined, current: CanvasState, extras: JournalExtras = {}): Journal | undefined {
  if (!baseline) return undefined;
  const { items, replaced } = diffCanvas(baseline, current);
  const j: Journal = { items: items.slice(0, JOURNAL_WIRE.items), total: items.length, ...(replaced ? { replaced } : {}) };
  for (const k of ['undid', 'redid', 'rejected'] as const) if (extras[k]?.length) (j as Record<string, unknown>)[k] = extras[k]!.slice(-JOURNAL_WIRE.turns);
  return journalIsEmpty(j) ? undefined : j;
}
export const journalIsEmpty = (j?: Journal) => !j || (!j.items.length && !j.undid?.length && !j.rejected?.length && !j.replaced);

/** Element ids the journal says the user touched (removed / changed / moved / re-parented). */
export const touchedIds = (j?: Journal) => new Set((j?.items ?? []).map(i => i.id));

// ---------------------------------------------------------------- rendering (server; the text is model input)
/** Canvas text is untrusted: one line, no quotes / angle brackets / backticks, bounded. */
export const dataText = (s: string | undefined, max = 60) => {
  const t = String(s ?? '').replace(/[\r\n\t\u2028\u2029]+/g, ' ').replace(/["`]/g, "'").replace(/</g, '‹').replace(/>/g, '›').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const idText = (s: string | undefined) => String(s ?? '').replace(/[^\w.:~\-– ]/g, '_').slice(0, 60);
const q = (s?: string) => `"${dataText(s)}"`;

function itemLine(i: JournalItem): string {
  const what = `${i.kind} ${idText(i.id)}${i.label && i.kind !== 'link' ? ` ${q(i.label)}` : ''}`;
  switch (i.op) {
    case 'add': return `- added ${what}${i.kind === 'link' ? ` (${idText(i.from)} – ${idText(i.to)}${i.label ? ` ${q(i.label)}` : ''})` : i.from ? ` in ${idText(i.from)}` : ''}${i.with ? ` with ${dataText(i.with)}` : ''}`;
    case 'remove': return `- removed ${what}${i.kind === 'link' ? ` (${idText(i.from)} – ${idText(i.to)})` : i.from ? ` (was in ${idText(i.from)})` : ''}${i.with ? ` and its ${dataText(i.with)}` : ''}`;
    case 'change': return `- changed ${what}: ${dataText(i.field, 20)} ${q(i.from)} → ${q(i.to)}`;
    case 'member': return `- moved ${what} from group ${idText(i.from)} to ${idText(i.to)}`;
    case 'move': return `- dragged ${what}${i.from ? ` (in ${idText(i.from)})` : ''} ${dataText(i.to, 40)} (position is pinned)`;
  }
}

/** The "changes since your last turn" section that goes on top of the snapshot; undefined when empty. */
export function renderJournal(j?: Journal): string | undefined {
  if (journalIsEmpty(j)) return undefined;
  const L = ['CHANGES SINCE YOUR LAST TURN (made by the user on purpose: keep them; never revert, redo or tidy them away unless asked):'];
  if (j!.undid?.length) L.push(`- The user UNDID your earlier change(s) (${j!.undid.map(t => q(t)).join(', ')}): they are not wanted; do not redo them unless asked.`);
  if (j!.redid?.length) L.push(`- The user re-applied (redo) your change(s) (${j!.redid.map(t => q(t)).join(', ')}).`);
  if (j!.rejected?.length) L.push(`- NOT APPLIED: your edits from the previous request were rejected because the user edited the canvas while you were working (${j!.rejected.slice(0, 6).map(r => `${idText(r.op)}: ${dataText(r.changes.join('; '), 120)}`).join(' | ')}). They are not on the canvas.`);
  const n = Math.max(j!.total, j!.items.length);
  if (j!.replaced || n > JOURNAL_MAX_ITEMS) {
    const c = (op: JournalItem['op']) => j!.items.filter(i => i.op === op).length;
    L.push(`- The user ${j!.replaced ? 'replaced / regenerated the diagram' : 'made many changes'} (${n} changes: ${c('add')} added, ${c('remove')} removed, ${c('change') + c('member')} changed, ${c('move')} moved). Too many to list: the snapshot below is authoritative.`);
  } else for (const i of j!.items) L.push(itemLine(i));
  return L.join('\n');
}
