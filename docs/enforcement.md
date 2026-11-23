<!--
GENERATED FILE — do not edit by hand.
Produced by: harness/scripts/generate-enforcement-doc.mjs
Pinned by: harness/scripts/check-doc-contracts.mjs (byte equality).
-->

# Enforcement registrations

This page is a reproducible reference to the hook registrations declared by
the candidate's source manifests. It is not an installed-release
inventory: before relying on a rail, read back the version and manifest of
the plugin actually installed in your project, then check its host boundary.

## What these registrations establish

Each derived row below establishes only that the named manifest registers the
shown command for that runner event and matcher. A registration does not prove
that a plugin is installed, loaded, enabled for a project, reached by a provider,
or delivered by a released build. It also does not say that the command blocks:
allow, deny, advisory, and failure behavior belong to the invoked adapter or guard.
A Claude Code row is not coverage for Codex or Antigravity.

## Derived registrations

The table is generated from the current manifest schemas. It deliberately carries
no hand-maintained guard count or command list.

| Runner | Event | Matcher | Registered invocation |
| --- | --- | --- | --- |
| Antigravity | PreInvocation | (all) | node hooks/antigravity-slicing-hint.mjs deliver |
| Antigravity | PreInvocation | (all) | node hooks/antigravity-start-hint.mjs |
| Antigravity | PreToolUse | run_command&#124;write_to_file&#124;replace_file_content&#124;write_file&#124;edit_file&#124;read_file&#124;invoke_subagent&#124;send_message&#124;manage_task | node hooks/antigravity-pretool-guard.mjs |
| Antigravity | PreToolUse | run_command&#124;write_to_file&#124;replace_file_content&#124;write_file&#124;edit_file&#124;read_file&#124;invoke_subagent&#124;send_message&#124;manage_task | node hooks/antigravity-slicing-hint.mjs observe |
| Antigravity | Stop | (all) | node hooks/antigravity-stop-hook.mjs |
| Antigravity | Stop | (all) | node hooks/publication-readback-stop.mjs |
| Claude Code | PostToolUse | Bash&#124;PowerShell | node "${CLAUDE_PLUGIN_ROOT}/hooks/claude-task-output-scope-posttool.mjs" |
| Claude Code | PostToolUse | Task&#124;Agent | node "${CLAUDE_PLUGIN_ROOT}/hooks/native-goldfish-host.mjs" --runner claude |
| Claude Code | PreToolUse | Bash&#124;Edit&#124;Glob&#124;Grep&#124;NotebookEdit&#124;Read&#124;SendMessage&#124;Task&#124;TodoWrite&#124;WebFetch&#124;WebSearch&#124;Write | node "${CLAUDE_PLUGIN_ROOT}/hooks/guard-dispatch-budget.mjs" |
| Claude Code | PreToolUse | Bash&#124;Edit&#124;Glob&#124;Grep&#124;NotebookEdit&#124;Read&#124;Task&#124;Agent&#124;TodoWrite&#124;WebFetch&#124;WebSearch&#124;Write&#124;Workflow | node "${CLAUDE_PLUGIN_ROOT}/hooks/guard-worktree-isolation.mjs" |
| Claude Code | PreToolUse | Bash&#124;PowerShell | node "${CLAUDE_PLUGIN_ROOT}/hooks/guard-git.mjs" |
| Claude Code | PreToolUse | Bash&#124;PowerShell | node "${CLAUDE_PLUGIN_ROOT}/hooks/guard-push.mjs" |
| Claude Code | PreToolUse | Bash&#124;PowerShell&#124;Read&#124;Grep&#124;Glob | node "${CLAUDE_PLUGIN_ROOT}/hooks/guard-lifecycle-ready.mjs" --runner claude |
| Claude Code | PreToolUse | Edit&#124;Write&#124;NotebookEdit | node "${CLAUDE_PLUGIN_ROOT}/hooks/guard-devplan.mjs" |
| Claude Code | PreToolUse | Edit&#124;Write&#124;NotebookEdit | node "${CLAUDE_PLUGIN_ROOT}/hooks/guard-el01-tripwire.mjs" |
| Claude Code | PreToolUse | Edit&#124;Write&#124;NotebookEdit | node "${CLAUDE_PLUGIN_ROOT}/hooks/guard-gate-strength.mjs" |
| Claude Code | PreToolUse | Edit&#124;Write&#124;NotebookEdit | node "${CLAUDE_PLUGIN_ROOT}/hooks/guard-handover-size.mjs" |
| Claude Code | PreToolUse | Edit&#124;Write&#124;NotebookEdit | node "${CLAUDE_PLUGIN_ROOT}/hooks/guard-lifecycle-ready.mjs" --runner claude |
| Claude Code | PreToolUse | Edit&#124;Write&#124;NotebookEdit | node "${CLAUDE_PLUGIN_ROOT}/hooks/guard-onboarding-consent-lock.mjs" |
| Claude Code | PreToolUse | Edit&#124;Write&#124;NotebookEdit | node "${CLAUDE_PLUGIN_ROOT}/hooks/guard-testpath.mjs" |
| Claude Code | PreToolUse | SubagentHandback | node "${CLAUDE_PLUGIN_ROOT}/hooks/native-goldfish-host.mjs" --runner claude |
| Claude Code | PreToolUse | Task&#124;Agent&#124;Workflow | node "${CLAUDE_PLUGIN_ROOT}/hooks/guard-dispatch.mjs" |
| Claude Code | PreToolUse | Task&#124;Agent&#124;Workflow&#124;TodoWrite | node "${CLAUDE_PLUGIN_ROOT}/hooks/guard-slicing.mjs" |
| Claude Code | PreToolUse | advisor | node "${CLAUDE_PLUGIN_ROOT}/hooks/guard-advisor-prohibition.mjs" |
| Claude Code | SessionStart | compact | node "${CLAUDE_PLUGIN_ROOT}/hooks/post-compact-reground.mjs" |
| Claude Code | SessionStart | startup&#124;resume&#124;clear | node "${CLAUDE_PLUGIN_ROOT}/hooks/codex-session-start-hint.mjs" --runner claude |
| Claude Code | SessionStart | startup&#124;resume&#124;clear | node "${CLAUDE_PLUGIN_ROOT}/hooks/setup-check.mjs" |
| Claude Code | SessionStart | startup&#124;resume&#124;clear | node "${CLAUDE_PLUGIN_ROOT}/hooks/staleness-check.mjs" |
| Claude Code | Stop | (all) | node "${CLAUDE_PLUGIN_ROOT}/hooks/publication-readback-stop.mjs" |
| Claude Code | Stop | (all) | node "${CLAUDE_PLUGIN_ROOT}/hooks/stop-suggest.mjs" |
| Claude Code | SubagentStart | (all) | node "${CLAUDE_PLUGIN_ROOT}/hooks/subagent-start-receipt.mjs" |
| Claude Code | SubagentStop | (all) | node "${CLAUDE_PLUGIN_ROOT}/hooks/native-goldfish-host.mjs" --runner claude |
| Claude Code | UserPromptSubmit | (all) | node "${CLAUDE_PLUGIN_ROOT}/hooks/claude-intake-prompt-capture.mjs" |
| Codex | PreToolUse | Bash | node "${PLUGIN_ROOT}/hooks/codex-pretool-guard.mjs"; Windows: node "${PLUGIN_ROOT}/hooks/codex-pretool-guard.mjs" |
| Codex | PreToolUse | apply_patch&#124;Edit&#124;Write | node "${PLUGIN_ROOT}/hooks/codex-pretool-guard.mjs"; Windows: node "${PLUGIN_ROOT}/hooks/codex-pretool-guard.mjs" |
| Codex | PreToolUse | spawn_agent | node "${PLUGIN_ROOT}/hooks/guard-dispatch.mjs"; Windows: node "${PLUGIN_ROOT}/hooks/guard-dispatch.mjs" |
| Codex | PreToolUse | spawn_agent&#124;update_plan | node "${PLUGIN_ROOT}/hooks/codex-slicing-hint.mjs" PreToolUse; Windows: node "${PLUGIN_ROOT}/hooks/codex-slicing-hint.mjs" PreToolUse |
| Codex | PreToolUse | wait_agent | node "${PLUGIN_ROOT}/hooks/codex-pretool-guard.mjs"; Windows: node "${PLUGIN_ROOT}/hooks/codex-pretool-guard.mjs" |
| Codex | SessionStart | startup&#124;resume&#124;clear&#124;compact | node "${PLUGIN_ROOT}/hooks/codex-session-start-hint.mjs" --runner codex; Windows: node "${PLUGIN_ROOT}/hooks/codex-session-start-hint.mjs" --runner codex |
| Codex | Stop | (all) | node "${PLUGIN_ROOT}/hooks/publication-readback-stop.mjs"; Windows: node "${PLUGIN_ROOT}/hooks/publication-readback-stop.mjs" |
| Codex | SubagentStart | (all) | node "${PLUGIN_ROOT}/hooks/codex-slicing-hint.mjs" SubagentStart; Windows: node "${PLUGIN_ROOT}/hooks/codex-slicing-hint.mjs" SubagentStart |
| Codex | SubagentStart | (all) | node "${PLUGIN_ROOT}/hooks/native-goldfish-host.mjs" --runner codex; Windows: node "${PLUGIN_ROOT}/hooks/native-goldfish-host.mjs" --runner codex |
| Codex | SubagentStop | (all) | node "${PLUGIN_ROOT}/hooks/codex-slicing-hint.mjs" SubagentStop; Windows: node "${PLUGIN_ROOT}/hooks/codex-slicing-hint.mjs" SubagentStop |
| Codex | SubagentStop | (all) | node "${PLUGIN_ROOT}/hooks/native-goldfish-host.mjs" --runner codex; Windows: node "${PLUGIN_ROOT}/hooks/native-goldfish-host.mjs" --runner codex |

