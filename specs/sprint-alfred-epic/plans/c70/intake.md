# Candidate 70 intake (collected 2026-11-28)

Candidate 70 is built directly on the real HEAD after the PO applies candidate 69 (PO tile 2026-11-28: every greenfield finding goes into the release line, the candidate is not urgent; applying C69 first and building C70 on top is the simpler route). The release steps that were planned after C69 (SemVer freeze, the doc-reconciliation record entry for the frozen candidate, T7 reader round two) move behind C70.

## From the Antigravity greenfield report of 2026-11-28

Triage with evidence: [agy-greenfield-070-12-triage-2026-11-28.md](../c69/agy-greenfield-070-12-triage-2026-11-28.md).

| Id | What | Size / tier | Notes |
|---|---|---|---|
| G2 | A consumed, untracked `project/resume-hint.json` is the Pipeline's own file in every clean-tree check of a ceremony, not only in the close route | small, implementor | one shared predicate with `discardConsumedUntrackedResumeHint` (`scripts/finish-feature-support.mjs`, C55); `lib/pipeline-owned-files.mjs` `classifyDirtyTree`; consider the consumer `.gitignore` line too |
| G4 | Antigravity split Critics get a sanctioned fill route: `prepare-dispatch.mjs critic` emits the request files with the model filled, and the envelope's `ruleset-sha` comes from the plugin snapshot, never the candidate HEAD | medium, deep (Critic contract) | `lib/critic-briefing-build.mjs` refuses the `MODEL` slot by design today; a short design note first |
| G7 | An admission for `critic-diagnostic-evidence.mjs` naming a gate-strength path in `--guardrail` (read only; it writes only under `specs/<feature>/evidence/`) | medium, deep (guard code) | `lib/guard/gate-strength-lane.mjs` `GATE_STRENGTH_SHELL_READ_ONLY_SCRIPTS`; GST33 pins that every listed script is write-free, so it needs its own shape, not the list |
| G8 | One landing command per finished wave instead of plan / apply / attested / dispatch record / kill per slice (about 50 main-agent turns for ten branches) | large, design first | biggest turn and token cost of the run |
| G3 | `configure-verify` checks the verify command before it is frozen (for example that `node --test <path>` resolves to test files on the installed Node) | small to medium | the `node --test tests` failure on Node 24 cost a signature round |
| G5 | `critic-split-merge.mjs --child` vs `--packet`: one finalizer route named in the `prepare-dispatch` output | small | read the finalizer first |
| G6 | One-line synopses of the most used scripts in `agent-obligations.md`; carry `planSha256` in one-step integration; flag spelling (`--root`) | small to medium | eleven avoidable exit-2 calls |

## From the Codex greenfield report of 2026-11-28

Triage with evidence: [codex-greenfield-070-12-triage-2026-11-28.md](../c69/codex-greenfield-070-12-triage-2026-11-28.md). The audit-bundle commit refusal (X1) is the same cause as G1 and fixed in C69.

| Id | What | Size / tier | Notes |
|---|---|---|---|
| X1 | One end-to-end case per commit form the close writes (bundle, follow-up, push-proof addendum) against really installed hooks | small to medium, implementor | extends the 68A case in `scripts/commit-msg-hook-install.test.mjs` |
| X5 | A reviewed public-identifier class for product source in the gitleaks exception gate, bound to path, line, rule and value digest; run the close scan already on the first integrated candidate | medium, deep (security) | `scripts/security-adapters/gitleaks-reproduction-gate.mjs` `reviewedValueClass` admits `public-identifier` only for Pipeline records; design note first |
| X2 | Browser capability read once at bootstrap per runner and shown before the vertical slice | small to medium | with G9 |
| X3 | Serial integrator with idempotent hand-over for Goldfish returns | large | merge into the G8 design |
| X4 | Each refused read-only command of the run as a guard fixture (admitted, or a working spelling in the refusal) | medium, deep (guard code) | needs the exact commands from the PO |
| X8/X9 | Stale design queue head in the continuity projection after a compaction; missing slice id / package field at dispatch | medium | reproduce with a fixture first |
| X6, X7, X10, X11 | Mode-switch timing, evidence freeze / `TypeError` driver, Codex Critic return file, "nothing to paste back" wording | small each | read first; X7 needs the driver name |
| X12 | Measure the Codex host approval-review cost (about 38 % of uncached input) and what triggers it | measurement | no change before the measurement |

## Toil scan of both reports (PO request 2026-11-28)

[toil-scan-2026-11-28.md](toil-scan-2026-11-28.md): T1 to T15, toil that the ranked findings do not name. T1 (one closing ceremony for acceptance and push) needs a PO decision; T4 (one Critic round command per runner) absorbs G4, G5, G7 and X10; T15 is G8/X3 and T14 is X12.

## Carried from candidate 69

| What | Source |
|---|---|
| The scratch cleaner does not handle `.git`-file worktrees or quoted alternates lines (I9 kept them out of scope) | `specs/sprint-alfred-epic/evidence/held-patches/c69-i9-scratch-cleaner-keeps-borrowed-object-stores.notes.md` |
| `project/architecture-decisions.compiled.json` has not been recompiled since 2026-11-22 (inventory-only; a recompile changes about 800 lines); it still carries the old ADR-0009 digest | `docs/state.md`, C69 Full Verify notes |
| `modelRoleBootstrap` reports `MODEL-ROLE-BOOTSTRAP-POLICY-REQUIRED` on this checkout (configuration) | C69 findings |
| ~~After the C69 apply on this checkout: `routine-repair.mjs run stale-record-aside`~~ ran 2026-11-28: 73 dispatch records older than 30 days moved aside (`agent-pipeline/routine-repair-ledger.jsonl`); the command needs `--root` and `--reason` as well | `docs/state.md` C69 block |
| **Defect found by that run:** `stale-record-aside` (`lib/routine-repair.mjs`) also moves git-TRACKED records; four tracked `evidence/dispatch-record-NVA-*.json` files left the tree and were restored with `git restore` (their aside copies stay). Fix: a tracked record is kept and reported (`keptRecords`, reason `tracked`), with a test | found 2026-11-28, small, implementor |
| Remove the broken scratch clones `c69b-int`, `c69-i6`, `c69-i7`, `c69-i8` (their borrowed object store is gone) once the new cleaner is applied | `docs/state.md` disk incident |

Not in C70 by PO decision: the two ADR-0057 mechanical checks stay deferred to after 0.7.0 (`backlog/items/2026-11-28-runner-default-and-two-shell-checks-are-not-built.md`).
