# w441 — the feature-acceptance request, describer, verifier, record basis and the signing case (candidate 33, ADR-0106 stage 1, slice S2)

Held patch for the PO to apply: both production files are kernel-listed (`close-acceptance-record.mjs`, `po-human-approval.mjs`). Built in a clone of the candidate 33 chain; it is dead code until slice S3
(the close route) calls it, so it changes no behaviour and no refusal of any existing path. The criterion binding AC-108 is the closest existing accepted criterion (fresh bounded attempt); the PRD and the
Spec are unchanged. ADR-0106 stays the authority; nothing is stamped, installed or pushed.

## What it adds

- `lib/close-acceptance-record.mjs`, built like the SBOM override request (`createSbomOverrideRequest`, `describeSbomOverrideRequest`, `verifySbomOverrideProof`):
  - `FEATURE_ACCEPTANCE_REQUEST_SCHEMA` (`pipeline.feature-acceptance-request.v1`), `FEATURE_ACCEPTANCE_KIND` (`feature-acceptance`, an approval-intent kind over `sign-intent --request`; route X, no member of `CRITICAL_ACTION_KINDS`),
    `FEATURE_ACCEPTANCE_CODES` (`ACCEPTANCE-PROOF-INVALID`, `ACCEPTANCE-PROOF-KEY-UNTRUSTED`, `ACCEPTANCE-NO-TRUST-ANCHOR`, `ACCEPTANCE-PROOF-UNREADABLE`, the names of plan table B.5).
  - `createFeatureAcceptanceRequest({ featureId, candidate, criticCourseKey, openChecks, startedNote })`: binds the feature, the candidate commit and tree, the Critic COURSE key (PO decision E4 as changed: not a round or packet id),
    the exact open checks (1 to 9, each already whitespace-normalised, at most 200 characters) and the optional started note (E3: at most 500 characters, one line, no control character, no path). It returns null for any other input.
  - `describeFeatureAcceptanceRequest(record, intentSha256)`: the lines the signer sees; null unless the request re-derives to the digest being signed.
  - `verifyFeatureAcceptanceProof({ ..., proof, trustAnchors })`: `{ verified: true, request, authority }` or `{ verified: false, code }`. No Verify digest is bound (E5); no audit-bundle item (E6).
  - `renderAcceptanceSection` takes an optional `basis` (`"signature"`, or `"attribution"`/absent for a chat record) and, for `"signature"`, the `authority` that `verifyFeatureAcceptanceProof` returns (key reference, intent digest, proof digest; the plan's
    `accepted = { ..., basis: "signature", authority }` shape). Without a basis the record renders byte-identically to today, and a parsed chat record written back stays byte-identical. With it the record gains one top-level line
    `- Basis: signature (key <ref>, intent <16 hex>, proof <16 hex>)` right before `- Open checks:`, and its Record type line says it is a signed acceptance (see "Deviations from the briefing wording").
  - `parseAcceptanceRecord` additionally returns `basis` (`signature` only for a well-formed Basis line inside the managed section, otherwise `attribution`) and `signature` (`{ keyReference, intent, proof }` or null).
    A verbatim copy of the old parser reads a signed record as an acceptance of that candidate (a case).
  - `closedHandoverLines` prints a signed sentence for a signed record, and says the proof is not verified again there; the attribution sentence is unchanged. `writeAcceptanceRecord` words the amendment reason of a registered entry honestly for a signed record.
- `scripts/po-human-approval.mjs`: one import and one `case FEATURE_ACCEPTANCE_REQUEST_SCHEMA:` after the SBOM case. Request intake, readiness, proof mirror and signing primitive are untouched.
- `scripts/po-human-approval.test.mjs` (registered in Verify as `po-human-approval-tests`, `harness/scripts/verify.mjs`): 8 new cases, all in this registered suite, so no new test file and no registration. They cover: the signer is shown feature, commit, course key, open checks, note
  and the no-push sentence, and the mirrored proof verifies; a tampered request (open checks added or removed, note, course, commit, feature, an extra key) is refused before any prompt and writes no proof; another commit, tree, feature, course, no course, other open
  checks, another or no note are each `ACCEPTANCE-PROOF-INVALID`; an untrusted key, no anchor (empty or null), the trusted name with another key, a damaged signature, an extra proof key and a missing proof are refused with their codes; request input validation and the null course key;
  chat record byte-identity (a literal golden, with and without `basis`); the signed record shape, parse and old-parser compatibility (also in a CRLF file); only a well-formed Basis line counts and a malformed basis is never rendered; write/read/handover for both kinds.