## Maintained explanation and limits

This section is maintained prose, not a second registration inventory. It is kept
separate from the derived rows because the manifests describe invocation, while the
adapter source explains behavior.

- **Direct hooks and native bridges.** Claude Code registers direct hook commands in [`plugins/pipeline-core/hooks/hooks.json`](../plugins/pipeline-core/hooks/hooks.json). Codex and Antigravity register their own native bridge/wrapper commands in [`plugins/pipeline-core/hooks/codex-hooks.json`](../plugins/pipeline-core/hooks/codex-hooks.json) and [`plugins/pipeline-core/hooks.json`](../plugins/pipeline-core/hooks.json); neither registration imports Claude Code coverage into another runner.
- **Advisory slicing.** The slicing adapters are expressly advisory: [Codex](../plugins/pipeline-core/hooks/codex-slicing-hint.mjs), [Antigravity](../plugins/pipeline-core/hooks/antigravity-slicing-hint.mjs), and [the Claude Code slicing hook](../plugins/pipeline-core/hooks/guard-slicing.mjs). Their registrations therefore do not establish a blocking rail. The table does not classify any other registered command as blocking.
- **Missing or unavailable native coverage.** A missing row means only that the installed release manifest has no matching registration. It does not prove a provider lacks a hook API, that an adapter is absent elsewhere, or that a local installed plugin has the same bytes. Confirm installed delivery and candidate-specific behavior separately.

## Source hashes

The hashes bind this generated page to the exact manifest bytes it read.

| Runner | Manifest | SHA-256 |
| --- | --- | --- |
| Claude Code | [`plugins/pipeline-core/hooks/hooks.json`](../plugins/pipeline-core/hooks/hooks.json) | `e5895c9ce3fa52c1a9bc591b77f41856e296435ea18824bd91f9c7fe56c17b5e` |
| Codex | [`plugins/pipeline-core/hooks/codex-hooks.json`](../plugins/pipeline-core/hooks/codex-hooks.json) | `9ec0305e54edabc55612407426ff3cdd3e286fe353d469e402dcb7204f98b5b9` |
| Antigravity | [`plugins/pipeline-core/hooks.json`](../plugins/pipeline-core/hooks.json) | `38a8af5f8bacface9ad5e1e3086167098e77f95408f989ccd97d404fc9feb36f` |
