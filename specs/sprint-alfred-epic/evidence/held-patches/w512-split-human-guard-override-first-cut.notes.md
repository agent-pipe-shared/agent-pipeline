# w512 - first cut of human-guard-override: the patch-envelope converter moves into lib/human-guard-override-patch-core.mjs (candidate 33, slice C33-HG1, plan row D.4 file human-guard-override, HG series)

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What

`plugins/pipeline-core/lib/human-guard-override.mjs` (7,258 lines at the base, 48 exported names) keeps its path and every export name and
stays the facade. 14 of its 333 top-level declarations move, byte-identical, into ONE new file that the facade imports and re-exports from
(one direction, no cycle, no back-edge):

| Layer | New file (under `plugins/pipeline-core/lib/`) | Lines | Holds |
|---|---|---|---|
| 0 | `human-guard-override-patch-core.mjs` | 214 | the closed `apply_patch` envelope converter (`convertPatchEnvelopeToUnifiedDiff` and its private `parsePatchEnvelope`, `splitPatchPreimage`, `seekPatchLines`, `patchUpdateHunks`, the four `PATCH_*` constants, `patchPreflightFail`, `patchUnsupportedFail`) and the three declarations it cannot reach without a back-edge into the facade: `HumanGuardOverrideError`, `fail` and `NATIVE_TARGET_MAX_FILES` |

The facade is 7,049 lines (was 7,258; 7,263 lines in the two files together). It carries one import line and one re-export line (`HumanGuardOverrideError`,
`convertPatchEnvelopeToUnifiedDiff`), placed after its last original import. `fail`, `NATIVE_TARGET_MAX_FILES`, `patchPreflightFail`
and `patchUnsupportedFail` are imported by the facade only (not re-exported, as they were not exports before). The caller of the moved
converter, `preflightPatchBeforeSignature` (it reads the stored request and runs `git apply --check`), stays in the facade untouched.

## Why this seam (measured, 2026-11-20, clone base 67d07cd60850a0bcafbc7261a39311ca90b81898)

The briefing asked for the largest, least entangled of the plan's named seams, and for a stop with the measured closures if none can be
separated without security-decisive code. A throwaway reference-closure script over `guard-split-map.mjs`'s `scanSource` (conservative:
a local variable that shares a name with a top-level declaration counts as a reference) measured the transitive closure of each named
seam, in declarations and lines: audit verify/inspect/repair 64 / 918; consumed-capability read 21 / 209; selection index and
description 247 / 4,140; briefed test-change authorization 235 / 4,108; request sweep 238 / 4,168; legacy authority operation 8 / 74;
authority producer port 233 / 4,018; reconcile-commit capability 82 / 1,093; denial recording 269 / 4,766; plan, refreeze, prepare,
authorize 250 / 4,641; consume 233 / 4,060. Every named seam either pulls the same base layer (`secureDirectory`, `storage`,
`topology`, `controlPathTopology`, `validatedRequest`, `appendAudit`, `auditState`, the producer port and `hgoPlanningPublication`, which
call back into the plan/arm/consume core) or the digest/canonicalisation/HMAC helpers. A region-based edge measurement confirmed it:
the authority-operation region (lines 6110 to 6860) needs 33 outside declarations and is called back by the producer port, the audit
lock and ledger region (2648 to 3309) needs `canonical`, `exactKeys`, `safePrivateFile`, `readJson`, `writeAtomic` and the audit
schemas, the briefed-authorization region (5848 to 6106) needs `topology`, `controlPathTopology`, `storage` and `hgoPublishBriefedAuthority`.
Moving any of those would move digest and canonicalisation helpers (the briefing forbids touching digest definitions) or the
private-file reader and the path-binding topology (my own caution, not a named prohibition). The small named seams are not an exit: the
consumed-capability read has 56 exclusive lines (153 shared with the core), the legacy authority operation 14 (60 shared).

The one region that is separable without such code is NOT one of the plan's eleven named seams: the `apply_patch` envelope
converter at lines 3587 to 3782 (the preflight dry-run of AC-264 point 1). Its region has exactly two outbound references (`fail` and
`NATIVE_TARGET_MAX_FILES`), no call back into the core, no signature check, no digest, no `pluginIdentity`. `fail` throws
`HumanGuardOverrideError`, so the class moves with it (the class and `fail` are an error type and a three-line throw, no security
decision). This is a deviation from the plan's list (reported below), chosen because the alternative was a stop.

