---
schema: pipeline.backlog-item.v1
id: pipeline.antigravity-greenfield-findings-for-candidate-34
type: workflow-improvement
owner: pipeline
status: closed
created: 2026-11-21
source: "Forensic report of an Antigravity greenfield run on the stamp ending 700f405 (candidate 33, feature profile, signature mode), handed in by the PO on 2026-11-21 for candidate 34: fix every finding or present it for a decision"
sprint: alfred
done_when: manual
closed_at: 2026-11-23
closure_repository: self
closure_commit: b805574964132a35148068e1d85220e44f769e3b
closure_evidence: specs/sprint-alfred-epic/plans/candidate-34-plan-2026-11-21.md
---

# Findings of the Antigravity greenfield run for candidate 34

## Description

An Antigravity greenfield run on candidate 33 delivered a feature end to end in one session: onboarding, sealed design, architecture map, three parallel Goldfish waves in worktrees, two Critic rounds, one-shot close with an audit bundle and a signed push. The Critic's first round found two real browser defects that 32 green tests had missed. The run also logged the friction below. Each row was checked against the code on 2026-11-21 (candidate 33a) before it was recorded here.

## Findings and triage

| # | Finding | Checked | Triage |
|---|---|---|---|
| F1 | `finish-feature.mjs` hands the PO the acceptance signing command (`ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED`, line ~801) and the SBOM override command (line ~485) as one raw line built by `humanCommandLine`. The PO's terminal wrapped it and the command failed; the design and push gates already print a copy-safe block (`lib/copy-safe-command.mjs`). The closed item `2026-08-28-po-facing-commands-are-not-uniformly-rendered-break-safe` did not reach these two emitters. | confirmed in code | done in 33b (plus `session-critic-finalizer.mjs` `po-exception-request`, `C34-F1b`) |
| F2 | After `close-feature` (no `activeFeature`), `guard-devplan` lets the main agent edit product code and the sealed `spec.md` of the closed feature. This is the documented fail-open ("no state has no activeFeature", hook header), not an accident, so closing it changes a rule. | confirmed in code, documented behaviour | PO decision (fix in 34) |
| F3 | Goldfish briefings carry no line-bound check: `dispatch-briefing.mjs` and `prepare-dispatch.mjs` never read `architecture/boundary-policy.json`. Four of five modules came back over 1,000 lines and a whole compaction wave of four Goldfish followed (about 880k tokens). | confirmed in code | done in 33b: added the bound and ratchets of owned files to DoD checks when a boundary policy exists |
| F4a | On Antigravity the child check reports `agy-native-child-model-mismatch` for `goldfish-implementor` resolved to `gemini-4-hydrogen-tiered-high`: `tierOf` knows only the flash and pro families. | confirmed | folded into `2026-11-21-antigravity-routes-name-gemini-3-models` (34) |
| F4b | Three Antigravity Goldfish failed their first `read_file` because the bootstrap names repo-relative paths and Antigravity's `read_file` takes only absolute paths. | report evidence | done in 33b: the Antigravity Goldfish briefing leads with the worktree-root absolute-path rule before relative paths |
| F5a | Parallel worktree branches of one wave: only the first lands by fast-forward with its own authorship; the others land as `Commit-Act: orchestrator` (`orchestrator-attested`, `hostObserved: false`). | report evidence | see `2026-11-21-audit-trail-keeps-raw-dispatch-evidence-and-orchestrator-attested-integrations` |
| F5b | `docs/operating-model.md` §307-312 asks for one Correction Goldfish per batch; the run used three in parallel along disjoint modules, faster and accepted by the Critic. | confirmed | PO decision (fix in 34) |
| F6 | `push-init.mjs` reports its checks green, then `guard-push` refuses the push because `evidence/security-latest.json` was not produced for the push remote (`security-scan.mjs --remote`). `push-init` also accepts an `--transport-reference` key path that does not exist. | confirmed in code (no existence check) | done in 33b: `push-init` checks v1 `security-latest.json` remote binding and refuses a missing SSH key path via `existsSync` (never read) |
| S1 | `resume-hint.mjs consume` needs `--session-id`, its help does not lead with it. | report | done in 33b |
| S2 | `design-review-receipt.mjs create`: the PRD given in `--prd` and `--companion` fails with a generic `DRR-SOURCES`. | report | done in 33b: names the duplicate or overlapping path |
| S3 | `dispatch-briefing.mjs`: a new file must be listed in `paths` and `newFiles`; `DBG-PACKAGE-PATH-MISSING` does not say so. | report | done in 33b: stated explicitly in `DBG-PACKAGE-PATH-MISSING` |
| S4 | `prepare-dispatch.mjs critic` writes the briefing but not the Antigravity native-dispatch request (`RDP-PACKET-SHAPE`, `RDP-REQUIRED-PATHS`). | report | done in 33b: returns ready `next.agyNativeRequests` skeleton(s) bound to HEAD with `requiredPaths` and `requiredPathSha256` |
| S5 | Readiness reviewer on Antigravity needs `Model: "pro"`, the Critic forbids a model (`DISPATCH-MODEL-MISSING`). | report | done in 33b: aligned `antigravity-native-dispatch.md` with configured duty `Model` rules and bare `TypeName` |
| S6 | `register-feature-package.mjs`: evidence under `specs/*/evidence/` is refused by `commit-pipeline-owned.mjs` (`CPO-ARGS`), then the commit lacked the `Dispatch:` trailer. | report | done in 33b: help and `CPO-ARGS` name `git commit -F` with both GIT-03 trailers |
| S7 | `--add-delta-request` first refuses (exit 2) to write a skeleton by design. | report | done in 33b: added `--write-delta-skeleton` exiting 0 |
| S8 | `ls -la scratch/acceptance-*` refused as `GUARD-READ-COMMAND-UNSUPPORTED`. | report | done in 33b: admits simple single-`*` `scratch/` globs in read-only `ls` |
| S9 | `GUARD-LIFECYCLE-NOT-READY` before `bootstrap-bind` does not name the step that comes first. | report | done in 33b: names staging PRD/Spec authoring and PO acknowledgement at `bootstrap-binding-required` |
| S10 | `gh auth switch` is refused (`DELIVERY-GH-UNCLASSIFIED`). | report | done in 33b: kept refused (host-global auth mutation) with an explicit PO-terminal reason |

## PO decisions (tiles of 2026-11-21)

- **F2:** the artefacts of a closed feature (`spec.md`, the PRD, the acceptance file) are write-protected for good; a product-code edit with no active feature is admitted with a warning that names the start of a feature or a `mini` change. Work between features (handover, backlog, docs) is not blocked.
- **F5b:** parallel Correction Goldfish are admitted when every finding is local to one module and the architecture ownership separates the modules; otherwise one Correction Goldfish takes the whole batch. Operating Model §307-312 and the briefing check change with it.

The agent's own errors in the report (guessed template paths, a wrong function name in a smoke test) need no Pipeline change.

## Done when

Every "fix in 34" row is fixed with a test, every "PO decision" row has a recorded decision, and the remaining rows are closed or moved to their own item.
