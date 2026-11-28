# C70 P (G7) — the gate-strength shell lane admits one exact shape of `critic-diagnostic-evidence.mjs` that names a gate-strength path only as `--guardrail`

Order: this patch is a delta (base `54f6888f970583388aaa0e3f87ba918411d874fc`) on the held patch C70 waves 1 to 5 and the ADR-0056 T1 addendum, because it edits the same lane file and test file (K's `critic-round prepare` admission sits beside it).
It does NOT apply to the real checkout until that patch is applied first; against the integration clone `apply --check` exits 0.

Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text). The PRD and the Spec are unchanged.

## What it adds

- `plugins/pipeline-core/lib/guard/gate-strength-lane.mjs`: `criticDiagnosticEvidenceCommandAdmission`, called in `gateStrengthShellRefusal` right after the `prepare-dispatch.mjs critic` admission. It admits exactly
  `node <plugin>/scripts/critic-diagnostic-evidence.mjs --root <root> --spec <path> --log specs/<feature>/evidence/<name> --out specs/<feature>/evidence/<name> [--candidate R] [--base R] [--guardrail P]... [--full-verify P] [--pending ID]... [--label T] -- <command>`
  and only when ALL of these hold:
  - the interpreter is a trusted `node` and the script resolves to this plugin root's `scripts/critic-diagnostic-evidence.mjs` (realpath-contained);
  - no shell metacharacter occurs (`\ $ backtick ; & | < > CR LF`; on win32 the backslash only in the canonical word rendering the signed-package admission already uses), so a chained `; git push`, `&&`, a pipe or a redirect cannot ride along;
  - every flag value except `--root`, and every word after `--`, is a literal word (`[A-Za-z0-9_@%+:,./^-]` first, then also `=` and `~`; no quote, glob, brace, `#`, leading tilde or space), so the words parsed here are what the script receives. A calibrated verify command that needs quoting admits nothing (fail closed);
  - the flags are paired exactly as the script pairs them (first `--` splits, an even number of flag words, each single flag at most once, `--guardrail` and `--pending` repeatable, any other flag refused), `--root`, `--spec`, `--log`, `--out` are present;
  - `--root` resolves to the project root; `--log` and `--out` are two different single-level files under `specs/<feature>/evidence/` of the SAME feature; `--spec` is a plain repository-relative path;
  - every `--guardrail` and `--full-verify` value is a plain repository-relative path (no absolute form, no backslash, no empty or dot segment) — the ONLY places a gate-strength path may appear: the script word, the `--root` value, every other flag value and every trailing word is scanned with the lane's own needle set and a hit refuses (so `--root <root>/pipeline.user.yaml/..` and a script spelled through `/pipeline.user.yaml/../` stay refused although they resolve to the expected values);
  - the words after `--` joined by single spaces equal the project's calibrated verify command AND the raw command text ends with ` -- <that command>` byte for byte. The calibrated command is read the way the Verify producer reads its `fullCommand` (`readConsumerVerifyConfiguration`): the `verify` string of the calibration file, non-blank, not the not-configured placeholder, not a recursive command (`verify-evidence-producer`, `consumer-verify`, `consumer-verify-check`). An uncalibrated or placeholder project admits nothing.
- The calibration read uses `resolveAuthorityArtifactPath("calibration")` from `lib/project-authority-read.mjs` (the read half, documented as having no filesystem-write API; hooks already import it) plus a regular-file check and `JSON.parse`; no write, no subprocess.
  NEW IMPORT EDGE: `gate-strength-lane.mjs` (a never-liftable kernel module) now imports `../project-authority-read.mjs`. That module is already in `NEVER_LIFTABLE_KERNEL_PATHS` (`guard-maintenance-window-kernel-paths-b.mjs`) and imports only node builtins, so the kernel closure stays closed (`guard-maintenance-window-kernel-closure.test.mjs`, see the checks below).
  Producer parity gaps, disclosed: the guard does NOT repeat the producer's calibration identity check (`readProjectCalibrationIdentity`, which spawns git and detects source drift) nor the `verifyImpact` validation; where the producer would throw there, the guard may still admit, and the script then fails on its own. The guard only decides the shell lane; the script and the producer stay authoritative on what runs.
