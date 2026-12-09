# LLM → network diagram: what we tested and what we learned

This is a summary for people who were not part of the project: what we built, how we measured it, and the results of
11 experiment rounds. Details, raw data and decisions are linked at the end of each section.

**Product.**
- A web app for network diagrams (Lucidchart/Excalidraw-like), with a built-in Arista device catalog and a React Flow
  canvas.
- An AI agent (Vercel AI SDK 7 + Gemini) turns a prompt into a readable diagram.
- A canvas copilot then answers questions about the diagram and edits it in chat.

**The short version:**
- The LLM decides **what** and roughly **where**.
- Deterministic code decides **exactly where** and **how lines run**.
- One rich generation call beats any multi-stage pipeline.
- For editing, an agent with **the right granular tools and visible feedback** beats both a minimal toolset and bulk
  text edits.

---

## How we measured (read this before the numbers)

| Aspect | How |
|---|---|
| Test prompts | **P1** Netflix-style Open Connect (PoPs, IXP/transit, AWS control plane, studio). **P2** YouTube-style video platform (2 DCs + 2 PoPs). **P3** 2,048-GPU AI training cluster. **P4** small company. Plus a synthetic 121-device ISP/CDN diagram and saved live generations. |
| Generator | R1–R5: Claude Sonnet stood in for Gemini (no key yet). Live from the end of R5: `gemini-3.1-pro-preview` (generation) and `gemini-3.8-flash` (copilot). |
| Judges | **Blind** LLM judges, always two (Opus + Sonnet). Images or answers are shuffled and keys are kept outside the judge's view. From R6 on, mostly **pairwise A/B** (same content, one factor changed), which is far less noisy than absolute scores. |
| Code metrics | Overlaps, links through boxes, crossings, label collisions, flow gaps; for editing, **structural checks plus a collateral-change check** on the final diagram model. |
| Noise | Two runs of the same variant differ by 0.6–0.8 points (of 10). Judge agreement (Spearman) is 0.43–0.58. **Treat absolute differences < 0.5 as ties.** Trust paired wins and losses, and agreement between both judges. |
| Cost | Every round is reproducible from `runs/rN/` (keys, scores, transcripts). Total Gemini spend for rounds 6–9 was about $25. |

---

## Results by question

### 1. What should the LLM output? (R1)

| Representation | Result |
|---|---|
| **Tier Rails DSL**: sites on a small macro grid, one line per tier row, `pair` / `xN` / `mesh` primitives; an engine computes geometry | **Best**, rank 1.5–2 of 8 |
| Area map (CSS grid-areas style) | Great on P2, weak on P1; worst engine in the R3 retest |
| Pixel or pin coordinates (LLM places) | Overlaps, cut labels, chaotic edges |
| Pure auto-layout (ELK) | Last: "spaghetti" between groups |

**Learned:** "structured freedom". The LLM owns semantics and composition (which sites sit side by side, tiers,
order, redundancy). Code owns geometry. → `knowledge/30-approaches-pros-cons.md` §1

### 2. Which serialisation? (R2)

| Format | Score |
|---|---|
| DSL | 5.80 |
| JSON | 5.92 |
| YAML | 5.92 |
| Mermaid-like | 5.08, clearly worse |

**Learned:** the format barely matters once an engine owns geometry. Pick by tooling: a DSL streams line by line, and
JSON with a schema parses guaranteed. Avoid Mermaid. → §2

### 3. What goes into the prompt? (R2–R3)

| Variant | Overall | Δ vs full prompt |
|---|---|---|
| Full prompt: rules + grammar + catalog + worked example + PLAN section | 5.80 | — |
| Without the worked example | 4.75 | −1.05 |
| Without the PLAN section | 5.00 | −0.80 |
| Slim prompt: grammar and catalog only | 4.50 | −1.30 |
| More flows allowed in the diagram | — | ≈ −0.45 (clutter) |

**Learned:** the rich master prompt is the biggest LLM-side lever, and the worked example matters most. → §3

### 4. How to orchestrate generation? (R1–R3, R8)

| Approach | Result |
|---|---|
| **One call**: requirement checklist + PLAN + IR in one answer | Baseline; best or near-best every round |
| One call + "what is still missing" checklist feedback | **+0.8 to +1.0**, the only feedback with a large effect (partly oracle) |
| 2–3 stage pipelines (brief → topology → diagram) | Worst or near-worst in R1 and R2 |
| **R8:** design brief call → topology call, where the brief is context only and call 2 sees the full prompt | **3/11/2 and 4/12/0, −0.8**, both judges agree |
| Planner + parallel per-site writers + merge | Broke at the seams; no gain after fixing |
| Free agent loop optimising a lint score | Deleted content to raise the score (Goodhart) |
| Best-of-N with an LLM selector | Position bias; worse than the mean |

