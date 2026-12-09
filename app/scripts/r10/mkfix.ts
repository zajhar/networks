// Build tight plain canvases (no free room between groups) for the round-10 "no room to edit" bench.
import fs from 'node:fs';
import { sizeOf, PAD, gatesOf, rerouteEdges } from '../../src/copilot/geometry';
const base = JSON.parse(fs.readFileSync('agent/canvas/fixtures/plain-campus.json', 'utf8'));
const dev = (id: string, parent: string, label: string, role = 'switch', model?: string) => ({ id, type: 'device', parentId: parent, position: { x: 0, y: 0 }, data: { label, icon: role, width: 150, height: 64, ...(model ? { model } : {}) } });
const sample = sizeOf(base.nodes.find((n: any) => n.id === 'core.r1'));
console.error('device size', sample);
const G = 40; // gap between groups (tight, but legal)
type Grp = { id: string; label: string; kids: [string, string, string?][] };
function build(title: string, rows: Grp[][], extra: any[] = [], edges: [string, string, string?][] = []) {
  const nodes: any[] = [{ id: 'title', type: 'text', position: { x: 0, y: -80 }, data: { text: title, size: 'xl' } }];
  let y = 0;
  for (const row of rows) {
    let x = 0; let rh = 0;
    for (const g of row) {
      const w = PAD.side * 2 + g.kids.length * sample.w + (g.kids.length - 1) * 40, h = PAD.top + sample.h + PAD.bottom;
      nodes.push({ id: g.id, type: 'group', position: { x, y }, width: w, height: h, data: { label: g.label, tone: 'blue', variant: 'site' } });
      g.kids.forEach(([id, label, role], k) => { const n = dev(`${g.id}.${id}`, g.id, label, role ?? 'switch'); n.position = { x: PAD.side + k * (sample.w + 40), y: PAD.top }; nodes.push(n); });
      x += w + G; rh = Math.max(rh, h);
    }
    y += rh + G;
  }
  nodes.push(...extra);
  const doc = { meta: { title, concept: 'plain', prompt: '' }, nodes, edges: edges.map(([s, t, l], i) => ({ id: `e${i + 1}`, source: s, target: t, type: 'link', data: { kind: l === 'MLAG' ? 'lag' : 'physical', ...(l ? { label: l } : {}) } })) };
  rerouteEdges(doc as any, doc.edges.map(e => e.id)); console.error(title, gatesOf(doc as any));
  return doc;
}
const campus = build('Campus HQ (tight)', [
  [{ id: 'wan', label: 'WAN Edge', kids: [['r1', 'Edge 1', 'router'], ['r2', 'Edge 2', 'router']] }, { id: 'core', label: 'Core', kids: [['c1', 'Core 1'], ['c2', 'Core 2']] }, { id: 'dmz', label: 'DMZ', kids: [['fw', 'Firewall', 'firewall'], ['px', 'Web proxy', 'server']] }],
  [{ id: 'access', label: 'Access', kids: [['a1', 'Access 1'], ['a2', 'Access 2'], ['a3', 'Access 3']] }, { id: 'srv', label: 'Server room', kids: [['s1', 'File server', 'server'], ['s2', 'AD / DNS', 'server']] }, { id: 'mgmt', label: 'Management', kids: [['nms', 'NMS', 'server']] }],
  [{ id: 'wifi', label: 'Wireless', kids: [['wlc', 'WLC', 'switch'], ['ap', 'APs x40', 'switch']] }, { id: 'voice', label: 'Voice', kids: [['pbx', 'PBX', 'server']] }],
], [], [['wan.r1', 'core.c1', '10G'], ['wan.r2', 'core.c2', '10G'], ['core.c1', 'core.c2', 'MLAG'], ['core.c1', 'access.a1'], ['core.c2', 'access.a2'], ['core.c1', 'access.a3'], ['core.c2', 'srv.s1'], ['core.c2', 'srv.s2'], ['core.c1', 'dmz.fw'], ['dmz.fw', 'dmz.px'], ['mgmt.nms', 'core.c2'], ['access.a1', 'wifi.wlc'], ['access.a3', 'voice.pbx']]);
fs.writeFileSync('scripts/r10/fix-campus.json', JSON.stringify(campus, null, 1));

