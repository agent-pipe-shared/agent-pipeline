// SPDX-License-Identifier: SUL-1.0
// C72 W2-K1 (B17, criterion AC-264): the Critic's verdict check at its own stop. Real hook function and real hook process over a hand-built claimed packet (the on-disk shape the Source-return issuer reads).
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { PACKET_SCHEMA, SESSION_PACKET_BINDING_SCHEMA, bindingsFor, canonicalJson, recordBody, sha256 } from "../lib/critic-packet-preflight-read.mjs";
import { criticVerdictStopText } from "../lib/dispatch-budget-notice.mjs";
import { checkCriticVerdictAtStop } from "./critic-verdict-stop-check.mjs";

const HOOK = fileURLToPath(new URL("./critic-verdict-stop-check.mjs", import.meta.url));
const verdict = (overrides = {}) => ({ findings: [], deliberately_not_flagged: ["scope"], trajectory_verdict: "consistent", trajectory_evidence: "candidate evidence inspected", briefing_violations: [], pass: true, ...overrides });
const fenced = (value) => `Report written.\n\n\`\`\`json\n${JSON.stringify(value, null, 2)}\n\`\`\`\n`;
const stop = (text, extra = {}) => ({ hook_event_name: "SubagentStop", session_id: "33333333-aaaa-bbbb-cccc-444444444444", agent_type: "pipeline-core:critic", agent_id: "agent-critic-1", last_assistant_message: text, stop_hook_active: false, cwd: "/work", ...extra });

function fixture({ packets = ["5".repeat(32)], runner = "claude" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "critic-stop-"));
  assert.equal(spawnSync("git", ["-C", root, "init", "-q", "-b", "main"]).status, 0);
  const controlRoot = join(root, ".git", "agent-pipeline", "critic-packets");
  mkdirSync(controlRoot, { recursive: true, mode: 0o700 });
  chmodSync(join(root, ".git", "agent-pipeline"), 0o700);
  chmodSync(controlRoot, 0o700);
  const dirs = packets.map((packetId) => {
    const packetDir = join(controlRoot, packetId);
    mkdirSync(packetDir, { mode: 0o700 });
    const packet = { schema: PACKET_SCHEMA, packetId, diffPaths: [], governance: {}, route: { runner, adapter: "session-functional-equivalent" },
      request: { sessionBinding: { schema: SESSION_PACKET_BINDING_SCHEMA, sessionId: `session-${packetId.slice(0, 4)}`, preflightSha256: "a".repeat(64), assurance: "functional-equivalent-read-only; OS isolation not asserted", freshContext: true, historyInherited: false, mayDelegate: false } } };
    packet.bindings = bindingsFor(packet);
    const packetDigest = sha256(canonicalJson(packet));
    const put = (name, value) => writeFileSync(join(packetDir, name), canonicalJson(value), { mode: 0o600 });
    put("packet.json", packet);
    put("state.json", recordBody(packet, 2, "0".repeat(64), "claimed", {}, new Date().toISOString()));
    put("claim.json", { packetDigest, timestamp: new Date().toISOString() });
    put("session-admission.json", { packetId, packetDigest, sessionId: `session-${packetId.slice(0, 4)}` });
    return packetDir;
  });
  return { root, commonDir: join(root, ".git"), packetDir: dirs[0], dirs };
}
const names = (dir, prefix) => readdirSync(dir).filter((name) => name.startsWith(prefix));

