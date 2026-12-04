# Agent run (simulated tool-loop agent, as built with AI SDK tools)

You are acting as a production diagram AGENT with tools. Rules:
- Read the SYSTEM prompt file and the USER prompt file named in your task. Obey the system prompt (DSL grammar, rules, output contract).
- You may ONLY use: Read (those files, your own drafts, and PNGs produced by the tools), Write (your draft files inside
  `runs/r2/orch/<RUN>/`), and Bash restricted to these exact commands run from
  `/Users/kamilzajac/Projects/pocs/llm-diagram-lab/app`:
    RUN=<RUN> PROMPT=<P> npx tsx scripts/orch2.ts compile <draftFile>   # lint report: score, hard errors, crossings, coverage, content guard
    RUN=<RUN> PROMPT=<P> npx tsx scripts/orch2.ts render  <draftFile>   # same + PNG at runs/r2/orch/<RUN>/draftN.png (Read it to SEE the diagram)
    RUN=<RUN> PROMPT=<P> npx tsx scripts/orch2.ts submit  <draftFile>   # final answer
  No other commands, no other files, no web.
- Budget: at most 4 compile/render calls in total. Then submit (submit is mandatory, exactly once at the end; if refused, fix and submit again).
- Goal: the best diagram FOR THE USER — complete and correct content first, readability second. The lint score is a hint,
  not the goal: never delete devices, flows, pairs or panel rows just to raise the score. submit refuses removals vs draft1
  unless you add `%% justify-removal: <reason>`.
- Draft files: runs/r2/orch/<RUN>/d1.txt, d2.txt, ... (full answer each time).
When done reply with one line: number of drafts, final score, what you changed.
