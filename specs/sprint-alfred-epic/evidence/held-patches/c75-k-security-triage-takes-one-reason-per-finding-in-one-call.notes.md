# C75 K (R-13) — security triage records a list with one reason per finding in one call

Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged. Source: intake row R-13 and the PO tiles of 2026-12-02 on section I (an Antigravity greenfield needed seven triage calls for seven identical safe sinks).

## What it adds

- New form `security-scan.mjs --record-triage-file scratch/<list>.json`: a JSON array of `{"id","decision","reason"}`, one decision and reason PER FINDING, one call.
  - Chosen over a repeated `--triage <id>=<reason>` because a reason holds spaces, quotes and punctuation: in the closed shell grammar that is a quoting trap; a file written with the Write tool and one plain `node` command has none.
  - `lib/security-triage-receipt.mjs`: `recordTriageList({ root, entries, now })` is the one writer; `recordTriageReceipts` (the shared-reason batch and the single-id form) now delegates to it, so the rows are the same single receipts: same schema, same `expiresAt` lifetime for a dismissal, same checks (decision, blank or over-2000 reason, id shape, finding known to the scan evidence), one atomic replace.
  - One bad entry refuses the whole list, names the finding (or the id) in the typed error, writes nothing. A repeated id in one list is refused whole (`TRIAGE-FINDING-ID`: two reasons for one finding are ambiguous).
  - `readTriageBatchFile(root, path)`: only an existing regular file (lstat, no link) at `scratch/...`, forward slashes, no `.`/`..` segment, at most 256 KiB, a non-empty array of closed `{id, decision, reason}` string objects; otherwise `TRIAGE-BATCH-FILE` (exit 2). The CLI parse stays in the script (a few lines); the file reading lives in the lib, so security-scan.mjs is 990 lines (bound 1000).
  - The flag takes no `--record-triage`, `--decision` or `--reason` (usage error, exit 1). The acceptance-limit warning after recording runs when any recorded receipt is a dismissal.
- Discoverability: `formatPendingTriageLines` adds one line naming the list form (file shape and command) when more than one finding is pending; one pending finding prints no such line. `--help` names the form.

## Test-first

RED before the first production edit (inside the clone): lib suite 10 of 12 pass, the two new cases fail (`recordTriageList` and `readTriageBatchFile` are not functions); scan suite fails on the new C75 K assertions (for example `--record-triage-file records every listed finding ... expected [0,3], got [1,1]`; the usage text and the pending lines lack the form).
GREEN: `security-triage-receipt.test.mjs` 12 of 12 pass (exit 0); `security-scan.test.mjs` pass (exit 0), including the new C75 K assertions inside the existing C73 S5a block (no new case id there).
New case ids (case-completion rows needed): in `lib/security-triage-receipt.test.mjs` two tests, "C75 K (R-13, AC-264 closest accepted criterion): recordTriageList writes one single-receipt row per entry ..." and "C75 K (R-13): readTriageBatchFile reads only an existing repo-relative file under scratch/ ...".
Failure classes covered: unknown id, malformed id, blank reason, oversized reason, unknown decision, repeated id, empty list, file not JSON / not an array / extra key / missing key, path outside scratch/, `..`, an evidence path, a missing file, mixing with the shared-reason flags, the limit warning for a list.

## Guard catalogue

No edit to lib/guard/*. The command is a plain `node <plugin-root>/scripts/security-scan.mjs --record-triage-file scratch/triage.json`; if the guard's script-argument catalogue enumerates the flags of security-scan.mjs, it has to admit `--record-triage-file <repo-relative scratch path>` next to `--record-triage`, `--decision`, `--reason` (the exact catalogue line was not found by this slice: the plugin source has `record-triage` only in security-scan.mjs, the receipt lib, security-completeness-gate.mjs and finish-feature.mjs).

## Not changed / not proven

- `security-completeness-gate.mjs` and `finish-feature.mjs` still print the single/shared-reason `--record-triage` hint (outside the write scope); both stay correct.
- An intermediate symlinked `scratch` directory is not detected (only the file itself is lstat-checked); the same trust level as the other scratch inputs.
- No full Verify, no Critic round, no end-to-end greenfield run; the guard admission of the new flag is unproven.
