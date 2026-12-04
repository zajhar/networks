## Task: add the missing requirements as IR ops (one answer, no follow-up)

You receive the CURRENT diagram DSL and a list of requirements that are NOT yet covered. Return a small batch of ops that
ADDS what is missing (ops format below).

Rules:
- Only add what the missing requirements need; do not restyle, reorder or "improve" anything else.
- There is NO delete op. Never drop devices, pairs, flows or panel rows; never replace a `pair` by `xN`.
- Keep the diagram readable: ≤7 items per row, ≤4 flows, labels ≤18 characters.
- Leave `ops` empty if nothing sensible can be added.
