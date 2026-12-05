# ADR 0002: Refined node layout and label placement as the engine default

- **Status:** Accepted (2026-12-05)
- **Scope:** Tier Rails engine, `app/src/concepts/tier-rails/layout.ts` and `index.ts`
- **Evidence:** `knowledge/33-layout-aesthetics.md` and `runs/r7/`
- **Related:** ADR 0001 (edge styles); this ADR only changes node placement and label positions

## Context

After round 6 (line styles), a blind diagnosis of 8 diagrams ranked the remaining layout problems:
- link labels on X crossings or overlapping each other;
- services placed far from their leaf;
- external nodes placed regardless of what they connect to;
- site boxes that don't fit their content;
- long DCI and replication lines between sibling DCs.

Research added the following:
- **AVD dual-DC convention:** both DCs have the same layout, and the DCI joins their last leaf pairs.
- **ELK model-order crossing minimisation:** barycenter sweeps with author order as tie-break cost no extra crossings on average.
- **Brandes–Köpf balanced placement:** place hosts by their physical uplinks.
- **ELK adaptive layer spacing.**

## Decision

`compile()` takes `layout: LayoutOpts`. The default is `LAYOUT_DEFAULT = { weights, reorder, mirror, labels }`:
- **`weights`:** a host or service follows its uplink switch (×3); service-to-service links pull weakly (×0.3).
- **`reorder`:** barycentric order inside a row, kept per site only when it lowers crossings. Ties keep author order.
- **`mirror`:** the right-hand of two linked sites in one macro row is mirrored when that shortens its inter-site links by more than 10 %. Zones and bands are never mirrored.
- **`labels`:** link labels are placed by the engine, sharing one fraction per row pair, clear of boxes, titles, other labels and crossing lines.

The previous engine stays one switch away and is byte-identical:
- `DIAGRAM_LAYOUT=classic`;
- `?layout=classic`;
- `compile(ir, { layout: {} })`.

`ext` (external units follow their partners) stays opt-in.

## What paid off

| Change | Evidence |
|---|---|
| Mirror the right-hand sibling DC | Round 1: **8 W / 0 L**, +1.25. Short DCI and replication; symmetric. |
| Aligned, collision-free link labels (v2) | Round 2: **8 / 3 / 1**, +0.75. Overlapping labels 10 → 0; labels crossed by links 46 → 5. |
| Barycentric reorder, only when it removes crossings | Round 1: 3 / 1, +0.75. C-critic 8 vs 6: services under their leaves. |
| Uplink-weighted placement | Storage under its storage leaves with both uplinks visible (p2, Opus). Needed by `mirror` on p2. |
| **Final set vs previous engine** | Round 3: **13 W / 5 L / 2 T, +0.60** (Opus 8–2, Sonnet 5–3–2). Hard gates still 0. |

## What did not pay off

| Tried | Result | Why |
|---|---|---|
| Adaptive tier gap (grows with sideways runs) | 1 / 6 / 3, −0.60 | Judges prefer compact tiers; it added height with no gain in clarity. Removed. |
| Site boxes fitted to content (v1: width + height) | 5 / 7, −0.17 | Narrow boxes broke the grid and moved tier labels into the canvas. |
| Site boxes fitted vertically (v2) | 3 / 9, −0.75 | Equal-height boxes in a row read better. Freed space turned orthogonal routes into diagonals and loops. Removed. |
| Labels v1 (each label placed alone) | 7 / 4 / 1 | Staggered labels look untidy, which led to v2 (aligned per row pair). |
| `ext` | 1 / 1 | One case only; inconclusive. Kept opt-in. |
| Role-ordered leaves (border/service/compute/storage) | not built | No test case needed it: the LLM already orders leaves this way and puts borders in their own tier. |

## Consequences

**Positive:**
- Labels are unambiguous.
- Sibling DCs read as a symmetric pair.
- Services and storage sit under their switches.
- One-line rollback.

**Negative:**
- About 150 more lines in `layout.ts` and `index.ts`.
- Mirroring changes the right-hand DC's reading order.
- `reorder` can override the author's row order.

**Known regression:** p2, both judges. `reorder` moved Metadata DB in DC1 and the mirror flipped DC2, so the logical publish route got long. `reorder` cannot see logical (`~~`) links.

## Production readiness

| Criterion | State |
|---|---|
| Tests | ✅ 51/51: gates for every flag, mirror semantics, no label overlaps, refined is the default |
| Types | ✅ `tsc -b` and the agent tsconfig are clean |
| Rollback | ✅ `classic` is byte-identical to the previous engine (17 docs compared) |
| Hard gates | ✅ 0 overlaps, 0 links or flows through boxes in every variant and case |
| Quality evidence | ⚠️ Positive in 3 blind rounds, but on the tuning set (no held-out set), with LLM judges that often disagreed |
| Real-user validation | ❌ Not done |

**Verdict: ready for main as the default, behind the `classic` switch.**

Next:
1. Run a held-out check on 10 fresh live generations.
2. Let `reorder` count logical links at low weight (the p2 regression).
3. Tackle the open diagnosis items:
   - inter-site lines hugging site borders;
   - management line fan-in to CloudVision;
   - flow badge stacking.