- The lane header comment now states that a script which writes or runs something never joins `GATE_STRENGTH_SHELL_READ_ONLY_SCRIPTS` and has its own exact-argv admission, and why this one is not a read-only listing.
- `GATE_STRENGTH_SHELL_READ_ONLY_SCRIPTS` is untouched; GST33 (every listed script is write-free) stays unchanged and green.

## Tests (`plugins/pipeline-core/hooks/guard-gate-strength.test.mjs`, registered suite; case list grows by 5)

New case ids for the case-completion row (suite `guard-gate-strength.test.mjs`): `C70-P-DIAG-ADMIT`, `C70-P-DIAG-REFUSE-COMMAND`, `C70-P-DIAG-REFUSE-PATHS`, `C70-P-DIAG-REFUSE-SMUGGLE`, `C70-P-DIAG-REFUSE-SHAPE`.

- ADMIT: with `--guardrail project/guard-config.json --guardrail pipeline.user.yaml --full-verify project/pipeline.yaml` and the calibrated trailing command the lane no longer prints `GUARD-GATE-STRENGTH-SHELL`.
- REFUSE-COMMAND: a trailing command with an extra flag, another script, `touch project/guard-config.json`, a double space, a bare `--`, no `--` at all, and a project with no calibration, a blank verify or the placeholder stay refused.
- REFUSE-PATHS: a gate-strength path as `--out`, `--log`, `--spec`, as the evidence file name, `--candidate` or `--label`; `--out` equal to `--log`, in another feature or outside `specs/`; a guardrail or full-verify value with `..`, `.` or an absolute spelling stay refused.
- REFUSE-SMUGGLE: `; git push`, `&& git push`, a pipe, a redirect to a gate path, `$(...)`, a backtick and a newline appended or inserted stay refused.
- REFUSE-SHAPE: another `--root`, no `--root`, an unknown flag, a repeated `--spec`/`--root`/`--out`, and a copy of the script elsewhere (absolute or relative) stay refused.

RED first (before any production edit, same file in the clone): the suite failed on `C70-P-DIAG-ADMIT` with the refusal `GUARD-GATE-STRENGTH-SHELL` (the lane's own gate-strength shell refusal text). The refusal cases were already refused by the substring rule and pass before and after, which is the point: they pin that the new admission does not widen.
Second RED (after a review of the first version, with the new scanning and literal-word checks temporarily weakened, then restored): the `--label x*` case failed in the suite, and a direct probe of the lane function showed the `--root <root>/pipeline.user.yaml/..`, the script-detour, the glob and the `~root` cases ADMITTED; with the final code the probe reports all four refused and the plain shape admitted.
GREEN on the final code (clone commit `c4d507bb`), run strictly one at a time with `--test-timeout=600000`: `guard-gate-strength.test.mjs` 1 of 1 (exit 0, every case PASS, none FAIL), `critic-dispatch-preflight.test.mjs` 139 of 139, `devplan-shell-sanctioned-recovery.test.mjs` 57 of 57, `guard-maintenance-window-kernel-closure.test.mjs` 1 of 1, `guard-split-contract.test.mjs` 5 of 5, all in the slice clone; the delivery check file 2 of 2 in the real checkout. `gate-strength-lane.mjs` is 595 lines.

## Not changed / not proven

- `critic-diagnostic-evidence.mjs` and its lib are untouched; the script's own checks (feature id shape, evidence location, symlink refusal) remain the authority on what it writes. The guard's `--log`/`--out` pattern is deliberately stricter (single-level name under `specs/<feature>/evidence/`; a bare `evidence/` path or a nested directory stays refused here).
- Not admitted: any other argument order than flag pairs, `--candidate`/`--base` values beyond the needle scan, a trailing command other than the calibrated verify command, a quoted/escaped spelling of it. A project whose calibrated verify command contains quotes or shell metacharacters admits nothing (fail closed).
- The calibration is read at decision time from the working tree; protecting that file from a rewrite stays with GS-10 and the Edit lane, as before.
- The `;` smuggling cases were driven through the real hook process, not by unit-calling the function. The full Verify run was not made; no Critic review and no PO acceptance (batch gate, pending).
- During the first pass two slice-clone suites (`devplan-shell-sanctioned-recovery`, `guard-split-contract`) were started at the same time by mistake; the final results above come from a serial rerun.
