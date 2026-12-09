# 37. Round 11: a hybrid engine for edits without room (code sweep + LLM polish?)

**Question.** Round 10 made code sweep the default for making room (`36-making-room.md`). Sweep only ever opens
space: after several edits the canvas keeps the gaps of removed elements and of rows that were shifted for someone
else. Would a **hybrid** do better? In a hybrid, code makes room and an LLM then polishes the result inside hard
limits. The alternatives are a deterministic **code compaction**, or one free **LLM re-layout at the end**.

**Answer.**
- **Sweep needs a clean-up step.** Without one it drops to 4.3–6.3 on a series of 7 edits.
- **Code compaction and a guarded LLM polish score the same** (≈ 7.1 each on series, ≈ 6.4–6.5 on single edits).
  The LLM costs one call per edit and adds nothing measurable.
- **One free LLM re-layout at the end loses** (5.75): it re-arranges the user's diagram.

Code compaction is now the default after every write on plain canvases (`compactAfter`). The guarded LLM polish stays
an opt-in. If it is ever wired in, run it only when the canvas grew a lot: that scored 7.0 with 3 calls instead of 14.

Code:
- `src/copilot/geometry.ts`: `compactAfter`, `compaction.on`, and a placement fix.
- Bench: `app/scripts/r11/`.

Data: `runs/r11/`. Decision: ADR 0005.

## 1. Bench

| What | How |
|---|---|
| Single edits | The 10 round-10 cases (C1–C6 campus, D1–D4 two DCs) on tight canvases |
| **Series (new)** | **S1** campus, 7 requests: add a server · new group "Security" right of Core plus a link · a device below Edge 1 · **remove** a group and a device · add Core 3 · make Access 2 a pair · add a WLC. **S2** two DCs, 7 requests: 2 leaves · new group "Storage" between the DCs · a firewall below Border 2 · **remove** a pod · a leaf · a server · a border router. |
| Room | Every arm uses code sweep to make room, except `push` (the old default) |
| LLM | **Claude Sonnet** (subagents on the Claude subscription). It works through a CLI (`scripts/r11/cli.ts`): `show` prints the requests, the whole canvas as text (ids, positions, sizes, links, current crossings and link length) and the job; `apply` takes JSON moves |
| **Guard for the polish** (code) | Rejects any of these: an overlap or a child outside its group; more links through boxes; an unmet request; two siblings that **swap left and right or change row**; aligned group edges that are no longer aligned; a canvas that grows more than 2 %. Up to 3 tries, then the code result is kept. |
| Judges | Opus and Sonnet, blind, montages (BEFORE plus shuffled candidates; identical results are shown once). Two rounds. |

The arms:

| Arm | What happens after each edit |
|---|---|
| `push` | Old default (slide plus push what is hit) |
| `sweep` | Round 10 default, nothing else |
| `compact` | Sweep, then **code compaction**: groups shrink to their content; an empty band across the **whole** sibling set (an empty column or row) closes to the 40 px group gap |
| `compact2` | `compact` plus row packing: each box slides left in its own row unless its left edge is aligned with another row |
| **H1** | Sweep, then a **guarded LLM polish** after every edit |
| **H3** | Sweep, then a guarded LLM polish **only when triggered**: the canvas grew more than 1.25× since the last polish, or the aspect ratio is above 3:1 |
| `fend` | Sweep every edit, then **one free LLM re-layout** at the end of the series (gates only, no guard) |
| `full` | Single edits only: the round-10 full LLM re-layout (for reference) |

## 2. Results

### Blind judges (1–10, mean of Opus and Sonnet)

| Arm | Series, round 1 | Series, round 2 | Single edits, round 1 (C4 C5 C6 D2) | Single edits, round 2 (C2–C6, D2) |
|---|---|---|---|---|
| **H1** (LLM polish every edit) | **7.25** | 7.0 | 6.75 | **6.29** |
| **compact** (code) | 6.75 | **7.5** | **6.88** | 5.92 |
| H3 (LLM polish when triggered) | 7.0 | — | — | — |
| compact2 (code, row packing) | — | 6.75 | — | 6.25 |
| full LLM (single edits) | — | — | 6.31 | — |
| sweep alone | 6.25 | **4.25** | 6.12 | 5.75 |
| fend (free LLM re-layout at the end) | 5.75 | — | — | — |
| push | **3.25** | — | — | — |

- **Per series in round 1:**
  - S1: H1 7.5 / 6.5 (two runs), H3 7.5 / 6.5, compact 6.0, fend 6.0 / 5.5, sweep 5.5, push 3.5.
  - S2: H1 7.5 / 7.5, compact 7.5, sweep = H3 7.0 (in S2 the LLM changed nothing when triggered), fend 6.5 / 5.0, push 3.0.
- **Judge variance:** the same document got 6 in one round and 8 in the other (D2 compact). Differences under about
  0.5 are noise.

### Metrics after 7 edits

