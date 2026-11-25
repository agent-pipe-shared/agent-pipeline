# Cost and measurement

Agent-Pipeline adds planning, review, verification and controlled delivery to
an agent-led software workflow. That creates real coordination and waiting
time as well as product work. Nothing on this page is a quote for your project
or a controlled comparison of runners.

## What is not measured yet

There is no cross-runner cost ranking and no representative estimate of the
overhead for a consuming project. The trial runs below were too different from
each other to support either claim, and comparable multi-runner task telemetry
does not exist yet. Subscription allowance and model access vary by provider,
plan and task, so these observations cannot predict your bill or plan usage.

## Observations from small greenfield runs

Three sessions on the earlier 0.6.2 release (the last release before the 0.7.0
line; Greenfield runs, see the
[Terms](README.md#terms-used-across-these-documents)) exercised meaningful
lifecycle work in Claude Code, Codex and Antigravity. The scopes, environments
and measurement methods were not identical, so the figures must not be ranked
as a runner benchmark.

| Runner | What was observed | How to read it |
|---|---|---|
| Antigravity | 114.9 minutes elapsed for a small browser game; the report records 7/7 Playwright checks and a push. | Roughly 38–42 active minutes and about 520,000 tokens were estimates, not uniformly instrumented measurements. |
| Claude Code | About 89 minutes machine-observed; the report attributes about 31 minutes to dispatched product/quality work and estimates administration at roughly 55% of its session time. | A Critic found a missing restart-test assertion; the signed push and audit path completed. Time categories and administration share are the runner's estimates. |
| Codex | Recovery, verification and worker-dispatch paths were exercised; an under-delivering worker was replaced by a fresh dispatch. | The summary does not provide directly comparable wall-time or token figures. Do not infer a cost number from this run. |

## What the observations are useful for

Across these trials, the actionable efficiency targets were avoidable
rediscovery, retries after incomplete diagnostics, and work that produced no
usable model result—not removing deliberate planning, human approval, or
independent review. The runs also surfaced real quality findings, so reducing
elapsed time alone would be the wrong success measure.

When evaluating a workflow, compare the same task and acceptance criteria.
Record the runner and environment, elapsed time, active agent and human time,
retry count, model/settings, and task outcome; include token use only where it
is actually observed. Mark unavailable or estimated values as such. Compare
quality and recovery as well as speed.
