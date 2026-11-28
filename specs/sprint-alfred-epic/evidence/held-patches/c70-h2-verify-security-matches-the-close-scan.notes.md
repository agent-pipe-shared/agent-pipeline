# C70 H2 — the candidate Verify's security check blocks where the close's secret scan will block

Patch against `plugins/pipeline-core/scripts/security-close-check.mjs` and `plugins/pipeline-core/lib/pins/security-close-chain-is-hard-per-calibration.test.mjs`. Successor of the item-1 part of `c70-h-secret-scan-before-the-first-critic-round` (its section STOP): the early scan belongs in the candidate Verify, not in the write-free Critic preflight. Source of the finding: Codex greenfield X5 (2026-11-28): Verify green, Critic accepted, then the close's own scan stopped on a gitleaks finding in product source.
Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

**Order: this patch is a delta on C70 waves 1 to 3 (A, B, C, G, D, E, A3, H, I, J and their registration commits).** It does not apply to the real checkout until those waves are applied first (`git apply --check` on the real HEAD exits 1 by design; on the C70 integration clone it exits 0). The check file therefore only asserts that the patch exists and names exactly the two files above.

## The two disagreements, re-checked in the code

(a) `runSecurityCloseCheck` returned 0 with `not applicable` whenever the manifest had no active security gate and the stakes were not critical. The close (`finish-feature.mjs`, stage `security-scan`, lines 828-830) runs `security-scan.mjs --root <root>` for every project and stops with `ONESHOT-SECURITY-BLOCKING` on every non-zero exit. An absent gate is mode `blocking` in the scan (`resolveSecurityGateMode`: absent key = blocking).
(b) With a gate the check ran the scan in snapshot mode and accepted exit 1 as "the scan's own warn-mode exit". The close blocks on exit 1 as well (warn mode, a blocking-class result).

## What it does

`security-close-check.mjs`:

