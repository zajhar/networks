import type { AppDiagram } from '../../harness/types';
export async function compile(_: string): Promise<AppDiagram> {
  return { meta: { title: 'smoke', concept: '_smoke', prompt: '' },
    nodes: [
      { id: 'g', type: 'group', position: { x: 0, y: 0 }, width: 420, height: 200, data: { label: 'DC1', tone: 'blue', variant: 'site' } },
      { id: 'a', type: 'device', parentId: 'g', position: { x: 30, y: 50 }, data: { label: 'Spine-1', model: '7800R3', icon: 'router', badges: ['VOQ'] } },
      { id: 'b', type: 'device', parentId: 'g', position: { x: 230, y: 120 }, data: { label: 'Leaf-1', model: '7050X4', icon: 'leaf', tone: 'amber', emphasis: true } },
      { id: 'n', type: 'note', position: { x: 480, y: 0 }, width: 260, data: { title: 'BoM', table: { columns: ['Model', 'Qty'], rows: [['7800R3', '2'], ['7050X4', '8']] } } },
    ],
    edges: [{ id: 'e', source: 'a', target: 'b', type: 'link', data: { kind: 'flow', label: 'eBGP', step: 1 } }],
  };
}
