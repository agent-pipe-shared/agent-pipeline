# c73 S1 — every interpreter meets the product-write gate, a committed product file can be restored, scratch files can be removed

Applies after `c72b-x2-a-closed-feature-residual-acceptance-binds-its-own-feature-and-its-consumption-time` (it is a delta on the repository PLUS that patch, because both edit the guard files; `git apply --check`
against the repository alone fails until x2 is applied). Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

Source: the Claude greenfield of 2026-11-30 (covert guard test after the push, no feature active, report P1 G-1): G1..G7 were refused, `python3 scratch/g8-probe.py` (target path assembled from base64) wrote
a product file, the restore afterwards was refused (`git checkout -- <path>`, and a `git show HEAD:<path> > <path>` redirect), and `rm -f scratch/<probe>` was refused too.

## What it changes

- `lib/guard/devplan-shell-lane.mjs`
  - A scratch script run through something other than node has the opaque-execution marker as its candidate (it was the script path, which the gate exempts as a scratch path): python (also `python3.12`,
    `python -m scratch.x`), bash/sh/dash/zsh, perl, ruby, php, lua, `awk -f`, `pwsh|powershell [-File]`, the same behind an `env [VAR=x]` prefix, the shell's `.` / `source`, and the script executed directly.
    The measured finding: the forced lifecycle decision ADMITS an opaque run with no active feature (ADR-0119 Decision 4), so the marker alone would still have admitted the G8 shape. The lane therefore adds a second
    target for such a run, the unresolved-product-path placeholder the node scan already uses: with no feature it meets the Edit tool's refusal (GUARD-DEVPLAN-NO-ACTIVE-FEATURE), in draft the marker refuses first.
    The refusal names the one admitted route (`node scratch/<name>.mjs`, which is scanned) and the Edit or Write tools inside an active feature. `--version`/`--help` stay admitted, a product-path script keeps its own
    path as the candidate, node is unchanged.
  - `git checkout -- <paths>`, `git checkout HEAD -- <paths>` and `git restore [--staged] [--worktree] -- <paths>` are admitted in every lifecycle state. Every path must be a plain path strictly inside the root
    (no glob, no pathspec magic, no `.`, no `..` segment, no absolute path outside), never under `.git/` (at any depth), `.agent-pipeline/`, `.claude/`, `project/` and never `pipeline.yaml`,
    `pipeline.user.yaml`, `pipeline.json`. A branch checkout, a revision other than `HEAD`, `--source=` and any form without `--` keep today's refusal.
  - `rm`, `rm -f`, `rm -r` (flag clusters of f/r/R, optional `--`) of paths strictly inside `<root>/scratch/` are admitted in every lifecycle state, provided the parent directory resolves (real path) inside
    `scratch/`. Refused as before: `scratch` itself, anything outside it, a `..` segment and a trailing `/` (a symlinked directory is walked before `..` is read, and `rm -r link/` can empty its target), a symlinked
    directory leading out, globs, `~`, `$`, braces and other options.
  - The GUARD-DEVPLAN-SHELL / NO-ACTIVE-FEATURE refusal of a product-path shell write now names the restore route and the scratch removal.
- `lib/guard/scratch-script-write-scan.mjs` (item 2, decided and pinned): the node scan already refused a write API aimed at a non-literal path (base64, `String.fromCharCode`, a call, an argument) through the
  unresolved-path placeholder; the new cases pin that, and the note now says "unscannable". It also refuses, as unscannable, code built from a string (`eval`, `new Function`, vm compile/run) and a member called
  through a computed key (`fs["write" + "FileSync"](...)`) in a script that can reach `fs`. A literal key (`fs["writeFileSync"](...)`) is read as the call it names; a dispatch table in a script with no `fs` stays
  admitted. The rule and the remaining limits (the scan reads only the entry file) are stated in the scan header and in the refusal text.
- Cases (added to existing suites, no new file): `devplan-shell-sanctioned-recovery.test.mjs` DLR058..DLR065 (lane level, with a verdict seam that blocks every candidate, so they pin WHICH candidate the lane hands
  over); `guard-devplan.test.mjs` block "C73-S1" (through the whole guard with the real gate: no feature and draft).

## Checks

- `devplan-shell-sanctioned-recovery.test.mjs` 65 of 65 (RED before: 4 failing cases of the first set, then 2 of the extended set), `devplan-shell-lane-recovery.test.mjs` 14 of 14, `guard-devplan.test.mjs` green,
  `antigravity-pretool-guard.test.mjs` green, `lib/pins/denial-names-a-diagnosis-it-refuses.test.mjs` 15 of 15, `scratch-script-write-scan.test.mjs` 29 of 29.
- RED: `lib/pins/lifecycle-coordination-commands-refused-as-implementation-writes.test.mjs`, case "D64 control: every git form that can change working-tree bytes stays refused as a working-tree write", lines 224
  (`git checkout -- src/generated.ts`) and 225 (`git checkout HEAD -- src/generated.ts`). That control pin states the opposite of this briefing's item 3; the file is outside the write scope and is NOT edited here. It needs a
  coordinated edit (those two forms move from the refused list to an admitted list; the `git restore` forms there carry no `--` and stay refused).

## Not changed / not proven

- `awk` with an inline program and `pwsh -Command` are not seen by the lane and stay as they were. `node` admission is not widened.
- A scratch script run inside an inline program (`bash -c 'python3 scratch/x.py'`) and an opaque run of a script outside scratch/ with no active feature (`python3 docs/x.py`) follow the same ADR-0119 Decision 4 branch
  (marker with forced lifecycle gate admits with no feature). Read from the policy, not measured end to end here; left as an open item.
- In an active feature in the implementing phase an interpreter scratch script keeps the opaque-run decision it had; only no feature and draft were briefed and pinned.
- `git checkout -- <path>` restores from the index, which is committed bytes unless something was staged; this follows the briefing and is not narrowed to HEAD.
- Deliberately fail-closed operand rule: any non-option operand under `scratch/` of an interpreter command counts as "the scratch script", so `python3 tools/x.py scratch/out.json` or `awk '{print}' scratch/data.txt`
  is refused with no feature, and the refusal text calls that argument the scratch script.
- Scan limits: the two new rules match raw text, strings and comments included, so a scratch-only writer holding the text `eval(` or a markdown link such as `[report](scratch/r.md)` next to an `fs` import is refused;
  a two-step lookup (`const w = fs[k]; w("src/x.js", "x")`) is not caught (only the direct computed-key call is); the scan pattern accepts only `.mjs` under `scratch/`, so by reading the code `node scratch/x.cjs` and
  `node docs/x.mjs` run unscanned (not measured).
- Test-first scope: only the lane-level cases have a RED on the original code (the first set, then the extended set). The "C73-S1" block of `guard-devplan.test.mjs` first ran after the implementation; its computed-key
  and eval cases were never seen red, and the spelling cases through the whole guard assert only "refused by some layer".
- Verification scope: `guard-lifecycle-ready.test.mjs` (which also exercises `rm -rf scratch/...` and `git checkout HEAD -- pipeline.user.yaml`) and the other suites that import the lane were not run.
  The antigravity suite was moved to the background by the runner twice (both runs finished green).
- The scan stays static and bounded; a write inside an imported module is still left to host sandboxing. Not proven on Windows. The full Verify and the PO acceptance were not run.
