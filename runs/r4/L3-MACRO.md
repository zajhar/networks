# L3 call 1 — MACRO layout
Tools: only Read and Write. Read `{CASE_DIR}/elements.json` and `runs/r4/LAYOUT-FORMAT.md`. Write one file `{OUT}` (`macro.json`).
Place ONLY the top-level containers (`parent: null`), all panels, and `title`. Output LAYOUT JSON with just those items (containers with x,y,w,h).
- Size each top-level container from its content: count its tier rows (`tiers`) and the widest row (sum of child w + 24 px gaps + 2x32 padding);
  rows ~ node h + 112 px vertical spacing; clusters add ~ 50 px header + 16 px padding; 56 px top label space.
- Macro arrangement: external/users at the top, then edge/PoP sites, then DC/core sites, ops/management band full-width at the bottom.
  Sites with many links between them adjacent; avoid layouts where a link must cross a third site. Gaps between sites 80-100 px.
- Title top-left above everything. Panels in a right-hand column (or bottom strip), 16 px gaps, using their given w/h.
- Whole canvas compact, close to 16:10. No overlaps among top-level boxes. No prose in the file.
