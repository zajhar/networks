# Rails DSL patch ops (axis D-dsl-ops)

The LLM answers an edit request with **JSON lines**, one op per line, applied in order to the current rails DSL by
`npx tsx scripts/edit-harness.ts apply-ops <baseDsl> <opsFile> <destDsl>` (run from `app/`).
Empty lines, lines starting with `//` or `#`, and ``` fences are ignored. Line matching is against the *current* text
(after the previous ops).

| op | fields | effect |
|---|---|---|
| `add_line` | `after`, `text` | If `after` equals one existing line exactly (whitespace-trimmed), insert `text` right after it (indented 2 spaces when the anchor is inside a site). Otherwise `after` is taken as a **site id**: `text` is appended at the end of that site's body (before its `end`). `text` may contain `\n` for several lines. |
| `replace_line` | `match`, `text`, `all?` | Replace the one line containing substring `match` with `text` (keeps its indentation unless `text` starts with whitespace). |
| `delete_line` | `match`, `all?` | Delete the one line containing `match`. |
| `add_site` | `text`, `before?` | Insert a full site block (`site ID "Label" at=C,R ...` + body + `end`; `end` is added if missing; a body-less `like=` site is fine). Goes after the last existing site block, or before site `before`. |

Rules: `match` / exact `after` must hit **exactly one** line, otherwise the op fails (`all: true` allows several for
replace/delete). Failed ops are reported (`FAIL ... -> reason`) and skipped; the rest are still applied and the dest is
written; exit code 1 if anything failed. Refs follow the DSL (`site.id` outside sites, local ids inside).

Example (add a second PoP, swap a model, re-route mgmt):
```
{"op":"add_site","text":"site pop2 \"Open Connect PoP 2\" at=0,2 like=pop"}
{"op":"replace_line","match":"site ops \"CloudVision","text":"site ops \"CloudVision & telemetry\" at=0,3 span=3 kind=band tone=amber"}
{"op":"add_line","after":"net.isp -p- pop.pe \"ISP PNI\"","text":"net.isp -p- pop2.pe \"ISP PNI\""}
{"op":"replace_line","match":"pair cr \"Backbone core\" 7800R3","text":"spine: pair cr \"Backbone core\" 7800R3A"}
{"op":"add_line","after":"studio","text":"svc: svc tc \"Transcode\" gpu x50"}
{"op":"delete_line","match":"ops.cvp .. studio"}
```

Verify an edit with `edit-harness.ts diff-content <beforeOut> <afterOut>` (devices / groups / links / flows / panels
added and removed, by label): the requested changes should appear, nothing else should be removed.

Other edit arms: `export-rfjson <outName> <dest> [--drop-points]` gives the compact React Flow JSON to edit directly
(D-rfjson); `import-rfjson <file> <outName>` parses it leniently, validates parents/edge endpoints and writes the output.
Note: with `--drop-points` the edges become floating straight lines (v1r2-p2: score2 84 -> 46), so keep points unless
that is the condition under test.
