fix(critic): the PO exception request hands the signing step as the copy-safe block, never a line the agent assembles (C34-F1b)

po-exception-request in signature mode only said "hand the PO exactly this
one line: po-human-approval.mjs sign-intent --repo-root <repo> --request
<requestPath>", so the agent filled the placeholders by hand and the PO got
one raw line a terminal wraps. The written result now carries poCommand,
the shared renderPoTerminalCommand block (criticPoExceptionSignBlock in
lib/critic-po-exception-host.mjs), and the CLI prints it on stderr below
the JSON; the next text names that block.

AI-Assisted: true
Dispatch: stage-0 (elephant)
