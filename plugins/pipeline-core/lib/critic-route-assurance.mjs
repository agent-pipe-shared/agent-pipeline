// SPDX-License-Identifier: SUL-1.0
/**
 * C22 (CGF-03, CGF-20, AC-108): the assurance a Critic route will really deliver, stated BEFORE the dispatch. The Codex greenfield run learned that its
 * Critic was caller-authored (receipt: freshContext false, historyInherited true, `caller-authored-fallback`) only at the close, which then asked for a
 * PO acknowledgement nobody had planned for. This module reads the planned route and states, in the receipt's own vocabulary and never a stronger word,
 * what the finalized receipt will say and whether the close will need its own acknowledgement. Pure: no state, never throws; the one I/O is the route probe's read of
 * the host's sandbox preflight receipt (TF2, ADR-0123), through the existing launch decision and an injectable reader.
 *
 * It is a notice, not a gate. A route below the critical profile is not refused here: the one exception route that already exists for it is the PO
 * acknowledgement of exactly this packet at the close (`pipeline-state.mjs approve-critic-acknowledgement`, critic-acknowledgement.mjs), so the rule
 * never deadlocks, and the close gate (close-coordinator.mjs `assertCriticIndependenceForClose`) stays the one enforcing check.
 */
import { createHash } from "node:crypto";

import { decideCodexCriticLaunchRoute } from "./codex-critic-launch-route.mjs";

const RECEIPT_SOURCE = Object.freeze({ independence: "source-issued-origin", freshContext: true, historyInherited: false });
const RECEIPT_FALLBACK = Object.freeze({ independence: "caller-authored-fallback", freshContext: false, historyInherited: true });
const CRITICAL_TRIGGERS = Object.freeze(["T1", "T2"]);
const PACKET_ID = /^[a-f0-9]{32}$/u;

export const CRITIC_ROUTE_ASSURANCE_SCHEMA = "pipeline.critic-route-assurance.v1";
export const CRITIC_ROUTE_PROBE_SCHEMA = "pipeline.critic-route-probe.v1";
// Receipt reasons that show the host's sandbox will not run a Critic; a missing, unreadable or invalid-role input decides nothing.
const EVIDENCED_FALLBACK_REASONS = Object.freeze(["eligibility-insufficient", "terminal-code-not-ok", "receipt-schema-mismatch"]);
const isCriticalTrigger = (trigger) => CRITICAL_TRIGGERS.includes(trigger) || !["T1", "T2", "T3"].includes(trigger);
const routeLabel = (runner) => `${runner}:${RECEIPT_FALLBACK.independence}`;

/** The runner of the calling session from its own markers; `unknown` when none is present (the assurance then promises nothing). */
export function criticRunnerFromEnv(env) {
  const source = env !== null && typeof env === "object" ? env : {};
  if (source.CODEX_SESSION_ID !== undefined || source.CODEX_THREAD_ID !== undefined) return "codex";
  if (source.ANTIGRAVITY_AGENT !== undefined || source.AI_AGENT === "antigravity") return "antigravity";
  if (source.CLAUDECODE !== undefined || source.CLAUDE_CODE_SESSION_ID !== undefined) return "claude";
  return "unknown";
}

/** True when the session runs on Linux inside WSL (WSL_DISTRO_NAME or WSL_INTEROP set). Pure, no I/O. */
export function isWslEnv(env, platform = process.platform) {
  if (platform !== "linux") return false;
  const source = env !== null && typeof env === "object" ? env : {};
  return (typeof source.WSL_DISTRO_NAME === "string" && source.WSL_DISTRO_NAME.trim() !== "")
    || (typeof source.WSL_INTEROP === "string" && source.WSL_INTEROP.trim() !== "");
}

// What the finalized receipt will carry, from the planned route. Null where no route is decided yet: nothing stronger than the floor is promised.
function expectedReceipt(runner, launchRoute) {
  if (runner === "claude" || runner === "antigravity") return RECEIPT_SOURCE;
  if (runner !== "codex" || launchRoute === null || typeof launchRoute !== "object" || typeof launchRoute.agentType !== "string") return null;
  return launchRoute.sandboxed === true ? RECEIPT_SOURCE : RECEIPT_FALLBACK;
}

/**
 * @param {{ runner?: string, trigger?: string, rigor?: number|null, packetId?: string, launchRoute?: object|null, wsl?: boolean }} input `launchRoute` is the output of
 *   decideCodexCriticLaunchRoute (Codex only); `rigor` is the feature package's rigor when readable, else null; `wsl` marks a Linux WSL2 host.
 */
