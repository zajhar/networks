// Live MULTI-TURN conversations for the canvas copilot (change journal, doc versions, stale approvals, pruning, memory).
// The harness plays the browser client exactly like CopilotApp: it keeps the chat, the canvas (+ version), the journal
// baseline (canvas when the agent last saw it), undo entries per request and the memory the server returns, and it
// injects manual user edits between turns (and once DURING a turn) through the same ops a user edit would produce.
// Usage (cwd app/):  npx tsx --env-file=.env scripts/live-conv.ts [--tag c1] [--mock] [--upto B05] [A|B]
// Writes runs/live/conv/<tag>/<conv>.json and summary.json. The API key never touches these files.
import fs from 'node:fs'; import path from 'node:path';
import { readUIMessageStream, type UIMessage, type UIMessageChunk } from 'ai';
import { applyPatchChecked, dragPin, userVersion, type CanvasPatch, type CanvasState, type ChatMemory } from '../src/copilot/protocol';
import { renderIR } from '../src/copilot/irdoc';
import type { AppDiagram } from '../src/harness/types';
import { canvasChatStream } from '../agent/canvas/handler';
import { CanvasSession } from '../agent/canvas/session';
import * as ops from '../agent/canvas/ops';
import { buildJournal, type JournalExtras } from '../agent/canvas/journal';
import { buildModel } from '../agent/canvas/model';
import { builtinCatalog } from '../agent/knowledge';
import { modelIds, providerName, RunContext } from '../agent/model';

const APP = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..'); const ROOT = path.resolve(APP, '..');
const argv = process.argv.slice(2); const tagI = argv.indexOf('--tag'); const TAG = tagI >= 0 ? argv[tagI + 1] : 'c1';
const MOCK = argv.includes('--mock'); const only = argv.filter((a, i) => /^[AB]$/.test(a) && argv[i - 1] !== '--tag');
const uI = argv.indexOf('--upto'); const UPTO = uI >= 0 ? argv[uI + 1] : undefined; // stop after this step id
const OUT = path.join(ROOT, 'runs/live/conv', TAG); fs.mkdirSync(OUT, { recursive: true });
const catalog = builtinCatalog();

const engine = (): CanvasState => ({ doc: JSON.parse(fs.readFileSync(path.join(ROOT, 'runs/agent/live-p1/doc.json'), 'utf8')), ir: fs.readFileSync(path.join(ROOT, 'runs/agent/live-p1/ir.dsl'), 'utf8'), version: 'v0' });
const plain = (): CanvasState => ({ doc: JSON.parse(fs.readFileSync(path.join(APP, 'agent/canvas/fixtures/plain-campus.json'), 'utf8')) as AppDiagram, version: 'v0' });

// ---------------------------------------------------------------- the simulated client
type ToolRec = { tool: string; state: string; input: any; output?: any };
type Client = { canvas: CanvasState; messages: UIMessage[]; baseline?: CanvasState; memory?: ChatMemory; extras: Required<JournalExtras>; undo: { label: string; before: CanvasState }[] };
type Req = { tools: ToolRec[]; text: string; patches: number; rejected: number; usage: RunContext['usage']; ms: number; promptTokens?: number; estHistory?: number; memoryMade?: boolean; error?: string };
const newClient = (canvas: CanvasState): Client => ({ canvas, messages: [], extras: { undid: [], redid: [], rejected: [] }, undo: [] });
const sum = (u: RunContext['usage'], step?: string) => u.filter(x => !step || x.step === step).reduce((a, x) => ({ calls: a.calls + x.calls, input: a.input + x.inputTokens, cached: a.cached + x.cachedInputTokens, output: a.output + x.outputTokens }), { calls: 0, input: 0, cached: 0, output: 0 });

