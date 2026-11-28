// SPDX-License-Identifier: SUL-1.0
// C22 (CGF-03, CGF-20, AC-108): criterion-bound cases for the assurance a Critic route will really deliver, stated BEFORE the dispatch. Written before the module existed.
// Source: Codex greenfield report CGF-03 ("independence and test-first assurance must not be upgraded in wording: the receipt says freshContext:false,
// historyInherited:true, caller-authored-fallback"; critical profile blocks or takes a deliberate exception up front) and CGF-20 ("a caller-authored Critic
// needs its own acknowledgement only late in close": avoidable late discovery).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as assuranceModule from "./critic-route-assurance.mjs";
import { CRITIC_ROUTE_ASSURANCE_SCHEMA, criticRunnerFromEnv, describeCriticRouteAssurance, isWslEnv } from "./critic-route-assurance.mjs";

const PACKET = "a".repeat(32);
const DEFAULT_ROUTE = { agentType: "default", sandboxed: false, protection: "instruction-only", reason: "no-receipt" };
const SANDBOXED = { agentType: "critic-high-risk", sandboxed: true };
const describe = (input) => describeCriticRouteAssurance({ packetId: PACKET, trigger: "T1", rigor: null, launchRoute: null, ...input });

test("a native Claude or Antigravity Critic is stated with the receipt vocabulary of a source-issued round, with the fallback as its floor", () => {
  for (const runner of ["claude", "antigravity"]) {
    const result = describe({ runner });
    assert.equal(result.schema, CRITIC_ROUTE_ASSURANCE_SCHEMA);
    assert.deepEqual(result.expected, { independence: "source-issued-origin", freshContext: true, historyInherited: false });
    assert.equal(result.floor.independence, "caller-authored-fallback", "a round whose stop issues no Source return is finalized as the fallback");
    assert.equal(result.profile.status, "meets");
    assert.equal(result.closeAcknowledgement.required, false);
  }
});

test("a Codex route that resolves to default is stated as caller-authored, history inherited, and below the critical profile, with its close acknowledgement named now", () => {
  const result = describe({ runner: "codex", launchRoute: DEFAULT_ROUTE });
  assert.deepEqual(result.expected, { independence: "caller-authored-fallback", freshContext: false, historyInherited: true });
  assert.equal(result.plannedRoute.agentType, "default");
  assert.equal(result.profile.name, "critical");
  assert.equal(result.profile.status, "below-required");
  assert.equal(result.closeAcknowledgement.required, true, "CGF-20: the late discovery is gone, the preflight says it before the dispatch");
  assert.ok(result.closeAcknowledgement.command.includes(`approve-critic-acknowledgement --by <name> --critic-packet ${PACKET}`), result.closeAcknowledgement.command);
  assert.equal(result.exception.route, "po-acknowledgement", "the existing exception route, never a refusal without a way out");
  assert.match(result.notice, /caller-authored-fallback/u);
  assert.match(result.notice, /instruction only/u);
});

test("a sandboxed Codex Critic meets the critical profile; an undecided Codex launch states the floor and both outcomes instead of the stronger one", () => {
  const sandboxed = describe({ runner: "codex", launchRoute: SANDBOXED });
  assert.equal(sandboxed.expected.independence, "source-issued-origin");
  assert.equal(sandboxed.profile.status, "meets");
  const undecided = describe({ runner: "codex" });
  assert.equal(undecided.expected, null, "no launch route is known yet, so no assurance is promised");
  assert.equal(undecided.floor.independence, "caller-authored-fallback");
  assert.equal(undecided.profile.status, "conditional");
  assert.equal(undecided.closeAcknowledgement.required, "conditional");
  assert.match(undecided.notice, /decided at launch/u);
  assert.ok(undecided.exception !== null);
});

