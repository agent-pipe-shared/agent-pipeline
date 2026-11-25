# Security controls

Agent-Pipeline provides security-oriented checks and evidence contracts for a delivery candidate. They reduce specific risks; they are not a warranty that a repository, deployment, or organization is secure or compliant.

## What is checked

The Verify security scan combines configured adapters for secret detection, dependency vulnerability scanning, static analysis, and license checks. The scanners behind the first three categories are named in [SETUP](../SETUP.md); the license check is a built-in control, not a third-party tool. A skipped adapter is not a pass, and an adapter error fails closed in the completeness result. Scanner findings still have the limits of their rules, available inputs, and execution environment. They do not prove the absence of all vulnerabilities, insecure configuration, or operational exposure.

The plugin also ships a security control catalog that maps controls to NIST SSDF and OWASP ASVS. It lives in the plugin's own repository, not in your project, and it is not an automatically active scanner or runner control; use it as a reference only.

## Guard enforcement

Configuration and source checks establish what your project declares and what
the selected plugin version tested. Live enforcement is narrower: it depends
on the runner, the installed integration, and the active project
configuration. Identify the runtime before treating a guard as live. The
[runtime boundary](runtime-boundary.md) explains the difference between the
portable methodology and host-specific hooks; [runner support](runner-support.md)
states the separate runner and platform limits.

A read of a protected credential location is refused with the typed code `GUARD-READ-CREDENTIAL-TARGET`, which names the path itself as the cause: no change to the command, its options or its wording lifts it. The shell route, the Claude native read tools and the Antigravity native read tools print this code. The repair is for a human to put the content you need into a non-credential file inside the project (for example under `docs/` or `scratch/`) and for you to read that copy. No human override is offered on any lane: a read never gets a signature, so the shell route states that none is offered and plans none, and the native read tools have no override route either.

## Authority is separate from consent

An agent agreeing to follow a task is not an authorization to deploy, accept risk, or approve a change. [Change control](change-control.md) requires a Pipeline human-authority record and an authenticated external receipt to bind the same candidate, artifact, environment, scope, and window. Neither one substitutes for the other. Emergency handling still requires explicit authority and retrospective evidence.

An agent cannot widen its own approval strength by editing `pipeline.user.yaml`: the gate-strength guard denies that edit, and a human repairs it with a signed one-time override (see [the approval section in Usage](usage.md#choose-the-human-approval-strength-deliberately)).

## Practical entry points

Use the security scan and its candidate-bound evidence as one input to review. Keep vulnerability remediation and waiver decisions in their declared lifecycle.

To report a vulnerability in Agent-Pipeline itself, use GitHub private vulnerability reporting on the plugin's repository (its Security tab), as the repository's `SECURITY.md` states. Do not open a public issue for it. For supported versions and release windows, see the [security support policy](security-support-policy.md); for how incidents are handled, see the [incident response runbook](security-incident-response.md). Both are maintainer references.
