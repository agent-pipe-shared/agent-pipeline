// SPDX-License-Identifier: SUL-1.0
// C72 W3-P2 pins (AC-264 binding, B7, PO decision 2026-11-29 "check at design time", module keying decided 2026-11-30): a dependency the approved design declares
// between two modules enters architecture/boundary-policy.json as a module-pair entry in the approve-plan transaction, and the boundary check admits a file import
// by the owning modules of the importing and of the imported file. Cases come from the intake row and the decision, never from the implementation.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import * as fxt from "../architecture-prospective-materialization.fixture.mjs";
import * as ps from "../../scripts/pipeline-state.mjs";
import { checkArchitectureBoundaries } from "../../scripts/architecture-boundary-check.mjs";
import { parseArchitectureDesign } from "../architecture-design.mjs";

const POLICY = "architecture/boundary-policy.json";
const KEPT = { rule: "unowned-path", path: "tools/kept.mjs", reason: "accepted when the boundary check was adopted" };
const sha = (text) => createHash("sha256").update(text).digest("hex");
const module_ = (id, deps) => ({ id, responsibility: `Own ${id}`, nonResponsibilities: ["No external authority"], ownedPaths: [`src/${id}/**`], publicContracts: [`src/${id}/index.mjs`],
  allowedDependencies: deps, authorityEffects: [], verificationEntryPoints: [`tests/${id}.test.mjs`], adrReferences: [] });
const design = { schema: "pipeline.architecture-design.v1", repositoryKind: "greenfield",
  disposition: { decision: "approved-scoped", scope: ["specs/", "architecture/", "src/", "tests/"], rationale: "Synthetic design that declares app -> core" },
  modules: [module_("core", []), module_("app", ["core"])], implementationSurface: ["src/core/index.mjs", "src/app/index.mjs"],
  fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "synthetic-pair", revision: 1, allowedBoundaryCrossings: [], antiFragmentationPolicy: { decision: "bounded" } } };
// The stock fixture design has one module and no dependency; `bindProposals` runs after the PRD is written and before the review receipt hashes it.
const withDesign = (policy) => (f) => {
  const text = fxt.bytes(f, fxt.PLAN).toString("utf8").replace(/(```pipeline-architecture-design\n)[\s\S]*?(\n```)/u, `$1${JSON.stringify(design)}$2`);
  fxt.write(f, fxt.PLAN, text);
  if (policy !== null) fxt.write(f, POLICY, `${JSON.stringify(policy, null, 2)}\n`);
};
const present = (policy) => fxt.makeFixture("signature", { stage: "presented", bindProposals: withDesign(policy) });
const adopted = () => ({ schema: "pipeline.architecture-boundary-policy.v1", lineBound: 1000, excludedPaths: [], exceptions: [KEPT] });
const approve = (f) => fxt.must(f, ["approve-plan", "--by", "synthetic-po", "--design-approval-request", f.requestPath]);
const designDigest = (f) => sha(`${JSON.stringify(parseArchitectureDesign(fxt.bytes(f, fxt.PLAN).toString("utf8")), null, 2)}\n`);
const policyOf = (f) => JSON.parse(fxt.bytes(f, POLICY));
const concept = (id, deps) => `---\ntype: Governed Module\nid: ${id}\nresponsibility: ${id} module\nnonResponsibilities: []\nownedPaths:\n  - src/${id}/**\npublicContracts: []\nallowedDependencies:${deps.length ? `\n${deps.map((d) => `  - ${d}`).join("\n")}` : " []"}\nauthorityEffects: []\nverificationEntryPoints: []\nadrReferences: []\n---\n\n# ${id}\n`;
// The map of an ADOPTED repository: both modules exist, app does not yet list core (the design adds that dependency).
function arrangeAdoptedTree(f, files) {
  rmSync(join(f.dir, "architecture/map/inventory.json"), { force: true });
  fxt.write(f, "architecture/map/index.md", "# Map\n");
  fxt.write(f, "architecture/map/app.md", concept("app", []));
  fxt.write(f, "architecture/map/core.md", concept("core", []));
  for (const [path, text] of Object.entries(files)) fxt.write(f, path, text);
  return () => checkArchitectureBoundaries({ rootDir: f.dir }, { listFiles: () => Object.keys(files) });
}
const IMPORT = { "src/app/main.mjs": 'import { x } from "../core/x.mjs";\nexport const y = x;\n', "src/core/x.mjs": "export const x = 1;\n" };
const refuse = (f, argv, deps = {}) => {
  const logs = [], old = { log: console.log, error: console.error };
  console.log = console.error = (...args) => logs.push(args.map(String).join(" "));
  let status;
  try { status = ps.run(argv, { dir: f.dir, now: () => fxt.AT, ...deps }); } finally { Object.assign(console, old); }
  return { status, text: logs.join("\n") };
};
const forbidden = (result) => result.violations.filter((v) => v.rule === "forbidden-dependency").map((v) => `${v.file} -> ${v.target}`);

