# c74-w8 — the critical-action authorization suite is split under the 1000-line bound (candidate 74)

Applies after c74-int head f6c37c541 (candidate 74 with W6); it is a delta on that head and does not apply to the real checkout before it. Item 7 of the final C74 coverage audit. Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it does

- `plugins/pipeline-core/lib/critical-action-authorization.test.mjs` (1520 lines) is removed and replaced by three topic files, each well under the bound:
  - `critical-action-authorization.push.test.mjs` — PPA cases (27): push proof binding, trust anchors, expiry (about 335 lines);
  - `critical-action-authorization.deploy-residual.test.mjs` — DPA (14) and RA (11) cases: the release route and residual-finding acceptance (about 390 lines);
  - `critical-action-authorization.closed-feature.test.mjs` — CF (3), X2 (6), I6 (10) and MG (12) cases: closed-feature authority, per-destination approvals, merged delivery (about 655 lines).
- `critical-action-authorization.fixtures.mjs` (about 210 lines, not a test file, registers no case) holds the shared fixtures that were top-level or hoisted in the old file: constants, `keypair`, `fixture`, `machinePlaneFixture`, `approvalRecord`, `stateFor`, `call`, and the residual-acceptance helpers `raRecord`, `raState`, `raCall`, `raChatRoot`, `raChatRecord`, `raSigRoot` that CF3 and X2 share with RA. Helper code moved verbatim (dedented, exported); the test-file `roots` cleanup still runs in each file's `finally`.
- Every case body moved verbatim: no assertion, name or in-case order changed. Case count before 83 (the old file at the base), after 27 + 25 + 31 = 83.
- Registration: three `verify.mjs` entries replace `critical-action-authorization-tests`; the case-completion registry row is replaced by three `legacy-process-only` rows (sorted by name, same reason as the old row); `VCR01`'s `registryCount` moves 395 -> 397 with a C74 W8 comment. The old file was not classified vulnerable by the classifier and the new files are not either, so no classified identity, digest or other count changes.
- Derived registration files follow the suite names: `docs/product-capability-inventory.json` (the three `verify-phase:` surfaces replace the old one, required by the suite-registration check), its reader mirror, `reader-inputs/manifest.json` and the pin in `doc-reader-documentation-snapshot.mjs` (the last two written by `scripts/sync-reader-inputs.mjs`, not by hand).

## Checks

- Each new file passes on its own (`test-in.mjs`, one at a time): push, deploy-residual, closed-feature each `pass 1, fail 0` (the file is one node:test run printing its `ok` lines).
- `check-verify-case-completion.test.mjs`: 32 of 32 pass.
- `post-sitting-checks.mjs --root scratch/agent-out/c74-w8`: 9 of 10 GREEN (suite-registration, case-completion, observation-governance, reader-inputs, backlog-state, architecture-boundary, doc-contracts-test, consumer-safe-paths-test, doc-contracts).
- The check file of this patch (3 cases) asserts the patch is present, touches only the allowed files and moves 83 case lines out and 83 in.

## Not changed / not proven

- `capability-inventory` is RED in the clone (exit 1): that check discovers surfaces from the committed `sourceBaseline` commit, which still names `critical-action-authorization-tests`, so any rename of a registered Verify suite is red until the chain's derived-files commit refreshes the baseline (the same class as the three PCI cases named in the w73 notes). It cannot be green together with the suite-registration check inside a clone. The derived refresh of the chain closes it.
- Not changed: the cases themselves, the production module `critical-action-authorization.mjs`, the other `critical-action-authorization*` suites, and `harness/config/verify-case-completion-augmentations.v1.json` (this suite has no row there).
- The derived files (inventory, mirror, manifest, snapshot pin) are outside the briefed list; they could conflict with another patch that edits the inventory — re-run `sync-reader-inputs.mjs` after landing in that case.
- The full Verify run was not made.