export function describeCriticRouteAssurance(input) {
  const { runner = "unknown", trigger = "T1", rigor = null, packetId = null, launchRoute = null, wsl = false, designFallbackAck = null } = input !== null && typeof input === "object" ? input : {};
  const wslDetected = wsl === true;
  const expected = expectedReceipt(runner, launchRoute);
  const critical = isCriticalTrigger(trigger);
  // The close rule (close-coordinator.mjs): a caller-authored round satisfies the close only at rigor 0 and low risk; the critical profile is the high-risk duty.
  const whenFallback = critical || (Number.isInteger(rigor) && rigor >= 1) ? true : rigor === 0 ? false : "unknown";
  // TF2 (ADR-0123): the one design signature may already carry the acknowledgement of exactly this planned fallback route; the close then accepts it.
  const covered = expected === RECEIPT_FALLBACK && designFallbackAck !== null && typeof designFallbackAck === "object" && designFallbackAck.route === routeLabel(runner);
  const required = covered ? false : expected === null ? (whenFallback === false ? false : "conditional") : expected === RECEIPT_FALLBACK ? whenFallback : false;
  const packet = typeof packetId === "string" && PACKET_ID.test(packetId) ? packetId : "<packet-id>";
  const command = `node \${PIPELINE_PLUGIN_ROOT}/scripts/pipeline-state.mjs approve-critic-acknowledgement --by <name> --critic-packet ${packet}`;
  const status = !critical ? "not-critical" : expected === null ? "conditional" : expected === RECEIPT_SOURCE ? "meets" : "below-required";
  const exception = covered ? Object.freeze({ route: "design-signature", command: null, note: "the acknowledgement the one design signature already carries for exactly this route; if the route observed at Critic time differs, the separate acknowledgement is asked again" })
    : status === "below-required" || status === "conditional"
      ? Object.freeze({ route: "po-acknowledgement", command, note: "a deliberate, recorded exception for exactly this packet and its candidate; never inferred, never generic" }) : null;
  const unknownRoute = expected === null
    ? (runner === "codex"
      ? (wslDetected
        ? "on WSL2, the Codex sandbox preflight often returns eligibility-insufficient (child-stdio-error); when codex-critic-launch-route.mjs returns agentType 'default', the round is recorded as the caller-authored fallback (instruction-only) and finalize takes --allow-caller-authored-fallback"
        : "the Codex launch route is decided at launch from this machine's sandbox receipt: a sandboxed role gives a source-issued round, the default route gives the caller-authored fallback")
      : "no Critic route is known for this runner")
    : null;
  const words = (value) => `${value.independence} (freshContext ${value.freshContext}, historyInherited ${value.historyInherited})`;
  const notice = [
    expected === null ? `No Critic assurance is promised yet: ${unknownRoute}; the floor is ${words(RECEIPT_FALLBACK)}.`
      : `The planned Critic route will be recorded as ${words(expected)}${expected === RECEIPT_FALLBACK ? ", protected by instruction only" : ""}.`,
    covered ? "The close needs no separate acknowledgement: the design signature already carries the PO acknowledgement of this fallback route."
      : required === true ? `The close will need the PO acknowledgement of this round (${critical ? "critical profile" : "rigor 1 or more"}): ${command}.`
        : required === "conditional" || required === "unknown" ? `If the round is recorded as the fallback, the close will need the PO acknowledgement of this round: ${command}.`
          : "The close needs no separate acknowledgement unless the round is finalized as the fallback.",
    status === "below-required" ? `This is below the critical profile; the acknowledgement ${covered ? "carried by the design signature" : "above"} is the deliberate exception.` : "",
  ].filter(Boolean).join(" ");
  return Object.freeze({
    schema: CRITIC_ROUTE_ASSURANCE_SCHEMA,
    runner: typeof runner === "string" ? runner : "unknown",
    plannedRoute: Object.freeze({ agentType: typeof launchRoute?.agentType === "string" ? launchRoute.agentType : null, sandboxed: typeof launchRoute?.sandboxed === "boolean" ? launchRoute.sandboxed : null }),
    expected,
    floor: RECEIPT_FALLBACK,
    profile: Object.freeze({ name: critical ? "critical" : "standard", status }),
    closeAcknowledgement: Object.freeze({ required, whenFallback, command, ...(covered ? { coveredByDesignSignature: true } : {}) }),
    exception,
    ...(wslDetected ? { wslDetected: true } : {}),
    notice,
  });
}

function routeProbeResult(runner, role, launchRoute, fallbackNeeded) {
  const body = { schema: CRITIC_ROUTE_PROBE_SCHEMA, runner, role, launchRoute, fallbackNeeded };
  // The digest binds the decision, never the receipt's machine-specific path.
  const probeSha256 = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  return Object.freeze({ ...body, expectedIndependence: fallbackNeeded === true ? RECEIPT_FALLBACK.independence : fallbackNeeded === false ? RECEIPT_SOURCE.independence : null,
    probeSha256, criticFallbackAck: fallbackNeeded === true ? Object.freeze({ route: routeLabel(runner), probeSha256 }) : null });
}

