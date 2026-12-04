# HYB — improve the deterministic engine's layout
Tools: only Read and Write. Read `{CASE_DIR}/elements.json`, `runs/r4/LAYOUT-FORMAT.md`, the engine layout `{CASE_DIR}/engine-layout.json`
and its render `screens/r3-A-dsl3-{CASE}.png` (look at the image; note: in the new render, edges will be STRAIGHT lines between box centres,
the engine's orthogonal routing is dropped — plan for that).
Write one file `{OUT}`: an improved FULL LAYOUT JSON (every id).
Only move / reorder / resize: keep the structure (same parents, tier rows top -> bottom, title top-left, panels as a side column or bottom strip).
Improve: straight edges crossing unrelated boxes or sites (move nodes/sites so links run in clear corridors), edge crossings (reorder within rows),
empty space and aspect (aim ~16:10, compact), cramped spots. No overlaps; children inside parents (56 px top, >= 24 px sides). No prose in the file.