test("C72-K1 a Critic that stops with prose only is sent back once with the generated text; the second stop is allowed and nothing is sealed", () => {
  const fx = fixture();
  try {
    const first = checkCriticVerdictAtStop({ commonDir: fx.commonDir, input: stop("The review is finished and everything is fine.") });
    assert.equal(first.action, "block");
    assert.equal(first.status, "reprompted");
    assert.equal(first.reason, criticVerdictStopText({ code: "CSM-CHILD-MISSING" }), "the text is the generated one, byte for byte");
    assert.equal(names(fx.packetDir, "verdict-stop-block-").length, 1);
    assert.equal(checkCriticVerdictAtStop({ commonDir: fx.commonDir, input: stop("Still prose.") }).status, "already-reprompted");
    assert.equal(checkCriticVerdictAtStop({ commonDir: fx.commonDir, input: stop("Still prose.", { stop_hook_active: true }) }).action, "allow");
    assert.equal(existsSync(join(fx.packetDir, "source-return.json")), false);
    assert.equal(names(fx.packetDir, "critic-return-capture-").length, 0);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C72-K1 a fenced block that fails the schema and a verdict that contradicts its own pass are INVALID, not MISSING", () => {
  const fx = fixture();
  try {
    const invalid = checkCriticVerdictAtStop({ commonDir: fx.commonDir, input: stop(fenced({ findings: [], pass: true })) });
    assert.equal(invalid.action, "block");
    assert.ok(invalid.reason.startsWith(criticVerdictStopText({ code: "CSM-CHILD-INVALID" })));
    assert.match(invalid.reason, /Validation detail:.*deliberately_not_flagged/u);
    const fy = fixture();
    try {
      const contradictory = checkCriticVerdictAtStop({ commonDir: fy.commonDir, input: stop(fenced(verdict({ pass: true, trajectory_verdict: "inconsistent" }))) });
      assert.equal(contradictory.action, "block");
      assert.ok(contradictory.reason.startsWith(criticVerdictStopText({ code: "CSM-CHILD-INVALID" })));
      assert.match(contradictory.reason, /Validation detail:.*trajectory_verdict/u);
    } finally { rmSync(fy.root, { recursive: true, force: true }); }
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C72-K1 a valid verdict stops without a block and is kept privately; the hand-back of a child with no final message counts, a planted verdict file does not", () => {
  const fx = fixture();
  try {
    mkdirSync(join(fx.root, "scratch", "critic-briefing", "f1"), { recursive: true });
    writeFileSync(join(fx.root, "scratch", "critic-briefing", "f1", "verdict.json"), JSON.stringify(verdict()));
    const planted = checkCriticVerdictAtStop({ commonDir: fx.commonDir, input: stop("Prose, no verdict block.") });
    assert.equal(planted.action, "block", "a file at the verdict path is not the Critic's return");
    assert.equal(names(fx.packetDir, "critic-return-capture-").length, 0, "nothing was sealed from the planted file");
    const ok = checkCriticVerdictAtStop({ commonDir: fx.commonDir, input: stop(fenced(verdict()), { agent_id: "agent-critic-2" }) });
    assert.deepEqual([ok.action, ok.status], ["allow", "valid-captured"]);
    assert.equal(names(fx.packetDir, "critic-return-capture-").length, 1);
    const viaHandback = checkCriticVerdictAtStop({ commonDir: fx.commonDir, input: stop("", { agent_id: "agent-critic-3" }), readHandbackFn: () => ({ ok: true, message: fenced(verdict({ trajectory_evidence: "second" })) }) });
    assert.equal(viaHandback.status, "valid-captured");
    assert.equal(names(fx.packetDir, "critic-return-capture-").length, 2);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C72-K1 the check never blocks an unrelated stop: another agent type, no open packet, two open packets, another runner", () => {
  const prose = "no verdict here";
  const fx = fixture();
  const two = fixture({ packets: ["5".repeat(32), "6".repeat(32)] });
  const codex = fixture({ runner: "codex" });
  try {
    assert.equal(checkCriticVerdictAtStop({ commonDir: fx.commonDir, input: stop(prose, { agent_type: "goldfish-implementor" }) }).status, "not-applicable");
    assert.equal(checkCriticVerdictAtStop({ commonDir: fx.commonDir, input: stop(prose, { hook_event_name: "PostToolUse" }) }).status, "not-applicable");
    assert.equal(checkCriticVerdictAtStop({ commonDir: two.commonDir, input: stop(prose) }).status, "ambiguous");
    assert.equal(checkCriticVerdictAtStop({ commonDir: codex.commonDir, input: stop(prose) }).status, "no-open-packet");
    assert.equal(checkCriticVerdictAtStop({ commonDir: join(fx.root, "absent"), input: stop(prose) }).action, "allow");
    assert.equal(checkCriticVerdictAtStop({ commonDir: "", input: stop(prose) }).status, "unavailable");
    for (const dir of [...two.dirs, codex.packetDir, fx.packetDir]) assert.equal(names(dir, "verdict-stop-block-").length, 0);
  } finally { for (const f of [fx, two, codex]) rmSync(f.root, { recursive: true, force: true }); }
});

test("C72-K1 the hook process: prose on stdin prints the block decision, a valid verdict and an empty stdin print nothing, exit 0 every time", () => {
  const fx = fixture();
  try {
    const run = (stdin) => spawnSync(process.execPath, [HOOK], { input: stdin, encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: fx.root } });
    const blocked = run(JSON.stringify(stop("prose only")));
    assert.equal(blocked.status, 0, blocked.stderr);
    assert.deepEqual(JSON.parse(blocked.stdout), { decision: "block", reason: criticVerdictStopText({ code: "CSM-CHILD-MISSING" }) });
    const valid = run(JSON.stringify(stop(fenced(verdict()), { agent_id: "agent-critic-9" })));
    assert.equal(valid.status, 0);
    assert.equal(valid.stdout, "");
    const empty = run("");
    assert.equal(empty.status, 0);
    assert.equal(empty.stdout, "");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C81-4A diagnoseCriticVerdict classifies valid, contradictory, schema-invalid, malformed JSON, and missing verdicts", async () => {
  const { diagnoseCriticVerdict } = await import("../lib/critic-source-return.mjs");
  const valid = verdict();
  assert.deepEqual(diagnoseCriticVerdict(JSON.stringify(valid)), { ok: true, verdict: valid });
  assert.deepEqual(diagnoseCriticVerdict(fenced(valid)), { ok: true, verdict: valid });
  assert.deepEqual(diagnoseCriticVerdict(`Report.\n\n## Verdict JSON\n${JSON.stringify(valid)}\n`), { ok: true, verdict: valid });

  const contra = diagnoseCriticVerdict(fenced(verdict({ pass: true, trajectory_verdict: "inconsistent" })));
  assert.equal(contra.ok, false);
  assert.equal(contra.code, "CSM-CHILD-INVALID");
  assert.ok(contra.errors.length === 1 && /trajectory_verdict/u.test(contra.errors[0]));

  const schemaBad = diagnoseCriticVerdict(fenced({ findings: [], pass: true }));
  assert.equal(schemaBad.ok, false);
  assert.equal(schemaBad.code, "CSM-CHILD-INVALID");
  assert.ok(schemaBad.errors.some((err) => err.includes("deliberately_not_flagged")));

  const brokenFence = diagnoseCriticVerdict("Done.\n\n```json\n{\"findings\": [], \"pass\": \n```\n");
  assert.equal(brokenFence.ok, false);
  assert.equal(brokenFence.code, "CSM-CHILD-INVALID");
  assert.ok(brokenFence.errors[0].startsWith("JSON parse error: "));

  const brokenHeaded = diagnoseCriticVerdict("Done.\n\n## Verdict JSON\n{\"findings\": [], \"pass\": }\n");
  assert.equal(brokenHeaded.ok, false);
  assert.equal(brokenHeaded.code, "CSM-CHILD-INVALID");
  assert.ok(brokenHeaded.errors[0].startsWith("JSON parse error: "));

  const unclosedVerdictFence = diagnoseCriticVerdict("Done.\n\n```json\n{\"findings\": []\n");
  assert.equal(unclosedVerdictFence.ok, false);
  assert.equal(unclosedVerdictFence.code, "CSM-CHILD-INVALID");
  assert.ok(unclosedVerdictFence.errors[0].startsWith("JSON parse error: "));

  assert.deepEqual(diagnoseCriticVerdict("The review is complete without any JSON verdict."), { ok: false, code: "CSM-CHILD-MISSING", errors: [] });
});

test("C81-4A criticVerdictStopText keeps byte-identical base when detail is omitted/blank and appends Validation detail otherwise; stop check uses handback fallback on invalid", () => {
  const base = criticVerdictStopText({ code: "CSM-CHILD-INVALID" });
  assert.equal(criticVerdictStopText({ code: "CSM-CHILD-INVALID", detail: null }), base);
  assert.equal(criticVerdictStopText({ code: "CSM-CHILD-INVALID", detail: "   " }), base);
  assert.equal(criticVerdictStopText({ code: "CSM-CHILD-INVALID", detail: "  root: missing required property \"pass\"  " }), `${base} Validation detail: root: missing required property "pass"`);

  const fx = fixture();
  try {
    const res = checkCriticVerdictAtStop({
      commonDir: fx.commonDir,
      input: stop(""),
      readHandbackFn: () => ({ ok: true, message: fenced({ findings: [], pass: true }) }),
    });
    assert.equal(res.action, "block");
    assert.ok(res.reason.startsWith(base));
    assert.match(res.reason, /Validation detail:.*deliberately_not_flagged/u);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C81B-W1-CRITIC-LATENCY: critic-verdict-diagnose.mjs is a leaf module importing only node:fs and ./schema-lite.mjs", async () => {
  const { readFileSync } = await import("node:fs");
  const modPath = fileURLToPath(new URL("../lib/critic-verdict-diagnose.mjs", import.meta.url));
  const source = readFileSync(modPath, "utf8");
  const imports = [...source.matchAll(/^\s*import\s+[^;]*?\s+from\s+["']([^"']+)["'];/gmu)].map((m) => m[1]);
  assert.deepEqual(imports.sort(), ["./schema-lite.mjs", "node:fs"]);
  const leaf = await import("../lib/critic-verdict-diagnose.mjs");
  assert.equal(typeof leaf.diagnoseCriticVerdict, "function");
  assert.equal(typeof leaf.extractCriticVerdict, "function");
  assert.equal(typeof leaf.lastJsonFenceBody, "function");
});
