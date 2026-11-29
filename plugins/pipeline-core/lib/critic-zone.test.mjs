// SPDX-License-Identifier: SUL-1.0
// C71 F (ADR-0024 addendum 2026-11-29, AC-264): the critical zones of the signed Spec select the high-risk Critic; nothing else does.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { boundSpecOfState, criticRouteRefusal, effortRank, globToRegExp, isAdmittedGlob, isOpusModel, parseCriticalZones, readSignedSpecZones, zonesTouched } from "./critic-zone.mjs";

const digest = (text) => createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
const stateFor = (path, text, extra = {}) => ({ planApproved: true, planApproval: { schema: "pipeline.plan-approval.v9", designApprovalBinding: { sources: { spec: { path, sha256: digest(text) } } } }, ...extra });
const SPEC = "# Spec\n\n## Critical zones\n\n- `src/auth/**` — the PIN check\n- `src/crypto/*.mjs`: key handling\n* `payments/` - card data\n\n## Other\n\n- `src/other/**` — not a zone\n";

test("CZ01 the Critical zones section yields one zone per well-formed bullet, with its glob and one-line reason", () => {
  const { zones, invalid } = parseCriticalZones(SPEC);
  assert.deepEqual(zones, [{ glob: "src/auth/**", reason: "the PIN check" }, { glob: "src/crypto/*.mjs", reason: "key handling" }, { glob: "payments/", reason: "card data" }]);
  assert.deepEqual(invalid, []);
});

test("CZ02 only the level-2 section named Critical zones declares; a template comment, a fenced example and a later section declare nothing", () => {
  const text = "# Spec\n\n## Critical zones\n\n<!-- - `src/a/**` — in a comment -->\n\n```\n- `src/b/**` — in a fence\n```\n\n### Sub heading\n\n- `src/c/**` — still the section\n\n## Next\n\n- `src/d/**` — later\n";
  assert.deepEqual(parseCriticalZones(text).zones.map((zone) => zone.glob), ["src/c/**"]);
  assert.deepEqual(parseCriticalZones("## Critical zones and more\n\n- `src/a/**` — x\n").zones, [], "a different heading is no declaration");
  assert.deepEqual(parseCriticalZones("# Critical zones\n\n- `src/a/**` — x\n").zones, [], "a level-1 heading is no declaration");
  assert.deepEqual(parseCriticalZones(undefined).zones, []);
});

test("CZ03 a malformed bullet declares nothing and is listed; an unbounded or unsafe glob is not a zone", () => {
  const bullets = ["- src/a/** — no backticks", "- `src/b/**`", "- `src/c/**` —", "- `/etc/**` — absolute", "- `../x/**` — escapes", "- `src/{a,b}/**` — braces", "- `src\\\\a` — backslash", "- `C:/x` — drive"];
  const { zones, invalid } = parseCriticalZones(`## Critical zones\n\n${bullets.join("\n")}\n- \`src/ok/**\` — fine\n`);
  assert.deepEqual(zones.map((zone) => zone.glob), ["src/ok/**"]);
  assert.equal(invalid.length, bullets.length);
  const many = Array.from({ length: 40 }, (_, index) => `- \`z${index}/**\` — zone`).join("\n");
  assert.equal(parseCriticalZones(`## Critical zones\n\n${many}\n`).zones.length, 32, "at most 32 zones");
  assert.equal(isAdmittedGlob("a".repeat(201)), false);
});

test("CZ04 glob matching: * stays in one segment, ** crosses segments, a trailing slash means everything below, nothing else is special", () => {
  const match = (glob, path) => globToRegExp(glob).test(path);
  assert.equal(match("src/auth/**", "src/auth/login.mjs"), true);
  assert.equal(match("src/auth/**", "src/auth/deep/x/login.mjs"), true);
  assert.equal(match("src/auth/**", "src/authx/login.mjs"), false);
  assert.equal(match("src/*.mjs", "src/a.mjs"), true);
  assert.equal(match("src/*.mjs", "src/sub/a.mjs"), false);
  assert.equal(match("**/auth.mjs", "auth.mjs"), true);
  assert.equal(match("**/auth.mjs", "a/b/auth.mjs"), true);
  assert.equal(match("src/a?.mjs", "src/ab.mjs"), true);
  assert.equal(match("src/a?.mjs", "src/a/.mjs"), false);
  assert.equal(match("payments/", "payments/card.mjs"), true);
  assert.equal(match("a.b", "aXb"), false, "a dot is a dot");
  assert.equal(match("a+b", "aab"), false, "a plus is a plus");
});

test("CZ05 zonesTouched names each zone the changed paths touch with the paths it matched, and nothing for an untouched zone", () => {
  const { zones } = parseCriticalZones(SPEC);
  const touched = zonesTouched(zones, ["src/auth/login.mjs", "docs\\readme.md", "src/auth/pin.mjs", "payments/card.mjs"]);
  assert.deepEqual(touched.map((zone) => [zone.glob, zone.paths]), [["src/auth/**", ["src/auth/login.mjs", "src/auth/pin.mjs"]], ["payments/", ["payments/card.mjs"]]]);
  assert.deepEqual(zonesTouched(zones, ["docs/readme.md"]), []);
  assert.deepEqual(zonesTouched([], ["src/auth/login.mjs"]), []);
});

