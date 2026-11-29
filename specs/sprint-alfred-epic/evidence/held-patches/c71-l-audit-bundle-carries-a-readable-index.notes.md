# C71 L (W-T9) — the audit bundle README carries a readable Index: what was checked, by whom, with which result, which key signed

Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged. Source: `specs/sprint-alfred-epic/plans/c71/claude-windows-greenfield-070-12-triage-2026-11-29.md`, row W-T9.

Order of application: delta `dfc5cf668b4ee8f17fd426f0dfbabbd4c95675a7..e02876df6` (one clone commit) on top of candidate 70, the first C71 slices and ADRs, and C71 A, B2, C, F, H, H2, I and J. It does NOT apply to the real checkout before that (`git apply --check` against the real HEAD is expected to exit 1); `apply --check on scratch/agent-out/c71-int: exit 0`. The patch touches two files: `plugins/pipeline-core/lib/audit-bundle.mjs` (660 to 702 lines) and `plugins/pipeline-core/lib/audit-bundle.test.mjs` (954 to 985 lines).

## What it changes (in the patch)

- `readableIndexSection(manifest, output)` adds `## Index` to the README, between the signed-proof section and the evidence index. One row per manifest evidence item and per signed proof: `What it is | Produced by | Result | Time | Key fingerprint | Item`.
- What it is and who produced it come from a fixed table keyed by the item kind (`INDEX_KINDS`), never from the record. The result is read from the copied record (`exitCode`, `verdict.blocking`, or a closed token in `status`, `verdict` or `outcome`); the time from the first valid UTC timestamp among `finishedAt`, `generatedAt`, `createdAt`, `approvedAt`, `startedAt`. Only a closed token or a timestamp is ever printed; free text of a record (a Critic report is prose) never reaches the table.
- A proof row shows the first 16 hex characters of the SHA-256 of the proof's public key and `signature holds` or `signature does not hold` (re-checked with the same Ed25519 function the verifier uses). The key reference (free text) is not printed.
- A field a record lacks shows `not recorded`; a gap item is a row whose result is `gap (CODE)` and whose other fields are `not recorded`.
- Rows are sorted by phase (design, implementation, Verify, Critic, acceptance, push), then by time (rows without a time last), then by original order. A proof of kind `plan-approval` is design, `push` and `release` are push, any other acceptance.
- The section is printed prose built from the bundle's own copied bytes at build time, so the existing `readmeSha256` binds it; no manifest field, no verifier change. A bundle without evidence items and proofs gets no section (the README it always got). `buildAuditBundle` stays create-only (`AB-OUTPUT-EXISTS`); nothing already written is rewritten.

## Checks (clone, `node scratch/agent-out/test-in.mjs scratch/agent-out/c71-l --test-timeout=600000 plugins/pipeline-core/lib/audit-bundle.test.mjs`)

- RED first (before the first production edit), same suite: `tests 67 / pass 65 / fail 2`; both new cases failed on the missing behaviour (`The input did not match the regular expression /\n## Index\n/u`; `Expected values to be strictly equal: actual 0, expected 4` rows), exit 1. No RED evidence file was written.
- GREEN, same suite after the change: `tests 67 / pass 67 / fail 0`, exit 0 (one run only; no other suite was run).
- `node --test --test-timeout=600000 specs/sprint-alfred-epic/evidence/held-patches/c71-l-audit-bundle-carries-a-readable-index.check.test.mjs`: the patch exists, is non-empty and touches only the two files; it does not run `git apply`.

Case-completion rows. Suite `plugins/pipeline-core/lib/audit-bundle.test.mjs` (2 new cases): `C71 L W-T9: the README Index has a row per Verify record, Critic report and acceptance proof, ordered by phase, with result, time and key fingerprint, and the bundle verifies`, `C71 L W-T9: a gap item is a row with its code, a plain bundle has no Index section, and a missing time is not recorded`. No new test file; no registration needed.

## Not changed on purpose / not proven

- "Who produced it" is the role the kind names (Verify gate, Security scan, Critic, PO signer, Close); the plan carries no runner or producer field for an item, so no runner is shown. A finer value needs a producer field in the records, outside this scope.
- A Critic round report is prose and has no result field in the plan, so its result and time show `not recorded`; the round's verdict lives in the report text and its `receipt.json`, which the bundle does not parse. Likewise the Verify and Security records show a time only when the record carries one of the listed timestamp keys (the Verify record does: `finishedAt`).
- Signed proofs carry no time, so a proof row's time is `not recorded`; the trace row's fingerprint is `-` (a trace is not a proof).
- The final Verify and Security records and the push approval reach a bundle only through the follow-up lists after the README is written; the README is never rewritten, so those are not in the Index. The Index states the bundle at build time.
- The fingerprint is a digest of the PEM public key text, not an SSH or OpenPGP style fingerprint; a reader compares it with `sha256` of the key text.
- Not proven: a real close on a project; the Windows run itself. The fixture signs with a freshly generated Ed25519 key.
