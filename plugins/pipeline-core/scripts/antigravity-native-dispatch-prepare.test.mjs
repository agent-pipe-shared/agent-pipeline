#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
//
// LOOP-A4 (Antigravity greenfield 2026-11-09): `Workspace: "branch"` cuts the child's worktree from the COMMITTED HEAD, so untracked files of the
// parent are not in it, and a run lost a PO turn to them. The prepare step names them before it reports `prepared` and says the step that
// resolves it. It never refuses on them (the guard's own check deliberately ignores untracked files) and says nothing for a call that does not
// ask for a branch workspace.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { verifyAntigravityNativeDispatch } from "../lib/antigravity-native-dispatch-coordinator.mjs";
import { ROLE_DISPATCH_REQUEST_SCHEMA } from "../lib/role-dispatch-preflight.mjs";
import { prepareFromRequest } from "./antigravity-native-dispatch-prepare.mjs";

const hash = (value) => createHash("sha256").update(value).digest("hex");
const git = (root, ...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const prepareScript = join(dirname(fileURLToPath(import.meta.url)), "antigravity-native-dispatch-prepare.mjs");

function withRepository(run) {
  const parent = process.env.PIPELINE_TEST_TMPDIR ?? join(process.cwd(), "scratch");
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(join(parent, "agy-prepare-untracked-"));
  try {
    writeFileSync(join(root, "input-a.txt"), "a\n");
    writeFileSync(join(root, ".gitignore"), "ignored-dir/\n");
    git(root, "init", "-q");
    git(root, "config", "user.name", "Fixture");
    git(root, "config", "user.email", "fixture@example.invalid");
    git(root, "add", "input-a.txt", ".gitignore");
    git(root, "commit", "-q", "-m", "fixture");
    run(root);
  } finally { rmSync(root, { recursive: true, force: true }); }
}

function flatRequest(root, extra = {}) {
  const native = { TypeName: "consult-advisor", Role: "Advisor", Prompt: "Inspect input-a.txt. Model: gemini-3.7; Ruleset-SHA: local.", Model: "pro", ...extra };
  const packet = {
    schema: ROLE_DISPATCH_REQUEST_SCHEMA,
    dispatchId: "agy-native-0",
    transport: "antigravity",
    role: `pipeline-core:${native.TypeName}`,
    prompt: native.Prompt,
    candidate: { commit: git(root, "rev-parse", "HEAD"), tree: git(root, "rev-parse", "HEAD^{tree}") },
    requiredPaths: ["input-a.txt"],
    requiredPathSha256: { "input-a.txt": hash("a\n") },
    resultDestination: { kind: "return" },
  };
  return { packets: [packet], ...native };
}

test("C23: --help and -h print the usage with the request shape and exit 0", () => {
  for (const flag of ["--help", "-h"]) {
    const res = spawnSync(process.execPath, [prepareScript, flag], { encoding: "utf8" });
    assert.equal(res.status, 0, res.stderr);
    for (const needle of ["prepare --root", "--request", "packets", "Subagents", "resultDestination", "antigravity-native-dispatch.md"]) assert.ok(res.stdout.includes(needle), needle);
  }
  const combined = spawnSync(process.execPath, [prepareScript, "--help", "extra"], { encoding: "utf8" });
  assert.equal(combined.status, 2, "help combines with nothing");
  assert.match(combined.stdout, /AGY-NATIVE-REQUEST-JSON/u);
});

test("A4: a branch workspace with untracked files is prepared, names the files and the step, and does not refuse", () => withRepository((root) => {
  mkdirSync(join(root, "scratch"));
  writeFileSync(join(root, "scratch", "notes.txt"), "n\n");
  writeFileSync(join(root, "scratch", "a name with spaces.txt"), "n\n");
  const result = prepareFromRequest(flatRequest(root, { Workspace: "branch" }), root);
  assert.equal(result.status, "prepared", JSON.stringify(result));
  assert.equal(result.untrackedBeforeBranch.count, 2);
  assert.deepEqual(result.untrackedBeforeBranch.files, ["scratch/a name with spaces.txt", "scratch/notes.txt"]);
  assert.match(result.untrackedBeforeBranch.step, /commit them/u);
  assert.match(result.untrackedBeforeBranch.step, /\.gitignore/u);
  assert.match(result.untrackedBeforeBranch.step, /Workspace: "branch"/u);
}));

test("A4: a clean tree, an ignored file and a call without a branch workspace carry no notice", () => withRepository((root) => {
  assert.equal(Object.hasOwn(prepareFromRequest(flatRequest(root, { Workspace: "branch" }), root), "untrackedBeforeBranch"), false, "a clean tree says nothing");
  mkdirSync(join(root, "ignored-dir"));
  writeFileSync(join(root, "ignored-dir", "x.txt"), "x\n");
  assert.equal(Object.hasOwn(prepareFromRequest(flatRequest(root, { Workspace: "branch" }), root), "untrackedBeforeBranch"), false, "an ignored file is not untracked");
  writeFileSync(join(root, "loose.txt"), "x\n");
  for (const extra of [{}, { Workspace: "inherit" }, { Workspace: "share" }]) {
    const result = prepareFromRequest(flatRequest(root, extra), root);
    assert.equal(result.status, "prepared", JSON.stringify(result));
    assert.equal(Object.hasOwn(result, "untrackedBeforeBranch"), false, JSON.stringify(extra));
  }
}));

test("A4: a long list is bounded and the CLI never counts its own request file", () => withRepository((root) => {
  for (let index = 0; index < 8; index += 1) writeFileSync(join(root, `loose-${index}.txt`), "x\n");
  writeFileSync(join(root, "agy-request.json"), `${JSON.stringify(flatRequest(root, { Workspace: "branch" }))}\n`);
  const run = spawnSync(process.execPath, [prepareScript, "prepare", "--root", root, "--request", "agy-request.json"], { cwd: root, encoding: "utf8", shell: false });
  assert.equal(run.status, 0, run.stderr);
  const output = JSON.parse(run.stdout);
  assert.equal(output.status, "prepared");
  assert.equal(output.untrackedBeforeBranch.count, 8, "the request file the agent itself wrote is not one of the files to resolve");
  assert.equal(output.untrackedBeforeBranch.files.length, 5);
  assert.ok(!output.untrackedBeforeBranch.files.includes("agy-request.json"));
}));

// C66 WP-12 (S4 change C, Antigravity half; criterion AC-175): the prompt of a prepared call comes from the prepared briefing file, not from the
// coordinator's retyping. `promptFile` names that file; a prompt typed next to it that differs is refused here with both digests, so a typing
// error costs seconds and not a child that bootstraps on the wrong commit id.
const PROMPT_TEXT = "Inspect input-a.txt. Model: gemini-3.7; Ruleset-SHA: local.\n";

function fileRequest(root, { promptFile = "scratch/briefing.md", text = PROMPT_TEXT, write = true } = {}) {
  if (write) {
    mkdirSync(join(root, "scratch"), { recursive: true });
    writeFileSync(join(root, promptFile), text);
  }
  const request = flatRequest(root, { Prompt: text });
  delete request.Prompt;
  delete request.packets[0].prompt;
  return { ...request, promptFile };
}

test("WP-12: promptFile supplies the Prompt and the packet prompt; the answer names the file digest and the admission check accepts the call", () => withRepository((root) => {
  const result = prepareFromRequest(fileRequest(root), root);
  assert.equal(result.status, "prepared", JSON.stringify(result));
  assert.equal(result.promptFile, "scratch/briefing.md");
  assert.equal(result.promptSha256, hash(PROMPT_TEXT));
  assert.equal(result.invocation.Prompt, PROMPT_TEXT, "the invocation carries the file's bytes unchanged");
  assert.equal(Object.hasOwn(result.invocation, "promptFile"), false, "promptFile is a request field, never a host argument");
  const verdict = verifyAntigravityNativeDispatch({ root, nativeSubagents: [result.invocation], callShape: "flat" });
  assert.equal(verdict.status, "prepared", JSON.stringify(verdict));
  assert.equal(verdict.packets[0].prompt, PROMPT_TEXT, "the packet prompt came from the same file");
}));

test("WP-12: an inline prompt that differs from promptFile is refused with the digest it expected and the digest it got; an equal one is prepared", () => withRepository((root) => {
  const retyped = PROMPT_TEXT.replace("local", "locql");
  for (const where of ["Prompt", "packet"]) {
    const request = fileRequest(root);
    if (where === "Prompt") request.Prompt = retyped; else request.packets[0].prompt = retyped;
    const result = prepareFromRequest(request, root);
    assert.equal(result.status, "rejected", where);
    assert.equal(result.code, "AGY-NATIVE-PROMPT-FILE-MISMATCH", where);
    assert.equal(result.expectedSha256, hash(PROMPT_TEXT), where);
    assert.equal(result.gotSha256, hash(retyped), where);
    assert.match(result.repair, /promptFile/u, where);
    assert.equal(verifyAntigravityNativeDispatch({ root, nativeSubagents: [{ TypeName: "consult-advisor", Role: "Advisor", Prompt: retyped, Model: "pro" }], callShape: "flat" }).code, "AGY-NATIVE-ARTIFACT-MISSING", `${where}: a refused preparation publishes nothing`);
  }
  const equal = { ...fileRequest(root), Prompt: PROMPT_TEXT };
  equal.packets[0].prompt = PROMPT_TEXT;
  assert.equal(prepareFromRequest(equal, root).status, "prepared", "an inline prompt equal to the file is the same prompt");
}));

test("WP-12: a promptFile that is absolute, outside the root, missing, a directory, a symlink or too large is refused; a batch with promptFile keeps its shape refusal", () => withRepository((root) => {
  mkdirSync(join(root, "scratch", "a-dir"), { recursive: true });
  symlinkSync(join(root, "input-a.txt"), join(root, "scratch", "link.md"));
  writeFileSync(join(root, "scratch", "big.md"), "x".repeat(1024 * 1024 + 1));
  for (const promptFile of [join(root, "scratch", "briefing.md"), "../outside.md", "scratch/missing.md", "scratch/a-dir", "scratch/link.md", "scratch/big.md", ""]) {
    const result = prepareFromRequest(fileRequest(root, { promptFile, write: false }), root);
    assert.equal(result.status, "rejected", promptFile);
    assert.equal(result.code, "AGY-NATIVE-PROMPT-FILE", promptFile);
  }
  const flat = fileRequest(root);
  const { TypeName, Role, Model, promptFile } = flat;
  const batch = { packets: flat.packets, Subagents: [{ TypeName, Role, Prompt: PROMPT_TEXT, Model }], promptFile };
  assert.equal(prepareFromRequest(batch, root).code, "AGY-NATIVE-REQUEST-SHAPE");
}));

// C73 S4a (AC-264 closest accepted criterion; Antigravity greenfield 2026-11-30, ~8 min): prepare accepted the model "inherit" and the dispatch was refused only at bind.
test("C73 S4a: prepare refuses a model that is not in the routing table, \"inherit\" included, with the valid ids, for the roles the tier check lets it through (the Critic, an ungoverned role)", () => withRepository((root) => {
  // MEASURED at base: the Critic route inherits the session model, so evaluateDispatchModel read `Model: "inherit"` and "" as "omitted" and passed them; an ungoverned role passes any string.
  for (const TypeName of ["critic", "plain-helper"]) {
    for (const Model of ["inherit", "gemini-3.7", "Flash", ""]) {
      if (TypeName === "critic" && !["inherit", ""].includes(Model)) continue; // another value is the Critic route's own DISPATCH-MODEL-DUTY-MISMATCH (omit Model)
      const refused = prepareFromRequest(flatRequest(root, { TypeName, Role: "Helper", Model }), root);
      const where = `${TypeName} Model ${JSON.stringify(Model)}`;
      assert.equal(refused.status, "rejected", where);
      assert.equal(refused.code, "AGY-NATIVE-MODEL-UNKNOWN", where);
      assert.equal(refused.field, "nativeSubagents.Model");
      assert.deepEqual(refused.validModels, ["flash_lite", "flash", "pro"]);
      assert.ok(refused.repair.includes("flash_lite, flash, pro") && refused.repair.includes("leave \"Model\" out"), refused.repair);
      assert.equal(refused.launcherCalls, 0);
    }
  }
  // A governed role keeps the refusal it always had, which already names the table: this check does not replace it.
  for (const Model of ["inherit", "gemini-3.7"]) {
    const kept = prepareFromRequest(flatRequest(root, { Model }), root);
    assert.equal(kept.code, Model === "inherit" ? "DISPATCH-MODEL-MISSING" : "DISPATCH-MODEL-UNROUTED");
    assert.ok(kept.repair.includes("flash_lite"), "the role tier check's own repair lists the ids");
  }
  assert.equal(prepareFromRequest(flatRequest(root, { Model: "pro" }), root).status, "prepared", "the table id the advisor route selects");
  // flash_lite and flash are table ids too: this check passes them on, and the role's own tier check (DISPATCH-MODEL-*) then judges them for the advisor.
  for (const Model of ["flash_lite", "flash"]) assert.notEqual(prepareFromRequest(flatRequest(root, { Model }), root).code, "AGY-NATIVE-MODEL-UNKNOWN", Model);
  const bare = flatRequest(root);
  delete bare.Model;
  assert.equal(prepareFromRequest(bare, root).code, "DISPATCH-MODEL-MISSING", "a call that names no model keeps the role tier check's own answer, not this one");
}));

test("C73 S4a: the same refusal holds for a batch, naming the offending entry's value, and publishes nothing", () => withRepository((root) => {
  const flat = flatRequest(root);
  const { TypeName, Role, Prompt } = flat;
  const batch = { packets: flat.packets, Subagents: [{ TypeName, Role, Prompt, Model: "pro" }, { TypeName: "critic", Role, Prompt: `${Prompt} second`, Model: "inherit" }] };
  const refused = prepareFromRequest(batch, root);
  assert.equal(refused.code, "AGY-NATIVE-MODEL-UNKNOWN");
  assert.match(refused.repair, /Model "inherit" is not/u, "names the value it refused");
  assert.equal(refused.launcherCalls, 0);
  assert.equal(Object.hasOwn(refused, "invocation"), false, "nothing was prepared");
  assert.equal(existsSync(join(git(root, "rev-parse", "--git-common-dir") === ".git" ? join(root, ".git") : git(root, "rev-parse", "--git-common-dir"), "agent-pipeline", "run", "antigravity-native-dispatch-batches")), false, "no prepared artifact was published");
}));

test("WP-12: the CLI prepares a promptFile request and prints the file digest", () => withRepository((root) => {
  writeFileSync(join(root, "agy-request.json"), `${JSON.stringify(fileRequest(root))}\n`);
  const run = spawnSync(process.execPath, [prepareScript, "prepare", "--root", root, "--request", "agy-request.json"], { cwd: root, encoding: "utf8", shell: false });
  assert.equal(run.status, 0, run.stderr);
  const output = JSON.parse(run.stdout);
  assert.equal(output.status, "prepared");
  assert.equal(output.promptSha256, hash(PROMPT_TEXT));
  assert.match(spawnSync(process.execPath, [prepareScript, "--help"], { encoding: "utf8" }).stdout, /promptFile/u, "the usage names the field");
}));
