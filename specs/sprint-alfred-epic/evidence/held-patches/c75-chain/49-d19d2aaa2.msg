fix(guard): C75 AA shell writes to the State paths are refused and an empty legacy State never locks the project

Claude Windows greenfield 070_15 report. A shell write (touch, redirects, cp,
mv, ln, tee, rm, truncate, sed -i, git checkout/restore/rm, PowerShell
cmdlets) to .claude/pipeline-state.json or project/pipeline-state.json is now
refused like a write-tool write and names the sanctioned writer
pipeline-state.mjs. An empty or whitespace-only legacy State next to neutral
authority reads ready (legacyStateLeftover); exactly `rm [-f]
.claude/pipeline-state.json` of that blank file is admitted in every
lifecycle, and the not-ready refusal and a ready advisory name it.

Cases C73GF018-020 and PAT39.

AI-Assisted: true
Dispatch: stage-0 (elephant)
