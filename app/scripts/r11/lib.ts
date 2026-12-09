// Round 11 shared code: apply a step with the copilot tools, code compaction, canvas-as-text, guardrails, metrics.
import fs from 'node:fs';
import { CanvasSession } from '../../agent/canvas/session';
import { canvasTools } from '../../agent/canvas/tools';
import { builtinCatalog } from '../../agent/knowledge';
import { boxesOf, fitContainers, gatesOf, rerouteEdges, shrinkToContent, sizeOf, space, type SpaceMode } from '../../src/copilot/geometry';
import { checkDoc } from '../../src/concepts/tier-rails/analysis';
import { metrics } from '../r10/metrics';
import type { Case } from '../r10/cases';
export const ROOT = '../runs/r11';
export const fixDoc = (f: string) => JSON.parse(fs.readFileSync(`scripts/r10/fix-${f}.json`, 'utf8'));
export const load = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8'));

export async function applyStep(doc: any, step: Case, mode: SpaceMode) {
  space.mode = mode;
  const s = new CanvasSession({ canvas: { doc: structuredClone(doc) }, catalog: builtinCatalog() }); const t: any = canvasTools(s, { staleApprovals: false } as any);
  const res: string[] = [];
  for (const [tool, inp] of step.calls) { const r = await t[tool].execute(inp, { toolCallId: 'x' + Math.random(), messages: [] }); res.push(`${tool}: ${r.ok ? 'ok' : r.error}`); }
  return { doc: s.state.doc, res };
}

/** Code compaction (inverse of sweep): groups wrap their children, then empty bands that cross the WHOLE sibling set
 *  (a full empty column or row) wider than the gap are closed. Order and alignment are preserved by construction. */
export function compact(doc: any, SEP = 40, o: { rows?: boolean } = {}) {
  const depth = (n: any): number => n.parentId ? 1 + depth(doc.nodes.find((m: any) => m.id === n.parentId)) : 0;
  const groups = doc.nodes.filter((n: any) => n.type === 'group').sort((a: any, b: any) => depth(b) - depth(a));
  const close = (parent: string | undefined) => {
    const sib = doc.nodes.filter((n: any) => (n.parentId ?? undefined) === parent && n.type !== 'text' && !n.id.startsWith('ann.'));
    for (const ax of ['x', 'y'] as const) {
      const sz = ax === 'x' ? 'w' : 'h';
      for (let g = 0; g < 20; g++) {
        const iv = sib.map((n: any) => [n.position[ax], n.position[ax] + sizeOf(n)[sz]]).sort((a: number[], b: number[]) => a[0] - b[0]);
        let end = iv[0]?.[1] ?? 0, done = true;
        for (const [a, b] of iv.slice(1)) { if (a - end > SEP + 1) { const d = a - end - SEP; for (const n of sib) if (n.position[ax] >= a - 0.5) n.position = { ...n.position, [ax]: Math.round(n.position[ax] - d) }; done = false; break; } end = Math.max(end, b); }
        if (done) break;
      }
    }
  };
  // v2 (row packing): each box slides left until it is GAP from the nearest sibling in its own row band; boxes whose
  // left edge is aligned with a sibling in another row stay (alignment is part of the user's mental map)
  const pack = (parent: string | undefined) => {
    if (!o.rows) return;
    const sib = doc.nodes.filter((n: any) => (n.parentId ?? undefined) === parent && n.type !== 'text' && !n.id.startsWith('ann.')).sort((a: any, b: any) => a.position.x - b.position.x);
    const B = (n: any) => ({ x: n.position.x, y: n.position.y, w: sizeOf(n).w, h: sizeOf(n).h });
    const minX = parent ? 24 : Math.min(...sib.map((n: any) => n.position.x));
    for (const n of sib) {
      const b = B(n); const aligned = sib.some((m: any) => m !== n && Math.abs(m.position.x - b.x) <= 4 && (m.position.y >= b.y + b.h || m.position.y + sizeOf(m).h <= b.y));
      if (aligned) continue;
      const left = sib.filter((m: any) => m !== n && m.position.x + sizeOf(m).w <= b.x + 1 && m.position.y < b.y + b.h && m.position.y + sizeOf(m).h > b.y);
      const x = left.length ? Math.max(...left.map((m: any) => m.position.x + sizeOf(m).w)) + SEP : minX;
      if (x < b.x - 1) n.position = { ...n.position, x: Math.round(x) };
    }
  };
  for (const g of groups) { close(g.id); pack(g.id); shrinkToContent(doc, g.id); }
  close(undefined); pack(undefined);
  rerouteEdges(doc, doc.edges.map((e: any) => e.id));
  return doc;
}

export const hit = (a: any, b: any, g = 0) => a.x < b.x + b.w + g && b.x < a.x + a.w + g && a.y < b.y + b.h + g && b.y < a.y + a.h + g;
export function canvasText(doc: any, created: string[] = []) {
  const abs = boxesOf(doc); const out: string[] = [];
  for (const n of doc.nodes) { const a = abs.get(n.id)!, s = sizeOf(n); out.push(`${n.id} [${n.type}${n.data?.label ? ` "${n.data.label}"` : n.data?.text ? ` "${n.data.text}"` : ''}] parent=${n.parentId ?? '-'} pos=(${Math.round(n.position.x)},${Math.round(n.position.y)}) abs=(${Math.round(a.x)},${Math.round(a.y)}) size=${Math.round(s.w)}x${Math.round(s.h)}${created.includes(n.id) ? ' NEW' : ''}`); }
  out.push('', 'LINKS (routed by code):'); for (const e of doc.edges) out.push(`${e.source} -- ${e.target}${e.data?.label ? ` (${e.data.label})` : ''}`);
  const m = checkDoc(doc); out.push('', `CURRENT: size ${m.W}x${m.H}, aspect ${m.aspect}, ${m.crossLinks} link crossings, ${m.bends} bends, link length ${Math.round(m.linkLen)} px, ${m.edgesThruBoxes} links through boxes`);
  return out.join('\n');
}