## How it was made

`harness/scripts/guard-split-map.mjs` (the w512 clone's copy was used throughout; the briefing names the c33 clone's copy, so the final
`check --complete --facade` was re-run with that one as well and printed the same result): `list` lexed the whole file (333 declared names in
331 declaration units plus 1 statement; the first call failed on a missing `--base` flag, the second, with `--repo`, `--base` and
`--source`, worked). A throwaway map (scratch, not delivered) assigned 14 units to the part file and 317 to the facade; `graph` reported `2 modules (incl. facade), 1 edges, 0 back-edges, 0 cycles, 0 unmapped -> OK`; `extract` wrote the part file;
`check --complete --facade` reported `331 declarations and 1 statements byte-identical (0 import.meta.url sites), 0 missing, 0 duplicate,
0 different, 0 misplaced, 0 unknown, 0 modules not yet extracted` (part 14/14, facade 317/317 verbatim). As in w352/w354 the facade was
NOT taken from the tool: a throwaway script cut the 14 moved units (with their leading comments) out of the base text and inserted the
two tool-computed lines. Two cosmetic hand edits to the part file, both outside declaration text: the tool's computed header imported
`relative` from `node:path` (the converter only declares a local variable of that name), so that unused import line is deleted; the tool
joins every unit with a blank line, which is restored to the base spacing for the four adjacent `PATCH_*` constants and the two adjacent
`patch*Fail` one-liners. The check accepts both (whitespace-only text between units is not compared). One leading comment moved with
`NATIVE_TARGET_MAX_FILES` ("v4 is a separate native Edit/Write contract") although it introduces the whole native-target block; the tool
attaches a unit's leading comment to the unit, and keeping it in the facade would have made the check report a byte difference.

## Proof (clone `scratch/agent-out/w512/clone`, base 67d07cd60850a0bcafbc7261a39311ca90b81898)

- Export surface, base blob (written next to the module, imported, removed) versus the result module, one throwaway script that imports
  both: `export surface identical: 48 exports (39 functions with equal typeof, name, length and source text, 9 values deep-equal)` (the
  one object export `humanGuardOverrideInternals` is compared member by member with equal function source text). The facade's
  `HumanGuardOverrideError` and `convertPatchEnvelopeToUnifiedDiff` are the part file's own bindings (`===`). The converter returns the same
  diff text or the same error (code, name, message, `instanceof`) on 5 sample inputs (add, update, delete, an unsupported move, non-patch).
- Line counts: facade 7,049; `human-guard-override-patch-core.mjs` 214. The part file is under 1,000 lines.
- Boundary check on the clone (`architecture-boundary-check.mjs --root <clone> --json`, counts field): violations 122 before and 122 after,
  excepted 27 before and 27 after, source files 2,441 to 2,442 (the new part file, owned by `pipeline-core`, no finding). By rule: over-line-bound
  44 to 44, unowned-path 78 to 78. The facade's own `over-line-bound` finding stays (7,258 to 7,049 lines, accepted 6,840).
- The check test of this patch (4 cases: patch exists; `git apply --check` on the repository root, or the tree already carries it, or a skipped
  case when the chain it stacks on is not applied; only the facade and new `human-guard-override-*-core.mjs` files are touched; every part
  file under 1,000 lines) was RED before the work (patch absent: 3 failed, 1 skipped, exit 1) and is GREEN after (4 of 4, exit 0).

## Kernel list entries needed (the Coordinator's job after the hand-back, not done here)

`plugins/pipeline-core/lib/human-guard-override.mjs` is an entry of `NEVER_LIFTABLE_KERNEL_PATHS`
(`plugins/pipeline-core/lib/guard-maintenance-window.mjs`), so the new file must be listed too and named in
`docs/guard-maintenance-window-threat-model.md` (case GMWKC03):

1. `plugins/pipeline-core/lib/human-guard-override-patch-core.mjs`

`lib/guard-maintenance-window-kernel-closure.test.mjs` run with `node --test` in the clone: 0 violations at the base (the suite was green
before the change), 1 violation after, exactly `human-guard-override.mjs imports "./human-guard-override-patch-core.mjs"`. The part file
imports nothing first-party. The other ten cases pass (GMWKC03 passes because the prose check only fires once the list names the file).

## R1 entries to remove (plan B.5, `scripts/architecture-boundary-check.test.mjs` case R1)

