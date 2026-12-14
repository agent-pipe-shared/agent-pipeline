# Codex and Claude model-role bootstrap

For a new Codex or Claude session, run the installed
`scripts/model-role-bootstrap.mjs --repo-root <absolute-repo> --runner <current-runner>`.
Probe only the installed runner. A first or changed mapping needs the
displayed digest confirmed by the human in an attended terminal; an already
confirmed unchanged mapping is reused.

A missing or defective optional model-role source, approval, host observation,
identity, or receipt is reported as such. Retain the existing independently
governed V3 route for that session, never silently promote a new model or
turn the entire ready bootstrap into a partial lifecycle.

`MODEL-ROLE-BOOTSTRAP-POLICY-REQUIRED` is an expected status where the model route is configured in
`pipeline.user.yaml` and each dispatch names its model; it blocks nothing.

To select the route of a dispatch run
`scripts/model-role-dispatch-select.mjs --repo-root <absolute-repo> --runner <current-runner> --task-route duty.implement`.
Standard `--task-route` duty names: `duty.implement`, `duty.deep`, `duty.mechanic`,
`duty.critic_normal`, `duty.critic_high_risk`, `duty.read`, `duty.readiness`,
`duty.test_author`, `duty.advisory`. A `MODEL-ROLE-SELECT-ROUTE-UNAVAILABLE` refusal lists
`availableTaskRoutes` for this runner; `profile.<name>.<effort>` routes of the registry are admitted too.
