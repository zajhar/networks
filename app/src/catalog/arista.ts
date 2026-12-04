// MOCK subset of the product's Arista device DB (specs approximate, for prototyping only).
export type CatalogDevice = {
  model: string; series: 'R' | 'X' | 'campus' | 'wan';
  family: string; buffer: 'deep' | 'shallow';
  roles: string[]; ports: string; notes: string;
  icon: 'router' | 'spine' | 'leaf' | 'switch';
};
export const ARISTA: CatalogDevice[] = [
  { model: '7800R3', series: 'R', family: '7800R3 modular', buffer: 'deep', roles: ['peering-edge', 'core', 'spine', 'internet-edge'], ports: 'up to 576x400G (modular, 4/8/12/16 slot)', notes: 'Jericho2, VOQ, FlexRoute full Internet tables, AlgoMatch ACLs', icon: 'router' },
  { model: '7800R4', series: 'R', family: '7800R4 modular', buffer: 'deep', roles: ['core', 'spine', 'ai-spine'], ports: 'up to 576x800G', notes: 'Jericho3, VOQ, deep buffer', icon: 'router' },
  { model: '7280R3', series: 'R', family: '7280R3 fixed', buffer: 'deep', roles: ['peering-edge', 'leaf', 'dci', 'internet-edge', 'storage-leaf'], ports: '32x400G / 48x100G + uplinks', notes: 'Jericho2, VOQ, FlexRoute, deep buffer fixed', icon: 'router' },
  { model: '7280R3A', series: 'R', family: '7280R3 fixed', buffer: 'deep', roles: ['peering-edge', 'dci', 'wan'], ports: '36x400G', notes: 'Jericho2C+, MACsec option', icon: 'router' },
  { model: '7500R3', series: 'R', family: '7500R3 modular', buffer: 'deep', roles: ['core', 'spine'], ports: 'up to 576x100G', notes: 'Jericho2 modular', icon: 'router' },
  { model: '7060X5', series: 'X', family: '7060X5', buffer: 'shallow', roles: ['spine', 'leaf', 'ai-leaf'], ports: '32/64x400G', notes: 'Tomahawk4, low latency, high radix', icon: 'spine' },
  { model: '7060X6', series: 'X', family: '7060X6', buffer: 'shallow', roles: ['spine', 'leaf', 'ai-leaf'], ports: '64x800G', notes: 'Tomahawk5', icon: 'spine' },
  { model: '7050X4', series: 'X', family: '7050X4', buffer: 'shallow', roles: ['leaf', 'tor'], ports: '48x25G/100G + 8x400G', notes: 'Trident4, feature-rich leaf', icon: 'leaf' },
  { model: '7050X3', series: 'X', family: '7050X3', buffer: 'shallow', roles: ['leaf', 'tor'], ports: '48x25G + 8x100G', notes: 'Trident3', icon: 'leaf' },
  { model: '7130', series: 'X', family: '7130 low-latency', buffer: 'shallow', roles: ['low-latency', 'media'], ports: '48x10/25G', notes: 'L1 switching, ultra low latency (media/finance)', icon: 'switch' },
  { model: '720XP', series: 'campus', family: '720XP', buffer: 'shallow', roles: ['oob-mgmt', 'campus-access'], ports: '48x1G PoE + 4x25G', notes: 'campus / OOB management', icon: 'switch' },
  { model: '7368X4', series: 'X', family: '7368X4 modular', buffer: 'shallow', roles: ['spine'], ports: 'up to 128x100G', notes: 'Trident4 modular', icon: 'spine' },
];
export const catalogBrief = () => ARISTA.map(d => `- ${d.model} | ${d.series}-series | ${d.buffer} buffer | roles: ${d.roles.join(', ')} | ${d.ports} | ${d.notes}`).join('\n');
