# c66-ta1 — Codex Goldfish spawn carries fork_turns none; resume inspect reports the restart barrier

Apply order: this patch is the delta on top of the held patch c66-int (which contains c66b and every C66 held patch; it edits the same files). It does NOT apply to a checkout without c66-int:
apply c66-int first, then this one. An `apply --check` against a checkout that lacks c66-int fails by design. It touches only, under `plugins/pipeline-core/`:
`scripts/codex-native-dispatch-prepare.mjs`, `scripts/prepare-dispatch.test.mjs`, `hooks/guard-dispatch-native-worker.test.mjs`, `scripts/resume-hint.mjs`, `scripts/resume-hint.test.mjs`.
Criterion binding: AC-175 is the closest existing accepted criterion (a fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.
Plan: toil sweep `c66-toil-sweep.md` T8 and T9 (Codex greenfield run).

## What it changes

- **T8 (fork).** The Goldfish `spawn_agent` arguments printed by `prepareCodexNativeDispatch` now carry `fork_turns: "none"`, as the Critic path already does, so a Goldfish child starts from its briefing
  alone and no longer inherits the parent's history. Both answers that name a spawn carry it: `prepared` and the ungoverned `not-applicable`. `prepare-dispatch.mjs` spreads `spawn_agent` into `next`
  unchanged, so `next` carries it with no code change there; the stub case in `prepare-dispatch.test.mjs` now includes it. The admission hook input built inside prepare is unchanged (it still carries
  `agent_type` and `message` only), and the SubagentStart binding (`native-goldfish-host-state-part-1.mjs`, spawn_agent branch) reads `agent_type` and `message` only, so the binding is untouched.
- **T9 (resume).** `resume-hint.mjs inspect` reads the restart barrier with `readRestartBarrier` inside its own try/catch (like the intake block). When it is present and `restart-required`, the output
  gains `runtime: { status: "restart-required", barrierSha256, copyCommand }`, where `copyCommand` is the exact launcher command of `restartAction(root, barrierSha256, "codex")` (the one command the
  agent prints for the PO's terminal). No barrier, a cleared one or an unreadable one adds no field and no error; inspect stays read-only and keeps its exit code.

## Checks

RED (before the production edit, in the clone): `resume-hint.test.mjs` 17 of 18 (the open-barrier case had no `runtime`); `guard-dispatch-native-worker.test.mjs` 12 of 13 (GDW05: `fork_turns` undefined, expected "none").
GREEN at the committed HEAD of the clone (which is the patch): `resume-hint.test.mjs` 18 of 18 (two new cases: open barrier reported with digest and exact launcher command; no barrier and a corrupt barrier add no field,
exit 0); `guard-dispatch-native-worker.test.mjs` 13 of 13 (GDW05 gained the `fork_turns` assertion); `prepare-dispatch.test.mjs` 50 of 50; pin `resume-hint-inspect-is-admitted-in-every-lifecycle-state.test.mjs` 4 of 4.
No existing case was weakened; two assertions were extended with the new field.

## Not changed / not proven

- UNPROVEN on the host: Codex host behaviour is not observable here. That Codex honours `fork_turns: "none"` on a Goldfish `spawn_agent` (the Critic path uses it already), and that an agent resuming a Codex session
  prints the reported launcher command instead of treating the context as complete, were not run on a Codex host.
- The restart barrier itself and `codex-onboarding-launch.mjs` are untouched; `runtime` is a report, not a clearing step. Non-Codex runners never have such a barrier, so inspect adds nothing for them.
- The not-applicable (ungoverned) answer also carries `fork_turns`: a deliberate consistency choice, one line.
- Prose in `happy-path.md` and the skill text that describes the spawn arguments or the resume step was not touched (outside the write scope). Full Verify and the Critic round were not run. No new test file.
