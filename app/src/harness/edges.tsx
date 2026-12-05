import { BaseEdge, EdgeLabelRenderer, useInternalNode, getStraightPath, getSmoothStepPath, Position, type EdgeProps, type Edge, type InternalNode } from '@xyflow/react';
import type { LinkData } from './types';
import { LINK_STYLE, TONES } from './theme';

function center(n: InternalNode) {
  const p = n.internals.positionAbsolute; const w = n.measured.width ?? 0, h = n.measured.height ?? 0;
  return { x: p.x + w / 2, y: p.y + h / 2, w, h };
}
// Point where the segment from node center toward (tx,ty) leaves the node rectangle.
function border(n: InternalNode, tx: number, ty: number) {
  const c = center(n); const dx = tx - c.x, dy = ty - c.y;
  if (dx === 0 && dy === 0) return { x: c.x, y: c.y, pos: Position.Bottom };
  const sx = (c.w / 2) / Math.abs(dx || 1e-9), sy = (c.h / 2) / Math.abs(dy || 1e-9);
  const s = Math.min(sx, sy);
  const pos = sx < sy ? (dx > 0 ? Position.Right : Position.Left) : (dy > 0 ? Position.Bottom : Position.Top);
  return { x: c.x + dx * s, y: c.y + dy * s, pos };
}

// Polyline with small rounded corners at real bends (direction change > ~8 deg); radius shrinks on short segments.
function roundedPath(pts: { x: number; y: number }[], R: number) {
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    const l1 = Math.hypot(b.x - a.x, b.y - a.y), l2 = Math.hypot(c.x - b.x, c.y - b.y);
    const cos = l1 && l2 ? ((b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y)) / (l1 * l2) : 1;
    const r = Math.min(R, l1 / 2, l2 / 2);
    if (cos > 0.99 || r < 1) { d += ` L${b.x},${b.y}`; continue; }
    const p1 = { x: b.x - ((b.x - a.x) / l1) * r, y: b.y - ((b.y - a.y) / l1) * r }, p2 = { x: b.x + ((c.x - b.x) / l2) * r, y: b.y + ((c.y - b.y) / l2) * r };
    d += ` L${p1.x},${p1.y} Q${b.x},${b.y} ${p2.x},${p2.y}`;
  }
  const z = pts[pts.length - 1]; return d + ` L${z.x},${z.y}`;
}

export function LinkEdge({ id, source, target, data, markerEnd }: EdgeProps<Edge<LinkData, 'link'>>) {
  const s = useInternalNode(source), t = useInternalNode(target);
  if (!s || !t) return null;
  const k = LINK_STYLE[data?.kind ?? 'physical'];
  const color = data?.tone ? TONES[data.tone].fg : k.color;
  const style = { stroke: color, strokeWidth: data?.width ?? k.width, strokeDasharray: data?.dashed ? '6 4' : k.dash, fill: 'none' };
  let path: string, lx: number, ly: number;
  if (data?.points && data.points.length >= 2) {
    const pts = data.points;
    path = roundedPath(pts, 7);
    const m = pts[Math.floor((pts.length - 1) / 2)], m2 = pts[Math.floor((pts.length - 1) / 2) + 1] ?? m;
    lx = (m.x + m2.x) / 2; ly = (m.y + m2.y) / 2;
  } else {
    const sc = center(s), tc = center(t);
    if (data?.path === 'orthogonal' || data?.path === 'smooth') {
      // pick vertical vs horizontal routing based on relative position
      const vertical = Math.abs(tc.y - sc.y) >= Math.abs(tc.x - sc.x);
      const sp = vertical ? (tc.y > sc.y ? Position.Bottom : Position.Top) : (tc.x > sc.x ? Position.Right : Position.Left);
      const tp = vertical ? (tc.y > sc.y ? Position.Top : Position.Bottom) : (tc.x > sc.x ? Position.Left : Position.Right);
      const pt = (c: typeof sc, p: Position) => p === Position.Bottom ? { x: c.x, y: c.y + c.h / 2 } : p === Position.Top ? { x: c.x, y: c.y - c.h / 2 } : p === Position.Right ? { x: c.x + c.w / 2, y: c.y } : { x: c.x - c.w / 2, y: c.y };
      const a = pt(sc, sp), b = pt(tc, tp);
      [path, lx, ly] = getSmoothStepPath({ sourceX: a.x, sourceY: a.y, sourcePosition: sp, targetX: b.x, targetY: b.y, targetPosition: tp, borderRadius: data.path === 'smooth' ? 12 : 4 });
    } else {
      const a = border(s, tc.x, tc.y), b = border(t, sc.x, sc.y);
      [path, lx, ly] = getStraightPath({ sourceX: a.x, sourceY: a.y, targetX: b.x, targetY: b.y });
    }
  }
  if (data?.labelPos) { lx = data.labelPos.x; ly = data.labelPos.y; } // engine-chosen label spot (clear of boxes and crossings)
  return (<>
    <BaseEdge id={id} path={path} style={style} markerEnd={data?.kind === 'flow' && data.arrow !== false ? markerEnd : undefined} />
    {(data?.label || data?.step != null) && (
      <EdgeLabelRenderer>
        <div style={{ position: 'absolute', transform: `translate(-50%,-50%) translate(${lx}px,${ly}px)`, fontFamily: 'Inter, system-ui, sans-serif', fontSize: 10, background: '#fff', padding: '1px 5px', borderRadius: 6, border: `1px solid ${color}33`, color, display: 'flex', gap: 4, alignItems: 'center', whiteSpace: 'nowrap', pointerEvents: 'none' }}>
          {data?.step != null && <span style={{ background: color, color: '#fff', borderRadius: 99, width: 15, height: 15, display: 'grid', placeItems: 'center', fontWeight: 700, fontSize: 9 }}>{data.step}</span>}
          {data?.label}
        </div>
      </EdgeLabelRenderer>
    )}
  </>);
}
export const edgeTypes = { link: LinkEdge };
