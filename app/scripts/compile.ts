// Usage: npx tsx scripts/compile.ts <conceptId> <irFile> <outName> [promptId]
// Loads src/concepts/<conceptId>/index.ts (must export `compile(irText: string): Promise<AppDiagram>`),
// writes public/out/<outName>.json and registers it in public/out/index.json.
import fs from 'node:fs'; import path from 'node:path';
const [conceptId, irFile, outName] = process.argv.slice(2);
if (!conceptId || !irFile || !outName) { console.error('usage: compile <concept> <irFile> <outName>'); process.exit(1); }
const mod = await import(path.resolve(`src/concepts/${conceptId}/index.ts`));
const irText = fs.readFileSync(irFile, 'utf8');
const t0 = performance.now();
const doc = await mod.compile(irText);
// parents must precede children for React Flow
const byId = new Map(doc.nodes.map((n: any) => [n.id, n]));
const depth = (n: any): number => n.parentId && byId.has(n.parentId) ? 1 + depth(byId.get(n.parentId)) : 0;
doc.nodes.sort((a: any, b: any) => depth(a) - depth(b));
const missing = doc.edges.filter((e: any) => !byId.has(e.source) || !byId.has(e.target));
if (missing.length) console.warn(`WARN ${missing.length} edges reference missing nodes:`, missing.slice(0, 5).map((e: any) => e.id));
fs.mkdirSync('public/out', { recursive: true });
fs.writeFileSync(`public/out/${outName}.json`, JSON.stringify(doc, null, 1));
const idxPath = 'public/out/index.json';
const idx = fs.existsSync(idxPath) ? JSON.parse(fs.readFileSync(idxPath, 'utf8')) : [];
const entry = { name: outName, concept: conceptId, title: doc.meta?.title ?? outName };
fs.writeFileSync(idxPath, JSON.stringify([...idx.filter((e: any) => e.name !== outName), entry].sort((a: any, b: any) => a.name.localeCompare(b.name)), null, 1));
console.log(`compiled ${outName}: ${doc.nodes.length} nodes, ${doc.edges.length} edges in ${(performance.now() - t0).toFixed(0)}ms`);
