# L3 call 2 — INNER layout
Tools: only Read and Write. Read `{CASE_DIR}/elements.json`, `runs/r4/LAYOUT-FORMAT.md` and `{MACRO}` (top-level boxes, panels, title).
Write one file `{OUT}`: the FULL LAYOUT JSON (copy all macro items, add every nested container and every node).
- Keep each macro box where it is. If its content truly does not fit, enlarge it (and shift neighbours right/down so nothing overlaps); prefer to keep sizes.
- Inside each site: one horizontal row per tier, top -> bottom in the order of `containers[].tiers`; same tier at the same y across side-by-side sites.
  Pair members (`X.1`,`X.2`) adjacent. Order each row to minimise edge crossings (put a node under the node(s) it links to).
- Clusters (`kind: cluster`): wrap their children with 50 px header + 16 px padding; place them in their tier row like a node.
- Children fully inside parents (56 px top, >= 24 px other sides), siblings >= 24 px apart, no overlaps. Straight edges should not cross unrelated boxes.
No prose in the file.
