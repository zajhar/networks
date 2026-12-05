# 33. Round 7: node layout and line aesthetics

**Goal:** improve how the Tier Rails engine places nodes and routes lines, using three inputs:
- graph-drawing research;
- network-diagram conventions (Arista AVD, Cisco, AWS);
- a blind diagnosis of the current output.

Every candidate went behind a flag and was blind-judged against the current engine.

Code: `app/src/concepts/tier-rails/layout.ts` (`LayoutOpts`), `index.ts` (label placement, `LAYOUT_DEFAULT`),
`scripts/r7-layout.ts`. Decision: `knowledge/adr/0002-refined-layout.md`.
Data: `runs/r7/`.

## 1. Where the candidates came from

### Network conventions and graph-drawing research

| Finding | Source | What we did with it |
|---|---|---|
| AVD dual-DC: both DCs have "the same layout"; DCI runs between the last leaf pairs | AVD dual-dc-l3ls example | `mirror`: draw the right-hand sibling DC mirrored, so DCI and replication ends face each other |
| Border leaf at the row end nearest WAN/DCI, service leaves next to it, storage at the other end | Cisco VXLAN EVPN guide (roles), AVD (last pair = gateway); placement is a recommendation, not a vendor rule | Not built: in all 17 cases the border is its own tier, and the LLM already puts storage leaves last |
| Crossing minimisation: barycenter layer sweep, with author/model order as tie-break (costs no extra crossings on average) | ELK layered `considerModelOrder`; Domrös & von Hanxleden 2022 | `reorder`: barycentric order inside a row, kept only when the site's crossings go down |
| Servers sit under their ToR pair; only physical uplinks drive placement, logical links weigh ~0 | AVD topology diagrams; Brandes–Köpf balanced placement | `weights`: host↔switch pull ×3, service↔service ×0.3 |
| Layer gap adaptive to the horizontal channels it must carry | ELK spacing (`edgeEdgeBetweenLayers`) | `gap`: tier gap grows with the 75th-percentile sideways run between two tiers (112–176 px) |
| Labels clear of icons, ≥8 px whitespace, no reliance on colour alone | AWS architecture icon guidelines, AWS networking conventions | `labels` |

### Blind diagnosis (Opus, 8 current diagrams, frequency × severity)

1. Inter-site links run along site borders or through titles (20). Partly addressed in round 6; not in this round.
2. Labels squeezed into short gaps between neighbours (20). → `labels` (partly).
3. Wasted canvas, e.g. 8 sites in one row (18). This is author placement (`at=`); not changed.
4. **Site boxes don't fit their content:** empty tops, very wide PoP boxes (18). → `fit`.
5. **Link labels on X crossings, overlapping each other** (18). → `labels`.
6. Management lines converge on CloudVision with repeated labels (18). Not in this round.
7. Flow overlays bundle and their badges stack (15). Not in this round.
8. **External users/ISPs ordered regardless of what they connect to** (15). → `ext`.
9. **Services not placed under their leaves** (12). → `weights`.
10–13. Side panel and tier labels clipped (a screenshot-padding artefact, not the engine); mixed styles per tier;
    arrowheads on borders.

Already good, and must not break: tier rails; PoP above its DC; MLAG pairs; the mesh bus; X dual-homing; tinted service
groups; R/X colours; the management band and side panel.

## 2. Candidates as built (`LayoutOpts`)

| Flag | What it does |
|---|---|
| `weights` | Per-site PAV centring weighs neighbours by link role: host/service ↔ network device ×3, service ↔ service ×0.3. |
| `reorder` | Barycentric order of linked cells in each row (unlinked cells keep their slots, ties by author order). Kept per site only if the site's crossings go down. |
| `gap` (**removed**) | Gap below a tier = clamp(0.45 × p75 of sideways runs to the next tier, 112, 176). |
| `mirror` | The right-hand of two linked sites in one macro row is mirrored when that shortens inter-site links by >10 %. Zones and bands are never mirrored. |
| `ext` | Zone units without in-site links to other tiers are sorted and nudged toward the mean x of their partners in other sites. |
| `fit` (**removed**) | v1: a site box starts at its first occupied tier and ends at its last; a single-column site is as wide as its content + padding, centred on it. v2: vertical trim only. v3 (not judged): only the drawn box shrinks, routing obstacles unchanged. Node positions never move. |
| `labels` | v1: each link label goes to the first spot along its link (middle first, 9 candidates) that clears device boxes, site titles, labels already placed and other links' lines; least penalty otherwise. **v2:** links between the same two rows share one fraction, so labels stay aligned in a row; a label still colliding with a box or another label moves alone. The renderer uses `data.labelPos`. |

With `layout: {}` (`classic`), the output is byte-identical to the previous engine; all 17 `auto` docs were compared.

## 3. Results

**Protocol:**
- Blind, pairwise A/B; the variant vs the previous engine.
- Only cases where the variant changes the drawing were judged.
- Two judges, Opus and Sonnet, each with the same pairs split into batches. Shuffled keys are in `runs/r7/judge*-key.json`.

**Scale:**
- Round 1: 34 pairs.
- Round 2: 20 pairs (revised variants).
- Round 3: 10-pair confirmation of the final set.
- Scores are in `runs/r7/judge*/scores-*.txt`, decoded in `decoded.txt`.

### Round 1 (34 pairs, 2 judges)

