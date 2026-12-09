import fs from 'node:fs';
import { CanvasSession } from '../../agent/canvas/session';
import { canvasTools } from '../../agent/canvas/tools';
import { builtinCatalog } from '../../agent/knowledge';
const fix = JSON.parse(fs.readFileSync('scripts/r10/fix-campus.json', 'utf8'));
const cases: [string, [string, any][]][] = [
  ['C1 add 2 servers to Server room', [['add_node', { label: 'Backup server', role: 'server', group: 'srv' }], ['add_node', { label: 'NTP', role: 'server', group: 'srv' }]]],
  ['C2 add Core 3', [['add_node', { label: 'Core 3', group: 'core' }]]],
  ['C3 new group right of Core', [['create_group', { label: 'Security', anchor: 'core', side: 'right' }]]],
  ['C4 node below WAN edge 1', [['add_node', { label: 'DDoS scrubber', role: 'firewall', group: 'wan', anchor: 'wan.r1', side: 'below' }]]],
  ['C5 extend WAN right', [['extend_site', { source: 'wan', label: 'WAN Edge 2', side: 'right' }]]],
  ['C6 access 2 redundant', [['update_nodes', { ids: ['access.a2'], redundant: true }]]],
];
for (const [name, calls] of cases) {
  const s = new CanvasSession({ canvas: { doc: structuredClone(fix) }, catalog: builtinCatalog() });
  const t: any = canvasTools(s);
  console.log('##', name);
  for (const [tool, inp] of calls) { const r = await t[tool].execute(inp, { toolCallId: 'x', messages: [] }); console.log('  ', tool, JSON.stringify(r).slice(0, 300)); }
  fs.writeFileSync(`public/out/r10-sq-${name.split(' ')[0]}.json`, JSON.stringify(s.state.doc));
}
fs.writeFileSync('public/out/r10-fix.json', JSON.stringify(fix));
