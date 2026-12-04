# Blind judge task — network architecture diagrams

You are a senior network architect AND information designer reviewing auto-generated network diagrams.
Read the USER REQUEST file named in your task, then Read EVERY PNG in the batch folder (use the Read tool on each image).

Calibration: `ANCHOR-7.png` is a reference diagram (for a different-or-same request) that deserves overall ≈7/10;
`ANCHOR-3.png` deserves overall ≈3/10. Use them only to calibrate your scale — do not score them.

Score EACH non-anchor diagram independently on an absolute 1–10 scale:
- layout: readability, alignment, tier hierarchy (top→bottom makes sense), crossings, clutter, grouping
- completeness: does it cover everything the user request asks for (devices, flows, BoM, risks, etc.)?
- correctness: technical soundness (Arista model choice, topology, redundancy, flows make sense)
- style: visual polish, consistent colours/legend, labels readable, not truncated
- overall: would you hand this to a customer/CTO as-is? (holistic, not an average)
Plus one short sentence: the single biggest problem.

Be discriminating: use the full range; ties are allowed but should be rare.
Write ONLY a JSON object to the output path:
{"<CODE>": {"layout":n,"completeness":n,"correctness":n,"style":n,"overall":n,"problem":"..."}, ...}
where CODE is the file name without .png (e.g. P11A). Then reply "done".
