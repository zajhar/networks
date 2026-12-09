# Instructions: editing a diagram when there is no room

How an editing agent and its code should behave when the user asks for a change that does not fit on the canvas.

These are instructions for implementers. They also describe the behaviour to expect. They are based on round 10:
- 10 edits on tight canvases;
- 5 strategies;
- Claude Sonnet as the layout LLM;
- blind Opus and Sonnet judges.

Evidence: `knowledge/36-making-room.md` (round 10) and `knowledge/37-hybrid-room.md` (round 11, hybrid and series of
edits). Decisions: ADR 0004 (sweep) and ADR 0005 (compaction after edits). General editing rules:
`GOLDEN-RULES-EDITING.md`.

---

## The rule in one paragraph

The LLM says **what** changes and **where it belongs**: the group, the neighbour and the side. Code puts it **exactly
there**, then **sweeps**: every box beyond the insertion line moves by the same amount, as when you insert a column or
row in a spreadsheet. Parents grow and repeat the sweep at their level. The canvas grows only right and down. Nothing
else moves.
- **Never** re-lay out the whole diagram after an edit.
- **Never** let the new element slide away from where the user asked.
- **Never** ask an LLM to repair only the colliding part.
- **An LLM layout pass is opt-in:** run it only when the user asks to re-arrange or tidy something.

**Round 11 addition: after every edit, code gives back room that is no longer needed (`compactAfter`).**
- A group shrinks back to the slack it had before.
- An empty column or row across the whole canvas level closes, but never below its width before the edit.
- Over a series of 7 edits, sweep plus compaction scored ≈ 7.1, against ≈ 5.3 for sweep alone. A guarded LLM polish
  scored the same as compaction (≈ 7.1), so it adds a model call and no measurable value.

| Strategy | Judges (1–10) | Use it? |
|---|---|---|
| **Sweep (code)** | **≈ 6.8** | ✅ default |
| Full re-layout by an LLM | 6.5–7.0 | ⚙️ only on request ("re-arrange this") |
| Partial repair by an LLM (colliding part only) | 6.2 | ❌ |
| Push only what collides (old code) | 5.2 | ❌ (rollback only) |
| Full re-layout by code (tidy) | 4.0 | ❌ for edits; ✅ only when the user asks to tidy |

---

## 1. Decision flow for every edit that adds or grows something

```
edit (add node / pair / group / copy site / bigger box)
  │
  ├─ 1. resolve WHERE from the request:
  │      group (+ row) │ anchor + side │ "between A and B" = right of A
  │
  ├─ 2. insert exactly there; never slide the new box away from its anchor
  │
  ├─ 3. does it collide with a sibling (closer than 24 px)?
  │      no  → done
  │      yes → SWEEP at this level:
  │             blocker right / below → shift every sibling at or beyond the blocker's edge (all rows / columns)
  │             blocker left / above  → shift the new box and every sibling after it right / down instead
  │             repeat until clear
  │
  ├─ 4. did the parent container grow?
  │      yes → fit the parent to its children, then SWEEP at the parent's level (repeat up to the top)
  │
  ├─ 5. compact (round 11): the groups on the changed parent chains shrink back to their old slack; empty
  │      columns / rows across a whole sibling set that the edit opened close to max(40 px, their old width)
  │
  ├─ 6. re-route the links whose ends moved
  │
  └─ 7. gates: 0 overlaps, 0 children outside their parent, no new links through boxes
         fail → roll back with a hint (other side / anchor); never auto-tidy
```

What does not sweep:
- **Annotations, moves and engine-laid-out docs** still slide to the nearest free spot. Annotations must not move the
  user's boxes, and the engine owns geometry on Tier Rails docs.
- **User pins** (dragged positions) are respected.

---

## 2. Rules for the code

1. **Insert where asked.** `place(..., { insert: true })` turns off the slide-until-free loop for new devices, pairs
   and groups.
2. **Sweep, do not push.**
   - Shift all siblings beyond the insertion line, not only the boxes hit. That keeps rows and columns aligned (100 %
     in the bench, against 91 % for push) and keeps their order.
   - Use the group gap (40 px) when shifting groups.
3. **Grow right and down only.** If the blocker lies left of or above the new box, move the new box and everything
   after it. Never move the user's top-left content up or left; that produced a collision with the title.
4. **Size new things to their content.**
   - A new empty group starts as one device slot: header 52 + device 64 + padding 24 tall, side padding 24 + device
     150 + 24 wide.
   - The group shrinks around its first node.
   - A placeholder larger than the final group makes the sweep open a gap that stays.
5. **Copy a site at the group gap.** The copy starts 40 px from the source and the sweep shifts the rest.
6. **Cascade through containers.**
   - Fit the parent, then sweep at the parent's level, up to the top.
   - Nested pods growing inside a DC must widen the DC and shift the neighbouring DC.
7. **Every operation that grows something calls `makeRoom()`.** This covers add node, make pair, create group, copy
   site, panel row and arrange. No operation may call the push code directly. In round 10, two operations bypassed
   the mode switch.
8. **Report the truth.** If an operation cannot do what it reports, fail it instead. The plain-canvas
   `update_nodes redundant=true` reported "made a redundant pair" and changed nothing.
9. **Keep the gates as the last line of defence.** If a sweep still ends in an overlap, roll back with guidance. Do
   not commit a broken canvas, and do not tidy the whole canvas automatically.

