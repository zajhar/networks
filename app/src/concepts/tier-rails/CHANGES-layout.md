# Porting guide: refined node layout and label placement (round 7)

What changed, and how to copy it into another app built on the Tier Rails engine.
Evidence: `knowledge/33-layout-aesthetics.md`. Decision: `knowledge/adr/0002-refined-layout.md`.

## Behaviour

- `compile(ir, { layout })` takes `LayoutOpts`: `weights`, `reorder`, `mirror`, `labels` and `ext` (experimental).
- **The default is `LAYOUT_DEFAULT` = `{ weights, reorder, mirror, labels }`.**
- To get the pre-round-7 layout, byte-identical:
  - `DIAGRAM_LAYOUT=classic` (env, read at module load);
  - `?layout=classic` (browser; `main.tsx` calls `setDefaultLayout`);
  - `compile(ir, { layout: {} })`.
- What each flag does:
  - **`weights`:** in the per-site PAV centring, a host or service follows its uplink switch (×3); service-to-service links pull weakly (×0.3). Example: object storage sits under its storage leaf pair, not halfway towards the GPU workers.
  - **`reorder`:** linked cells in each row are sorted by the barycentre of their neighbours. Unlinked cells keep their slots, and ties keep author order. The new order is kept per site only if it lowers that site's crossings.
  - **`mirror`:** when two linked sites share a macro row, the right-hand one is mirrored left to right if that shortens its inter-site links by more than 10 %. Sibling DCs then face each other across the DCI, and replication ends meet in the middle. Zones and bands are never mirrored, and pair members keep their 1/2 order.
  - **`labels`:** each link label sits at an engine-chosen spot (`data.labelPos`). Links between the same two rows share one fraction along the link, so their labels stay aligned. That fraction keeps labels off device boxes, site titles, other labels and crossing lines; a label that still collides with something moves on its own.

## Files to copy (all under `app/`)

| File | Change |
|---|---|
| `src/concepts/tier-rails/layout.ts` | `LayoutOpts`; `layout(ir, lo)`; weighted neighbours (`Nb.w`); `run(reorder)` + `crossings()` per site; mirror step (4b) before cross-site alignment; `ext` step (5b). |
| `src/concepts/tier-rails/index.ts` | `CompileOpts.layout`, `LAYOUT_DEFAULT`, `setDefaultLayout`, `DIAGRAM_LAYOUT`; label placement block (before risks); flow badges avoid the placed labels; `labelPos` emitted on edges. |
| `src/harness/types.ts`, `src/harness/edges.tsx` | `LinkData.labelPos`; the renderer uses it instead of the midpoint. |
| `src/main.tsx` | `?layout=` → `setDefaultLayout`. |
| `src/concepts/tier-rails/layout.test.ts` | Gates for every flag; mirror semantics; label overlaps; the default is the refined layout. |
| `scripts/r7-layout.ts` | Variants × all cases → metrics (incl. `labelOnBox / labelOnLabel / labelOnLine`) and `public/out/r7-*.json`. |

## Check after porting

```bash
cd app
npm run -s test:agent                       # 51 tests
npx tsc -b && npx tsc -p tsconfig.agent.json --noEmit
npx tsx scripts/r7-layout.ts base best      # gates must stay 0; labelOnLabel 0 for best
```

## Things to watch

- Known regression (p2, both judges in the confirmation round): `reorder` moved Metadata DB in DC1 and the mirror flipped DC2, so the logical publish route got long. `reorder` does not see logical (`~~`) links.
- `reorder` changes author order inside a row only when that removes crossings. If the LLM's order carries meaning (e.g. border leaf last), pass `{ ...LAYOUT_DEFAULT, reorder: false }`.
