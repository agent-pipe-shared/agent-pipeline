# c71-m — a missing Playwright runner names the exact install command of the pinned version (candidate 71, slice M, toil row W-T7)

Applies AFTER candidate 70, the first C71 slices and ADRs, and C71-A, B2, C, F, H, H2, I and J (it is the delta on top of that clone base commit and edits files they may touch). Against the real checkout alone it does not apply; the check test therefore does not run `git apply`. `apply --check` against the C71 integration clone: exit 0.
Criterion binding: AC-264 is the closest existing accepted criterion (a fresh bounded attempt under its unchanged Spec text). The PRD and the Spec are unchanged.

## What

- `lib/browser-capability-readback.mjs` exports `playwrightInstallCommand(rootDir)` returning `{ command, pinned }`. It reads the project's own `package.json` (`devDependencies` or `dependencies`, `@playwright/test` first, then `playwright`); the package manager comes from the lock file (`pnpm-lock.yaml` -> pnpm, `yarn.lock` -> yarn, otherwise npm); the exact version in the lock file (package-lock/npm-shrinkwrap JSON, the pnpm importers block, the yarn entry) wins over the manifest range. The command includes the browser download step (`npx playwright install chromium`, `pnpm exec ...`, `yarn playwright ...`), e.g. `npm install --save-dev @playwright/test@1.50.1 && npx playwright install chromium`.
- With no pin (no manifest, malformed manifest, no entry) or a version text that is not plain version characters, the unpinned command is returned and `pinned` is false; the message then says "this project pins no Playwright version".
- The readback (`observeBrowserCapability`) carries `installCommand` for `package-missing` and the `notice` sentence prints it. Other states carry no `installCommand`.
- `scripts/browser-evidence-preflight.mjs` carries `installCommand` on the `package-missing` result (status unavailable, and degraded when a fallback is declared) and prints it in `detail`. `installAttempted` stays false: the command is shown, never run.

## Tests (RED first, then GREEN)

RED (before the first production edit, `browser-capability-readback.test.mjs`): T-11 to T-14 failed on the missing behaviour (`installCommand` actual `undefined`, expected `npm install --save-dev @playwright/test@1.50.1 && npx playwright install chromium`); 10 of 14 passed, exit 1.
GREEN: `browser-capability-readback.test.mjs` 14 of 14; `browser-evidence-preflight.test.mjs` 9 of 9; check test 2 of 2.

New cases: `browser-capability-readback.test.mjs` T-11 (npm lock, exact locked version, notice prints it, no launch), T-12 (pnpm and yarn), T-13 (manifest pin without lock version; no pin; no manifest), T-14 (malformed manifest, hostile version string, other states carry none). `browser-evidence-preflight.test.mjs`: the pinned pnpm case incl. the degraded result, and the unpinned case incl. a launch failure carrying no install command. The preflight suite is a case-completion suite: its declared case count goes 7 to 9 (ids RC20C008 and RC20C009, names "a missing Playwright package names the exact install command of the pinned version, in the result and in the detail" and "an unpinned project gets the unpinned command and says it pins no version; other failures carry no install command"); the count guard in the file was updated, and any external completion row for this suite needs the integrator's update.

## Close listing

`scripts/finish-feature.mjs` (owned by C71-H2) builds the open checks of the acceptance request at the line `mergedChecks = openChecksOf([...earlierAccepted, ...(openChecks ?? []), ...(summary === null ? [] : [summary])])` (about line 523 in the clone). The close should add the install command there as one more summary when the browser readback of the project reads `package-missing`. Not edited here.

## Not changed / not proven

- Only the project root manifest is read (no workspace or parent manifest); a monorepo pin in a parent is reported unpinned.
- pnpm/yarn lock parsing is a bounded regex over the importers or entry block, tested on one shape each; other lock layouts fall back to the manifest range.
- A manifest range (for example `^1.50.0`) with no lock entry is printed as the pin; nothing is resolved or guessed beyond the manifest.
- The preflight script now imports the readback lib for the shared function (script to lib, the allowed direction); whether the architecture map must record that edge is for the integrated Verify.
- The full Verify run was not made. Production files stay below 1000 lines.