test("the close acknowledgement follows the close rule: required for a caller-authored round at rigor 1 or more or in the critical profile, not at rigor 0 and low risk", () => {
  assert.equal(describe({ runner: "codex", launchRoute: DEFAULT_ROUTE, trigger: "T3", rigor: 0 }).closeAcknowledgement.required, false);
  assert.equal(describe({ runner: "codex", launchRoute: DEFAULT_ROUTE, trigger: "T3", rigor: 1 }).closeAcknowledgement.required, true);
  assert.equal(describe({ runner: "codex", launchRoute: DEFAULT_ROUTE, trigger: "T3", rigor: null }).closeAcknowledgement.required, "unknown");
  const standard = describe({ runner: "codex", launchRoute: DEFAULT_ROUTE, trigger: "T3", rigor: 1 });
  assert.equal(standard.profile.name, "standard");
  assert.equal(standard.profile.status, "not-critical");
  assert.equal(standard.exception, null);
});

test("wording is never upgraded: only a source-issued, fresh-context expectation may be called independent; an unknown runner promises nothing", () => {
  assert.equal(criticRunnerFromEnv({ CODEX_THREAD_ID: "x" }), "codex");
  assert.equal(criticRunnerFromEnv({ CODEX_SESSION_ID: "x" }), "codex");
  assert.equal(criticRunnerFromEnv({ ANTIGRAVITY_AGENT: "1" }), "antigravity");
  assert.equal(criticRunnerFromEnv({ AI_AGENT: "antigravity" }), "antigravity", "the second marker every other runner reader accepts");
  assert.equal(criticRunnerFromEnv({ CLAUDE_CODE_SESSION_ID: "x" }), "claude");
  assert.equal(criticRunnerFromEnv({}), "unknown");
  const unknown = describe({ runner: "unknown" });
  assert.equal(unknown.expected, null);
  for (const input of [{ runner: "unknown" }, { runner: "codex" }, { runner: "codex", launchRoute: DEFAULT_ROUTE }]) {
    const result = describe(input);
    assert.equal(/independent/iu.test(JSON.stringify(result)), false, `no stronger word for ${JSON.stringify(input)}`);
    assert.notEqual(result.expected?.independence, "source-issued-origin");
  }
  for (const input of [{ runner: "claude" }, { runner: "codex", launchRoute: SANDBOXED }]) {
    const result = describe(input);
    assert.deepEqual([result.expected.freshContext, result.expected.historyInherited], [true, false]);
  }
});

test("an unreadable or unexpected input never throws and never raises the assurance", () => {
  for (const input of [{ runner: 7 }, { runner: "codex", launchRoute: "default" }, { runner: "codex", launchRoute: { agentType: 3 } }, { runner: "claude", trigger: undefined }, { runner: "claude", packetId: "not a packet" }]) {
    const result = describeCriticRouteAssurance(input);
    assert.equal(result.schema, CRITIC_ROUTE_ASSURANCE_SCHEMA);
    assert.equal(result.floor.independence, "caller-authored-fallback");
  }
  assert.equal(describeCriticRouteAssurance({ runner: "codex", launchRoute: "default" }).expected, null);
  assert.equal(describeCriticRouteAssurance(undefined).expected, null);
});

test("C41-WSL-CODEX-CRITIC: isWslEnv detects WSL2 on linux only, and describeCriticRouteAssurance states the WSL fallback without upgrading wording", () => {
  assert.equal(isWslEnv({ WSL_DISTRO_NAME: "Ubuntu" }, "linux"), true);
  assert.equal(isWslEnv({ WSL_INTEROP: "/run/WSL/1_interop" }, "linux"), true);
  assert.equal(isWslEnv({ WSL_DISTRO_NAME: "Ubuntu" }, "win32"), false);
  assert.equal(isWslEnv({}, "linux"), false);
  const wslCodex = describe({ runner: "codex", wsl: true });
  assert.equal(wslCodex.wslDetected, true);
  assert.equal(wslCodex.expected, null);
  assert.equal(wslCodex.profile.status, "conditional");
  assert.equal(wslCodex.closeAcknowledgement.required, "conditional");
  assert.match(wslCodex.notice, /WSL2/u);
  assert.match(wslCodex.notice, /--allow-caller-authored-fallback/u);
  assert.equal(/independent/iu.test(JSON.stringify(wslCodex)), false, "WSL notice must never upgrade wording to independent");
});

