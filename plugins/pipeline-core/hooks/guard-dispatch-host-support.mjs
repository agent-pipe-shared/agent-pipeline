// SPDX-License-Identifier: SUL-1.0
// Guard module "guard-dispatch-host-support" (layer 0), split out of guard-dispatch.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { hardenWindowsPrivateDirectory } from "../lib/windows-private-state.mjs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dispatchFindings, fanoutDispatchFindings, isShippedPipelineAgentType, parseDispatchSlice } from "../lib/dispatch-policy.mjs";
import { appendEvent, liveSlices } from "../lib/fanout-ledger.mjs";
import { CANCEL_CLASS_HELP, CANCEL_CLASSES, loadSliceQueue, normalizeScope, readyAndLive, scopesOverlap } from "../lib/slice-queue.mjs";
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
  const agyResearchNote = transport === "antigravity" && type === "research"
    ? "; for reader-review and read-only reviews on Antigravity, dispatch the shipped read-only role readiness-reviewer via antigravity-native-dispatch-prepare.mjs (never runner-native research)"
    : "";
  return { code: "DISPATCH-WRITE-CARRIER-REQUIRED", message: `a write-capable dispatch requires a pipeline-core Goldfish or Critic carrier; ${type === "" ? "no agent type was named" : `${JSON.stringify(type)} is not a shipped Pipeline role, and a runner-native type carries no read-only guarantee`}; repair: for a read-only review dispatch a shipped read-only role (pipeline-core:critic, readiness-reviewer, plan-verifier or consult-advisor (pipeline-core:critic-high-risk for a batch that touches a critical zone of the signed Spec), or browser-verifier for the browser check of the built product; on Antigravity prepare the call first, references/antigravity-native-dispatch.md; for read-only research a direct Explore call, or the direct web-fetch agent type to read one documentation page, each with the tool-layer \`model\` parameter), for implementation a shipped pipeline-core:goldfish-* role (on Antigravity the bare goldfish-implementor, goldfish-mechanic or goldfish-deep: the host refuses a colon in an agent name), and dispatch its generated or required role briefing; the Antigravity prepare command is \`node <plugin-root>/scripts/antigravity-native-dispatch-prepare.mjs prepare --root <repo> --request <file>\`; on Codex run \`node <plugin-root>/scripts/codex-native-dispatch-prepare.mjs prepare --root <repo> --briefing scratch/<briefing>.md\` first, then spawn_agent with the arguments it prints (G20-63)${agyResearchNote}` };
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

// ---------------------------------------------------------------------------------------------
// C71 Z S5: the fan-out observation moved here verbatim from guard-dispatch.mjs (the line bound of the hook file); the hook re-exports it.
// FANOUT slice S7: the dispatch-time slice-scope check (design:
// specs/sprint-alfred-epic/design/fanout-enforcement-design.md 3.4), SHADOW by default.
//
// Strictly additive. It runs only after every existing check admitted the packet, it is inactive
// unless `PIPELINE_FANOUT_CONFIG` carries a `queuePath` and a mode other than `off`, and it blocks
// ONLY in mode `enforce`, on ANY of its findings (FANOUT-NO-SLICE, -SLICE-NOT-READY, -DEP-BLOCKED,
// -SCOPE-NOT-CONTAINED, -SCOPE-UNDECLARED, -SCOPE-OVERLAP). Every fault inside it (config, queue,
// ledger, git) fails open to an inactive plan: a broken fan-out check must not stop a dispatch.
// A fault in the derived slice status alone (`readyAndLive`) leaves `sliceStatus` undefined, so the
// state/dependency checks fall back to the declared queue state and the live set.
//
// Config, cwd and common-dir resolution mirror stop-fanout.mjs (which does not export its
// resolvers), so the Stop adapter and this hook read the same queue and the same session ledger.
//
// RECORDING CHANNEL. A dispatch-time finding is appended as a `stop-eval` event whose `reason` is
// the FANOUT-* code, never as a `block` event: the governor's anti-loop counters read `launch` and
// `block` events only (lib/fanout-governor.mjs), and a dispatch refusal must not feed the Stop
// hook's own block budget. `ready` is 0 (nothing is evaluated for readiness here) and `target` is
// the configured target when it is a valid count, else 0 (not evaluated at dispatch time).
//
// LAUNCH. A `launch` event is appended for every dispatch that names a queue slice, but only at
// process exit with code 0 (see the call site), so a dispatch that any later existing check
// refused never occupies a slot.
const FANOUT_MODES = ["off", "shadow", "advisory", "enforce"];

