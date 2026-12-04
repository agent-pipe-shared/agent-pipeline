# C75 assumptions, clarified with the PO before the apply

The PO said on 2026-12-03 at about 00:40 that the Claude report findings should be built directly, with no tiles, and that every assumption should be recorded here. The PO answered every assumption below as a tile on 2026-12-03 in the morning.

| # | Topic | Assumption taken | Built in | PO answer 2026-12-03 |
|---|---|---|---|---|
| A1 | C75 V lane flags | `module-slice-proposal` admits `--done` and `--max-serial-depth` beside `--prd` and `--root`. | V | confirmed: all four flags |
| A2 | C75 V verify proposal | The proposal offers both forms, the plain glob and the glob with `--test-timeout=120000`. | V | confirmed: both forms |
| A3 | C75 Y user-doc classifier | `README*` anywhere, plus `docs/**` except `docs/adr/**`. `docs/contracts` counts. | Y | confirmed |
| A4 | C75 Y browser evidence | No reader of browser evidence exists, so the browser item stays named for a documentation change. It never blocks. | Y | confirmed |
| A5 | C75 X consent in the form | Consent stays the preflight's own chat question. The one form carries the intake, the author and an actor that is always present, prefilled from git config. | X | confirmed |
| A6 | C75 X probe timing | The probe runs where the form appears, and host-managed repositories skip `.git`. Whether a Codex sandbox counts as host-managed is not measured. | X | confirmed; the next greenfield run measures the Codex case |
| A7 | C75 W export scope | Export and readback cover every bundle. A readback that has not run is an open item at the release, not a gate. | W | confirmed: open item |
| A8 | C75 W late receipts | Push, release and final receipts arrive after the bundle build and are missing from the manifest. | W | CHANGE: the manifest is rebuilt and exported again after the push (new package before the apply) |
| A9 | C75 Z phase times | Phase times stay null with a stated reason, and no phase recorder is built. | Z | DEFERRED: decide later whether a phase recorder is really needed, and what it costs and brings |

## Waves 7 and 8 (PO 2026-12-03, late evening: "work autonomously through to the apply script, make assumptions, no more tiles")

These are open for the PO's review at the apply. None of them changes the PRD or the Spec.

| # | Topic | Assumption taken | Built in |
|---|---|---|---|
| A10 | Security triage decisions | The triage decision file lives in the repository as `evidence/security-triage-decisions.json`. | AB |
| A11 | Reads outside the root | The read rule follows the standing decision D96: reading outside the repository is allowed except for credentials, and writes are unchanged. The runner scratchpad stays refused, and the refusal names `scratch/` (PO correction 2026-12-03). | AE |
| A12 | Audit store resolution order | The explicit flag wins, then the machine-plane setting, then `PIPELINE_AUDIT_STORE`, then none. A store that does not resolve is an open item, never a gate. | AJ, AK2 |
| A13 | Audit store env fallback | The `PIPELINE_AUDIT_STORE` fallback also reaches three further readers, and no digest changes. | AI |
| A14 | Windows fixes | The AH Windows fixes are proven only by the next Windows greenfield run. | AH |
| A15 | Status line ETA | The ETA is the upper bound of the median of the recorded runs, never a promise. | AF |
| A16 | Where the audit store setting lives | The setting is the optional machine-plane key `auditStore` (`~/.agent-pipeline/machine.json`, per machine, never committed). It does not go in `pipeline.user.yaml`, which is a committed project file with a closed schema (AK stopped on that premise and was cancelled as wrong-premise). The signing path's read-only copy of the machine-plane validator accepts the same key. | AK2 |
| A17 | Host-commit retry bound | Only a locked index, or staged paths owned entirely by a running sibling, are retried: at most 3 attempts in at most 5 s, inside the stop's remaining time. A lock is never removed. | AM |
| A18 | mkdir before approval | mkdir is refused only in the devplan lane. It is not added to the shared write-executable list, because the protected-test-path fallback would then refuse any command that merely names mkdir. "After the plan approval" means the implementation phase. A mkdir of a protected test path is not yet judged by the protected-test-path rules, and the PowerShell aliases `md` and `mkdir` stay unclassified (follow-up). | AO |
| A19 | Empty legacy State advisory | The advisory is a third admitted ready-gate warning code, `legacy_state_empty_leftover`, and the project stays ready. | AN |
| A20 | Registry memo key | The memo key covers row refs and the lstat identity of every walked entry. It is stronger than the briefed known-path set. Counters reset per admission deadline. | AL |
| A21 | Drift record of a top-level mismatch | A top-level mismatch carries drift cause `unknown`. AFR18 was restated under QG-04 and keeps its exact detail. | AM |
