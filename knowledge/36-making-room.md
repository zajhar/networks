# 36. Round 10: what to do when an edit has no room

**Question.** A user asks for an edit on a tight canvas: add devices to a full group, add a group "between" two others,
copy a site next to its source, or turn a device into a redundant pair. There is no free space. Who should make room,
and how? We compared five strategies:
- the LLM generates the whole layout again;
- the LLM re-places only the part that collides;
- code shifts the diagram, in two variants;
- code re-lays out everything.

**Answer.** Code makes room by **sweeping**: the new element goes exactly where the user asked, and everything beyond
the insertion line shifts by the same amount, like inserting a spreadsheet column or row.
- A full LLM re-layout scored the same as sweep, but it costs a model call and sometimes moves a group to another row.
- Partial LLM repair, the old push-away code and a full code re-layout were all worse.
- Sweep is now the default for plain canvases. `DIAGRAM_SPACE=push` gives the old behaviour.

Code:
- `src/copilot/geometry.ts`: `space.mode`, `sweep()`, `makeRoom()`, `shrinkToContent()`.
- `agent/canvas/ops.ts`: callers.
- Bench: `app/scripts/r10/`.

Data: `runs/r10/`. Decision: ADR 0004.

## 1. Bench

| What | How |
|---|---|
| Canvases | Two tight plain canvases (40 px between groups, no free space): **campus** (8 groups in a 3-row grid) and **two DCs** (WAN on top, DC-A and DC-B side by side, each a spine group over two pod groups, operations below). |
| 10 edits | C1 add 2 servers to the Server room · C2 add Core 3 · C3 new group "Security" right of Core, between Core and DMZ · C4 add a device below Edge 1 (the WAN group grows down) · C5 copy the WAN site to its right · C6 make Access 2 a redundant pair · D1 add 2 leaves to Pod 2 · D2 add a firewall below Border 2 · D3 new group "Storage" between the two DCs · D4 add a leaf to Pod 1 (a nested group grows into its sibling, and then the DC grows) |
| Same intent calls | Every strategy gets the same scripted tool calls, so only the space handling differs. |
| LLM | **Claude Sonnet** (subagents, on the Claude subscription). It works through a CLI: `show` lists the layout as text (ids, positions, sizes, collisions); `apply` takes moves as JSON, and code checks them (up to 3 tries). |
| Code metrics | Overlaps; links through boxes; the element is where the user asked; % of existing elements moved; mean shift; sibling order kept; rows and columns kept aligned; area growth. |
| Judges | Opus and Sonnet, blind. One montage per case: BEFORE, then shuffled candidates A–G. Score 1–10 for "the change is where I asked, the result is clean, I still recognise my diagram". |

The strategies:

| Strategy | What happens |
|---|---|
| **push** (default before round 10) | The new box slides along the requested side until it is free. A container that grows pushes only the siblings it hits, which then cascade. |
| **sweep** (new) | The new box goes exactly where asked. Every sibling beyond the insertion line moves by the same amount, and this cascades up through parent containers. The canvas grows only right and down. |
| **tidy** | Insert, then run the code layout over the whole canvas (`tidy_layout`). |
| **partial LLM** | Insert where asked. Sonnet may move only the colliding boxes, their containers and neighbours within 120 px. Everything else is fixed. |
| **full LLM** | Insert where asked. Sonnet sees the whole canvas and may lay out all of it again. |

## 2. Results

### Round 1 (7 candidates × 10 cases, 2 judges; C6 left out, see §3)

| Strategy | Judges (1–10) | Where asked | Moved | Alignment kept | Area × |
|---|---|---|---|---|---|
| full LLM, run 1 | **7.00** | 10/10 | 31 % | 96 % | 1.15 |
| sweep | **6.72** | 9/10 | 39 % | 95 % | 1.20 |
| full LLM, run 2 | **6.72** | 10/10 | 33 % | 99 % | 1.20 |
| partial LLM (2 runs, identical) | 6.22 | 9/10 | 32 % | 93 % | 1.19 |
| push (old default) | 5.28 | 7/10 | 24 % | 91 % | 1.20 |
| tidy | **4.00** | 6/10 | **100 %** | 94 % | **1.79** |

Both judges gave the same order: Opus full 7.1 / sweep 6.8 / partial 6.4 / push 5.3 / tidy 3.7; Sonnet full 6.9 /
sweep 6.7 / partial 6.0 / push 5.2 / tidy 4.3.

### Round 2, after fixing the code bugs round 1 exposed (4 candidates × 10 cases, 2 judges)

| Strategy | Judges | Where asked | Moved | Alignment kept |
|---|---|---|---|---|
| full LLM (2 runs) | 6.50 / 6.50 | 10/10 | 36 % | 97–99 % |
| sweep, final (C3 and D3 re-judged after the group-size fix) | **≈ 6.8** (6.35 before that fix) | **10/10** | 42 % | **100 %** |
| push | 5.15 | 7/10 | 26 % | 91 % |

