// LLM-as-layout-engine harness (experiment r4). Semantics come from the tier-rails compile; only GEOMETRY changes.
// Usage (cwd = app/):
//   npx tsx scripts/llm-engine.ts export <irFile> <case>          -> runs/r4/eng/<case>/{doc,elements,engine-layout,aux}.json
//   npx tsx scripts/llm-engine.ts apply  <case> <layoutFile> <outName>  -> public/out/<outName>.json + screens/<outName>.png
//   npx tsx scripts/llm-engine.ts check  <outName>                 -> one-line JSON geometry metrics
//   npx tsx scripts/llm-engine.ts route  <case> <deltaFile> <outName> [--no-shot]
//        DELTA in LAYOUT format ({"items":{id:{x?,y?,w?,h?}}}, only changed items) merged onto engine-layout.json; a moved
//        container drags its unlisted descendants by the same offset. The tier-rails engine then re-routes everything
//        (links, mesh fans/bus, flows, labels) on the new positions -> public/out/<outName>.json + screens + check line.
//   npx tsx scripts/llm-engine.ts feedback <case> <png|text|thumb|schema|all> -> runs/r5/fb/<case>/  (see r5-feedback.ts)
//   npx tsx scripts/llm-engine.ts sizes [case...]                   -> payload table of runs/r5/fb
import fs from 'node:fs'; import path from 'node:path'; import { execSync } from 'node:child_process';
import { compile } from '../src/concepts/tier-rails/index';
import { parse } from '../src/concepts/tier-rails/parse';
import { layout } from '../src/concepts/tier-rails/layout';

const ROOT = path.resolve('..');
const caseDir = (c: string) => path.join(ROOT, 'runs/r4/eng', c);
const rd = (f: string) => JSON.parse(fs.readFileSync(f, 'utf8'));
const KINDOP: Record<string, string> = { '--': 'physical', '==': 'lag', '~~': 'overlay', '..': 'mgmt', '>>': 'replication', '-w-': 'wan', '-p-': 'peering' };
const PSEUDO_W = new Set([4, 1.5, 8]); // bus rail, bus drops, bundle (see tier-rails index.ts mesh section)
type Box = { x: number; y: number; w: number; h: number };
type Item = { x: number; y: number; w?: number; h?: number };

// ---- sizes (same estimates as the engine)
const NW = 400;
function noteH(d: any, nw = NW) {
  const per = Math.floor((nw - 40) / 5.9); let h = 26 + 24;
  for (const l of d.lines ?? []) h += Math.ceil(Math.max(1, l.length) / per) * 15 + 4;
  if (d.table) { const cw = (nw - 24) / d.table.columns.length; const cpl = Math.max(4, Math.floor((cw - 8) / 5.6));
    h += 22; for (const r of d.table.rows) h += Math.max(...r.map((c: string) => Math.ceil(Math.max(1, c.length) / cpl))) * 14 + 8; }
  return Math.ceil(h / 8) * 8 + 8;
}
const TXT: Record<string, [number, number]> = { sm: [11, 0.66], md: [14, 0.55], lg: [20, 0.58], xl: [28, 0.58] };
const textSize = (d: any) => { const [px, k] = TXT[d.size ?? 'md']; return { w: Math.ceil(d.text.length * px * k), h: Math.ceil(px * 1.35) }; };
function nodeSize(n: any): { w: number; h: number } {
  if (n.type === 'group') return { w: n.width, h: n.height };
  if (n.type === 'device') return { w: n.data.width ?? 150, h: n.data.height ?? 64 };
  if (n.type === 'note') return { w: n.width ?? 320, h: noteH(n.data, n.width ?? 320) };
  return textSize(n.data);
}
function absMap(doc: any) {
  const byId = new Map<string, any>(doc.nodes.map((n: any) => [n.id, n]));
  const memo = new Map<string, Box>();
  const abs = (id: string): Box => {
    if (memo.has(id)) return memo.get(id)!;
    const n = byId.get(id)!; const p = n.parentId ? abs(n.parentId) : { x: 0, y: 0 }; const s = nodeSize(n);
    const b = { x: p.x + n.position.x, y: p.y + n.position.y, w: s.w, h: s.h }; memo.set(id, b); return b;
  };
  for (const n of doc.nodes) abs(n.id);
  return { byId, abs: memo };
}
const sortParents = (nodes: any[]) => {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const depth = (n: any): number => n.parentId && byId.has(n.parentId) ? 1 + depth(byId.get(n.parentId)) : 0;
  return nodes.sort((a, b) => depth(a) - depth(b));
};