**Learned:** splitting generation always lost. In R8 the reason was concrete: the brief made decisions that contradict
the request (it merged fabrics the user asked to keep separate, and chose a switch outside the allowed list), and call
2 obeyed the brief over the user. A thinking model already designs internally inside one call.
→ `knowledge/34-two-stage-brief.md`

### 5. Who computes geometry, and how does an LLM see it? (R4–R5)

| Approach | Result |
|---|---|
| LLM places nodes blind | Worse than code |
| LLM routes edges | Not viable: 4–7 links through boxes |
| **Code layout → one LLM placement correction → code re-routing** | +0.33 to +0.83, **0 losses in 24 pairs** |
| Feedback to the LLM as a **text geometry report + ASCII map** (~950 tokens) | **Best (6.00)**; constant cost on any diagram size |
| Feedback as a full screenshot | 5.67; unreadable on big diagrams |

**Learned:** never show pixels. Describe the layout as text with ids and numbers. → §6–7

### 6. How should lines run? (R6)

| Style | Result |
|---|---|
| **Structure-aware `auto`** (comb for trees, labelled bus for meshes of ≥8 links, right-angled management links, straight X for redundant pairs) vs the old straight/orthogonal hybrid | **12 W / 2 T / 0 L, +1.86** (tuning); 7 W / 4 L / 1 T (held-out) |
| Octilinear (metro style) | Lost links |
| Orthogonal everywhere | Tangled shared tracks |

**Learned:** two links must never share a segment; that is the worst readability problem in every round. Steep
crossings are cheap. → `knowledge/32-edge-styles.md`, ADR 0001

### 7. How should nodes be placed? (R7)

| Variant | Result |
|---|---|
| Mirror the sibling DC so the DCI ends face each other (AVD convention) | **8 / 0 / 0, +1.25** |
| Link labels aligned per row pair and moved off crossings | **8 / 3 / 1**; label collisions 10 → 0 |
| Reorder a row only when crossings drop | 3 / 1 / 0, +0.75 |
| Hosts follow their uplink switch | p2 evidence; kept |
| **Final set vs the old engine** | **13 / 5 / 2, +0.60** |
| Site boxes fitted to their content | 3 / 9, **−0.75**, removed |
| Adaptive tier gaps | 1 / 6 / 3, −0.60, removed |

**Learned:** a single-image critique asks for compactness, but side-by-side judges reward an aligned grid. Test
"fixes" pairwise before adopting them. → `knowledge/33-layout-aesthetics.md`, ADR 0002

### 8. How should an existing diagram be edited? (R2, live, R9)

R2, edit formats, same content changes:

| Edit format | Result |
|---|---|
| Ops on the IR | Reliable: 0 of 82 failed |
| React Flow JSON edits | 8× larger and error-prone |

Live (Gemini Flash copilot, 17-turn suite): **17/17** after fixes. The suite covered questions, edits, approvals, an
ambiguous request and prompt injection.

**R9**, hard bench: 21 compound edits with a collateral check, 7 questions, 18 variants, 2–3 runs each.

| Variant | Edit pass | $ / run |
|---|---|---|
| Copilot before R9 (18 granular tools) | 81 % | 0.65 |
| Fewer tools (10) | 74 % | 0.35 |
| Raw IR + one bulk edit tool | 62 % | 1.01 |
| One call, no agent (Flash / Pro) | 16 % / 2 of 10 completed (11 of 21 timed out) | 0.80 / 0.72 |
| More thinking / Pro as copilot | 79 % / 76 % | 1.00 / 1.25 |
| + the missing tools (flow, panel row, pair toggle) | 90 % | 0.44 |
| **+ missing tools + consistency feedback + turn log + sequential dependent writes** | **100 %** (63/63) | **0.40** |

**Learned:**
- The failures were missing capabilities and invisible side effects, not the number of tools.
- Two loop traps showed up:
  - an instruction re-applied after every snapshot refresh ("double X" grew 100 → 100 000);
  - parallel dependent writes undoing each other.
- Each fix alone moved little; together they took the copilot from 81 % to 100 %, and it got cheaper.
- Understanding questions were near-perfect in every variant: understanding is not the bottleneck, editing is.

