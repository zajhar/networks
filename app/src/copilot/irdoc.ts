// Engine docs (Tier Rails IR): IR + pins -> React Flow doc. Pure (browser + node).
// Pins are absolute top-left positions of user-dragged elements. They are merged onto the fresh ENGINE layout with the
// compose step's delta semantics (mergeDelta): a pinned container drags its unpinned descendants by the same offset, so
// new devices added inside a dragged site still get engine positions relative to that site. Copilot annotations
// (`ann.*` nodes) are not part of the IR and are carried over from the previous doc.
import type { AppDiagram, DNode } from '../harness/types';
import { compile } from '../concepts/tier-rails/index';
import { exportElements, mergeDelta } from '../concepts/tier-rails/analysis';
import { absPos, sortParents, type Pins } from './protocol';
import { isAnnotation, place, sizeOf, fitContainers, boxesOf } from './geometry';

export async function renderIR(dsl: string, pins: Pins | undefined, prev?: AppDiagram): Promise<{ doc: AppDiagram; pins: Pins; droppedPins: string[] }> {
  let doc: AppDiagram; let kept: Pins = {}; let dropped: string[] = [];
  const ann = (prev?.nodes ?? []).filter(n => isAnnotation(n.id));
  const realPins = Object.fromEntries(Object.entries(pins ?? {}).filter(([id]) => !isAnnotation(id)));
  if (Object.keys(realPins).length) {
    const { elements, engineLayout } = await exportElements(dsl);
    const { items, unknown } = mergeDelta(engineLayout.items, elements, { items: realPins });
    dropped = unknown; kept = Object.fromEntries(Object.entries(realPins).filter(([id]) => !unknown.includes(id)));
    doc = await compile(dsl, { override: items as never });
  } else doc = await compile(dsl);
  doc.nodes = sortParents(doc.nodes);
  doc.meta = { ...doc.meta, concept: 'tier-rails' };
  // carry annotations: keep absolute position; re-place next to their anchor if they now collide
  for (const a of ann) {
    const abs = absPos(prev!, a.id)!;
    const n: DNode = { ...a, position: abs } as DNode; delete (n as { parentId?: string }).parentId;
    doc.nodes.push(n);
    const me = boxesOf(doc).get(n.id)!;
    const collide = [...boxesOf(doc).entries()].some(([id, b]) => id !== n.id && !doc.nodes.find(x => x.id === id)?.parentId && me.x < b.x + b.w && b.x < me.x + me.w && me.y < b.y + b.h && b.y < me.y + me.h);
    const anchor = (a.data as { anchor?: string }).anchor;
    if (collide) n.position = place(doc, { anchor: anchor && doc.nodes.some(x => x.id === anchor) && !doc.nodes.find(x => x.id === anchor)!.parentId ? anchor : undefined, side: 'below', size: sizeOf(n), exclude: [n.id] });
    fitContainers(doc, n.id);
  }
  for (const [id, p] of Object.entries(pins ?? {})) if (isAnnotation(id) && doc.nodes.some(n => n.id === id)) kept[id] = p;
  return { doc, pins: kept, droppedPins: dropped };
}
