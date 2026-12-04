fix: C75 M1 the Codex stop waits for the registry lock before it reads the pending record, a lost association binds only from the child's own contract, and the Codex prepare prints the covered host-commit wait

R-17 (Codex Goldfish return lost with NGHS-CODEX-PENDING-MISSING): the writer
was already atomic; the stop read now waits for a held lock like the Claude
stop, the start bind waits too, and a lost association binds late only when
agent type, model, dispatch id and candidate commit all equal the binding.
T-C9 follow-up: the Codex prepare passes its host-commit wait through the
onboarding consent cover. Held patch c75-m1 by Goldfish
C75-M1-THE-CODEX-PENDING-RECORD-IS-SAVED-ATOMICALLY-AND-RESOLVED-ON-RESUME.

AI-Assisted: true
Dispatch: stage-0 (elephant)
