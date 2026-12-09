// Round 11: series of edits on the same tight canvas (each step = one user request = scripted intent calls).
import type { Case } from '../r10/cases';
export type Step = Case;
export type Series = { id: string; fix: 'campus' | 'dc'; steps: Step[] };
const st = (id: string, fix: 'campus' | 'dc', say: string, calls: [string, any][], check: Case['check'] = {}): Step => ({ id, fix, say, calls, check });
export const SERIES: Series[] = [
  { id: 'S1', fix: 'campus', steps: [
    st('S1.1', 'campus', 'Add a Backup server to the Server room.', [['add_node', { label: 'Backup server', role: 'server', group: 'srv' }]], { newIn: [['Backup server', 'srv']] }),
    st('S1.2', 'campus', 'Add a "Security" group with an IPS to the right of Core; connect Core 1 to the IPS.', [['create_group', { label: 'Security', anchor: 'core', side: 'right' }], ['add_node', { label: 'IPS', role: 'firewall', group: 'security' }], ['add_link', { from: 'core.c1', to: 'security.ips' }]], { newIn: [['IPS', 'security']], rightOf: ['security', 'core'] }),
    st('S1.3', 'campus', 'Add a DDoS scrubber below Edge 1.', [['add_node', { label: 'DDoS scrubber', role: 'firewall', group: 'wan', anchor: 'wan.r1', side: 'below' }]], { newIn: [['DDoS scrubber', 'wan']], below: ['wan.ddosscrubber', 'wan.r1'] }),
    st('S1.4', 'campus', 'Remove the Voice group and the proxy in the DMZ.', [['remove_elements', { ids: ['voice', 'dmz.px'], reason: 'user asked' }]]),
    st('S1.5', 'campus', 'Add Core 3 to the Core group.', [['add_node', { label: 'Core 3', group: 'core' }]], { newIn: [['Core 3', 'core']] }),
    st('S1.6', 'campus', 'Make Access 2 a redundant pair.', [['update_nodes', { ids: ['access.a2'], redundant: true }]]),
    st('S1.7', 'campus', 'Add a Guest WLC to Wireless.', [['add_node', { label: 'Guest WLC', role: 'switch', group: 'wifi' }]], { newIn: [['Guest WLC', 'wifi']] }),
  ] },
  { id: 'S2', fix: 'dc', steps: [
    st('S2.1', 'dc', 'Add Leaf 5 and Leaf 6 to Pod 2 of DC-A.', [['add_node', { label: 'Leaf 5', role: 'leaf', group: 'dca.p2' }], ['add_node', { label: 'Leaf 6', role: 'leaf', group: 'dca.p2' }]], { newIn: [['Leaf 5', 'dca.p2'], ['Leaf 6', 'dca.p2']] }),
    st('S2.2', 'dc', 'Add a "Storage" group with a NAS between the two DCs (right of DC-A).', [['create_group', { label: 'Storage', anchor: 'dca', side: 'right' }], ['add_node', { label: 'NAS', role: 'storage', group: 'storage' }]], { newIn: [['NAS', 'storage']], rightOf: ['storage', 'dca'] }),
    st('S2.3', 'dc', 'Add a firewall below Border 2.', [['add_node', { label: 'Firewall', role: 'firewall', group: 'wan', anchor: 'wan.b2', side: 'below' }]], { newIn: [['Firewall', 'wan']], below: ['wan.firewall', 'wan.b2'] }),
    st('S2.4', 'dc', 'Remove Pod 2 of DC-B.', [['remove_elements', { ids: ['dcb.p2'], reason: 'user asked' }]]),
    st('S2.5', 'dc', 'Add Leaf 2b to Pod 1 of DC-A.', [['add_node', { label: 'Leaf 2b', role: 'leaf', group: 'dca.p1' }]], { newIn: [['Leaf 2b', 'dca.p1']] }),
    st('S2.6', 'dc', 'Add a Backup server to Operations.', [['add_node', { label: 'Backup', role: 'server', group: 'ops' }]], { newIn: [['Backup', 'ops']] }),
    st('S2.7', 'dc', 'Add Border 3 to the WAN edge, right of Border 2.', [['add_node', { label: 'Border 3', role: 'router', group: 'wan', anchor: 'wan.b2', side: 'right' }]], { newIn: [['Border 3', 'wan']] }),
  ] },
];