// ================= export
async function cmdExport(irFile: string, cs: string) {
  const txt = fs.readFileSync(irFile, 'utf8');
  const doc = await compile(txt); sortParents(doc.nodes);
  const ir = parse(txt); const L = layout(ir);
  const dir = caseDir(cs); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'doc.json'), JSON.stringify(doc));
  fs.writeFileSync(path.join(dir, 'ir.txt'), txt); // `route` recompiles from this
  const { byId, abs } = absMap(doc);
  const tierLabel = new Map(ir.tiers.map(t => [t.id, t.label]));
  const tierOrder = [...L.tierIdx.entries()].sort((a, b) => a[1] - b[1]).map(([t]) => t);
  const gid = (id: string) => L.devs.has(id) ? `${id}~grp` : id;

  // containers
  const kids = new Map<string, string[]>();
  for (const n of doc.nodes as any[]) if (n.parentId) { if (!kids.has(n.parentId)) kids.set(n.parentId, []); kids.get(n.parentId)!.push(n.id); }
  const containers: any[] = [];
  for (const s of L.sites) containers.push({ id: s.def.id, label: s.def.label, kind: s.def.kind ?? 'site', parent: null, tiers: s.rows.map(r => r.tier), children: kids.get(s.def.id) ?? [] });
  for (const c of L.cells.values()) if (c.kind === 'grp') containers.push({ id: gid(c.id), label: c.item.label, kind: 'cluster', parent: c.site, children: kids.get(gid(c.id)) ?? [] });
  const nodes = (doc.nodes as any[]).filter(n => n.type === 'device').map(n => ({ id: n.id, label: n.data.label, parent: n.parentId, tier: L.devs.get(n.id)?.tier, w: n.data.width ?? 150, h: n.data.height ?? 64 }));
  const panels = (doc.nodes as any[]).filter(n => n.type === 'note').map(n => ({ id: n.id, title: n.data.title, w: n.width ?? NW, h: noteH(n.data, n.width ?? NW) }));
  const tn = byId.get('title'), sn = byId.get('subtitle');
  const ts = textSize(tn.data), ss = sn ? textSize(sn.data) : { w: 0, h: 0 };
  const title = { id: 'title', text: tn.data.text, w: Math.max(ts.w, ss.w), h: sn ? 48 + ss.h : ts.h, note: sn ? 'subtitle is drawn inside this box' : undefined };

  // logical edges: engine edges minus bus/bundle pseudo-edges, plus the logical mesh links those replaced
  const edges: any[] = [];
  for (const e of doc.edges as any[]) if (e.data?.kind !== 'flow' && !PSEUDO_W.has(e.data?.width)) edges.push({ id: e.id, source: e.source, target: e.target, kind: e.data.kind, label: e.data.label });
  const pseudoPairs = new Set((doc.edges as any[]).filter(e => e.data?.width === 4 || e.data?.width === 8).map(e => `${e.source}|${e.target}`));
  for (const m of ir.meshes) {
    const sid = m.ta.includes('.') ? m.ta.split('.')[0] : m.scope; const sl = L.sites.find(s => s.def.id === sid);
    const ta = m.ta.split('.').pop()!, tb = m.tb.split('.').pop()!;
    const ra = sl?.rows.find(r => r.tier === ta), rb = sl?.rows.find(r => r.tier === tb); if (!sl || !ra || !rb) continue;
    const memA = ra.cells.filter(c => c.kind !== 'grp').flatMap(c => c.devs.map(d => d.dev.id));
    const memB = rb.cells.filter(c => c.kind !== 'grp').flatMap(c => c.devs.map(d => d.dev.id));
    const [top, bot] = (L.tierIdx.get(ta)! <= L.tierIdx.get(tb)!) ? [memA, memB] : [memB, memA];
    if (!top.length || !bot.length || !pseudoPairs.has(`${top[0]}|${bot[0]}`)) continue; // drawn as fan: already in edges
    const kind = KINDOP[m.op]; const n = top.length * bot.length;
    if (n <= 16) { let k = 0; for (const t of top) for (const b of bot) edges.push({ id: `m${m.line}${sid}-${k}`, source: t, target: b, kind, label: k++ === 0 ? m.label : undefined, mesh: true }); }
    else edges.push({ id: `m${m.line}${sid}`, source: top[0], target: bot[0], kind, label: `full mesh ${top.length}x${bot.length}${m.label ? ' · ' + m.label : ''}`, mesh: 'collapsed' });
  }
  // flows: hops = engine's actual step endpoints (one numbered step per consecutive hop pair)
  const flowSteps = new Map<string, Map<number, any[]>>();
  for (const e of doc.edges as any[]) { const mm = /^flow-(.+)-(\d+)-(\d+)$/.exec(e.id); if (!mm || e.data?.kind !== 'flow') continue;
    if (!flowSteps.has(mm[1])) flowSteps.set(mm[1], new Map()); const fs_ = flowSteps.get(mm[1])!; const i = +mm[2]; if (!fs_.has(i)) fs_.set(i, []); fs_.get(i)!.push({ k: +mm[3], e }); }
  const flows: any[] = []; const flowAux: any[] = [];
  for (const f of ir.flows) {
    const st = flowSteps.get(f.id); if (!st) continue;
    const steps = [...st.entries()].sort((a, b) => a[0] - b[0]).map(([, es]) => es.sort((a: any, b: any) => a.k - b.k));
    const hops = [steps[0][0].e.source, ...steps.map(es => es[es.length - 1].e.target)];
    for (let i = 1; i < steps.length; i++) if (steps[i][0].e.source !== hops[i]) hops[i] = steps[i][0].e.source; // continuity: next step's start
    flows.push({ id: f.id, label: f.label, hops });
    flowAux.push({ id: f.id, tone: steps[0][0].e.data.tone, markerEnd: steps[0][0].e.markerEnd });
  }
  const tiers: Record<string, string> = {}; for (const t of tierOrder) tiers[t] = tierLabel.get(t) ?? t;
  const all = [...abs.values()]; const bx = Math.min(...all.map(b => b.x)), by = Math.min(...all.map(b => b.y));
  const area = (Math.max(...all.map(b => b.x + b.w)) - bx) * (Math.max(...all.map(b => b.y + b.h)) - by);
  const W = Math.round(Math.sqrt(area * 1.6) / 100) * 100;
  const elements = {
    canvas: { aspect: '16:10', approxW: W, approxH: Math.round(W / 1.6 / 100) * 100, units: 'px, absolute, top-left origin' },
    tiers, // tier order top->bottom with display names (hint)
    title, containers, nodes, panels,
    edges: edges.map(e => Object.fromEntries(Object.entries(e).filter(([, v]) => v !== undefined))),
    flows,
  };
  const line = (o: any) => JSON.stringify(o);
  const out = '{\n' + Object.entries(elements).map(([k, v]) => Array.isArray(v) ? `"${k}":[\n${v.map(line).join(',\n')}\n]` : `"${k}":${line(v)}`).join(',\n') + '\n}\n';
  fs.writeFileSync(path.join(dir, 'elements.json'), out);
  // aux (not for the LLM): flow tones, site macro rows, tier labels
  const tierNodes = (doc.nodes as any[]).filter(n => /^tier-\d+-/.test(n.id)).map(n => ({ id: n.id, row: +n.id.split('-')[1], tier: n.id.split('-').slice(2).join('-') }));
  fs.writeFileSync(path.join(dir, 'aux.json'), JSON.stringify({ flows: flowAux, siteRow: Object.fromEntries(L.sites.map(s => [s.def.id, s.def.row])), tierNodes }, null, 1));
  // engine layout (absolute)
  const items: Record<string, Item> = {};
  for (const c of containers) { const b = abs.get(c.id)!; items[c.id] = { x: b.x, y: b.y, w: b.w, h: b.h }; }
  for (const n of nodes) { const b = abs.get(n.id)!; items[n.id] = { x: b.x, y: b.y }; }
  for (const p of panels) { const b = abs.get(p.id)!; items[p.id] = { x: b.x, y: b.y }; }
  const tb = abs.get('title')!; items.title = { x: tb.x, y: tb.y };
  fs.writeFileSync(path.join(dir, 'engine-layout.json'), JSON.stringify({ items }, null, 0).replace(/\},"/g, '},\n"'));
  console.log(`export ${cs}: elements.json ${out.length} chars | ${containers.length} containers, ${nodes.length} nodes, ${panels.length} panels, ${elements.edges.length} edges, ${flows.length} flows`);
}

