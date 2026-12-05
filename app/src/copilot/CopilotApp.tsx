// Canvas + copilot chat (open with ?copilot). The client OWNS the canvas state: every request sends the current
// doc (+ IR + pins), selection and viewport; the server works on a copy and streams `data-canvas` patches, which are
// applied here as they arrive. Undo/redo works per chat turn (the state before the turn's first patch).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ReactFlow, Background, Controls, MarkerType, ReactFlowProvider, useNodesState, useReactFlow, type Node } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithApprovalResponses, type UIMessage } from 'ai';
import { nodeTypes } from '../harness/nodes';
import { edgeTypes } from '../harness/edges';
import { TONES } from '../harness/theme';
import type { AppDiagram } from '../harness/types';
import { compile } from '../concepts/tier-rails';
import { applyPatch, dragPin, emptyDoc, sortParents, type CanvasPatch, type CanvasState, type Selection } from './protocol';
import { settle } from './geometry';
import { renderIR } from './irdoc';
import p1Dsl from '../../agent/fixtures/p1-generation.txt?raw';
import campusJson from '../../agent/canvas/fixtures/plain-campus.json?raw';

type Sample = { id: string; label: string; load: () => Promise<CanvasState> };
const SAMPLES: Sample[] = [
  { id: 'p1', label: 'Netflix PoP (engine IR)', load: async () => { const doc = await compile(p1Dsl); sortParents(doc.nodes); return { doc, ir: p1Dsl }; } },
  { id: 'campus', label: 'Campus (hand-drawn, plain)', load: async () => ({ doc: JSON.parse(campusJson) as AppDiagram }) },
  { id: 'blank', label: 'Blank canvas', load: async () => ({ doc: emptyDoc() }) },
];
type Turn = { label: string; before: CanvasState; after?: CanvasState };

const S = {
  btn: { border: '1px solid #cbd5e1', background: '#fff', borderRadius: 6, padding: '3px 8px', fontSize: 12, cursor: 'pointer' } as const,
  small: { color: '#64748b', fontSize: 11 } as const,
};

export default function CopilotApp() {
  const q = new URLSearchParams(location.search);
  const [canvas, setCanvasState] = useState<CanvasState>({ doc: emptyDoc() });
  const canvasRef = useRef(canvas);
  const setCanvas = useCallback((s: CanvasState) => { canvasRef.current = s; setCanvasState(s); }, []);
  const [sample, setSample] = useState(q.get('d') ? `out:${q.get('d')}` : 'p1');
  const [undo, setUndo] = useState<Turn[]>([]); const [redo, setRedo] = useState<Turn[]>([]);
  const turnRef = useRef<{ label: string; open: boolean }>({ label: '', open: false });
  const selRef = useRef<Selection>({ nodes: [], edges: [] });
  const vpRef = useRef<() => unknown>(() => undefined);
  const [mock, setMock] = useState(true); const mockRef = useRef(mock);
  useEffect(() => { mockRef.current = mock; }, [mock]);

  useEffect(() => {
    const load = sample.startsWith('out:')
      ? fetch(`/out/${sample.slice(4)}.json`).then(r => r.json()).then((doc: AppDiagram) => ({ doc })) // saved outputs carry no IR: plain docs
      : SAMPLES.find(s => s.id === sample)!.load();
    load.then(s => { setCanvas(s); setUndo([]); setRedo([]); });
  }, [sample, setCanvas]);

  const onPatch = useCallback((p: CanvasPatch) => {
    const t = turnRef.current;
    if (!t.open) { t.open = true; const before = canvasRef.current; setUndo(u => [...u, { label: t.label, before }]); setRedo([]); }
    setCanvas(applyPatch(canvasRef.current, p));
  }, [setCanvas]);

  const transport = useMemo(() => new DefaultChatTransport({
    api: '/api/chat',
    body: () => ({ canvas: canvasRef.current, selection: selRef.current, viewport: vpRef.current(), mock: mockRef.current }),
  }), []);
  const { messages, sendMessage, status, addToolApprovalResponse, stop, error, setMessages } = useChat({
    transport,
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    onData: part => { if (part.type === 'data-canvas') onPatch(part.data as CanvasPatch); },
  });

  const send = (text: string) => { turnRef.current = { label: text.slice(0, 40), open: false }; void sendMessage({ text }); };
  const doUndo = () => { const t = undo.at(-1); if (!t) return; setRedo(r => [...r, { ...t, after: canvasRef.current }]); setUndo(u => u.slice(0, -1)); setCanvas(t.before); };
  const doRedo = () => { const t = redo.at(-1); if (!t?.after) return; setUndo(u => [...u, { label: t.label, before: canvasRef.current }]); setRedo(r => r.slice(0, -1)); setCanvas(t.after); };

  return (
    <div style={{ display: 'flex', height: '100vh', fontFamily: 'Inter, system-ui, sans-serif' }}>
      <main style={{ flex: 1, display: 'flex', flexDirection: 'column', background: '#fafbfc' }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '6px 10px', borderBottom: '1px solid #e2e8f0', fontSize: 12 }}>
          <b>Canvas copilot</b>
          <select value={sample} onChange={e => { setSample(e.target.value); setMessages([]); }} style={{ fontSize: 12 }}>
            {SAMPLES.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
            {sample.startsWith('out:') && <option value={sample}>{sample.slice(4)} (saved output)</option>}
          </select>
          <button style={S.btn} disabled={!undo.length} onClick={doUndo} title={undo.at(-1)?.label}>Undo turn</button>
          <button style={S.btn} disabled={!redo.length} onClick={doRedo}>Redo</button>
          <span style={S.small}>{canvas.ir ? 'engine doc (IR)' : 'plain doc'} · {canvas.doc.nodes.length} nodes · {Object.keys(canvas.pins ?? {}).length} pins</span>
          <a href="/" style={{ marginLeft: 'auto', ...S.small }}>viewer</a>
        </div>
        <div style={{ flex: 1 }}>
          <ReactFlowProvider>
            <Canvas canvas={canvas} setCanvas={setCanvas} selRef={selRef} vpRef={vpRef} />
          </ReactFlowProvider>
        </div>
      </main>
      <ChatPanel messages={messages} status={status} error={error} mock={mock} setMock={setMock} send={send} stop={stop}
        approve={(id, approved) => void addToolApprovalResponse({ id, approved })} />
    </div>
  );
}