| Variant | W / L / T (judge-cases) | Mean Δ score | Verdict |
|---|---|---|---|
| `mirror` | **8 / 0 / 0** | **+1.25** | Kept. Short DCI and replication; "symmetric like a hand-made design". |
| `reorder` | 3 / 1 / 0 | +0.75 | Kept. C-critic: services under their leaves, Opus 8 vs 6. |
| `labels` v1 | 7 / 4 / 1 | +0.25 | Revised. Off crossings, but Sonnet preferred labels aligned in a row. |
| `ext` | 1 / 1 / 0 | 0 | Inconclusive (one case, big). Kept as an opt-in flag. |
| `weights` | 1 / 1 / 2 | −0.25 | Kept on evidence. On p2, Opus picked it (storage under its storage leaves, both uplinks visible); Sonnet's p2 verdict described the images the wrong way round. |
| `fit` v1 | 5 / 7 / 0 | −0.17 | Revised. Narrow PoP boxes broke the grid and tier-label gutter; trimmed tops were liked. |
| `gap` | **1 / 6 / 3** | **−0.60** | **Rejected.** Judges prefer compact tiers. |
| all (w+m+x+f+l) | 8 / 8 / 0 | −0.12 | Hurt by `fit` v1. |

### Round 2 (20 pairs, revised variants)

| Variant | W / L / T | Mean Δ | Verdict |
|---|---|---|---|
| `labels` v2 (aligned per row pair) | **8 / 3 / 1** | **+0.75** | Kept. Both judges cite labels on X crossings in the old engine as ambiguous. |
| `fit` v2 (vertical trim only) | **3 / 9 / 0** | **−0.75** | **Rejected.** Equal-height site boxes in a row read better ("aligned row bottoms"). Freed space also changed routes: orthogonal WAN routes became diagonals, and a flow looped under a box. |
| best (m+r+f+l) | 9 / 7 / 0 | −0.31 | Lost where `fit` acted (small, A-p3). On p2, the mirror without `weights` left object storage under the GPU, with long diagonals. |

### Round 3 confirmation: final set `{ weights, reorder, mirror, labels }` vs previous engine (10 cases, 2 judges)

**13 W / 5 L / 2 T, mean +0.60.**
- Opus: 8–2.
- Sonnet: 5–3–2.

**Wins:**
- label separation: live-p3, fabric, small, live-p1;
- mirrored DC2 with short async replication: A-p2, live-p2;
- AWS DX edge reordered next to its partner: A-p1, 7–5 and 8–4;
- services under their leaves: C-critic.

**Losses:**
- **p2, both judges.** `reorder` moved Metadata DB to the left in DC1, and the mirror flipped DC2, which made the logical publish/renditions routes long.
- big (Opus): a small PoP shift.
- One label landing on a DC border corner (small, Sonnet).

### Geometry, 17 cases, previous engine → final set

| Metric | Before | After |
|---|---|---|
| Labels overlapping another label | 10 | **0** |
| Labels crossed by another link | 46 | **5** |
| Labels on a device box | 18 | 18 (MLAG/HA labels in the 48 px peer gap) |
| Link-link crossings | 276 | 269 |
| Total link length | 276 361 | 276 929 |
| Hard gates (through boxes, overlaps) | 0 | 0 |

## 4. What paid off, what did not

**Paid off:**
- **Mirroring the right-hand sibling DC.** It matches the AVD dual-DC convention of facing DCI ends, and was 8/0 in round 1.
- **Engine-placed link labels, aligned per row pair.** Label collisions went to zero, and labels no longer sit on X crossings.
- **Barycentric reordering, but only when it removes crossings.** It fixes LLM rows where a service sat far from its leaf.
- **Uplink-weighted placement.** Hosts and storage sit under their ToR pair, and both dual-homing legs become visible.

**Did not pay off:**
- **Adaptive tier gaps.** They add height without adding readability.
- **Site boxes fitted to their content.** This is the strongest negative result of the round. The diagnosis flagged empty site tops as a problem, but blind pairwise judges preferred the aligned grid (equal heights and widths per row and column) every time it was tested. Lesson: a single-image critique lists "wasted space", but a side-by-side comparison rewards alignment over compactness.
- **Role-based leaf order** (border, service, compute, storage). Not built: no test case needed it, because the LLM already orders leaves this way and puts border routers in their own tier.

**Not addressed in this round** (diagnosis items, still open):
- inter-site links hugging site borders (#1);
- management lines converging on CloudVision (#6);
- flow badge stacking (#7);
- one-row layouts with 8 sites (#3, this comes from the author's `at=` grid).

## 5. Decision

`LAYOUT_DEFAULT = { weights, reorder, mirror, labels }` is the engine default. To get the previous engine back:
- `DIAGRAM_LAYOUT=classic`;
- `?layout=classic`;
- `compile(ir, { layout: {} })`.

`ext` stays opt-in. See ADR 0002.

## 6. Limitations

- **Small samples, no held-out set this round.** All 17 cases were also used to tune the variants, and only 3–10 cases changed per variant. The judges are LLMs and disagreed often; Sonnet once described an A/B pair the wrong way round. Combined decisions rely on both judges agreeing, or on Opus plus a concrete geometric reason.
- **Mirroring changes the right-hand DC's reading order.** In the p2 losses, the judges said they preferred identical DCs.
- **Reordering cannot see logical links.** It uses intra-site physical links only (overlay `~~` and management are ignored), so it can lengthen logical service routes (p2 publish).