// ================= apply
function cmdApply(cs: string, layoutFile: string, outName: string, noShot = false) {
  const dir = caseDir(cs);
  const doc = rd(path.join(dir, 'doc.json')); const el = rd(path.join(dir, 'elements.json')); const aux = rd(path.join(dir, 'aux.json'));
  const lay = rd(layoutFile); const items: Record<string, Item> = lay.items ?? {}; const lEdges: Record<string, { points: number[][] }> = lay.edges ?? {};
  const { byId } = absMap(doc);
  const A = new Map<string, Box>(); const report: string[] = []; const missing: string[] = [];
  const num = (v: any) => typeof v === 'number' && isFinite(v);
  const ok = (id: string, needWH: boolean) => { const it = items[id]; return it && num(it.x) && num(it.y) && (!needWH || (num(it.w) && num(it.h) && it.w! > 0 && it.h! > 0)); };
  // given items
  const contIds = el.containers.map((c: any) => c.id);
  for (const c of el.containers) if (ok(c.id, true)) { const it = items[c.id]; A.set(c.id, { x: it.x, y: it.y, w: it.w!, h: it.h! }); }
  for (const n of el.nodes) if (ok(n.id, false)) A.set(n.id, { x: items[n.id].x, y: items[n.id].y, w: n.w, h: n.h });
  for (const p of el.panels) if (ok(p.id, false)) A.set(p.id, { x: items[p.id].x, y: items[p.id].y, w: p.w, h: p.h });
  if (ok('title', false)) A.set('title', { x: items.title.x, y: items.title.y, w: el.title.w, h: el.title.h });
  // fallbacks
  const bbox = () => { const bs = [...A.values()]; if (!bs.length) return { x: 0, y: 0, w: 0, h: 0 };
    const x = Math.min(...bs.map(b => b.x)), y = Math.min(...bs.map(b => b.y)); return { x, y, w: Math.max(...bs.map(b => b.x + b.w)) - x, h: Math.max(...bs.map(b => b.y + b.h)) - y }; };
  const descBoxes = (id: string): Box[] => { const c = el.containers.find((x: any) => x.id === id); return c ? c.children.flatMap((k: string) => [...(A.has(k) ? [A.get(k)!] : []), ...descBoxes(k)]) : []; };
  for (const c of [...el.containers].reverse()) if (!A.has(c.id)) { // inner first: wrap given descendants
    missing.push(c.id); const ds = descBoxes(c.id);
    if (ds.length) { const x = Math.min(...ds.map(b => b.x)) - 32, y = Math.min(...ds.map(b => b.y)) - 56; A.set(c.id, { x, y, w: Math.max(...ds.map(b => b.x + b.w)) + 32 - x, h: Math.max(...ds.map(b => b.y + b.h)) + 32 - y }); }
  }
  for (const c of el.containers) if (!A.has(c.id)) { const n = byId.get(c.id); const b = bbox(); const pa = c.parent ? A.get(c.parent) : undefined;
    A.set(c.id, pa ? { x: pa.x + 24, y: pa.y + pa.h - n.height - 24, w: n.width, h: n.height } : { x: b.x + b.w + 80, y: b.y, w: n.width, h: n.height }); }
  const slot = new Map<string, number>();
  for (const n of el.nodes) if (!A.has(n.id)) { missing.push(n.id); const pa = A.get(n.parent)!; const k = slot.get(n.parent) ?? 0; slot.set(n.parent, k + 1);
    A.set(n.id, { x: pa.x + 24 + k * (n.w + 24), y: pa.y + pa.h - n.h - 24, w: n.w, h: n.h }); }
  { let b = bbox(); let py = b.y; for (const p of el.panels) if (!A.has(p.id)) { missing.push(p.id); A.set(p.id, { x: b.x + b.w + 80, y: py, w: p.w, h: p.h }); py += p.h + 16; } }
  if (!A.has('title')) { missing.push('title'); const b = bbox(); A.set('title', { x: b.x, y: b.y - el.title.h - 48, w: el.title.w, h: el.title.h }); }
  if (missing.length) report.push(`MISSING (fallback placed): ${missing.join(', ')}`);
  const unknown = Object.keys(items).filter(k => !A.has(k)); if (unknown.length) report.push(`UNKNOWN ids ignored: ${unknown.join(', ')}`);

  // emit nodes: same data, new geometry
  const nodes: any[] = [];
  for (const n0 of doc.nodes) {
    const n = structuredClone(n0);
    if (/^tier-\d+-/.test(n.id)) continue; // placed below
    if (n.id === 'subtitle') { const t = A.get('title')!; n.position = { x: t.x, y: t.y + 48 }; nodes.push(n); continue; }
    const b = A.get(n.id); if (!b) { report.push(`node ${n.id} has no box`); nodes.push(n); continue; }
    const p = n.parentId ? A.get(n.parentId)! : { x: 0, y: 0 };
    n.position = { x: Math.round(b.x - p.x), y: Math.round(b.y - p.y) };
    if (contIds.includes(n.id)) { n.width = Math.round(b.w); n.height = Math.round(b.h); }
    nodes.push(n);
  }
  // tier labels: only where that tier is a real rail (devices of the tier in that macro row share a y within 24px)
  const tierOf = new Map(el.nodes.map((n: any) => [n.id, n.tier]));
  const siteOf = (id: string): string => { const n = byId.get(id); return n.parentId ? siteOf(n.parentId) : id; };
  const dropped: string[] = [];
  for (const t of aux.tierNodes) {
    const tn = byId.get(t.id);
    const ds = el.nodes.filter((n: any) => n.tier === t.tier && aux.siteRow[siteOf(n.id)] === t.row).map((n: any) => A.get(n.id)!);
    if (!ds.length) continue;
    const cys = ds.map((b: Box) => b.y + b.h / 2);
    if (Math.max(...cys) - Math.min(...cys) > 24) { dropped.push(t.id); continue; }
    const sites = [...new Set(el.nodes.filter((n: any) => n.tier === t.tier && aux.siteRow[siteOf(n.id)] === t.row).map((n: any) => siteOf(n.id)))] as string[];
    const left = Math.min(...sites.map(s => A.get(s)!.x));
    nodes.push({ ...structuredClone(tn), position: { x: Math.round(left - 24 - Math.ceil(tn.data.text.length * 7.4)), y: Math.round(cys.reduce((a: number, b: number) => a + b, 0) / cys.length - 8) } });
  }
  if (dropped.length) report.push(`tier labels omitted (tier not on one rail): ${dropped.join(', ')}`);
  void tierOf;
  sortParents(nodes);

  // edges: logical links + flow steps; no engine routing
  const docE = new Map<string, any>(doc.edges.map((e: any) => [e.id, e]));
  const pts = (id: string) => { const p = lEdges[id]?.points; return Array.isArray(p) && p.length >= 2 ? p.map(([x, y]) => ({ x, y })) : undefined; };
  const edges: any[] = [];
  for (const e of el.edges) {
    const o = docE.get(e.id);
    edges.push({ id: e.id, source: e.source, target: e.target, type: 'link', zIndex: o?.zIndex ?? 1,
      data: { kind: e.kind, label: e.label, width: o?.data?.width ?? (e.mesh === 'collapsed' ? 4 : e.mesh ? 1.25 : undefined), tone: o?.data?.tone, points: pts(e.id) } });
  }
  for (const f of el.flows) {
    const fa = aux.flows.find((x: any) => x.id === f.id);
    for (let i = 0; i + 1 < f.hops.length; i++) {
      const id = `flow-${f.id}-s${i + 1}`;
      edges.push({ id, source: f.hops[i], target: f.hops[i + 1], type: 'link', zIndex: 5, markerEnd: fa?.markerEnd,
        data: { kind: 'flow', tone: fa?.tone, step: i + 1, arrow: true, points: pts(id) } });
    }
  }
  const out = { ...doc, meta: { ...doc.meta, concept: 'llm-engine', notes: [`layout: ${path.relative(ROOT, layoutFile)}`, ...report].join('\n') }, nodes, edges };
  fs.writeFileSync(`public/out/${outName}.json`, JSON.stringify(out, null, 1));
  const idxPath = 'public/out/index.json'; const idx = fs.existsSync(idxPath) ? rd(idxPath) : [];
  fs.writeFileSync(idxPath, JSON.stringify([...idx.filter((e: any) => e.name !== outName), { name: outName, concept: 'llm-engine', title: doc.meta?.title ?? outName }].sort((a: any, b: any) => a.name.localeCompare(b.name)), null, 1));
  console.log(`apply ${cs} -> ${outName}: ${nodes.length} nodes, ${edges.length} edges${report.length ? '\n  ' + report.join('\n  ') : ''}`);
  if (!noShot) execSync(`npx tsx scripts/shot.ts ${outName}`, { stdio: 'inherit' });
}

