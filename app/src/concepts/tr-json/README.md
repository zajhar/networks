# tr-json — Tier Rails semantics, json output format (round-2 axis A)
LLM writes one JSON object (plan[] first; schema in PROMPT.md). `index.ts`: fence strip + lenient JSON (comments, trailing commas,
single quotes, bare keys, truncated output closed) -> `convert.ts` `toRails()` -> rails DSL -> `tier-rails` `compile()` (unmodified).
Format problems go to meta.notes as `FMT …`; engine lints follow (their line numbers refer to the generated DSL). `toDsl()` exported for debugging.
`convert.ts` is shared with tr-yaml. Parity check: `cd app && npx tsx ../runs/r2/formats-dev/check.mts`.
