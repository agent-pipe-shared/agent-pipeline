// SPDX-License-Identifier: SUL-1.0
// Guard module "guard-dispatch-host-support" (layer 0), split out of guard-dispatch.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { hardenWindowsPrivateDirectory } from "../lib/windows-private-state.mjs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { dispatchFindings, isShippedPipelineAgentType, parseDispatchSlice } from "../lib/dispatch-policy.mjs";
import { CANCEL_CLASS_HELP, CANCEL_CLASSES } from "../lib/slice-queue.mjs";
import { DISPATCH_ADMISSION_BRIEFING_RUNNERS, parseNativeGoldfishBriefing } from "../lib/native-goldfish-host-return.mjs";
import { resolveGitCommonDir } from "./guard-dispatch-budget.mjs";
import { BRIEFING_ROUTE_ID, briefingRoutePath, briefingSha256 } from "../lib/guard-dispatch-core.mjs";

// D177: the admission deadline measures from the start of this PROCESS, not from module evaluation: the imports above are hoisted and
// run first, and on Windows loading them is part of the time the host's hook timeout counts. performance.timeOrigin is the epoch
// millisecond at which the process started.
export const HOOK_ENTRY_MS = Math.round(performance.timeOrigin);

// G20-48: the runner-neutral admission parses an Antigravity binding too; the host-commit paths keep the claude/codex default.
export const parseAdmissionBriefing = (prompt) => parseNativeGoldfishBriefing(prompt, { runners: DISPATCH_ADMISSION_BRIEFING_RUNNERS });

/**
 * C71-I (ADR-0127 Decision 1): starts one run of scripts/dispatch-record-liveness.mjs without waiting for it, so the hook can start both of its
 * read-only checks (second writer, write-scope overlap) at once and pay one process start and module load instead of two in a row. `done` settles with
 * what the blocking spawn used to return, `{ status, stderr }` (`status` null when the child could not start, was killed or timed out); `kill()` ends a run
 * whose result is no longer needed. `input` is the child's stdin text, or undefined for none.
 */
export function startLivenessCheck(script, args, { input, timeoutMs = 30000 } = {}) {
  let child = null, settle;
  const done = new Promise((resolveDone) => { settle = resolveDone; });
  let stderr = "", finished = false;
  const finish = (status) => { if (!finished) { finished = true; settle({ status, stderr }); } };
  try {
    child = spawn(process.execPath, [script, ...args], { stdio: [input === undefined ? "ignore" : "pipe", "ignore", "pipe"], timeout: timeoutMs });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.once("error", () => finish(null));
    child.once("close", (code) => finish(code));
    if (input !== undefined) { child.stdin.on("error", () => {}); child.stdin.end(input); }
  } catch { finish(null); }
  return { done, kill: () => { try { child?.kill(); } catch { /* already gone */ } } };
}

/**
 * C71-I2: what the hook writes when the ONE liveness process (both checks) ended without printing and neither with exit 0 nor with 2 (it could not
 * start, was killed, timed out or crashed): the two advisories that each of the two processes printed in that case (same texts, same order). Both checks
 * fail open, as when they ran as two processes.
 */
export const LIVENESS_UNJUDGED_TEXT = "WARNING (guard-dispatch): GUARD-DISPATCH-SECOND-WRITER-UNJUDGED: the second-writer check could not run; this dispatch is admitted without it (ALF-K39, D110).\n"
  + "WARNING (guard-dispatch): GUARD-DISPATCH-SCOPE-UNJUDGED: the write-scope overlap check could not run; this call is admitted without it.\n";

// W7 A: the template markers a shipped Goldfish or Critic briefing carries (templates/prompts/goldfish-task.md, critic-review.md).
const GOLDFISH_SHAPE_MARKERS = ["### 1. Goal", "### 2. Context files", "### 3. DoD checks", "### 4. Forbidden", "### 5. Stop conditions", "### 6. Dispatch metadata"];

const CRITIC_SHAPE_MARKERS = ["Fail-closed reference boundary", "## Phase A", "## Phase B"];

export function promptTemplateShapeWarning({ subagentType, prompt } = {}) {
  if (typeof subagentType !== "string" || typeof prompt !== "string" || !subagentType.startsWith("pipeline-core:")) return "";
  const bare = subagentType.slice("pipeline-core:".length);
  const goldfish = bare.startsWith("goldfish-");
  if (!goldfish && bare !== "critic" && bare !== "critic-high-risk") return "";
  const missing = (goldfish ? GOLDFISH_SHAPE_MARKERS : CRITIC_SHAPE_MARKERS).filter((marker) => !prompt.includes(marker));
  if (missing.length === 0) return "";
  const template = goldfish ? "templates/prompts/goldfish-task.md" : "templates/prompts/critic-review.md";
  return `WARNING (guard-dispatch): GUARD-DISPATCH-PROMPT-NOT-TEMPLATE-SHAPED: the ${subagentType} prompt lacks ${missing.length} template marker(s) (${missing.join("; ")}); build it by filling ${template}, not freehand. This warning does not stop this dispatch by itself; later checks still can.\n`;
}

