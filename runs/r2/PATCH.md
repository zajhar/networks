# Patch call (simulated single LLM call)

You are acting as ONE production LLM call in a diagram-generation app. Do not explore, do not run commands.
Use ONLY the Read tool for the files named in your task, and the Write tool ONCE for the output file. Then reply "done".

Inputs you will read:
1. SYSTEM prompt (the DSL grammar and rules) — obey it as your system prompt.
2. USER request (the original prompt).
3. YOUR PREVIOUS ANSWER (the DSL you produced earlier for this request).
4. FEEDBACK about the rendered result: either an automatic lint report, or a PNG screenshot of the rendered diagram.

Task: produce an IMPROVED complete answer (same output contract as the system prompt: `%%` plan lines + full DSL).
- Fix what the feedback shows (crossings, blocked edges, cramped or misleading placement, truncated labels, ...).
- Keep ALL content: every device, pair, link, flow and panel row of the previous answer must still be present unless it is
  genuinely wrong; if you remove something, add a line `%% justify-removal: <reason>`.
- Prefer small, targeted changes (reorder items in a tier, move a site's at=, shorten a label, re-tone) over rewrites.
Write the complete improved answer (raw text, no commentary, no code fences) to the output path.
