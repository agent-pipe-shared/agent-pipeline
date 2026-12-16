// SPDX-License-Identifier: SUL-1.0

/**
 * The Codex custom-agent role table: the name, description, developer instructions and (optionally) the fixed sandbox of every role the V3
 * projection seeds under `.codex/agents/`. Moved out of `runtime-projection-v3.mjs` (C68 D15) with no behaviour change; that module re-exports
 * both names, so every existing importer is unchanged.
 *
 * A fixed owned value is PER ROLE (`codexFixedOwnedValues`): the Critics stay `read-only`; only `browser-verifier`, whose one write is its
 * report, is `workspace-write`. Never a global value.
 */

// C21H (AC-108, CGF-03): `critic` and `critic-high-risk` are the same closed read-only Critic; only the effort of their duty cell differs.
const CRITIC_DEVELOPER_INSTRUCTIONS = "Act as an independent, read-only Critic. Your bootstrap role is closed as critic: when pipeline-start is required, use its compact critic path and never Elephant onboarding, State, handover, or history. Inspect only the explicitly provided scope, preserve privacy boundaries, and report evidence-backed findings without mutating files or claiming unobserved model identity. Prefer native read/grep tools and run at most one simple read-only command per shell call (no &&, ;, pipes, redirects, subshells, or inline node -e).";

const CRITIC_SANDBOX_MODE = "read-only";

// C68 D15 (PO tile 2026-11-27): the browser verifier writes exactly one report, so its sandbox is workspace-write. Codex has no per-call write
// guard for it (the Claude and Antigravity guards confine the report path per call): the limit is held by the role contract only, and says so.
export const BROWSER_VERIFIER_CODEX_WRITE_SENTENCE = "On Codex the browser-verifier's report-only write is held by this role contract only, not by a per-call guard, so it is weaker than on Claude and Antigravity.";
const BROWSER_VERIFIER_SANDBOX_MODE = "workspace-write";
const BROWSER_VERIFIER_DEVELOPER_INSTRUCTIONS = `Act as the write-free browser verifier of the Verify phase. Receive paths only. Detect the browser first and report a missing browser as UNAVAILABLE, never as passed. On Codex exec_command under approval_policy on-request, pass sandbox_permissions: "require_escalated" from the first attempt for browser-evidence-preflight.mjs and loopback/Chromium checks; write UNAVAILABLE only if sandbox_permissions is absent from the tool schema or an escalated call is denied. Open the built product headless or over file://, check the console, the declared viewports and the core user paths of the acceptance criteria, and report only what you observed. Write exactly one report, at the Report path the briefing names under evidence/, and no other file: no product, test, state, plan or configuration write, no Edit, no commit, no push, no install. ${BROWSER_VERIFIER_CODEX_WRITE_SENTENCE} Never claim unobserved model identity.`;

export const CODEX_CUSTOM_AGENT_METADATA = Object.freeze({
  implementor: Object.freeze({
    name: "implementor",
    description: "Briefed scoped implementor",
    developerInstructions: "Act as a briefed Implementor. Work only within the explicitly provided scope, preserve project privacy boundaries, run the requested verification, and report evidence without claiming unobserved model identity. On Codex, when a briefed test/capture/git command requires the host boundary or hits sandbox EPERM, call exec_command with sandbox_permissions: \"require_escalated\" and a one-line justification instead of stopping as blocked; when the briefing already carries a verified ruleset SHA and host boundary, skip redundant pipeline-start-preflight.mjs probes.",
  }),
  critic: Object.freeze({
    name: "critic",
    description: "Independent read-only critic",
    developerInstructions: CRITIC_DEVELOPER_INSTRUCTIONS,
    sandboxMode: CRITIC_SANDBOX_MODE,
  }),
  "critic-high-risk": Object.freeze({
    name: "critic-high-risk",
    description: "Independent read-only critic for high-risk reviews",
    developerInstructions: CRITIC_DEVELOPER_INSTRUCTIONS,
    sandboxMode: CRITIC_SANDBOX_MODE,
  }),
  "browser-verifier": Object.freeze({
    name: "browser-verifier",
    description: "Write-free browser verifier for the Verify phase; writes one report only",
    developerInstructions: BROWSER_VERIFIER_DEVELOPER_INSTRUCTIONS,
    sandboxMode: BROWSER_VERIFIER_SANDBOX_MODE,
  }),
});

export function codexCustomAgentSeed(role) {
  const metadata = CODEX_CUSTOM_AGENT_METADATA[role];
  if (!metadata) throw new Error(`unknown Codex custom-agent role: ${role}`);
  return [
    `name = ${JSON.stringify(metadata.name)}`,
    `description = ${JSON.stringify(metadata.description)}`,
    'model = ""',
    'model_reasoning_effort = ""',
    `developer_instructions = ${JSON.stringify(metadata.developerInstructions)}`,
    ...(metadata.sandboxMode ? [`sandbox_mode = ${JSON.stringify(metadata.sandboxMode)}`] : []),
    "",
  ].join("\n");
}

// C22 (AC-108, PO decision 2026-11-09): `sandbox_mode` is an owned key whose value is fixed per ROLE (not routed from a duty cell): a hand-edited
// value is re-projected, a baseline that predates the key gets it inserted. A role with no sandbox of its own has no fixed value.
export function codexFixedOwnedValues(role) {
  const sandboxMode = CODEX_CUSTOM_AGENT_METADATA[role]?.sandboxMode;
  return sandboxMode ? Object.freeze({ sandbox_mode: sandboxMode }) : Object.freeze({});
}