// TF2 (C66, ADR-0123, AC-175): the route probe, callable BEFORE the design approval. Written from the criterion before the code. Read-only: the only
// input is the sandbox preflight receipt the host already has (an injected reader here); it never launches a child, and only a readable receipt decides.
const RECEIPT = "/probe/receipt.json";
const receiptText = (fields) => JSON.stringify({ schema: "pipeline.codex-sandbox-preflight.v1", eligibility: "intermediate", terminalCode: "ok", ...fields });
const probe = (input) => assuranceModule.probeCriticRoute({ trigger: "T1", receiptPath: RECEIPT, ...input });
const SHA = /^[a-f0-9]{64}$/u;

test("TF2-P1: a Codex host whose sandbox receipt is insufficient is probed as needing the fallback, with the acknowledgement the design signature can carry", () => {
  assert.equal(typeof assuranceModule.probeCriticRoute, "function");
  for (const fields of [{ eligibility: "none", terminalCode: "child-stdio-error" }, { terminalCode: "child-stdio-error" }, { eligibility: "weak" }]) {
    const result = probe({ runner: "codex", readText: () => receiptText(fields) });
    assert.equal(result.schema, "pipeline.critic-route-probe.v1");
    assert.equal(result.fallbackNeeded, true, JSON.stringify(fields));
    assert.equal(result.expectedIndependence, "caller-authored-fallback");
    assert.equal(result.launchRoute.agentType, "default");
    assert.match(result.probeSha256, SHA);
    assert.deepStrictEqual({ ...result.criticFallbackAck }, { route: "codex:caller-authored-fallback", probeSha256: result.probeSha256 });
    assert.ok(Object.isFrozen(result));
  }
  assert.equal(probe({ runner: "codex", readText: () => "not json" }).fallbackNeeded, true, "a receipt that is no preflight receipt resolves to default, as the launch route does");
});

test("TF2-P2: a usable sandbox, a native runner or no decision never yields an acknowledgement; only a readable receipt decides", () => {
  const sandboxed = probe({ runner: "codex", readText: () => receiptText({}) });
  assert.equal(sandboxed.fallbackNeeded, false);
  assert.equal(sandboxed.expectedIndependence, "source-issued-origin");
  assert.deepStrictEqual({ ...sandboxed.launchRoute }, { agentType: "critic-high-risk", sandboxed: true });
  assert.equal(sandboxed.criticFallbackAck, null);
  assert.equal(probe({ runner: "codex", trigger: "T3", readText: () => receiptText({}) }).launchRoute.agentType, "critic", "the high-risk role only for the critical triggers");
  for (const runner of ["claude", "antigravity"]) {
    const native = probe({ runner });
    assert.equal(native.fallbackNeeded, false, runner);
    assert.equal(native.criticFallbackAck, null);
  }
  const undecided = [
    probe({ runner: "codex", receiptPath: undefined }),
    probe({ runner: "codex", receiptPath: "relative/receipt.json" }),
    probe({ runner: "codex", readText: () => { throw new Error("EACCES"); } }),
    probe({ runner: "unknown" }),
    probe({ runner: 7 }),
  ];
  for (const result of undecided) {
    assert.equal(result.fallbackNeeded, "unknown", JSON.stringify(result));
    assert.equal(result.expectedIndependence, null);
    assert.equal(result.criticFallbackAck, null, "nothing undecided is ever acknowledged");
  }
  assert.equal(probe({ runner: "codex", receiptPath: undefined }).launchRoute.reason, "no-receipt");
});

