import { useEffect, useState } from 'react';
import { ReactFlow, Background, Controls, MarkerType, ReactFlowProvider, useReactFlow } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { nodeTypes } from './harness/nodes';
import { edgeTypes } from './harness/edges';
import { TONES } from './harness/theme';
import type { AppDiagram } from './harness/types';

type Entry = { name: string; concept: string; title: string };
// ?api=1: expose the React Flow instance (scripts drive the viewport for 1:1 exports / crops / overviews)
function Expose() { const rf = useReactFlow(); useEffect(() => { (window as any).__rf = rf; }, [rf]); return null; }

export default function App() {
  const q = new URLSearchParams(location.search);
  const shot = q.has('shot');
  const [list, setList] = useState<Entry[]>([]);
  const [name, setName] = useState(q.get('d') ?? '');
  const [doc, setDoc] = useState<AppDiagram | null>(null);
  useEffect(() => { fetch('/out/index.json').then(r => r.json()).then((l: Entry[]) => { setList(l); if (!name && l[0]) setName(l[0].name); }).catch(() => {}); }, []);
  useEffect(() => { if (name) fetch(`/out/${name}.json?t=${Date.now()}`).then(r => r.json()).then(setDoc); }, [name]);
  return (
    <div style={{ display: 'flex', height: '100vh', fontFamily: 'Inter, system-ui, sans-serif' }}>
      {!shot && (
        <aside style={{ width: 260, borderRight: '1px solid #e2e8f0', overflow: 'auto', padding: 10, fontSize: 12 }}>
          <b>Outputs</b> <a href={`?copilot${name ? `&d=${name}` : ''}`} style={{ float: 'right', color: '#2563eb' }}>open in copilot</a>
          {list.map(e => (
            <div key={e.name} onClick={() => { setName(e.name); history.replaceState(null, '', `?d=${e.name}`); }}
              style={{ padding: '6px 8px', borderRadius: 6, cursor: 'pointer', background: e.name === name ? '#eff6ff' : undefined, marginTop: 4 }}>
              <div style={{ fontWeight: 600 }}>{e.name}</div><div style={{ color: '#64748b' }}>{e.title}</div>
            </div>))}
        </aside>)}
      <main style={{ flex: 1, background: '#fafbfc' }}>
        {doc && (
          <ReactFlowProvider key={name}>
            <ReactFlow nodes={doc.nodes} edges={doc.edges.map(e => ({ ...e, type: 'link', markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: e.data?.kind === 'flow' && e.data.tone ? TONES[e.data.tone].fg : '#ea580c' } }))}
              nodeTypes={nodeTypes} edgeTypes={edgeTypes} fitView fitViewOptions={{ padding: 0.04 }} minZoom={0.05} proOptions={{ hideAttribution: true }}>
              <Background gap={20} color="#e5e7eb" />
              {!shot && <Controls />}
              {q.has('api') && <Expose />}
            </ReactFlow>
          </ReactFlowProvider>)}
      </main>
    </div>
  );
}
