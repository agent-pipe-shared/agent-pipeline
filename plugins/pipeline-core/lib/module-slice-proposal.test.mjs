// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { deliversModuleSlice, moduleCorrectionNotice, moduleDispatchScope, nextModuleSliceId, readPrdModules } from "./module-dispatch-scope.mjs";
import { MODULE_SLICE_PROPOSAL_SCHEMA, proposeSlicesFromModules } from "./module-slice-proposal.mjs";
import { run as runProposal } from "../scripts/module-slice-proposal.mjs";
import { runCli } from "../scripts/slice-queue.mjs";
import * as proposalLib from "./module-slice-proposal.mjs";
import * as queueLib from "./slice-queue.mjs";
import { scopesOverlap, validateSliceQueue } from "./slice-queue.mjs";

// Reached through the namespace so a missing export fails the case that states it instead of the whole file at link time.
const SERIAL_DEPTH_DEFINITION = queueLib.SERIAL_DEPTH_DEFINITION;

const roots = [];
test.after(() => { for (const dir of roots) rmSync(dir, { recursive: true, force: true }); });
const tempDir = () => { const dir = mkdtempSync(join(tmpdir(), "msp-")); roots.push(dir); return dir; };

const mod = (id, ownedPaths, allowedDependencies = []) => ({ id, ownedPaths, allowedDependencies });

test("MSP1: independent modules share wave 0, a dependent module follows the module it depends on", () => {
  const proposal = proposeSlicesFromModules([mod("api", ["src/api/**"], ["core"]), mod("core", ["src/core/**"]), mod("docs", ["docs/**"])]);
  assert.equal(proposal.ok, true);
  assert.equal(proposal.schema, MODULE_SLICE_PROPOSAL_SCHEMA);
  assert.deepEqual(proposal.waves, [["slice-core", "slice-docs"], ["slice-api"]]);
  const api = proposal.slices.find((slice) => slice.moduleId === "api");
  assert.deepEqual(api.dependsOn, ["slice-core"]);
  assert.deepEqual(api.writeScope, ["src/api/**"]);
  assert.deepEqual(proposal.serialized, []);
});

test("MSP2: a long chain gets one wave per link and a diamond joins after both branches", () => {
  const chain = proposeSlicesFromModules([mod("c", ["src/c/**"], ["b"]), mod("b", ["src/b/**"], ["a"]), mod("a", ["src/a/**"])]);
  assert.deepEqual(chain.waves, [["slice-a"], ["slice-b"], ["slice-c"]]);
  const diamond = proposeSlicesFromModules([mod("top", ["src/top/**"], ["left", "right"]), mod("left", ["src/left/**"], ["base"]), mod("right", ["src/right/**"], ["base"]), mod("base", ["src/base/**"])]);
  assert.deepEqual(diamond.waves, [["slice-base"], ["slice-left", "slice-right"], ["slice-top"]]);
});

// C68 D17 (PO tile 2026-11-27): modules whose owned paths overlap are no longer chained one after the other, they are bundled into ONE
// slice. MSP3 keeps its invariant (no slice of a wave writes a path another slice of that wave writes) and states it for every pair of
// slices; only the mechanism it pinned (a `serialized` edge, a second wave) is replaced by the briefed bundle.
test("MSP3: modules with overlapping owned paths are bundled into one slice, also when a dependency already orders them; no two slices write the same path", () => {
  const overlapping = proposeSlicesFromModules([mod("a", ["src/**"]), mod("b", ["src/b/**"]), mod("c", ["docs/**"])]);
  assert.equal(overlapping.ok, true);
  assert.deepEqual(overlapping.serialized, [], "nothing is serialized any more");
  assert.deepEqual(overlapping.waves, [["slice-a", "slice-c"]]);
  assert.deepEqual(overlapping.bundled, [{ slice: "slice-a", modules: ["a", "b"], reason: "owned paths overlap" }]);
  const bundle = overlapping.slices.find((slice) => slice.id === "slice-a");
  assert.deepEqual(bundle.bundledModules, ["a", "b"]);
  assert.equal(bundle.moduleId, "a", "the lexicographically first module id names the bundle");
  assert.deepEqual(bundle.writeScope, ["src/**", "src/b/**"]);
  assert.equal(overlapping.slices.find((slice) => slice.id === "slice-c").bundledModules, undefined, "a slice of one module is not a bundle");
  const ordered = proposeSlicesFromModules([mod("a", ["src/**"]), mod("b", ["src/b/**"], ["a"])]);
  assert.deepEqual(ordered.serialized, []);
  assert.deepEqual(ordered.slices.map((slice) => [slice.id, slice.dependsOn]), [["slice-a", []]], "the dependency inside the bundle is internal");
  assert.deepEqual(ordered.bundled, [{ slice: "slice-a", modules: ["a", "b"], reason: "owned paths overlap" }]);
  // No slice of one wave may write a path another slice of the same wave writes; with bundling this holds for every pair of slices.
  for (const proposal of [overlapping, ordered]) {
    for (let i = 0; i < proposal.slices.length; i += 1) for (let j = i + 1; j < proposal.slices.length; j += 1) assert.equal(scopesOverlap(proposal.slices[i].writeScope, proposal.slices[j].writeScope), false);
  }
});

test("MSP4: a dependency cycle is refused with its members, and every invalid input is a typed refusal that never throws", () => {
  const cycle = proposeSlicesFromModules([mod("a", ["src/a/**"], ["b"]), mod("b", ["src/b/**"], ["c"]), mod("c", ["src/c/**"], ["a"]), mod("d", ["src/d/**"])]);
  assert.equal(cycle.ok, false);
  assert.equal(cycle.code, "MSP-CYCLE");
  assert.deepEqual(cycle.members, ["a", "b", "c"]);
  const invalid = [
    undefined, null, [], "x", [null], [{}], [mod("Bad_Id", ["src/**"])], [mod("a", [])], [mod("a", ["/abs/**"])], [mod("a", ["../up/**"])],
    [mod("a", ["src/{x,y}/**"])], [mod("a", ["src/a/**"]), mod("a", ["src/b/**"])], [mod("a", ["src/a/**"], ["ghost"])], [mod("a", ["src/a/**"], ["a"])],
    [{ id: "a", ownedPaths: ["src/**"], allowedDependencies: "b" }], Array.from({ length: 65 }, (_, index) => mod(`m${index}`, [`src/m${index}/**`])),
  ];
  for (const input of invalid) {
    const proposal = proposeSlicesFromModules(input);
    assert.equal(proposal.ok, false, JSON.stringify(input)?.slice(0, 60));
    assert.equal(proposal.code, "MSP-INPUT");
  }
});

test("MSP5: the printed add commands build a queue the queue library accepts, with the dependencies and scopes of the proposal", () => {
  const proposal = proposeSlicesFromModules([mod("api", ["src/api/**", "tests/api/**"], ["core"]), mod("core", ["src/core/**"]), mod("docs", ["docs/guide/**"])]);
  assert.deepEqual(proposal.warnings, []);
  const queue = join(tempDir(), "slice-queue.json");
  let first = true;
  for (const { argv } of proposal.addCommands) {
    const result = runCli([...argv, "--queue", queue, ...(first ? ["--init-feature", "demo"] : [])]);
    assert.equal(result.exit, 0, JSON.stringify(result.output));
    first = false;
  }
  const validated = runCli(["validate", "--queue", queue]);
  assert.equal(validated.exit, 0, JSON.stringify(validated.output));
  assert.equal(validated.output.slices, 3);
});