const FANOUT_SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;

const FANOUT_TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:+@-]{0,127}$/u;

const FANOUT_MODEL = /\b(?:claude|gpt|o[0-9]|gemini|sonnet|opus|haiku|fable|codex)[-a-z0-9.]*/i;

const FANOUT_MAX_RECORD_BYTES = 1024 * 1024;

const FANOUT_GLOB = /[*?[\]{}]/u;

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

const fanoutToken = (value) => (typeof value === "string" && FANOUT_TOKEN.test(value) && !/^[A-Za-z]:/u.test(value) && !value.includes("..") ? value : "unknown");

const inactiveFanoutPlan = () => ({ active: false, mode: "off", findings: [], block: false, findingEvents: [], launchEvents: [] });

function fanoutModelOf(prompt) {
  const text = typeof prompt === "string" ? prompt : "";
  const line = /^.*\bModel\/effort\b.*$/imu.exec(text)?.[0] ?? "";
  return fanoutToken(FANOUT_MODEL.exec(line)?.[0] ?? FANOUT_MODEL.exec(text)?.[0]);
}

/**
 * Dispatch records of the queue's slices, in the shape `readyAndLive` consumes. Mirrors
 * `readRecords` in stop-fanout.mjs (which does not export it). `sliceIds` must already be safe ids.
 * Unreadable, oversized or mismatching records are skipped.
 */
function readFanoutRecords(evidenceDir, sliceIds) {
  const records = [];
  for (const id of sliceIds) {
    try {
      const path = join(evidenceDir, `dispatch-record-${id}.json`);
      const info = statSync(path);
      if (!info.isFile() || info.size > FANOUT_MAX_RECORD_BYTES) continue;
      const parsed = JSON.parse(readFileSync(path, "utf8"));
      if (!isPlainObject(parsed) || parsed.taskId !== id || typeof parsed.outcome !== "string") continue;
      records.push({ taskId: parsed.taskId, outcome: parsed.outcome, outcomeClassification: parsed.outcomeClassification, mtimeMs: Math.round(info.mtimeMs) });
    } catch { /* no usable record for this slice */ }
  }
  return records;
}

// Shape of ONE canonical scope alternative (the output of `normalizeScope`): its path segments, and
// whether it names a directory subtree (trailing `/`, trailing `/**`, the root `./`, or a name with no
// glob character and no extension: the same rule slice-queue.mjs compiles with) or a single file/pattern.
function fanoutScopeShape(canonical) {
  if (canonical === "./") return { segs: [], dir: true, literalFile: false };
  const segs = canonical.split("/").filter((segment) => segment !== "");
  let dir = canonical.endsWith("/");
  if (segs[segs.length - 1] === "**") {
    segs.pop();
    dir = true;
  }
  const last = segs[segs.length - 1] ?? "";
  if (!dir && !FANOUT_GLOB.test(last) && last.indexOf(".", 1) === -1) dir = true;
  return { segs, dir, literalFile: !dir && !FANOUT_GLOB.test(canonical) };
}