| Arm | Series | Requests unmet | Size | Alignment kept | Order kept | Link crossings | Link length |
|---|---|---|---|---|---|---|---|
| push | S1 / S2 | **1 / 2** (Security not next to Core; Storage not between the DCs; Border 3 rolled back) | 1680×708 / 2552×964 | **44 / 75 %** | 86 / 95 % | 17 / 0 | 5944 / 3507 |
| sweep | S1 / S2 | 0 / 0 | 2050×708 / 2558×964 | 100 / 100 % | 89 / 100 % | 18 / 0 | 6763 / 4405 |
| compact | S1 / S2 | 0 / 0 | 1892×684 / **2124×940** | 100 / 100 % | 89 / 100 % | 12 / 0 | 6510 / 4345 |
| compact2 | S1 / S2 | 0 / 0 | **1626×684** / 2124×940 | 100 / 100 % | — | 12 / 0 | 5882 / 4345 |
| H1 (run 1) | S1 / S2 | 0 / 0 | 1590×708 / 2124×964 | 100 / 100 % | 96 / 100 % | 13 / 0 | 5965 / 4393 |
| H3 | S1 / S2 | 0 / 0 | ≈1470×708 / 2558×964 | 100 / 100 % | 93 / 100 % | 13 / 0 | 6410 / 4405 |
| fend | S1 / S2 | 0 / 0 | 1422–1622 / 1540–2124 | **78–100 / 50–100 %** | **75–93 / 89–95 %** | 16–18 / 0 | **5040–5811 / 2515–2850** |

- **The free LLM re-layout makes the shortest links and the smallest canvas, but loses the judges.** It reorders
  devices (Access 3 before Access 2), puts pods into a 2×2 grid, and moves WAN to the top centre or Management to
  another row. "Re-arranged" costs more than "compact" earns.

### LLM behaviour

- **Guard:** across every guarded polish (28 in H1, 6 in H3, 20 on single edits), Sonnet stayed inside the limits on
  the first try. The guard rejected nothing. Stating the limits in the prompt was enough for Sonnet; the guard is
  still the backstop that makes the polish safe to auto-apply.
- **H1:** 14 of 28 polishes were real changes and the other 14 were `{"moves":[]}`. The real changes:
  - closing gaps left by sweep in other rows (Management stranded far right);
  - shrinking DMZ or DC-B after a removal;
  - re-aligning a firewall under its anchor;
  - fixing the WAN group that code had shifted to x = −4.
- **H3:** triggered at 3 of 14 steps, with 1 real change per run (after the removal step).
- **Cost:** a polish is about 3–5k tokens. A series costs 7 calls with H1 and 3 with H3.

## 3. What we learned

**1. Sweep alone is not enough for a series of edits.** It only opens space. After removals the room stays, and every
sweep shifts all rows beyond the insertion line, so rows that did not need room get gaps. Judges scored sweep alone 4.25–6.25 on
series, against about 7.1 with a clean-up step.

**2. Deterministic code compaction captures most of the hybrid's value.**
- What it does: groups shrink to their content, and empty bands across the whole sibling set close.
- Score: series 6.75 / 7.5 vs H1 7.25 / 7.0; single edits 6.88 / 5.92 vs 6.75 / 6.29.
- Cost: no model call, deterministic, testable, and order and alignment are kept by construction.

**3. The guarded LLM polish is safe, but it is not better.**
- With the guard (row, order, alignment, no growth) the LLM cannot hurt: it was never rejected and never lost to
  sweep.
- Its only reliable extra over code is selectively closing a row gap. Code row packing (`compact2`) does the same
  mechanically and won some cases (C3 8.0, C6 7.5), but it lost others because it breaks column alignment (S1 5.5,
  C5 3.0).
- The selective choice ("this gap is wasted, that one keeps a column") is the one thing the LLM adds. The bench is
  too small to show that it pays for a call per edit.

**4. If an LLM polish is used, trigger it; do not run it after every edit.** H3 called the LLM at 3 of 14 steps and
scored 7.0, against 7.25 for H1 with 14 calls. Most H1 calls returned "no change".

**5. A free LLM re-layout of the whole diagram loses, even after many edits** (5.75). It produced the best numbers
(shortest links, smallest canvas) and the worst recognisability. That is the same lesson as round 10 (tidy 4.0): users
judge an edited diagram by "is it still mine".

**6. Push fails on series:** 3.25. Requests were placed wrong, rows were broken (alignment 44 %), and one edit was
rolled back.

**7. A bug found by the LLM:**
- A wider device (a firewall, 160 px) placed below a narrower one (150 px) was centred and started left of the group
  padding.
- `fitContainers` then shifted the whole group left by 4 px, to x = −4, and its alignment with the row below broke.
- Every LLM polish fixed it, and so did code compaction indirectly.
- Fixed: placement inside a group never starts before the padding.

## 4. Decision (ADR 0005)

| Item | Decision |
|---|---|
| `compactAfter` | On by default after every write on plain canvases. Rollback: `DIAGRAM_COMPACT=off`. It is more conservative than the bench `compact`: it only touches the containers on the parent chains of what changed, plus the top level. A group keeps the slack it had before. A band closes only to `max(40 px, its width before the edit)`, so a user's own white space is never closed. |
| Placement fix | A box placed inside a group never starts left of or above the padding. |
| Guarded LLM polish | Not wired in. If it is: trigger it (H3), use the guard from `scripts/r11/lib.ts` (`guard`) and auto-apply only guarded results. |
| Full LLM re-layout | Only when the user asks for a re-arrangement, shown as a proposal. |

## 5. Limitations

- Two series, 10 single edits, two LLM judges with noticeable variance (±1–2 on the same document between rounds).
  H1 and compaction are tied within that noise.
- The polish LLM was Claude Sonnet. Gemini Flash (the product model) was not tested as a polisher.
- The product `compactAfter` was checked on the bench by metrics (sizes as bench `compact`: S1 1888 vs 1892, S2 2124 =
  2124), not re-judged.
- The bench docs were generated before the placement fix (all arms from the same code). After the fix, sweep alone
  no longer shows the −4 px shift.
- Not tested: engine docs (Tier Rails; the engine owns layout), user-resized groups beyond "keep the slack", and long
  series of 20+ edits.
