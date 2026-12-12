# Agent-Pipeline optional runtime adapter

This file is a pointer, not a second ruleset.

At an actual session start or runtime re-entry, invoke
`pipeline-core:pipeline-start`. It is the required methodological entry and
loads the calibrated runtime authorities. Do not repeat it for an ordinary new
task, user message, tool result, commit, test, PO response, or active-goal
continuation within the same ready session.

Authorities: runtime manifest `.claude/pipeline.yaml` and Operating Model
`docs/operating-model.md`. Follow their re-entry rule.

For Codex and other non-Claude runtimes this is methodology-only. It claims no
Claude hooks, foreign tool or agent integration, model binding, or global host
enforcement.

## Architecture Map & Navigation Bundle (AC-23)

The architecture of this repository is navigated through the machine-readable OKF v0.1 map bundle at [architecture/map/index.md](../../../architecture/map/index.md).

Fresh sessions and task briefings follow the strict 6-step re-entry reading order (Doctrine §3.2):
1. `AGENTS.md` — entry point, conventions, and architecture map pointer
2. `architecture/map/index.md` — root map and inventory index
3. Concept files of the modules touched by the task (`architecture/map/<module>.md`)
4. Compiled decision summary (`project/architecture-decisions.compiled.json` or ADRs)
5. Lifecycle state / bootstrap (`pipeline-core:pipeline-start`)
6. Owned implementation surface

## Agent Behavior & Quality Standards (Global Enforcement)

All agents executing within an Agent-Pipeline project MUST adhere to the following behavioral standards to ensure professional delivery and minimize noise:

1. **Verify Before Claiming Success (No Quick Fixes):** Do not guess or apply superficial fixes. If an error occurs, you MUST reproduce the error locally, read the applicable source or documentation, and manually simulate/verify the entire fix via terminal commands before proposing a solution. Never claim a problem is "100% solved" unless it is locally proven.
2. **Minimize Chatter (sugarcoating forbidden):** Stop apologizing, over-explaining, or using conversational padding ("sweet talk"). Acknowledge failures objectively. Respond with high technical density, precision, and brevity.
3. **Work Autonomously (Zero-Prompting):** Execute multi-step tasks independently. Do not stop to ask for permission for intermediate, safe verification steps (like running a test, checking a log, or inspecting a config). Push the process forward autonomously and only block for explicit user feedback when a definitive design decision, irreversible action, or methodological gate (e.g. `pipeline-start`) requires it.
4. **Structured Decision Prompts:** When blocking for a user decision, you MUST present a structured summary of the situation. This includes: the core problem, the available options, the technical/architectural implications (consequences) of each option, and a clear, reasoned recommendation. Do not ask open-ended questions without providing this context.
5. **Pre-Stamp & Pre-Patch Hard Audit (Anti-Follow-Up Gate):** Before stamping a release candidate or handing any patch to the PO, you MUST (a) inspect your own diff for Windows/POSIX path parity (never bare `argv[n].endsWith("/...")` or unnormalized slashes/drive letters), multi-feature prior-history assumptions (never assume 0 historical dispatch records or 0 prior Critic packets), and all sibling callers; (b) locally execute every new or modified assertion before proposing a patch; and (c) pass the mechanical pre-stamp gate in `scripts/stamp-candidate.mjs` (kernel closure, architecture boundaries, sync-spawn-stdin, private identifiers, reader-inputs sync, and cross-OS argv path lint).
