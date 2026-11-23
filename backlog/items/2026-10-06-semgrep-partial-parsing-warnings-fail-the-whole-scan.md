---
schema: pipeline.backlog-item.v1
id: pipeline.semgrep-partial-parsing-warnings-fail-the-whole-scan
type: defect
owner: pipeline
status: closed
created: 2026-10-06
source: "SEMG-d / SEMG-r measurements, Alfred night 2026-10-05/06 (specs/sprint-alfred-epic/evidence/night-2026-10-05/semgrep-scanner-error.md)."
sprint: alfred
done_when: manual
closed_at: 2026-11-23
closure_repository: self
closure_commit: 72dbaffeff521c22b64a29136e0ba818c139a246
closure_evidence: plugins/pipeline-core/lib/pins/semgrep-partial-parsing-warnings-fail-the-whole-scan.test.mjs
---

# semgrep partial-parsing warnings fail the whole security scan

## Description

On this repository the semgrep adapter (`plugins/pipeline-core/scripts/security-adapters/semgrep.mjs:184-192`) turns
any non-empty `errors[]` in semgrep's JSON into `scanner_error` and returns zero findings. A whole-repository run on
native Windows (semgrep 1.171.0, shipped default ruleset) exited 0 with 17 results and 6 `PartialParsing` entries at
level `warn` on regex-heavy `.mjs` files; the adapter reported ERROR and dropped all 17 results. The security-scan
Verify suite therefore cannot pass on this repository, and the results it did produce are never shown.

## Triggering situation

`security-scan` row of the 2026-10-05 verify triage (`specs/sprint-alfred-epic/evidence/verify-2026-10-05/triage.md`
line 39, "semgrep scanner_error", then classified "likely env"); reproduced and explained by SEMG-r on 2026-10-06.

## Affected artifact

`plugins/pipeline-core/scripts/security-adapters/semgrep.mjs` (error classification), its tests, and the security-scan
route's result reporting.

## Proposal

PO decision (security-gate semantics), options: (A) keep fail-closed on every `errors[]` entry, and instead exclude or
restructure the files semgrep cannot parse; (B) treat `level: warn` partial-parsing entries as degraded coverage — the
scan reports its findings and names the partially parsed files, and the gate decides on findings plus a visible
coverage note — while `level: error` and timeouts stay `scanner_error`. In either case the dropped results must not
disappear silently. Test-first: a fixture with a warn-level `errors[]` entry and one finding pins the chosen behaviour
before the change. Due before the 0.7.0 release candidate.

## Triage (filled in by the Elephant of the next Pipeline session)

- **Decision:** fixed in source — closes after the 0.7.0 candidate host checklist (status stays `open` until then).
- **Rationale:** commit(s) `28eac0677, d69d39ad5`.
- **Assignment (if accepted):** sprint-alfred-epic close-out batch.
- **Date:** 2026-10-08.

### Blocker analysis 2026-10-22

Read-only survey of the open clauses that the delivery remeasure assigned to native-host, verify-wsl, po-decision or po-signature (evidence: `specs/sprint-alfred-epic/evidence/blocker-analysis-2026-10-22/`). Status key: LINUX-RUN and WINDOWS-INTEROP-RUN are runs an agent can do from the WSL host; HOST-SESSION-NEEDED, PO-DECISION and PO-SIGNATURE are not agent work.

- **WINDOWS-INTEROP-RUN** — A whole-repository native Semgrep run (the original Windows measurement) is not covered by the fake-binary pin
  Run the shipped security scan on the whole repository clone with real native Semgrep (1.171.0 shipped ruleset) via cmd.exe; expect the 17 results reported with a visible partial-parsing coverage note instead of ERROR. Whole-repo scan may take several minutes; needs Semgrep installed on the Windows side.
