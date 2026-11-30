// SPDX-License-Identifier: SUL-1.0
/**
 * C72 W2-K2 C55 (AC-264). The Critic preflight set `reviewerInput.rulesetSha` to the candidate commit, so three Critics read the ruleset id of their
 * briefing as a contradiction (it equalled the candidate). The briefing and the Antigravity envelope now take the ruleset id from the loaded ruleset in the
 * order the dispatch record uses (loaded identity, installed identity, content hash of the loaded plugin root).
 *
 * What this pins: the resolver order, its refusal-free failure (null, never a throw), and that the rendered briefing and envelope carry that id.
 * W3-K3 (receipt half): `ruleset.oid` stays an object id of the repository's format (critic-packet-checkout.mjs assertOid); the loaded id is its OWN packet field `ruleset.id`
 * (critic-packet-preflight.mjs `rulesetId`, put there by `admit`) and its own result field `rulesetId`; the resolver is one function (lib/critic-packet-checkout.mjs).
 * What it does not pin: a `rulesetId` key of the consumed RECEIPT: its closed key set is validated by lib/session-critic-finalizer-read.mjs (outside the W3-K3 scope), a follow-up.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadedRulesetId, renderCriticBriefings, rulesetIdFromObservation as criticBriefingRulesetIdFromObservation } from "../critic-briefing-build.mjs";
import { rulesetIdFromObservation } from "../critic-packet-checkout.mjs";
import { SESSION_CRITIC_ASSURANCE } from "../session-critic-finalizer-read.mjs";
import { SESSION_PACKET_BINDING_SCHEMA } from "../critic-packet-preflight-read.mjs";
import { validateResult } from "../critic-session-result.mjs";

const TEMPLATE = readFileSync(fileURLToPath(new URL("../../templates/prompts/critic-review.md", import.meta.url)), "utf8");
const BASE = "a".repeat(40);
const HEAD = "b".repeat(40);
const LOADED = "1".repeat(64), INSTALLED = "2".repeat(64), CONTENT = "3".repeat(64);
const identity = (value) => ({ status: "available", value });

test("C55 the resolver prefers the loaded identity, then the installed one, then the content hash of the loaded plugin root", () => {
  const snapshot = () => ({ contentSha256: CONTENT });
  const observe = (rulesetSource, pluginRoot = "/plugin") => () => ({ rulesetSource, pluginRoot });
  assert.equal(loadedRulesetId("/r", { observe: observe({ loadedIdentity: identity(LOADED), installedIdentity: identity(INSTALLED) }), snapshot }), LOADED);
  assert.equal(loadedRulesetId("/r", { observe: observe({ loadedIdentity: { status: "unavailable" }, installedIdentity: identity(INSTALLED) }), snapshot }), INSTALLED);
  assert.equal(loadedRulesetId("/r", { observe: observe({ loadedIdentity: { status: "unavailable" } }), snapshot }), CONTENT);
  assert.equal(loadedRulesetId("/r", { observe: observe({ loadedIdentity: identity("not-a-sha") }, ""), snapshot }), null, "a malformed identity and no plugin root: none");
});

test("C55 a failing observation yields none and never throws; no root yields none without observing", () => {
  assert.equal(loadedRulesetId("/r", { observe: () => { throw new Error("lock held"); }, snapshot: () => ({}) }), null);
  assert.equal(loadedRulesetId(null, { observe: () => { throw new Error("must not be called"); } }), null);
});

test("C55 the rendered briefing and envelope carry the id the printed preflight names, never the candidate", () => {
  const preflight = { status: "packet-ready", admitRequest: { trigger: "T1" }, dispatch: { reviewerInput: { baseCommit: BASE, candidateCommit: HEAD, rulesetSha: HEAD, specPath: "specs/demo/spec.md" } } };
  const render = (runner, extra) => renderCriticBriefings({ preflight, templateText: TEMPLATE, commits: [BASE, HEAD], runner, root: runner === "antigravity" ? "/work/repo" : null, projectName: "p", ...extra }).briefings[0].text;
  for (const runner of ["claude", "antigravity"]) {
    const text = render(runner, { rulesetId: LOADED });
    assert.ok(text.includes(LOADED.slice(0, 12)), `${runner}: the loaded id`);
    assert.equal(text.includes("ruleset-sha: bbbbbbbbbbbb") || text.includes("Ruleset SHA: bbbbbbbbbbbb"), false, `${runner}: never the candidate`);
  }
  const resolved = render("antigravity", { rulesetDeps: { observe: () => ({ rulesetSource: { loadedIdentity: identity(INSTALLED) } }) } });
  assert.ok(resolved.includes(`ruleset-sha: ${INSTALLED.slice(0, 12)}`), "with a root and no id given, the builder resolves the loaded id itself");
  assert.ok(render("claude", {}).includes("Ruleset SHA: bbbbbbbbbbbb"), "no root and no id: the packet value stays, a stated limit and not a silent change");
});

// --- C72 W3-K3 (C55 receipt half): ONE resolver, the packet and the result carry the id as a field of their own, the Claude Critic prompt names it. ---

test("W3-K3 the one shared resolver: rulesetIdFromObservation takes the loaded, then the installed identity, then the content hash, and names which; nothing yields null and never throws", () => {
  const snapshot = () => ({ contentSha256: CONTENT });
  const from = (rulesetSource, pluginRoot = "/plugin", snap = snapshot) => rulesetIdFromObservation({ rulesetSource, pluginRoot }, { snapshot: snap });
  assert.deepEqual(from({ loadedIdentity: identity(LOADED), installedIdentity: identity(INSTALLED) }), { id: LOADED, source: "loaded" });
  assert.deepEqual(from({ loadedIdentity: { status: "unavailable" }, installedIdentity: identity(INSTALLED) }), { id: INSTALLED, source: "installed" });
  assert.deepEqual(from({ loadedIdentity: { status: "unavailable" } }), { id: CONTENT, source: "content-hash" });
  assert.deepEqual(from({ loadedIdentity: identity("not-a-sha") }, ""), { id: null, source: null });
  assert.deepEqual(from({}, "/plugin", () => { throw new Error("no source"); }), { id: null, source: null });
  assert.deepEqual(rulesetIdFromObservation(undefined, { snapshot }), { id: null, source: null });
  assert.equal(loadedRulesetId("/r", { observe: () => ({ rulesetSource: { loadedIdentity: identity(LOADED) } }) }), LOADED, "the briefing resolver is this same function");
});

test("W3-K3 the dispatch record's resolver and the Critic briefing's resolver are one function (the loaded/installed/content-hash order is written once), and the host prompt names the packet's loaded id", () => {
  const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
  const support = read("../../scripts/dispatch-briefing-support-2.mjs");
  assert.match(support, /import \{ rulesetIdFromObservation \} from "\.\.\/lib\/critic-packet-checkout\.mjs"/u, "the dispatch record resolves through the shared export");
  assert.equal(criticBriefingRulesetIdFromObservation, rulesetIdFromObservation, "the Critic briefing re-exports the same function, not a copy");
  assert.doesNotMatch(support, /contentSha256/u, "the content-hash step is no longer repeated there");
  assert.match(support, /DBG-RULESET-LOCK-HELD/u, "its registry-lock wait and refusal stay where they were");
  assert.match(read("../../scripts/critic-claude-host.mjs"), /Ruleset SHA: \$\{packet\.ruleset\.id \?\? packet\.ruleset\.oid\}/u, "the Claude Critic's dispatch metadata names the loaded id when the packet carries one");
});

test("W3-K3 the result binds packet.ruleset.id as its own field: present on both and equal, or absent on both; rulesetSha stays the object id", () => {
  const sessionBinding = { schema: SESSION_PACKET_BINDING_SCHEMA, sessionId: "session-w3k3", preflightSha256: "a".repeat(64), assurance: SESSION_CRITIC_ASSURANCE, freshContext: true, historyInherited: false, mayDelegate: false };
  const packetOf = (ruleset) => ({ packetId: "5".repeat(32), request: { sessionBinding }, route: { projectionDigest: sessionBinding.preflightSha256, assurance: SESSION_CRITIC_ASSURANCE },
    candidate: { base: BASE, commit: HEAD, tree: "c".repeat(40) }, diff: { base: BASE, commit: HEAD, sha256: "d".repeat(64) }, ruleset });
  const resultOf = (packet, extra = {}) => ({ schema: "pipeline.session-critic-result.v1", packetId: packet.packetId, packetDigest: "e".repeat(64), session: { id: "session-w3k3", freshContext: true, historyInherited: false, mayDelegate: false },
    candidate: packet.candidate, reviewRange: { base: BASE, commit: HEAD, diffSha256: "d".repeat(64) }, rulesetSha: packet.ruleset.oid, assurance: SESSION_CRITIC_ASSURANCE,
    verdict: { findings: [], deliberately_not_flagged: ["x"], trajectory_verdict: "consistent", trajectory_evidence: "e", briefing_violations: [], pass: true }, ...extra });
  const withId = packetOf({ oid: HEAD, objectFormat: "sha1", id: LOADED });
  const bare = packetOf({ oid: HEAD, objectFormat: "sha1" });
  const accepts = (packet, result) => { try { return validateResult(result, packet, "e".repeat(64)) === result; } catch { return false; } };
  assert.equal(accepts(bare, resultOf(bare)), true, "an old packet and result: unchanged");
  assert.equal(accepts(withId, resultOf(withId, { rulesetId: LOADED })), true, "both carry the id");
  assert.equal(accepts(withId, resultOf(withId)), false, "the packet names an id the result leaves out");
  assert.equal(accepts(withId, resultOf(withId, { rulesetId: INSTALLED })), false, "another id");
  assert.equal(accepts(bare, resultOf(bare, { rulesetId: LOADED })), false, "an id the packet never carried");
  assert.equal(accepts(withId, resultOf(withId, { rulesetId: LOADED, rulesetSha: LOADED })), false, "the object id is not overloaded with the loaded id");
});