// Structural cover: does queued shape `q` contain every path of declared shape `d`? A queued file or
// pattern covers only an identical one; a queued directory covers any shape whose leading segments it
// matches one-for-one (a queued `*` segment covers any single, non-`**` segment). Anything else is "no".
function fanoutShapeCovers(q, d) {
  if (!q.dir) return !d.dir && q.segs.length === d.segs.length && q.segs.every((seg, index) => seg === d.segs[index]);
  if (q.segs.length > d.segs.length) return false;
  if (!d.dir && q.segs.length === d.segs.length) return false; // a file is never the directory itself
  return q.segs.every((seg, index) => seg === d.segs[index] || (seg === "*" && d.segs[index] !== "**"));
}

/**
 * Is every declared scope path inside the queue entry's `writeScope`? Both sides go through
 * `normalizeScope`; a scope it cannot normalise (escape, drive letter, empty, ...) is NOT contained,
 * and so is an empty list on either side. A queued directory contains what lies under it (exact
 * match, `./` prefix, directory prefix, `/**` suffix); a declared literal file is also judged against
 * glob entries by `scopesOverlap` (a single file overlaps a pattern exactly when the pattern matches
 * it). A declared directory or glob that no queued entry structurally covers is NOT contained: this
 * errs towards refusing what it cannot judge. Never throws.
 */
