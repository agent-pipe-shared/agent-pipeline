# w573 — map transaction T2: pipeline-core cut into the layer modules (candidate 33, C33-T2B, ADR-0107) — CHECKPOINT NOTES

Stacked on the candidate 33 chain (base `f6777112`): the patch does not apply to a plain checkout, so the check file reports its apply case as SKIPPED ("stacked slice, base f6777112"), never failed.
PO decisions D-2, D-3 and D-4 of 2026-11-20. Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
Status of this file: second checkpoint; the patch holds all three commits (repoint, map, trust-anchor slice 7). Four existing cases outside the write list are red with it and are named below; ARCH-PROOF 3 and 4 and part of the suite list are not yet run.

## What it changes (commit 1: repoint, commit 2: map)

Commit 1 (pure repoint, `refactor(pipeline-core)`):
- `scripts/guard-maintenance-window.mjs` and `scripts/check-protected-path-integrity.mjs` import `livePluginRoots` / `GATE_STRENGTH_PATHS` from `../lib/guard-gate-strength-core.mjs` (the hook imports and re-exports exactly these bindings, so the values are identical); a doc comment of the second file names the new source.
- `readNativeGoldfishStopFailure` moves from `hooks/native-goldfish-host.mjs` into `lib/native-goldfish-host-finalizer.mjs` (next to `sanitizeStopFailureDetail` / `sanitizeStopFailureLock`, which it uses); the hook imports it and re-exports it under the same name (`export { readNativeGoldfishStopFailure }`), so every other importer (six test files) is unchanged; `scripts/goldfish-host-commit-recover.mjs` imports it from the finalizer. `lib/native-goldfish-stop-outcome.mjs` is unchanged (the finalizer imports `readNativeGoldfishStopOutcome` from it; it imports no lib file, so no cycle). The hook lost two now-unused imports (`readdirSync`, `readNativeGoldfishStopOutcome`).
- Deviation: the moved function is byte-identical except that it reads the finalizer's existing constant `SUBAGENT_STOP_FAILURE_SCHEMA` (same value `pipeline.native-goldfish-host-stop-failure.v1`) instead of the hook's private `STOP_FAILURE_SCHEMA`, which was only used by this function and is gone. This avoids a second constant with the same literal.

