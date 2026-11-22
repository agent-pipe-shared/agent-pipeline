fix(critic): enforce Re-Critic delta scope boundary and auto-strip authorship dispatch records (ADR-0116, C34-DELTA)

- Place mandatory Re-Critic delta boundary below COPY EVERYTHING BELOW THIS LINE so Claude and Codex receive the same delta constraint as Antigravity.
- Scope AC_IDS on ordinal >= 2 rounds and auto-strip matching dispatch records into DISPATCH_LIST_PATH to prevent false trajectory_verdict 'not verifiable' loops.

AI-Assisted: true
Dispatch: stage-0 (elephant)