→ `knowledge/35-agentic-editing.md`, ADR 0003

### 9. What to do when an edit has no room? (R10)

Tight canvases, 10 edits that do not fit, 5 strategies. **Claude Sonnet** was the layout LLM, and blind Opus and
Sonnet judges scored the results.

| Strategy | Judges (1–10) | Element where asked | Alignment kept |
|---|---|---|---|
| **Code sweep**: insert where asked, shift everything beyond the line (like inserting a spreadsheet column) | **≈ 6.8** | **10/10** | **100 %** |
| LLM re-lays out the whole canvas | 6.5–7.0 | 10/10 | 96–99 % |
| LLM repairs only the colliding part | 6.2 | 9/10 | 93 % |
| Code pushes only what it hits (old default) | 5.2 | 7/10 | 91 % |
| Code re-lays out everything (tidy) | **4.0** | 6/10 | moved 100 % |

**Learned:**
- An edit must change the diagram locally.
- Re-laying out everything destroys the user's mental map.
- Partial LLM repair forces compromises.
- A full LLM re-layout is only as good as a deterministic sweep; it costs a call and occasionally moves groups
  unasked.

The bench also found five code bugs. One of them was a "redundant pair" operation that reported success and did
nothing. → `knowledge/36-making-room.md`, ADR 0004, instructions in `MAKING-ROOM.md`

### 10. A hybrid engine: code makes room, an LLM polishes? (R11)

Two series of 7 edits (including removals) plus the round-10 single edits. Claude Sonnet was the polisher; blind Opus
and Sonnet judges scored two rounds.

| After each edit | Series (1–10) |
|---|---|
| Sweep, then **code compaction** (groups shrink, empty bands close) | **6.75 / 7.5** |
| Sweep, then **guarded LLM polish** (code rejects row or order changes, lost alignment, growth) | **7.25 / 7.0** |
| Same, but only when the canvas grew more than 1.25× (3 calls instead of 14) | 7.0 |
| Sweep alone | 6.25 / 4.25 |
| Sweep, then one free LLM re-layout at the end | 5.75 |
| Push (old) | 3.25 |

**Learned:**
- Sweep needs a clean-up step.
- Code compaction is as good as the LLM polish, for free.
- The guard never had to reject Sonnet.
- A free LLM re-layout makes the best numbers and the worst "is it still my diagram".

→ `knowledge/37-hybrid-room.md`, ADR 0005

---

## What is in the product now (defaults)

| Area | Default | How to roll back |
|---|---|---|
| Generation | One Gemini Pro call (requirements + PLAN + DSL), code validation, coverage step | — |
| Lines | `auto` edge styles | `DIAGRAM_EDGES=hybrid` |
| Layout | mirror, aligned labels, crossing-aware reorder, uplink weights | `DIAGRAM_LAYOUT=classic` |
| Copilot | Flash, 20 tools, `tools2,consist,turnlog,seq` | `DIAGRAM_COPILOT_X=none` |
| Making room on plain canvases | sweep (insert where asked, shift the rest) | `DIAGRAM_SPACE=push` |
| Giving room back after edits | compaction (shrink to old slack, close empty bands the edit opened) | `DIAGRAM_COMPACT=off` |

## What we never managed to fix, or did not test

- **Very big diagrams** (100+ devices) need views: a site overview plus per-site expansion. No layout trick fixed one
  screen.
- **Judges are LLMs.** No real-user study yet, and most later rounds had no fresh held-out set.
- **Untested:**
  - a design brief the *user* approves before drawing;
  - a requirement checklist (without decisions) feeding the coverage step;
  - screen-relative placement in mirrored sites;
  - harder understanding questions.
- **The production one-call edit path** (`editDiagram`) times out on Pro under load.

## Where to read more

| Topic | File |
|---|---|
| All approaches with pros and cons | `knowledge/30-approaches-pros-cons.md` |
| The recommended pipeline (recipe) | `knowledge/31-RECIPE.md` |
| Rounds 6–11 in detail | `knowledge/32…37-*.md` |
| Decisions | `knowledge/adr/0001…0005` |
| Live Gemini validation | `runs/live/REPORT.md` |
| Golden rules for the whole agent (generation and editing) | `GOLDEN-RULES.md` |
| Golden rules for the ideal editing agent, step by step | `GOLDEN-RULES-EDITING.md` |
| Instructions: editing when there is no room | `MAKING-ROOM.md` |
