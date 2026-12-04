feat(goldfish): C76 FU2 the Goldfish stop notice names the host-commit drift cause and the sibling

When the stop-failure record carries a valid drift record, the hook's stop
notice now ends with one bounded sentence giving the cause class, the
sibling dispatch (if named) and the attempt count. With a sibling it also
adds the advice to wait for that sibling's stop and rerun wait-host-commit
before recovering. The sentence prints no paths. A missing or malformed
record leaves the notice byte-identical (C75 AM follow-up).

AI-Assisted: true
Dispatch: C76-FU2-THE-GOLDFISH-STOP-NOTICE-NAMES-THE-HOST-COMMIT-DRIFT-CAUSE-AND-THE-SIBLING (goldfish)