Re-judge on C3 and D3 (new group between two groups):

| Strategy | Score |
|---|---|
| full LLM, run 3 | 7.25 |
| sweep | 7.0 |
| full LLM, run 4 | 6.5 |
| push | **3.5** |

Sonnet as the layout LLM was accepted on the first try in all 40 full-layout runs, at about 5.8k tokens per case.

## 3. What we learned

**1. Re-laying out the whole diagram after an edit is the worst option.** `tidy` moved 100 % of elements, grew the
area by 79 %, put the new element in the wrong place in 4 of 10 cases, and scored 4.0. Users lose their mental map.
An edit must change the diagram locally.

**2. The old push-away code broke rows and ignored "where".**
- Pushing only the boxes that collide (C4, D2) moved one group out of its row, while the rest of the row stayed: alignment kept 64–75 %.
- Sliding a new group "until free" put "Security right of Core" past DMZ, and "Storage between the DCs" right of DC-B.
- Judges scored those cases 1–4.

**3. Sweep gives the best mental-map preservation, deterministically and for free.**
- **Rows and columns stay aligned: 100 %.** It shifts everything beyond the insertion line, across every row, so the grid and relative order survive.
- **Cost:** it moves more boxes (42 % vs 26 %), but by one uniform offset, and the judges read that as "my diagram, with room made".
- **Growth direction:** right and down only. If the blocker is above or to the left, the new element and everything after it move instead, and the top-left of the user's diagram never moves.

**4. A full LLM re-layout is as good as sweep, but no better.**
- **Where it won:** it chose sensible group sizes and positions where the code had bugs (the oversized new group in C3, the wrong copy position in C5).
- **Where it lost:** in 2 of 40 runs it moved a group to another row without being asked (C1 Management, twice). Judges punish that (4.5–5).
- **Cost:** one call and about 6k tokens per edit.

The right role for the LLM: an opt-in "re-arrange this area" request, not the default way to make room.

**5. Partial LLM repair is a trap.** When most boxes are fixed, the model can only compromise:
- it moved Pod 2 up next to the Spine (D4: 3.5);
- it moved Access down while Server room stayed, breaking the row (C4).

Both runs made the same choices: the constraint, not the model, decides the outcome.

**6. Most failures were code bugs the bench found, not strategy:**

| Bug | Fix |
|---|---|
| `update_nodes redundant=true` on plain canvases did nothing, but reported "made a redundant pair". **The agent told the user something false.** | A twin node `<id>b` "Label B" with the same links and an MLAG link, placed next to it. |
| `create_group` and `extend_site` always used the push code, whatever the mode | They call `makeRoom()` (the active strategy). |
| A new empty group started at 320×200, so sweep made room for a placeholder that was larger than the group ended up | It starts at one device slot (198×140) and shrinks to its first node (`shrinkToContent`). |
| `extend_site` put the copy 64 px from the source, so it landed half on the neighbour, and sweep then pushed the wrong way | It sits 40 px from the source (the group gap), and sweep shifts the rest. |
| Sweep moved blockers that were above or to the left up/left, onto the title | The canvas grows right and down only. |
| Live S09: a new group that received an existing node via `move_nodes` kept its placeholder width | Moving nodes into an empty group shrinks it around them. |

**7. Link routing is the next weak point.**
- Once boxes are in good places, the judges' complaints are about links: detours, jogs, a DCI line grazing a new group.
- C5 (copying a site with its external links) stayed at 4–5 for every strategy.
- That is a routing problem (round 6 territory), not a space problem.

## 4. Decision

- **Plain canvases:** default `DIAGRAM_SPACE=sweep`.
- **Rollback:** `DIAGRAM_SPACE=push`.
- **Experiments only:** `raw` (insert and leave collisions).
- **Not affected:** annotations, moves and engine (Tier Rails) docs still slide to a free spot. Engine docs are laid out by the engine, and user pins stay put.
- **The LLM layout pass** (`llm.ts`: full canvas as text, moves as JSON, code validates) stays an opt-in for "re-arrange / tidy this area for me". It is not wired into the copilot yet.

## 5. Limitations

- Two hand-built canvases, 10 edits; 2 runs for the LLM strategies; the code strategies are deterministic.
- Judges are LLMs looking at montages, not real users. Several candidates looked identical, which compresses the differences.
- Not tested: engine docs with user pins that block growth; very large canvases; an LLM choosing a strategy itself; a sweep followed by an LLM polish.
- A group that loses members does not shrink, so it keeps an empty area (live S09, Server room). Compaction on removal is future work.
- The "full LLM" here gets positions as text. With Gemini Flash instead of Sonnet the result may differ (not measured).