test("MSP5b: a module that owns a file only the Elephant writes is flagged before the queue refuses it", () => {
  const proposal = proposeSlicesFromModules([mod("docs", ["docs/**"]), mod("core", ["src/core/**"])]);
  assert.equal(proposal.ok, true);
  assert.deepEqual(proposal.warnings.map(({ code, sliceId, surface }) => ({ code, sliceId, surface })), [{ code: "MSP-SHARED-SURFACE", sliceId: "slice-docs", surface: "docs/state.md" }]);
  const refused = runCli([...proposal.addCommands.find((command) => command.sliceId === "slice-docs").argv, "--queue", join(tempDir(), "q.json"), "--init-feature", "demo"]);
  assert.equal(refused.exit, 3, "the queue library really refuses what the warning names");
  assert.equal(refused.output.code, "SQ-SHARED-SURFACE");
});

test("MSP6: the script reads the design of a PRD, proposes from its modules and refuses a missing, unsafe or invalid input", () => {
  const dir = tempDir();
  const design = {
    schema: "pipeline.architecture-design.v1", repositoryKind: "greenfield",
    disposition: { decision: "approved-scoped", scope: ["specs/", "src/", "tests/", "architecture/"], rationale: "fixture" },
    modules: ["core", "api"].map((id) => ({
      id, responsibility: `the ${id} module`, nonResponsibilities: [], ownedPaths: [`src/${id}/**`], publicContracts: [`src/${id}/index.mjs`],
      allowedDependencies: id === "api" ? ["core"] : [], authorityEffects: [], verificationEntryPoints: [`tests/${id}.test.mjs`], adrReferences: [],
    })),
    implementationSurface: ["src/core/index.mjs", "src/api/index.mjs"],
    fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "fixture", revision: 1, allowedBoundaryCrossings: [], antiFragmentationPolicy: { minimumModuleFiles: 1 } },
  };
  mkdirSync(join(dir, "specs"), { recursive: true });
  writeFileSync(join(dir, "specs", "prd.md"), `# PRD\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(design, null, 2)}\n\`\`\`\n`);
  const ok = runProposal(["--prd", "specs/prd.md", "--root", dir]);
  assert.equal(ok.exit, 0, JSON.stringify(ok.output));
  assert.deepEqual(ok.output.waves, [["slice-core"], ["slice-api"]]);
  writeFileSync(join(dir, "specs", "no-design.md"), "# PRD without a design block\n");
  const missing = runProposal(["--prd", "specs/no-design.md", "--root", dir]);
  assert.equal(missing.exit, 3);
  assert.equal(missing.output.code, "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED");
  symlinkSync(join(dir, "specs", "prd.md"), join(dir, "specs", "link.md"));
  for (const argv of [[], ["--prd"], ["--prd", "specs/prd.md", "--prd", "specs/prd.md", "--root", dir], ["--prd", "../outside.md", "--root", dir], ["--prd", join(dir, "specs", "prd.md"), "--root", dir],
    ["--prd", "specs/absent.md", "--root", dir], ["--prd", "specs/link.md", "--root", dir], ["--other", "x"]]) {
    const refused = runProposal(argv);
    assert.equal(refused.exit, 2, JSON.stringify(argv));
    assert.equal(refused.output.code, "MSP-USAGE");
  }
});

// C68 D17: bundling, serial depth and the cap.
test("MSP7: a bundle is one slice with the union of the owned paths and of the dependencies minus its own members; others depend on the bundle's slice", () => {
  const proposal = proposeSlicesFromModules([
    mod("x", ["src/x/**"], ["core"]), mod("y", ["src/x/y/**"], ["util", "x"]), mod("z", ["src/z/**"], ["y"]),
    mod("core", ["src/core/**"]), mod("util", ["src/util/**"]), mod("w", ["src/x/w.mjs", "docs/w/**"]),
  ]);
  assert.equal(proposal.ok, true, JSON.stringify(proposal));
  assert.deepEqual(proposal.bundled, [{ slice: "slice-w", modules: ["w", "x", "y"], reason: "owned paths overlap" }], "w, x and y are connected through the overlap relation; the first id names the bundle");
  const bundle = proposal.slices.find((slice) => slice.id === "slice-w");
  assert.deepEqual(bundle.bundledModules, ["w", "x", "y"]);
  assert.deepEqual(bundle.writeScope, ["src/x/w.mjs", "docs/w/**", "src/x/**", "src/x/y/**"], "the union in module-id order, every path once");
  assert.deepEqual(bundle.dependsOn, ["slice-core", "slice-util"], "the union of the dependencies minus the bundle's own members (y depends on x)");
  assert.deepEqual(proposal.slices.find((slice) => slice.id === "slice-z").dependsOn, ["slice-w"], "a dependency on any member is a dependency on the bundle's slice");
  assert.deepEqual(proposal.waves, [["slice-core", "slice-util"], ["slice-w"], ["slice-z"]]);
  assert.equal(proposal.serialDepth, 3);
  // The bundle's `add` command carries the union and the dependencies; z's depends on the bundle.
  const add = proposal.addCommands.find((command) => command.sliceId === "slice-w").argv;
  assert.deepEqual(add.filter((_, index) => add[index - 1] === "--write-scope"), bundle.writeScope);
  assert.ok(add.includes("slice-core,slice-util"));
});

test("MSP8: bundling that creates a dependency cycle between slices merges the members of the cycle too, and says so; a cycle already in the declared dependencies is still MSP-CYCLE", () => {
  const proposal = proposeSlicesFromModules([mod("a1", ["src/a/**"], ["b1"]), mod("a2", ["src/a/x/**"]), mod("b1", ["src/b/**"]), mod("b2", ["src/b/y/**"], ["a2"]), mod("c", ["src/c/**"], ["a1"])]);
  assert.equal(proposal.ok, true, JSON.stringify(proposal));
  assert.equal(proposal.slices.length, 2, "a1, a2, b1, b2 are one slice; c follows it");
  assert.deepEqual(proposal.bundled.map((entry) => [entry.slice, entry.modules]), [["slice-a1", ["a1", "a2", "b1", "b2"]]]);
  assert.match(proposal.bundled[0].reason, /cycle/u, "the merge for a cycle is named");
  assert.deepEqual(proposal.slices.find((slice) => slice.id === "slice-c").dependsOn, ["slice-a1"]);
  assert.equal(proposal.serialDepth, 2);
  const declared = proposeSlicesFromModules([mod("a", ["src/a/**"], ["b"]), mod("b", ["src/a/b/**"], ["a"])]);
  assert.equal(declared.code, "MSP-CYCLE", "bundling does not hide a cycle the design already declares");
});

