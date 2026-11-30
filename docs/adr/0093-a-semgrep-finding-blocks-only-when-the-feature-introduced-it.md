# ADR-0093: A Semgrep finding blocks only when the feature introduced it

> Agent-Pipeline · Sprint Alfred · 2026-11-12

**Status:** accepted (2026-11-12, PO tile, register D242). Built in candidate 28e. Not yet run on a real consumer repository.

**Context source (PO tile, 2026-11-12):** for the Semgrep rule pack the PO chose the recommended option: block only findings that are new in the feature (Semgrep's `--baseline-commit` against the feature's start); findings that existed before are listed and do not block.

## Context

The security scan of a feature close runs every scanner over the whole candidate tree, and any finding at a blocking severity (`security.thresholds.block_on`, default critical and high) blocks. A team that adopts the Pipeline on an existing Java or .NET repository, and a stronger Semgrep pack (candidate 28e), would get every string-built query of the last ten years as a blocking finding at its first close, unrelated to the feature. The tile limits the block to what the feature introduced, without hiding the rest.

Measured with Semgrep 1.170.0 OSS on throwaway repositories before building (Linux, WSL2, 2026-11-12):

- With `--baseline-commit` Semgrep reports only the new findings; the older ones are absent from its output, not marked. It matches by code, not by line, so code that only moved is not new.
- Both of its passes cover only the files changed since the base (10.0 s full scan against 3.1 s with the base, 200 files with 20 changed).
- It checks the base commit out in the tree it scans; killed during that pass, the tree is left on the base commit.
- A base commit that does not exist ends the run with exit 2 (a scanner error under the adapter's fail-closed rule).
- The rule id is derived from the rule file's path relative to the working directory, so a rule file inside the scanned tree gets a different id in another worktree.
- The OSS JSON has no usable fingerprint (`"requires login"`).

## Decision

1. **The full scan stays as it is.** Every finding stays in the evidence and in the printed summary.
2. **A second pass decides what is new, only when needed.** When the full Semgrep scan has a finding at a blocking severity, `security-scan.mjs` runs Semgrep again with `--baseline-commit <feature start>`, in a second throwaway detached worktree of the same candidate (never in the shared scan snapshot), and removes that worktree afterwards whatever happened. A project `rules_dir` is read from that worktree's own copy so the rule ids line up.
3. **The baseline is never a caller's input.** `lib/semgrep-baseline.mjs` reads it from the candidate snapshot: the State file's active feature, else its last closed feature; the start of that feature's range by the one definition the close already uses for its commit count (`featureRangeBase` in `lib/close-commit-split.mjs`: the parent of the first first-parent commit that touched `specs/<feature>/`); the base must be a commit and an ancestor of the candidate.
4. **Existing means: reported by the full scan, not reported as new by the baseline pass.** Matched by rule, path relative to each worktree, and line. The judgement is recorded in the evidence under `execution.semgrepBaseline` (feature, base commit, the existing findings, the new count); the finding envelope and the v1 key set are unchanged.
5. **One verdict function.** `blockingFindings` in `lib/semgrep-baseline.mjs` decides the scan's exit code: a finding blocks when its severity is in `block_on`, except a Semgrep finding the applied baseline names as existing. Every gate that reads the security evidence's `exitCode` (close, push, publication, release) inherits it; the v2 evaluator never re-derived blocking from severities.
6. **Fail closed, labelled.** The baseline is `unavailable`, and every blocking-severity finding blocks as before, when the State names no feature, the range or base cannot be read, the base is not an ancestor, the worktree cannot be created, the pass fails or times out, a finding of the pass has no counterpart in the full scan, the added files cannot be listed, or a finding judged existing sits in a file the feature added. The summary prints why.
7. **Older findings are visible.** The summary lists them (up to 20, then a count pointing at the evidence) and says they do not block.

## Consequences

A team can adopt the Pipeline on an existing codebase without a first close that fails on old findings, and every finding the feature adds still blocks. Because the baseline comes from the last closed feature after a close, the push of a closed candidate judges the same way the close did; code committed after that feature's start, inside or outside a feature, counts as new.

Known limits:

- A finding whose cause spans a changed and an unchanged file is judged only in the changed files (Semgrep limits both passes to them).
- Only Semgrep has a baseline. gitleaks, osv-scanner and the license check still block on every finding; a secret found by the default pack's two Semgrep ERROR rules (PEM private key, provider-shaped secret) that predates the feature no longer blocks through Semgrep, and gitleaks still blocks it.
- A blocking close costs a second, shorter Semgrep run.
- The feature start is read from history: a commit that touched `specs/<feature>/` before the code it carries makes that code part of the baseline. History is not rewritten under the Pipeline's guards, and the range is the one the close already prints.
- Not run on native Windows.

## Affected contracts

ADR-0091 (the close's SBOM) and the close-commit split share the feature-range definition. The Semgrep rule pack of candidate 28e, which makes the severe classes blocking, is a separate decision (ADR-0094).

## Addendum 2026-11-29 (candidate 71): every finding from medium upward is triaged before the acceptance freeze

**Authority.** PO tile W3/W4, 2026-11-29, on the Claude Code Windows greenfield report (`specs/sprint-alfred-epic/plans/c71/claude-windows-greenfield-070-12-triage-2026-11-29.md`, rows W3 and W4 and section "PO decisions"). Register entry: `docs/state.md`, 2026-11-29.

**Why.** In that run the security verdict said PASS while 4 of 5 Semgrep medium findings had no triage. A triage receipt was required only for the DOM-injection-sink rules (`lib/security-triage-receipt.mjs`, `TRIAGE_REQUIRED_RULES`), and the close named the rest only after the acceptance. The triage commit that followed changed `project/security-triage-receipts.json` after the acceptance freeze. That broke the Critic carry and blocked the push.

**Decision.**

1. **Every finding at severity medium or above that the feature introduced needs a triage receipt**, from every scanner whose evidence the verdict reads (Semgrep after the baseline pass of Decisions 2 to 4, Trivy, osv-scanner), not only the DOM-sink rules. A finding the baseline judges existing (Decision 4) is listed, as today, and needs none. A blocking finding (Decision 5) still blocks; a receipt never unblocks it.
2. **Until every such finding has a receipt, the security verdict is not PASS.** It reads `PASS-PENDING-TRIAGE` and names the number of open findings and the triage command. The close stops before the product-acceptance stop with that count and the command, never after it.
3. **The receipts belong to the accepted candidate.** The triage happens before the acceptance freeze, so `project/security-triage-receipts.json` is part of the candidate the acceptance signature binds. The acceptance card lists each receipt (finding id, rule, path, decision, reason). The Critic carry and the push therefore stay intact. A receipt changed after the freeze is a change of the accepted candidate, as any other file is.
4. **The receipt shape stays as it is** (finding id, decision, reason). Only the set of findings that need one widens.

**What does not change.** Decisions 1 to 7, the blocking severities (ADR-0094) and gitleaks: a secret still blocks and is never triaged away.

## Addendum 2026-11-30 (candidate 72): the v2 security verdict is the exit authority, the shipped catalogue is the consumer fallback, and the triage carry is structural

**Authority.** PO decisions of 2026-11-29 on findings C46 (security v2 as the exit authority; the default control catalogue ships in the plugin) and C61 (the carry of a triage receipt is checked structurally), and the Windows field report of an existing web project (osv-scanner v2). Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged. Plan: `specs/sprint-alfred-epic/plans/c72/intake-findings.md`.

**Why.** (1) `security-scan.mjs` decided its exit code from the v1 rules alone; the policy-complete v2 verdict was written beside it, exit-neutral (CYB-2E, Option B). A project without package sources or without the SCA binary therefore exited 0 with `cap.sca` required and missing, and a consumer project never saw a plan at all: its control catalogue lives in the Pipeline repository only, so the plan read `catalog-unavailable` with nothing required. (2) The Windows run printed the temporary candidate worktree path with forward slashes, the path scrub matched only backslashes, and the absolute path (with the user's home) reached the written evidence; the finding id hashes the path, so every run produced a new id. (3) The carry compared an appended triage receipt with `evidence/security-latest.json`, an untracked output that every re-scan overwrites, so a receipt committed before a re-scan that changed an id read as unreviewed.

**Decision.**

1. **The v2 verdict is the exit authority** of `security-scan.mjs`. The scan blocks, by the gate mode (`blocking` exit 2, `warn` exit 1, `off` exit 0), when the v1 rules block (an error, a finding at a blocking severity, an uncertain candidate) **or** a required capability did not reach an accepted state (`required-capability-missing` above all) **or** the capability plan could not be built. `not-applicable` (an exact completed no-source signal) and `pass` stay green. The verdict document names the authority (`exitAuthority: v2-security-verdict`), the v1-only exit code (`v1ExitCode`), the final one (`exitCode`) and `coverage`: passed, not applicable and required-capability-missing listed separately, the last with the capability, its tool, the reason it did not run and why it is required. The scan prints the same three lists.
2. **A default control catalogue ships in the plugin** (`plugins/pipeline-core/governance/security-controls/catalog.json`, byte-identical to the repository catalogue, pinned by a sync test). A project's own `governance/security-controls/catalog.json` wins; a project without one uses the shipped catalogue (plan source `plugin-default-catalog`), so a consumer never reads `catalog-unavailable`. A project catalogue that is present but malformed is a plan fault and blocks; it is not replaced silently by the shipped one.
3. **Scan evidence is path-free and its finding ids are stable.** The path scrub matches separators as `[\\/]+` segment by segment and, for a Windows-shaped root, case-insensitively; the osv adapter reports a root-relative, `/`-separated path; the roots and their realpaths are resolved before the snapshot is removed. Two scans of the same content from two temporary roots write the identical finding id.
4. **The carry of an appended triage receipt is structural.** `lib/critic-evidence-carry.mjs` admits `project/security-triage-receipts.json` when the file keeps the closed receipt schema, the earlier rows are an unchanged prefix, and only well-formed rows (id `sf-<16 hex>`, a known decision, a bounded non-empty reason) were appended. It no longer compares a row with the scan evidence. Which findings need a receipt stays the receipt writer's and the close's open-item check's decision. Every other carry rule is unchanged.

**What does not change.** The completeness gate's own recomputation of the aggregate verdict (a plan fault is carried in `planFault`, outside the `verdict` block it recomputes), the blocking severities (ADR-0094), the semgrep and trivy baselines, gitleaks and every other carry class.

