# Round 2 — deeper tests (2026-12-04)
LLM stand-in: Claude Sonnet subagents (one fresh agent = one model call). Engine fixed: tier-rails (all formats convert into it).
Prompts: P1 Netflix, P2 YouTube, P3 AI cluster (new), P4 small simple DC (new; over-engineering check).
Axis A — output format (one-shot, same knowledge in prompt): A-dsl (control) | A-json | A-yaml | A-mermaid      x P1-P3 x2 reps (+P4 x1)
Axis B — prompt richness (DSL one-shot): B-noplan | B-noexample | B-lean                                     x P1-P3 x2
Axis C — orchestration (DSL): C-patch (1 guarded lint patch) | C-vision (render PNG -> critique -> 1 patch) |
         C-agent (tool loop, catalog inline, no-deletion guard, lint v2) | C-2stage (brief -> DSL, both see prompt) |
         C-bestof3 (select from 3 one-shots by lint v2 and by judge)                                         x P1-P3 x2
Axis D — editing an existing diagram ("add region/PoP, swap models, highlight path"):
         D-dsl-rewrite | D-dsl-ops (patch ops) | D-rfjson (edit raw React Flow JSON directly, owner's current way) x base P1,P2 x2
Metrics v2: hard-error lint (overlaps, edge-through-node, group overlap, containment), crossings excl. intended mesh fans,
            automatic requirement-keyword coverage per prompt, content counts; + tokens/latency/calls from traces.
Judging: absolute 1-10 scores per dimension in batches <=8, two judges (Opus+Sonnet), anchor images in every batch
         (round-1 tier-rails = "7/10 reference", baseline = "3/10 reference").
