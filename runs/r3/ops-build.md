# Build ops for the rails DSL (orch3)

You build the diagram from an EMPTY state with batches of ops. One batch = one file of **JSON lines** (one op per
line; blank lines, `//` / `#` lines and ``` fences ignored; a single JSON array also works). Ops run in order on the
current state. Item / link / flow syntax inside the fields is exactly the DSL from the system prompt.

**Every op is checked by compiling.** If an op adds a compile error (unknown ref, duplicate id, bad syntax, ...) it is
REVERTED and reported `FAIL ... -> reason`; the rest of the batch still runs. Warnings (e.g. `FLOW_GAP`, `ROW_WIDTH`,
`UNKNOWN_MODEL`) are reported but kept. So: declare things before you reference them (sites -> rows -> links -> flows).

## Structure ops
| op | fields | effect |
|---|---|---|
| `title` | `text`, `sub?` | set / replace the `title` line |
| `tiers` | `tiers`: `{"ext":"Internet","spine":"Spine",...}` (top -> bottom) or a DSL string | set / replace the `tiers` line. Do this first. |
| `plan` | `text` | add `%%` plan line(s) under the header |
| `add_site` | `id`, `label`, `at` ("col,row"), `span?`, `kind?` (site/zone/plane/band), `tone?`, `like?`, `rows?` (array of `"tier: items"` lines) | new site block (`end` added). Or `text` = a full `site ...` block. Fails if id exists. |
| `set_site` | `id`, any of `label at span kind tone like caption` | change a site header |
| `delete_site` | `id` | remove the block (remove links/flows that reference it first, else it is reverted) |
| `add_row` | `site`, `tier`, `items` (string `"a \| b"` or array of item strings) | add a tier row; placed in `tiers` order. If the row exists, items are **appended** to it (max 7 per row). |
| `add_link` | `a`, `type` (`--` `==` `~~` `..` `>>` `-w-` `-p-`, default `--`), `b`, `label?`, `site?` | link line. With `site`: local link inside that site (local ids). Without: global link (`site.id` refs). Or `text` = one or more DSL link lines (`\n`). |
| `add_mesh` | `site`, `from` (tier), `to` (tier), `type?`, `label?` | `mesh FROM -- TO "label"` inside the site |
| `add_flow` | `id`, `label`, `tone?`, `hops` (array of refs, outside-site form `site.id`) | flow line (hops should follow declared links). Or `text` = a DSL `flow ...` line. |
| `add_panel` | `kind` (bom/risks/day2/notes), `title`, `columns?` (array, makes a table), `rows?` | panel header (+ rows: array of cell arrays for tables, strings for bullet lists) |
| `add_panel_row` | `panel` (kind or title), then `cells` (array, table row) / `rows` / `text` + `ref?` (`@ref` risk badge) | append rows / bullets to a panel |

## Line ops (fixes; same as runs/r2/edit-ops.md)
| op | fields | effect |
|---|---|---|
| `replace_line` | `match`, `text`, `all?` | replace the one line containing substring `match` (keeps indentation) |
| `delete_line` | `match`, `all?` | delete the one line containing `match` |
| `add_line` | `after`, `text` | insert after the exact line `after`, or at the end of site `after` |
`match` must hit exactly one line unless `all:true`. Use `show` to see the exact lines before line ops.

## Example batch sequence
```
// batch 1: skeleton
{"op":"title","text":"Streaming CDN edge","sub":"2 PoPs, EVPN"}
{"op":"tiers","tiers":{"ext":"Internet","edge":"Edge","spine":"Spine","leaf":"Leaf","svc":"Services"}}
{"op":"add_site","id":"net","label":"Internet","at":"0,0","span":2,"kind":"zone","tone":"slate"}
{"op":"add_site","id":"dc1","label":"DC1","at":"0,1","tone":"blue"}
// batch 2: devices
{"op":"add_row","site":"net","tier":"ext","items":["svc ixp \"IXP peering\" internet","svc tr \"Transit\" cloud"]}
{"op":"add_row","site":"dc1","tier":"edge","items":"pair pe \"Peering edge\" 7280R3"}
{"op":"add_row","site":"dc1","tier":"spine","items":"pair sp \"Spine\" 7060X5"}
{"op":"add_row","site":"dc1","tier":"leaf","items":"pair lf \"Leaf\" 7050X4"}
{"op":"add_site","id":"dc2","label":"DC2","at":"1,1","like":"dc1"}
// batch 3: links / mesh
{"op":"add_link","site":"dc1","a":"pe","type":"==","b":"sp","label":"2x400G"}
{"op":"add_mesh","site":"dc1","from":"spine","to":"leaf","label":"eBGP"}
{"op":"add_link","a":"net.ixp","type":"-p-","b":"dc1.pe","label":"IXP 4x100G"}
// batch 4: flows + panels
{"op":"add_flow","id":"view","label":"Viewer stream","tone":"red","hops":["dc1.lf","dc1.sp","dc1.pe","net.ixp"]}
{"op":"add_panel","kind":"bom","title":"Bill of materials","columns":["Role","Model","Qty"]}
{"op":"add_panel_row","panel":"bom","cells":["Peering edge","7280R3","4"]}
{"op":"add_panel","kind":"risks","title":"Top risks"}
{"op":"add_panel_row","panel":"risks","text":"IXP route leak","ref":"dc1.pe"}
```
