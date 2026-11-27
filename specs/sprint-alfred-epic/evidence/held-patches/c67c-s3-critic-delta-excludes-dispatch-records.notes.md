# C67C-S3 — a Critic delta round after a close attempt excludes committed dispatch records and the pipeline-state files

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged. Applies on the candidate-67 chain head (8f86457de), independent of the C67C S1 and S2 held patches (it touches other files).

## What it does

Consumer finding (feature close under the installed candidate 67): the first close attempt runs `verify-evidence-producer.mjs`, which needs a clean worktree, so the project committed `project/pipeline-state.json` (changed by result-bootstrap) and
`evidence/dispatch-record-<feature>-1..3.json`. The following Critic delta round derived its bindings with those four files as `sourcePaths`. The Critic rightly saw CR-01a contamination (the raw `report.text` of a dispatch record and the pipeline
state in the review input), refused, and the feature could not close without an override.

- `lib/critic-correction-input-bindings.mjs` (`classify`):
  - `evidence/dispatch-record-<taskId>.json` joins the retained-prior-result patterns. The pattern is exact: repository-root `evidence/`, the task-id character set `lib/durable-evidence.mjs` already reads (`[A-Za-z0-9._-]+`), the `.json` suffix. That is the one layout every writer uses
    (`lib/dispatch-record-write-core.mjs`, `scripts/dispatch-record-write.mjs`, `lib/native-goldfish-host-finalizer.mjs`), and the dispatch-record lane refuses a nested evidence directory outright.
  - `project/pipeline-state.json` and `.claude/pipeline-state.json` get the project-state record role through a new private constant `PROJECT_STATE_LIFECYCLE_FILES`. It is deliberately NOT added to the exported `PROJECT_STATE_CONVENTION_FILES`, because the preflight's history-guidance text lists that set.
  - `criticExcludedRole` and so the Critic's read guard use the same `classify`; no second edit was needed.
- `lib/critic-evidence-carry.mjs` (investigation 2): measured first. A close-attempt commit holding the dispatch records and the two pipeline-state files already carries (both are record-only paths, `lib/record-only-paths.mjs`); that part needed no change. The adapter `verify-evidence-producer.mjs --prepare` writes
  (`project/consumer-verify.mjs`) did end the carry (`offendingPaths: ["project/consumer-verify.mjs"]`, measured RED). It is now admitted by `isPreparedConsumerVerifyAdapter`: added or modified, regular non-executable file, bytes exactly equal to the producer's own output. The expected bytes are a literal copy of `CONSUMER_VERIFY_ADAPTER`
  (`lib/consumer-verify.mjs`) because this kernel file takes no import of a write-capable module; `critic-evidence-carry.test.mjs` imports the real constant, so a drift of either copy turns the case red.

## Cases (added, nothing existing changed)

- `scripts/critic-dispatch-preflight.test.mjs` "CCI (2f)": a fixture range of one source commit and one close-attempt commit holding the three dispatch records, both pipeline-state files and the adapter. The five files land in `exclusions` with their roles (retained prior result / project-state record), a single `added` version each,
  `blobAfter` equal to `git rev-parse <head>:<path>`, `sha256After` equal to the file's SHA-256, mode 100644; none is in `sourcePaths`; no body marker reaches the document. Twelve look-alikes (another name, `.bak`, a nested or other-directory `evidence/`, `backlog/evidence/` and `specs/<f>/evidence/` records, a dispatch-attempt file,
  a source file named like a state file) and the adapter stay source. `criticExcludedRole` answers the same for the five and `null` for the rest. The existing addendum case (2e) is untouched and green.
- `lib/critic-evidence-carry.test.mjs` "C67C-S3": records plus state carry; with the adapter's exact bytes the range still carries and `administrationDocumentationOnlyCommit` is true; a changed byte, the exact bytes at another path and an executable mode stay content.

RED before the production edit (inside the clone): the 2f case failed with `actual: []` against the five expected exclusions; the carry case failed with `["project/consumer-verify.mjs"]  actual: false, expected: true` after its records-and-state assertion passed. GREEN after: both pass.

## Not changed / not proven

- `backlog/evidence/dispatch-record-*` and `specs/<segment>/evidence/dispatch-record-*` are NOT excluded: no writer places a record there, so they stay source (pinned as look-alikes). Dispatch attempt/terminal/admission files (`dispatch-attempt-*.json`) are another name and stay source.
- `project/consumer-verify.mjs` is not excluded from the Critic's source list (it is one fixed adapter line set the Critic can read); only the carry-forward admits it.
- The Critic's CR-01a rule, its refusal and the prompt template are unchanged. No new file, no new import into a kernel file.
- Not proven against the consumer repository itself (not available); reproduced in a fixture range. The full Verify run was not made.
