fix(guard): C76 FU1 the PowerShell md and mkdir aliases follow the write rules

PowerShell `md` and `mkdir` (bare words only) are classified as the New-Item
directory form. The dev-plan lane reads their -Path, the -Force, -WhatIf
and -Confirm switches and a backslash separator, and parses the PowerShell
tool with the Windows grammar. `md app` through the Bash tool is now refused
in the draft lifecycle with the approval route, as `mkdir app` already was.

Not delivered: mkdir of a protected test path is still not judged by the
protected-test-path lane. That needs lib/protected-test-paths.mjs (a
parsed-only mkdir set plus an mkdir operand rule with the -m skip). The
measured recipe is in the held-patch notes; it follows as its own slice.

AI-Assisted: true
Dispatch: C76-FU1-MKDIR-OF-A-PROTECTED-TEST-PATH-AND-THE-POWERSHELL-MD-MKDIR-ALIASES-FOLLOW-THE-WRITE-RULES (goldfish)
