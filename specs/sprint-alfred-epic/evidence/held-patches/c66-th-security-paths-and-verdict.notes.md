# c66-th — security evidence carries no absolute working directory; a skipped tool reads skipped (C66 TH, T15 and T23)

Apply order: this patch is a delta on top of the c66-int chain (clone base 0365fcbc6 = repository state plus the delivered held patch c66-int). It does NOT apply to a checkout that lacks c66-int; apply c66-int first, then this patch (`apply --check` on the clone that carries c66-int: exit 0; against the real HEAD it fails by design).
Criterion binding: AC-175 is the closest existing accepted criterion (a fresh bounded attempt under its unchanged Spec text). The PRD and the Spec are unchanged.

## What it changes

- T15 (`scripts/security-scan-cli-support.mjs`, `scripts/security-scan.mjs`): new pure `relativizeEvidencePaths(value, {roots, homes})`. Before the evidence core is hashed and written, every string value has the repository root, the scan (snapshot) root, the snapshot parent and their realpaths replaced by the repository-relative form (`.` alone, nothing before a separator) and the home directories (`HOME`, `USERPROFILE`, `os.homedir()`) by `~`. Matching is longest first and only at a path boundary. `payloadSha256` is computed over the scrubbed core; the v2 envelope, the v2 verdict and the diagnostics sidecar are built from the scrubbed `evidence`, so all written files and the returned `evidence` agree.
- T23 (`lib/security-close-status.mjs`, `scripts/security-scan.mjs`): the closed v2 outcome vocabulary (evaluator, not in scope) reads a skipped optional capability `not-applicable`. The v2 verdict now carries an additive `skippedCapabilities` map (capability id to reason) for every capability whose scanner entry reads `tool-unavailable` while its outcome is `not-applicable`; `closeSecurityScope` reports those checks as `skipped`, so the close sentence reads `cap.secrets (skipped)`. `not-applicable` stays for an absent ecosystem (trivy with no infrastructure files, osv-scanner with no package sources).
- Premise check for T23: `deriveSummaryVerdict` and `deriveReportStatus` already read a binary-missing or untrusted tool as `tool-unavailable` (verdict INCOMPLETE/PARTIAL); the NOT APPLICABLE wording came from the v2 capability outcomes and the close scope line. Both v1 functions are unchanged and no pinned verdict text changed.
- `catalog-unavailable` (security-scan.mjs, `sourceCapabilityPlan`): cause named, not fixed. It reads `governance/security-controls/catalog.json` under the scanned root; that catalog exists only in the Pipeline's own repository and the plugin ships none, so a fresh consumer has no file to read. This is a real absence by design (an existing case documents it), and a default catalog would activate required capabilities and change blocking behaviour, so it is not a one-line default.

## Tests

- RED before the first production edit (clone, `security-scan.test.mjs`, exit 1): `T15: no written evidence file holds the repository root or the home directory` (security-latest.json and security-latest.v2.json held absolute roots), `T15: the in-memory evidence is the written form`, `T15: a path-bearing reason stays readable` and two T23 cases (`cap.secrets/cap.sca/cap.sast` read `not-applicable`, expected `skipped`).
- GREEN on the final tree (via `test-in.mjs`, exit 0): `security-scan.test.mjs` pass (exit 0), `security-scanner-diagnostics.test.mjs` 32 of 32, `security-scan-v2-integration.test.mjs` 9 of 9, `pins/security-scanner-failure-provenance.test.mjs` 13 of 13; the check file 2 of 2.
- The new cases live in the existing registered `security-scan.test.mjs`; no new test file other than the check file.

## Not changed / not proven

- Which scanners run and every blocking threshold are unchanged; the evaluator vocabulary (`RUN_OUTCOMES`) is unchanged.
- Temporary roots of the Semgrep/Trivy baseline snapshots are not known to the scrub; a reason naming one would keep that temp path. Not observed in the tests.
- Other consumers of the evidence (close, guard-push) were not run individually; the integrated Verify is the Coordinator's. Full Verify was not run.
