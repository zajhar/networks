# Porting guide: structure-aware edge styles (round 6)

What changed, and how to copy it into another app built on the Tier Rails engine. The evidence is in
`knowledge/32-edge-styles.md`.

## Behaviour

- `compile(ir, { edges })` now takes `edges: 'auto' | 'hybrid' | 'ortho' | 'straight' | 'octi'`. **The default is `auto`.**
- `hybrid` reproduces the previous engine byte for byte. Use it to compare, or to roll back:
  - `DIAGRAM_EDGES=hybrid` (env, read at module load: CLI, server, agent and copilot);
  - `?edges=hybrid` (browser; `main.tsx` calls `setDefaultEdgeStyle`);
  - `setDefaultEdgeStyle('hybrid')` (programmatic).
- **`auto` rules** (first match wins):
  1. Full-mesh fan of ≤ 7 links: straight. Mesh of ≥ 8 links: labelled bus. More than 16, or blocked: bus, as before.
  2. A link with a redundant-pair member as an endpoint: straight if clear and ≤ 70° from vertical (X / V shapes).
  3. Same site, different tiers:
     - straight if clear and ≤ 35° from vertical, unless the tier pair is drawn as elbows;
     - a tier pair is drawn as elbows when a single unit fans out to ≥ 3 partners in it, or when any of its links is
       steeper than 35°;
     - the elbows form a comb: the trunk leaves the parent's centre port, and the label is shown once.
  4. Device ↔ device between sites: straight if clear and ≤ 20° and < 420 px; otherwise straight if clear and ≤ 70°;
     otherwise the obstacle router.
  5. A link to a whole site or group (container anchor): an elbow, if the gap is at least 64 px and the drop port is free.
     The port sits on the container centre, spread toward the partner.
  6. Fallbacks:
     - when the elbow fails and the line is clear and ≤ 55°: straight;
     - when the router's detour would be longer than 1.3× + 80 px of a clear diagonal: the diagonal;
     - otherwise the router.
  7. A dual-homed pair collapses to one route when any leg is not straight (same as hybrid).

## Files to copy (all under `app/`)

| File | Change |
|---|---|
| `src/concepts/tier-rails/geom.ts` | `Channels.busy` takes space-separated tokens; segments sharing a token may share a track (comb trunks). Single-token groups behave exactly as before. |
| `src/concepts/tier-rails/index.ts` | `EdgeStyle`, `EDGE_STYLES`, `setDefaultEdgeStyle`, `defaultEdgeStyle`; `elbow()` (port assignment, track search, site-gap and drop checks); `octi()`; per-style branch in `connect()`; fan-out precompute and `elbowPairs`; mesh bus rule; comb-label dedupe; dual-homing collapse per style. |
| `src/harness/edges.tsx` | `roundedPath()`: 7 px rounded corners on bends (purely visual, every style). |
| `src/concepts/tier-rails/analysis.ts` | `checkDoc` adds `bends`, `diagSegs`, `acuteX` (link crossings under 30°), `linkLen`, `linkEdges`. |
| `src/main.tsx` | `?edges=` → `setDefaultEdgeStyle`. |
| `src/concepts/tier-rails/edges.test.ts` | Gates for every style, the comb, the auto default and no lost dual-homing. Run with `npm run -s test:agent`. |
| `tsconfig.app.json` | Excludes `src/**/*.test.ts` from the app build. |
| `scripts/r6-edges.ts` | Compiles a case folder in all styles and writes metrics plus `public/out/r6-*.json` (`--shot` for screenshots, `--dir=holdout`). |
| `scripts/shot.ts` | Retries a page that times out instead of aborting the whole batch. |

## Check after porting

```bash
cd app
npm run -s test:agent                 # 48 tests: engine edge styles + agent + copilot
npx tsc -b && npx tsc -p tsconfig.agent.json --noEmit
npx tsx scripts/r6-edges.ts           # metrics table; edgesThruBoxes / flowsThruBoxes must be 0 for every style
```

## Things to watch

- Flows drawn on a bus rail: one judge liked the bus, the other found arrows riding on the rail ambiguous.
- Management lines that meet end to end on one level: not ambiguous, but labels can end up next to each other.
- Saved docs in `public/out/*.json` hold already-routed points, so they do not change. Only new compiles use the
  new default.
