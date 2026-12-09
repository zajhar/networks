// Layout-quality metrics for "make room" strategies: gates, stability (mental map), alignment, area, intent.
import { boxesOf, gatesOf } from '../../src/copilot/geometry';
import type { Case } from './cases';
const rel = (a: any, b: any) => [a.x + a.w <= b.x + 1 ? 'L' : b.x + b.w <= a.x + 1 ? 'R' : 'X', a.y + a.h <= b.y + 1 ? 'A' : b.y + b.h <= a.y + 1 ? 'B' : 'Y'].join('');
export function metrics(before: any, after: any, c: Case) {
  const g = gatesOf(after); const a0 = boxesOf(before), a1 = boxesOf(after);
  const old = before.nodes.filter((n: any) => n.type === 'device' || n.type === 'group').map((n: any) => n.id).filter((id: string) => a1.has(id));
  const disp = old.map((id: string) => Math.hypot(a1.get(id)!.x - a0.get(id)!.x, a1.get(id)!.y - a0.get(id)!.y));
  const moved = disp.filter((d: number) => d > 8).length;
  // relative order among siblings (same parent before and after)
  let pairs = 0, kept = 0;
  const par = (doc: any, id: string) => doc.nodes.find((n: any) => n.id === id)?.parentId ?? '_';
  for (let i = 0; i < old.length; i++) for (let j = i + 1; j < old.length; j++) {
    const p = old[i], q = old[j]; if (par(before, p) !== par(before, q)) continue; pairs++;
    if (rel(a0.get(p), a0.get(q)) === rel(a1.get(p), a1.get(q))) kept++;
  }
  // alignment: top-level groups sharing a top edge (row) or left edge (column) before
  const tops = before.nodes.filter((n: any) => !n.parentId && n.type === 'group').map((n: any) => n.id).filter((id: string) => a1.has(id));
  let al = 0, alKept = 0;
  for (let i = 0; i < tops.length; i++) for (let j = i + 1; j < tops.length; j++) for (const k of ['x', 'y'] as const) {
    if (Math.abs(a0.get(tops[i])![k] - a0.get(tops[j])![k]) <= 4) { al++; if (Math.abs(a1.get(tops[i])![k] - a1.get(tops[j])![k]) <= 4) alKept++; }
  }
  const bb = (m: Map<string, any>) => { const v = [...m.values()]; const x0 = Math.min(...v.map(b => b.x)), y0 = Math.min(...v.map(b => b.y)), x1 = Math.max(...v.map(b => b.x + b.w)), y1 = Math.max(...v.map(b => b.y + b.h)); return { w: x1 - x0, h: y1 - y0 }; };
  const B0 = bb(a0), B1 = bb(a1);
  // intent
  const fails: string[] = [];
  for (const [label, grp] of c.check.newIn ?? []) { const n = after.nodes.find((x: any) => x.data?.label === label); if (!n) fails.push(`${label} missing`); else if (n.parentId !== grp) fails.push(`${label} in ${n.parentId} not ${grp}`); }
  if (c.check.rightOf) { const [n, a] = c.check.rightOf; const N = a1.get(n), A = a1.get(a); if (!N) fails.push(`${n} missing`); else if (!(N.x >= A.x + A.w - 4 && N.y < A.y + A.h && N.y + N.h > A.y)) fails.push(`${n} not right of ${a} in its band`); else { const between = [...a1.entries()].some(([id, b]) => id !== n && id !== a && !after.nodes.find((x: any) => x.id === id)?.parentId && b.x >= A.x + A.w - 4 && b.x < N.x && b.y < A.y + A.h && b.y + b.h > A.y); if (between) fails.push(`${n} not adjacent to ${a} (another group in between)`); } }
  if (c.check.below) { const [n, a] = c.check.below; const N = a1.get(n), A = a1.get(a); if (!N) fails.push(`${n} missing`); else if (!(N.y >= A.y + A.h - 4 && N.x < A.x + A.w && N.x + N.w > A.x)) fails.push(`${n} not below ${a}`); }
  return { overlaps: g.overlaps, thru: g.edgesThruBoxes, outOfParent: g.outOfParent, moved, movedPct: Math.round(100 * moved / old.length), meanDisp: Math.round(disp.reduce((s: number, d: number) => s + d, 0) / old.length), orderKept: pairs ? Math.round(100 * kept / pairs) : 100, alignKept: al ? Math.round(100 * alKept / al) : 100, area: +((B1.w * B1.h) / (B0.w * B0.h)).toFixed(2), aspect: +(B1.w / B1.h).toFixed(2), intent: fails };
}
