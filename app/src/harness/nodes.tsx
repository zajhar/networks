import { Handle, Position, type NodeProps, type Node } from '@xyflow/react';
import type { DeviceData, GroupData, NoteData, TextData } from './types';
import { TONES, DEVICE_SIZE } from './theme';
import { Icon } from './icons';

const hidden = { opacity: 0, width: 1, height: 1, minWidth: 0, minHeight: 0, border: 0 };
function Handles() {
  // Single centered hidden handle pair; edges are "floating" (computed from node bounds).
  return (<>
    <Handle type="target" position={Position.Top} style={{ ...hidden, top: '50%' }} />
    <Handle type="source" position={Position.Bottom} style={{ ...hidden, top: '50%' }} />
  </>);
}

export function DeviceNode({ data }: NodeProps<Node<DeviceData, 'device'>>) {
  const t = TONES[data.tone ?? 'neutral'];
  const w = data.width ?? DEVICE_SIZE.w, h = data.height ?? DEVICE_SIZE.h;
  return (
    <div style={{
      width: w, height: h, boxSizing: 'border-box', background: '#fff',
      border: `${data.emphasis ? 2 : 1}px solid ${data.tone ? t.fg : '#cbd5e1'}`,
      boxShadow: data.emphasis ? `0 0 0 4px ${t.bg}` : '0 1px 2px rgba(15,23,42,.06)',
      borderRadius: 10, display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px',
      fontFamily: 'Inter, system-ui, sans-serif',
    }}>
      <Handles />
      <div style={{ width: 32, height: 32, borderRadius: 8, background: t.bg, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
        <Icon kind={data.icon} color={t.fg === '#1f2937' ? '#475569' : t.fg} />
      </div>
      <div style={{ minWidth: 0, lineHeight: 1.15 }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{data.label}</div>
        {data.model && <div style={{ fontSize: 10.5, color: t.fg === '#1f2937' ? '#2563eb' : t.fg, fontWeight: 600 }}>{data.model}</div>}
        {data.sublabel && <div style={{ fontSize: 10, color: '#64748b', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{data.sublabel}</div>}
        {data.badges?.length ? <div style={{ display: 'flex', gap: 3, marginTop: 2 }}>{data.badges.slice(0, 3).map(b =>
          <span key={b} style={{ fontSize: 8.5, padding: '0 4px', borderRadius: 4, background: '#f1f5f9', color: '#475569' }}>{b}</span>)}</div> : null}
      </div>
    </div>
  );
}

export function GroupNode({ data, width, height }: NodeProps<Node<GroupData, 'group'>>) {
  const t = TONES[data.tone ?? 'slate'];
  const v = data.variant ?? 'zone';
  const style: React.CSSProperties = {
    width, height, boxSizing: 'border-box', borderRadius: v === 'tier' ? 6 : 14,
    background: v === 'tier' ? 'transparent' : v === 'site' ? t.soft : t.bg,
    border: v === 'tier' ? `1px dashed ${t.border}` : v === 'plane' ? `2px solid ${t.border}` : `1.5px solid ${t.border}`,
    fontFamily: 'Inter, system-ui, sans-serif', position: 'relative',
  };
  return (
    <div style={style}>
      <div style={{ position: 'absolute', top: 8, left: 12, display: 'flex', gap: 8, alignItems: 'baseline' }}>
        <span style={{ fontSize: v === 'site' || v === 'plane' ? 13 : 11, fontWeight: 700, color: t.fg, letterSpacing: v === 'tier' ? '.06em' : 0, textTransform: v === 'tier' ? 'uppercase' : 'none' }}>{data.label}</span>
        {data.caption && <span style={{ fontSize: 10, color: '#64748b' }}>{data.caption}</span>}
      </div>
    </div>
  );
}

export function NoteNode({ data, width }: NodeProps<Node<NoteData, 'note'>>) {
  const t = TONES[data.tone ?? 'neutral'];
  return (
    <div style={{ width: width ?? 320, boxSizing: 'border-box', background: '#fff', border: `1px solid ${t.border}`, borderTop: `3px solid ${t.fg}`, borderRadius: 8, padding: '10px 12px', fontFamily: 'Inter, system-ui, sans-serif', fontSize: 11, color: '#334155' }}>
      <Handles />
      {data.title && <div style={{ fontWeight: 700, fontSize: 12, color: '#0f172a', marginBottom: 6 }}>{data.title}</div>}
      {data.lines?.length ? <ul style={{ margin: 0, paddingLeft: 16 }}>{data.lines.map((l, i) => <li key={i} style={{ marginBottom: 3 }}>{l}</li>)}</ul> : null}
      {data.table && (
        <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 10.5 }}>
          <thead><tr>{data.table.columns.map(c => <th key={c} style={{ textAlign: 'left', borderBottom: '1px solid #e2e8f0', padding: '3px 4px', color: '#0f172a' }}>{c}</th>)}</tr></thead>
          <tbody>{data.table.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} style={{ borderBottom: '1px solid #f1f5f9', padding: '3px 4px', verticalAlign: 'top' }}>{c}</td>)}</tr>)}</tbody>
        </table>
      )}
    </div>
  );
}

export function TextNode({ data }: NodeProps<Node<TextData, 'text'>>) {
  const size = { sm: 11, md: 14, lg: 20, xl: 28 }[data.size ?? 'md'];
  return <div style={{ fontFamily: 'Inter, system-ui, sans-serif', fontSize: size, fontWeight: size >= 20 ? 700 : 500, color: TONES[data.tone ?? 'neutral'].fg, whiteSpace: 'pre' }}>{data.text}</div>;
}

export const nodeTypes = { device: DeviceNode, group: GroupNode, note: NoteNode, text: TextNode };