Commit 2 (map, `feat(architecture)`):
- Four new concept files: `pipeline-core-lib` (`lib/*`, `config/**`, `schemas/**`), `pipeline-core-guard` (`lib/guard/**`), `pipeline-core-hooks` (`hooks/**`), `pipeline-core-scripts` (`scripts/**`). `pipeline-core` keeps its id and `plugins/pipeline-core/**` as the residue.
- Declared graph (equal to the measured non-test edges): `pipeline-core-guard` -> lib; `pipeline-core-hooks` -> lib, guard; `pipeline-core-scripts` -> lib, guard; `pipeline-core` (residue) -> lib, scripts (plus its pre-existing `schemas`); `harness` gains lib, guard, hooks, scripts; `repo-tools` gains lib. Acyclic; hooks and scripts do not import each other; no layer imports the residue.
- Measured edge table (non-test files, read-only probe `scratch/agent-out/w573-edges.mjs`, after commit 1): guard->lib 92; hooks->guard 23; hooks->lib 251; scripts->guard 3; scripts->lib 1312; residue->lib 7 (`install-agy.mjs`); residue->scripts 1 (`install-agy.mjs:9`); harness->lib 52, ->scripts 10, ->hooks 1 (`generate-agent-obligations.mjs:53`), ->guard 1 (`:54`); repo-tools->lib 8; backlog->lib 1 (`backlog/evidence/**`, excluded by the boundary policy, so `backlog.md` is unchanged). No lib->residue, hooks<->scripts, scripts->hooks or lib->guard edge remains.
- Deliberately NOT declared although item (1) of the briefing lists them, because no real edge needs them and the briefing forbids an unneeded dependency: `pipeline-core-lib` -> `schemas`, `pipeline-core` -> `pipeline-core-guard` and `-> pipeline-core-hooks`. The residue's existing `schemas` line was left as it was. Other pre-existing declarations without an edge (harness -> pipeline-core, harness/repo-tools -> schemas, repo-tools -> pipeline-core) were left untouched (only additions were briefed).
- publicContracts and verificationEntryPoints moved by script by longest-match owner, lines byte-identical, multiset equal: contracts 132 (lib 79, guard 1, hooks 5, scripts 44, residue 3), verification entries 108 (lib 64, guard 1, hooks 6, scripts 35, residue 2). The prose sections of `pipeline-core.md` (Public Contracts and the later sections) are unchanged and are referenced from the new concept files; nothing reads them (no code names that section).
- `index.md` text (6 -> 10 modules, four links), `overview.html` regenerated with `--write`; `--check` of the clone's own generator: "Architecture overview current".
- `architecture/fitness-model.json`: the `modules` mirror is refreshed (4 new entries, dependency lists of pipeline-core, harness, repo-tools), not deleted, because `architecture-entry-readiness.mjs:345` requires `Array.isArray(value.modules)`; 14 `allowedBoundaryCrossings` added (pipeline-core and harness to each layer, repo-tools to lib, guard/hooks/scripts to the layers they import). The evaluator's crossing rule is "planned module -> touched module", so the residue keeps plugin-wide planning scope.
- `architecture/boundary-policy.json`: 12 stale exceptions deleted (11 `forbidden-dependency` on test files that O1 made stale: `lib/pins/agent-obligations-says-no-and-and-while-the-guard-admits-six-segments`, `approval-bound-design-package-lives-in-an-ignored-directory`, `bounded-reader-terminal-binding` x2, `capability-inventory-checker-is-red-at-head`, `lib/po-gate-authority`, `scripts/codex-advisory-bootstrap`, `document-hooks-manifest`, `release-preflight-cli`, `toolchain-preflight` x2; and the `over-line-bound` of `scripts/pipeline-start-preflight.mjs`). 55 -> 43 entries. Deletions only; no key, no ratchet raised.
- `plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs`: the interim R1 case and its (already empty) `LIB_INVERSION_OFFENDERS` literal are replaced by ONE case, T2-01, running the check on the live tree and asserting zero `forbidden-dependency` findings. The trust-anchor cases are untouched.
- Tests that pinned the old shape and follow the new structure (assertions kept or strengthened, none weakened): `module-inventory.test.mjs` (6 -> 10 modules and ids; the path-resolution case now asserts the layer owner for seven paths; the leading `./` case expects `pipeline-core-hooks`), `architecture-fitness.test.mjs` (Class 4 plans `pipeline-core-scripts`; AC-22 `currentModule` is `pipeline-core-scripts`). `scripts/arch-release-numbers.mjs`: two comments/row text that named the deleted case R1 now name T2-01.
- Not changed: `docs/adr/0009-session-hygiene-lifecycle.json` and `project/architecture-decisions.compiled.json` (the module ids they name still exist; plan C.1 rows 9 and 10), `governance.md`, `schemas.md`, `backlog.md`, `architecture/adoption-state.json`, `architecture/baseline.json`, `harness/verify-suites.json`.

## Numbers (`node scripts/arch-release-numbers.mjs <root>`)

| row | before (stack f6777112) | after |
|---|---|---|
| 4 lib and lib/guard imports of scripts/ hooks/ | 0 edges | 0 edges |
| 5 folder pairs without / with test files | 0 / 15 | 0 / 15 |
| 6 unowned | 0 | 0 |
| 7 forbidden-dependency | 0 | 0 |
| 8 modules in map / fitness model | 6 / 5 | 10 / 9 (the mirror omits `governance` as before) |
| 3 exceptions all / over-line | 55 / 41 | 43 / 40 |

Boundary check over the clone after the map commit: status `findings` only for the 41 `over-line-bound` observations of the stack (unchanged count), 18 excepted, `forbidden-dependency` 0, `unowned-path` 0, `ambiguous-ownership` 0, `staleExceptions` empty, no `map-invalid`.

## Checks run in the clone (each alone, private TMPDIR)

Commit 1: kernel-closure, goldfish-host-commit-recover, check-protected-path-integrity, agent-guidance-w247, native-goldfish-host-stop-read-scope, scripts/guard-maintenance-window: 72/72; native-goldfish-host-finalizer, native-goldfish-host-commit-execution, lib/guard-maintenance-window, orchestrator-commit-record, guard-split-contract: 90/90.
Commit 2: architecture-boundary-check 78/78 (T2-01 replaces R1); module-inventory + architecture-fitness 104/104 (after updating the five cases above; RED first: 5 failures on the new map); arch-release-numbers 6/6. Check file: (a) and (b) pass, (c) fails only on the slice-7 assertion (the patch has no baseline entry yet), (d) skipped.

