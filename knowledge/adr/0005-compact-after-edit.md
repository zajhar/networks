# ADR 0005: After an edit, code compaction gives back unneeded room; LLM polish stays opt-in

- **Status:** Accepted (2026-12-09)
- **Scope:** plain canvases in the copilot (`src/copilot/geometry.ts`: `settle`, `compactAfter`, `place`)
- **Evidence:** `knowledge/37-hybrid-room.md`, `runs/r11/`
- **Instructions:** `MAKING-ROOM.md`
- **Builds on:** ADR 0004 (sweep)

## Context

Sweep (ADR 0004) only opens space. Over a series of edits, removals leave holes, and sweep leaves gaps in rows that
did not need room. Round 11 tested a hybrid against deterministic code compaction and against one free LLM re-layout
at the end. In the hybrid, code makes room and Claude Sonnet polishes the result under a code-checked guard: rows,
order and alignment are kept, and the canvas must not grow.

## Decision

`settle()` runs `compactAfter(before, doc, touched)` after every write on plain canvases when the space mode is sweep.
It touches only the containers on the parent chains of what changed, plus the top level:
- A container that has more slack than it had before shrinks back to its old slack.
- An empty band across the whole sibling set (an empty column or row) that is wider than it was before the edit closes
  to `max(40 px, its old width)`, so the user's own white space is never closed.

Rollback: `DIAGRAM_COMPACT=off`.

Placement fix: a box placed inside a group never starts left of or above the group padding. Before the fix, a wider
box centred under a narrower anchor shifted the whole group left.

## What paid off

| Arm (series of 7 edits, blind Opus and Sonnet, two rounds) | Score |
|---|---|
| Sweep, then code compaction | 6.75 / 7.5 |
| Sweep, then guarded LLM polish after every edit | 7.25 / 7.0 |
| Sweep, then guarded LLM polish only when the canvas grew more than 1.25× | 7.0 (3 calls instead of 14) |
| Sweep alone | 6.25 / 4.25 |

## What did not pay off

| Arm | Score | Why |
|---|---|---|
| One free LLM re-layout at the end | 5.75 | Best numbers (shortest links, smallest canvas), but it re-arranged the user's diagram |
| Push | 3.25 | Misplaced requests, rows broken (alignment 44 %), one edit rolled back |
| Row packing in code | 6.75; single edits 3.0–8.0 | Wins where a row gap is wasted, loses where it breaks a column. Not adopted. |
| LLM polish by default | Same score as compaction | Costs a call per edit. The guard never had to reject. |

## Consequences

**Positive:** edited diagrams stay compact without any model call. Removals give their room back.

**Negative:**
- Gaps that sweep opens in other rows stay. Only full-width bands close.
- A user-enlarged group keeps its old slack and no more.

**Open:**
- Selective row-gap closing: the one thing the LLM did better.
- Gemini Flash as the polisher.
- Engine docs.
