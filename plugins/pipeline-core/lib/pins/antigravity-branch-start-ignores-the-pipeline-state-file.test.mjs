// SPDX-License-Identifier: SUL-1.0
// C72 W2-AW (C11, PO decision): the Antigravity branch-workspace start ignores exactly project/pipeline-state.json (the push-approval record that
// push-prepare folds into a commit by itself; commit-pipeline-owned refuses to commit it by hand). Every other uncommitted tracked path still
// refuses AGY-NATIVE-WORKTREE-UNCOMMITTED, and the refusal never tells the agent to commit that file by hand.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as nativeGoldfish from "../agy-native-goldfish.mjs";

const { evaluateNativeGoldfishParentCall } = nativeGoldfish;

const STATE = "project/pipeline-state.json";
const git = (cwd, ...args) => {
  const res = spawnSync("git", args, { cwd, encoding: "utf8", shell: false });
  assert.equal(res.status, 0, `git ${args.join(" ")}: ${res.stderr}`);
  return String(res.stdout);
};
const writer = [{ TypeName: "goldfish-mechanic", Role: "Goldfish", Prompt: "p", Model: "flash", Workspace: "branch" }];

function repository() {
  const root = mkdtempSync(join(tmpdir(), "agy-branch-start-"));
  git(root, "init", "-q", "-b", "main");
  for (const [key, value] of [["user.name", "Fixture"], ["user.email", "fixture@example.invalid"], ["commit.gpgsign", "false"]]) git(root, "config", key, value);
  mkdirSync(join(root, "project"));
  writeFileSync(join(root, STATE), "{\"revision\":1}\n");
  writeFileSync(join(root, "other.txt"), "one\n");
  git(root, "add", "--", STATE, "other.txt");
  git(root, "commit", "-q", "-m", "chore: base");
  return root;
}
const start = (root) => evaluateNativeGoldfishParentCall({ workspacePaths: [root] }, writer);

test("C11: the push-approval record alone never blocks a branch workspace start", () => {
  const root = repository();
  try {
    writeFileSync(join(root, STATE), "{\"revision\":2}\n");
    assert.match(git(root, "status", "--porcelain", "--untracked-files=no"), /project\/pipeline-state\.json/u);
    assert.equal(start(root).ok, true, JSON.stringify(start(root)));
    git(root, "add", "--", STATE);
    assert.equal(start(root).ok, true, "a staged push-approval record is ignored the same way");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C11: any other uncommitted tracked path still refuses, even next to the push-approval record, and the text never names the record as something to commit", () => {
  const root = repository();
  try {
    writeFileSync(join(root, STATE), "{\"revision\":2}\n");
    writeFileSync(join(root, "other.txt"), "two\n");
    const refused = start(root);
    assert.equal(refused.ok, false);
    assert.equal(refused.code, "AGY-NATIVE-WORKTREE-UNCOMMITTED");
    assert.ok(refused.reason.includes("other.txt"), refused.reason);
    assert.ok(!refused.reason.split("Repair:")[0].includes(STATE), "the list of blocking paths does not carry the push-approval record");
    assert.match(refused.reason, /commit-pipeline-owned/u, "the repair names the Pipeline-owned route and its own refusal");
    assert.match(refused.reason, /CPO-FOREIGN-CHANGES/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C72 W2-AW (C54): the model check of a native Goldfish child. A host that exposes no modelName is "declared-unobserved" (the declared route, never a
// wrong default and never a mismatch); a host that exposes it carries the observed model next to the expected cell.
const EXPECTED = { duty: "implement", value: "gemini-4-hydrogen-high" };
test("C54: no modelName from the host is declared-unobserved, never a mismatch", () => {
  assert.equal(typeof nativeGoldfish.nativeModelCheck, "function");
  for (const resolved of [null, undefined, "", "  "]) {
    assert.deepEqual(nativeGoldfish.nativeModelCheck(resolved, EXPECTED), { status: "declared-unobserved", resolved: null, expected: EXPECTED }, JSON.stringify(resolved));
  }
});
test("C54: an observed modelName is carried; the tiered alias of the configured family is a tier-match and another tier a mismatch", () => {
  assert.deepEqual(nativeGoldfish.nativeModelCheck("gemini-4-hydrogen-high", EXPECTED), { status: "match", resolved: "gemini-4-hydrogen-high", expected: EXPECTED });
  assert.equal(nativeGoldfish.nativeModelCheck("gemini-4-hydrogen-tiered-high", EXPECTED).status, "tier-match");
  const other = nativeGoldfish.nativeModelCheck("gemini-4-carbon-high", EXPECTED);
  assert.equal(other.status, "mismatch");
  assert.equal(other.resolved, "gemini-4-carbon-high");
});

test("C11: a path that only resembles the record (another folder, a rename into it, a sibling file) is not ignored", () => {
  const root = repository();
  try {
    mkdirSync(join(root, "sub", "project"), { recursive: true });
    writeFileSync(join(root, "sub", "project", "pipeline-state.json"), "{}\n");
    git(root, "add", "--", "sub/project/pipeline-state.json");
    git(root, "commit", "-q", "-m", "chore: nested look-alike");
    writeFileSync(join(root, "sub", "project", "pipeline-state.json"), "{\"x\":1}\n");
    assert.equal(start(root).code, "AGY-NATIVE-WORKTREE-UNCOMMITTED");
    git(root, "checkout", "-q", "--", "sub/project/pipeline-state.json");
    git(root, "mv", "other.txt", "renamed.txt");
    assert.equal(start(root).code, "AGY-NATIVE-WORKTREE-UNCOMMITTED", "a staged rename still refuses");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
