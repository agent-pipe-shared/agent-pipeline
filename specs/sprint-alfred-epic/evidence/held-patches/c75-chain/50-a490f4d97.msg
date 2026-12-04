feat(close): C75 AB the PO decides accepted security findings in the acceptance and open items reach the backlog

PO tile V2 on the Claude Windows greenfield 070_15 report. A security
triage receipt `accepted-with-reason` is now an agent proposal
(decidedBy: agent-proposal; older rows read unrecorded). The chat and
signature acceptance cards list every proposed dismissal; the signed or
chat-cleared acceptance records the PO decision with the acceptance digest
in specs/<feature>/evidence/security-triage-decisions.json. An undecided
dismissal is a named open item in the close result and a
SECURITY-TRIAGE-NOT-DECIDED notice at push, never accepted. V9: open
checks and security items become backlog/items/*-open-minor-* files, and
backlog/items/ is created when backlog/ or a handover exists. Both signing
stops state the proof-wait order.

AI-Assisted: true
Dispatch: stage-0 (elephant)