// W7 B: per-session memory of refused dispatches, under <git common dir>/agent-pipeline/refused-dispatch-retry/<sha(session)>/<sha(type NUL prompt)>.json.
export const REFUSED_RETRY_POINTER = "backlog/items/2026-10-05-elephant-main-context-spent-on-wake-ups-and-inline-reads.md";

export const sha256Hex = (value) => createHash("sha256").update(value).digest("hex");

// Returns true when this exact dispatch was already refused in this session; otherwise records it. Fails open (false) with no session id or common dir.
export function refusedDispatchRetrySeen({ sessionId, dispatch, rootDir } = {}) {
  if (typeof sessionId !== "string" || sessionId === "" || typeof dispatch?.prompt !== "string") return false;
  try {
    const commonDir = resolveGitCommonDir(rootDir);
    if (typeof commonDir !== "string" || commonDir === "") return false;
    const privateRoot = join(commonDir, "agent-pipeline");
    if (!existsSync(privateRoot)) {
      mkdirSync(privateRoot, { mode: 0o700 });
      if (process.platform === "win32" && hardenWindowsPrivateDirectory(privateRoot).status !== "secure") return false;
    }
    const dir = join(privateRoot, "refused-dispatch-retry", sha256Hex(sessionId));
    const file = join(dir, `${sha256Hex(`${dispatch.subagentType}\0${dispatch.prompt}`)}.json`);
    try { statSync(file); return true; } catch { /* first refusal */ }
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify({ schema: "pipeline.refused-dispatch-retry.v1", subagentType: dispatch.subagentType }));
    return false;
  } catch { return false; }
}

const SLICE_QUEUE_SCRIPT = fileURLToPath(new URL("../scripts/slice-queue.mjs", import.meta.url));

export const BRIEFING_GENERATOR_SCRIPT = fileURLToPath(new URL("../scripts/dispatch-briefing.mjs", import.meta.url));

// D52 (2): a session-authority refusal without a repair of its own names the general repair, which reports the cause and the exact command that clears it.
export const sessionAuthorityRepair = (code, root) => typeof code === "string" && code.startsWith("SDC-")
  ? `node ${fileURLToPath(new URL("../scripts/session-authority-repair.mjs", import.meta.url))} inspect --root ${root} names the cause and the command that clears it. When no Goldfish runs (an agent step, no human needed): node ${fileURLToPath(new URL("../scripts/routine-repair.mjs", import.meta.url))} run heal --no-goldfish-running --root ${root} --reason "<why>" (the registry is retained aside, nothing is deleted)`
  : null;

// D75: the warning for a queue row a refused dispatch prepared and could not roll back. The release it names is a cancel,
// and a cancel now carries its class, so the text gives the argument and one teaching line per class (exported for its test).
export function queueRowKeptWarning({ sliceId, code } = {}) {
  const classes = CANCEL_CLASSES.map((name) => `${name} = ${CANCEL_CLASS_HELP[name]}`).join("; ");
  return `WARNING (guard-dispatch): the queue row this refused dispatch prepared for ${sliceId} is kept (${code}); if it is not dispatched again, release it with: node ${SLICE_QUEUE_SCRIPT} cancel ${sliceId} --started --reason "<why>" --class <${CANCEL_CLASSES.join("|")}>. Pick the class that says why it ends: ${classes}.\n`;
}