test("B7: a design that declares app -> core, once approved, admits the file import app -> core by module ownership (refused before the approval)", () => {
  const f = present(adopted());
  const check = arrangeAdoptedTree(f, IMPORT);
  assert.deepEqual(forbidden(check()), ["src/app/main.mjs -> src/core/x.mjs"], "SETUP before the approval the import is a forbidden dependency");
  approve(f);
  assert.equal(fxt.state(f).planApproved, true);
  const after = check();
  assert.equal(after.status, "pass", JSON.stringify(after.violations));
  assert.deepEqual(forbidden(after), []);
});

test("B7: approve-plan writes the module pair into the policy inside the transaction and keeps every existing entry byte-for-byte", () => {
  const f = present(adopted());
  approve(f);
  const policy = policyOf(f);
  assert.deepEqual(policy.modulePairs, [{ from: "app", to: "core", origin: "design-approval", designDigest: designDigest(f) }]);
  assert.deepEqual(policy.exceptions, [KEPT], "a file-keyed exception is unchanged");
  assert.equal(policy.lineBound, 1000);
});

test("B7: a re-approval replaces the entries of the earlier design, keeps the file-keyed exceptions, and an unchanged design writes nothing", () => {
  const stale = { from: "core", to: "app", origin: "design-approval", designDigest: "c".repeat(64) };
  const f = present({ ...adopted(), modulePairs: [stale] });
  approve(f);
  assert.deepEqual(policyOf(f).modulePairs, [{ from: "app", to: "core", origin: "design-approval", designDigest: designDigest(f) }], "the stale entry of the earlier design is gone");
  assert.deepEqual(policyOf(f).exceptions, [KEPT]);
  // The same design again: no target, so the bytes are untouched (idempotent).
  const same = present({ ...adopted(), modulePairs: [{ from: "app", to: "core", origin: "design-approval", designDigest: "d".repeat(64) }] });
  const digest = designDigest(same), seeded = { ...adopted(), modulePairs: [{ from: "app", to: "core", origin: "design-approval", designDigest: digest }] };
  const keep = present(seeded), bytes = fxt.bytes(keep, POLICY);
  approve(keep);
  assert.deepEqual(fxt.bytes(keep, POLICY), bytes);
});

test("B7: a refused approval leaves the policy exactly as it was (all or nothing)", () => {
  const f = present(adopted());
  const before = fxt.bytes(f, POLICY);
  const result = refuse(f, ["approve-plan", "--by", "synthetic-po", "--design-approval-request", f.requestPath], { persistAcceptedContractEnvelope: () => ({ ok: false, code: "TEST-INJECTED" }) });
  assert.notEqual(result.status, 0, result.text);
  assert.notEqual(fxt.state(f).planApproved, true);
  assert.deepEqual(fxt.bytes(f, POLICY), before);
});

test("B7: an entry of a design that is no longer the approved one is stale and admits nothing", () => {
  const f = present(adopted());
  const check = arrangeAdoptedTree(f, IMPORT);
  approve(f);
  assert.equal(check().status, "pass", "SETUP the active entry admits the import");
  // The approved PRD changes after the approval: the approval no longer binds those bytes, so no design is active and the entry (bound to the old digest) is ignored.
  fxt.write(f, fxt.PLAN, `${fxt.bytes(f, fxt.PLAN).toString("utf8")}\nA late edit.\n`);
  assert.deepEqual(forbidden(check()), ["src/app/main.mjs -> src/core/x.mjs"]);
});

test("B7: a pair the approved design does not declare is never admitted, even with the active digest", () => {
  const f = present(adopted());
  const check = arrangeAdoptedTree(f, { ...IMPORT, "src/core/y.mjs": 'import { z } from "../app/z.mjs";\nexport const w = z;\n', "src/app/z.mjs": "export const z = 1;\n" });
  approve(f);
  const policy = policyOf(f);
  assert(Array.isArray(policy.modulePairs), "SETUP approve-plan wrote the declared pair");
  policy.modulePairs.push({ from: "core", to: "app", origin: "design-approval", designDigest: designDigest(f) });
  fxt.write(f, POLICY, `${JSON.stringify(policy, null, 2)}\n`);
  assert.deepEqual(forbidden(check()), ["src/core/y.mjs -> src/app/z.mjs"], "only the declared direction is admitted");
});

test("B7: with no approved design (no State) a module pair entry is inert", () => {
  const f = present(adopted());
  const check = arrangeAdoptedTree(f, IMPORT);
  approve(f);
  rmSync(join(f.dir, fxt.stateRelative(f)));
  assert.deepEqual(forbidden(check()), ["src/app/main.mjs -> src/core/x.mjs"]);
});

test("B7: a first greenfield approval writes no policy (the map the materializer writes carries the dependency) and materialize-architecture still succeeds", () => {
  const f = present(null);
  approve(f);
  assert(!existsSync(join(f.dir, POLICY)), "no policy is created ahead of the first materialization (it would make the scaffold an existing estate)");
  fxt.must(f, ["materialize-architecture"]);
  mkdirSync(dirname(join(f.dir, "src/app/main.mjs")), { recursive: true });
  for (const [path, text] of Object.entries(IMPORT)) fxt.write(f, path, text);
  const result = checkArchitectureBoundaries({ rootDir: f.dir }, { listFiles: () => Object.keys(IMPORT) });
  assert.deepEqual(forbidden(result), [], "the materialized map lists app -> core");
});