// ================= route (LLM moves -> engine routes)
const irFor = (cs: string) => { const p = path.join(caseDir(cs), 'ir.txt'); return fs.existsSync(p) ? p : path.join(ROOT, 'runs/r3/out', `A-dsl3-${cs}.txt`); };
export function mergeDelta(cs: string, delta: any) {
  const base: Record<string, Item> = rd(path.join(caseDir(cs), 'engine-layout.json')).items; const el = rd(path.join(caseDir(cs), 'elements.json'));
  const D: Record<string, Partial<Item>> = delta?.items ?? {};
  const kids = new Map<string, string[]>(el.containers.map((c: any) => [c.id, c.children]));
  const out: Record<string, Item> = structuredClone(base); const unknown: string[] = [];
  const drag = (id: string, dx: number, dy: number) => { for (const k of kids.get(id) ?? []) { if (D[k]) continue; out[k].x += dx; out[k].y += dy; drag(k, dx, dy); } };
  for (const [id, it] of Object.entries(D)) {
    if (!base[id]) { unknown.push(id); continue; }
    const n = { ...out[id] }; for (const k of ['x', 'y', 'w', 'h'] as const) if (typeof it[k] === 'number' && isFinite(it[k]!)) (n as any)[k] = Math.round(it[k]!);
    const dx = n.x - base[id].x, dy = n.y - base[id].y; out[id] = n;
    if ((dx || dy) && kids.has(id)) drag(id, dx, dy);
  }
  return { items: out, unknown };
}
async function cmdRoute(cs: string, deltaFile: string, outName: string, noShot = false) {
  const delta = rd(deltaFile); const { items, unknown } = mergeDelta(cs, delta);
  const doc = await compile(fs.readFileSync(irFor(cs), 'utf8'), { override: items }); sortParents(doc.nodes);
  const nd = Object.keys(delta?.items ?? {}).length;
  doc.meta = { ...doc.meta, notes: [`route: delta ${path.relative(ROOT, deltaFile)} (${nd} items)${unknown.length ? ' UNKNOWN ids ignored: ' + unknown.join(', ') : ''}`, doc.meta?.notes].filter(Boolean).join('\n') };
  fs.writeFileSync(`public/out/${outName}.json`, JSON.stringify(doc, null, 1));
  const idxPath = 'public/out/index.json'; const idx = fs.existsSync(idxPath) ? rd(idxPath) : [];
  fs.writeFileSync(idxPath, JSON.stringify([...idx.filter((e: any) => e.name !== outName), { name: outName, concept: 'tier-rails+override', title: doc.meta?.title ?? outName }].sort((a: any, b: any) => a.name.localeCompare(b.name)), null, 1));
  const ov = (doc.meta.notes ?? '').split('\n').filter((l: string) => l.startsWith('OVERRIDE'));
  console.log(`route ${cs} -> ${outName}: ${nd} delta items${unknown.length ? `, ${unknown.length} unknown ids` : ''}${ov.length ? '\n  ' + ov.join('\n  ') : ''}`);
  if (!noShot) execSync(`npx tsx scripts/shot.ts ${outName}`, { stdio: 'inherit' });
  cmdCheck(outName);
}

