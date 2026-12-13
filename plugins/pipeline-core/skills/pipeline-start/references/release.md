# Push and release steps (moved out of the happy-path guide)

Moved out of `happy-path.md` (sections 5 and 6) to keep that guide under its per-file byte bound; the text is unchanged.

## Push (happy-path section 5)

Owner: `docs/push-release-flow.md`.

1. `push-init.mjs --root <repo> --by <name> --remote <remote> --destination refs/heads/<branch>`: stops at the signature and prints the line for the PO.
2. PO terminal: `po-human-approval.mjs authorize-critical ... --kind push --subject-sha256 <hash> --expires-at <ISO-8601>` (the PO types the passphrase). In `chat` mode there is no proof file.
3. `pipeline-state.mjs approve-push --by <name> --remote <remote> --destination refs/heads/<branch>` with the proof flags in signature mode.
4. `git push <remote> <branch>:refs/heads/<branch>` (full refspec; never force). A stop at the runner's own prompt is the runner's gate, not a Pipeline refusal.
   When `project/pipeline.json` sets `branchModel: "pr-flow"`, merge via `push-init.mjs --pr-merge` + `pr-merge-executor.mjs execute` (or standalone `pr-merge-executor.mjs prepare` + `execute`) rather than raw `gh pr merge` (`references/push-approval.md`).

## Release of a consumer project: one version tag, the last step (happy-path section 6)

Owner: `docs/push-release-flow.md`, section "Releasing a consumer project". A consumer's release is the annotated tag `v<VERSION>` on the closed, pushed feature.

1. Before the Critic round, with the feature: `RELEASE-NOTES.md` gets a `## v<VERSION>` entry (closed feature id, title, acceptance criteria met). `VERSION` is tracked (onboarding creates it as `0.1.0`; an older project: `release-preflight-cli.mjs --init-version --root <repo>`, then commit).
2. `node "${PIPELINE_PLUGIN_ROOT}/scripts/release-preflight-cli.mjs" --root <repo> --base <registered base commit> --lifecycle specs/<feature>/lifecycle.json`. It stops at the first missing step and prints the repair command; in `signature` mode it prints the PO's exact signing command (`RPC-CONSUMER-PO-APPROVAL`), in `chat` mode the run records the approval. This is the one release approval of the whole path.
3. Its `nextActions`: `git tag -a v<VERSION> -m "version tag" <commit>`, then `git push <remote> refs/tags/v<VERSION>` (the push guard admits exactly that tag).
