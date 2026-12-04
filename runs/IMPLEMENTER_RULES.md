# Rules for concept implementers (shared)
1. Read: knowledge/00-brief.md, your concept doc section, knowledge/05-visual-design-rules.md (theme/rules), knowledge/03-network-layout-algorithms.md, app/HARNESS.md, app/src/harness/*.ts(x), app/src/catalog/arista.ts.
2. Work ONLY inside app/src/concepts/<your-id>/ (+ scratch IR files in runs/<your-id>/dev/). Do NOT edit app/src/harness/*, app/scripts/*, other concepts. If the renderer blocks you, work around it in your compiler (e.g. use data.points polylines, note nodes, text nodes) and list the desired harness change in your report.
   You may `npm i` a small dependency only if essential (say so in report).
3. Deliverables in app/src/concepts/<id>/:
   - index.ts exporting `compile(irText: string): Promise<AppDiagram>` (tolerant parser: strip ``` fences, skip/report bad lines, never throw on minor errors; put warnings in meta.notes).
   - PROMPT.md = the COMPLETE self-contained system prompt the production LLM will receive (grammar, layout/style rules, how to express BoM/risks/flows, `{{CATALOG}}` placeholder where the Arista catalog gets injected, and ONE worked example on a DIFFERENT scenario — e.g. a regional bank with 2 DCs + branches, or an AI training cluster. NEVER use Netflix/YouTube/video-platform examples: the test prompts are about those and must not leak).
     The prompt must say: output a short plan section first (if your IR supports it), then the IR; nothing else.
   - README.md: 15 lines max — what the IR is, engine steps, known limitations.
4. Dev loop: write your own dev IR(s) by hand in runs/<id>/dev/ (non-video scenarios + a stress case with 2 sites, ~30 devices, mesh, flows, BoM), compile with `cd app && npx tsx scripts/compile.ts <id> <file> <id>-dev1`, screenshot `npx tsx scripts/shot.ts <id>-dev1` (dev server already running on :5173; if not, start `npx vite --port 5173` in background), LOOK at ../screens/<name>.png with Read, fix the ENGINE, repeat. Aim for output that looks like a clean hand-made vendor reference diagram: aligned tiers, no overlaps, straight/orthogonal clean edges, labels readable, groups with consistent padding, side panel for BoM/risks/flows, legend.
5. Typecheck: `cd app && npx tsc -p tsconfig.app.json --noEmit` must pass.
6. Time box: ~90 minutes of work. Finish with a working MVP rather than a perfect partial.
7. Final reply (<=15 lines): what works, what doesn't, screenshots produced, harness changes wished.
