# LAYOUT format (output of an LLM layout call)

One JSON object. ABSOLUTE canvas coordinates in px, origin top-left, y grows down. Integers please (multiples of 8 are nice).

```json
{
  "items": {
    "<containerId>": {"x": 0,   "y": 120, "w": 640, "h": 420},
    "<nodeId>":      {"x": 32,  "y": 184},
    "<panelId>":     {"x": 1500,"y": 120},
    "title":         {"x": 0,   "y": 0}
  },
  "edges": {
    "<edgeId>": {"points": [[x, y], [x, y], [x, y]]}
  }
}
```

Rules
- `items` must contain EVERY id from elements.json: all `containers`, all `nodes`, all `panels`, and `title`.
- Containers (sites/zones/planes/bands/clusters): x, y, w, h required. You choose their size.
- Nodes (devices/services), panels, title: x, y = top-left corner. Their w/h are FIXED (given in elements.json); any w/h you write is ignored.
- A child (its `parent` / listed in a container's `children`) must lie fully inside its parent box. Leave >= 56 px at the top of
  a container for its label, >= 24 px padding elsewhere, >= 24 px between sibling boxes. Siblings must not overlap.
- Top-level boxes (top-level containers, panels, title) must not overlap each other.
- The title box already includes the subtitle (drawn 48 px below the title's y).
- `edges` is OPTIONAL. Without it every edge is a straight line between the borders of its two boxes (centre-to-centre).
  With it, give the FULL polyline incl. endpoints (start on the source box border, end on the target box border).
  Edge ids = `edges[].id` from elements.json; flow step k of flow F has id `flow-F-sk` (k = 1.. , hop k -> hop k+1).
- Ids not in elements.json are ignored; missing ids are placed by a dumb fallback (and counted as a failure).
- Tier labels (left-gutter text) are added automatically where a tier's devices in one site row share a y (a "rail").
- Output ONLY the JSON (no prose, no comments).