export const CRITIC_ROUTE_START_SCHEMA = "pipeline.critic-route-start-status.v1";
const CAUSE_TOKEN = /^[a-z0-9][a-z0-9-]{0,39}$/u;

/**
 * C68 D4 (X4, AC-142): the route result of the attempt made once at the start of a run, as one status line with the typed cause, so a route that cannot isolate
 * shows before implementation. A warning only: no acknowledgement, signature, digest or gate. `sandboxed` needs a readable receipt that shows a usable sandbox;
 * `fallback` is evidenced by a receipt that shows none (its own terminal code is the `detail`); everything undecided is `untested` and never reads as isolated;
 * `native` is a Claude or Antigravity run, which has no sandbox preflight. `detail` names why no receipt exists (the caller's typed cause). Pure; never throws.
 * @param {{ runner?: string, receiptPath?: string, readText?: (path: string) => string, detail?: string }} input
 */
export function criticRouteStartStatus(input) {
  const { runner: given, receiptPath, readText, detail: givenDetail } = input !== null && typeof input === "object" ? input : {};
  const runner = typeof given === "string" ? given : "unknown";
  const make = (status, reason, detail, line) => Object.freeze({ schema: CRITIC_ROUTE_START_SCHEMA, runner, status, reason, detail, line });
  const cause = (reason, detail) => `${reason}${detail === null ? "" : `: ${detail}`}`;
  try {
    const probe = probeCriticRoute({ runner, trigger: "T1", receiptPath, ...(typeof readText === "function" ? { readText } : {}) });
    if (probe.fallbackNeeded === false) {
      return probe.launchRoute?.sandboxed === true
        ? make("sandboxed", null, null, `Critic route (${runner}): the OS sandbox preflight passed at the start; the Critic can run read-only in the sandbox.`)
        : make("native", null, null, `Critic route (${runner}): native fresh-context subagent, no sandbox preflight applies.`);
    }
    const reason = probe.launchRoute?.reason ?? "runner-unknown";
    if (probe.fallbackNeeded === true) {
      let detail = null;
      try { const terminal = JSON.parse(readText(receiptPath))?.terminalCode; detail = typeof terminal === "string" && CAUSE_TOKEN.test(terminal) ? terminal : null; } catch { /* the cause stays the reason alone */ }
      return make("fallback", reason, detail, `Critic route (${runner}): NOT isolated, the Critic would run without the OS sandbox (cause ${cause(reason, detail)}). Warning only: the run continues and the close names the fallback.`);
    }
    const detail = typeof givenDetail === "string" && CAUSE_TOKEN.test(givenDetail) ? givenDetail : null;
    return make("untested", reason, detail, `Critic route (${runner}): untested (cause ${cause(reason, detail)}); it is not reported as isolated. Warning only: the run continues.`);
  } catch {
    return make("untested", "route-error", null, `Critic route (${runner}): untested (cause route-error); it is not reported as isolated. Warning only: the run continues.`);
  }
}

/**
 * TF2 (C66, ADR-0123, AC-175): the Critic route probed BEFORE the design approval, so the human learns once, at the design signature, whether the fallback will be
 * needed. Read-only: no child process is launched; the only input is the sandbox preflight receipt the host already holds (Codex), read through the existing launch
 * decision. `fallbackNeeded` is true only on evidence (a readable receipt that shows no usable sandbox), false for a sandboxed Codex route or a native Claude or
 * Antigravity route, and "unknown" when nothing decides (no or unreadable receipt, unknown runner): nothing undecided is ever acknowledged. A result that needs the
 * fallback carries `criticFallbackAck` ({ route, probeSha256 }), the optional field of the design approval binding. Never throws.
 * @param {{ runner?: string, trigger?: string, receiptPath?: string, readText?: (path: string) => string }} input
 */
export function probeCriticRoute(input) {
  try {
    const { runner, trigger = "T1", receiptPath, readText } = input !== null && typeof input === "object" ? input : {};
    if (runner === "claude" || runner === "antigravity") return routeProbeResult(runner, null, null, false);
    if (runner !== "codex") return routeProbeResult(typeof runner === "string" ? runner : "unknown", null, null, "unknown");
    const role = isCriticalTrigger(trigger) ? "critic-high-risk" : "critic";
    const decided = decideCodexCriticLaunchRoute({ role, receiptPath, ...(typeof readText === "function" ? { readText } : {}) });
    if (decided.sandboxed === true) return routeProbeResult(runner, role, { agentType: decided.agentType, sandboxed: true }, false);
    return routeProbeResult(runner, role, { agentType: decided.agentType, sandboxed: false, reason: decided.reason }, EVIDENCED_FALLBACK_REASONS.includes(decided.reason) ? true : "unknown");
  } catch {
    return routeProbeResult("unknown", null, null, "unknown");
  }
}