export function scopeWithin(declared, queued) {
  try {
    const declaredList = Array.isArray(declared) ? declared : [];
    const queuedList = Array.isArray(queued) ? queued : [];
    if (declaredList.length === 0 || queuedList.length === 0) return false;
    const queuedCanonical = [];
    for (const raw of queuedList) {
      const normalized = normalizeScope(raw);
      if (!normalized.ok) return false;
      queuedCanonical.push(...normalized.alternatives);
    }
    const queuedShapes = queuedCanonical.map(fanoutScopeShape);
    for (const raw of declaredList) {
      const normalized = normalizeScope(raw);
      if (!normalized.ok) return false;
      for (const alternative of normalized.alternatives) {
        const shape = fanoutScopeShape(alternative);
        const inside = queuedShapes.some((queuedShape) => fanoutShapeCovers(queuedShape, shape))
          || (shape.literalFile && scopesOverlap([alternative], queuedCanonical));
        if (!inside) return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Plans the fan-out recording and the (enforce-only) block for ONE hook call. Never throws.
 * `entries` is `[{ dispatch: { subagentType, prompt, transport }, role }]` (role from
 * `dispatchFindings`). A call carrying several dispatches is evaluated pairwise: entry N sees the
 * ledger's live slices plus the slices named by entries 0..N-1 of the same call.
 * @returns {{active: boolean, mode: string, findings: object[], block: boolean,
 *   findingEvents: object[], launchEvents: object[], commonDir?: string, runner?: string, sessionId?: string}}
 */
export function observeFanoutDispatches({ input, entries, env = process.env, cwd: callerCwd = process.cwd(), now } = {}) {
  try {
    const raw = env?.PIPELINE_FANOUT_CONFIG;
    if (typeof raw !== "string" || raw === "") return inactiveFanoutPlan();
    const config = JSON.parse(raw);
    if (!isPlainObject(config) || typeof config.queuePath !== "string" || config.queuePath === "") return inactiveFanoutPlan();
    const mode = FANOUT_MODES.includes(config.mode) ? config.mode : "shadow";
    if (mode === "off") return inactiveFanoutPlan();
    const sessionId = input?.session_id;
    if (typeof sessionId !== "string" || sessionId === "" || !Array.isArray(entries) || entries.length === 0) return inactiveFanoutPlan();

    const cwd = typeof input.cwd === "string" && isAbsolute(input.cwd) ? input.cwd : (env.CLAUDE_PROJECT_DIR || callerCwd);
    let commonDir;
    if (config.commonDir !== undefined) {
      if (typeof config.commonDir !== "string" || !isAbsolute(config.commonDir)) throw new Error("commonDir");
      commonDir = config.commonDir;
    } else {
      commonDir = resolveGitCommonDir(cwd);
      if (typeof commonDir !== "string" || !isAbsolute(commonDir)) throw new Error("commonDir");
    }
    const transport = entries[0]?.dispatch?.transport;
    const runner = transport === "codex" ? "codex" : transport === "antigravity" ? "antigravity" : "claude";

    const queueOptions = isPlainObject(config.queueOptions) ? config.queueOptions : {};
    const loaded = loadSliceQueue(resolve(cwd, config.queuePath), queueOptions);
    if (loaded.status !== "valid" || !Array.isArray(loaded.queue?.slices)) return inactiveFanoutPlan();
    const sliceIds = loaded.queue.slices.map((slice) => slice?.id).filter((id) => typeof id === "string" && FANOUT_SAFE_ID.test(id));
    const evidenceDir = join(cwd, "evidence");
    const ledgerEntries = liveSlices({ commonDir, runner, sessionId, evidenceDir, sliceIds, now });
    const ledgerLive = ledgerEntries.map((entry) => entry.sliceId);
    // Derived status per slice (done / cancelled / held / live / blocked-with-reasons / ready). Any fault
    // here leaves `sliceStatus` undefined: the checks that need it are skipped, the rest still run.
    let sliceStatus;
    try {
      const derived = readyAndLive({ queue: loaded.raw, records: readFanoutRecords(evidenceDir, sliceIds), live: ledgerEntries, now: now ?? Date.now() }, queueOptions);
      if (derived?.valid === true && Array.isArray(derived.slices)) {
        sliceStatus = Object.fromEntries(derived.slices.map((slice) => [slice.id, { status: slice.status, reasons: slice.reasons }]));
      }
    } catch {
      sliceStatus = undefined;
    }
    const target = Number.isSafeInteger(config.target) && config.target >= 0 && config.target <= 1_000_000 ? config.target : 0;

    const findings = [];
    const findingEvents = [];
    const launchEvents = [];
    const inCall = [];
    entries.forEach((entry, index) => {
      const dispatch = entry?.dispatch;
      if (!isPlainObject(dispatch)) return;
      const liveSliceIds = [...new Set([...ledgerLive, ...inCall])];
      const result = fanoutDispatchFindings({
        role: entry.role, prompt: dispatch.prompt, queue: loaded.queue, liveSliceIds, overlaps: scopesOverlap, contains: scopeWithin, sliceStatus, mode,
      });
      for (const finding of result.findings) {
        findings.push({ ...finding, index });
        findingEvents.push({
          type: "stop-eval",
          live: liveSliceIds.length,
          target,
          ready: 0,
          decision: mode === "enforce" ? "block" : "allow",
          reason: finding.code,
          mode,
        });
      }
      if (result.sliceId === null) return;
      inCall.push(result.sliceId);
      const slice = loaded.queue.slices.find((candidate) => candidate?.id === result.sliceId);
      launchEvents.push({
        type: "launch",
        sliceId: result.sliceId,
        agentType: fanoutToken(dispatch.subagentType),
        model: fanoutModelOf(dispatch.prompt),
        writeScopeHash: createHash("sha256").update(JSON.stringify([...result.writeScope].sort())).digest("hex"),
        commitMode: slice?.commitMode,
      });
    });
    return {
      active: true,
      mode,
      findings,
      block: mode === "enforce" && findings.length > 0,
      findingEvents,
      launchEvents,
      commonDir,
      runner,
      sessionId,
    };
  } catch {
    return inactiveFanoutPlan();
  }
}

/** Appends each event on its own; one that cannot be written never stops a dispatch. Returns the count written. */
export function recordFanoutEvents(plan, events, now) {
  let recorded = 0;
  for (const event of Array.isArray(events) ? events : []) {
    try {
      appendEvent(plan.commonDir, plan.runner, plan.sessionId, event, { now });
      recorded += 1;
    } catch { /* a ledger that cannot be written never blocks a dispatch */ }
  }
  return recorded;
}
