# C69 R3A — ADR-0001 to ADR-0045 amendments from the 0.7.0 reconciliation review

Applies AFTER the held patch c69b: it is a delta on the chain state that already includes c69b (it edits the same files), so it does not apply to the repository until c69b is applied (verified: `apply --check` on the c69b integration clone exit 0). Criterion binding: AC-175 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- A dated section `## Addendum 2026-11-28 (0.7.0 reconciliation)` in the English part (above the German skip marker; appended at the end where the ADR has no marker) of ADR-0002, 0005, 0006, 0009, 0015, 0020, 0023, 0024, 0025, 0026, 0027, 0028, 0029, 0035, 0036 and 0037. Each names the sentence that no longer holds and states the shipped behavior with the file or ADR that shows it. No original Decision or Consequences text is changed.
- ADR-0036: the Status line gains the supersession note (V2 registry no longer an activation authority per ADR-0038, kept as historical record).
- `docs/adr/README.md` (English rows only): ADR-0011 title corrected to the ADR's own title; the status column of every amended ADR gains `Amended 2026-11-28` (0036 also names the supersession).
- Model-id-only rows (0020, 0023, 0026) point at `plugins/pipeline-core/config/runner-profiles-v3.json` as the current mapping.

## Verification of the review rows

All 16 `amend`/`superseded` rows were re-read against the clone before writing; none was found wrong, so no row is recorded as `no change, review corrected`. One wording detail in the review table was checked and kept: the ADR-0028 claim (no German message in `manifest.mjs`) and the ADR-0029 claim (English CLI refusals; `plugins/pipeline-core/scripts/pipeline-state.mjs` is the real CLI, `harness/scripts/pipeline-state.mjs` the wrapper).

## Open questions for the PO (not amended)

- ADR-0016: no file in `docs/state.md`, `docs/state-archive/`, `docs/adr/README.md`, `policies/` or the git log records the GH-T1..GH-T7 triggers or an outcome of the 2026-08-31 re-review (the `2026-08-31` hits in the archive belong to other decisions). Was the review held, and where do the triggers live? Also open for ADR-0006 (the same bundled price review; its addendum says the outcome was not found).
- ADR-0043: no decision in `docs/state.md` or `docs/state-archive/` drops the `feat/sprint-<slug>-<runner>` suffix or the Phoenix/Nova/Alfred order rule; the working branch `feat/sprint-alfred` has no runner suffix. Is that a deviation to name or a dropped rule?
- ADR-0027 addendum leaves the "exactly two blocking human gates" wording as historical; a PO decision may restate it.

## Tests

`c69-r3a-adr-amendments-0001-0045.check.test.mjs` (plain node:test, 4 cases, no repository apply): patch exists and is non-empty; touches only the 19 named files; carries one addendum heading per amended ADR and none for 0016/0043; removes only README index rows and the 0036 Status line. RED before the patch existed (4 of 4 failed), GREEN after (4 of 4).
In the clone: `check-adr-consistency.mjs` exit 0 (125 ADR files, 125 index rows resolved); `check-adr-consistency.test.mjs` 1 of 1; `check-language-canon.test.mjs` 10 of 10.

## Not changed / not proven

- BLOCKER: `check-doc-contracts.test.mjs` is 80 of 81 with this patch. The case "every shipped vendored link exclusion is justified by a byte-identical origin" fails because `plugins/pipeline-core/docs/adr/` holds vendored byte-identical copies of ADR-0005, 0027, 0028 and 0029 (also 0003, 0008, 0010-0014, 0017 and others, not amended here). They are outside the briefed write scope, so they were NOT changed. Needed change: copy the four amended files byte-identically to `plugins/pipeline-core/docs/adr/` (and widen the check test's allowed list by those four paths); note the plugin content identity changes with it.
- Doc-contract Verify and the full chain were not run. The German reference parts and `docs/doc-reconciliation.md` are untouched.
- README German mirror rows were not touched (German part); the English index and its German mirror now differ in status/title for the amended rows.
