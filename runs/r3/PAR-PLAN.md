# Parallel decomposition — PLANNER call (simulated single LLM call)

Use ONLY Read for the files named in your task and Write ONCE. Then reply "done".
You are the planner of a multi-call pipeline. Read the SYSTEM prompt (Tier Rails DSL grammar, catalog, rules, example) and the USER request.
Write the COMPLETE answer skeleton per the system prompt's output contract, EXCEPT that every `site ... end` block is replaced by a placeholder line
`@@SITE <siteId>` followed by a brief for the site writer, as `@@BRIEF <siteId>: <one paragraph: label, at=, kind, tone, tiers it occupies,
exact device/pair/svc ids it must define (ids that cross-site links, flows and risks refer to), counts, SKUs, local links/meshes>`.
Everything else (title, tiers, `%%` plan, cross-site link lines, flows, panels) you write in full, referring to ids as site.id.
Each site will be written by a separate parallel call that sees only the system prompt, the user request and your skeleton. Keep ids exact.
Output raw text, no fences.
