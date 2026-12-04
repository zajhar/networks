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
import { absMap, checkDoc, exportElements, formatElements, mergeDelta as mergeDeltaCore, sortParents, type Box, type Item } from '../src/concepts/tier-rails/analysis';

const ROOT = path.resolve('..');
const caseDir = (c: string) => path.join(ROOT, 'runs/r4/eng', c);
const rd = (f: string) => JSON.parse(fs.readFileSync(f, 'utf8'));
// geometry helpers, export, delta merge and check live in src/concepts/tier-rails/analysis.ts (shared with agent/).

// ================= export
async function cmdExport(irFile: string, cs: string) {
  const txt = fs.readFileSync(irFile, 'utf8');
  const { doc, elements, aux, engineLayout } = await exportElements(txt);
  const dir = caseDir(cs); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'doc.json'), JSON.stringify(doc));
  fs.writeFileSync(path.join(dir, 'ir.txt'), txt); // `route` recompiles from this
  const out = formatElements(elements);
  fs.writeFileSync(path.join(dir, 'elements.json'), out);
  fs.writeFileSync(path.join(dir, 'aux.json'), JSON.stringify(aux, null, 1));
  fs.writeFileSync(path.join(dir, 'engine-layout.json'), JSON.stringify(engineLayout, null, 0).replace(/\},"/g, '},\n"'));
  console.log(`export ${cs}: elements.json ${out.length} chars | ${elements.containers.length} containers, ${elements.nodes.length} nodes, ${elements.panels.length} panels, ${elements.edges.length} edges, ${elements.flows.length} flows`);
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
  return mergeDeltaCore(rd(path.join(caseDir(cs), 'engine-layout.json')).items, rd(path.join(caseDir(cs), 'elements.json')), delta);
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

// ================= check (metrics: src/concepts/tier-rails/analysis.ts checkDoc)
function cmdCheck(outName: string) {
  const m = checkDoc(rd(`public/out/${outName}.json`), outName);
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