test("TF2-P3: the probe digest binds the decision (runner, role, route, reason), not the machine path, and is stable", () => {
  const insufficient = (path, fields = { eligibility: "none" }) => probe({ runner: "codex", receiptPath: path, readText: () => receiptText(fields) });
  const a = insufficient("/one/receipt.json");
  assert.equal(a.probeSha256, insufficient("/another/place/receipt.json").probeSha256, "the receipt path is machine-specific and not part of the digest");
  assert.equal(a.probeSha256, insufficient("/one/receipt.json").probeSha256);
  assert.notEqual(a.probeSha256, insufficient("/one/receipt.json", { terminalCode: "child-stdio-error" }).probeSha256, "another reason is another probe");
  assert.notEqual(a.probeSha256, probe({ runner: "codex", trigger: "T3", readText: () => receiptText({ eligibility: "none" }) }).probeSha256, "another role is another probe");
  assert.equal(JSON.stringify(a).includes("/one/"), false, "no machine path in the probe");
});

test("TF2-P4: the probe never throws on any input", () => {
  for (const input of [undefined, null, 7, "x", [], { runner: {} }, { runner: "codex", trigger: {}, receiptPath: 5 }, { runner: "codex", readText: 5, receiptPath: RECEIPT }]) {
    const result = assuranceModule.probeCriticRoute(input);
    assert.equal(result.schema, "pipeline.critic-route-probe.v1");
    assert.ok(["unknown", true, false].includes(result.fallbackNeeded));
    if (result.fallbackNeeded !== true) assert.equal(result.criticFallbackAck, null);
  }
});

test("TF2-P5: a design-signed acknowledgement for the planned route removes the separate close acknowledgement from the notice; another route changes nothing", () => {
  const covered = { route: "codex:caller-authored-fallback", probeSha256: "b".repeat(64) };
  const base = describe({ runner: "codex", launchRoute: DEFAULT_ROUTE });
  assert.equal(base.closeAcknowledgement.required, true);
  const result = describe({ runner: "codex", launchRoute: DEFAULT_ROUTE, designFallbackAck: covered });
  assert.equal(result.closeAcknowledgement.required, false);
  assert.equal(result.closeAcknowledgement.coveredByDesignSignature, true);
  assert.match(result.notice, /design signature/u);
  assert.equal(result.notice.includes("approve-critic-acknowledgement"), false, "no separate command is asked for");
  assert.equal(result.expected.independence, "caller-authored-fallback", "the label itself is never upgraded");
  assert.equal(/independent/iu.test(JSON.stringify(result)), false);
  for (const designFallbackAck of [{ route: "claude:caller-authored-fallback", probeSha256: "b".repeat(64) }, { route: 5 }, null, "x"]) {
    assert.deepStrictEqual(describe({ runner: "codex", launchRoute: DEFAULT_ROUTE, designFallbackAck }), base, JSON.stringify(designFallbackAck));
  }
  assert.deepStrictEqual(describe({ runner: "claude", designFallbackAck: covered }), describe({ runner: "claude" }), "a native route needs none and states none");
  assert.deepStrictEqual(describe({ runner: "codex", designFallbackAck: covered }), describe({ runner: "codex" }), "an undecided route is not covered by an acknowledgement of another decision");
});

test("TF2-P6: the Critic preflight imports this module, so its imports stay read-only: no design approval, state or private-store module", () => {
  const source = readFileSync(new URL("./critic-route-assurance.mjs", import.meta.url), "utf8");
  const imports = [...source.matchAll(/^import\s[^;]*from\s+"([^"]+)";/gmu)].map((match) => match[1]).sort();
  assert.deepStrictEqual(imports, ["./codex-critic-launch-route.mjs", "node:crypto"]);
});

// C68 D4 item 2 (X4, AC-142): the route is tried once at the start of a run and the result is a status line with the typed cause. It stays a warning:
// never a gate, never a signature, and a route that failed or was not tried is never reported as isolated. Written from the item before the code.
const startStatus = (input) => assuranceModule.criticRouteStartStatus({ receiptPath: RECEIPT, ...input });
const START_KEYS = ["schema", "runner", "status", "reason", "detail", "line"];

