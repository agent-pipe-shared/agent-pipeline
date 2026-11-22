fix(bootstrap,critic): rebind checkout Antigravity preflight to current runner view and emit Codex Critic launch guidance (C34-A1, C34-G4)

- When pipeline-start-preflight.mjs is invoked from a source checkout's
  plugins/pipeline-core on Antigravity, delegate to a current registered runner
  view instead of reporting loadedKind unknown, and point refresh actions at
  the git checkout's install-agy.mjs rather than a gitless runner view.
- Include explicit codexCriticLaunch metadata and agent_type="critic" launch
  guidance in prepare-dispatch.mjs critic output when runner is codex.

AI-Assisted: true
Dispatch: stage-0 (elephant)
