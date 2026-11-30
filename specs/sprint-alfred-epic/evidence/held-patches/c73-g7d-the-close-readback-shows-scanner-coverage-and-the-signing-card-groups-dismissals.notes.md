# c73-g7d — the close readback shows scanner coverage, the signing card groups dismissals, the Codex reference names the wait command

Delta on c73-int2 head 258f2f424: apply c73-int2 first, then this patch (against the plain repository it does not apply; `apply --check` against the c73-int2 clone exits 0).
Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it does

- `formatSecurityCoverageLine` (and the shared `coverageAnswers`) moved from `scripts/security-scan-cli-support.mjs` into `lib/security-close-status.mjs`, so lib no longer needs a script. The script imports them and re-exports `formatSecurityCoverageLine` (same function), so existing importers keep working.
- `lib/close-quality-readback.mjs`: the security-scan row's evidence now carries the one-line coverage (`Security coverage -- passed: ...; not applicable: ...; skipped (tool unavailable): ...; required but missing: ...`) between the scanner states and the scope note. No coverage record, no line.
- `triageReceiptRows` (the signing card's source): dismissals (`accepted-with-reason`) of one tool, rule and file are ONE row, like the acceptance text of G13: `findingId` reads `<count>x <12-hex digest of the sorted ids>`, plus `count`, `findingIds`, the distinct reasons joined by ` | `. A single dismissal, a `fixed` receipt and a receipt whose finding left the scan stay their own row. The card module is unchanged (it prints the row fields it already knew). The digest helper is shared with the acceptance line. No receipt is dropped from the receipt file.
- `happy-path.md` (Codex step and the runner table cell) and the Codex cell of `config/runner-capabilities.json` say that the Codex Elephant runs exactly the prepare answer's `hostCommitWaitCommand` after the child returns (the two cells stay the same text).
- New cases in `lib/c73-wiring-follow-ups.test.mjs` (RED first): lib/script move and re-export, readback coverage line and order, grouped card rows and card text, Codex wait-command text.

## Checks

c73-wiring-follow-ups 10/10, close-quality-readback 26/26, security-triage-receipt 10/10, security-completeness-gate 26/26, security-scan.test (loads the re-export), happy-path-guide-names-only-existing-scripts 6/6, runner-capabilities 6/6.

## Not changed / not proven

- Item 1 to 3 were all open in the clone; none was already delivered.
- `lib/critical-action-approval-card.mjs` is untouched (outside the write scope); a group row shows `3x <digest>` in the finding-id column rather than a dedicated count word.
- Not run: the full Verify, pins that quote happy-path.md outside the suites named above, and the `critical-action-approval-card` suite.