function Canvas({ canvas, setCanvas, selRef, vpRef }: { canvas: CanvasState; setCanvas: (s: CanvasState) => void; selRef: React.RefObject<Selection>; vpRef: React.RefObject<() => unknown> }) {
  const rf = useReactFlow(); const box = useRef<HTMLDivElement>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>(canvas.doc.nodes as Node[]);
  useEffect(() => { const sel = new Set(selRef.current.nodes); setNodes((canvas.doc.nodes as Node[]).map(n => (sel.has(n.id) ? { ...n, selected: true } : n))); }, [canvas.doc, selRef, setNodes]);
  useEffect(() => { vpRef.current = () => { const v = rf.getViewport(); const r = box.current?.getBoundingClientRect(); return { ...v, width: r?.width ?? 0, height: r?.height ?? 0 }; }; }, [rf, vpRef]);
  const first = useRef(true);
  useEffect(() => { if (canvas.doc.nodes.length && first.current) { first.current = false; setTimeout(() => rf.fitView({ padding: 0.04 }), 50); } }, [canvas.doc.nodes.length, rf]);
  const edges = useMemo(() => canvas.doc.edges.map(e => ({ ...e, type: 'link', markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: e.data?.kind === 'flow' && e.data.tone ? TONES[e.data.tone].fg : '#ea580c' } })), [canvas.doc.edges]);

  // a finished drag becomes a pin; engine docs re-render through the engine (pins kept), plain docs re-route locally
  const onDragStop = async (_: unknown, __: Node, dragged: Node[]) => {
    let s = canvas; for (const n of dragged) s = dragPin(s, n.id, n.position);
    if (s.ir) { const r = await renderIR(s.ir, s.pins, s.doc); setCanvas({ ...s, doc: r.doc, pins: r.pins }); }
    else { const doc = structuredClone(s.doc); settle(canvas.doc, doc, dragged.map(n => n.id)); setCanvas({ ...s, doc }); }
  };
  return (
    <div ref={box} style={{ width: '100%', height: '100%' }}>
      <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} minZoom={0.05} proOptions={{ hideAttribution: true }}
        onNodesChange={onNodesChange} onNodeDragStop={onDragStop}
        onSelectionChange={({ nodes: ns, edges: es }) => { selRef.current = { nodes: ns.map(n => n.id), edges: es.map(e => e.id) }; }}>
        <Background gap={20} color="#e5e7eb" />
        <Controls />
      </ReactFlow>
    </div>
  );
}

