# c72b-d1 — stale-authority refusals name the profile repair, a return may list green commands, a slice declares what it releases (candidate 72b)

Applies AFTER candidate 72 and the C72b guard-run fix (the patch is the delta `8cdb7e81e..HEAD` of the slice clone, so it does not apply to the repository before them; `apply --check` against the integrated chain clone exits 0). Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- C45: the repair of `CVCT-AUTHORITY-STALE` and `CVCT-PROFILE-STALE` (the item-course text in `lib/native-goldfish-host-state-part-2.mjs` and the configure-verify text in `lib/calibration-verify-commit-transition.mjs`, which share nothing) and the table text of `DWP-REBIND-AUTHORITY-UNAVAILABLE` (`lib/rebind-approval.mjs`, now built for the root it ran against) name the exact route for a missing or stale local PO profile receipt: `node <plugin-root>/scripts/po-gate-profile-repair.mjs plan --root <root>`, then the apply action that plan prints (`apply --root <root> --plan-sha256 <planSha256> --activate`, a step at the host boundary that asks for confirmation), then `rebind-approval` again. The rebind route stays the first repair. `lib/pipeline-state-plan-approval-core.mjs` is unchanged: it only raises the code, the repair text lives in the two functions above.
- C32: the `testFirst` block of a Goldfish return takes exactly one of `greenCommand` (one string, unchanged) or `greenCommands` (1 to 16 commands, each bounded like the string form). Both at once, neither, an empty list, a non-list or an over-long entry is refused `NGHR-FINAL-SHAPE` naming `test-first-fields` or `test-first-green-command`. The briefing paragraph says one combined green run is fine or a list may be given. The finalizer needed no change: it reads only `red`, and a case pins that a `greenCommands` return is recorded exactly like the string form.
- B6 feature half: a slice may declare `releases: [<slice ids>]` (queue key, `slice-queue add --releases a,b`; module key `releases` in `lib/module-slice-proposal.mjs`). A release is the same order as a `dependsOn` on the releasing slice: it is folded into the normalized queue before the cycle, overlap and serial-depth checks, so the released slice waits in `next`/`wave`, appears in `nowReady` on the releaser's `finish`, counts in `serialDepth` and the cap (a release is no way around it), and a cancelled releaser frees what it released. Unknown id: `SQ-RELEASE-UNKNOWN`; itself or a bad shape: `SQ-SCHEMA`; a loop: `SQ-DEP-CYCLE`.
- Serial-depth override (PO rule: an agent never raises it without a PO record): `--max-serial-depth` above the default 3 is now refused, `SQ-SERIAL-DEPTH-PO-REQUIRED` (add, exit 3, queue untouched) and `MSP-SERIAL-DEPTH-PO-REQUIRED` (proposal of a plan deeper than 3). A stricter cap and the cap 3 behave as before. The repair texts no longer teach "add again with --max-serial-depth".

## Why

Live runs (070_15 greenfield) and the C72 audit: a refusal that names a cause but not the command costs a retry and budget; a task with several green checks had no honest way to say so; the vertical-slice refusals promised a slice "that releases" a module that no field could declare; and nothing stopped an agent from lifting the depth cap itself.

## Checks (slice clone, each suite alone)

- `native-goldfish-host-return.test.mjs` 20 of 20 (RED first on the `greenCommands` case: the case failed on the `test-first-fields` assertion). `lib/pins/stale-approval-repair-names-rebind-approval.test.mjs` 9 of 9. `scripts/rebind-approval.test.mjs` 18 pass, 1 pre-existing todo, 0 fail (the new case alone: 1 of 1). `lib/slice-queue.test.mjs` 44 of 44. `scripts/slice-queue.test.mjs` 46 of 46. `lib/module-slice-proposal.test.mjs` 20 of 20. `lib/pins/configure-verify-names-the-unmet-approval-condition.test.mjs` 9 of 9. `scripts/dispatch-briefing.test.mjs` 281 of 281 (`--test-timeout=600000`).
- `native-goldfish-host-finalizer.test.mjs`: 87 of 96 under heavy machine load; the 9 failures (NGHF56-58, 60-62, 67, 70, 71) are timing-limit and fixture-catalogue cases (`ENOENT .../session-authority/catalogue.json`); NGHF67 passes alone (1 of 1). Not compared against the base clone: not proven red at base.

## Re-pinned existing assertions (and why)

`scripts/slice-queue.test.mjs` (add case, the `--max-serial-depth 4` accept and the E-after-D check) and `lib/module-slice-proposal.test.mjs` MSP10 (`--max-serial-depth 4` and `16` exit 0): they pinned the agent-raisable cap, which the PO rule above removes. They now pin the typed refusal; every other assertion of both cases is unchanged. Two corpus-count assertions (`slice-queue` lib 43 to 44, CLI 44 to 46) follow the added cases.

## Not changed / not proven

- Design question for the PO: no recorded-approval read fits a depth without a new gate (`critic-po-exception` is a Critic-skip kind; a depth approval would be a new approval kind with its own request, disclosure and proof). Until it is decided the override stays closed for everyone; bundling remains the repair. Guidance references (`happy-path.md`, `design-course.md`, `implementation-continuation.md`, pinned by MSP12) still say `--max-serial-depth <n>`; they need the PO wording once the design is decided.
- The PRD architecture-design reader does not carry a module `releases` key (the design schema is strict); the key works for library and queue callers only.
- GIT-03 toil: `commit-msg-guard.mjs` does not exist and nothing was created. At base the guard-git refusal already names both trailers and the `--trailer` spelling for the missing-Dispatch case. Still bare: the `GIT-03-MARKER-MISSING` detail (`lib/commit-message-policy.mjs` ~260) and the git commit-msg hook text (`lib/commit-msg-hook-install-core.mjs` ~393, prints only code and detail). Follow-up: append the one-command form to both. Neither file is in this write scope.
- Registrations: added cases may change the per-suite case counts in `harness/config/verify-case-completion*.json`; not checked here.
- No Full Verify, no Critic round.
