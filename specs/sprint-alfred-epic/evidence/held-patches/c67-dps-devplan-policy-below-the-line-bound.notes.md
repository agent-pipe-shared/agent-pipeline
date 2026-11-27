# c67-dps — guard-devplan-policy.mjs split below the 1000-line bound (candidate 67)

Applies on the chain head `390c4f822`. Criterion binding: AC-175 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it changes

- `plugins/pipeline-core/lib/guard-devplan-policy.mjs` (1038 lines) loses its self-contained rebase-authority section (`REBASE_AUTHORITY_SURFACE_SCHEMA`, `resolveActiveRebaseAuthority`, `rebaseAuthoritySurface`, `rebaseAuthorityDisclosure`, `rebaseAuthorityAdmissionNotice`) and re-exports the five names from the new module; it now has 902 lines. Its import of `rebase-authority.mjs` moves with the code (those three names were used nowhere else in the file).
- New `plugins/pipeline-core/lib/guard-devplan-rebase-authority.mjs` (154 lines) holds the section byte for byte: same comments, same logic, same message text, same names.
- `plugins/pipeline-core/lib/guard-maintenance-window-kernel-paths-a.mjs`: the new file is registered as a kernel path right after `guard-devplan-policy.mjs`, because the policy file (a kernel path) now imports it.
- No importer is edited; every `import ... from "./guard-devplan-policy.mjs"` keeps working. No exception entry in `architecture/boundary-policy.json`; `architecture/map/pipeline-core-lib.md` needed no edit (the boundary check reports the new file owned).

## Checks (in the slice clone)

- Architecture boundary check: before 1 violation (over-line-bound, 1038 lines); after pass, 0 violations, max file 1000 lines.
- `guard-devplan-policy.test.mjs` 12 of 12, `hooks/guard-devplan.test.mjs` 1 of 1.
- The held-patch check file (patch exists, `git apply --check` on the repository root, touches only the briefed files): 3 of 3.

## Not changed / not proven

- NOT CLEAN YET, needs one file outside this patch's write scope: `docs/guard-maintenance-window-threat-model.md`. Registering the new kernel path makes the kernel-closure suite's GMWKC03 fail (a new failure; the base only has GMWKC01 red) because the doc's "Protected assets" prose must mention every kernel path. The one-line fix is to add `lib/guard-devplan-rebase-authority.mjs` next to `lib/guard-devplan-policy.mjs` (line 76 of that doc). With exactly that edit applied in the clone (then reverted), the suite is back to the base state: GMWKC01 with its 3 pre-existing violations, GMWKC03 green. That edit is not in this patch; it must be added by whoever owns the doc, or the dispatch re-scoped.
- The kernel-closure suite (GMWKC01, 3 violations) is red on the base and stays at 3 violations; it was not fixed here.
- The full Verify was not run; no other importer suite was run beyond the two named guard suites.
