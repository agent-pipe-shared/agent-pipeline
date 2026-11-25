# Agent-Pipeline Antigravity workspace entry

Antigravity reads this file by name. Read and follow the governed project's
`AGENTS.md` before working in that project. `AGENTS.md` is the workspace
instruction file that points to the project's runtime manifest and to the
Operating Model, the two documents that set the rules for that project.

Agent-Pipeline supports Antigravity alongside Codex and Claude Code. The
operating model is portable, but native hook delivery and enforcement differ
by runner. See the [runner support boundaries](docs/runner-support.md) and
[runtime boundary](docs/runtime-boundary.md) before relying on a guard.

## Prerequisites

For the pipeline hooks to intercept and evaluate commands, the Antigravity host
must be able to resolve `node` in its PATH. A desktop or service launcher may
have a different PATH from an interactive shell, so a shell check does **not**
establish it: confirm that Antigravity's own command tool can resolve and run
`node --version` in a new session. If that readback is unavailable or denied,
treat hook readiness as unknown; correct the host environment and fully restart
Antigravity before relying on its hooks. Do not use an unattended permission
bypass to obtain the readback. The per-platform pre-launch check is in the
[Antigravity (Agy) procedure](SETUP.md#antigravity-agy-workspace-local-binding),
where "Agy" is defined.

## Install

There is no approved Antigravity route until a final release tag of the
official repository, such as `v0.7.0`, exists. Until then, a developer checkout
is only for an explicit pre-release test. Once a tag exists, the whole install
procedure is in
[Choosing where to bind](SETUP.md#choosing-where-to-bind-antigravity) in Setup;
the Antigravity section as a whole starts at the
[Agy installation and upgrade procedure](SETUP.md#antigravity-agy-workspace-local-binding).
After installing, restart Antigravity fully and run `/pipeline-core:pipeline-start`
as the first Pipeline action in a new session.

Agy also keeps a managed plugin directory and an import manifest, which can
hold a stale copy that shadows the registered plugin. Keep a single source and
refresh with `node ".../plugins/pipeline-core/install-agy.mjs" --refresh`: it
prints the plan and asks first (`--yes` only together with `--refresh`).
Then restart Agy and read the session lock; `agy plugin list` and
`plugins.json` are not proof of what is loaded. A global install is inert
outside opted-in repositories, except the destructive-git protection.
