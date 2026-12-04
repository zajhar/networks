# elk-semantic: the pure auto-layout control arm
IR: a line DSL in the style of Mermaid/D2, preceded by a `PLAN:` section. It contains semantics only: `site/zone/cluster { }` groups, `node id "Label" model= role= tier=N`, typed links `a -> b kind speed "label"`, `mesh pat* -> pat*`, `flow "Name": a -> b "text" -> c`, and `bom/risks/notes { }` blocks. It has no positions and no order hints apart from tier rank and declaration order.
Engine (`index.ts`, parser in `parse.ts`):
1. Tolerant parse. Bad lines become warnings in `meta.notes`. Models are fuzzy-matched to the catalog. A group id used as a link endpoint resolves to its top device.
2. Mesh patterns expand to links. More than 16 links becomes a bundle.
3. Build the ELK graph: layered, DOWN, INCLUDE_CHILDREN, partition = tier, MODEL_ORDER, ORTHOGONAL routing, `json.edgeCoords=ROOT`. Only links between different tiers go to ELK, oriented upper → lower.
4. Polish: put each row back in declaration order (spines 1..N) when it has no links within the row, then slide the end segments of the affected routes.
5. Emit: groups use relative positions (`parentId`). ELK routes become absolute `data.points`. Small meshes and same-tier links are drawn straight or as a dog-leg. A bundled mesh becomes a bus bar (drops plus a bar labelled "full mesh N×M").
6. Flows are overlay polylines, offset along the existing routes, with step badges moved off the link labels. A side panel on the right holds flow steps, BoM, risks, notes and a legend built from the link kinds in use (real line swatches).
Known limitations:
- Tiers line up only within one site. ELK offsets rows across sites by about 25px.
- Same-tier links (DCI, replication) are drawn outside ELK and can cross group headers or nodes.
- Mgmt links run long dotted routes across the diagram.
- Reordering a row can add a crossing on its ELK-routed uplinks. Sibling groups (e.g. Pod 1, Pod 2) are not reordered.
- Node height is fixed, so long labels are truncated with an ellipsis.
