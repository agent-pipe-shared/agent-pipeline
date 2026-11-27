# Verify reports drift from its own security outputs (input to C68)

PO report of 2026-11-27 from a consumer repository: `finish-feature.mjs
--one-shot` stopped with `VEP-DRIFT`, which would have forced one more
commit and a fifth Critic round before the acceptance signature. The
consumer removed the three untracked files by hand.

## Cause (checked on `feat/sprint-alfred`)

1. `verify-evidence-producer.mjs` runs `baseline-security`, which goes
   through `security-close-check.mjs`. That script starts
   `security-scan.mjs --root <root> --scan-mode snapshot` without
   `--out-dir` (`plugins/pipeline-core/scripts/security-close-check.mjs:35`).
2. The scan therefore writes its delivery evidence into the repository:
   `evidence/security-latest.json`, `evidence/security-latest.v2.json` and
   `evidence/security-latest.v2.verdict.json`
   (`plugins/pipeline-core/scripts/security-scan.mjs:560`, `:576`, `:577`).
3. After the run, the producer checks that the tree stayed clean:
   `candidateIdentity(root, [target, canonicalTarget])` at
   `plugins/pipeline-core/scripts/verify-evidence-producer.mjs:669`. The
   same call sits at `:557`, `:565` and `:585` before the run. The check
   reads `git status --porcelain=v1 --untracked-files=all` (`:206-214`), and
   it exempts only the producer's own targets and `slice-queue.json`. The
   three security files the same run just wrote make the candidate "dirty",
   so the run reports `VEP-DRIFT`.

Status: confirmed by reading the code; not reproduced in a test yet.

## Fix for C68 (bug, no decision)

- When `baseline-security` runs inside this producer run, its three output
  paths join `ownOutputs` in both the start and the finish check. Every
  other new or changed path still makes the candidate dirty.
- Regression test: a producer run with `baseline-security` on a clean tree
  ends without `VEP-DRIFT`. A foreign untracked file still yields it.
- The alternative of writing the close-check scan to `scratch/` is not
  chosen. The close reads those files as delivery evidence under
  `evidence/`.
