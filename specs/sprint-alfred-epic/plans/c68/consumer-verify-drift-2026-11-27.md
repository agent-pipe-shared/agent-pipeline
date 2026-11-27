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

4. **The trigger is the project's own `.gitignore`.** A project onboarded
   from scratch gets the ignore seed with `/evidence/`
   (`plugins/pipeline-core/lib/project-onboarding-v3-c34-1.mjs:110`), so the
   three files stay invisible to `git status`. That is why the three
   greenfield runs of the same day passed. The seed is written only when the
   repository has no `.gitignore` at all. A project that already has one
   is only told what to add (`REQUIRED_PROJECT_IGNORE_PATTERNS`, the
   ignore-gap ask in the same file). Without `/evidence/`, the producer's
   own security outputs make the tree dirty.

Status: the code path and the trigger are confirmed by reading; not
reproduced in a test yet. Not known before: the one backlog item that
names `VEP-DRIFT` has another cause, a tracked `--out` file removed first
(`backlog/items/2026-10-31-critic-full-fallback-round-bindings-and-finding-disposition-role.md:53`).

## Fix for C68 (bug, no decision)

- When `baseline-security` runs inside this producer run, its three output
  paths join `ownOutputs` in both the start and the finish check. Every
  other new or changed path still makes the candidate dirty. This holds
  whatever the project's `.gitignore` says.
- The missing ignore entry stops being a silent ask: the bootstrap readback
  and the close name the missing `/evidence/` entry with the exact line to
  add.
- Regression test: in a project whose own `.gitignore` lacks `/evidence/`,
  a producer run with `baseline-security` on a clean tree ends without
  `VEP-DRIFT`, and a foreign untracked file still yields it.
- Writing the close-check scan to `scratch/` instead is not chosen: the
  close reads `evidence/security-latest.v2.verdict.json` as delivery
  evidence (`plugins/pipeline-core/scripts/finish-feature.mjs:824`, `:851`).