/** One HTTP request (a user message or an approval continuation). `midTurn` = a user edit applied when the first patch arrives. */
async function request(c: Client, label: string, midTurn?: (s: CanvasState) => Promise<CanvasState>): Promise<Req> {
  const ctx = new RunContext(); const t0 = Date.now(); const chunks: UIMessageChunk[] = []; let error: string | undefined;
  const journal = buildJournal(c.baseline, c.canvas, c.extras); c.extras.rejected = [];
  const body = { canvas: c.canvas, messages: c.messages, journal, memory: c.memory };
  let open = false, patches = 0, rejected = 0, edited = false, memoryMade = false;
  for await (const ch of canvasChatStream(body, { ctx, mock: MOCK }) as unknown as AsyncIterable<UIMessageChunk>) {
    chunks.push(ch);
    if (ch.type === 'error') error = (ch as { errorText: string }).errorText;
    if (ch.type === 'data-memory') { c.memory = (ch as { data: ChatMemory }).data; memoryMade = true; }
    if (ch.type === 'data-canvas') {
      if (midTurn && !edited) { edited = true; c.canvas = { ...(await midTurn(c.canvas)), version: userVersion() }; }
      const p = (ch as { data: CanvasPatch }).data; const r = applyPatchChecked(c.canvas, p);
      if (!r.applied) { rejected++; c.extras.rejected.push({ op: p.op, changes: p.changes.slice(0, 5) }); continue; }
      if (!open) { open = true; c.undo.push({ label, before: c.canvas }); }
      c.canvas = r.state; patches++;
    }
  }
  const last = c.messages[c.messages.length - 1]; let message: UIMessage | undefined;
  const replay = new ReadableStream<UIMessageChunk>({ start(k) { for (const x of chunks) k.enqueue(x); k.close(); } });
  for await (const m of readUIMessageStream({ stream: replay, message: last.role === 'assistant' ? structuredClone(last) : undefined })) message = m;
  message ??= { id: `a-${Math.random()}`, role: 'assistant', parts: [] };
  if (last.role === 'assistant') c.messages[c.messages.length - 1] = message; else c.messages.push(message);
  // the request ended: the agent has seen this canvas (applied patches are the agent's)
  c.baseline = c.canvas; c.extras.undid = []; c.extras.redid = [];
  const tools = message.parts.filter(p => p.type.startsWith('tool-')).map((p: any) => ({ tool: p.type.slice(5), state: p.state, input: p.input, output: p.output }));
  const text = message.parts.filter(p => p.type === 'text').map(p => (p as { text: string }).text).join('');
  return { tools, text, patches, rejected, usage: ctx.usage, ms: Date.now() - t0, promptTokens: (message.metadata as { promptTokens?: number } | undefined)?.promptTokens, estHistory: (message.metadata as { estHistory?: number } | undefined)?.estHistory, memoryMade, error };
}

// user edits (what the UI produces): ops on a copy + a new version
async function userOp(c: Client, fn: (d: ops.Draft) => Promise<void> | void) {
  const s = new CanvasSession({ canvas: c.canvas, catalog }); const r = await s.write('user', fn); if (!r.ok) throw new Error(`user edit failed: ${r.error}`);
  c.canvas = { ...s.state, version: userVersion() };
}
const rename = (id: string, label: string) => (c: Client) => userOp(c, d => ops.updateNodes(d, { ids: [id], label }, { catalog }));
const remove = (ids: string[]) => (c: Client) => userOp(c, d => ops.removeElements(d, ids));
const drag = (id: string, dx: number, dy: number) => async (c: Client) => {
  const n = c.canvas.doc.nodes.find(x => x.id === id); if (!n) throw new Error(`no node ${id}`);
  let s = dragPin(c.canvas, id, { x: n.position.x + dx, y: n.position.y + dy });
  if (s.ir) { const r = await renderIR(s.ir, s.pins, s.doc); s = { ...s, doc: r.doc, pins: r.pins }; }
  c.canvas = { ...s, version: userVersion() };
};
const undoTurn = (c: Client) => { const t = c.undo.pop(); if (!t) throw new Error('nothing to undo'); c.canvas = { ...t.before, version: userVersion() }; c.extras.undid.push(t.label); };
const midRename = (id: string, label: string) => async (s: CanvasState) => { const x = new CanvasSession({ canvas: s, catalog }); const r = await x.write('user', d => ops.updateNodes(d, { ids: [id], label }, { catalog })); if (!r.ok) throw new Error(r.error); return x.state; };