// ================= check
function segRect(a: { x: number; y: number }, b: { x: number; y: number }, r: Box) { // Liang-Barsky, open interior
  let t0 = 0, t1 = 1; const dx = b.x - a.x, dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x - r.x], [dx, r.x + r.w - a.x], [-dy, a.y - r.y], [dy, r.y + r.h - a.y]]) {
    if (Math.abs(p) < 1e-9) { if (q <= 0) return false; continue; }
    const t = q / p; if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t1 - t0 > 1e-6;
}
function segX(a: any, b: any, c: any, d: any) {
  const den = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x); if (Math.abs(den) < 1e-9) return false;
  const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / den, u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / den;
  return t > 0.01 && t < 0.99 && u > 0.01 && u < 0.99;
}
function cmdCheck(outName: string) {
  const doc = rd(`public/out/${outName}.json`); const { byId, abs } = absMap(doc);
  const ov = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  // sibling overlaps
  const sib = new Map<string, string[]>();
  for (const n of doc.nodes) { const k = n.parentId ?? '_'; if (!sib.has(k)) sib.set(k, []); sib.get(k)!.push(n.id); }
  let overlaps = 0, overlapArea = 0;
  for (const ids of sib.values()) for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) { const a = ov(abs.get(ids[i])!, abs.get(ids[j])!); if (a > 4) { overlaps++; overlapArea += a; } }
  let outOfParent = 0;
  for (const n of doc.nodes) if (n.parentId) { const c = abs.get(n.id)!, p = abs.get(n.parentId)!; if (c.x < p.x - 1 || c.y < p.y - 1 || c.x + c.w > p.x + p.w + 1 || c.y + c.h > p.y + p.h + 1) outOfParent++; }
  // edge geometry as rendered
  const border = (b: Box, tx: number, ty: number) => { const cx = b.x + b.w / 2, cy = b.y + b.h / 2, dx = tx - cx, dy = ty - cy; if (!dx && !dy) return { x: cx, y: cy };
    const s = Math.min((b.w / 2) / Math.abs(dx || 1e-9), (b.h / 2) / Math.abs(dy || 1e-9)); return { x: cx + dx * s, y: cy + dy * s }; };
  const poly = (e: any) => { if (e.data?.points?.length >= 2) return e.data.points;
    const s = abs.get(e.source)!, t = abs.get(e.target)!; return [border(s, t.x + t.w / 2, t.y + t.h / 2), border(t, s.x + s.w / 2, s.y + s.h / 2)]; };
  const anc = (id: string): string[] => { const n = byId.get(id); return n?.parentId ? [id, ...anc(n.parentId)] : [id]; };
  const boxes = doc.nodes.filter((n: any) => n.type === 'device' || n.type === 'note' || n.id === 'title').map((n: any) => { const b = abs.get(n.id)!; return { id: n.id, b: { x: b.x + 2, y: b.y + 2, w: b.w - 4, h: b.h - 4 } }; });
  const conts = doc.nodes.filter((n: any) => n.type === 'group').map((n: any) => { const b = abs.get(n.id)!; return { id: n.id, b: { x: b.x + 4, y: b.y + 4, w: b.w - 8, h: b.h - 8 } }; });
  const E = doc.edges.filter((e: any) => byId.has(e.source) && byId.has(e.target)).map((e: any) => ({ e, p: poly(e), flow: e.data?.kind === 'flow' }));
  let thruLink = 0, thruFlow = 0, thruCont = 0;
  for (const { e, p, flow } of E) {
    const rel = new Set([e.source, e.target]); const ancs = new Set([...anc(e.source), ...anc(e.target)]);
    const hit = boxes.filter((o: any) => !rel.has(o.id) && p.slice(1).some((q: any, i: number) => segRect(p[i], q, o.b))).length;
    if (flow) thruFlow += hit; else thruLink += hit;
    if (!flow) thruCont += conts.filter((o: any) => !ancs.has(o.id) && p.slice(1).some((q: any, i: number) => segRect(p[i], q, o.b))).length;
  }
  let xLinks = 0, xAll = 0;
  for (let i = 0; i < E.length; i++) for (let j = i + 1; j < E.length; j++) {
    let c = 0; const P = E[i].p, Q = E[j].p;
    for (let a = 0; a + 1 < P.length; a++) for (let b = 0; b + 1 < Q.length; b++) if (segX(P[a], P[a + 1], Q[b], Q[b + 1])) c++;
    xAll += c; if (!E[i].flow && !E[j].flow) xLinks += c;
  }
  // canvas
  const all = [...abs.values()]; const x0 = Math.min(...all.map(b => b.x)), y0 = Math.min(...all.map(b => b.y));
  const W = Math.max(...all.map(b => b.x + b.w)) - x0, H = Math.max(...all.map(b => b.y + b.h)) - y0;
  const G = 8, gw = Math.ceil(W / G), gh = Math.ceil(H / G); const grid = new Uint8Array(gw * gh);
  for (const n of doc.nodes) if (!n.parentId) { const b = abs.get(n.id)!;
    for (let gy = Math.floor((b.y - y0) / G); gy < Math.ceil((b.y + b.h - y0) / G); gy++) for (let gx = Math.floor((b.x - x0) / G); gx < Math.ceil((b.x + b.w - x0) / G); gx++) if (gx >= 0 && gy >= 0 && gx < gw && gy < gh) grid[gy * gw + gx] = 1; }
  const fill = grid.reduce((a, v) => a + v, 0) / (gw * gh);
  const r2 = (v: number) => Math.round(v * 1000) / 1000;
  const m = { name: outName, overlaps, overlapArea: Math.round(overlapArea), outOfParent, edgesThruBoxes: thruLink, flowsThruBoxes: thruFlow, linksThruForeignContainers: thruCont,
    crossLinks: xLinks, crossAll: xAll, W: Math.round(W), H: Math.round(H), aspect: r2(W / H), fill: r2(fill), scale1600: r2(1600 / W), scaleFit1600x1000: r2(Math.min(1600 / W, 1000 / H)) };
  console.log(JSON.stringify(m));
  return m;
}

const [cmd, ...a] = process.argv.slice(2);
if (cmd === 'export') await cmdExport(a[0], a[1]);
else if (cmd === 'apply') cmdApply(a[0], a[1], a[2], a[3] === '--no-shot');
else if (cmd === 'check') for (const n of a) cmdCheck(n);
else if (cmd === 'route') await cmdRoute(a[0], a[1], a[2], a[3] === '--no-shot');
else if (cmd === 'feedback' || cmd === 'sizes') { const fb = await import('./r5-feedback'); await (cmd === 'feedback' ? fb.feedback(a[0], a[1] ?? 'all') : fb.sizes(a)); }
else { console.error('usage: export <irFile> <case> | apply <case> <layoutFile> <outName> [--no-shot] | check <outName...> | route <case> <deltaFile> <outName> [--no-shot] | feedback <case> <mode|all> | sizes [case...]'); process.exit(1); }