1. One shared reading `gitleaksFindings(root)`: the gitleaks entry of `evidence/security-latest.json` (the file the scan writes) with status `FINDINGS`, plus up to five gitleaks finding records of the same file named by rule, path and line (the records carry no secret value, and none is printed); count 0 otherwise (unreadable evidence reads as nothing to compare, so the scan's own exit decides as before).
2. A refusal `SEC-VERIFY-SECRET-FINDING` that names the finding count and the findings (`rule at path:line`), the close stop it prevents (`ONESHOT-SECURITY-BLOCKING`) and the remedy: rename the binding or move the value out of the source, or put the finding on the scanner's own ignore route with a reason (close-feature skill), commit, run Verify again.
3. Gated branch: after the scan, a non-zero scan exit together with a gitleaks finding returns 1 with that refusal (this covers warn mode, exit 1, which was admitted before, and blocking mode, exit 2, which already returned 1 but without the message). Every other path is as before.
4. No-gate branch (no manifest, or a manifest without `gates.security`): after the existing refusals (declared capabilities, critical stakes), the check now runs the same scan the close runs and refuses on the same gitleaks comparison; otherwise it prints the unchanged `not applicable` line and returns 0. A gate with mode `off` does not scan: the scan exits 0 in mode off, so the close cannot stop there and there is nothing to compare.
   Because a gate-less project keeps no delivery evidence, and because the real producer suite pins that Verify writes nothing but its own evidence into the checkout, the outputs the no-gate scan newly created (the four `evidence/security-latest*` files, and the `evidence/` directory if the scan created it) are removed again once the scan has been read; a refusal keeps them (they hold the findings). An output that existed before (the close binds the digest of `evidence/security-latest.v2.verdict.json` into its final record, and the real producer Verify runs after the close) gets its exact bytes written back after an admitted scan, so the gate-less Verify leaves the close's evidence as it found it. The evidence directory is resolved with the scan's own `resolveEvidenceRoot` (imported from `scripts/security-scan-cli-support.mjs`): in a linked commit worktree (critic mode of the producer) the scan writes to the primary checkout's `evidence/`, not to `root/evidence`. The gated branch reads the finding from the same resolved directory.
5. The scan spawn is the check's own seam: `runSecurityCloseCheck(root, env, { spawn = spawnSync } = {})`. The default is the same `spawnSync` call as before; the seam exists because a real gitleaks binary is untrusted outside the system scanner roots, so a finding cannot be produced by a fixture binary in the child scan (the same reason `security-scan.test.mjs` injects `assessTrustedExecutablePath`).

The only import added is `resolveEvidenceRoot` from `scripts/security-scan-cli-support.mjs` into `security-close-check.mjs`; no file imports `security-close-check.mjs`, it is still reached by URL only (GMWKC01).

## Scan modes: kept different on purpose, compared on the gitleaks result only

The close scans the frozen clean candidate in the default shared-tree mode. Verify runs before the commit, so a dirty working tree would read as an uncertain candidate in shared-tree mode (exit non-zero for a reason that is not a finding). Verify therefore keeps `--scan-mode snapshot` (HEAD's committed bytes in a disposable worktree; the dirt of the caller's tree is not part of the subject), and the comparison with the close is made on the gitleaks result only. A non-zero warn exit WITHOUT a gitleaks finding (a semgrep finding, a scanner ERROR) is still left to the gate mode as before; the close would stop on it too, so that residue is a known gap, not a decision (see Not proven).

## RED (inside the clone, before the first production edit)

Four cases `C70-H2a` to `C70-H2d` were written from the finding and the briefing. Run with `--test-name-pattern=C70-H2` against the original code: `tests 4, pass 1, fail 3`:

```
✖ C70-H2a no security gate + a gitleaks finding is refused by the Verify check ...
  AssertionError: security close chain: not applicable -- the security gate is not configured ...   actual: 0, expected: 1
✖ C70-H2b a warn-mode gate + a gitleaks finding is refused exactly where the close stops ...
  AssertionError: Expected values to be strictly equal: actual: 0, expected: 1
✖ C70-H2c a clean scan stays admitted with and without a gate; a gate mode of off ...
  AssertionError: actual: 0, expected: 1   (the scan was never spawned through the seam)
ℹ tests 4  ℹ pass 1 (H2d: the unchanged refusals)  ℹ fail 3  exit 1
```

No RED evidence file was written in the real checkout.

## GREEN (final state, inside the clone)

- `plugins/pipeline-core/lib/pins/security-close-chain-is-hard-per-calibration.test.mjs`: `tests 37, pass 37, fail 0` (exit 0; 33 before).
- `plugins/pipeline-core/scripts/verify-evidence-producer.test.mjs`: `tests 73, pass 73, fail 0, skipped 0` (exit 0). A first run with the no-gate scan leaving its evidence in the checkout was `pass 69, fail 4` (four cases pin that Verify writes nothing but its own evidence into the checkout, one of them through a linked commit worktree); the cleanup and the canonical evidence root above are the repair, no case was changed.
- `plugins/pipeline-core/scripts/close-path-e2e.test.mjs`: `tests 9, pass 9, fail 0, skipped 0` (exit 0).
- `specs/sprint-alfred-epic/evidence/held-patches/c70-h2-verify-security-matches-the-close-scan.check.test.mjs` (real checkout): `tests 2, pass 2, fail 0`.
- `apply --check` of the patch on the C70 integration clone: exit 0.

## A red found and repaired on the way: `close-path-e2e.test.mjs`

With only the cleanup of newly created outputs, `plugins/pipeline-core/scripts/close-path-e2e.test.mjs` in the clone was `tests 9, pass 7, fail 2`: the two `PO tile 2026-11-10` cases that read the audit bundle (`expected ['final-verify', 'security-verdict'], actual ['final-verify']`). Cause: those fixtures have no gate and run the real producer Verify AFTER the close wrote `evidence/security-latest.v2.verdict.json` and bound its digest; the no-gate scan rewrote that file, so the digest no longer matched. Repair: pre-existing outputs get their bytes back after an admitted scan; `C70-H2c` gained the pre-existing-verdict assertion (RED first: the file held the Verify scan's bytes). Not run on the base without the patch. `finish-feature.test.mjs` and `project-onboarding-v3.test.mjs` were not run.

## Cases and case-completion row (the Elephant registers it)

Suite `plugins/pipeline-core/lib/pins/security-close-chain-is-hard-per-calibration.test.mjs`: 33 -> 37 cases, all four new, titles beginning `C70-H2`: `C70-H2a` (no gate + gitleaks finding refused; names finding, close stop, remedy, ignore route; scan run in snapshot mode), `C70-H2b` (warn gate + finding refused exactly where the close stops; blocking likewise; a warn exit without a gitleaks finding stays admitted), `C70-H2c` (clean scan admitted with no gate, warn and blocking, the `not applicable` line unchanged; a stale finding with scan exit 0 is not read; mode off never scans), `C70-H2d` (critical without a gate and a declared capability without a gate are still refused first and spawn no scan). No existing case was changed. No new test file and no new module, so nothing to register in the Verify suite list, the architecture map or the inventory. File lengths: `security-close-check.mjs` 81, the pin test 952 (both at or below 1000).

## Failure class covered

The finding is one instance of "Verify and the close apply different blocking readings of the same scan". Covered in this dispatch: no gate (absent manifest, manifest without the gate), warn mode (exit 1), blocking mode (exit 2), mode off, a clean scan, a stale finding in the evidence file with a zero exit, and the two refusals that precede the scan.

## Not changed / not proven

- The close's scan step and every existing Verify refusal (gate not configured with declared capabilities, critical stakes, not-executed scanners) are unchanged; no new suppression class or ignore authority.
- Only the gitleaks result is compared. A non-gitleaks non-zero warn exit (semgrep or trivy finding, scanner ERROR) is still admitted by Verify while the close would stop on it. Widening it to every non-zero exit is a one-line change but was not made: a scanner ERROR from an unusable execution environment would then turn every Verify red for a reason that is not a finding (the briefing's stop condition).
- A no-gate project's Verify now runs the whole scan (every enabled scanner that is installed), not only gitleaks, because the scan CLI has no single-scanner flag; that costs scan runtime for projects without a gate. The scan's three evidence outputs are already exempt from VEP-DRIFT as the producer's own files.
- A non-gitleaks non-zero exit in a project WITHOUT a gate (for example the scan's default blocking mode stopping on a semgrep finding or a scanner ERROR) still prints `not applicable` and returns 0 while the close stops; the warn-mode residue above is the same gap with a gate.
- The remedy wording is a restatement of the C70-H clause (`rename the binding or move the value out of the source`), not an import: those texts live in `gitleaks-reproduction-gate.mjs` and `gitleaks-core.mjs`, which this check must not import (GMWKC01).
- The refusal reads `evidence/security-latest.json` after a non-zero exit; if the scan crashed before writing, a stale file from an earlier run could be read. A scan that exits 0 never reads it (case `C70-H2c`).
- Not proven against a real gitleaks binary and a real committed secret: the scan is injected through the `spawn` seam. The existing real-scan cases (C8, C11, C18, C25 and the whole of `verify-evidence-producer.test.mjs`) run through the default `spawnSync`.
- The DoD line "the patch applies to the real HEAD" contradicts the briefed chain-slice facts (the patch is a delta on C70 waves 1 to 3); the check follows the facts and does not run `git apply`.
