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

## Carried from candidate 69

| What | Source |
|---|---|
| The scratch cleaner does not handle `.git`-file worktrees or quoted alternates lines (I9 kept them out of scope) | `specs/sprint-alfred-epic/evidence/held-patches/c69-i9-scratch-cleaner-keeps-borrowed-object-stores.notes.md` |
| `project/architecture-decisions.compiled.json` has not been recompiled since 2026-11-22 (inventory-only; a recompile changes about 800 lines); it still carries the old ADR-0009 digest | `docs/state.md`, C69 Full Verify notes |
| `modelRoleBootstrap` reports `MODEL-ROLE-BOOTSTRAP-POLICY-REQUIRED` on this checkout (configuration) | C69 findings |
| After the C69 apply on this checkout: `routine-repair.mjs run stale-record-aside --older-than-days 30 --no-goldfish-running` (about 70 stale October dispatch records) | `docs/state.md` C69 block |
| Remove the broken scratch clones `c69b-int`, `c69-i6`, `c69-i7`, `c69-i8` (their borrowed object store is gone) once the new cleaner is applied | `docs/state.md` disk incident |

Not in C70 by PO decision: the two ADR-0057 mechanical checks stay deferred to after 0.7.0 (`backlog/items/2026-11-28-runner-default-and-two-shell-checks-are-not-built.md`).