test("MSP9: the proposal reports serialDepth (the number of waves) and criticalPath (one longest chain of slice ids, deterministic), and its cap constant is 3", () => {
  assert.equal(proposalLib.DEFAULT_MAX_SERIAL_DEPTH, 3);
  assert.equal(proposalLib.MAX_SERIAL_DEPTH_LIMIT, 16);
  const independent = proposeSlicesFromModules([mod("a", ["src/a/**"]), mod("b", ["src/b/**"])]);
  assert.equal(independent.serialDepth, 1);
  assert.deepEqual(independent.criticalPath, ["slice-a"]);
  const chain = proposeSlicesFromModules([mod("c", ["src/c/**"], ["b"]), mod("b", ["src/b/**"], ["a"]), mod("a", ["src/a/**"])]);
  assert.equal(chain.serialDepth, chain.waves.length);
  assert.deepEqual(chain.criticalPath, ["slice-a", "slice-b", "slice-c"]);
  const diamond = proposeSlicesFromModules([mod("top", ["src/top/**"], ["left", "right"]), mod("left", ["src/left/**"], ["base"]), mod("right", ["src/right/**"], ["base"]), mod("base", ["src/base/**"])]);
  assert.equal(diamond.serialDepth, 3);
  assert.deepEqual(diamond.criticalPath, ["slice-base", "slice-left", "slice-top"]);
  assert.deepEqual(Object.keys(diamond).slice(-1), ["addCommands"], "the depth fields are printed before the add commands");
  assert.ok(Object.keys(diamond).indexOf("serialDepth") < Object.keys(diamond).indexOf("addCommands"));
});

function designPrd(dir, modules) {
  const design = {
    schema: "pipeline.architecture-design.v1", repositoryKind: "greenfield",
    disposition: { decision: "approved-scoped", scope: ["specs/", "src/", "tests/", "architecture/"], rationale: "fixture" },
    modules: modules.map(({ id, dependencies = [], ownedPaths }) => ({
      id, responsibility: `the ${id} module`, nonResponsibilities: [], ownedPaths: ownedPaths ?? [`src/${id}/**`], publicContracts: [`src/${id}/index.mjs`],
      allowedDependencies: dependencies, authorityEffects: [], verificationEntryPoints: [`tests/${id}.test.mjs`], adrReferences: [],
    })),
    implementationSurface: modules.map(({ id }) => `src/${id}/index.mjs`),
    fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "fixture", revision: 1, allowedBoundaryCrossings: [], antiFragmentationPolicy: { minimumModuleFiles: 1 } },
  };
  mkdirSync(join(dir, "specs"), { recursive: true });
  writeFileSync(join(dir, "specs", "prd.md"), `# PRD\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(design, null, 2)}\n\`\`\`\n`);
}
const CHAIN4 = [{ id: "m1" }, { id: "m2", dependencies: ["m1"] }, { id: "m3", dependencies: ["m2"] }, { id: "m4", dependencies: ["m3"] }];

test("MSP10: the script refuses a plan deeper than the cap with MSP-SERIAL-DEPTH-EXCEEDED (exit 3, the chain, bundling first, then the flag, no add commands); --max-serial-depth raises it", () => {
  const dir = tempDir();
  designPrd(dir, CHAIN4.slice(0, 3));
  const fine = runProposal(["--prd", "specs/prd.md", "--root", dir]);
  assert.equal(fine.exit, 0, JSON.stringify(fine.output));
  assert.equal(fine.output.serialDepth, 3);
  assert.deepEqual(fine.output.criticalPath, ["slice-m1", "slice-m2", "slice-m3"]);
  designPrd(dir, CHAIN4);
  const refused = runProposal(["--prd", "specs/prd.md", "--root", dir]);
  assert.equal(refused.exit, 3, JSON.stringify(refused.output));
  assert.equal(refused.output.ok, false);
  assert.equal(refused.output.code, "MSP-SERIAL-DEPTH-EXCEEDED");
  assert.equal(refused.output.addCommands, undefined, "no add commands on that refusal");
  assert.deepEqual(refused.output.criticalPath, ["slice-m1", "slice-m2", "slice-m3", "slice-m4"]);
  assert.equal(refused.output.serialDepth, 4);
  const text = JSON.stringify(refused.output);
  assert.match(text, /slice-m1 -> slice-m2 -> slice-m3 -> slice-m4/u);
  assert.ok(text.search(/bundl/iu) !== -1 && text.search(/bundl/iu) < text.indexOf("--max-serial-depth"), "bundling is the first repair, the flag the second");
  assert.match(text, /provider-before-consumer/u);
  // C72b D1 (B6, AC-264; PO rule "never let an agent raise the serial depth without a PO record"): no PO-approval route for a depth exists yet, so a cap above the default is refused by
  // name and prints no add commands. The assertions that used to accept `--max-serial-depth 4` and `16` (exit 0, four add commands) are re-pinned to this refusal; the rest of the case is unchanged.
  for (const depth of ["4", "16"]) {
    const raised = runProposal(["--prd", "specs/prd.md", "--max-serial-depth", depth, "--root", dir]);
    assert.equal(raised.exit, 3, JSON.stringify(raised.output));
    assert.equal(raised.output.code, "MSP-SERIAL-DEPTH-PO-REQUIRED", depth);
    assert.equal(raised.output.addCommands, undefined, "no add commands on that refusal");
    assert.match(raised.output.reason, /PO/u);
  }
  assert.equal(runProposal(["--prd", "specs/prd.md", "--max-serial-depth", "3", "--root", dir]).output.code, "MSP-SERIAL-DEPTH-EXCEEDED", "the default cap spelled out is the ordinary refusal");
  for (const bad of [["--max-serial-depth", "0"], ["--max-serial-depth", "17"], ["--max-serial-depth", "x"], ["--max-serial-depth", "2.5"], ["--max-serial-depth"], ["--max-serial-depth", "4", "--max-serial-depth", "4"]]) {
    const usage = runProposal(["--prd", "specs/prd.md", "--root", dir, ...bad]);
    assert.equal(usage.exit, 2, JSON.stringify(bad));
    assert.equal(usage.output.code, "MSP-USAGE");
  }
  // C71-P (W-T10, AC-264): the missing --prd and an invalid --max-serial-depth are named in one MSP-USAGE refusal; the usage line stays its own field.
  const both = runProposal(["--max-serial-depth", "x", "--root", dir]);
  assert.equal(both.exit, 2);
  assert.equal(both.output.code, "MSP-USAGE");
  assert.match(both.output.reason, /--prd <repository-relative path> is missing/u);
  assert.match(both.output.reason, /--max-serial-depth <1-16> is invalid \(got "x"\)/u);
  assert.match(both.output.usage, /^usage: module-slice-proposal\.mjs --prd /u);
  assert.match(runProposal([]).output.reason, /^--prd <repository-relative path> is missing$/u);
  // C75 N1 (T-D1, AC-264 closest accepted criterion; PO tile "serial depth over the cap is approved in chat"): every depth refusal names the ONE approval command (plan digest and depth in it); with the PO's chat approval
  // of exactly this plan and this depth the proposal goes on; a changed plan or a greater depth is another subject and is refused again with its own command. An explicit cap below the default stays honoured.
  assert.match(refused.output.planSha256, /^[a-f0-9]{64}$/u);
  const command = `node <plugin-root>/scripts/slice-queue.mjs approve-serial-depth --plan-sha256 ${refused.output.planSha256} --depth 4 --po-confirmed-in-chat --by "<the name the PO gives>"`;
  assert.equal(refused.output.approveCommand, command);
  assert.ok(refused.output.repair.includes(command), "the repair carries the same one command");
  const raisedBefore = runProposal(["--prd", "specs/prd.md", "--max-serial-depth", "4", "--root", dir]);
  assert.equal(raisedBefore.output.code, "MSP-SERIAL-DEPTH-PO-REQUIRED");
  assert.equal(raisedBefore.output.approveCommand, command, "the PO-REQUIRED refusal names the same one command");
  for (const args of [["init", "-q"], ["config", "user.name", "Fixture"], ["config", "user.email", "fixture@example.invalid"], ["config", "commit.gpgsign", "false"], ["commit", "--allow-empty", "-q", "-m", "fixture"]]) assert.equal(spawnSync("git", ["-C", dir, ...args]).status, 0, args.join(" "));
  assert.equal(queueLib.recordSerialDepthApproval({ root: dir, planSha256: refused.output.planSha256, depth: 3, by: "Pat" }).code, "SQ-SERIAL-DEPTH-APPROVAL-INPUT", "a depth within the cap needs no approval and is not recorded");
  assert.equal(runProposal(["--prd", "specs/prd.md", "--root", dir]).exit, 3, "nothing is recorded yet");
  const recorded = queueLib.recordSerialDepthApproval({ root: dir, planSha256: refused.output.planSha256, depth: 4, by: "Pat" });
  assert.equal(recorded.ok, true, JSON.stringify(recorded));
  assert.equal(recorded.approval.mode, "chat-attributed-unattested");
  assert.equal(recorded.approval.criticalProof, null, "an attribution record, never a proof");
  const approved = runProposal(["--prd", "specs/prd.md", "--root", dir]);
  assert.equal(approved.exit, 0, JSON.stringify(approved.output));
  assert.equal(approved.output.addCommands.length, 4);
  assert.deepEqual([approved.output.serialDepthApproval.mode, approved.output.serialDepthApproval.approvedBy, approved.output.serialDepthApproval.depth], ["chat-attributed-unattested", "Pat", 4]);
  assert.equal(runProposal(["--prd", "specs/prd.md", "--max-serial-depth", "4", "--root", dir]).exit, 0, "with the record the larger cap goes on too");
  assert.equal(runProposal(["--prd", "specs/prd.md", "--max-serial-depth", "2", "--root", dir]).output.code, "MSP-SERIAL-DEPTH-EXCEEDED", "an explicit cap below the default is honoured even with a record");
  designPrd(dir, [...CHAIN4, { id: "m5", dependencies: ["m4"] }]);
  const deeper = runProposal(["--prd", "specs/prd.md", "--root", dir]);
  assert.equal(deeper.exit, 3, "a greater depth makes the record stale");
  assert.equal(deeper.output.serialDepth, 5);
  assert.notEqual(deeper.output.planSha256, refused.output.planSha256);
  assert.match(deeper.output.approveCommand, / --depth 5 /u);
  designPrd(dir, ["n1", "n2", "n3", "n4"].map((id, index) => ({ id, dependencies: index === 0 ? [] : [`n${index}`] })));
  const other = runProposal(["--prd", "specs/prd.md", "--root", dir]);
  assert.equal(other.exit, 3, "another plan of the same depth is not covered");
  assert.notEqual(other.output.planSha256, refused.output.planSha256);
  designPrd(dir, CHAIN4);
  assert.equal(runProposal(["--prd", "specs/prd.md", "--root", dir]).exit, 0, "the original plan is covered again");
  assert.equal(runProposal(["--prd", "specs/prd.md", "--root", dir, "--done", "m1"]).exit, 0, "a delivered module shrinks the chain below the cap: no approval needed");
  // bundling is the repair the refusal names: the same four modules with overlapping paths are one slice and pass the default cap
  designPrd(dir, CHAIN4.map((entry) => ({ ...entry, ownedPaths: [`src/${entry.id}/**`, "src/shared/**"] })));
  const bundled = runProposal(["--prd", "specs/prd.md", "--root", dir]);
  assert.equal(bundled.exit, 0, JSON.stringify(bundled.output));
  assert.equal(bundled.output.serialDepth, 1);
  assert.deepEqual(bundled.output.bundled.map((entry) => entry.modules), [["m1", "m2", "m3", "m4"]]);
});

