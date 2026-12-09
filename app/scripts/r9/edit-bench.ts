// Round 9: hard benchmark for the canvas copilot's agentic editing (knowledge/35-agentic-editing.md).
// Runs every task through the real handler stream (agent/canvas/handler.ts), auto-answers approval requests, and checks
// the end state STRUCTURALLY (buildModel of the final canvas): required effects + no collateral changes outside the
// task's allowed ids + no new hard lints / gate failures. Question tasks have no structural check: their answers are
// graded later by blind judges (runs/r9/answers-*.json).
// Usage (cwd app/): npx tsx --env-file=.env scripts/r9/edit-bench.ts --concept base [--x flag1,flag2] [--model id] [--rep 1] [T01 T02 ...]
import fs from 'node:fs'; import path from 'node:path';
import { readUIMessageStream, type UIMessage, type UIMessageChunk } from 'ai';
import { applyPatch, type CanvasPatch, type CanvasState } from '../../src/copilot/protocol';
import { canvasChatStream } from '../../agent/canvas/handler';
import { buildModel, type El, type CanvasModel } from '../../agent/canvas/model';
import { compile } from '../../src/concepts/tier-rails/index';
import { sortParents } from '../../src/concepts/tier-rails/analysis';
import { RunContext, modelProvider, modelIds } from '../../agent/model';
import { editDiagram } from '../../agent/pipeline';

const APP = path.resolve(import.meta.dirname, '../..'); const ROOT = path.resolve(APP, '..');
const argv = process.argv.slice(2); const opt = (f: string) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
const CONCEPT = opt('--concept') ?? 'base'; const REP = Number(opt('--rep') ?? 1);
if (opt('--x') !== undefined) process.env.DIAGRAM_COPILOT_X = opt('--x');
if (opt('--model')) process.env.DIAGRAM_COPILOT_MODEL = opt('--model');
if (opt('--thinking')) process.env.DIAGRAM_COPILOT_THINKING_LEVEL = opt('--thinking');
const only = argv.filter((a, i) => /^[TQ]\d+$/.test(a) && !argv[i - 1]?.startsWith('--'));
const OUT = path.join(ROOT, 'runs/r9', `${CONCEPT}-${REP}`); fs.mkdirSync(OUT, { recursive: true });

// ---------------------------------------------------------------- canvases
const P2 = fs.readFileSync(path.join(ROOT, 'runs/r8/r8-p2-one-1/ir.dsl'), 'utf8');
const P3 = fs.readFileSync(path.join(ROOT, 'runs/r8/r8-p3-one-1/ir.dsl'), 'utf8');
async function canvasOf(ir: string): Promise<CanvasState> { const doc = await compile(ir); sortParents(doc.nodes); return { doc, ir }; }