// Recover `{ agentType: '...', prompt: `...` }`-shaped dispatches embedded in a Workflow
// script body. Regex-based, not a JS parser: it only claims the statically-obvious case.
// Exported so another module (a Workflow-dispatch preflight, a test) can recover the same
// embedded dispatches without importing this file for its side effects -- see the
// `isDirectInvocation` gate below, which is what makes that safe.
export function extractWorkflowDispatches(script) {
  const found = [];
  const agentTypeRe = /agentType\s*:\s*(['"])((?:(?!\1)[\s\S])*?)\1/g;
  let m;
  while ((m = agentTypeRe.exec(script)) !== null) {
    const agentType = m[2];
    const windowEnd = Math.min(script.length, agentTypeRe.lastIndex + 4000);
    const window = script.slice(agentTypeRe.lastIndex, windowEnd);
    const promptOpen = /prompt\s*:\s*([`'"])/.exec(window);
    if (!promptOpen) continue; // no prompt field nearby -> not a dispatch call, skip
    const quote = promptOpen[1];
    let i = promptOpen.index + promptOpen[0].length;
    let body = null;
    while (i < window.length) {
      if (window[i] === "\\") { i += 2; continue; }
      if (window[i] === quote) { body = window.slice(promptOpen.index + promptOpen[0].length, i); break; }
      i += 1;
    }
    if (body === null) continue; // unterminated within window -> cannot resolve, fail open
    if (body.includes("${")) continue; // built dynamically -> not statically verifiable, fail open
    found.push({ subagentType: agentType, prompt: body });
  }
  return found;
}

// ALF-K35 (PO decision 2026-10-22): the calls `extractWorkflowDispatches` skips by design are not silent for a Goldfish.
// Scans the same `agentType` anchors with the same window and reports every call whose role is Goldfish (the predicate
// `requiresGovernedItemAdmission` uses) and whose prompt cannot be resolved statically: a `${` interpolation, a value that
// is not a string literal (an identifier or expression), or a literal that does not terminate. Advisory only: the caller
// admits the call and records nothing for it. Critic and other roles are out of scope of V-10.
export function findUnresolvedWorkflowGoldfishPrompts(script) {
  const unresolved = [];
  const agentTypeRe = /agentType\s*:\s*(['"])((?:(?!\1)[\s\S])*?)\1/g;
  let m;
  while ((m = agentTypeRe.exec(script)) !== null) {
    const agentType = m[2];
    if (!requiresGovernedItemAdmission(dispatchFindings({ subagentType: agentType, prompt: "", transport: "workflow" }))) continue;
    const window = script.slice(agentTypeRe.lastIndex, Math.min(script.length, agentTypeRe.lastIndex + 4000));
    const key = /\bprompt\s*(:\s*|(?=[,}]))/.exec(window);
    if (!key) continue; // no prompt field nearby -> not a dispatch call
    const open = /^([`'"])/.exec(window.slice(key.index + key[0].length));
    if (!key[1] || !open) { unresolved.push({ agentType, cause: "its prompt is not a string literal (an identifier or expression)" }); continue; }
    const start = key.index + key[0].length + 1;
    let i = start;
    let body = null;
    while (i < window.length) {
      if (window[i] === "\\") { i += 2; continue; }
      if (window[i] === open[1]) { body = window.slice(start, i); break; }
      i += 1;
    }
    if (body === null) unresolved.push({ agentType, cause: "its prompt literal does not terminate within the scanned window" });
    else if (body.includes("${")) unresolved.push({ agentType, cause: "its prompt contains a ${...} interpolation" });
  }
  return unresolved;
}

export function workflowPromptUnresolvedNotice(unresolved) {
  const causes = [...new Set(unresolved.map(({ cause }) => cause))].join("; ");
  return `WARNING (guard-dispatch): GUARD-DISPATCH-WORKFLOW-PROMPT-UNRESOLVED: ${unresolved.length} Goldfish agent() call(s) in this Workflow script cannot be resolved statically (${causes}). The call is admitted, and no route record was written for this call, so the V-10 briefing-route binding does not apply to it. Repair: write the prompt as a static string literal (no \${...}, no variable) built from templates/prompts/goldfish-task.md, as plugins/pipeline-core/skills/pipeline-start/references/workflow-dispatch.md describes.\n`;
}

// Recover `{ TypeName: '...', Prompt: '...' }`-shaped entries from the Antigravity runner's
// native `invoke_subagent` payload: `toolInput.Subagents` is an array, one entry per dispatched
// subagent. An entry with no string `TypeName` carries nothing to check against a role template
// and is skipped, not guessed at -- same fail-open posture as the rest of this file.
//
// Exported (NVA-B-SLICINGRUNNER-1) so a second consumer -- guard-slicing.mjs's Antigravity
// fan-out recognizer -- can recover the same entries without a second, locally written copy of
// this parsing logic. Same one-word enabling change, same shape, as `extractWorkflowDispatches`
// above (adc165bb): the top-level hook body stays gated behind `isDirectInvocation` below, so
// importing this module for the export alone still does not execute it.
export function extractAntigravityDispatches(subagents) {
  const found = [];
  for (const entry of subagents) {
    if (!entry || typeof entry !== "object") continue;
    const subagentType = typeof entry.TypeName === "string" ? entry.TypeName : "";
    const prompt = typeof entry.Prompt === "string" ? entry.Prompt : "";
    if (subagentType === "") continue;
    found.push({ subagentType, prompt });
  }
  return found;
}

// ---------------------------------------------------------------------------------------------
// A caller's prompt cannot turn a writable Goldfish capability into read-only.
export function requiresGovernedItemAdmission(policy) {
  return policy?.role === "goldfish";
}

// Capability comes from the selected carrier, never from a prompt's claim to be read-only.
// A shipped read-only Pipeline role can arrive bare (Antigravity TypeName) or namespaced.
// Runner-native explorers have separate, transport-specific names; general workers can write.
export function writeCapableCarrierAdmission({ subagentType, transport = "direct" } = {}) {
  const type = typeof subagentType === "string" ? subagentType : "";
  const bareType = type.startsWith("pipeline-core:") ? type.slice("pipeline-core:".length) : type;
  if (isShippedPipelineAgentType(type) && ["browser-verifier", "consult-advisor", "critic", "critic-high-risk", "plan-verifier", "readiness-reviewer"].includes(bareType)) return null;
  if (transport === "codex" && type === "explorer") return null;
  if (transport === "direct" && type === "Explore") return null;
  // C67 T35 (AC-175): the Claude `web-fetch` agent type carries only the WebFetch tool (no write, no shell), so, like a direct `Explore`, it is an
  // admitted read-only carrier. Exact spelling, direct transport only; its model is judged by the `read` duty in lib/dispatch-model-enforcement.mjs
  // (a named model is required, any configured selector is admitted). Everything else not named here keeps this refusal.
  if (transport === "direct" && type === "web-fetch") return null;
  if (["pipeline-core:goldfish-deep", "pipeline-core:goldfish-implementor", "pipeline-core:goldfish-mechanic"].includes(type)) return null;
  // C20 G20-47 (live Antigravity greenfield 2026-11-07): the Antigravity host refuses an agent name with a colon ("must start
  // with a letter or digit and contain only letters, digits, '_', '-', and '.'"), so a native Goldfish can only be named bare.
  // Refusing the bare name here left no runnable name at all. On that transport only, the bare shipped Goldfish names are
  // the Pipeline carriers (lib/agy-native-goldfish.mjs already treats both spellings alike); Claude and Codex keep the
  // namespaced form, where a bare name could be a project's own agent.
  if (transport === "antigravity" && ["goldfish-deep", "goldfish-implementor", "goldfish-mechanic", "image-generator"].includes(type)) return null;
  return { code: "DISPATCH-WRITE-CARRIER-REQUIRED", message: `a write-capable dispatch requires a pipeline-core Goldfish or Critic carrier; ${type === "" ? "no agent type was named" : `${JSON.stringify(type)} is not a shipped Pipeline role, and a runner-native type carries no read-only guarantee`}; repair: for a read-only review dispatch a shipped read-only role (pipeline-core:critic, readiness-reviewer, plan-verifier or consult-advisor (pipeline-core:critic-high-risk for a batch that touches a critical zone of the signed Spec), or browser-verifier for the browser check of the built product; on Antigravity prepare the call first, references/antigravity-native-dispatch.md; for read-only research a direct Explore call, or the direct web-fetch agent type to read one documentation page, each with the tool-layer \`model\` parameter), for implementation a shipped pipeline-core:goldfish-* role (on Antigravity the bare goldfish-implementor, goldfish-mechanic or goldfish-deep: the host refuses a colon in an agent name), and dispatch its generated or required role briefing; the Antigravity prepare command is \`node <plugin-root>/scripts/antigravity-native-dispatch-prepare.mjs prepare --root <repo> --request <file>\`; on Codex run \`node <plugin-root>/scripts/codex-native-dispatch-prepare.mjs prepare --root <repo> --briefing scratch/<briefing>.md\` first, then spawn_agent with the arguments it prints (G20-63)` };
}

export function briefingRouteRefusal(route) {
  return route.status === "mismatch"
    ? [
        `BLOCKED (guard-dispatch, plugin pipeline-core): DISPATCH-BRIEFING-DIGEST-MISMATCH: the briefing inline in this dispatch is not the briefing its route names (slice ${route.sliceId}).`,
        `  expected: ${route.expected}`,
        `  observed: ${route.observed}`,
        `  route record: ${route.path}`,
        "The digest binds the text actually sent (CRLF normalised to LF; only a lost final newline is tolerated). Dispatch the briefing the route names, or issue a new route record for the briefing you intend to send.",
        "",
      ].join("\n")
    : [
        `BLOCKED (guard-dispatch, plugin pipeline-core): DISPATCH-BRIEFING-ROUTE-INVALID: ${route.reason} (${route.path}).`,
        "A route record that exists but cannot be verified is not treated as \"no route\". Repair or remove it, then dispatch again.",
        "",
      ].join("\n");
}

// ---------------------------------------------------------------------------------------------
// Admission recording (ALF-C-V10-WIRE3, AC-127; PO decision 2026-10-17: latest admission wins). The guard is the one
// admission point every transport passes through, so it records the route digest of each Goldfish briefing it admits,
// with `origin: "admission"`. Rules:
//   - a record WITHOUT origin was written by a route producer (role-dispatch-preflight); it stays authoritative, so a
//     tampered briefing after a preflight record is refused DISPATCH-BRIEFING-DIGEST-MISMATCH;
//   - a record WITH origin "admission" is superseded by a later admitted Goldfish briefing of the same slice (the
//     latest admission wins); only a dispatch that is itself recorded may supersede it;
//   - two different briefings of one slice in ONE call are refused DISPATCH-BRIEFING-DIGEST-MISMATCH;
//   - a refused briefing writes no record: the plan runs in the early route check, the writes happen last.
export const shownRoutePath = (sliceId) => `evidence/dispatch-route-${sliceId}.json`;

/** The per-slice digest plan of ONE call: a second, different digest for the same slice is a typed mismatch. Never writes. */
export function planAdmittedBriefingRoutes({ dispatches } = {}) {
  try {
    const bySlice = new Map();
    for (const dispatch of Array.isArray(dispatches) ? dispatches : []) {
      const prompt = dispatch?.prompt;
      if (typeof prompt !== "string") continue;
      const sliceId = parseDispatchSlice(prompt).sliceId;
      if (typeof sliceId !== "string" || !BRIEFING_ROUTE_ID.test(sliceId)) continue; // names no single, safe slice: nothing is bound
      const digest = briefingSha256(prompt);
      const seen = bySlice.get(sliceId);
      if (seen === undefined) bySlice.set(sliceId, { sliceId, digest, prompt });
      else if (seen.digest !== digest) {
        return { ok: false, route: { status: "mismatch", sliceId, path: shownRoutePath(sliceId), expected: seen.digest, observed: digest } };
      }
    }
    return { ok: true, plan: [...bySlice.values()] };
  } catch {
    return { ok: false, route: { status: "invalid", sliceId: null, path: "evidence/dispatch-route-*.json", reason: "the route plan itself faulted" } };
  }
}

/**
 * Write-ability precheck of the evidence target of every slice the call would record. It runs in the early route
 * check, before any admission effect, so a structurally unwritable target (the `evidence` entry is not a real
 * directory, or the record entry is not a regular file) refuses with nothing left behind. Never writes.
 * `{ ok: true }` or `{ ok: false, fault: { code, sliceId, path } }`.
 */
export function precheckAdmittedBriefingRouteTargets({ dispatches, root } = {}) {
  const planned = planAdmittedBriefingRoutes({ dispatches });
  if (!planned.ok) return { ok: true }; // a conflict is reported by the plan itself
  const lstatOrNull = (path) => {
    try { return lstatSync(path); } catch (error) { if (error?.code === "ENOENT") return null; throw error; }
  };
  for (const entry of planned.plan) {
    const path = shownRoutePath(entry.sliceId);
    try {
      const dir = lstatOrNull(join(root, "evidence"));
      if (dir !== null && !dir.isDirectory()) return { ok: false, fault: { code: "DBRR-EVIDENCE-DIR", sliceId: entry.sliceId, path: "evidence" } };
      const target = lstatOrNull(briefingRoutePath(root, entry.sliceId));
      if (target !== null && !target.isFile()) return { ok: false, fault: { code: "DBRR-TARGET", sliceId: entry.sliceId, path } };
    } catch {
      return { ok: false, fault: { code: "DBRR-WRITE", sliceId: entry.sliceId, path } };
    }
  }
  return { ok: true };
}

export function briefingRouteWriteFault(fault, { admitted }) {
  const head = `(guard-dispatch, plugin pipeline-core): DISPATCH-BRIEFING-ROUTE-UNWRITABLE: ${fault.code}: the admission record of slice ${fault.sliceId} cannot be written at ${fault.path}.`;
  return admitted
    ? `WARNING ${head} The dispatch is admitted without a route record; the slice stays unbound until the evidence path is fixed.\n`
    : `BLOCKED ${head} Make \`evidence\` a real directory and the record entry a regular file (or remove what blocks it), then dispatch again; nothing was admitted or persisted.\n`;
}