test("MSP11: the add commands of a bundle build a queue the library accepts without SQ-OVERLAP; the proposal itself never refuses on depth (library callers stay unaffected)", () => {
  const proposal = proposeSlicesFromModules([mod("a", ["src/a/**"]), mod("b", ["src/a/b/**"], ["core"]), mod("core", ["src/core/**"]), mod("top", ["src/top/**"], ["a"])]);
  assert.equal(proposal.ok, true, JSON.stringify(proposal));
  const queue = join(tempDir(), "slice-queue.json");
  let first = true;
  for (const { argv } of proposal.addCommands) {
    const result = runCli([...argv, "--queue", queue, ...(first ? ["--init-feature", "demo"] : [])]);
    assert.equal(result.exit, 0, JSON.stringify(result.output));
    first = false;
  }
  assert.equal(runCli(["validate", "--queue", queue]).exit, 0);
  const deep = proposeSlicesFromModules(CHAIN4.map(({ id, dependencies = [] }) => mod(id, [`src/${id}/**`], dependencies)).concat(mod("m5", ["src/m5/**"], ["m4"])));
  assert.equal(deep.ok, true, "the library answers with the depth; only the script refuses");
  assert.equal(deep.serialDepth, 5);
  const scope = moduleDispatchScope({ modules: CHAIN4.map(({ id, dependencies = [] }) => mod(id, [`src/${id}/**`], dependencies)).concat(mod("m5", ["src/m5/**"], ["m4"])), moduleId: "m1", integratedSliceIds: [] });
  assert.equal(scope.ok, true, "a briefing build never refuses on serial depth");
  // A catch-all bundle of many long module ids still prints an add command the queue accepts (the queue refuses a title over 300 characters).
  const many = Array.from({ length: 24 }, (_, index) => mod(`module-with-a-long-name-${String(index).padStart(2, "0")}`, [`src/m${index}/**`, "src/shared/**"]));
  const large = proposeSlicesFromModules(many);
  assert.equal(large.ok, true, JSON.stringify(large));
  assert.equal(large.slices.length, 1);
  assert.equal(large.slices[0].bundledModules.length, 24);
  assert.ok(large.slices[0].title.length <= 300 && /and \d+ more$/u.test(large.slices[0].title), large.slices[0].title);
  const largeQueue = join(tempDir(), "slice-queue.json");
  const added = runCli([...large.addCommands[0].argv, "--queue", largeQueue, "--init-feature", "demo"]);
  assert.equal(added.exit, 0, JSON.stringify(added.output));
  const bundle = [mod("a", ["src/a/**"]), mod("b", ["src/a/b/**"])];
  const derived = moduleDispatchScope({ modules: bundle, moduleId: "a", integratedSliceIds: [] });
  assert.equal(derived.ok, true, JSON.stringify(derived));
  assert.deepEqual(derived.writeScope, proposeSlicesFromModules(bundle).slices[0].writeScope, "the first member of a bundle derives the bundle's union scope");
});

