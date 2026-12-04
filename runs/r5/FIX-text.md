# FIX-text - correct the engine layout of {CASE} (feedback: text problem report, no image)

## Your role
You are the layout CORRECTOR in a diagram pipeline: a deterministic engine has already laid out the diagram `{CASE}`;
you only improve PLACEMENT. After you answer, the engine re-routes every edge orthogonally on your new positions
(links, mesh fans/bus rails, flows, labels, tier labels). So do NOT draw or plan edge geometry: optimise composition.
Tools: only Read and Write. One call, no follow-up.

## Inputs
- `runs/r4/eng/{CASE}/engine-layout.json` - current ABSOLUTE positions (px, origin top-left, y down): containers
  (sites/zones/planes/bands and `~grp`/cluster boxes) have x,y,w,h; devices, panels and `title` have x,y (top-left).
  The container entries alone (first lines) are a sufficient per-site summary for macro moves.
- `runs/r4/eng/{CASE}/elements.json` - ids, labels, fixed sizes (w,h) of devices/panels/title, container children,
  tiers (top -> bottom order), logical edges and flows. It can be large for big diagrams: read it when you need
  sizes or connectivity; skip it if you only move whole containers/panels.
- Mode-specific feedback about the CURRENT render (below).

## Output: write ONE file `{OUT}` containing only a DELTA JSON (no prose, no comments, no markdown):
{"items": {"<id>": {"x": 0, "y": 0}, "<containerId>": {"x": 0, "y": 0, "w": 0, "h": 0}}}
- List ONLY items you change (max 60 items). Any of x, y, w, h may be omitted to keep the current value.
- Absolute coordinates, integers (multiples of 8 preferred).
- Moving a container moves all its descendants by the same offset unless you list them yourself (then your absolute
  value wins). So: move a whole site by listing just the site; reorder devices inside a site by listing the devices.
- Devices/panels/title have FIXED w,h (ignore). Containers: you set w,h; they are auto-grown if a child sticks out.
- `{"items": {}}` (no change) is a valid answer if the layout is already good.

## Goals (in priority order)
1. Structure preserved: same parents; tiers top -> bottom inside and across sites; title top-left; panels as a side
   column or a bottom strip; never delete anything; children inside parents (>= 56 px at a container's top for its
   label, >= 24 px padding elsewhere); siblings never overlap; >= 24 px between sibling boxes (40+ between devices).
2. Fewer edge crossings and detours: put linked sites next to each other / in the same column, order sites and
   devices in a row so links do not cross (mirror the order of their partners), keep linked devices vertically aligned.
3. Compact, balanced canvas: remove large empty regions and bands, aim for aspect ~16:10 (wrap an over-wide row of
   sites into two rows, or move panels to a bottom strip), symmetric side-by-side placement of mirrored sites.
   A smaller canvas means larger text at the user's screen size.
4. Leave edge corridors: >= 80 px between sites that links must pass between.
Same-tier devices of sites in one macro row should keep a common y (a "rail"); breaking a rail drops its tier label.

## Feedback for this mode
- `runs/r5/fb/{CASE}/problems.txt` - computed report of the current render: canvas size, fill, aspect, text scale,
  largest empty rectangles and empty bands, per-container boxes, problems with ids (links/flows through boxes,
  crossing hotspots grouped by site pair, sibling overlaps, cramped gaps), and an ASCII occupancy map (one letter per
  container, UPPERCASE where devices are, digits = panels). There is no image: reason from the report + JSON.
