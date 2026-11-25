# c66-wp8 — the Critic preflight checks the request's commit references and prints the one-command evidence repair (C66 WP-8: S4 change B, S6 change A)

**Apply order: this patch is a delta on the held patch c66b (the clone was based on the repository plus c66b). It does NOT apply to the real checkout until c66b is applied first**
(`git apply --check` against the real HEAD fails; against the c66b state it passes).
Criterion binding: AC-175 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
Source: `specs/sprint-alfred-epic/plans/c66-greenfield-timesinks-plan.md`, sections S4 (change B), S6 (change A) and WP-8.

Step 0 (is the preflight a gate-strength path?): `repair-map.mjs` lists refusal classes, not paths, so it does not answer by itself. Evidence read instead: it names `GS-6-NEVER-LIFTABLE-KERNEL-PATH` only as a hardcoded kernel-path class,
a `rg` for `critic-dispatch-preflight` in `hooks/guard-gate-strength.mjs` and `lib/human-guard-override.mjs` found nothing, and `templates/prompts/agent-obligations.md` section 4 lists `scripts/critic-dispatch-preflight.mjs` only as a read-only script exempt from the gate-strength shell lane.
The earlier held patches edited the same two files. Conclusion: not a gate-strength path in this checkout (inferred from those reads, not proven by a path query).

## What it adds (only `critic-dispatch-preflight.mjs` and its test)

- **S4 B, commit references.** When `--base` or `--candidate` does not resolve, the refusal is still `CDP-GIT` (the code three existing cases pin), but now carries `details.reason`, `details.unresolvedReferences` (`[{flag, value, problem}]`, every failing reference at once, in `--base`, `--candidate`, `--registration-commit` order),
  `details.fixedCandidate` (the candidate commit when it resolves) and, only when the candidate itself does not resolve, `details.checkedOutHead`. HEAD is never offered as the candidate: it is named as HEAD, "the candidate unless evidence-only commits follow it" (a case with a follower commit pins this).
  Zero extra git calls on the happy path: the diagnosis runs only after the existing resolution failed.
- **S4 B, registration commit.** A `--registration-commit` (the course context's `registrationCommit`) that does not resolve to a commit, or is not the candidate or a commit after it, is refused before any evidence is read with the new typed code `CDP-COMMIT-REF`, same details, the fixed candidate named.
  Mixed with a failing base or candidate the refusal is the `CDP-GIT` one and lists all of them. A request without a registration commit is unchanged.
- **S6 A / F12, the one-command repair.** With a feature Spec under `specs/<feature>/`:
  the `CDP-EVIDENCE-MODE` refusal prints `verify-evidence-producer.mjs --root <root> --mode critic [--base <base>] --commit <candidate> --out specs/<feature>/evidence/critic-verify-<12 hex>.json`
  (and, for a diagnostic that is invalid, also the filled `critic-diagnostic-evidence.mjs ... --log specs/<feature>/evidence/critic-diagnostic-<12 hex>.log --out ...json --candidate <candidate> --base <base> -- <check command>`);
  the `CDP-EVIDENCE-REQUIRED` reason now opens with `Run this one command: <the same capture command>` and the `diagnostic-evidence` check remedy carries the filled diagnostic command (`FPR-DIAG-PATH` and the `CDI-*` hints stay after it).
  Without a feature Spec path every refusal text is byte-identical to before. The rule itself (evidence under `specs/<feature>/evidence/`, mode critic) is unchanged.
- Tests: four new cases appended to `critic-dispatch-preflight.test.mjs` (CDPF128 to CDPF131) and one restatement of an existing row (below).

## Checks (clone, one suite at a time)

RED before the first production edit (inside the clone, `critic-dispatch-preflight.test.mjs`): tests 131, pass 127, fail 4 — the four new cases CDPF128 to CDPF131 (CDPF129 failed with "Course context requires a registered feature package", the existing later refusal; CDPF130/CDPF131 showed the old `--out <evidence file>` text).

GREEN on the final state: see the completion report (counts are quoted there from the machine-written runs).
`c66-wp8-critic-preflight.check.test.mjs`: the patch exists, is non-empty and touches only the two briefed files.
`save-patch.mjs ... scratch/agent-out/c66c`: `apply --check on scratch/agent-out/c66c: exit 0`.

## Restated existing case (criterion kept)

`CDPF039` ("actual direct CLI preserves complete packet-ready and representative rejection protocols") pinned the exact stderr of an absent `--candidate` as the bare `{schema,status,code:"CDP-GIT"}`. That row is now compared the way the C18-8 row two lines below already is: exit 1, empty stdout and the same schema/status/code are still asserted,
the details are split off, and the reason, the failing flag, `fixedCandidate: null` and the HEAD are asserted separately. The other four rows of that loop are untouched. This is the only existing case changed; it follows from the briefed goal (a refusal that names the references), not from convenience.

## Not changed / not proven

- **S4 B is only partly built.** The plan's list also names "every commit of the review range carries its authorship record" and "every evidence path exists at the candidate". Neither is built here: the briefing for this package names only the commit-reference check, and "authorship record" needs a reader of dispatch records the preflight does not have.
  The evidence-path half is already refused by existing codes (`CDP-EVIDENCE-PATH`/`CDP-EVIDENCE-FILE`), one at a time.
- Unresolvable `--base`/`--candidate` keep the code `CDP-GIT` (pinned by three existing cases, the observer matrix and `prepare-dispatch.test.mjs`); only the registration commit gets the new code `CDP-COMMIT-REF`.
  `CDP-COMMIT-REF` is not in the closed code list of `lib/critic-preflight-observer.mjs` (outside the scope). An observer callback that is handed it fails its own check (`C1O-SOURCE`) and the preflight isolates that failure, exactly as it already does for `CDP-EVIDENCE-MODE`, `CDP-ARCHITECTURE-MAP-STALE` and the `CDP-COURSE-*` codes. Not run through the observed controller end to end.
- The registration-commit test is `merge-base --is-ancestor <candidate> <registration>`. A registration commit that is a descendant but not evidence-only is not judged here (the course admission does that).
- The printed file names (`critic-verify-<12 hex>.json`, `critic-diagnostic-<12 hex>.{log,json}`) are new: nothing else reads them; they only have to be new files (`CDI-OUTPUT-EXISTS`). The producer's flags (`--mode --base --commit --out`) were read in `verify-evidence-producer.mjs`; the printed command was not executed.
- S6 A as written in the plan ("the exact `--label` command for the project's configured check") is not built: the preflight does not know the project's configured check; the `prepare-dispatch.mjs critic ... --label` route stays named in the `one-command-route` check.
- The full Verify was not run (Coordinator step). `plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs` is above the 1000-line bound already (a pre-existing state, not owned by the deliverables).