test("CZ06 the zones are read from the bound bytes only: a digest that differs, no approval, an unapproved plan or an unreadable blob yield no zone", () => {
  const read = (state, blob = Buffer.from(SPEC, "utf8")) => readSignedSpecZones({ state, readBlob: () => blob });
  const declared = read(stateFor("specs/f/spec.md", SPEC));
  assert.equal(declared.status, "declared");
  assert.equal(declared.specPath, "specs/f/spec.md");
  assert.equal(declared.zones.length, 3);
  assert.equal(read(stateFor("specs/f/spec.md", `${SPEC}\n- \`src/new/**\` — added after the signature\n`)).status, "drift", "signed bytes differ from the candidate's");
  assert.equal(read(stateFor("specs/f/spec.md", SPEC), null).status, "drift", "an unreadable blob is not trusted");
  assert.equal(readSignedSpecZones({ state: stateFor("specs/f/spec.md", SPEC), readBlob: () => { throw new Error("gone"); } }).status, "drift");
  assert.equal(read(stateFor("specs/f/spec.md", SPEC, { planApproved: false })).status, "no-binding");
  for (const state of [null, undefined, {}, { planApproved: true }, { planApproved: true, planApproval: {} }, "x", []]) assert.equal(read(state).status, "no-binding", JSON.stringify(state));
  assert.equal(read(stateFor("specs/f/spec.md", "# Spec\n\nno zones\n"), Buffer.from("# Spec\n\nno zones\n")).status, "none");
  for (const zones of [read(stateFor("specs/f/spec.md", SPEC), null).zones, read(null).zones]) assert.deepEqual(zones, []);
});

test("CZ07 the bound Spec is the plan approval's: the design approval binding of v8 and v9, or the gate digest of v4 with the caller's path; an unsafe path or a short digest is no binding", () => {
  assert.deepEqual(boundSpecOfState(stateFor("specs/f/spec.md", "x")), { path: "specs/f/spec.md", sha256: digest("x") });
  const legacy = { planApproved: true, planApproval: { schema: "pipeline.plan-approval.v4", poGateAuthority: { specSha256: digest("y") } } };
  assert.deepEqual(boundSpecOfState(legacy, "specs/f/spec.md"), { path: "specs/f/spec.md", sha256: digest("y") });
  assert.equal(boundSpecOfState(legacy), null, "no path to read without the caller's");
  assert.equal(boundSpecOfState(stateFor("/abs/spec.md", "x")), null);
  assert.equal(boundSpecOfState({ planApproved: true, planApproval: { designApprovalBinding: { sources: { spec: { path: "specs/f/spec.md", sha256: "abc" } } } } }), null);
});

test("CZ08 the route refusals: an Opus route without a touched signed zone, a normal effort above the cell, nothing for a touched zone", () => {
  const signed = { status: "none", specPath: "specs/f/spec.md", zones: [] };
  const refusal = criticRouteRefusal({ highRisk: false, signed, model: "claude-opus-4-1", effort: "max", normalEffort: "high" });
  assert.equal(refusal.code, "CDP-CRITIC-HIGH-RISK-NO-ZONE");
  assert.match(refusal.reason, /## Critical zones/u);
  assert.match(refusal.reason, /declares no critical zone/u);
  assert.equal(criticRouteRefusal({ highRisk: false, signed: { status: "drift", specPath: "specs/f/spec.md", zones: [] }, model: "opus", normalEffort: "high" }).reason.match(/not the signed bytes/u)?.length, 1);
  assert.equal(criticRouteRefusal({ highRisk: false, signed, model: "sonnet", effort: "max", normalEffort: "high" }).code, "CDP-CRITIC-EFFORT-ABOVE-ROUTE");
  assert.equal(criticRouteRefusal({ highRisk: false, signed, model: "sonnet", effort: "high", normalEffort: "high" }), null);
  assert.equal(criticRouteRefusal({ highRisk: false, signed, model: "sonnet", effort: "turbo", normalEffort: "high" }), null, "an effort outside the ladder is not ordered");
  assert.equal(criticRouteRefusal({ highRisk: false, signed, model: "sonnet", effort: "max", normalEffort: undefined }), null, "no cell, no ceiling");
  assert.equal(criticRouteRefusal({ highRisk: true, signed, model: "opus", effort: "max", normalEffort: "high" }), null);
  assert.equal(criticRouteRefusal({ highRisk: false, signed, model: undefined, effort: undefined, normalEffort: "high" }), null, "nothing requested, nothing refused");
});

test("CZ09 helpers: the effort ladder and the Opus name test", () => {
  assert.deepEqual(["low", "medium", "high", "xhigh", "max", "turbo", undefined].map(effortRank), [0, 1, 2, 3, 4, -1, -1]);
  assert.equal(effortRank(" HIGH "), 2);
  for (const model of ["opus", "Opus", "claude-opus-4-1", "claude-opus"]) assert.equal(isOpusModel(model), true, model);
  for (const model of ["sonnet", "claude-sonnet-5-5", "opusx", "magnopus", "", undefined, 5]) assert.equal(isOpusModel(model), false, String(model));
});