// QG-04 restatement (C75 T, PO tile T-D1): the cap is lifted by the PO's chat approval (`slice-queue.mjs approve-serial-depth`), never by `--max-serial-depth` alone;
// all three references must name the verb and none may keep the flag as the way to raise the cap. The other assertions are unchanged.
test("MSP12: the three guidance references say that slices writing the same file are one slice, name serialDepth, the cap of 3 and approve-serial-depth (T-D1)", () => {
  for (const name of ["happy-path.md", "design-course.md", "implementation-continuation.md"]) {
    const text = readFileSync(join(import.meta.dirname, "..", "skills", "pipeline-start", "references", name), "utf8").replace(/\s+/gu, " ");
    assert.match(text, /same file are one (?:slice|module)/u, name);
    assert.match(text, /serialDepth/u, name);
    assert.match(text, /cap is 3/u, name);
    assert.match(text, /approve-serial-depth/u, name);
    assert.doesNotMatch(text, /rais(?:ed|es)[^.]*with `--max-serial-depth <n>`/u, `${name}: the flag is no longer the documented route to raise the cap`);
    assert.match(text, /provider-before-consumer/u, name);
  }
});

// C72b D1 (B6 feature half, AC-264): a module may declare the modules it RELEASES; the released modules are implemented after it, exactly as if each listed the releaser in
// `allowedDependencies`. The edge decides the wave, the slice `dependsOn` and the serial depth, so a release is no way around the cap.
test("MSP13: a module's `releases` orders the released modules after it (wave, dependsOn, serialDepth, bundling) and is refused by name when it names an unknown module, itself or loops", () => {
  const released = proposeSlicesFromModules([{ ...mod("core", ["src/core/**"]), releases: ["api", "docs"] }, mod("api", ["src/api/**"]), mod("docs", ["docs/**"], ["api"])]);
  assert.equal(released.ok, true, JSON.stringify(released));
  assert.deepEqual(released.waves, [["slice-core"], ["slice-api"], ["slice-docs"]]);
  assert.deepEqual(released.slices.find((slice) => slice.id === "slice-api").dependsOn, ["slice-core"]);
  assert.deepEqual(released.slices.find((slice) => slice.id === "slice-docs").dependsOn, ["slice-api", "slice-core"]);
  assert.equal(released.serialDepth, 3);
  assert.deepEqual(released.criticalPath, ["slice-core", "slice-api", "slice-docs"]);
  const add = released.addCommands.find((entry) => entry.sliceId === "slice-api").argv;
  assert.deepEqual(add.slice(add.indexOf("--depends-on")), ["--depends-on", "slice-core"], "the add command carries the release as the dependency the queue knows");
  // the same order written as a dependency gives the identical proposal
  const written = proposeSlicesFromModules([mod("core", ["src/core/**"]), mod("api", ["src/api/**"], ["core"]), mod("docs", ["docs/**"], ["api", "core"])]);
  assert.deepEqual(released.slices, written.slices);
  assert.deepEqual(released.waves, written.waves);
  // a release is no way around the depth: four modules chained by releases are a chain of four
  const chain = proposeSlicesFromModules(["m1", "m2", "m3", "m4"].map((id, index, ids) => ({ ...mod(id, [`src/${id}/**`]), ...(index < 3 ? { releases: [ids[index + 1]] } : {}) })));
  assert.equal(chain.ok, true, JSON.stringify(chain));
  assert.equal(chain.serialDepth, 4);
  // a bundle keeps the edge from outside the bundle
  const bundled = proposeSlicesFromModules([{ ...mod("core", ["lib/core/**"]), releases: ["a"] }, mod("a", ["src/**"]), mod("b", ["src/b/**"])]);
  assert.equal(bundled.ok, true, JSON.stringify(bundled));
  assert.deepEqual(bundled.slices.find((slice) => slice.id === "slice-a").dependsOn, ["slice-core"]);
  // mistakes, by name
  for (const [modules, pattern] of [
    [[{ ...mod("a", ["src/a/**"]), releases: ["nope"] }], /module a releases unknown module nope/u],
    [[{ ...mod("a", ["src/a/**"]), releases: ["a"] }], /module a releases itself/u],
    [[{ ...mod("a", ["src/a/**"]), releases: "b" }, mod("b", ["src/b/**"])], /modules\[0\]\.releases must be an array/u],
  ]) {
    const refused = proposeSlicesFromModules(modules);
    assert.equal(refused.ok, false);
    assert.equal(refused.code, "MSP-INPUT");
    assert.match(refused.reason, pattern);
  }
  const loop = proposeSlicesFromModules([{ ...mod("a", ["src/a/**"]), releases: ["b"] }, { ...mod("b", ["src/b/**"]), releases: ["a"] }]);
  assert.equal(loop.code, "MSP-CYCLE");
  assert.equal(proposeSlicesFromModules([{ ...mod("a", ["src/a/**"], ["b"]), releases: ["b"] }, mod("b", ["src/b/**"])]).code, "MSP-CYCLE", "a release against a dependency is a loop");
});

// M1.4 enforcement (candidate 19): the briefing tool derives a dispatch's write scope from the same cut and refuses a scope that crosses it.
const SCOPE_MODULES = [mod("core", ["src/core/**"]), mod("api", ["src/api/**"], ["core"]), mod("docs", ["docs/guide/**"])];

function prdRoot() {
  const dir = tempDir();
  const design = {
    schema: "pipeline.architecture-design.v1", repositoryKind: "greenfield",
    disposition: { decision: "approved-scoped", scope: ["specs/", "src/", "tests/", "architecture/"], rationale: "fixture" },
    modules: ["core", "api"].map((id) => ({
      id, responsibility: `the ${id} module`, nonResponsibilities: [], ownedPaths: [`src/${id}/**`], publicContracts: [`src/${id}/index.mjs`],
      allowedDependencies: id === "api" ? ["core"] : [], authorityEffects: [], verificationEntryPoints: [`tests/${id}.test.mjs`], adrReferences: [],
    })),
    implementationSurface: ["src/core/index.mjs", "src/api/index.mjs"],
    fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "fixture", revision: 1, allowedBoundaryCrossings: [], antiFragmentationPolicy: { minimumModuleFiles: 1 } },
  };
  mkdirSync(join(dir, "specs"), { recursive: true });
  writeFileSync(join(dir, "specs", "prd.md"), `# PRD\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(design, null, 2)}\n\`\`\`\n`);
  return dir;
}

test("MDS1: without paths the scope is the module's owned paths, exactly the write scope the proposal gives that module", () => {
  const derived = moduleDispatchScope({ modules: SCOPE_MODULES, moduleId: "core", integratedSliceIds: [] });
  assert.equal(derived.ok, true, JSON.stringify(derived));
  const proposed = proposeSlicesFromModules(SCOPE_MODULES).slices.find((slice) => slice.moduleId === "core");
  assert.deepEqual(derived.writeScope, proposed.writeScope);
  assert.equal(derived.sliceId, "slice-core");
  assert.equal(derived.wave, 0);
});

test("MDS2: a declared path owned by a different module is refused with the typed code, the owner and a repair", () => {
  const crossing = moduleDispatchScope({ modules: SCOPE_MODULES, moduleId: "core", paths: ["src/core/a.mjs", "src/api/handler.mjs"], integratedSliceIds: [] });
  assert.equal(crossing.ok, false);
  assert.equal(crossing.code, "DBG-MODULE-SCOPE-CROSSES");
  assert.match(crossing.message, /src\/api\/handler\.mjs/u);
  assert.match(crossing.message, /module api/u);
  assert.match(crossing.message, /repair:/u);
  const broad = moduleDispatchScope({ modules: SCOPE_MODULES, moduleId: "core", paths: ["src/**"], integratedSliceIds: [] });
  assert.equal(broad.code, "DBG-MODULE-SCOPE-CROSSES", "a glob that reaches into another module is a crossing too");
  const inside = moduleDispatchScope({ modules: SCOPE_MODULES, moduleId: "core", paths: ["src/core/a.mjs", "tests/core.test.mjs"], integratedSliceIds: [] });
  assert.equal(inside.ok, true, "a path inside the module and a path no module owns are not crossings");
  assert.deepEqual(inside.writeScope, ["src/core/a.mjs", "tests/core.test.mjs"]);
});

