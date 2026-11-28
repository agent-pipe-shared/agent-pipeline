# C69-R3B — amend ADR-0050 to ADR-0082 where the 0.7.0 review found a sentence wrong about shipped behaviour

Order: this patch is a delta on top of the held patch c69b (it edits the same ADR files' neighbourhood and the clone base contains c69b). Apply c69b first, then this patch. `git apply --check` on the real HEAD is expected to fail until c69b is applied; against the c69b integration clone it exits 0.
Criterion binding: AC-175 is the closest existing accepted criterion; the PRD and the Spec are unchanged. PO tile 2026-11-28: all corrections in C69 before the freeze, as addenda, so each decision stays historically readable.
Input: `specs/sprint-alfred-epic/plans/c69/adr-reconciliation-review-0046-0082.md`.

## What it adds

Every change is an added line; no original Decision, Consequences or Follow-up text is removed or rewritten. Each amended ADR gets `## Addendum 2026-11-28 (0.7.0 reconciliation)` at the end of its English part (none of these ADRs carries a German marker). It names the sentence that no longer holds and states the shipped behaviour with the file or ADR that shows it. ADR-0051 and ADR-0078 also get a one-line `**Status note (2026-11-28)**` paragraph before `## Context`.

| ADR | Result | Source of the shipped behaviour (re-read in the clone) |
|---|---|---|
| 0050 | amended | `scripts/verify-journal.mjs`: "no session descriptor exists" |
| 0051 | amended + status note | ADR-0057 (support clause), ADR-0067 (Antigravity realized); `hooks/antigravity-pretool-guard.mjs`, `install-agy.mjs` |
| 0056 | amended | `lib/critical-human-proof-policy.mjs` reads `trustAnchors`/`waivedKinds`; `project/critical-human-proof.json` is v3 with one anchor |
| 0061 | amended | typed word removed (C66-SIGNONCE, ADR-0064 addendum 2026-11-25, `docs/po-human-approval.md`) |
| 0063 | amended | `harness/session-bootstrap.md`, `templates/prompts/goldfish-task.md` carry the contract; `check-directory-contract.mjs` exists and its test is registered as `check-directory-contract-tests` in `verify.mjs` (the check itself runs standalone, per its header) |
| 0064 | amended | `CRITICAL_ACTION_KINDS` holds thirteen kinds; "must accept" Follow-up closed by the 2026-08-17 acceptance |
| 0065 | addendum only | supersession already stated (ADR-0081, further narrowed by ADR-0122); "must accept" Follow-up sentence closed |
| 0066 | amended | `HANDOVER_MAX_BYTES = 30_000`; `hooks.json` registers `guard-handover-size.mjs` |
| 0067 | amended | `config/runner-profiles-v3.json` Gemini 4 routes; `lib/agy-session-dispatch.mjs` imports `antigravity-execution-host.mjs` |
| 0072 | amended | same enum wording as 0064 |
| 0073 | amended | ADR-0066 mechanism delivered; no `execute` in `handover-rotate.mjs`; cap 30,000; hook wired |
| 0074 | amended | `0061-uniform-human-approval-ceremony.md` exists (ADR-0069 renumbering); typed token removed |
| 0077 | addendum (typed word + storage finding, see below) | `lib/critical-action-authorization.mjs` private approval store |
| 0078 | superseded: status note + addendum | ADR-0118 header "Supersedes: ADR-0078" |
| 0079 | amended | `guardrails/git.md` (GG-17 to GG-20 have no agent-side override), `hooks/guard-git.mjs` non-overridable set; PO confirmation 2026-09-06 |

Shared wording: the typed-word removal (0061, 0074, 0077; 0064 already had it), the "fourth kind" correction (0064, 0072) and the handover cap and hook wiring (0066, 0073) use one consistent sentence each.

## Answers to the three `unclear` rows

- **0057: not amended, open question for the PO.** `check-runner-manifest-parity.mjs` only re-exports `lib/critic-runner-manifest-parity.mjs` (a Critic runner manifest parity check), not a "no literal runner default" check. `docs/runner-platform-conformance.md` (enforcement table, line "No literal runner default ... review only") still states the checks are not built, and `RUNNER-THREAD-17` is closed by the backlog item of 2026-08-06 (`2026-08-06-onboarding-lifecycle-plan-hardcodes-the-codex-runner.md`, "closed by re-verification"), so "in progress" in Decision 4 is stale but the closure is only in the backlog. Question for the PO: shall ADR-0057 get a dated line saying the runner-identity row is closed and the other three properties remain review-only?
- **0077: amended with the established part only.** `byDestination` appears nowhere in code. The overwrite defect was addressed under a different design: signature-mode `approve-push` writes one immutable record per approval into the private store (`writeCriticalApproval`, `readPrivateApprovals`), each bound to commit, remote and destination. The overlay `withPrivateCriticalApprovals` still exposes only the newest record as `lastApproved`. Not established: whether the push-time reader resolves an older record for a different destination (D2), and whether D5 (fold every pending entry) is met. Open question for the PO: confirm by a live two-destination approval, or schedule the D2 check.
- **0081: not amended, the review sentence holds.** ADR-0122 Decision 1 says "Release mode and `--no-reuse` always run everything"; `lib/release-promotion-envelope.mjs` requires full release qualification on S with zero omitted suites and lets release satisfy push one way only. Reuse therefore does not reach the release boundary, and "cannot consume an impacted receipt as a substitute" stays accurate. No pointer needed; review corrected to `no change`.

## Index rows for `docs/adr/README.md` (not edited here; the Elephant applies them)

Status-column text, exact:

- 0050, 0056, 0061, 0063, 0064, 0066, 0067, 0072, 0073, 0074, 0079: `Amended 2026-11-28`
- 0051: `accepted; its "support" clause clarified by 0057; Amended 2026-11-28 (Antigravity realized under 0067)`
- 0065: `accepted; Decisions 3 and 8 partially superseded by ADR-0081; Amended 2026-11-28`
- 0077: `Amended 2026-11-28 (storage addressed in a private approval store; byDestination not built)`
- 0078: `superseded by 0118` (already in the index; the ADR now says so too)
- 0057, 0081: no change.

## Required follow-up after applying (outside this write scope)

Four amended ADRs (0056, 0061, 0064, 0074) have vendored copies under `plugins/pipeline-core/docs/adr/` that `check-doc-contracts.test.mjs` pins byte-identical (the case "every shipped vendored link exclusion is justified by a byte-identical origin"). Without refreshing them that case is red. After applying c69b and this patch, run `node harness/scripts/generate-vendored-canon.mjs` (it wrote exactly these 4 files in the clone) and commit them. Verified in the clone: with that step `check-doc-contracts.test.mjs` is 81 of 81 green; the addendum of ADR-0074 deliberately names ADR-0069 without a link because the vendored copy has no ADR-0069 beside it.

## Checks (all run in the clone, one at a time)

- `check-doc-contracts.test.mjs` at the patch state alone: 80 of 81 (the one vendored byte-identity case red); with the generator step above: 81 of 81.
- `check-language-canon.test.mjs`: 10 of 10; `check-adr-consistency.test.mjs`: 1 of 1.

- `check-adr-consistency.mjs`: 5 classes green, 125 ADR files, 0 dangling, 1/1 supersession pair agreeing, exit 0.
- Check file in this directory: 5 of 5 pass (patch exists, touches only the named files, adds the addendum heading to each amended ADR, removes no line, no German marker or host path added).
- Test-first: the check file was written first and run RED (no patch yet), then GREEN after the patch.

## Not changed / not proven

- No ADR was rewritten; no German part, `docs/adr/README.md` or `docs/doc-reconciliation.md` touched.
- 0057 and 0081 unchanged; 0077's D2 reader behaviour not proven; 0048, 0049 and 0054 (lapsed review dates, unfinished staged steps) left as the review recommended, for the PO.
- The code was not audited beyond the single grep or line per row; the full Verify run was not made.
