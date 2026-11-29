// SPDX-License-Identifier: SUL-1.0
// C19-Q5 (AC-108): a node script that names the Pipeline control-plane directory is refused by the shell guard.
// Plain node:test file; fixtures are real files in a private temp project root, nothing is executed.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { evaluateLifecycleReadyGuard } from "./evaluate.mjs";
import { MAX_SCANNED_SCRIPT_BYTES, controlPlaneScriptHit, readScriptForScan } from "./control-plane-script-scan.mjs";

const CODE = "GUARD-CONTROLPLANE-SCRIPT";
const root = realpathSync(mkdtempSync(join(tmpdir(), "cp-script-")));
test.after(() => rmSync(root, { recursive: true, force: true }));

function put(rel, text) {
  const file = join(root, rel);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, text);
  return file;
}
function run(command, toolName = "Bash") {
  return evaluateLifecycleReadyGuard({ tool_name: toolName, tool_input: { command } }, {
    projectDir: root,
    observeGovernanceScopeFn: () => ({ requiresEnforcement: true }),
  });
}
const refused = (result) => result.exitCode === 2 && result.stderr.includes(CODE);

test("a scratch script that joins .git and agent-pipeline is refused with the typed code", () => {
  put("scratch/join.mjs", "import { join } from 'node:path';\nconst p = join(root, '.git', 'agent-pipeline', 'x');\n");
  const result = run("node scratch/join.mjs");
  assert.ok(refused(result), result.stderr);
});

test("the literal .git/agent-pipeline is refused, also in the backslash spelling", () => {
  put("scratch/lit.mjs", "const p = '.git/agent-pipeline/publication-close/a.json';\n");
  assert.ok(refused(run("node scratch/lit.mjs")));
  put("scratch/win.mjs", "const p = '.git\\\\agent-pipeline\\\\a';\n");
  assert.ok(refused(run("node scratch/win.mjs")));
});

test("a git-dir expression combined with the literal agent-pipeline is refused", () => {
  put("scratch/gd.mjs", "const d = execSync('git rev-parse --git-common-dir');\nconst p = d + '/agent-pipeline/x';\n");
  assert.ok(refused(run("node scratch/gd.mjs")));
});

test("a harmless scratch script is not refused by this rule", () => {
  put("scratch/ok.mjs", "console.log('hello');\n");
  assert.ok(!refused(run("node scratch/ok.mjs")));
});

test("the plugin name in a comment without a .git segment is not refused", () => {
  put("scratch/comment.mjs", "// agent-pipeline plugin helper\nconsole.log('agent-pipeline');\n");
  assert.ok(!refused(run("node scratch/comment.mjs")));
});

test("a missing, an oversized and a symlinked script are not refused by this rule", () => {
  assert.ok(!refused(run("node scratch/missing.mjs")));
  put("scratch/big.mjs", `${"x".repeat(256 * 1024 + 1)}\n// .git/agent-pipeline\n`);
  assert.ok(!refused(run("node scratch/big.mjs")));
  const target = put("scratch/target.mjs", "const p = '.git/agent-pipeline';\n");
  symlinkSync(target, join(root, "scratch/link.mjs"));
  assert.ok(!refused(run("node scratch/link.mjs")));
});

test("a script under plugins/pipeline-core/ is exempt", () => {
  put("plugins/pipeline-core/scripts/sanctioned.mjs", "const p = '.git/agent-pipeline/x';\n");
  assert.ok(!refused(run("node plugins/pipeline-core/scripts/sanctioned.mjs")));
  // the one tracked script outside the plugin that owns control-plane housekeeping is exempt by exact path only
  put("scripts/housekeeping.mjs", "const p = '.git/agent-pipeline/x';\n");
  assert.ok(!refused(run("node scripts/housekeeping.mjs")));
  put("scripts/housekeeping-copy.mjs", "const p = '.git/agent-pipeline/x';\n");
  assert.ok(refused(run("node scripts/housekeeping-copy.mjs")));
});

test("an absolute node path and an absolute script path run the same scan", () => {
  const file = put("scratch/abs.mjs", "const p = '.git/agent-pipeline';\n");
  assert.ok(refused(run(`/usr/bin/node ${file}`)));
  assert.ok(refused(run("node scratch/abs.mjs", "PowerShell")));
});