test("MDS3: a module whose dependency module has no accepted result is not runnable; the accepted result releases it", () => {
  const blocked = moduleDispatchScope({ modules: SCOPE_MODULES, moduleId: "api", integratedSliceIds: [] });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, "DBG-MODULE-NOT-RUNNABLE");
  assert.match(blocked.message, /slice-core/u);
  assert.match(blocked.message, /repair:/u);
  assert.equal(moduleDispatchScope({ modules: SCOPE_MODULES, moduleId: "api", integratedSliceIds: ["slice-core"] }).ok, true);
  assert.equal(moduleDispatchScope({ modules: SCOPE_MODULES, moduleId: "docs", integratedSliceIds: [] }).ok, true, "a wave-0 module needs no result");
});

test("G20-59: a numbered further attempt delivers its module's slice; another module's slice id or a free id never does", () => {
  assert.equal(deliversModuleSlice("slice-core", "slice-core"), true);
  assert.equal(deliversModuleSlice("slice-core-r2", "slice-core"), true);
  assert.equal(deliversModuleSlice("slice-core-r12", "slice-core"), true);
  assert.equal(deliversModuleSlice("slice-core-r1", "slice-core"), false, "the first attempt is the plain id");
  assert.equal(deliversModuleSlice("slice-1a-core", "slice-core"), false);
  assert.equal(deliversModuleSlice("slice-core-x", "slice-core"), false);
  assert.equal(deliversModuleSlice("slice-core-r2", "slice-core", ["slice-core", "slice-core-r2"]), false,
    "a module whose own id looks like an attempt keeps its own slice");
  assert.equal(moduleDispatchScope({ modules: SCOPE_MODULES, moduleId: "api", integratedSliceIds: ["slice-core-r2"] }).ok, true);
  assert.equal(moduleDispatchScope({ modules: SCOPE_MODULES, moduleId: "api", integratedSliceIds: ["slice-1a-core"] }).code, "DBG-MODULE-NOT-RUNNABLE");
});

// C73 S4a (AC-264 closest accepted criterion; greenfield 2026-11-30, 6x per runner): agents guessed `slice-<module>-fix1` and were refused until they found the rule.
test("C73 S4a: a dispatch id that does not name the module's slice is refused with the rule and the next valid id; a valid id and no id at all are admitted", () => {
  const modules = SCOPE_MODULES;
  assert.equal(nextModuleSliceId("slice-core", []), "slice-core", "no earlier attempt: the plain slice id");
  assert.equal(nextModuleSliceId("slice-core", ["slice-core"]), "slice-core-r2");
  assert.equal(nextModuleSliceId("slice-core", ["slice-core", "slice-core-r2", "slice-core-r3"]), "slice-core-r4");
  assert.equal(nextModuleSliceId("slice-core", ["slice-core-r2"]), "slice-core", "a free plain id comes first");
  const first = moduleDispatchScope({ modules, moduleId: "core", id: "slice-core-fix1", integratedSliceIds: [] });
  assert.equal(first.ok, false);
  assert.equal(first.code, "DBG-MODULE-SLICE-ID");
  assert.match(first.message, /repair: set "id" to slice-core\b/u, "names one concrete id");
  assert.match(first.message, /slice-core-r2, slice-core-r3/u, "names the rule of a further attempt");
  assert.equal(first.nextSliceId, "slice-core");
  const again = moduleDispatchScope({ modules, moduleId: "core", id: "slice-core-fix1", integratedSliceIds: [], usedSliceIds: ["slice-core"] });
  assert.equal(again.nextSliceId, "slice-core-r2", "an id the queue already holds is not offered again");
  assert.match(again.message, /repair: set "id" to slice-core-r2\b/u);
  const delivered = moduleDispatchScope({ modules, moduleId: "core", id: "slice-1a-core", integratedSliceIds: ["slice-core"] });
  assert.equal(delivered.nextSliceId, "slice-core-r2", "a delivered slice id is not offered again");
  const foreign = moduleDispatchScope({ modules, moduleId: "core", id: "slice-api", integratedSliceIds: [] });
  assert.equal(foreign.code, "DBG-MODULE-SLICE-ID", "another module's slice id is not this module's");
  for (const id of ["slice-core", "slice-core-r2", "slice-core-r17"]) assert.equal(moduleDispatchScope({ modules, moduleId: "core", id, integratedSliceIds: [] }).ok, true, id);
  assert.equal(moduleDispatchScope({ modules, moduleId: "core", integratedSliceIds: [] }).ok, true, "a call that names no id keeps its result");
  const waiting = moduleDispatchScope({ modules, moduleId: "api", id: "slice-api-fix1", integratedSliceIds: [] });
  assert.equal(waiting.code, "DBG-MODULE-NOT-RUNNABLE", "the wave order is judged before the id, as it always was");
});

// C73 S4a (Codex greenfield after a plugin update): the accepted results were unreadable, the refusal named only the slices to deliver.
// C73 S4d (item 3, AC-264; Codex greenfield 070_15: the shell module reached correction slice r10 with no signal): the round is the numeric suffix of a module's further attempt id; from round 4 on the
// build prints one report-only notice naming the earlier rounds and the three options. Never a stop: the answer is data, not a refusal.
test("C73-S4d (3) the correction round of a module slice id is read from its -rN suffix and a notice exists from round 4 on, naming the earlier rounds and the three options", () => {
  for (const id of ["slice-shell", "slice-shell-r2", "slice-shell-r3"]) assert.equal(moduleCorrectionNotice("shell", id), null, `${id}: below round 4 nothing is said`);
  const notice = moduleCorrectionNotice("shell", "slice-shell-r4");
  assert.equal(notice.round, 4);
  assert.equal(notice.moduleId, "shell");
  assert.equal(notice.sliceId, "slice-shell");
  assert.deepEqual(notice.earlierRounds, ["slice-shell", "slice-shell-r2", "slice-shell-r3"]);
  assert.equal(notice.message, "correction round 4 for module shell: earlier rounds slice-shell, slice-shell-r2, slice-shell-r3; options: split the slice, a design review of the module, a PO tile");
  const tenth = moduleCorrectionNotice("shell", "slice-shell-r10");
  assert.equal(tenth.round, 10);
  assert.deepEqual(tenth.earlierRounds, ["slice-shell", ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `slice-shell-r${n}`)]);
  assert.match(tenth.message, /^correction round 10 for module shell: earlier rounds slice-shell, slice-shell-r2, .*, slice-shell-r9; options: /u);
  for (const bad of [undefined, null, 7, "", "slice-shell-r1", "slice-shell-r0", "slice-shell-r1000", "slice-shell-r04", "slice-shell-rx", "-r5"]) assert.equal(moduleCorrectionNotice("shell", bad), null, `${String(bad)}: no round, no notice`);
  assert.equal(moduleCorrectionNotice(undefined, "slice-shell-r5"), null, "a package without a module is no module correction");
  assert.equal(moduleCorrectionNotice("shell", "slice-shell-r5").sliceId, "slice-shell");
  assert.doesNotThrow(() => moduleCorrectionNotice({}, {}));
});

