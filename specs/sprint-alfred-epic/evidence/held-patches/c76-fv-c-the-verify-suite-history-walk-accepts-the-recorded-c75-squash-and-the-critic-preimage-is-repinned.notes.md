# c76 FV-C — the Verify-suite history walk accepts the recorded C75 squash, and the Critic protected preimage is re-pinned

Applies on the C76 chain (base: the applied chain plus the C76 intake commits). It edits two protected paths: `harness/verify-suite-history-recovery.json` and `plugins/pipeline-core/scripts/codex-isolated-critic-protected-preimage.v1.json`; the PO applies it through this held patch.
Criterion binding: AC-264 is the closest existing accepted criterion (a fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

## What it changes

Two Full Verify reds of the installed C75 (`fc1cf868b`) came from history and pins, not from behavior.

1. `verify-suite-append-history-check` and `-tests`. `node harness/scripts/check-verify-suite-append.mjs` printed `VSA-PRIOR-ENTRY-CHANGED` with detail `80cc5ca34`, the PO's squash of the unpushed C75 range.
   - Measured with `git diff -U0 80cc5ca34^ 80cc5ca34 -- harness/verify-suites.json`: exactly three registry hunks. Two are plain row insertions (`pin-c75-af-wait-order-adr-decisions-and-status-line-eta-tests`, `run-audit-manifest-tests`), which the relaxed append contract admits. The third is the only in-place change: a clause was inserted in the MIDDLE of the `invariantPinned` text of the existing `verdict-receipt-tests` row ("... lives at most four hours (the onboarding-readiness fact lives 15 minutes, ADR-0127 addendum) and is refused ..."). A middle insertion is not a prefix extension, so it is not an admitted append.
   - The squash commit has a single parent (`00624914c`, the C74 stamp) and changes neither the recovery file nor the check script, so no earlier recorded entry could cover it.
   - `harness/verify-suite-history-recovery.json` gets ONE new entry of the existing kind `pipeline.verify-suite-invariant-rewrite-entry.v1` (list `invariantRewrites`, now three entries, bound maximum eight): commit `80cc5ca34...`, parent `00624914c...`, the sha256 of the registry blob before (`e1bbb96f...`) and after (`86fe1297...`), row name `verdict-receipt-tests`, and the sha256 of the old (`edbb4e01...`, equal to the new-invariant digest of the earlier `c763894ca` entry) and the new invariant text (`36801f5e...`). The existing witness `evaluateInvariantRewrite` re-derives from bytes that every prior row survives in order, that exactly this one row differs and that it differs only in `invariantPinned`. No pattern, no skip, no range.
   - `harness/scripts/check-verify-suite-append.test.mjs`: one new case, `the C75 squash commit is one recorded invariant rewrite of verdict-receipt-tests, bound to its parent and both registry bytes (C76 FV-C)` (the case-completion row of the suite needs this case id; the coordinator refreshes the rows after integration). It reads the real commits and bytes from git, asserts the entry values, that the witness verifies, and that other bytes or another commit do not satisfy the entry.
   - One existing case needed its expected list extended, not weakened: `the recorded invariant rewrites are bound to their real commits and row names and the real repository passes the history check` pins the exact recorded list (`deepEqual`), so the third pair `[80cc5ca34..., verdict-receipt-tests]` is appended. Its remaining assertions, including that the real repository passes the history check, are unchanged.
   - Result: `node harness/scripts/check-verify-suite-append.mjs` prints `{"ok":true,"code":"VSA-HISTORY-APPEND-ONLY-RECORDED-RESTORATION","checked":137}`.
2. `codex-isolated-critic-protected-preimage-tests`. The preimage file pins `plugins/pipeline-core/skills/critic-review/SKILL.md` at `a7138d82...` (the C74 content); the file is now `c64486ed...`.
   - The diff of `80cc5ca34` shows one changed line of SKILL.md: in the delta-round paragraph, after "admitted only with `"confirmFullRound": true` in the admit request", the text `(the round command writes it for you: add `--confirm-full-round` to `critic-round prepare`)` is inserted. That is the intended C72/C75 Critic routing wording; the flag exists in `critic-round-cli.mjs` and `prepare-dispatch.mjs`. Nothing else in the file changed.
   - Only the SKILL.md `rawSha256` is re-pinned (`a7138d82...` to `c64486ed...`); the other eight digests of the file are untouched.

## The general hazard, and the step a future squash needs

A squash of unpushed commits before a push invalidates every commit-bound record that pointed at the squashed commits: a recovery file entry (case-list extension, test-file move, invariant rewrite, duplicate repair) names commit ids that no longer lie on the first-parent history, and any other record naming a commit id goes the same way. The history walk (`check-verify-suite-append.mjs`) follows first-parent commits that touch `harness/verify-suites.json`, so the one squash commit then shows the NET of the range: every in-place registry change of the range that is not an insertion or a prefix-extension needs its own entry bound to the squash commit. Two further consequences follow from how the entries bind: the invariant-rewrite list binds all-or-nothing (`bindInvariantRewrite`), so one entry whose commit object is missing from a fresh clone voids the whole list and every entry of it turns red at once, while the `rewrites` and `testFileMoves` lists drop only the unbound entry. Today no recorded entry points into a squashed range, so none of this triggers.

Separate cause, not squash-specific: a content digest pin (the protected preimage file) goes stale whenever the range changed the pinned file without re-pinning; the squash only made it visible in one place.

Step for a future squash, before the push: run `node harness/scripts/check-verify-suite-append.mjs` and the protected-preimage test on the squashed head; `git diff -U0 <squash>^ <squash> -- harness/verify-suites.json` names the in-place changes of the net; record each as ONE entry of the matching existing kind bound to the squash commit, its single parent and both registry digests (exactly as above), and re-pin the changed digests of the preimage file, each with its content change named. Do this on the squashed head, never before the squash, because the entry binds the squash commit id.

## Checks

- Clone: `harness/scripts/check-verify-suite-append.test.mjs` 35 of 35 pass (RED before the entry: 2 failing, the extended list case and the new case); `codex-isolated-critic-protected-preimage.test.mjs` 1 of 1 pass; the CLI check above is green.
- Held patch check test: patch exists, `git apply --check` exits 0, only the named files.

## Not changed / not proven

- `check-verify-suite-append.mjs` is unchanged: no recorded entry is bound to an unreachable commit (all eleven recorded commits are ancestors of the squash parent), so no entry voids a list today. The fresh-clone hazard above is described, not changed in code.
- The unsquashed range (`backup/c75-unsquashed`) was not read or used.
- The full Verify run was not made; the registry rows of the two suites and the case-completion row are not refreshed here.