// ---- DC (hand-drawn, nested groups): WAN on top, DC-A and DC-B side by side, each = spine group over two pod groups
function dcDoc() {
  const W = 150, H = 64, GX = 40;
  const nodes: any[] = [{ id: 'title', type: 'text', position: { x: 0, y: -80 }, data: { text: 'Two-DC fabric (tight)', size: 'xl' } }];
  const grp = (id: string, label: string, x: number, y: number, w: number, h: number, parentId?: string, tone = 'blue') => nodes.push({ id, type: 'group', ...(parentId ? { parentId } : {}), position: { x, y }, width: w, height: h, data: { label, tone, variant: parentId ? 'zone' : 'site' } });
  const devs = (g: string, items: [string, string, string][]) => items.forEach(([id, label, role], k) => nodes.push(dev(`${g}.${id}`, g, label, role)) && (nodes[nodes.length - 1].position = { x: PAD.side + k * (W + GX), y: PAD.top }));
  const inner = (n: number) => PAD.side * 2 + n * W + (n - 1) * GX, ih = PAD.top + H + PAD.bottom;
  const podW = inner(2); const dcW = PAD.side * 2 + podW * 2 + GX, dcH = PAD.top + ih + GX + ih + PAD.bottom;
  grp('wan', 'WAN / Internet edge', 0, 0, inner(2), ih); devs('wan', [['b1', 'Border 1', 'router'], ['b2', 'Border 2', 'router']]);
  for (const [k, dc] of [['a', 'DC-A'], ['b', 'DC-B']] as const) {
    const x = k === 'a' ? 0 : dcW + 40, y = ih + 40; const id = `dc${k}`;
    grp(id, dc, x, y, dcW, dcH);
    grp(`${id}.sp`, 'Spine', PAD.side, PAD.top, podW, ih, id, 'slate'); devs(`${id}.sp`, [['s1', 'Spine 1', 'spine'], ['s2', 'Spine 2', 'spine']]);
    grp(`${id}.p1`, 'Pod 1', PAD.side, PAD.top + ih + GX, podW, ih, id, 'slate'); devs(`${id}.p1`, [['l1', 'Leaf 1', 'leaf'], ['l2', 'Leaf 2', 'leaf']]);
    grp(`${id}.p2`, 'Pod 2', PAD.side + podW + GX, PAD.top + ih + GX, podW, ih, id, 'slate'); devs(`${id}.p2`, [['l3', 'Leaf 3', 'leaf'], ['l4', 'Leaf 4', 'leaf']]);
  }
  const yS = ih + 40 + dcH + 40;
  grp('ops', 'Operations', 0, yS, inner(3), ih, undefined, 'teal'); devs('ops', [['cvp', 'CloudVision', 'controller'], ['syslog', 'Syslog', 'server'], ['ntp', 'NTP', 'server']]);
  const E: [string, string, string?][] = [['wan.b1', 'dca.sp.s1', '100G'], ['wan.b2', 'dcb.sp.s1', '100G'], ['dca.sp.s1', 'dca.p1.l1'], ['dca.sp.s2', 'dca.p2.l3'], ['dcb.sp.s1', 'dcb.p1.l1'], ['dcb.sp.s2', 'dcb.p2.l3'], ['dca.sp.s2', 'dcb.sp.s1', 'DCI 400G'], ['ops.cvp', 'dca.p1.l2']];
  const doc = { meta: { title: 'Two-DC fabric (tight)', concept: 'plain', prompt: '' }, nodes, edges: E.map(([s, t, l], i) => ({ id: `e${i + 1}`, source: s, target: t, type: 'link', data: { kind: 'physical', ...(l ? { label: l } : {}) } })) };
  rerouteEdges(doc as any, doc.edges.map(e => e.id)); console.error('dc', gatesOf(doc as any));
  return doc;
}
fs.writeFileSync('scripts/r10/fix-dc.json', JSON.stringify(dcDoc(), null, 1));
