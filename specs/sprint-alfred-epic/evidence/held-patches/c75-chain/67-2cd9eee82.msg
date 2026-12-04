fix(guard): C75 AO mkdir of a product directory before the plan approval is refused with the approval route

PO tile 2026-12-03 (follow-up of C75 AE; the Claude Windows greenfield
070_15 hit this lane 7 times). The devplan shell lane counts mkdir (plain,
-p, -m) and PowerShell New-Item -ItemType Directory as a directory create,
so in a draft lifecycle a product mkdir is refused with AE's plan-approval
route and names the directory. Still admitted: mkdir -p under scratch/ and
.claude/worktrees/, the intake and partial-lifecycle scratch mkdirs, and
every mkdir in the implementation phase.

mkdir is deliberately NOT added to the shared WRITE_EXECUTABLES: the
unparsed-command fallback of the protected-test-path lane would newly
refuse any command that merely names mkdir (pinned).

Cases: the C75-AO block in guard-devplan.test.mjs, one pin in
protected-test-paths.test.mjs.

AI-Assisted: true
Dispatch: stage-0 (elephant)