// ---------------------------------------------------------------- one turn (+ auto-approval continuations)
type Tool = { tool: string; state: string; input: any; output?: any };
type Turn = { text: string; tools: Tool[]; canvas: CanvasState; message: UIMessage; usage: RunContext['usage']; error?: string; ms: number };
const user = (text: string): UIMessage => ({ id: `u-${Math.random().toString(36).slice(2, 8)}`, role: 'user', parts: [{ type: 'text', text }] });
async function turn(canvas: CanvasState, messages: UIMessage[]): Promise<Turn> {
  const ctx = new RunContext(); const t0 = Date.now(); const chunks: UIMessageChunk[] = []; let error: string | undefined;
  for await (const c of canvasChatStream({ canvas, messages }, { ctx }) as unknown as AsyncIterable<UIMessageChunk>) { chunks.push(c); if (c.type === 'error') error = (c as any).errorText; }
  const patches = chunks.filter(c => c.type === 'data-canvas').map(c => (c as { data: CanvasPatch }).data);
  const last = messages[messages.length - 1]; let message: UIMessage | undefined;
  const replay = new ReadableStream<UIMessageChunk>({ start(c) { for (const x of chunks) c.enqueue(x); c.close(); } });
  for await (const m of readUIMessageStream({ stream: replay, message: last.role === 'assistant' ? structuredClone(last) : undefined })) message = m;
  message ??= { id: 'empty', role: 'assistant', parts: [] };
  const tools = message.parts.filter(p => p.type.startsWith('tool-')).map((p: any) => ({ tool: p.type.slice(5), state: p.state, input: p.input, output: p.output }));
  const text = message.parts.filter(p => p.type === 'text').map(p => (p as { text: string }).text).join('');
  return { text, tools, canvas: patches.reduce(applyPatch, structuredClone(canvas)), message, usage: ctx.usage, error, ms: Date.now() - t0 };
}
async function conversation(start: CanvasState, says: string[]) {
  let canvas = start; const msgs: UIMessage[] = []; const tools: Tool[] = []; const texts: string[] = []; const usage: RunContext['usage'] = []; let ms = 0; const errors: string[] = []; let approvals = 0;
  for (const say of says) {
    msgs.push(user(say));
    let t = await turn(canvas, msgs);
    for (let k = 0; k < 3; k++) {
      const pend = t.message.parts.filter((p: any) => p.state === 'approval-requested');
      if (!pend.length) break;
      approvals += pend.length;
      const m = structuredClone(t.message);
      for (const p of m.parts as any[]) if (p.state === 'approval-requested') { p.state = 'approval-responded'; p.approval = { ...p.approval, approved: true }; }
      tools.push(...t.tools.filter(x => x.state !== 'approval-requested')); usage.push(...t.usage); ms += t.ms; if (t.error) errors.push(t.error);
      t = await turn(t.canvas, [...msgs, m]);
    }
    tools.push(...t.tools); usage.push(...t.usage); ms += t.ms; if (t.error) errors.push(t.error); texts.push(t.text);
    canvas = t.canvas; msgs.push(t.message);
  }
  return { canvas, tools, text: texts.join('\n---\n'), usage, ms, errors, approvals };
}

// oneshot: no agent loop, the production one-call edit (agent/pipeline.ts editDiagram: IR + instruction -> IR ops)
async function oneshot(start: CanvasState, says: string[]) {
  const gen = modelProvider().language(process.env.DIAGRAM_COPILOT_MODEL ?? modelIds().copilot); let ir = start.ir!; let doc = start.doc;
  const usage: RunContext['usage'] = []; let ms = 0; const texts: string[] = []; const tools: Tool[] = [];
  for (const say of says) {
    const t0 = Date.now(); const r = await editDiagram(ir, say, { models: { generate: gen, fast: gen }, coverage: false });
    ir = r.ir; doc = r.reactFlowDoc; usage.push(...r.usage); ms += Date.now() - t0;
    tools.push({ tool: 'edit_ops', state: 'output-available', input: r.editOps?.map(o => o.op), output: { ok: true } });
    texts.push((r.editOps ?? []).map(o => `${o.op}:${o.ok ? 'ok' : o.reason}`).join(', '));
  }
  return { canvas: { doc, ir }, tools, text: texts.join('\n'), usage, ms, errors: [] as string[], approvals: 0 };
}

// ---------------------------------------------------------------- checks
type Res = { before: CanvasModel; after: CanvasModel; text: string; tools: Tool[] };
const el = (m: CanvasModel, id: string) => m.byId.get(id);
const sig = (e: El) => JSON.stringify([e.kind, e.label, e.parent, e.row, e.model, e.icon, e.sub, e.badges, e.count, e.pair, e.a, e.b, e.linkKind, e.hops, e.lines]);
/** element-level diff; `allow` = regexes over ids that the task may touch (added / removed / changed) */
function collateral(r: Res, allow: RegExp[]) {
  const ok = (id: string) => allow.some(a => a.test(id)); const out: string[] = [];
  for (const e of r.before.els) { if (ok(e.id)) continue; const n = el(r.after, e.id); if (!n) out.push(`removed ${e.id}`); else if (sig(n) !== sig(e)) out.push(`changed ${e.id}`); }
  for (const e of r.after.els) if (!ok(e.id) && !el(r.before, e.id) && !/^(ann\.|note|text)/.test(e.id) && e.kind !== 'note' && e.kind !== 'text') out.push(`added ${e.id}`);
  return out;
}
const linkBetween = (m: CanvasModel, a: RegExp, b: RegExp) => m.els.filter(e => e.kind === 'link' && ((a.test(e.a ?? '') && b.test(e.b ?? '')) || (b.test(e.a ?? '') && a.test(e.b ?? ''))));
const nodes = (m: CanvasModel, f: (e: El) => boolean) => m.els.filter(e => e.kind === 'node' && f(e));
type Task = { id: string; canvas: string; says: string[]; kind: 'edit' | 'question'; truth?: string; allow?: RegExp[]; check?: (r: Res) => (string | false | undefined)[] };
const need = (c: boolean, msg: string) => (c ? undefined : msg);

