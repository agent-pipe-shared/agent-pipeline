fix(briefing,resume-hint): refuse contradictory prose budgets and preserve pre-git or thread-id Codex resume delivery

- Add assertConsistentProseBudget in dispatch-briefing-build.mjs so build and probe refuse DBG-PACKAGE-BUDGET-CONTRADICTION when package prose (goal, stops, forbidden) hardcodes a tool-call cap or checkpoint call number that disagrees with section 6's authoritative role cap, while admitting percentage-only checkpoint references and matching caps.
- Stage pre-git Resume-Hint card-digest records under scratch/.resume-hint-card-digest.json when .git does not exist yet at capture time, and promote that staged digest into .git/agent-pipeline/resume-hint/card-digest.json once Git is initialized, without fabricating digests for unrecorded raw card files.
- Fall back to resolveModelRoleHostSessionIdentity (CODEX_SESSION_ID / CODEX_THREAD_ID) in the CLI entrypoint of hooks/codex-session-start-hint.mjs when --runner codex is explicitly configured and stdin omits session_id, keeping Claude and signal-less invocations fail-closed.

AI-Assisted: true
Dispatch: stage-0 (elephant)
