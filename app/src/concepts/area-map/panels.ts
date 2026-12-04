// Panel builders (BoM, risks, flow steps, notes, legend) -> NoteData + size estimates.
import type { NoteData, LinkKind } from '../../harness/types';
import type { Doc } from './parse';

const CHAR = 5.9; // avg px per char at 11px Inter
export function wrapCount(text: string, widthPx: number) { return Math.max(1, Math.ceil((text.length * CHAR) / Math.max(40, widthPx))); }

export function estimateNoteH(d: NoteData, w: number): number {
  let h = 26; // padding + border
  if (d.title) h += 21;
  const textW = w - 24 - 16;
  for (const l of d.lines ?? []) h += wrapCount(l, textW) * 13.5 + 3;
  if (d.table) {
    const cols = d.table.columns.length;
    const maxLen = d.table.columns.map((c, j) => Math.max(c.length, ...d.table!.rows.map(r => (r[j] ?? '').length)));
    const tot = maxLen.reduce((a, b) => a + b, 0) || 1;
    const colW = maxLen.map(m => Math.max(30, (w - 24) * (m / tot)));
    h += 22;
    for (const r of d.table.rows) h += 8 + 13 * Math.max(...r.map((c, j) => wrapCount(c, colW[j] - 8)));
    void cols;
  }
  return Math.ceil(h / 8) * 8;
}

export function shortArea(label: string) { return label.split(/[·:(]/)[0].trim(); }

export function buildBom(doc: Doc): NoteData {
  const by = new Map<string, { qty: number; roles: Set<string>; series: string }>();
  for (const n of doc.nodes.values()) {
    if (!n.model) continue;
    const e = by.get(n.model) ?? { qty: 0, roles: new Set(), series: n.cat ? `${n.cat.series}-series, ${n.cat.buffer}` : '' };
    e.qty += n.count ?? 1; e.roles.add(shortArea(doc.areas.get(n.area)?.label || n.area)); by.set(n.model, e);
  }
  for (const o of doc.bom) {
    const key = [...by.keys()].find(k => k.toUpperCase() === o.sku.toUpperCase()) ?? o.sku;
    const e = by.get(key) ?? { qty: 0, roles: new Set(), series: '' };
    e.qty = o.qty; if (o.role) { e.roles = new Set([o.role]); } by.set(key, e);
  }
  const rows = [...by.entries()].map(([m, e]) => [m, String(e.qty), [...e.roles].join(', '), e.series]);
  return { title: 'Bill of materials', table: { columns: ['SKU', 'Qty', 'Role', 'Silicon'], rows }, tone: 'blue' };
}

export function buildRisks(doc: Doc): NoteData {
  const sevTag: Record<string, string> = { high: 'HIGH', med: 'MED', medium: 'MED', low: 'LOW' };
  return { title: 'Top risks & mitigations', lines: doc.risks.map((r, i) => `⚠${i + 1} [${sevTag[r.sev] ?? r.sev.toUpperCase()}] ${r.text}`), tone: 'red' };
}

export function buildFlow(doc: Doc, flowId: string | undefined): NoteData {
  const fs = flowId ? doc.flows.filter(f => f.id === flowId) : doc.flows;
  const f = fs[0] ?? doc.flows[0];
  if (!f) return { title: 'Flow', lines: ['(no flow declared)'], tone: 'amber' };
  const name = (id: string) => doc.nodes.get(id)?.label ?? doc.areas.get(id)?.label ?? id;
  const lines = f.hops.slice(1).map((h, i) => `${i + 1}  ${name(f.hops[i])} → ${name(h)}${f.via?.[i]?.length ? ` (via ${f.via[i].map(name).join(', ')})` : ''}`);
  return { title: `Flow · ${f.title}`, lines, tone: 'amber' };
}

export function buildNotes(doc: Doc): NoteData {
  return { title: 'Notes', lines: doc.notes.map(n => n.text), tone: 'slate' };
}

export const LEGEND_TEXT: Record<LinkKind, string> = {
  physical: 'Physical link', lag: 'LAG / port-channel', overlay: 'Overlay (EVPN / VXLAN / SR)', flow: 'Traffic flow (numbered)',
  mgmt: 'Management / telemetry', replication: 'Replication', peering: 'BGP peering / IXP', wan: 'WAN / DCI / Direct Connect',
};
export const NBSP_PAD = ' '.repeat(14);
export function buildLegend(kinds: LinkKind[], extras: string[]): NoteData {
  return { title: 'Legend', lines: [...kinds.map(k => NBSP_PAD + LEGEND_TEXT[k]), ...extras], tone: 'slate' };
}
