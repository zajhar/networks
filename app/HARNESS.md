# Harness for concept experiments

- Canonical output format: `src/harness/types.ts` (`AppDiagram` = React Flow nodes/edges; node types: device, group, note, text; edge type: link).
  This mirrors the real product: the LLM never writes this directly unless a concept explicitly tests that.
- Renderer: `src/harness/nodes.tsx`, `edges.tsx`, `theme.ts` (tones + link styles). Device default size 150x64 (override data.width/height).
  Groups: node.type='group', set node.width/height; children use parentId + position RELATIVE to parent.
  Edges: floating straight by default; `data.path='orthogonal'|'smooth'`; or `data.points` = full absolute polyline (e.g. from ELK sections).
- Mock Arista catalog: `src/catalog/arista.ts` (`ARISTA`, `catalogBrief()`).
- A concept lives in `src/concepts/<id>/` and must export `compile(irText: string): Promise<AppDiagram>` from `index.ts`
  (runs in Node via tsx; elkjs works: `import ELK from 'elkjs/lib/elk.bundled.js'`).
  Also put the concept's LLM master prompt in `src/concepts/<id>/PROMPT.md` (self-contained: the "LLM" sees ONLY this file + the user prompt).
- Compile:   `npx tsx scripts/compile.ts <id> <irFile> <outName>`  -> public/out/<outName>.json
- Screenshot (dev server runs on :5173): `npx tsx scripts/shot.ts <outName...>` -> ../screens/<outName>.png + overlap metrics
- Look at the PNG with the Read tool to judge quality. Iterate on the COMPILER/ENGINE, not on hand-editing outputs.
