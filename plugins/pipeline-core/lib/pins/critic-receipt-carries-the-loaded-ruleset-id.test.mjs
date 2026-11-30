// SPDX-License-Identifier: SUL-1.0
/**
 * C72 W2-K2 C55 (AC-264). The Critic preflight set `reviewerInput.rulesetSha` to the candidate commit, so three Critics read the ruleset id of their
 * briefing as a contradiction (it equalled the candidate). The briefing and the Antigravity envelope now take the ruleset id from the loaded ruleset in the
 * order the dispatch record uses (loaded identity, installed identity, content hash of the loaded plugin root).
 *
 * What this pins: the resolver order, its refusal-free failure (null, never a throw), and that the rendered briefing and envelope carry that id.
 * What it does not pin: the packet's `ruleset.oid` (the receipt field). It must stay an object id of the repository's format
 * (critic-packet-checkout.mjs assertOid), so the receipt change is a follow-up that needs critic-packet-preflight.mjs.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadedRulesetId, renderCriticBriefings } from "../critic-briefing-build.mjs";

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