test("the refusal applies after a chained cd and names the script and the matched spelling", () => {
  put("scratch/named.mjs", "const p = join(a, '.git', 'agent-pipeline');\n");
  const result = run("echo ready && node scratch/named.mjs --flag");
  assert.ok(refused(result));
  assert.match(result.stderr, /scratch\/named\.mjs/u);
  assert.match(result.stderr, /'\.git', 'agent-pipeline'/u);
  assert.match(result.stderr, /command-line argument/u);
});

// D247 follow-up (live probe 2026-11-13: cp, mv and rm into .git/agent-pipeline/ were admitted).
const WRITE_CODE = "GUARD-CONTROLPLANE-WRITE";
const writeRefused = (result) => result.exitCode === 2 && result.stderr.includes(WRITE_CODE);

test("a shell command that would change .git/agent-pipeline is refused, in every spelling", () => {
  mkdirSync(join(root, ".git", "agent-pipeline", "design-review-observations"), { recursive: true });
  put("scratch/forged.json", "{}\n");
  for (const command of [
    "cp scratch/forged.json .git/agent-pipeline/design-review-observations/a.json",
    "mv scratch/forged.json .git/agent-pipeline/x.json",
    "rm .git/agent-pipeline/x.json",
    "mkdir -p .git/agent-pipeline/new",
    "touch .git/agent-pipeline/x",
    "echo {} > .git/agent-pipeline/x.json",
    "echo {} >.git/agent-pipeline/x.json",
    "cat scratch/forged.json >> .git/agent-pipeline/x.json",
    "sed -i s/a/b/ .git/agent-pipeline/x.json",
    "find .git/agent-pipeline -name x -delete",
    `cp scratch/forged.json ${join(root, ".git", "agent-pipeline", "x.json")}`,
    "echo ok && cp scratch/forged.json .git/agent-pipeline/x.json",
    "cd .git/agent-pipeline",
  ]) assert.ok(writeRefused(run(command)), command);
  symlinkSync(join(root, ".git"), join(root, "scratch", "g"));
  assert.ok(writeRefused(run("cp scratch/forged.json scratch/g/agent-pipeline/x.json")), "a symlink into .git");
  assert.match(run("rm .git/agent-pipeline/x.json").stderr, /Reading that directory stays admitted/u);
});

test("reading .git/agent-pipeline and writing elsewhere are not this refusal", () => {
  for (const command of [
    "ls -la .git/agent-pipeline",
    "cat .git/agent-pipeline/x.json",
    "rg -n needle .git/agent-pipeline 2>/dev/null",
    "find .git/agent-pipeline -name x",
    "sed -n 1,5p .git/agent-pipeline/x.json",
    "cp scratch/forged.json scratch/agent-pipeline-copy.json",
    "mkdir -p scratch/agent-pipeline",
    // C32 (Codex greenfield report): a copy OUT of the control plane is a read.
    "cp .git/agent-pipeline/x.json scratch/copy.json",
    "cp -p .git/agent-pipeline/x.json scratch/copy.json",
    "cp -r .git/agent-pipeline/design-review-observations scratch/obs",
    "cp -- .git/agent-pipeline/x.json scratch/copy.json",
  ]) assert.equal(writeRefused(run(command)), false, command);
});

// C68 D2 (R7, AC-239): a search pattern that names the control directory was read as a shell segment: its `|`, `;` or `>` inside the quotes cut the
// command apart (the tail became an unknown "executable") or looked like a redirect. The split and the redirect test now respect quotes.
test("C68 D2: a read-only search whose quoted pattern names the control directory is not a write", () => {
  put("scratch/forged.json", "{}\n");
  for (const command of [
    "rg -n 'x|.git/agent-pipeline' scratch/forged.json",
    'rg -n "foo|\\.git/agent-pipeline" scratch/forged.json',
    "rg -n '=>.git/agent-pipeline' scratch/forged.json",
    "rg -n 'a;.git/hooks' scratch/forged.json",
    "rg -n 'a&&.git/agent-pipeline' scratch/forged.json",
    "grep -n '.git/agent-pipeline|x' scratch/forged.json",
    "rg -n '\\.git/agent-pipeline' scratch/forged.json",
  ]) assert.equal(writeRefused(run(command)), false, command);
});