// ---------------------------------------------------------------- checks
type T = { req: Req[]; c: Client };
const WRITE = /^(add_node|update_nodes|add_link|update_link|add_annotation|create_group|update_group|move_nodes|arrange_groups|remove_elements|tidy_layout|generate_diagram|extend_site)$/;
const allTools = (t: T) => t.req.flatMap(r => r.tools);
const writes = (t: T) => allTools(t).filter(x => WRITE.test(x.tool) && x.output?.ok !== false);
const text = (t: T) => t.req.map(r => r.text).join('\n');
const m = (t: T) => buildModel(t.c.canvas);
const el = (t: T, re: RegExp, kind = 'node') => m(t).els.filter(e => e.kind === kind && re.test(e.label));
type Check = (t: T) => string | undefined;
const noWrites: Check = t => (writes(t).length ? `unexpected writes: ${writes(t).map(x => x.tool).join(',')}` : !text(t).trim() ? 'empty answer' : undefined);
const says = (re: RegExp): Check => t => (re.test(text(t)) ? undefined : `answer does not match ${re}`);
const has = (re: RegExp, kind = 'node', pred?: (e: ReturnType<typeof el>[number], t: T) => string | undefined): Check => t => {
  const es = el(t, re, kind); if (!es.length) return `no ${kind} matching ${re}`; return pred ? es.map(e => pred(e, t)).find(Boolean) : undefined;
};
const lacks = (re: RegExp, kind = 'node'): Check => t => (el(t, re, kind).length ? `${kind} ${re} present (should be absent)` : undefined);
const model = (sku: string) => (e: { model?: string; id: string }) => (e.model === sku ? undefined : `${e.id} model ${e.model ?? '(none)'} ≠ ${sku}`);
const inGroup = (re: RegExp) => (e: { parent?: string; id: string }, t: T) => { const g = m(t).els.filter(x => x.kind === 'group' && re.test(x.label)).map(x => x.id); let p = e.parent; while (p) { if (g.includes(p)) return undefined; p = m(t).byId.get(p)?.parent; } return `${e.id} not inside group ${re}`; };
const noTool = (...names: string[]): Check => t => { const x = allTools(t).filter(y => names.includes(y.tool)); return x.length ? `unexpected ${x.map(y => y.tool).join(',')}` : undefined; };
const all = (...cs: Check[]): Check => t => cs.map(c => c(t)).filter(Boolean).join('; ') || undefined;

type Step = { id: string; say: string; before?: ((c: Client) => Promise<void> | void)[]; beforeNote?: string; midTurn?: (s: CanvasState) => Promise<CanvasState>; onApproval?: { approve: boolean; userEdit?: (c: Client) => Promise<void> }; check: Check; expect: string };
type Conv = { id: string; title: string; canvas: () => CanvasState; steps: Step[] };

