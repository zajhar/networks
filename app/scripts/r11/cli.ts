// Round 11 CLI for LLM arms (a Claude subagent drives it). Code makes room by sweep; the LLM may only polish.
//   single show <case> | single apply <case> <rep> '<json>' | single keep <case> <rep>          (H1 on r10 cases)
//   series next|show|keep <S> <arm> <rep> | series apply <S> <arm> <rep> '<json>'               arm: h1 | h3 | fend
//     h1 = guarded polish after every step; h3 = guarded polish only when the canvas grew > 1.25x since the last
//     polish or got wider than 3:1; fend = sweep every step, then ONE free full re-layout at the end (gates only).
import fs from 'node:fs';
import { CASES } from '../r10/cases';
import { SERIES } from './series';
import { ROOT, applyStep, applyMoves, canvasText, churn, fixDoc, guard, load, linkStats } from './lib';
import { gatesOf, boxesOf } from '../../src/copilot/geometry';
const [scope, cmd, id, a3, a4, a5] = process.argv.slice(2);
const parse = (j: string) => { try { const m = JSON.parse(j).moves; if (Array.isArray(m)) return m; } catch {} console.log('ERROR: json must be {"moves":[{"id":"...","x":0,"y":0}]} (x,y relative to the parent; optional w,h for groups)'); process.exit(1); };
const created = (fix: any, doc: any) => { const s = new Set(fix.nodes.map((n: any) => n.id)); return doc.nodes.filter((n: any) => !s.has(n.id)).map((n: any) => n.id); };
const POLISH = `YOUR JOB: polish this code result. You may move / resize anything to make it cleaner: close wasted gaps, shrink oversized groups, align boxes, shorten or untangle links. HARD LIMITS (code checks them and rejects the change): every box keeps its row and its left-right order among its siblings; group edges that are aligned stay aligned; the canvas must not grow; no overlaps; the user's requests must stay satisfied (new things stay where asked). If it already looks good, apply {"moves":[]}. At most 3 apply attempts; after 3 rejections use "keep".`;
const FULL = `YOUR JOB: the user made all the edits above; code made room each time. Now re-lay out the canvas as you think best (you may move / resize anything, also between rows), keeping it recognisable for the user and keeping each request satisfied. Code accepts any result with no overlaps and no child outside its group. At most 3 apply attempts.`;
const RULES = `GEOMETRY: React Flow, y grows downward; pos is relative to the parent, abs is absolute. Siblings need >= 24 px gap (40 px between groups looks best); children stay inside their group (header 52 px, side padding 24, bottom 24); containers grow automatically to fit children (they never shrink by themselves: give w,h to shrink a group); links are re-routed by code.`;
const area = (d: any) => { const m = linkStats(d); return m.W * m.H; };
if (scope === 'single') {
  const c = CASES.find(x => x.id === id)!; const base = load(`${ROOT}/docs/sweep-${c.id}.json`);
  if (cmd === 'show') { console.log(`USER REQUEST: ${c.say}\nCode applied it where asked and made room (sweep).\n\n${POLISH}\n${RULES}\n\nCANVAS:\n${canvasText(base, created(fixDoc(c.fix), base))}\n\nAnswer: npx tsx scripts/r11/cli.ts single apply ${c.id} <rep> '{"moves":[...]}'`); process.exit(0); }
  const out = `${ROOT}/docs/h1${a3}-${c.id}.json`;
  if (cmd === 'keep') { fs.writeFileSync(out, JSON.stringify(base)); fs.appendFileSync(`${ROOT}/llm-log.jsonl`, JSON.stringify({ tag: `h1${a3}-${c.id}`, kept: true }) + '\n'); console.log('KEPT the code result'); process.exit(0); }
  const { doc, errs } = applyMoves(base, parse(a4)); if (errs.length) { console.log('REJECTED:', errs.join('; ')); process.exit(0); }
  const why = guard(base, doc, [c.check]); fs.appendFileSync(`${ROOT}/llm-log.jsonl`, JSON.stringify({ tag: `h1${a3}-${c.id}`, moves: parse(a4).length, ok: !why.length, why }) + '\n');
  if (why.length) { console.log('REJECTED (nothing saved):\n- ' + why.join('\n- ')); process.exit(0); }
  fs.writeFileSync(out, JSON.stringify(doc)); const m0 = linkStats(base), m1 = linkStats(doc);
  console.log(`ACCEPTED and saved. size ${m0.W}x${m0.H} -> ${m1.W}x${m1.H}, crossings ${m0.cross} -> ${m1.cross}, link length ${m0.linkLen} -> ${m1.linkLen}`); process.exit(0);
}
// ---- series
const S = SERIES.find(x => x.id === id)!; const arm = a3, rep = a4; if (!S || !['h1', 'h3', 'fend'].includes(arm)) { console.log('usage: series next|show|apply|keep <S1|S2> <h1|h3|fend> <rep> [json]'); process.exit(1); }
const sf = `${ROOT}/state/${arm}${rep}-${S.id}.json`;
const st: any = fs.existsSync(sf) ? load(sf) : { i: 0, doc: fixDoc(S.fix), base: fixDoc(S.fix), pending: false, hist: [], tries: 0 };
const save = () => { fs.writeFileSync(sf, JSON.stringify(st)); fs.writeFileSync(`${ROOT}/docs/${arm}${rep}-${S.id}.json`, JSON.stringify(st.doc)); };
const done = () => st.i >= S.steps.length;
const checks = () => S.steps.slice(0, st.i).map(s => s.check);
if (cmd === 'next') {
  if (st.pending) { console.log('A polish is pending: run "show", then "apply" or "keep".'); process.exit(0); }
  if (done()) { console.log('SERIES DONE. Nothing left.'); process.exit(0); }
  const step = S.steps[st.i]; const prev = st.doc; const r = await applyStep(st.doc, step, 'sweep'); st.doc = r.doc; st.i++;
  st.hist.push({ step: step.id, kind: 'edit', ...churn(prev, st.doc), res: r.res });
  const grown = area(st.doc) / area(st.base); const asp = linkStats(st.doc).aspect;
  st.pending = arm === 'h1' || (arm === 'h3' && (grown > 1.25 || asp > 3)) || (arm === 'fend' && done());
  save();
  console.log(`STEP ${step.id} applied by code: "${step.say}" -> ${r.res.join(', ')}. Canvas ${Math.round(grown * 100)}% of the size at the last polish, aspect ${asp}.`);
  console.log(st.pending ? `POLISH NOW: run  npx tsx scripts/r11/cli.ts series show ${S.id} ${arm} ${rep}` : done() ? 'SERIES DONE.' : `No polish needed. Run next again.`);
  process.exit(0);
}
if (!st.pending) { console.log('No polish pending: run "next".'); process.exit(0); }
if (cmd === 'show') {
  console.log(`USER REQUESTS SO FAR (in order):\n${S.steps.slice(0, st.i).map(s => `- ${s.say}`).join('\n')}\n\n${arm === 'fend' ? FULL : POLISH}\n${RULES}\n\nCANVAS:\n${canvasText(st.doc, created(fixDoc(S.fix), st.doc))}\n\nAnswer: npx tsx scripts/r11/cli.ts series apply ${S.id} ${arm} ${rep} '{"moves":[...]}'   (or: series keep ${S.id} ${arm} ${rep})`); process.exit(0);
}
const finish = (doc: any, kind: string) => { st.hist.push({ step: S.steps[st.i - 1].id, kind, ...churn(st.doc, doc) }); st.doc = doc; st.base = doc; st.pending = false; st.tries = 0; save(); };
if (cmd === 'keep') { st.hist.push({ step: S.steps[st.i - 1].id, kind: 'keep', mean: 0, movedPct: 0 }); st.pending = false; st.tries = 0; st.base = st.doc; save(); console.log(`KEPT. ${done() ? 'SERIES DONE.' : 'Run next.'}`); process.exit(0); }
if (cmd === 'apply') {
  const moves = parse(a5); const { doc, errs } = applyMoves(st.doc, moves); st.tries++;
  let why = errs; if (!why.length) { if (arm === 'fend') { const g = gatesOf(doc); why = [...(g.overlaps ? [`${g.overlaps} overlapping boxes`] : []), ...(g.outOfParent ? [`${g.outOfParent} children outside their group`] : [])]; } else why = guard(st.doc, doc, checks()); }
  fs.appendFileSync(`${ROOT}/llm-log.jsonl`, JSON.stringify({ tag: `${arm}${rep}-${S.id}`, step: st.i, moves: moves.length, ok: !why.length, why }) + '\n');
  if (why.length) { save(); console.log(`REJECTED (attempt ${st.tries}/3, nothing saved):\n- ${why.join('\n- ')}${st.tries >= 3 ? '\nNo attempts left: run keep.' : ''}`); process.exit(0); }
  const m0 = linkStats(st.doc), m1 = linkStats(doc); finish(doc, 'polish');
  console.log(`ACCEPTED. size ${m0.W}x${m0.H} -> ${m1.W}x${m1.H}, crossings ${m0.cross} -> ${m1.cross}, link length ${m0.linkLen} -> ${m1.linkLen}. ${done() ? 'SERIES DONE.' : 'Run next.'}`);
}
