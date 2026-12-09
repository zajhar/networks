# ADR 0004: Make room for edits by sweeping (code), not by re-layout or LLM repair

- **Status:** Accepted (2026-12-09)
- **Scope:** plain canvases in the copilot (`src/copilot/geometry.ts`, `agent/canvas/ops.ts`, `session.ts`, `prompt.ts`)
- **Evidence:** `knowledge/36-making-room.md`, `runs/r10/`
- **Instructions:** `MAKING-ROOM.md`

## Context

When an edit does not fit (a group fills up, a group is asked for "between" two others, a site is copied next to its
source), the old code slid the new box until it was free, and a container that grew pushed only the siblings it hit.
The question was which of these should make room:
- an LLM regenerating the whole layout;
- an LLM repairing the colliding part;
- code shifting the diagram;
- code re-laying out everything.

## Decision

`DIAGRAM_SPACE=sweep` is the default:
- The new element goes exactly where the user asked.
- Every sibling beyond the insertion line shifts by the same amount, and this cascades up through parents.
- The canvas grows only right and down.
- Write results list the `shifted` groups, so the agent can tell the user.

`push` remains as a one-switch rollback. Annotations, moves and engine docs keep slide-until-free.

## What paid off

| Strategy | Blind judges (Opus + Sonnet, 1–10) | Where asked | Alignment kept |
|---|---|---|---|
| **Sweep** (code) | **6.7 (round 1), ≈ 6.8 (round 2 after fixes)** | **10/10** | **100 %** |
| Full re-layout by an LLM (Sonnet) | 6.5–7.0 | 10/10 | 96–99 % |

The bench also exposed five code bugs, all fixed:
- the plain-canvas redundant pair was a silent no-op that reported success;
- two operations bypassed the room-making mode;
- an oversized placeholder for new groups;
- the copy-site gap;
- sweeping up and left onto the title.

## What did not pay off

| Strategy | Judges | Why |
|---|---|---|
| Full code re-layout after an edit (tidy) | **4.0** | Moved 100 % of elements, area ×1.79, misplaced 4 of 10 |
| Push only what collides (old default) | 5.2 | Broke rows (alignment kept 64–75 % in C4 and D2); new groups slid away from "where" (1–4 points) |
| LLM repairs only the colliding part | 6.2 | The fixed surroundings force compromises; both runs made the same bad move |
| Full LLM re-layout as the default | Same score as sweep | Costs a call (about 6k tokens); moved a group to another row unasked in 2 of 40 runs. Kept as an opt-in "re-arrange" pass. |

## Consequences

**Positive:**
- The user's arrangement survives edits: rows and columns stay aligned, and the order is kept.
- No model call is needed to make room.
- Deterministic and testable.

**Negative:**
- More boxes move (42 % vs 26 %), although all by one uniform offset.
- The canvas grows right and down; nothing ever compacts it again.

**Open:**
- Link routing after shifts is now the main complaint.
- Engine docs with blocking user pins are untested.
- The opt-in LLM layout pass is not wired into the copilot yet.