## Deviations from the briefing wording

- The briefing says a signed record "adds only new top-level lines before `- Open checks:`". It adds exactly one such line (Basis). It also changes the Record type line, which stands after the open checks (plan B.2 item 5: "a signed Record type line"): the old text
  ("an attribution record ... not a signature and not proof") would be false in a signed record. An older parser ignores that line (it reads Candidate, Answer and the two-space open-check list only), so read compatibility holds (a case).
- `writeAcceptanceRecord` words the amendment reason of a registered, non-authority acceptance entry as a signed acceptance when the record's basis is `signature`; the chat wording is unchanged. This was not named in the briefing; without it the manifest would say "attribution record, no signature" about a signed record.
- The briefing names the codes `ACCEPTANCE-PROOF-INVALID, -KEY-UNTRUSTED, -NO-TRUST-ANCHOR, -UNREADABLE`; the spelling follows plan table B.5 (`ACCEPTANCE-PROOF-KEY-UNTRUSTED`, `ACCEPTANCE-NO-TRUST-ANCHOR`, `ACCEPTANCE-PROOF-UNREADABLE`). `-UNREADABLE` is a name for the close to use; the verifier takes a parsed proof, as the SBOM verifier does.
- Registered suite for the cases: `po-human-approval-tests` (`harness/scripts/verify.mjs` line 659, not `verify-suites.json`), so the cases run in Verify; no new test file.

## Facts established for the Critic course key (E4)

`courseIdentity.courseKey` (`lib/critic-course-admission.mjs`, `resolveRegisteredCriticCourseIdentity`) is `sha256Canonical` of the repository fingerprint, the original feature id, the manifest path and digest, the genesis candidate and, for a successor, the
predecessor binding. Every retained round of a course must carry the same key (`CCA-GENESIS-BINDING` otherwise), so once a first round is retained the key is stable across every later round of the course; before that, the resolver derives the genesis from the input
candidate, so the key exists only as the course is registered. A delta round of the same course on the same commit builds the same request (a case). NOT established: that the close can resolve the key. It needs the registration commit and the accepted reference
that `resolveRegisteredCriticCourseIdentity` takes, which no code of this slice reads; this slice takes the key as an input and accepts null (the fallback: commit and tree only).

## Checks run (clone of the applied chain; one suite at a time, private TMPDIR)

- Test-first: the 8 new cases were run RED against the unchanged code (8 of 8 failed, exit 1), then GREEN (8 of 8 pass) after the change.
- Green on the final code: `po-human-approval.test.mjs` 244 of 244 (includes the 8 new ones); `finish-feature.test.mjs` 113 of 113, `pipeline-state-inspect.test.mjs` 32 of 32 and `close-path-e2e.test.mjs` 9 of 9 (the chat path with `human_approval: chat`; an earlier run of it during an edit of the clone showed one red case that
  passed alone and in the clean full rerun, so it was a mixed-state or load effect, not a result);
  `guard-maintenance-window-kernel-closure.test.mjs` 1 of 1, `installed-bootstrap-import-closure.test.mjs` 1 of 1, `git-hook-runtime-snapshot.test.mjs` 8 of 8 (run once after the first commit, the import set has not changed since; the closure test asserts the kernel closure of the list as it stands, and the new import
  `close-acceptance-record.mjs` to `po-approval-proof.mjs` and the new edge from `po-human-approval.mjs` name only files that are already kernel-listed, so no kernel-list entry is needed).
- Not run: the full Verify, `check-auth-gate-inventory-drift.mjs`, the docs contract check, the suites of other slices.

## Not changed / not proven

- `scripts/finish-feature.mjs`, `scripts/pipeline-state.mjs`, `project/critical-human-proof.json`, `harness/verify-suites.json`, the kernel list, State: untouched. No flag, no stop, no mode read: slice S3.
- No real signature was made here: the cases sign with a fixture key through `runHumanApproval` (needs openssl, as the neighbouring SBOM cases). A live signing on WSL and on Windows is slice S5.
- A key reference with a space, a parenthesis or a comma cannot be written into the Basis line: `renderAcceptanceSection` throws for it. The default reference (`local-po-key`) is fine; S3 must decide whether to pass such a reference through.
- The unit cases for the library live in `po-human-approval.test.mjs` because no registered suite owns `close-acceptance-record.mjs` directly; a dedicated `lib/close-acceptance-record.test.mjs` would need a registration in the protected suite list.
- Whether `check-auth-gate-inventory-drift.mjs` inventories `sign-intent` request schemas was not run; the full Verify was not run.
