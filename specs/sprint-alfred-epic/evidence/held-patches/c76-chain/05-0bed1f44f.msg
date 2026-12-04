fix(guard): C76 P1 the proof-wait admission no longer depends on reply text the host never persists

On Claude, the reply text before a tool call is never written to the
transcript, so the old visibility check could not pass while the text and
the wait were in one message (P-1, four refusals in the C75 push session).

The wait is now also admitted when the current turn holds a successful
plugin-script result that carries the sign-and-wait pair for this proof
and, if the wait names one, its subject. The Stop check then holds the turn
once if the final text lacks the signing command, or for a merged acceptance
proof its test list. The NOT-SHOWN refusal names the measured cause. The
Codex and Antigravity rules are unchanged.

AI-Assisted: true
Dispatch: C76-P1-THE-PROOF-WAIT-ADMISSION-NO-LONGER-DEPENDS-ON-REPLY-TEXT-THE-HOST-NEVER-PERSISTS (goldfish)