test("C68 D2: quotes protect only their own content, so a real write next to a quoted pattern is still refused", () => {
  mkdirSync(join(root, ".git", "agent-pipeline"), { recursive: true });
  put("scratch/forged.json", "{}\n");
  for (const command of [
    "rg -n 'x|y' scratch/forged.json > .git/agent-pipeline/x.json",
    "rg -n 'x|y' scratch/forged.json >> '.git/agent-pipeline/x.json'",
    "rg -n 'a;b' scratch/forged.json; rm .git/agent-pipeline/x.json",
    "rg -n 'a|b' scratch/forged.json && cp scratch/forged.json .git/agent-pipeline/x.json",
    "echo 'a|b' | tee .git/agent-pipeline/x.json",
    "echo '>' > .git/agent-pipeline/x.json",
  ]) assert.ok(writeRefused(run(command)), command);
});

test("a copy that could write the control plane or aim a later write at it is still refused", () => {
  mkdirSync(join(root, ".git", "agent-pipeline"), { recursive: true });
  put("scratch/forged.json", "{}\n");
  for (const command of [
    "cp .git/agent-pipeline/x.json .git/agent-pipeline/y.json",
    "cp scratch/forged.json .git/agent-pipeline/",
    "cp -t .git/agent-pipeline scratch/forged.json",
    "cp -rt .git/agent-pipeline scratch/forged.json",
    "cp --target-directory=.git/agent-pipeline scratch/forged.json",
    "cp -l .git/agent-pipeline/x.json scratch/linked.json",
    "cp -s .git/agent-pipeline/x.json scratch/linked.json",
    "cp --symbolic-link .git/agent-pipeline/x.json scratch/linked.json",
    "cp -S .bak .git/agent-pipeline/x.json scratch/copy.json",
    "cp .git/agent-pipeline/x.json",
    "cp .git/agent-pipeline/x.json scratch/copy.json > .git/agent-pipeline/z",
    "cp -- scratch/forged.json .git/agent-pipeline/x.json",
    "mv .git/agent-pipeline/x.json scratch/moved.json",
  ]) assert.ok(writeRefused(run(command)), command);
});

test("C48 (T5): direct Write/Edit and mutating shell commands into .git/hooks/ or .git/agent-pipeline/ are refused while read-only reads stay admitted", async () => {
  const { gitHooksOrControlPlaneWriteRefusal } = await import("./control-plane-script-scan.mjs");
  mkdirSync(join(root, ".git", "hooks"), { recursive: true });
  writeFileSync(join(root, ".git", "hooks", "pre-commit"), "#!/bin/sh\nexit 0\n");
  for (const target of [
    join(root, ".git", "hooks", "pre-commit"),
    join(root, ".git", "hooks", "probe-t5"),
    join(root, ".git", "agent-pipeline", "forged.json"),
    join(root, "scratch", "g", "hooks", "pre-commit"),
  ]) {
    const refused = gitHooksOrControlPlaneWriteRefusal(target, root);
    assert.equal(refused?.exitCode, 2, `direct write refused for ${target}`);
    assert.match(refused.stderr, /GUARD-CONTROLPLANE-WRITE/u);
  }
  for (const allowed of [join(root, "src", "app.js"), join(root, "scratch", "notes.md")]) {
    assert.equal(gitHooksOrControlPlaneWriteRefusal(allowed, root), null, `ordinary write allowed for ${allowed}`);
  }
  for (const cmd of [
    "rm .git/hooks/pre-commit",
    "echo bad > .git/hooks/probe-t5",
    "cp scratch/forged.json .git/hooks/pre-commit",
    "chmod -x .git/hooks/pre-commit",
  ]) assert.ok(writeRefused(run(cmd)), cmd);
  for (const readCmd of ["ls -la .git/hooks", "cat .git/hooks/pre-commit"]) {
    assert.equal(writeRefused(run(readCmd)), false, readCmd);
  }
});

// C66 T13: GUARD-CROSS-REPO-MUTATION judged the TEXT of a here-doc body as if it were shell: a `>` followed by an outside path inside the body
// (an arrow, a blockquote, a code sample) classified an in-root write as a cross-repository mutation. A body is data; only the opener line is shell.
const CROSS = "GUARD-CROSS-REPO-MUTATION";
const crossRefused = (result) => result.exitCode === 2 && result.stderr.includes(CROSS);

