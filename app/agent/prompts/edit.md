## Task: edit the diagram with IR ops (one answer, no follow-up)

You receive the CURRENT diagram DSL and a change request from the user. Return the ops that implement exactly that change
(ops format below). Untouched lines stay byte-identical so the rest of the layout does not move. `delete_line {match}`
is available here because the user asked for the change; use it only when the request removes something.