test("X4-S1: a usable sandbox receipt is the only way to the sandboxed status; the line says what was proven and stays a one-line warning", () => {
  assert.equal(typeof assuranceModule.criticRouteStartStatus, "function");
  for (const eligibility of ["intermediate", "strong"]) {
    const result = startStatus({ runner: "codex", readText: () => receiptText({ eligibility }) });
    assert.deepStrictEqual(Object.keys(result).sort(), [...START_KEYS].sort());
    assert.equal(result.schema, "pipeline.critic-route-start-status.v1");
    assert.equal(result.status, "sandboxed");
    assert.equal(result.reason, null);
    assert.equal(result.line.includes("\n"), false);
    assert.match(result.line, /sandbox/iu);
  }
});

test("X4-S2: an insufficient receipt is a fallback warning naming the receipt's own terminal code as the typed cause, never isolated", () => {
  for (const fields of [{ eligibility: "none", terminalCode: "child-stdio-error" }, { eligibility: "diagnostic" }, { terminalCode: "permission-mismatch" }]) {
    const result = startStatus({ runner: "codex", readText: () => receiptText(fields) });
    assert.equal(result.status, "fallback", JSON.stringify(fields));
    assert.ok(["eligibility-insufficient", "terminal-code-not-ok"].includes(result.reason));
    assert.equal(result.detail, fields.terminalCode ?? "ok");
    assert.match(result.line, /not isolated/iu);
    assert.match(result.line, new RegExp(result.reason, "u"));
    assert.equal(/\bisolated\b/iu.test(result.line.replace(/not isolated/giu, "")), false, "never claims isolation");
  }
});

test("X4-S3: no receipt, an unreadable one or an unknown runner is untested with the given cause, never sandboxed and never a fallback verdict", () => {
  const noReceipt = assuranceModule.criticRouteStartStatus({ runner: "codex", detail: "start-probe-timeout" });
  assert.equal(noReceipt.status, "untested");
  assert.equal(noReceipt.reason, "no-receipt");
  assert.equal(noReceipt.detail, "start-probe-timeout");
  assert.match(noReceipt.line, /untested/iu);
  assert.match(noReceipt.line, /start-probe-timeout/u);
  const unreadable = startStatus({ runner: "codex", readText: () => { throw new Error("EACCES"); } });
  assert.equal(unreadable.status, "untested");
  assert.equal(unreadable.reason, "receipt-unreadable");
  assert.equal(assuranceModule.criticRouteStartStatus({ runner: "mystery" }).status, "untested");
  assert.equal(assuranceModule.criticRouteStartStatus({ runner: "mystery" }).runner, "mystery");
});

test("X4-S4: a native Claude or Antigravity route has nothing to preflight and is stated as native, not as sandboxed", () => {
  for (const runner of ["claude", "antigravity"]) {
    const result = assuranceModule.criticRouteStartStatus({ runner });
    assert.equal(result.status, "native");
    assert.equal(result.runner, runner);
    assert.equal(result.reason, null);
    assert.equal(/sandbox/iu.test(result.line.replace(/no sandbox/giu, "")), false);
  }
});

test("X4-S5: the status carries no acknowledgement, signature or digest field and never throws on any input", () => {
  for (const input of [undefined, null, 5, "codex", {}, { runner: 5 }, { runner: "codex", receiptPath: 5 }, { runner: "codex", readText: 5 }]) {
    const result = assuranceModule.criticRouteStartStatus(input);
    assert.equal(result.schema, "pipeline.critic-route-start-status.v1");
    assert.ok(["sandboxed", "native", "fallback", "untested"].includes(result.status));
    assert.equal(result.status === "sandboxed", false, "no input without a receipt reaches the sandboxed status");
    assert.equal(Object.hasOwn(result, "criticFallbackAck"), false);
    assert.equal(Object.hasOwn(result, "probeSha256"), false);
  }
});
