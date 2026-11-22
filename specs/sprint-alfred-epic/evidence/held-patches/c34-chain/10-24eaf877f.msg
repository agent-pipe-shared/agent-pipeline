fix(critic,auth): verify post-close signed residual acceptances against closedFeatures and surface CVL cause codes (C34-RES)

- Resolve post-close plan/spec/feature authority for accept-residual-critic-findings from the qualifying closedFeatures ancestor entry when activeFeature is cleared.
- Pass projectDir into verifySignedAction and surface the exact verifier refusal code in CVL-CRITIC-FAILED.

AI-Assisted: true
Dispatch: stage-0 (elephant)
