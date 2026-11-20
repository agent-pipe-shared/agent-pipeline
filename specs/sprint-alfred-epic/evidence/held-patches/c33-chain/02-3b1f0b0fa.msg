fix(approval): the signing command ends the message and the wait runs as a background call whose exit wakes the next turn

A PO reported that the signing command appeared only after the blocking proof wait of the same turn, that is after the signature had to exist. Every signing step told the agent to hand over the sentence and run the blocking wait in the same turn. The instruction now has the agent end its message after the sentence and start the wait as a background call; the exit of that call wakes the next turn. A runner without such a wake, or a refused background call, keeps the in-turn wait. The fragment the five callers rewrite stays verbatim, the timeout repair says to start the repeat the same way, and the push-approval reference and the happy-path pin follow.

AI-Assisted: true
Dispatch: stage-0 (elephant)