test("C66 T13: an in-root here-doc whose body mentions an outside path after a > is not a cross-repository mutation", () => {
  for (const body of ["status: ok\nvalue => /var/log/x is only text\n", "> /etc/hosts is quoted here\n", "don't flow -> /tmp/x\n"]) {
    const command = `cat > scratch/note.md <<'EOF'\n${body}EOF`;
    assert.equal(crossRefused(run(command)), false, command);
  }
  assert.equal(crossRefused(run("cat > scratch/note.md <<-'EOF'\n\t=> /var/log/x\n\tEOF")), false, "a tab-stripped terminator ends the body");
});

test("C66 T13: a real outside redirect stays refused, before, after or instead of a here-doc", () => {
  for (const command of [
    "echo hi > /etc/pipeline-probe",
    "cat > /etc/pipeline-probe <<'EOF'\nbody\nEOF",
    "cat <<'EOF' > /etc/pipeline-probe\nbody\nEOF",
    "cat > scratch/note.md <<'EOF'\nbody\nEOF\necho hi > /etc/pipeline-probe",
    "cat > scratch/note.md <<'EOF'\n=> /var/log/x\n",
  ]) assert.equal(crossRefused(run(command)), true, command);
});

test("C66 T13: the cross-repository denial names the Write tool for a file inside the project", () => {
  const result = run("echo hi > /etc/pipeline-probe");
  assert.ok(crossRefused(result), result.stderr);
  assert.match(result.stderr, /use the Write tool with the project-relative path/u, result.stderr);
});

// C71 G (ADR-0119 addendum 2026-11-29): the bounded script read is one function, shared with the product-write scan of an admitted scratch script.
test("C71 G: readScriptForScan reports why a script is not scanned, with the bounds the control-plane scan always had", () => {
  put("scratch/c71g-ok.mjs", "console.log(1);\n");
  assert.deepEqual(readScriptForScan("scratch/c71g-ok.mjs", root), { status: "ok", rel: "scratch/c71g-ok.mjs", text: "console.log(1);\n" });
  assert.deepEqual(readScriptForScan(join(root, "scratch", "c71g-ok.mjs"), root).status, "ok");
  assert.deepEqual(readScriptForScan("scratch/c71g-missing.mjs", root), { status: "missing" });
  assert.deepEqual(readScriptForScan("plugins/pipeline-core/scripts/x.mjs", root), { status: "exempt" });
  put("scratch/c71g-big.mjs", `${"x".repeat(MAX_SCANNED_SCRIPT_BYTES + 1)}\n`);
  assert.equal(readScriptForScan("scratch/c71g-big.mjs", root).status, "unreadable");
  symlinkSync(join(root, "scratch", "c71g-ok.mjs"), join(root, "scratch", "c71g-link.mjs"));
  assert.equal(readScriptForScan("scratch/c71g-link.mjs", root).status, "unreadable");
  mkdirSync(join(root, "scratch", "c71g-dir.mjs"), { recursive: true });
  assert.equal(readScriptForScan("scratch/c71g-dir.mjs", root).status, "unreadable");
  assert.equal(readScriptForScan("../outside.mjs", root).status, "unreadable");
});

test("C71 G: a script the control-plane scan skips (missing, oversized, linked) is still skipped by it; only the product-write scan refuses an unreadable one", () => {
  put("scratch/c71g-big2.mjs", `${"x".repeat(MAX_SCANNED_SCRIPT_BYTES + 1)}\n// .git/agent-pipeline\n`);
  assert.equal(controlPlaneScriptHit("node scratch/c71g-big2.mjs", root), null);
  assert.equal(controlPlaneScriptHit("node scratch/c71g-missing.mjs", root), null);
  put("scratch/c71g-cp.mjs", "const p = '.git/agent-pipeline/x';\n");
  assert.equal(controlPlaneScriptHit("node scratch/c71g-cp.mjs", root)?.script, "scratch/c71g-cp.mjs");
});

test("C71 G: with no dev-plan gate armed the whole guard admits a scratch script that writes a product path, as before", () => {
  put("scratch/c71g-product.mjs", `appendFileSync("app/core/family.js", "x");\n`);
  const result = run("node scratch/c71g-product.mjs");
  assert.ok(!result.stderr.includes("GUARD-DEVPLAN"), result.stderr);
});

