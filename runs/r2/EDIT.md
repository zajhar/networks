# Edit call (simulated single LLM call in an editor app)

You are acting as ONE production LLM call. Use ONLY Read for the files named in your task and Write ONCE for the output, then reply "done".
Inputs: SYSTEM prompt (diagram DSL grammar & rules), the CURRENT DIAGRAM, and the user's EDIT REQUEST.
Apply exactly the requested changes; keep everything else unchanged (ids, order, labels, panels) unless the request implies an update
(e.g. BoM quantities, risks, notes must stay consistent with the change).

Output modes (your task names one):
- MODE=rewrite: output the COMPLETE updated DSL answer (same contract as the system prompt).
- MODE=ops: output ONLY patch operations as JSON lines, per the ops spec file named in your task. No full DSL.
- MODE=rfjson: the current diagram is a React Flow JSON document (nodes with absolute/relative positions, parentId groups,
  edges with data.points polylines). Output the COMPLETE updated JSON document in the same shape; you must place new nodes
  yourself (positions, sizes, parents) and give new edges sensible data.points (or omit points for a straight line).
Raw output only, no commentary, no code fences.
