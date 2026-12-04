# L3 call 3 — FIX pass (vision)
Tools: only Read and Write. Read `{CASE_DIR}/elements.json`, `runs/r4/LAYOUT-FORMAT.md`, the current layout `{IN}` and its render `{PNG}` (look at the image).
Write one file `{OUT}`: a corrected FULL LAYOUT JSON (every id again).
Fix, in this order: overlapping boxes; children sticking out of parents; edges (straight lines between box centres) passing through
unrelated boxes or unrelated sites; avoidable edge crossings (reorder nodes within rows, swap sites); large empty areas (shrink
containers, close gaps); cramped areas (labels colliding, < 24 px gaps). Keep what already works; do not move things without a reason.
Optionally add `edges` polylines for links that cannot be straight without crossing a box. No prose in the file.
