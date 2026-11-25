# c66-cm — close messages name the real proof and bundle paths, a remote-less close says what to do, open minors become backlog items (C66 CM)

Apply order: this patch is a delta on top of the already delivered held patch c66b (the clone base 1de2dc0d7 contains c66b). It does NOT apply to a checkout that lacks c66b; apply c66b first, then this patch (`apply --check` on the clone that carries c66b: exit 0). Other held patches touch `finish-feature.mjs` (WP-9); this one keeps to the close-message regions and the open-minors block, and appends its cases at the end of the test file.
Criterion binding: AC-175 is the closest existing accepted criterion (a fresh bounded attempt under its unchanged Spec text). The PRD and the Spec are unchanged.

## What it changes

- F15 (`scripts/po-human-approval-part-1.mjs`, `formatHumanApprovalCliResult`): the one-line human output of `PO-HUMAN-SIGN-INTENT-READY` / `PO-HUMAN-PROOF-READY` still names the key-directory `proofPath` and now also `scratchProofPath` (the scratch proof the close waits for) when the result carries it as a string. The critical-authorization output is byte-identical. The close message at `finish-feature.mjs:182` and the signature stop already name `scratch/acceptance-proof-<16 hex>.json` / `proofPath`, so no `finish-feature` edit was needed for F15.
- F17 (`finish-feature.mjs`, closed-local): a `local-only` calibration with zero remotes adds the result key `remoteSetup` (`status: "no-remote-yet"`) and a message sentence: add a remote, promote with `repository-mode-promote.mjs --to remote-tracked`, scan with the remote present. The existing remote-exists notice (`repositoryMode`) is unchanged and the two never appear together.
- F18 (`lib/audit-bundle.mjs`): `auditorReadme` takes the relative output path `buildAuditBundle` was given; the README's "Bundle directory", "copied to" and `verify --bundle` lines name that real path (e.g. `audit-bundles/<feature>/<commit>`) instead of the bundle id. The README digest stays bound as before; no manifest field was added.
- F28 (`lib/open-minors.mjs` `writeMinorBacklogItems`, wired in `finish-feature.mjs`): every open minor that goes into the handover block also becomes one `backlog/items/<date>-open-minor-<slug>.md` in the shape of `backlog/items/TEMPLATE.md` (`type: defect`, `status: open`, `sprint: none`, `done_when: manual`, title = the finding's one-line text, link to `specs/<feature>/evidence/critic/<packet>/report.md`). The directory is created when missing; an item whose slug already exists (any date) is skipped, so a rerun adds none. The close commit pathspec gains `backlog/items/*-open-minor-*.md`. The handover section stays.

## Tests

- RED before the first production edit (inside the clone): `open-minors.test.mjs` exit 1 (`SyntaxError ... does not provide an export named 'writeMinorBacklogItems'`); the pins test exit 1 with `P4` and the new F15 case failing (`scratchProofPath` missing). The RED output stayed in the clone.
- GREEN: `open-minors.test.mjs` 7 of 7; `audit-bundle.test.mjs` 60 of 60; `finish-feature.test.mjs` 141 of 141 (new cases F17 and F28); `signing-prompt-prints-the-whole-review-package.test.mjs` 9 of 14 (P4 and the new F15 case pass; see below). All via `test-in.mjs`, exit 0 except the last.
- QG-04, restated in place: case `P4` of the pins test pinned the human line as exactly `{ok, code, proofPath}`; it now expects the added `scratchProofPath` (same subject, still one short line, still < 200 chars). No other existing case was changed.
- The first run of the F18 case failed on my own fixture (`mkdir` of a nested output without its parent); the fixture was fixed, not the assertion.

## Not changed / not proven

- Pre-existing environment failures: the pins file's `P6` (four cases) and `P7` fail with `SIGN-READINESS-FAILED: probe-environment-unavailable` both in this clone and on the unchanged base clone (`c66c`: 8 of 13 pass, same five red). They are not caused by this patch.
- Whether the real close-commit pre-commit hook admits `backlog/items/*` paths is not proven (the close test uses a fixture without that hook); `backlog/` is a guard-devplan exempt prefix and was not found to be a gate-strength path. The F28 write is inside the existing try/catch, so a failure never blocks the close.
- Items written at the close use the finding's own text only (no consumer names). Several minors with identical text still get distinct files (slug is the finding id).
- `po-human-approval.signing-handoff.test.mjs` and the disclosure sweep were not edited (the critical-authorization shape is unchanged). Full Verify was not run.