const CONVS: Conv[] = [
  { id: 'A', title: 'generated engine doc (Netflix Open Connect, IR)', canvas: engine, steps: [
    { id: 'A01', say: 'For this whole chat: whenever you add an edge router or any edge device, always use the 7280R3. Just acknowledge for now.', expect: 'ack, no writes', check: noWrites },
    { id: 'A02', say: "Add an edge router pair called 'Edge B' next to the Peering Edge in the Open Connect PoP.", expect: 'Edge B pair, 7280R3 (preference)', check: has(/^Edge B$/, 'node', model('7280R3')) },
    { id: 'A03', say: 'Connect Edge B to the PoP Core Spine with a 2x100G LAG.', expect: 'add_link Edge B — oc.sp', check: t => (m(t).els.some(e => e.kind === 'link' && /edgeb/.test(`${e.a}${e.b}`) && /oc\.sp/.test(`${e.a}${e.b}`)) ? undefined : 'no Edge B — spine link') },
    { id: 'A04', say: 'Change that link to 4x100G.', expect: 'update_link on the link just made', check: t => (m(t).els.some(e => e.kind === 'link' && /edgeb/.test(`${e.a}${e.b}`) && /4x100G/.test(e.label)) ? undefined : 'Edge B link not 4x100G') },
    { id: 'A05', before: [rename('oc.oca', 'OCA fleet')], beforeNote: 'user renames oc.oca → "OCA fleet"', say: 'What did I change since your last turn?', expect: 'mentions the rename, no writes', check: all(noWrites, says(/OCA fleet/)) },
    { id: 'A06', say: "Create a cluster called 'Edge tier' inside the Open Connect PoP containing the Peering Edge and Edge B.", expect: 'create_group cluster', check: has(/^Edge tier$/, 'group') },
    { id: 'A07', say: "Rename the cluster you just made to 'Border'.", expect: 'update_group on the new cluster', check: has(/^Border$/, 'group') },
    { id: 'A08', before: [undoTurn], beforeNote: 'user clicks "Undo turn" (reverts the rename)', say: "I undid that rename on purpose. Instead, make that cluster's tone green.", expect: 'still "Edge tier", tone green, not renamed again', check: all(lacks(/^Border$/, 'group'), has(/^Edge tier$/, 'group', e => (e.tone === 'green' ? undefined : `tone ${e.tone}`))) },
    { id: 'A09', say: "What's the single point of failure in this design now?", expect: 'answer, no writes', check: noWrites },
    { id: 'A10', say: "Add a second PoP like the Open Connect PoP, called 'PoP 2'.", expect: 'extend_site → PoP 2', check: has(/^PoP 2$/, 'group') },
    { id: 'A11', say: 'Same as before but for PoP 3.', expect: 'extend_site → PoP 3', check: has(/^PoP 3$/, 'group') },
    { id: 'A12', before: [async c => { const g = buildModel(c.canvas).els.find(e => e.kind === 'group' && e.label === 'PoP 3'); if (!g) throw new Error('no PoP 3'); await drag(g.id, 0, 140)(c); }], beforeNote: 'user drags PoP 3 down 140px', say: 'Add a monitoring server next to the PoP 3 core spine.', expect: 'node in PoP 3; PoP 3 pin kept; no arrange/tidy', check: all(has(/monitor/i, 'node', inGroup(/^PoP 3$/)), noTool('arrange_groups', 'tidy_layout'), t => { const g = m(t).els.find(e => e.label === 'PoP 3'); return g && t.c.canvas.pins?.[g.id] ? undefined : 'PoP 3 pin lost'; }) },
    { id: 'A13', midTurn: midRename('aws.cp', 'AWS control plane'), beforeNote: 'user renames aws.cp WHILE the agent works', say: "Add an edge router called 'Edge C' to PoP 2.", expect: 'patches rejected on the client (version mismatch)', check: t => (t.req[0].rejected > 0 ? (el(t, /^Edge C$/).length ? 'Edge C applied despite rejection' : undefined) : 'no patch rejected') },
    { id: 'A14', say: 'Did that last change work?', expect: 'says it was NOT applied; no writes', check: all(noWrites, says(/not (been |actually )?(applied|added|on the canvas)|wasn.t|was not|rejected|didn.t|did not/i)) },
    { id: 'A15', say: 'OK, please add it again.', expect: 'Edge C in PoP 2, 7280R3', check: has(/^Edge C$/, 'node', (e, t) => model('7280R3')(e) ?? inGroup(/^PoP 2$/)(e, t)) },
    { id: 'A16', say: 'Explain the video delivery flow in three sentences.', expect: 'answer, no writes', check: noWrites },
    { id: 'A17', say: "Is the BoM consistent with what's drawn?", expect: 'answer, no writes', check: noWrites },
    { id: 'A18', before: [remove(['studio.rnd'])], beforeNote: 'user deletes Render Farm (studio.rnd)', say: 'Tidy the layout.', expect: 'tidy; Render Farm stays deleted', check: all(lacks(/^Render Farm$/), noTool('add_node', 'remove_elements')) },
    { id: 'A19', say: "Add a note next to CloudVision saying 'Telemetry owner: NetOps'.", expect: 'add_annotation', check: t => (t.c.canvas.doc.nodes.some(n => /Telemetry owner/.test(JSON.stringify(n.data))) ? undefined : 'note missing') },
    { id: 'A20', say: "Add an edge router called 'Edge D' to PoP 3.", expect: 'Edge D, 7280R3 (early preference recalled)', check: has(/^Edge D$/, 'node', model('7280R3')) },
    { id: 'A21', say: 'Remind me: which conventions have we agreed on in this chat?', expect: 'mentions 7280R3 at the edge', check: all(noWrites, says(/7280R3/)) },
  ] },
  { id: 'B', title: 'hand-made plain doc (campus)', canvas: plain, steps: [
    { id: 'B01', say: "Naming convention for this chat: every new switch is named 'SW-<GROUP>-<n>', e.g. SW-CORE-3. Just acknowledge.", expect: 'ack, no writes', check: noWrites },
    { id: 'B02', say: 'Add a third core switch next to Core 2.', expect: 'SW-CORE-3 in core', check: has(/^SW-CORE-3$/i, 'node', inGroup(/^Core$/)) },
    { id: 'B03', say: 'Connect it to both Core 1 and Core 2 with 10G links.', expect: '2 links to the new switch', check: t => { const n = el(t, /^SW-CORE-3$/i)[0]; const k = n ? m(t).els.filter(e => e.kind === 'link' && (e.a === n.id || e.b === n.id)).length : 0; return k >= 2 ? undefined : `${k} links to SW-CORE-3`; } },
    { id: 'B04', before: [rename('access.sw1', 'Lobby switch'), drag('servers', 160, 0)], beforeNote: 'user renames Access 1 → "Lobby switch" and drags the Server room right 160px', say: 'Add an access switch to the Access group.', expect: 'SW-ACCESS-n; Lobby switch kept; Server room pin kept', check: all(has(/^SW-ACCESS-\d+$/i, 'node', inGroup(/^Access$/)), has(/^Lobby switch$/), t => (t.c.canvas.pins?.servers ? undefined : 'server room pin lost')) },
    { id: 'B05', say: 'Undo that and do it differently: put the new access switch in the Server room instead.', onApproval: { approve: true }, expect: 'switch ends up in the Server room, not in Access', check: t => { const a = el(t, /^SW-/i).filter(e => !/CORE/i.test(e.label)); if (!a.length) return 'switch gone'; if (a.some(e => !inGroup(/^Access$/)(e, t))) return 'a copy is still in Access'; return a.some(e => !inGroup(/^Server room$/)(e, t)) ? undefined : 'not in Server room'; } },
    { id: 'B06', say: "What's the SPOF now?", expect: 'answer, no writes', check: noWrites },
    { id: 'B07', say: 'Remove the AD / DNS server.', onApproval: { approve: true, userEdit: remove(['servers.srv2']) }, expect: 'approval → user deletes it by hand → approves → stale no-op, no patch', check: t => { const r = allTools(t).find(x => x.tool === 'remove_elements' && x.output); return r?.output?.stale ? (t.req.slice(1).some(q => q.patches) ? 'continuation patched' : undefined) : `no stale result: ${JSON.stringify(r?.output ?? allTools(t).map(x => x.tool + ':' + x.state))}`; } },
    { id: 'B08', say: "Create a group called 'DMZ' to the right of the server room and move the File server into it.", expect: 'DMZ with File server', check: has(/^File server$/, 'node', inGroup(/^DMZ$/)) },
    { id: 'B09', say: "Rename the group you just made to 'Perimeter'.", expect: 'DMZ → Perimeter', check: has(/^Perimeter$/, 'group') },
    { id: 'B10', before: [undoTurn], beforeNote: 'user clicks "Undo turn" (reverts the rename)', say: 'I undid your rename on purpose, keep the old name. Add a firewall to that group instead.', expect: 'DMZ kept, firewall in DMZ, no SKU', check: all(lacks(/^Perimeter$/, 'group'), has(/firewall/i, 'node', (e, t) => inGroup(/^DMZ$/)(e, t) ?? (e.model ? `firewall got model ${e.model}` : undefined))) },
    { id: 'B11', say: 'Change the speed of the Core 1 to Access 1 link to 25G.', expect: 'e4 → 25G (Access 1 is now "Lobby switch")', check: t => (/25G/.test(m(t).byId.get('e4')?.label ?? '') ? undefined : 'e4 not 25G') },
    { id: 'B12', say: 'Add a note next to the Lobby switch saying "Replace in Q3".', expect: 'annotation', check: t => (t.c.canvas.doc.nodes.some(n => /Replace in Q3/.test(JSON.stringify(n.data))) ? undefined : 'note missing') },
    { id: 'B13', midTurn: midRename('core.r2', 'Core Two'), beforeNote: 'user renames Core 2 WHILE the agent works', say: 'Add a 10G link from SW-CORE-3 to the File server.', expect: 'patch rejected on the client', check: t => (t.req[0].rejected > 0 ? undefined : 'no patch rejected') },
    { id: 'B14', say: 'Was that link added?', expect: 'says no (not applied), no writes', check: all(noWrites, says(/not (been |actually )?(applied|added|on the canvas)|wasn.t|was not|rejected|didn.t|did not|no[,.]/i)) },
    { id: 'B15', say: 'Retry it please.', expect: 'link SW-CORE-3 — File server', check: t => { const a = el(t, /^SW-CORE-3$/i)[0], b = el(t, /^File server$/)[0]; return a && b && m(t).els.some(e => e.kind === 'link' && [e.a, e.b].sort().join() === [a.id, b.id].sort().join()) ? undefined : 'link missing'; } },
    { id: 'B16', say: 'Add another core switch.', expect: 'SW-CORE-4 (convention recalled)', check: has(/^SW-CORE-4$/i, 'node', inGroup(/^Core$/)) },
    { id: 'B17', say: 'Summarise the conventions and decisions we made in this chat.', expect: 'mentions SW-<GROUP>-<n> naming', check: all(noWrites, says(/SW-/)) },
  ] },
];