type ToolPart = { type: string; toolCallId: string; state: string; input?: Record<string, unknown>; output?: { ok?: boolean; changes?: string[]; error?: string; gates?: string } | string; errorText?: string; approval?: { id: string; approved?: boolean; requestReason?: string } };

function ChatPanel(p: { messages: UIMessage[]; status: string; error?: Error; mock: boolean; setMock: (b: boolean) => void; send: (t: string) => void; stop: () => void; approve: (id: string, ok: boolean) => void }) {
  const [text, setText] = useState(''); const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [p.messages]);
  const busy = p.status === 'submitted' || p.status === 'streaming';
  return (
    <aside style={{ width: 400, borderLeft: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', fontSize: 13 }}>
      <div style={{ padding: '8px 10px', borderBottom: '1px solid #e2e8f0', display: 'flex', gap: 8, alignItems: 'center' }}>
        <b>Chat</b>
        <label style={S.small}><input type="checkbox" checked={p.mock} onChange={e => p.setMock(e.target.checked)} /> mock model (scripted, no Vertex)</label>
      </div>
      <div style={{ flex: 1, overflow: 'auto', padding: 10 }}>
        {!p.messages.length && <div style={S.small}>Try: "what's the SPOF?", "add a firewall next to the selected node", "remove the selected node", "add a third PoP like PoP 1", "tidy the layout". Select nodes on the canvas to scope a request.</div>}
        {p.messages.map(m => (
          <div key={m.id} style={{ margin: '8px 0', ...(m.role === 'user' ? { background: '#eff6ff', borderRadius: 8, padding: '6px 8px' } : {}) }}>
            {m.parts.map((part, i) => {
              if (part.type === 'text') return <div key={i} style={{ whiteSpace: 'pre-wrap' }}>{part.text}</div>;
              if (!part.type.startsWith('tool-')) return null;
              const t = part as unknown as ToolPart; const name = t.type.slice(5); const out = typeof t.output === 'object' ? t.output : undefined;
              return (
                <div key={i} style={{ borderLeft: `3px solid ${out?.ok === false || t.state === 'output-error' ? '#dc2626' : '#94a3b8'}`, padding: '2px 8px', margin: '4px 0', fontSize: 12 }}>
                  <div><code>{name}</code> <span style={S.small}>{t.state}</span></div>
                  {t.state === 'approval-requested' && t.approval && (
                    <div style={{ margin: '4px 0' }}>
                      <div>{t.approval.requestReason ?? 'Needs your approval'}</div>
                      <button style={{ ...S.btn, borderColor: '#16a34a' }} onClick={() => p.approve(t.approval!.id, true)}>Approve</button>{' '}
                      <button style={S.btn} onClick={() => p.approve(t.approval!.id, false)}>Deny</button>
                    </div>)}
                  {t.state === 'approval-responded' && <div style={S.small}>{t.approval?.approved ? 'approved' : 'denied'}</div>}
                  {out?.changes?.map((c, k) => <div key={k}>• {c}</div>)}
                  {out?.ok === false && <div style={{ color: '#b91c1c' }}>{out.error}</div>}
                  {t.errorText && <div style={{ color: '#b91c1c' }}>{t.errorText}</div>}
                  {out?.gates && <div style={S.small}>{out.gates}</div>}
                </div>);
            })}
          </div>))}
        {p.error && <div style={{ color: '#b91c1c' }}>{p.error.message}</div>}
        <div ref={end} />
      </div>
      <form onSubmit={e => { e.preventDefault(); if (text.trim() && !busy) { p.send(text.trim()); setText(''); } }} style={{ display: 'flex', gap: 6, padding: 8, borderTop: '1px solid #e2e8f0' }}>
        <input value={text} onChange={e => setText(e.target.value)} placeholder="Ask or request an edit…" style={{ flex: 1, padding: '6px 8px', border: '1px solid #cbd5e1', borderRadius: 6 }} />
        {busy ? <button type="button" style={S.btn} onClick={p.stop}>Stop</button> : <button style={S.btn}>Send</button>}
      </form>
    </aside>
  );
}
