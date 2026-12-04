import type { AppDiagram, DNode, DEdge } from '../../harness/types';
const CW = 220, CH = 130;
const strip = (t: string) => t.replace(/^```(json)?/m, '').replace(/```\s*$/m, '').trim();
export async function compile(irText: string): Promise<AppDiagram> {
  const ir = JSON.parse(strip(irText));
  const nodes: DNode[] = []; const edges: DEdge[] = [];
  const gpos = new Map<string, { x: number; y: number }>();
  for (const g of ir.groups ?? []) {
    const x = g.col * CW - 20, y = g.row * CH - 40;
    gpos.set(g.id, { x, y });
    nodes.push({ id: g.id, type: 'group', position: { x, y }, width: (g.colSpan ?? 1) * CW + 10, height: (g.rowSpan ?? 1) * CH + 30, data: { label: g.label, tone: g.tone, variant: 'zone' } });
  }
  for (const n of ir.nodes ?? []) {
    const ax = n.col * CW + 20, ay = n.row * CH + 10; const p = n.group && gpos.get(n.group);
    nodes.push({ id: n.id, type: 'device', parentId: p ? n.group : undefined, position: p ? { x: ax - p.x, y: ay - p.y } : { x: ax, y: ay },
      data: { label: n.label, model: n.model, icon: n.icon ?? 'switch', tone: n.tone, sublabel: n.sublabel } });
  }
  (ir.notes ?? []).forEach((n: any, i: number) => nodes.push({ id: `note${i}`, type: 'note', position: { x: n.col * CW, y: n.row * CH }, width: 340, data: { title: n.title, lines: n.lines, table: n.table } }));
  (ir.edges ?? []).forEach((e: any, i: number) => edges.push({ id: `e${i}`, source: e.from, target: e.to, type: 'link', data: { kind: e.kind, label: e.label } }));
  return { meta: { title: ir.title ?? 'baseline', concept: 'baseline', prompt: '' }, nodes, edges };
}