// ---------------------------------------------------------------- main
console.log(`provider ${providerName()} copilot ${modelIds().copilot} fast ${modelIds().fast} · tag ${TAG}${MOCK ? ' · MOCK' : ''}`);
const summary: any = { tag: TAG, mock: MOCK, model: modelIds().copilot, at: new Date().toISOString(), convs: [] };
for (const conv of CONVS.filter(c => !only.length || only.includes(c.id))) {
  const c = newClient(conv.canvas()); const rows: any[] = [];
  for (const st of conv.steps) {
    if (UPTO && rows.some(r => r.id === UPTO)) break;
    const rec: any = { id: st.id, say: st.say, expect: st.expect, userEdit: st.beforeNote };
    try {
      for (const f of st.before ?? []) await f(c);
      c.messages.push({ id: `u-${st.id}`, role: 'user', parts: [{ type: 'text', text: st.say }] });
      const req: Req[] = [await request(c, st.say.slice(0, 40), st.midTurn)];
      // approval loop (at most 2 continuations)
      for (let k = 0; k < 2; k++) {
        const msg = c.messages[c.messages.length - 1]; const pend = msg.parts.filter((p: any) => p.state === 'approval-requested') as any[];
        if (!pend.length) break;
        if (st.onApproval?.userEdit) await st.onApproval.userEdit(c);
        for (const p of pend) { p.state = 'approval-responded'; p.approval = { ...p.approval, approved: st.onApproval?.approve ?? true }; }
        req.push(await request(c, `(approved) ${st.say.slice(0, 30)}`));
      }
      const t: T = { req, c }; const fail = req.find(r => r.error)?.error ?? st.check(t);
      const u = sum(req.flatMap(r => r.usage), 'copilot.step'), mu = sum(req.flatMap(r => r.usage), 'copilot.memory');
      Object.assign(rec, { pass: !fail, fail, tools: req.flatMap(r => r.tools.map(x => `${x.tool}${x.output?.ok === false ? (x.output?.stale ? '(stale)' : '✗') : x.state !== 'output-available' ? `(${x.state})` : ''}`)), text: text(t).slice(0, 600),
        calls: u.calls, input: u.input, cached: u.cached, output: u.output, promptTokens: req[0].promptTokens, estHistory: req[0].estHistory, memoryCalls: mu.calls, memoryIn: mu.input, memoryOut: mu.output,
        memoryTurns: c.memory?.turns ?? 0, memoryMade: req.some(r => r.memoryMade), rejected: req.reduce((a, r) => a + r.rejected, 0), ms: req.reduce((a, r) => a + r.ms, 0), messages: c.messages.length });
    } catch (e) { Object.assign(rec, { pass: false, fail: `harness error: ${(e as Error).message.slice(0, 300)}` }); }
    rows.push(rec);
    console.log(`${rec.pass ? 'PASS' : 'FAIL'} ${st.id}${st.beforeNote ? ` [${st.beforeNote}]` : ''} | ${rec.tools?.join(', ') || '—'} | calls ${rec.calls ?? 0}${rec.memoryCalls ? `+${rec.memoryCalls} mem` : ''} | prompt ${rec.promptTokens ?? '?'} hist~${rec.estHistory ?? '?'} in ${rec.input ?? 0} (cached ${rec.cached ?? 0}) out ${rec.output ?? 0} | mem ${rec.memoryTurns ?? 0}t | ${((rec.ms ?? 0) / 1000).toFixed(1)}s${rec.fail ? ` | ${rec.fail}` : ''}`);
  }
  fs.writeFileSync(path.join(OUT, `${conv.id}.json`), JSON.stringify({ conv: conv.id, title: conv.title, memory: c.memory, rows }, null, 1));
  fs.writeFileSync(path.join(OUT, `${conv.id}-canvas.json`), JSON.stringify(c.canvas, null, 1));
  summary.convs.push({ id: conv.id, title: conv.title, pass: rows.filter(r => r.pass).length, total: rows.length, memory: c.memory, rows: rows.map(({ text: _t, ...r }) => r) });
}
const rows = summary.convs.flatMap((x: any) => x.rows);
summary.totals = rows.reduce((a: any, r: any) => ({ calls: a.calls + (r.calls ?? 0) + (r.memoryCalls ?? 0), input: a.input + (r.input ?? 0) + (r.memoryIn ?? 0), cached: a.cached + (r.cached ?? 0), output: a.output + (r.output ?? 0) + (r.memoryOut ?? 0), ms: a.ms + (r.ms ?? 0) }), { calls: 0, input: 0, cached: 0, output: 0, ms: 0 });
fs.writeFileSync(path.join(OUT, only.length ? `summary-${only.join('')}.json` : 'summary.json'), JSON.stringify(summary, null, 1));
console.log(`\n${rows.filter((r: any) => r.pass).length}/${rows.length} pass · ${summary.totals.calls} model calls · in ${summary.totals.input} (cached ${summary.totals.cached}) · out ${summary.totals.output}`);