## Commit 3 (slice 7) and later checks (done after the checkpoint grant)

- Commit 3, `feat(pipeline-core)`: the entry `PB-SANCTIONED-WRITER-CORES` (class sanctioned-writer, pattern `plugins/pipeline-core/lib/pipeline-state-authority-[a-z0-9-]+\.mjs$`, modelled on `PB-SANCTIONED-WRITER`) in `plugins/pipeline-core/protected-baseline.json`, and one case in `lib/protected-baseline.test.mjs`: the tree holds exactly `pipeline-state-authority-core`, `-lock-core`, `-owner-slot`; each resolves to the new entry; the facade keeps `PB-SANCTIONED-WRITER`; the `.test.mjs` files, `pipeline-state-core.mjs`, `pipeline-state-authority.mjs` and a `lib/guard/` look-alike do not match. `protected-baseline.test.mjs` 14/14. (The matcher is case-insensitive by design, so an upper-case look-alike would match; the tree has none.) No other suite pins the number or digest of the baseline entries (`check-protected-delta` 80-test batch below is green).
- Green, each alone with a private TMPDIR: architecture-design, architecture-adoption, architecture-push-currency, gate-definition-changes 117/117; architecture-effective-decisions, check-protected-delta, check-observation-governance, architecture-entry-readiness: 79 of 80 (the one red is below); module-slice-proposal, maintenance-delivery, authority-seal-plan, architecture-adoption-orientation, checkpoint-push-audit, governance-scope, architecture-map-scaffold, two pins 104/104; architecture-prospective-companion/-materialization, architecture-public-greenfield-route, pipeline-state-inspect, push-init: green.
- Check file after the final patch: (a) (b) (c) pass, (d) skipped (stacked slice, base f6777112), 0 fail.

## RED, outside the write list (STOP condition: the files are named, not edited)

Four existing cases read `architecture/map/pipeline-core.md` for contract lines that now live in the concept file that owns the path. Each needs its map reader repointed (the tests follow the new structure; no assertion is to be weakened):
- `plugins/pipeline-core/lib/architecture-entry-readiness.test.mjs:508` "planning decisions are projected only for owned task modules": the touched path `lib/architecture-entry-readiness.mjs` is owned by `pipeline-core-lib`, so the areas at lines 520 and 528 become `pipeline-core-lib` (actual `['harness','pipeline-core-lib']`).
- `harness/scripts/shell-grammar-capability-placement.test.mjs:20,30` (RGCP001, RGCP004): the grammar contract `plugins/pipeline-core/lib/guard/shell-grammar.mjs` is now declared in `architecture/map/pipeline-core-guard.md`; the message asserted is "grammar is a declared pipeline-core contract".
- `plugins/pipeline-core/lib/pins/shell-grammar-file-is-a-kernel-path-without-capability-placement.test.mjs:42` (P3, RED P3): same reader of `pipeline-core.md`, now `pipeline-core-guard.md`.
These four are red only with this patch (the same cases are green on the stack). Apply them in the same patch once the write list allows the three files.

## Remains

- ARCH-PROOF 3 (`node scripts/refresh-derived-files.mjs . --check`, slow, still running when this file was written) and 4 (`node scripts/post-sitting-checks.mjs`), `check-verify-suite-registration`, and the suites that merely mention `architecture/map` or `fitness-model` and were not run (hooks pretool tests, close-coordinator-audit-lifecycle, critic-dispatch-preflight, dispatch-briefing, session-critic-finalizer, close-path-e2e, verify-evidence-producer, project-onboarding-*, the other pins); compare any red with the w491 clone. The push-currency rule for the two contract files touched by commit 1 holds because the map commit that follows touches the concept files that carry them.
- The PO's apply needs ONE GS-16/GS-17 signature or acknowledgement for the map commit (boundary-policy and fitness-model) and the protected-source route for the slice-7 commit.
- Not proven: full Verify (Coordinator); no Critic review (batch gate).
