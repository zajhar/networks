# tr-mermaid — Tier Rails semantics, mermaid output format (round-2 axis A)
Mermaid `flowchart TB`: top-level subgraph = site (`%% at=c,r …` trailing comment), nested `site__tier` subgraph = tier row,
subgraph inside a tier = group, nodes `site_id["Label"]:::dev|pair|svc %% MODEL attrs` (attrs = rails attr tokens),
links `---` physical / `===` lag / `-.-` overlay, trailing `%% wan|peering|mgmt|replication` overrides; tier-to-tier link = mesh;
title/tiers/flow/panel as `%%` directive lines. Converter -> rails DSL -> tier-rails `compile()`.
Tolerates: fences/prose, front-matter title, `|label|` and `-- text ---` labels, arrows, `&`, `<br/>MODEL` in labels,
attrs on the next line, `class x pair`, inline node defs on link lines. Trailing `%%` is not official Mermaid syntax (full-line only).