const rel = (a: any, b: any) => [a.x + a.w <= b.x + 1 ? 'L' : b.x + b.w <= a.x + 1 ? 'R' : 'X', a.y + a.h <= b.y + 1 ? 'A' : b.y + b.h <= a.y + 1 ? 'B' : 'Y'];
const bbox = (doc: any) => { const v = [...boxesOf(doc).values()]; const x0 = Math.min(...v.map(b => b.x)), y0 = Math.min(...v.map(b => b.y)); return { w: Math.max(...v.map(b => b.x + b.w)) - x0, h: Math.max(...v.map(b => b.y + b.h)) - y0 }; };
/** Guardrails for an LLM polish of a code result P -> Q. Empty list = accepted. */
export function guard(P: any, Q: any, checks: Case['check'][]): string[] {
  const why: string[] = []; const g = gatesOf(Q), g0 = gatesOf(P);
  if (g.overlaps) why.push(`${g.overlaps} overlapping boxes`); if (g.outOfParent) why.push(`${g.outOfParent} children outside their group`);
  if (g.edgesThruBoxes > g0.edgesThruBoxes) why.push(`links through boxes went up ${g0.edgesThruBoxes} -> ${g.edgesThruBoxes}`);
  for (const c of checks) { const f = metrics(P, Q, { id: '', fix: 'campus', say: '', calls: [], check: c }).intent; if (f.length) why.push(`user's request no longer met: ${f.join('; ')}`); }
  const a0 = boxesOf(P), a1 = boxesOf(Q); const ids = P.nodes.filter((n: any) => n.type !== 'text' && a1.has(n.id)).map((n: any) => n.id);
  const par = new Map(P.nodes.map((n: any) => [n.id, n.parentId ?? '_'])); const bad: string[] = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const p = ids[i], q = ids[j]; if (par.get(p) !== par.get(q)) continue;
    const r0 = rel(a0.get(p), a0.get(q)), r1 = rel(a1.get(p), a1.get(q));
    if ((r0[0] === 'L' && r1[0] === 'R') || (r0[0] === 'R' && r1[0] === 'L')) bad.push(`${p}/${q} swapped left-right`);
    else if (r0[1] !== r1[1]) bad.push(`${p}/${q} changed row (vertical relation ${r0[1]} -> ${r1[1]})`);
  }
  if (bad.length) why.push(`arrangement changed (keep every box in its row and order): ${bad.slice(0, 6).join('; ')}${bad.length > 6 ? ` (+${bad.length - 6})` : ''}`);
  const tops = P.nodes.filter((n: any) => !n.parentId && n.type === 'group' && a1.has(n.id)).map((n: any) => n.id); const lost: string[] = [];
  for (let i = 0; i < tops.length; i++) for (let j = i + 1; j < tops.length; j++) for (const k of ['x', 'y'] as const) if (Math.abs(a0.get(tops[i])![k] - a0.get(tops[j])![k]) <= 4 && Math.abs(a1.get(tops[i])![k] - a1.get(tops[j])![k]) > 4) lost.push(`${tops[i]}/${tops[j]} ${k === 'y' ? 'top' : 'left'} edges`);
  if (lost.length) why.push(`alignment lost: ${lost.slice(0, 5).join('; ')}`);
  const B0 = bbox(P), B1 = bbox(Q); if (B1.w * B1.h > B0.w * B0.h * 1.02) why.push(`canvas grew ${(B1.w * B1.h / (B0.w * B0.h)).toFixed(2)}x (must not grow)`);
  return why;
}
export function applyMoves(doc0: any, moves: any[]) {
  const doc = structuredClone(doc0); const ids = new Map(doc.nodes.map((n: any) => [n.id, n])); const errs: string[] = [];
  for (const m of moves) { const n: any = ids.get(m.id); if (!n) { errs.push(`unknown id ${m.id}`); continue; }
    if (typeof m.x === 'number' && typeof m.y === 'number') n.position = { x: Math.round(m.x), y: Math.round(m.y) };
    if (n.type === 'group' && typeof m.w === 'number') n.width = Math.round(m.w); if (n.type === 'group' && typeof m.h === 'number') n.height = Math.round(m.h); }
  space.mode = 'raw'; for (const n of doc.nodes) if (n.parentId) fitContainers(doc, n.id);
  rerouteEdges(doc, doc.edges.map((e: any) => e.id));
  return { doc, errs };
}
export function linkStats(doc: any) { const m = checkDoc(doc); return { cross: m.crossLinks, bends: m.bends, linkLen: Math.round(m.linkLen), thru: m.edgesThruBoxes, W: m.W, H: m.H, aspect: m.aspect }; }
/** mean displacement (px) of elements present in both docs: the per-step "how much did my diagram move" */
export function churn(A: any, B: any) { const a = boxesOf(A), b = boxesOf(B); const ids = A.nodes.filter((n: any) => (n.type === 'device' || n.type === 'group') && b.has(n.id)).map((n: any) => n.id); const d = ids.map((id: string) => Math.hypot(b.get(id)!.x - a.get(id)!.x, b.get(id)!.y - a.get(id)!.y)); return { mean: Math.round(d.reduce((s: number, x: number) => s + x, 0) / Math.max(1, d.length)), movedPct: Math.round(100 * d.filter((x: number) => x > 8).length / Math.max(1, d.length)) }; }