None. No lib file stopped importing a script or a hook, because the importers of the facade are unchanged (the facade is permanent) and
the part file imports nothing. The briefing's generic "repoint the lib importers to the new file" does not apply to a seam that lives
inside a lib file whose own importers keep the old path.

## FINDING for the Coordinator: the loaded-plugin identity does not cover the new file (outside this slice's brief)

`pluginIdentity()` (in the facade, near line 856) hashes `lib/human-guard-override.mjs` alone as `policySha256` (plus the grammar
facade and core as `grammarSha256`, the L2-grammar precedent). The briefing says to leave that binding exactly as it is, so it is
untouched, but the consequence is real: the 214 moved lines (the converter, `HumanGuardOverrideError`, `fail`) were bound by
`policySha256` at the base and are NOT after this patch; a content change to `human-guard-override-patch-core.mjs` between arming and
consumption does not change the plugin identity. The converter only runs in the pre-signature preflight (its caller's comment: consume-time
behaviour is unchanged), but `fail` and the error class are used everywhere. Closing it is the L2-grammar shape: add
`join(root, "lib", "human-guard-override-patch-core.mjs")` to the `pluginIdentity` path list and fold its bytes into `policySha256`
(`sha(Buffer.concat([readFileSync(policyPath), readFileSync(<patch-core path>)]))`, as `grammarSha256` does), which changes the hash of
every capability armed before it (the intended one-time re-plan), and add the file to the plugin-mirror copy lists of the two disjoint
suites (see below). That is a decision for the Coordinator and the PO, not a mechanical follow-up, so it is not in this patch. Not
verified: whether `pluginSourceTreeSha256` (the checkout's whole plugin tree hash in `localPluginInstallSourceObservation`) already
covers the new file; it walks the plugin tree, so it probably does, but that was not read.

## Result block: suites run in the clone (one at a time, `scratch/agent-out/test-in.mjs`, a private TMPDIR per run)

Green (clone, final state):
- `lib/human-guard-override.test.mjs` (same-stem): 197 tests, 195 pass, 1 skipped, 1 fail. The one fail is Q9 (D55), red from the
  world-writable temp ancestor (`SDC-AUTHORITY-UNAVAILABLE: domain-ancestor-unsafe`); run alone with `--name Q9 --private-tmp` it is
  1 of 1 green.
- `lib/pins/hgo-patch-preflight-before-signature.test.mjs` 14/14 (the suite that exercises the moved converter through
  `convertPatchEnvelopeToUnifiedDiff` and `HumanGuardOverrideError`); `lib/human-guard-override-capability-scan.test.mjs` 3/3;
  `scripts/installed-bootstrap-import-closure.test.mjs` 1/1; `lib/git-hook-runtime-snapshot.test.mjs` 8/8;
  `lib/pins/git-hook-runtime-snapshots-go-stale-after-plugin-changes.test.mjs` 44/44; `scripts/architecture-boundary-check.test.mjs` 56/56
  (including case R1).
- Suites that read the facade's text or copy it into a plugin mirror: `lib/pins/signed-descriptor-custody-handles-an-unborn-repository.test.mjs`
  7/7 (reads the facade as text; the unborn-repository declarations it pins stayed), `lib/pins/signature-ceremony-requires-operator-work-and-breaks.test.mjs`
  21/21 (its mirror assertion pins `HGO_SIGNATURE_INTENT_POLICY_REVISION_UNBORN`, which stayed).
- Importing suites: `scripts/guard-human-override.test.mjs` 39/39; `hooks/guard-testpath-override.test.mjs` 1/1;
  `lib/pins/hgo-stale-capability-shadows-current-authorization.test.mjs` 8/8; `scripts/repair-map.test.mjs` 14/14;
  `lib/pins/hgo-dead-owner-audit-lock-permanently-ambiguous-on-windows.test.mjs` 12 tests, 11 pass, 1 skipped, 0 fail.

RED in the clone:
- `lib/human-guard-override-disjoint.test.mjs`: 35 tests, 33 pass, 2 fail (HGOD015 Write and HGOD021 apply_patch, "plugin (override
  machinery) drift after arming fails closed"); `lib/human-guard-override-disjoint-isolation.test.mjs`: 38 tests, 36 pass, 2 fail ("Write:
  plugin drift fails closed for every armed action" and the `apply_patch` twin). All four fail with the same
  `ENOENT ... lib/guard-command-grammar-core.mjs` inside the suite's plugin mirror: the hand-kept copy list of the mirror
  (`human-guard-override-disjoint.test.mjs` lines 376 to 384; the isolation suite has the same shape) lacks
  `lib/guard-command-grammar-core.mjs`, which `pluginIdentity()` reads since L2-grammar. The patch touches neither test file, the extractor check
  proved `pluginIdentity()` itself verbatim, and it reads the grammar core unconditionally while the mirror list lacks it, so the cause is
  independent of this change; no base run was made. When the
  Coordinator adds that entry to both lists it should add `lib/human-guard-override-patch-core.mjs` too if the identity change above is
  taken (the mirror copies `human-guard-override.mjs`, whose import of the part file would not resolve in a mirror that is loaded).
  Not edited: test files are out of scope.
- `lib/guard-maintenance-window-kernel-closure.test.mjs`: 10 cases pass, GMWKC01 fails with the one new edge (see "Kernel list entries needed").

Importing suites NOT run by this slice: `hooks/guard-lifecycle-ready.test.mjs`, `hooks/codex-pretool-guard.test.mjs`,
`hooks/guard-testpath.test.mjs`, `hooks/guard-gate-strength.test.mjs`, `hooks/guard-gate-strength-ledger.test.mjs`,
`lib/guard/po-only-discard-boundary.test.mjs`, `lib/guard/no-route-denials-seed-no-override-request.test.mjs`,
`scripts/po-human-approval.test.mjs`, `scripts/d3-signed-reconcile-commit.test.mjs`, `scripts/pre-commit-hook-install.test.mjs`,
`scripts/design-approval-route.e2e.test.mjs`, `scripts/check-protected-path-integrity.test.mjs`, `lib/project-onboarding-v3.test.mjs`,
`lib/guard-handoff-offer.test.mjs`, `lib/gate-definition-changes.test.mjs`, `lib/git-hook-runtime-snapshot-fast-verify.test.mjs`, the four fixture-list suites
(`lib/scoped-verify-registration.test.mjs`, `lib/windows-assurance-verify-registration.test.mjs`,
`harness/scripts/check-verify-suite-registration.test.mjs`, `lib/project-onboarding-v3.test.mjs`: none names `human-guard-override.mjs`
in its hand-kept list, so no entry is needed for this file by that route, but they were not run) and the rest of
`rg -l 'human-guard-override' --glob '*.test.mjs'`. The Coordinator runs the full set.

## Not changed

No export name, signature or behaviour; no signature check, digest definition, `pluginIdentity` binding or any other security-decisive code
(`canonical`, `sha`, `exactKeys`, the HMAC and audit helpers stay in the facade); no map, boundary policy, fitness model, baseline,
`harness/verify-suites.json`, kernel list or threat model; no test file; no new schema, status, writer or mirrored copy. The facade's
original import block is kept: names that only the moved code used stay imported. `preflightPatchBeforeSignature` stays in the facade
(it calls `validatedRequest`, `requestPath`, `safePath`, `writeExclusive`, i.e. the core). The part-file header comment is the tool's fixed
text. The four hand-kept fixture closure lists named in the briefing do not mention `human-guard-override` at all (`rg`), so no entry for the new
file is needed there; the plugin-mirror lists of the two disjoint suites are the ones that matter (see the result block).

## Not proven / open

- Apply-blocking decision (whole HG series): the loaded-plugin identity binding (see FINDING). Any seam cut from this file needs `fail` and
  the error class, so each later HG cut meets the same question: bind the new files in `pluginIdentity()` or accept the narrower binding.
  This slice's targeted outcome is `blocked` on that decision (briefing: "behaviour-preserving" and "leave pluginIdentity exactly as it
  is" cannot both be met in full), and the two disjoint suites are red in the clone for the mirror-list reason above.
- Briefing figures that differ from the measurement: the base module's runtime export surface is 48 names (measured by import), the briefing
  says 46; the base file is 7,258 lines, the briefing says 7,256.
- Verify, Critic review and PO acceptance are not run.
- The plan's named seams were not separated (the measured closures above); this first cut is a different, smaller seam. A later slice that
  wants a named seam first needs a lower layer (the base helpers and the private-file/topology functions) as a second part file.
- Public-contract currency (plan C.1 row 2): `human-guard-override.mjs` is not named as a declared public contract by this check; the new
  file needs no map entry (`pipeline-core` owns `plugins/pipeline-core/lib/**`).
