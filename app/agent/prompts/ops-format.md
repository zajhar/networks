## IR ops format
Ops run in order on the DSL text; each op is compiled and rolled back individually if it breaks the diagram
(unknown reference, duplicate id, syntax error) or removes content. Declare before you reference (site -> rows -> links -> flows).
Item / link / flow syntax inside the fields is exactly the DSL grammar from the system prompt. Unused fields: omit them.

| op | fields | effect |
|---|---|---|
| `add_site` | `id`, `label`, `at` ("col,row"), `span?`, `kind?` (site/zone/plane/band), `tone?`, `like?`, `rows?` (array of `"tier: item \| item"` lines) | new site block. Fails if the id exists. |
| `add_row` | `site`, `tier`, `items` (array of DSL item strings) | adds a tier row inside the site (appended to an existing row of that tier; max 7 items per row) |
| `add_link` | `a`, `type` (`--` `==` `~~` `..` `>>` `-w-` `-p-`), `b`, `label?`, `site?` | with `site`: local link (local ids); without: global link (`site.id` refs) |
| `add_flow` | `id`, `label`, `tone?`, `hops` (array of refs in `site.id` form) | end-to-end flow; consecutive hops must be linked |
| `add_panel_row` | `panel` (kind: bom/risks/day2/notes, or title), `cells?` (table row) or `text` (+ `ref?` for a risk badge), `title?`, `columns?` (create the panel if missing) | appends a row / bullet |
| `replace_line` | `match`, `text` | replaces the ONE line containing `match` (keeps indentation). Use to extend a line (e.g. add an item to a row), never to remove content. |
| `delete_line` | `match` | (edit only) deletes the ONE line containing `match`; only when the user asked to remove something |