10. **Give room back after every edit (compaction).** Only on the parent chains of what changed, plus the top level.
    Never close below the band's width before the edit (the user's own white space). Never move a box to another
    row or column.
11. **Inside a group, never place a box before the padding.** A wider box centred under a narrower anchor otherwise
    shifts the whole group (round 11: x = −4).

## 3. Rules for the agent (prompt and tools)

1. **Name the place, never coordinates:** `group`, `row`, `anchor` and `side`. "Between A and B" means anchor A, side
   right.
2. **Do not call `tidy_layout` to make room.** It moved 100 % of elements and scored 4/10. Use it only when the user
   asks to tidy.
3. **Do not move other groups to make room yourself.** Code does it in the same write. Extra `move_nodes` or
   `arrange_groups` calls add churn.
4. **When a write is rolled back for space,** try the other side or anchor once, then ask the user. Do not loop.
5. **Mention big shifts in the reply.** If the result says groups shifted, say so in one sentence, e.g. "DC-B moved
   right to make room".

## 4. When to use an LLM for layout (opt-in only)

Use it when the user asks for it ("re-arrange this area", "make it look better"), or as a suggestion after a sweep made
the canvas much wider (area more than 1.3× or aspect ratio more than 3:1).

| How | What to do |
|---|---|
| Input | The whole canvas as text: one line per element with id, label, parent, relative position, absolute position and size. Add the collision list. No pictures. |
| Output | JSON moves: `{"moves":[{"id","x","y","w?","h?"}]}`, positions relative to the parent. |
| Code after the moves | Fit containers, re-route every link, run the gates. Accept only a clean result; otherwise return the remaining overlaps and allow up to 3 tries. |
| Prompt | "Keep the new element where the user asked; keep my arrangement recognisable; rows and columns aligned." |
| Watch for | Moving a group to a different row without being asked: 2 of 40 runs did, and judges scored those 4.5–5. Show it as a proposal the user can undo. |
| Cost | About 6k tokens per edit (Sonnet). Accepted on the first try in 40 of 40 runs. |

**Round 11, guarded polish.** If you want an LLM to tidy up after edits:
- Run code first (sweep and compaction).
- Let the LLM move or resize anything under a code-checked guard: no row change, no left-right swap, aligned edges
  stay aligned, no growth, requests still met.
- Call it only when the canvas grew more than 1.25× since the last polish (3 calls in 14 edits, score 7.0).
- The guard lives in `scripts/r11/lib.ts`.
- Expect no measurable gain over code compaction.
- Do not run a free re-layout after a series of edits: it scored 5.75 because it re-arranges the user's diagram.

Never give the LLM only the colliding region with the rest fixed. That forces compromises (Pod 2 moved next to the
Spine; one group of a row moved down), and two runs made exactly the same compromise.

## 5. Configuration

| Setting | Values | Default |
|---|---|---|
| `DIAGRAM_SPACE` (env, read once at module load; browser: `globalThis.process` is absent, so the default applies) | `sweep`, `push` (rollback), `raw` (experiments: insert and leave collisions) | `sweep` |
| `space.mode` (runtime, `src/copilot/geometry.ts`) | Same values | From env |
| `DIAGRAM_COMPACT` (env; runtime `compaction.on`) | `off` disables compaction after edits | on |

## 6. Porting checklist

1. In the geometry module, add `space.mode`, `sweep(doc, id)`, `makeRoom(doc, id)` (switches between sweep, push and
   raw) and `shrinkToContent(doc, id)`. Add `insert?: boolean` to `place()`.
2. In `fitContainers`, after a container grows, call `makeRoom` instead of `separate`.
3. In operations:
   - add node and pair twins: pass `insert: true`, and shrink a group that was empty;
   - create group: start at one device slot, with `insert: true`, then `makeRoom`;
   - copy site: put the copy 40 px from the source, then `makeRoom`;
   - update/arrange/panel growth: use `makeRoom`.
4. On plain canvases, make "redundant pair" real: add a twin with the same links plus an MLAG link, placed with
   `insert: true`, then `makeRoom(twin)`.
5. Keep annotations, moves and engine docs on slide-until-free.
6. Tests:
   - unit tests (`npm run -s test:agent`);
   - a tight-canvas bench (`npx tsx scripts/r10/code-arms.ts`): expect 0 overlaps, the element where asked in 10/10,
     alignment kept 100 %;
   - the live copilot suite.

## 7. How to test a change to this behaviour

1. `npx tsx scripts/r10/mkfix.ts` builds the tight canvases. `npx tsx scripts/r10/code-arms.ts` runs every case
   through push, sweep, tidy and raw, with metrics.
2. LLM arms: `npx tsx scripts/r10/llm.ts show|apply partial|full <case> ...`. Run it with a subagent per arm and per
   run.
3. Report: `npx tsx scripts/r10/report.ts`. Renders: dev server plus `SHOT_PORT=<port> npx tsx scripts/shot.ts
   --native ...`.
4. Blind montages: `python3 runs/r10/montage.py`. Judge with two different models. Decode:
   `python3 runs/r10/decode.py`.
5. **Judge the pictures, not only the metrics.** The metrics missed the oversized-group gap in C3 (sweep 3.5 → 7.0 after
   the fix). Only the montage showed it.
