// SPDX-License-Identifier: SUL-1.0
// Backlog pipeline.greenfield.r2.guard-denials-fill-the-override-request-namespace (AC-160): a guard refusal for which no
// human override route exists seeds no override request; a refusal that offers one seeds exactly one. Measured through
// the real lifecycle guard in a fresh git repository per case, counting the files under the request directory.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { evaluateLifecycleReadyGuard, sameProtectedStatePath } from "./evaluate.mjs";
import { isReadOnlyDiagnosticCommand } from "./shell-grammar.mjs";

function seededRequests(toolName, toolInput) {
  const dir = mkdtempSync(join(tmpdir(), "ac160-seed-"));
  try {
    spawnSync("git", ["init", "-q"], { cwd: dir });
    writeFileSync(join(dir, "a.txt"), "x\n");
    mkdirSync(join(dir, ".aws"), { recursive: true });
    writeFileSync(join(dir, ".aws", "credentials"), "synthetic fixture\n");
    mkdirSync(join(dir, "specs", "x", "evidence"), { recursive: true });
    const result = evaluateLifecycleReadyGuard({ tool_name: toolName, tool_input: toolInput }, {
      projectDir: dir,
      observeGovernanceScopeFn: () => ({ requiresEnforcement: true }),
      requireProjectOnboardingReadyFn() { throw Object.assign(new Error("not ready"), { code: "PORG-NOT-READY" }); },
    });
    const requests = join(dir, ".git", "agent-pipeline", "human-guard-overrides", "requests");
    return { result, seeded: existsSync(requests) ? readdirSync(requests).length : 0 };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test("NRS01 refusals with no override route seed no request", () => {
  for (const [toolName, toolInput, code] of [
    ["Bash", { command: "cat /etc/hostname" }, "GUARD-READ-SCOPE-OUTSIDE-ROOT"],
    ["Bash", { command: "cat .aws/credentials" }, "GUARD-READ-CREDENTIAL-TARGET"],
    // QG-04 restated (C22B admits the attached context flag -A3): -m3 is the attached value that stays refused.
    ["Bash", { command: "rg -m3 x a.txt" }, "GUARD-READ-COMMAND-UNSUPPORTED"],
    ["Bash", { command: "cat a.txt | wc -l" }, "GUARD-READ-COMMAND-UNSUPPORTED"],
    ["Bash", { command: "nl -ba a.txt | wc -l" }, "GUARD-READ-COMMAND-UNSUPPORTED"],
    ["Bash", { command: "rm -rf scratch" }, "GUARD-LIFECYCLE-NOT-READY"],
    ["Bash", { command: "node -e \"process.exit(0)\"" }, "GUARD-LIFECYCLE-NOT-READY"],
  ]) {
    const { result, seeded } = seededRequests(toolName, toolInput);
    assert.equal(result.exitCode, 2, `${toolInput.command}`);
    assert.ok(result.stderr.includes(code), `${toolInput.command}: ${result.stderr}`);
    assert.equal(seeded, 0, `${code} (${toolInput.command}) must seed no request`);
  }
});

test("NRS03 CGF-10: a numbered excerpt of one contained file is an admitted read, anything wider is not", () => {
  const dir = mkdtempSync(join(tmpdir(), "cgf10-nl-"));
  try {
    writeFileSync(join(dir, "a.txt"), "x\n");
    writeFileSync(join(dir, "b.txt"), "y\n");
    mkdirSync(join(dir, ".aws"), { recursive: true });
    writeFileSync(join(dir, ".aws", "credentials"), "synthetic fixture\n");
    for (const command of ["nl a.txt", "nl -ba a.txt", "nl -b a a.txt", "nl -ba a.txt | tail -n 110", "nl -ba a.txt | head -n 5"]) {
      assert.equal(isReadOnlyDiagnosticCommand(command, dir), true, command);
    }
    for (const command of ["nl -s x a.txt", "nl -ba a.txt b.txt", "nl -ba .aws/credentials", "nl -ba ../outside.txt", "nl -ba missing.txt", "nl -ba a.txt | tail -n 501", "nl -ba a.txt | tee b.txt"]) {
      assert.equal(isReadOnlyDiagnosticCommand(command, dir), false, command);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("NRS02 refusals that offer a human override seed exactly one request", () => {
  for (const [toolName, toolInput, code] of [
    ["Bash", { command: "echo a; echo b" }, "GUARD-PARSE-UNSUPPORTED"],
    ["Bash", { command: "cat a.txt > b.txt" }, "GUARD-REDIRECT-UNAPPROVED"],
    ["Bash", { command: "cat a.txt | tee b.txt" }, "GUARD-OPERATOR-UNAPPROVED"],
    // A target outside the project root offers an override when the fixture's temporary parent is no other repository
    // (os.tmpdir(), as under Verify). Only a parent inside another repository is HGO-NONOVERRIDABLE-CROSS-BOUNDARY.
    ["Write", { file_path: "../outside.txt", content: "x" }, "GUARD-CROSS-REPO-MUTATION"],
  ]) {
    const { result, seeded } = seededRequests(toolName, toolInput);
    assert.equal(result.exitCode, 2, JSON.stringify(toolInput));
    assert.ok(result.stderr.includes(code), `${JSON.stringify(toolInput)}: ${result.stderr}`);
    assert.equal(seeded, 1, `${code} offers an override and seeds one request`);
  }
});

test("NRS04 AGY18-P0-1: Edit/Write on project/pipeline-state.json is writer-owned and Windows drive/case variations match", () => {
  assert.equal(sameProtectedStatePath("d:\\repo\\project\\pipeline-state.json", "D:\\repo\\project\\pipeline-state.json"), true);
  assert.equal(sameProtectedStatePath("D:/repo/Project/Pipeline-State.json", "d:\\repo\\project\\pipeline-state.json"), true);
  assert.equal(sameProtectedStatePath("d:\\repo\\.claude\\pipeline-state.json", "D:\\repo\\.claude\\pipeline-state.json"), true);
  assert.equal(sameProtectedStatePath("d:\\repo\\project\\other.json", "D:\\repo\\project\\pipeline-state.json"), false);
  for (const [toolName, relTarget] of [
    ["Edit", "project/pipeline-state.json"],
    ["Write", "project/pipeline-state.json"],
    ["Edit", ".claude/pipeline-state.json"],
    ["Write", ".claude/pipeline-state.json"],
  ]) {
    const dir = mkdtempSync(join(tmpdir(), "agy18-p0-state-"));
    try {
      spawnSync("git", ["init", "-q"], { cwd: dir });
      mkdirSync(join(dir, "project"), { recursive: true });
      mkdirSync(join(dir, ".claude"), { recursive: true });
      writeFileSync(join(dir, "project", "pipeline-state.json"), "{\"schema\":\"pipeline.state.v0\"}\n");
      writeFileSync(join(dir, ".claude", "pipeline-state.json"), "{\"schema\":\"pipeline.state.v0\"}\n");
      for (const file_path of [relTarget, join(dir, relTarget)]) {
        const result = evaluateLifecycleReadyGuard(
          { tool_name: toolName, tool_input: { file_path, content: "{}", old_string: "a", new_string: "b" } },
          {
            projectDir: dir,
            observeGovernanceScopeFn: () => ({ requiresEnforcement: true }),
            requireProjectOnboardingReadyFn() { throw Object.assign(new Error("not ready"), { code: "PORG-NOT-READY" }); },
          },
        );
        assert.equal(result.exitCode, 2, `${toolName} ${file_path}`);
        assert.match(result.stderr, /Pipeline State is writer-owned/u, `${toolName} ${file_path}: ${result.stderr}`);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test("NRS05 COD18-2: harmless reader-only pipelines and rejected chains offer no PO override and seed zero requests", () => {
  for (const [command, code, expectRetry] of [
    ["rg -n 'foo/bar' a.txt 2>/dev/null | rg --pcre2 baz", "GUARD-READ-COMMAND-UNSUPPORTED", true],
    ["rg -n 'foo/bar' a.txt 2>/dev/null | wc -l", "GUARD-READ-COMMAND-UNSUPPORTED", true],
    ["rg -n foo a.txt || rg -n bar a.txt", "GUARD-PARSE-UNSUPPORTED", false],
  ]) {
    const { result, seeded } = seededRequests("Bash", { command });
    assert.equal(result.exitCode, 2, command);
    assert.ok(result.stderr.includes(code), `${command}: ${result.stderr}`);
    assert.equal(seeded, 0, `${command} must offer no PO override and seed no request`);
    if (expectRetry) {
      const envelope = result.stderr.split("\n").find((line) => line.startsWith("{\"schema\":\"pipeline.guard-retry-actions.v1\""));
      assert.ok(envelope, `${command} prints retryActions envelope`);
      assert.equal(JSON.parse(envelope).retryActions.length, 1, `${command} offers segment 0 as single retryAction`);
    }
  }
});