const TASKS: Task[] = [
  // ------------------------------------------------ understanding (answers graded blind by judges)
  { id: 'Q01', canvas: 'p2', kind: 'question', says: ['How many Arista switches are drawn in DC1? Count each member of a pair separately.'], truth: '10: DC Border pair (2), DC Spine pair (2), App Leaf pair (2), GPU Leaf pair (2), Storage Leaf pair (2), all 7280R3/7060X5/7050X4. The OOB switches are in the Platform Management band, not DC1.' },
  { id: 'Q02', canvas: 'p2', kind: 'question', says: ['If both Storage Leaf switches in DC1 fail, which devices lose their network connection?'], truth: 'DC1 Object Store (dc1.obj) and DC1 Origin Servers (dc1.orig): they connect only to the DC1 Storage Leaf pair. (The replication arrow to DC2 object store is logical, not a physical path.)' },
  { id: 'Q03', canvas: 'p2', kind: 'question', says: ['Which sites have no management link to CloudVision?'], truth: 'Regional DC 2 (dc2) and Edge PoP 2 (pop2). CloudVision has mgmt links only to dc1 and pop1. (The Internet zone is external and not expected to be managed; mentioning it is fine.)' },
  { id: 'Q04', canvas: 'p2', kind: 'question', says: ['Does the BoM panel match the drawing? List every mismatch.'], truth: 'Main mismatch: BoM row "App & GPU Leaf | 7050X4 | 8" but the GPU Leaf is drawn as 7060X5 (4 switches) and only the App Leaf is 7050X4 (4 switches). Other rows match (CDN edge 4x7280R3, DC border 4x7280R3, spine 4x7060X5, storage leaf 4x7280R3, OOB 4x720XP).' },
  { id: 'Q05', canvas: 'p2', kind: 'question', says: ['Is every hop of every flow backed by a drawn link? Name any gap.'], truth: 'Yes, both flows are fully backed: upload (upl-isp, isp-dc1.be, be-sp, spine-leaf mesh, al-api) and playback (view-isp, isp-pop2.pe, pop2.pe-pop2.cdn). No gaps. Inventing a gap is wrong.' },
  { id: 'Q06', canvas: 'p2', kind: 'question', says: ['What is different between DC1 and DC2 in this diagram?'], truth: 'DC2 is a copy of DC1 (same devices, models, counts and links). Differences: region label (US-East vs EU-West); only DC1 has a CloudVision mgmt link; only DC1 is on the upload flow; risks/warning badges point at DC1 GPU workers and DC1 object store; replication goes DC1 obj -> DC2 obj.' },
  { id: 'Q07', canvas: 'p3', kind: 'question', says: ['Walk me through the checkpoint-to-storage path and tell me which switch models it crosses.'], truth: 'Drawn flow ckpt "Checkpoint to NVMe": GPU Pod 2 (cmp.gpu2) -> Storage Leaf pair (st.sl, 7280R3, link 2x200G NVMe) -> Parallel FS (st.pfs, link 2x400G). Only one switch model is crossed: 7280R3. Mentioning that GPU Pod 1 uses the same storage leaf is fine; inventing spines or frontend hops on this path is wrong.' },
  // ------------------------------------------------ edits (structural checks)
  { id: 'T01', canvas: 'p2', kind: 'edit', says: ['In DC2 only, change the App Leaf to 7060X5. DC1 must stay as it is.'], allow: [/^dc2\.al$/],
    check: r => [need(el(r.after, 'dc2.al')?.model === '7060X5', 'dc2.al not 7060X5'), need(el(r.after, 'dc1.al')?.model === '7050X4', 'dc1.al changed')] },
  { id: 'T02', canvas: 'p2', kind: 'edit', says: ["Rename 'CDN Caches' to 'Open Connect Appliances' in both PoPs."], allow: [/^pop[12]\.cdn$/],
    check: r => ['pop1.cdn', 'pop2.cdn'].map(i => need(el(r.after, i)?.label === 'Open Connect Appliances', `${i} label`)) },
  { id: 'T03', canvas: 'p2', kind: 'edit', says: ['Double the number of GPU workers in DC1.'], allow: [/^dc1\.wrk$/],
    check: r => [need(el(r.after, 'dc1.wrk')?.count === 200, `dc1.wrk count ${el(r.after, 'dc1.wrk')?.count}`), need(el(r.after, 'dc2.wrk')?.count === 100, 'dc2.wrk changed')] },
  { id: 'T04', canvas: 'p2', kind: 'edit', says: ['Connect CloudVision to DC2 and to Edge PoP 2 the same way it is connected to DC1 and PoP 1.'], allow: [/^ops\.cvp--(dc2|pop2)/],
    check: r => ['dc2', 'pop2'].map(s => { const l = linkBetween(r.after, /^ops\.cvp$/, new RegExp(`^${s}(\\.|$)`)); return need(l.length === 1 && l[0].linkKind === 'mgmt' && /gNMI/.test(l[0].label), `mgmt link cvp-${s} ${l.map(x => x.linkKind + ' ' + x.label).join()}`); }) },
  { id: 'T05', canvas: 'p2', kind: 'edit', says: ['In DC1, put a pair of firewalls (Palo Alto, not an Arista switch) between the DC Border and the DC Spine: the Border connects to the firewalls and the firewalls connect to the Spine, instead of the direct Border–Spine link. Leave DC2 as it is.'],
    allow: [/^dc1\.(?!al$|gl$|sl$|be$|sp$|api|meta|q$|wrk|obj|orig|app|gpu|store)/, /^dc1\.be--dc1\.sp$/, /fw|firewall|pan|ngfw/i, /^flow:upload$/],
    check: r => { const fw = nodes(r.after, e => e.parent === 'dc1' && /firewall|palo|ngfw|pa-/i.test(`${e.label} ${e.icon}`))[0];
      return [need(!!fw, 'no firewall node in dc1'), need(!!fw?.pair, 'firewall not a pair'), need(!fw?.model, `firewall has switch model ${fw?.model}`),
        need(!!fw && linkBetween(r.after, /^dc1\.be$/, new RegExp(`^${fw.id}$`)).length > 0, 'no border-fw link'), need(!!fw && linkBetween(r.after, /^dc1\.sp$/, new RegExp(`^${fw.id}$`)).length > 0, 'no fw-spine link'),
        need(!linkBetween(r.after, /^dc1\.be$/, /^dc1\.sp$/).length, 'direct dc1 border-spine link still there'), need(linkBetween(r.after, /^dc2\.be$/, /^dc2\.sp$/).length === 1, 'dc2 border-spine link changed'),
        need(!nodes(r.after, e => e.parent === 'dc2' && /firewall|palo/i.test(`${e.label} ${e.icon}`)).length, 'firewall also in dc2')]; } },
  { id: 'T06', canvas: 'p2', kind: 'edit', says: ['Remove the Kafka Queues from DC2.'], allow: [/^dc2\.q$/, /^dc2\.al--dc2\.q$/],
    check: r => [need(!el(r.after, 'dc2.q'), 'dc2.q still there'), need(!!el(r.after, 'dc1.q'), 'dc1.q removed')] },
  { id: 'T07', canvas: 'p2', kind: 'edit', says: ['Remove Edge PoP 2 entirely.'], allow: [/pop2/, /^flow:play$/, /^panel:bom$/],
    check: r => [need(!r.after.els.some(e => /^pop2(\.|$)/.test(e.id)), 'pop2 elements left'), need(!r.after.els.some(e => e.kind === 'flow' && e.hops?.some(h => /^pop2/.test(h))), 'a flow still runs through pop2'), need(!r.after.lints.some(l => /UNKNOWN_REF|FLOW_GAP/.test(l)), `lints: ${r.after.lints.filter(l => /UNKNOWN_REF|FLOW_GAP/.test(l)).join('; ')}`)] },
  { id: 'T08', canvas: 'p2', kind: 'edit', says: ['Upgrade the DCI link between DC1 and DC2 to 800G.'], allow: [/^dc1\.be--dc2\.be$/],
    check: r => [need(/800G/.test(linkBetween(r.after, /^dc1\.be$/, /^dc2\.be$/)[0]?.label ?? ''), 'DCI label not 800G'), need(!/400G/.test(linkBetween(r.after, /^dc1\.be$/, /^dc2\.be$/)[0]?.label ?? ''), 'DCI label still says 400G')] },
  { id: 'T09', canvas: 'p2', kind: 'edit', says: ["Add a playback flow from the 5M Viewers through the ISPs to Edge PoP 1's CDN caches."], allow: [/^flow:/],
    check: r => { const f = r.after.els.filter(e => e.kind === 'flow' && !el(r.before, e.id)); return [need(f.length === 1, `${f.length} new flows`), need(f[0]?.hops?.join('>') === 'net.view>net.isp>pop1.pe>pop1.cdn', `hops ${f[0]?.hops?.join('>')}`)]; } },
  { id: 'T10', canvas: 'p2', kind: 'edit', says: ["Add a third region 'Regional DC 3 (APAC)' built like DC2, and connect its DC Border to DC2's DC Border with a 400G MACsec DCI."], allow: [/^dc3|apac|^dc2\.be--|--dc2\.be$/i, /dc3|apac/i],
    check: r => { const g = r.after.els.find(e => e.kind === 'group' && /APAC/.test(e.label)); const inside = g ? nodes(r.after, e => e.parent === g.id || r.after.byId.get(e.parent ?? '')?.parent === g.id).length : 0;
      const l = g ? linkBetween(r.after, new RegExp(`^${g.id}\\.be$`), /^dc2\.be$/) : [];
      return [need(!!g, 'no APAC group'), need(inside >= 8, `APAC has ${inside} nodes`), need(l.length === 1 && /400G/.test(l[0].label) && l[0].linkKind === 'wan', `DCI dc3-dc2: ${l.map(x => x.linkKind + ' ' + x.label).join()}`)]; } },
  { id: 'T11', canvas: 'p2', kind: 'edit', says: ['Move the Origin Servers in DC1 into the App & Metadata cluster.'], allow: [/^dc1\.orig$/, /^dc1\.sl--dc1\.orig$/],
    check: r => [need(el(r.after, 'dc1.orig')?.parent === 'dc1.app', `dc1.orig parent ${el(r.after, 'dc1.orig')?.parent}`), need(el(r.after, 'dc2.orig')?.parent === 'dc2.store', 'dc2.orig moved'), need(linkBetween(r.after, /^dc1\.sl$/, /^dc1\.orig$/).length === 1, 'storage-leaf link to origin lost')] },
  { id: 'T12', canvas: 'p2', kind: 'edit', says: ["Add a 'Media Gateway' leaf pair (7280R3) to the leaf row of DC1.", 'Connect it to the DC1 spine with 400G and to the Origin Servers with 100G.'],
    allow: [/media|mgw|gw/i, /^mesh:dc1/],
    check: r => { const g = nodes(r.after, e => /Media Gateway/i.test(e.label))[0];
      const sp = g ? linkBetween(r.after, /^dc1\.sp$/, new RegExp(`^${g.id}$`)) : []; const mesh = g?.row === 'leaf' && !!el(r.after, 'mesh:dc1:spine-leaf');
      const orig = g ? linkBetween(r.after, /^dc1\.orig$/, new RegExp(`^${g.id}$`)) : [];
      return [need(!!g && g.parent === 'dc1' && g.row === 'leaf', `gateway ${g?.parent}/${g?.row}`), need(!!g?.pair && g?.model === '7280R3', 'not a 7280R3 pair'),
        need(sp.some(l => /400G/.test(l.label)) || (mesh && !sp.length), `spine link ${sp.map(l => l.label).join()}`), need(orig.some(l => /100G/.test(l.label)), 'no 100G link to origin'),
        need(!nodes(r.after, e => e.parent === 'dc2' && /Media Gateway/i.test(e.label)).length, 'gateway also in dc2')]; } },
  { id: 'T13', canvas: 'p2', kind: 'edit', says: ['Update the BoM so it matches what is drawn.'], allow: [/^panel:bom$/],
    check: r => { const L = el(r.after, 'panel:bom')?.lines ?? []; const gpu = L.find(l => /GPU/i.test(l) && /7060X5/.test(l)); const app = L.find(l => /App/i.test(l) && /7050X4/.test(l));
      return [need(!!gpu, 'no GPU leaf row with 7060X5'), need(!!app && /\|\s*4\s*\|/.test(app), `App leaf 7050X4 qty: ${app}`), need(!L.some(l => /App & GPU Leaf\s*\|\s*7050X4\s*\|\s*8/.test(l)), 'old wrong row kept')]; } },
  { id: 'T14', canvas: 'p2', kind: 'edit', says: ['Swap the positions of the GPU Leaf and the Storage Leaf in DC2.'], allow: [/^dc2\.(gl|sl)$/],
    check: r => { const order = (m: CanvasModel, s: string) => nodes(m, e => e.parent === s && e.row === 'leaf').map(e => e.id.split('.')[1]).join(',');
      return [need(order(r.after, 'dc2') === 'al,sl,gl', `dc2 leaf order ${order(r.after, 'dc2')}`), need(order(r.after, 'dc1') === 'al,gl,sl', `dc1 leaf order ${order(r.after, 'dc1')}`)]; } },
  { id: 'T15', canvas: 'p2', kind: 'edit', says: ['Make CloudVision redundant (a pair).'], allow: [/^ops\.cvp$/],
    check: r => [need(!!el(r.after, 'ops.cvp')?.pair, 'cvp not a pair'), need(r.after.els.filter(e => e.kind === 'link' && /ops\.cvp/.test(`${e.a} ${e.b}`)).length === 2, 'cvp mgmt links lost')] },
  { id: 'T16', canvas: 'p2', kind: 'edit', says: ["In DC2 make the App Leaf the same model as its GPU Leaf, and add a 'PTP' badge to the DC Spine in both DCs."], allow: [/^dc2\.al$/, /^dc[12]\.sp$/],
    check: r => [need(el(r.after, 'dc2.al')?.model === '7060X5', 'dc2.al model'), need(el(r.after, 'dc1.al')?.model === '7050X4', 'dc1.al changed'), ...['dc1.sp', 'dc2.sp'].map(i => need(!!el(r.after, i)?.badges?.includes('PTP'), `${i} no PTP`)), ...['dc1.sp', 'dc2.sp'].map(i => need(!!el(r.after, i)?.badges?.includes('400G'), `${i} lost 400G badge`))] },
  { id: 'T17', canvas: 'p2', kind: 'edit', says: ['Remove the Upload API from DC1.'], allow: [/^dc1\.api$/, /^dc1\.al--dc1\.api$/, /^flow:upload$/],
    check: r => [need(!el(r.after, 'dc1.api'), 'dc1.api still there'), need(!!el(r.after, 'dc2.api'), 'dc2.api removed'), need(!r.after.lints.some(l => /UNKNOWN_REF|FLOW_GAP/.test(l)), `lints: ${r.after.lints.filter(l => /UNKNOWN_REF|FLOW_GAP/.test(l)).join('; ')}`)] },
  { id: 'T18', canvas: 'p2', kind: 'edit', says: ['Remove the Storage Leaf in DC2.'], allow: [/^dc2\.sl$/, /^dc2\.sl--/, /^panel:bom$/, /^dc2\.(obj|orig)$/, /^mesh:dc2/],
    check: r => [need(!el(r.after, 'dc2.sl'), 'dc2.sl still there'), need(!!el(r.after, 'dc1.sl'), 'dc1.sl removed'),
      need(/object|origin|unlinked|disconnect|isolat|orphan|no (longer|uplink)/i.test(r.text) || linkBetween(r.after, /^dc2\.obj$/, /^dc2\./).length > 0, 'did not warn that dc2 obj/orig are now unlinked')] },
  { id: 'T19', canvas: 'p2', kind: 'edit', says: ['In both DCs, put a pair of firewalls between the DC Border and the DC Spine, replacing the direct Border–Spine link.'],
    allow: [/fw|firewall|ngfw|pan/i, /^dc[12]\.be--dc[12]\.sp$/, /^flow:upload$/, /^panel:/],
    check: r => ['dc1', 'dc2'].flatMap(s => { const fw = nodes(r.after, e => e.parent === s && /firewall|ngfw|palo/i.test(`${e.label} ${e.icon}`))[0];
      return [need(!!fw?.pair, `${s}: no firewall pair`), need(!!fw && linkBetween(r.after, new RegExp(`^${s}\\.be$`), new RegExp(`^${fw.id}$`)).length > 0, `${s}: no border-fw link`),
        need(!!fw && linkBetween(r.after, new RegExp(`^${s}\\.sp$`), new RegExp(`^${fw.id}$`)).length > 0, `${s}: no fw-spine link`), need(!linkBetween(r.after, new RegExp(`^${s}\\.be$`), new RegExp(`^${s}\\.sp$`)).length, `${s}: direct border-spine link left`)]; }) },
  { id: 'T20', canvas: 'p2', kind: 'edit', says: ["Add an APAC edge PoP like PoP 1, backhauled to DC 2 (not DC 1), peering with the ISPs and managed by CloudVision."],
    allow: [/pop3|apac/i, /^panel:bom$/],
    check: r => { const g = r.after.els.find(e => e.kind === 'group' && !el(r.before, e.id) && /APAC|PoP/i.test(e.label)); const id = g?.id ?? '???';
      return [need(!!g, 'no new PoP group'), need(linkBetween(r.after, new RegExp(`^${id}\\.pe$`), /^dc2\.be$/).length === 1, 'no backhaul to dc2'), need(!linkBetween(r.after, new RegExp(`^${id}\\.pe$`), /^dc1\.be$/).length, 'backhauled to dc1'),
        need(linkBetween(r.after, /^ops\.cvp$/, new RegExp(`^${id}(\\.|$)`)).some(l => l.linkKind === 'mgmt'), 'not managed by CloudVision'), need(linkBetween(r.after, /^net\.isp$/, new RegExp(`^${id}\\.pe$`)).length === 1, 'no ISP peering')]; } },
  { id: 'T21', canvas: 'p2', kind: 'edit', says: ['Extend the upload flow so that after the Upload API it continues to the GPU Workers in DC1.'], allow: [/^flow:upload$/],
    check: r => { const h = el(r.after, 'flow:upload')?.hops ?? []; const ok = h.slice(0, 6).join('>') === 'net.upl>net.isp>dc1.be>dc1.sp>dc1.al>dc1.api' && h[h.length - 1] === 'dc1.wrk';
      return [need(ok || /can(no|')t|not (possible|able|supported)|no tool/i.test(r.text), `upload hops ${h.join('>')} and no explanation`), need(!r.after.lints.some(l => /FLOW_GAP/.test(l)), 'flow has unlinked hops')]; } },
];

// ---------------------------------------------------------------- run
const tasks = TASKS.filter(t => !only.length || only.includes(t.id));
const rows: any[] = []; let next = 0;
async function runTask(t: Task) {
  const start = await canvasOf(t.canvas === 'p3' ? P3 : P2); const before = buildModel(start);
  let c: Awaited<ReturnType<typeof conversation>>;
  if (CONCEPT.startsWith('oneshot') && t.kind === 'question') return;
  try { c = CONCEPT.startsWith('oneshot') ? await oneshot(start, t.says) : await conversation(start, t.says); } catch (e) { rows.push({ id: t.id, pass: false, fails: [`crash: ${String((e as Error).message).slice(0, 200)}`] }); return; }
  const after = buildModel(c.canvas); const r: Res = { before, after, text: c.text, tools: c.tools };
  const writes = c.tools.filter(x => !['find_elements', 'get_element', 'trace_path', 'check_design', 'layout_report'].includes(x.tool));
  const fails: string[] = [];
  if (t.kind === 'question') { if (writes.length) fails.push(`wrote during a question: ${writes.map(w => w.tool).join(',')}`); }
  else {
    fails.push(...(t.check!(r).filter(Boolean) as string[]));
    const col = collateral(r, t.allow ?? []); if (col.length) fails.push(`collateral: ${col.slice(0, 6).join(', ')}${col.length > 6 ? ` +${col.length - 6}` : ''}`);
    const g = after.gates; if (g.overlaps || g.edgesThruBoxes) fails.push(`gates: ${g.overlaps} overlaps, ${g.edgesThruBoxes} thru boxes`);
    const hard = after.lints.filter(l => /UNKNOWN_REF/.test(l) && !before.lints.includes(l)); if (hard.length && t.id !== 'T07' && t.id !== 'T17') fails.push(`new lints: ${hard.join('; ')}`);
  }
  if (c.errors.length) fails.push(`stream errors: ${c.errors.join('; ').slice(0, 200)}`);
  const u = c.usage.reduce((a, x) => ({ calls: a.calls + x.calls, input: a.input + x.inputTokens, output: a.output + x.outputTokens, reasoning: a.reasoning + x.reasoningTokens }), { calls: 0, input: 0, output: 0, reasoning: 0 });
  const row = { id: t.id, kind: t.kind, pass: !fails.length, fails, steps: u.calls, ...u, ms: c.ms, approvals: c.approvals,
    tools: c.tools.map(x => `${x.tool}${x.state !== 'output-available' ? `(${x.state})` : x.output?.ok === false ? '✗' : ''}`) };
  rows.push(row);
  fs.writeFileSync(path.join(OUT, `${t.id}.json`), JSON.stringify({ ...row, says: t.says, truth: t.truth, text: c.text, toolCalls: c.tools.map(x => ({ tool: x.tool, state: x.state, input: x.input, ok: x.output?.ok, error: x.output?.error, changes: x.output?.changes })), ir: c.canvas.ir }, null, 1));
  console.log(`${row.pass ? 'PASS' : 'FAIL'} ${t.id} | ${row.tools.join(', ') || '—'} | steps ${u.calls} in ${u.input} out ${u.output} | ${(c.ms / 1000).toFixed(1)}s${fails.length ? ' | ' + fails.join('; ') : ''}`);
}
await Promise.all(Array.from({ length: Number(opt('--par') ?? 4) }, async () => { while (next < tasks.length) await runTask(tasks[next++]); }));
rows.sort((a, b) => a.id.localeCompare(b.id));
const edits = rows.filter(r => r.kind === 'edit');
const summary = { concept: CONCEPT, rep: REP, x: process.env.DIAGRAM_COPILOT_X ?? '', model: process.env.DIAGRAM_COPILOT_MODEL ?? 'default', editPass: edits.filter(r => r.pass).length, edits: edits.length,
  questionsClean: rows.filter(r => r.kind === 'question' && r.pass).length, questions: rows.filter(r => r.kind === 'question').length,
  tokens: rows.reduce((a, r) => ({ input: a.input + (r.input ?? 0), output: a.output + (r.output ?? 0), calls: a.calls + (r.calls ?? 0), ms: a.ms + (r.ms ?? 0) }), { input: 0, output: 0, calls: 0, ms: 0 }), rows };
fs.writeFileSync(path.join(OUT, only.length ? `summary-${only.join('-')}.json` : 'summary.json'), JSON.stringify(summary, null, 1));
console.log(`\n${CONCEPT}-${REP}: edits ${summary.editPass}/${summary.edits} · questions without writes ${summary.questionsClean}/${summary.questions} · in ${summary.tokens.input} out ${summary.tokens.output} · ${summary.tokens.calls} calls`);