// C74 W4b (S4c, AC-264 closest accepted criterion): the delta round's per-feature notice and the module's per-slice notice are ONE counter with ONE notice-once rule per slice (the same marker under scratch/).
test("C74 W4b S4c: a correction notice is shown once per round and slice through one counter shared by the delta round and the module id, keeping each text's facts", async () => {
  const { correctionNoticeOnce } = await import("./module-dispatch-scope.mjs");
  const files = {};
  const store = { exists: (path) => Object.hasOwn(files, path), readText: (path) => files[path], writeText: (path, text) => { files[path] = text; } };
  assert.equal(moduleCorrectionNotice("shell", "slice-shell-r4", store).round, 4);
  assert.equal(moduleCorrectionNotice("shell", "slice-shell-r4", store), null, "the same round of the same slice is announced once");
  assert.equal(moduleCorrectionNotice("shell", "slice-shell-r4").round, 4, "without a store every call keeps the notice, as before");
  assert.equal(moduleCorrectionNotice("shell", "slice-shell-r4").round, 4);
  const fifth = moduleCorrectionNotice("shell", "slice-shell-r5", store);
  assert.equal(fifth.round, 5, "the next round is a new notice");
  assert.deepEqual(fifth.earlierRounds, ["slice-shell", "slice-shell-r2", "slice-shell-r3", "slice-shell-r4"], "the module text keeps its facts");
  assert.equal(moduleCorrectionNotice("api", "slice-api-r4", store).round, 4, "another slice has its own count");
  assert.deepEqual(JSON.parse(files["scratch/critic-delta-notice-slice-shell.json"]), { slice: "slice-shell", round: 5 }, "the one marker the delta round also writes");
  assert.equal(correctionNoticeOnce({ round: 5, slice: "slice-shell" }, "slice-shell", store), null, "the delta round on the same slice and round says nothing a second time");
  assert.equal(correctionNoticeOnce({ round: 6, slice: "slice-shell" }, "slice-shell", store).round, 6);
  assert.equal(moduleCorrectionNotice("shell", "slice-shell-r6", store), null, "and the module id of that round is covered by the delta announcement");
  const noMarker = { exists: () => { throw new Error("unreadable"); }, readText: () => "", writeText: () => {} };
  assert.equal(correctionNoticeOnce({ round: 4 }, "f", noMarker).round, 4, "a marker that cannot be read prints the notice again, never stops");
  assert.equal(correctionNoticeOnce({ round: 4 }, "../x", store).round, 4, "an unusable slice name keeps the notice");
});

test("C73 S4a: DBG-MODULE-NOT-RUNNABLE names the one repair for slices that were delivered but whose accepted result is unreadable", () => {
  const blocked = moduleDispatchScope({ modules: SCOPE_MODULES, moduleId: "api", integratedSliceIds: [] });
  assert.equal(blocked.code, "DBG-MODULE-NOT-RUNNABLE");
  assert.match(blocked.message, /routine-repair\.mjs run heal --root <root> --reason "<why>"/u);
  assert.match(blocked.message, /--no-goldfish-running only when no Goldfish runs/u);
  assert.match(blocked.message, /plugin update/u);
  assert.deepEqual(blocked.waitingFor, ["slice-core"], "the typed field the caller reads is unchanged");
});

test("MDS4: an unknown module, an invalid cut and a malformed call are typed refusals that never throw", () => {
  assert.equal(moduleDispatchScope({ modules: SCOPE_MODULES, moduleId: "nope", integratedSliceIds: [] }).code, "DBG-MODULE-UNKNOWN");
  const cycle = [mod("a", ["src/a/**"], ["b"]), mod("b", ["src/b/**"], ["a"])];
  assert.equal(moduleDispatchScope({ modules: cycle, moduleId: "a", integratedSliceIds: [] }).code, "DBG-MODULE-CUT-INVALID");
  assert.equal(moduleDispatchScope({ modules: "nope", moduleId: "a" }).ok, false);
  assert.equal(moduleDispatchScope({}).ok, false);
});

test("MDS5: the proposal tool and the briefing reader agree on the cut and on the scope of every module of one PRD", () => {
  const dir = prdRoot();
  const read = readPrdModules(dir, "specs/prd.md");
  assert.equal(read.ok, true, JSON.stringify(read));
  const proposal = runProposal(["--prd", "specs/prd.md", "--root", dir]).output;
  for (const slice of proposal.slices) {
    const derived = moduleDispatchScope({ modules: read.modules, moduleId: slice.moduleId, integratedSliceIds: proposal.slices.map((entry) => entry.id) });
    assert.equal(derived.ok, true, JSON.stringify(derived));
    assert.deepEqual(derived.writeScope, slice.writeScope, `module ${slice.moduleId}`);
    assert.equal(derived.wave, slice.wave);
  }
  writeFileSync(join(dir, "specs", "no-design.md"), "# PRD without a design block\n");
  assert.equal(readPrdModules(dir, "specs/no-design.md").code, "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED");
  assert.equal(readPrdModules(dir, "../outside.md").code, "DBG-MODULE-PLAN-UNREADABLE");
  assert.equal(readPrdModules(dir, "specs/absent.md").code, "DBG-MODULE-PLAN-UNREADABLE");
});

// C75 G R-23 (greenfield 070_15, Codex; AC-264 is the closest accepted criterion, PRD and Spec unchanged): the queue and the architecture proposal counted the chain
// Storage -> Shopping -> Meals -> App differently. Both call one function, but the queue excludes the slices that are done, while the proposal could not be told which modules
// are. The definition is stated once (slice-queue-support) and both sides apply it: the proposal takes `doneModules` (script: `--done`), and both refusals carry the text.
const chainModules = () => CHAIN4.map(({ id, dependencies = [] }) => mod(id, [`src/${id}/**`], dependencies));

