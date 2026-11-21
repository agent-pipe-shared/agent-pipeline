# w576 — the acceptance and ceremony refusals candidate 33 added name a runnable heal (C33-ACCEPT-HEAL2)

Stacked on the candidate 33 chain (base 540413165b4d58e30036db7da2c50c140f4c0155); it does not apply to the plain checkout and its check file reports that case as skipped.
Criterion binding: AC-108 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged. PO decision 2026-11-21: every refusal names how to heal it, and the command it names exists.

## What it changes (text and one typed print; no code, exit code, stop behaviour, schema, field or policy key)

- A. `ACCEPTANCE-PROOF-KEY-UNTRUSTED` (`finish-feature.mjs`). Heal line, verbatim: "Normal case, the proof was signed from the wrong key directory: node <plugin-root>/scripts/po-human-approval.mjs set-po-key-directory --directory <directory that holds the anchored key> [--replace <current value>], then sign the request again and rerun the identical command with the new proof. Lost key or an intended key change: the trust anchor in project/critical-human-proof.json is changed only by a human, as a reviewed and committed edit; no command rotates it yet." (backlog item `pipeline.no-command-rotates-the-po-trust-anchor`; no rotation command is built here.)
- B. `PO-CEREMONY-EXECUTOR-UNREGISTERED` / `-INVALID` / `-CONFLICT`: `formatHumanApprovalFailure` in `po-human-approval.mjs` prints them as `PO-HUMAN-APPROVAL-FAILED: <code>: <message>, ...` plus `Repair: refresh the plugin installation with \`claude plugin update pipeline-core@agent-pipeline-local --scope user\` (... docs/claude-local-plugin-development.md, "Update an existing local build"), restart the session, and run the same command again. Nothing was signed or written.` The wording repeats `stateAuthorityOwnerRefusalCauseAndRepair` (pipeline-state.mjs) instead of importing across layers. The CLI catch already used this formatter and exit code 2, so the exit code is unchanged.
- C. The feature-acceptance request refusal in `po-human-approval.mjs` now ends: "the request file was changed after it was written; delete it and rerun the identical finish-feature.mjs command, which writes a fresh request. Nothing was signed". Verified in `finish-feature.mjs`: every signature stop calls `writeRepoJson(root, requestPath, request)` before printing, so a rerun writes the request again.
- D. `ONESHOT-HEAD-UNREADABLE` (both the HEAD read and the `HEAD^{tree}` read of the acceptance stage): "diagnose the repository read-only with `git rev-parse --verify HEAD^{tree}` and `git fsck --no-dangling`, repair what they name, then rerun the identical command: ...".

`close-acceptance-record.mjs` and `po-human-approval-ceremony-core.mjs` are in the write list but unchanged.

## Cases (new, written RED first against the original code, then GREEN)

- `finish-feature.test.mjs`: "C33-ACCEPT-HEAL2 ... untrusted signing key ..." (A, code and stop status unchanged, both heals), "C33-ACCEPT-HEAL2 ... ONESHOT-HEAD-UNREADABLE ..." (D, tree read and HEAD read refused by an injected runner).
- `po-human-approval.test.mjs`: "C33-ACCEPT-HEAL2 ... does not bind ..." (C, nothing signed, signer never asked), "C33-ACCEPT-HEAL2 ... PO-CEREMONY-EXECUTOR ..." (B, all three codes, no stack lines, real INVALID error from the registrar).
- One written correction: the A case first used a `[^.]*` regex that could not cross the dot of the file name `critical-human-proof.json`; it was replaced by the exact heal sentence. No existing case was weakened: the existing assertions (project trust-anchor path in the repair, the `does not bind` messages) still match the extended texts unchanged.

## Checks run (in the clone, one at a time)

- `finish-feature.test.mjs --name "C33-ACCEPT-HEAL2"`: 2 of 2 pass (RED 0 of 2 before the edit).
- `po-human-approval.test.mjs --name "C33-ACCEPT-HEAL2"`: 2 of 2 pass (RED 0 of 2 before the edit).
- `architecture-boundary-check.test.mjs` whole: 82 of 82 pass.
- The check file of this patch: see the report.

## HELP rule

- `po-human-approval.mjs --help` (the form the script handles, one argument): prints USAGE, which lists `set-po-key-directory --directory <absolute-dir> [--replace <current-value>]`, exit 0 by the code at the end of the script; `set-po-key-directory --help` is not a help form (two arguments run the command). Not executed here: the shell guard refused a node run of a script path inside the clone (GUARD-CONTROLPLANE-SCRIPT), so this is read from source, not measured.
- `git fsck -h`: prints usage, exit 129 (git's usual help exit); `git fsck --no-dangling` and `git rev-parse --verify` are git commands, not Pipeline scripts. `finish-feature.mjs --help`: not run for the same guard reason.
- No command is named as "help missing".

## Not changed / not proven

- No trust-anchor rotation and no command that writes the trust-anchor file.
- Not run because of the load rule: whole `finish-feature.test.mjs`, whole `po-human-approval.test.mjs`. Existing cases that pin the old texts were not run; none was edited.
- Native Windows unmeasured. Full Verify not run. Critic and PO acceptance pending.