test("MSP14: the proposal and the queue count serial depth by one stated definition: done slices are not counted, on either side", () => {
  assert.equal(typeof SERIAL_DEPTH_DEFINITION, "string");
  assert.match(SERIAL_DEPTH_DEFINITION, /not done or cancelled/u);
  assert.match(SERIAL_DEPTH_DEFINITION, /bundle/u);
  assert.match(SERIAL_DEPTH_DEFINITION, /releases/u);
  const all = proposeSlicesFromModules(chainModules());
  assert.equal(all.serialDepth, 4);
  assert.equal(all.serialDepthDefinition, SERIAL_DEPTH_DEFINITION);
  const rest = proposeSlicesFromModules(chainModules(), { doneModules: ["m1"] });
  assert.equal(rest.serialDepth, 3, "a done module no longer serializes anything");
  assert.deepEqual(rest.criticalPath, ["slice-m2", "slice-m3", "slice-m4"]);
  assert.equal(proposeSlicesFromModules(chainModules(), { doneModules: ["m1", "m2", "m3", "m4"] }).serialDepth, 0);
  assert.equal(proposeSlicesFromModules(chainModules(), { doneModules: ["nope"] }).code, "MSP-INPUT");
  assert.equal(proposeSlicesFromModules(chainModules(), { doneModules: "m1" }).code, "MSP-INPUT");
  // The queue measures the same chain by the same rule: depth 4 over four open slices, depth 3 once slice-m1 is done.
  const queuePath = join(tempDir(), "slice-queue.json");
  for (const [index, { argv }] of all.addCommands.slice(0, 3).entries()) assert.equal(runCli([...argv, "--queue", queuePath, ...(index === 0 ? ["--init-feature", "demo"] : [])]).exit, 0);
  const refused = runCli([...all.addCommands[3].argv, "--queue", queuePath]);
  assert.equal(refused.exit, 3, JSON.stringify(refused.output));
  assert.equal(refused.output.code, "SQ-SERIAL-DEPTH");
  assert.equal(refused.output.serialDepth, 4);
  assert.equal(refused.output.serialDepthDefinition, SERIAL_DEPTH_DEFINITION, "the queue refusal states the same definition");
  const queue = JSON.parse(readFileSync(queuePath, "utf8"));
  const fourth = { ...structuredClone(queue.slices.at(-1)), id: "slice-m4", title: "Implement module m4", dependsOn: ["slice-m3"], writeScope: ["src/m4/**"] };
  queue.slices.push(fourth);
  const depthOf = (options) => validateSliceQueue(queue, options).warnings.find((warning) => warning.code === "SQ-SERIAL-DEPTH")?.serialDepth ?? 0;
  assert.equal(depthOf({}), 4);
  assert.equal(depthOf({ terminalIds: ["slice-m1"] }), 0, "with slice-m1 done the queue is back at the cap of 3, exactly the proposal's count over the open modules");
  const dir = tempDir();
  designPrd(dir, CHAIN4);
  const open = runProposal(["--prd", "specs/prd.md", "--root", dir]);
  assert.equal(open.exit, 3, JSON.stringify(open.output));
  assert.equal(open.output.code, "MSP-SERIAL-DEPTH-EXCEEDED");
  assert.equal(open.output.serialDepthDefinition, SERIAL_DEPTH_DEFINITION, "the script refusal states the same definition");
  const reproposed = runProposal(["--prd", "specs/prd.md", "--done", "m1", "--root", dir]);
  assert.equal(reproposed.exit, 0, JSON.stringify(reproposed.output));
  assert.equal(reproposed.output.serialDepth, 3);
  assert.equal(runProposal(["--prd", "specs/prd.md", "--done", "m9", "--root", dir]).exit, 3, "an unknown done module is refused, never ignored");
  assert.equal(runProposal(["--prd", "specs/prd.md", "--done", "m1", "--done", "m2", "--root", dir]).exit, 2, "a repeated flag is a usage error");
});

// C75 G R-19 (greenfield 070_15, Codex; PO tile: early app shell, no own PO gate): the first integrated, testable path appeared after eight implementation jobs.
// The plan reports the integrating slice (the one slice nothing depends on) and how many open slices precede it beyond the foundation (wave 0); more than one is
// not a refusal, it is a named notice with the repair, so the check never stops a plan and never asks the PO for anything.
test("MSP15: the proposal checks that a thin end-to-end shell follows the foundation; a late shell is reported with its repair and never refuses", () => {
  const late = proposeSlicesFromModules(chainModules());
  assert.equal(late.earlyShell.applicable, true);
  assert.equal(late.earlyShell.ok, false);
  assert.equal(late.earlyShell.shellSlice, "slice-m4");
  assert.deepEqual(late.earlyShell.foundation, ["slice-m1"]);
  assert.deepEqual(late.earlyShell.beforeShell, ["slice-m2", "slice-m3"]);
  assert.match(late.earlyShell.repair, /thin shell/u);
  assert.match(late.earlyShell.repair, /no PO gate/u);
  assert.equal(late.ok, true, "the notice never refuses");
  assert.deepEqual(late.warnings, [], "it is its own field, not a shared-surface warning");
  const early = proposeSlicesFromModules([mod("base", ["src/base/**"]), mod("meals", ["src/meals/**"], ["base"]), mod("app", ["src/app/**"], ["meals", "base"])]);
  assert.deepEqual(early.earlyShell, { applicable: true, ok: true, shellSlice: "slice-app", foundation: ["slice-base"], beforeShell: ["slice-meals"] }, "foundation, one module, then the shell");
  // Not applicable: independent modules, two integrating slices, fewer than three slices.
  for (const modules of [[mod("a", ["src/a/**"]), mod("b", ["src/b/**"]), mod("c", ["src/c/**"])], [mod("base", ["src/base/**"]), mod("x", ["src/x/**"], ["base"]), mod("y", ["src/y/**"], ["base"])], [mod("a", ["src/a/**"]), mod("b", ["src/b/**"], ["a"])]]) {
    const proposal = proposeSlicesFromModules(modules);
    assert.equal(proposal.earlyShell.applicable, false, JSON.stringify(proposal.earlyShell));
    assert.equal(typeof proposal.earlyShell.reason, "string");
  }
  assert.deepEqual(Object.keys(late).slice(-1), ["addCommands"], "the depth and shell fields are printed before the add commands");
  // The script prints it and keeps exit 0 on a late shell.
  const dir = tempDir();
  designPrd(dir, [{ id: "base" }, { id: "left", dependencies: ["base"] }, { id: "right", dependencies: ["base"] }, { id: "top", dependencies: ["left", "right"] }]);
  const printed = runProposal(["--prd", "specs/prd.md", "--root", dir]);
  assert.equal(printed.exit, 0, JSON.stringify(printed.output));
  assert.equal(printed.output.earlyShell.ok, false);
  assert.equal(printed.output.earlyShell.shellSlice, "slice-top");
  // The guidance names the rule where the plan is cut.
  for (const name of ["happy-path.md", "design-course.md"]) {
    const text = readFileSync(join(import.meta.dirname, "..", "skills", "pipeline-start", "references", name), "utf8").replace(/\s+/gu, " ");
    assert.match(text, /early shell/u, name);
    assert.match(text, /earlyShell/u, name);
  }
});

test("C77-GF16-27: proposeSlicesFromModules warns MSP-BUILD-ARTIFACT-SCOPE when a slice mixes dist/, build/, or tools/build.* with source files", () => {
  const mixed = proposeSlicesFromModules([
    mod("ui", ["src/ui/**", "packages/ui/dist/"]),
    mod("api", ["src/api/**", "packages/api/build/", "tools/api/build.mjs"]),
    mod("core", ["src/core/**"]),
    mod("integrate", ["dist/**", "build/**", "tools/build.mjs"]),
  ]);
  assert.equal(mixed.ok, true);
  const buildWarnings = mixed.warnings.filter((w) => w.code === "MSP-BUILD-ARTIFACT-SCOPE");
  assert.equal(buildWarnings.length, 2, `expected 2 mixed build-artifact warnings (ui + api), got ${JSON.stringify(mixed.warnings)}`);
  assert.ok(buildWarnings.some((w) => w.sliceId === "slice-ui" && /end-of-wave integration slice/iu.test(w.message)));
  assert.ok(buildWarnings.some((w) => w.sliceId === "slice-api" && /end-of-wave integration slice/iu.test(w.message)));
  assert.equal(buildWarnings.some((w) => w.sliceId === "slice-core"), false, "pure source slice does not warn");
  assert.equal(buildWarnings.some((w) => w.sliceId === "slice-integrate"), false, "dedicated build-only integration slice does not warn");
});

