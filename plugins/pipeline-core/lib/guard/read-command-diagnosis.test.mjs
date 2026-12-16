// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { firstUnadmittedFlag, firstUnadmittedGlobValue, flagSpellingHint, GLOB_FORM_HINT, clusterSpellingHint, lsListingHint, repeatedFlagHint } from "./read-command-diagnosis.mjs";
import * as diagnosis from "./read-command-diagnosis.mjs";
import { isReadOnlyDiagnosticCommand } from "./shell-grammar.mjs";
import { missingProjectTargetDenialText } from "./read-scope.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");

test("RCD1: an rg flag the grammar does not know is named", () => {
  assert.equal(isReadOnlyDiagnosticCommand("rg --hidden needle README.md", root), false, "fixture must be refused");
  assert.equal(firstUnadmittedFlag("rg --hidden needle README.md", root), "--hidden");
  assert.equal(firstUnadmittedFlag("rg -n --hidden needle README.md", root), "--hidden");
});

test("RCD2: the flag is found even when the bad flag sits between admitted ones", () => {
  assert.equal(firstUnadmittedFlag("rg -n --hidden -i needle README.md", root), "--hidden");
  assert.equal(firstUnadmittedFlag("rg -i --hidden -n needle README.md", root), "--hidden");
});

test("RCD3: a git diff output flag is named", () => {
  assert.equal(firstUnadmittedFlag("git diff --output=scratch/x.txt", root), "--output=scratch/x.txt");
});

test("RCD4: nothing is named for an admitted command, a bad operand, two bad flags, a pipeline or a redirect", () => {
  assert.equal(firstUnadmittedFlag("rg -n needle README.md", root), null, "admitted command");
  assert.equal(firstUnadmittedFlag("rg -n needle ../outside.txt", root), null, "the operand is the problem, not a flag");
  assert.equal(firstUnadmittedFlag("rg --hidden --pre cat needle README.md", root), null, "no single removal is enough");
  assert.equal(firstUnadmittedFlag("rg --hidden needle README.md | head -n 3", root), null, "pipelines are not diagnosed");
  assert.equal(firstUnadmittedFlag("rg --hidden needle README.md > out.txt", root), null, "redirects are not diagnosed");
  assert.equal(firstUnadmittedFlag("", root), null);
  assert.equal(firstUnadmittedFlag(undefined, root), null);
});

test("RCD5: a bad flag that takes a value is not diagnosed (removing the value too could hide an operand fault)", () => {
  assert.equal(isReadOnlyDiagnosticCommand("rg --max-filesize 1M needle README.md", root), false);
  assert.equal(firstUnadmittedFlag("rg --max-filesize 1M needle README.md", root), null);
  assert.equal(firstUnadmittedFlag("rg -n needle ../outside.txt", root), null, "an operand fault must not blame the admitted -n");
});

test("RCD6: a pattern with an apostrophe survives the re-ask", () => {
  assert.equal(firstUnadmittedFlag("rg --hidden \"it's\" README.md", root), "--hidden");
});

async function refusal(command) {
  const guard = await import("../../hooks/guard-lifecycle-ready.mjs");
  return guard.evaluateLifecycleReadyGuard({ tool_name: "Bash", tool_input: { command } }, {
    projectDir: root, runner: "claude",
    inspectProjectOnboardingV3Fn() { throw new Error("fixture: no onboarding observation"); },
  });
}

test("RCD8: the unsupported-read refusal is the typed code today", async () => {
  const result = await refusal("rg --hidden needle README.md");
  assert.equal(result.exitCode, 2);
  assert.match(String(result.stderr), /GUARD-READ-COMMAND-UNSUPPORTED/u);
});

test("RCD9: the refusal names the flag it objects to",
  { todo: false },
  async () => {
    const result = await refusal("rg --hidden needle README.md");
    assert.match(String(result.stderr), /Rejected element: the flag "--hidden"\./u);
  });

test("RCD10: a glob value outside the admitted forms is named, the admitted ones are not", () => {
  assert.equal(isReadOnlyDiagnosticCommand("rg --files plugins -g 'w130*'", root), false, "fixture must be refused");
  assert.equal(firstUnadmittedGlobValue("rg --files plugins -g 'w130*'", root), "w130*");
  assert.equal(firstUnadmittedGlobValue("rg -n needle README.md --glob 'scratch/*.md'", root), "scratch/*.md");
  assert.equal(firstUnadmittedGlobValue("rg --files plugins -g '*.mjs'", root), null, "admitted command");
  assert.equal(firstUnadmittedGlobValue("rg --hidden -n needle README.md", root), null, "a flag fault is not a glob fault");
  assert.equal(firstUnadmittedGlobValue("rg -n needle ../outside.txt -g '*.md'", root), null, "the operand is the problem");
  assert.equal(firstUnadmittedGlobValue("rg --files plugins -g 'w130*' | head -n 3", root), null, "pipelines are not diagnosed");
  assert.equal(firstUnadmittedGlobValue("cat README.md", root), null);
  assert.equal(firstUnadmittedGlobValue(undefined, root), null);
});

test("RCD11: the refusal names the glob value and the admitted forms, and still grants nothing", async () => {
  const command = "rg --files plugins -g 'w130*'";
  const result = await refusal(command);
  assert.equal(result.exitCode, 2);
  assert.match(String(result.stderr), /GUARD-READ-COMMAND-UNSUPPORTED/u);
  assert.match(String(result.stderr), /Rejected element: the glob value "w130\*"/u);
  assert.ok(String(result.stderr).includes(GLOB_FORM_HINT), "the hint sentence is printed");
  assert.equal(isReadOnlyDiagnosticCommand(command, root), false);
});

test("RCD12: the outside-root read refusal says it is intended and names the native Read alternative, and stays a refusal", async () => {
  const command = "grep -n needle /etc/hostname";
  assert.equal(isReadOnlyDiagnosticCommand(command, root), false, "fixture must be refused");
  const result = await refusal(command);
  assert.equal(result.exitCode, 2);
  assert.match(String(result.stderr), /GUARD-READ-SCOPE-OUTSIDE-ROOT/u);
  assert.match(String(result.stderr), /This refusal is intended, not a fault of the command/u);
  // QG-04 restatement (C75 AE, V12; PO tiles 2026-12-03, AC-264 the closest accepted criterion): /etc/hostname is a system path the passive read policy refuses for EVERY reader, the native Read
  // tool included. The text used to name that tool as the alternative for "one exact file elsewhere", a route the guard refuses for this very target; it now names only routes that are admitted.
  // The intent of the case (an intended, stated, still-standing refusal that says what is admitted instead) is unchanged.
  assert.doesNotMatch(String(result.stderr), /native Read tool/u, "the refusal does not offer a route the guard refuses for this target");
  assert.match(String(result.stderr), /no read route outside the project root is offered for it/u);
  assert.match(String(result.stderr), /shell reads of files inside the project root/u);
});

test("RCD13: an attached flag value gets the separate-argument spelling, other flags get none", () => {
  assert.equal(flagSpellingHint("-A8"), "an attached value is not admitted; give it as a separate argument: -A 8");
  assert.equal(flagSpellingHint("-m25"), "an attached value is not admitted; give it as a separate argument: -m 25");
  assert.match(String(flagSpellingHint("--max-count=5")), /--max-count <value>/u);
  assert.equal(flagSpellingHint("--hidden"), null);
  assert.equal(flagSpellingHint("-n"), null);
  assert.equal(flagSpellingHint("-la"), null);
  assert.equal(flagSpellingHint(undefined), null);
});

test("RCD14: the refusal of an attached value prints the spelling to use, and both spellings stay judged by the grammar", async () => {
  // QG-04 restated (C22B admits the attached context flags -A/-B/-C): -m is the value flag that stays separate.
  const attached = "rg -n -m8 needle README.md";
  assert.equal(isReadOnlyDiagnosticCommand(attached, root), false, "fixture must be refused");
  assert.equal(isReadOnlyDiagnosticCommand("rg -n -m 8 needle README.md", root), true, "the suggested spelling is admitted");
  const result = await refusal(attached);
  assert.equal(result.exitCode, 2);
  assert.match(String(result.stderr), /Rejected element: the flag "-m8" \(an attached value is not admitted; give it as a separate argument: -m 8\)\./u);
});

test("RCD-R6: a repeated option is named, with or without a value, and only when the repeat is the whole fault", async () => {
  for (const [command, flag] of [["rg -n -A 3 -A 5 needle docs", "-A"], ["rg -n -m 3 -m 5 needle docs", "-m"], ["head -n 3 -n 5 README.md", "-n"], ["rg -n -n needle README.md", "-n"]]) {
    assert.equal(firstUnadmittedFlag(command, root), flag, command);
    assert.equal(repeatedFlagHint(command, flag, root), `this option is given more than once and is admitted once here; keep one ${flag}`, command);
  }
  assert.equal(firstUnadmittedFlag("rg -n -A 3 -A 5 --hidden needle docs", root), null, "two faults: no single token explains it");
  assert.equal(firstUnadmittedFlag("rg -n -n --hidden needle README.md", root), null, "a repeat beside a second fault: dropping the word after the repeat must not hide it");
  assert.equal(repeatedFlagHint("rg --hidden needle README.md", "--hidden", root), null, "a flag given once is no repeat");
  assert.equal(repeatedFlagHint(undefined, "-n", root), null);
  const result = await refusal("rg -n -A 3 -A 5 needle README.md");
  assert.match(String(result.stderr), /Rejected element: the flag "-A" \(this option is given more than once and is admitted once here; keep one -A\)\./u);
});

test("RCD-R6b (C29 P2-2): a repeated -e on rg or grep names the one-pattern alternation, and that spelling is admitted", async () => {
  assert.equal(repeatedFlagHint("rg -n -e one -e two README.md", "-e", root), "this option is given more than once and is admitted once here; keep one -e; for several patterns give one -e with an alternation in single quotes, e.g. -e 'one|two'");
  assert.equal(repeatedFlagHint("grep -n -e one -e two README.md", "-e", root), "this option is given more than once and is admitted once here; keep one -e; for several patterns give one pattern with an alternation in single quotes and no -e, e.g. -E 'one|two'");
  assert.equal(isReadOnlyDiagnosticCommand("rg -n -e 'one|two' README.md", root), true, "the suggested rg spelling is admitted");
  assert.equal(isReadOnlyDiagnosticCommand("grep -n -E 'one|two' README.md", root), true, "the suggested grep spelling is admitted");
  const result = await refusal("rg -n -e one -e two README.md");
  assert.match(String(result.stderr), /keep one -e; for several patterns give one -e with an alternation/u);
});

test("RCD15: a refused ls flag gets the names-only listing spellings, a names-only flag and other commands get none", () => {
  const hint = String(lsListingHint("ls -la .git/agent-pipeline", "-la", root));
  assert.match(hint, /listed as names only/u);
  assert.match(hint, /`ls -1 <dir>`/u);
  assert.match(hint, /`find <dir> -maxdepth 1`/u);
  assert.match(hint, /intended read limit/u);
  assert.equal(lsListingHint("ls -l .git", "-l", root) === null, false);
  assert.equal(lsListingHint("ls -1 .git/agent-pipeline", "-1", root), null, "an admitted flag needs no hint");
  assert.equal(lsListingHint("ls -a .git/agent-pipeline", "-a", root), null);
  assert.equal(lsListingHint("rg --hidden needle README.md", "--hidden", root), null, "only ls gets the listing hint");
  assert.equal(lsListingHint("ls -la a | head -n 2", "-la", root), null, "pipelines are not diagnosed");
  assert.equal(lsListingHint(undefined, "-la", root), null);
  assert.equal(lsListingHint("ls -la docs", undefined, root), null);
});

test("RCD16: the unsupported-read refusal prints the ls listing hint after the flag it names (wiring pin; the control root itself is not protected in a bare checkout)", () => {
  const source = readFileSync(join(root, "plugins", "pipeline-core", "lib", "guard", "evaluate.mjs"), "utf8");
  assert.match(source, /lsListingHint\(readCommand, flag, root\)/u);
  assert.match(source, /clusterSpellingHint\(readCommand, flag, root\) \?\? lsListingHint\(readCommand, flag, root\)/u);
  assert.match(source, /flagSpellingHint\(flag\) \?\? listing/u);
  assert.match(source, /import \{[^}]*lsListingHint[^}]*\} from "\.\/read-command-diagnosis\.mjs"/u);
});

// QG-04 restatement (C22B, PO decision 2026-11-09, AC-108): this case used to pin `rg -ln` as REFUSED. A cluster of boolean flags is now admitted
// (see RCD19), so the fixture moved in place to the refusal that must stay: a cluster holding a flag that takes a value (`-nA 5`), which is refused
// although `-n -A 5` is admitted. The assertions about the hint (printed only when the grammar admits the split spelling, never for a single or long
// flag, a pipeline, an unadmitted split or a missing command) are unchanged in kind; only the fixture flags changed.
test("RCD17: a refused short-flag cluster gets the split spelling only when the grammar admits it, and the refusal prints it", async () => {
  assert.equal(isReadOnlyDiagnosticCommand("rg -nA 5 needle README.md", root), false, "fixture must be refused");
  assert.equal(isReadOnlyDiagnosticCommand("rg -n -A 5 needle README.md", root), true, "the split spelling is admitted");
  assert.equal(clusterSpellingHint("rg -nA 5 needle README.md", "-nA", root), "a combined short-flag cluster is not admitted here; give each flag on its own: -n -A");
  assert.equal(clusterSpellingHint("rg -n needle README.md", "-n", root), null, "a single flag is no cluster");
  assert.equal(clusterSpellingHint("rg --hidden needle README.md", "--hidden", root), null, "a long flag is no cluster");
  assert.equal(clusterSpellingHint("rg -nA 5 needle README.md | head -n 2", "-nA", root), null, "pipelines are not diagnosed");
  assert.equal(clusterSpellingHint("rg -zz needle README.md", "-zz", root), null, "no hint when the split spelling is refused too");
  assert.equal(clusterSpellingHint(undefined, "-nA", root), null);
  const result = await refusal("rg -nA 5 needle README.md");
  assert.equal(result.exitCode, 2);
  assert.match(String(result.stderr), /Rejected element: the flag "-nA" \(a combined short-flag cluster is not admitted here; give each flag on its own: -n -A\)\./u);
  assert.equal(isReadOnlyDiagnosticCommand("rg -nA 5 needle README.md", root), false, "the diagnosed command itself stays refused");
});

// C22B (AC-108, PO decision 2026-11-09): a combined short-flag cluster is admitted exactly when every member flag is a boolean flag the same
// command already admits on its own. Each row: [cluster, the same flags spelled out, cluster admitted?, spelled-out admitted?]. The spelled-out
// column is the baseline the grammar already had; no cluster may be admitted where its spelled-out form is not (nothing new becomes reachable).
const CLUSTER_ROWS = [
  // rg: boolean members only
  ["rg -ln needle README.md", "rg -l -n needle README.md", true, true],
  ["rg -il needle README.md", "rg -i -l needle README.md", true, true],
  ["rg -nwi needle README.md", "rg -n -w -i needle README.md", true, true],
  ["rg -cH needle README.md", "rg -c -H needle README.md", true, true],
  ["rg -noI needle README.md", "rg -n -o -I needle README.md", true, true],
  ["rg -nSs needle README.md", "rg -n -S -s needle README.md", true, true],
  ["rg -ln needle README.md plugins", "rg -l -n needle README.md plugins", true, true],
  // rg: a repeated flag is refused spelled out, so it is refused in a cluster
  ["rg -nn needle README.md", "rg -n -n needle README.md", false, false],
  // rg: a member that takes a value stays refused in a cluster, although it is admitted on its own
  ["rg -nA 5 needle README.md", "rg -n -A 5 needle README.md", false, true],
  ["rg -nC 5 needle README.md", "rg -n -C 5 needle README.md", false, true],
  ["rg -nB 5 needle README.md", "rg -n -B 5 needle README.md", false, true],
  ["rg -ne needle README.md", "rg -n -e needle README.md", false, true],
  ["rg -nm 5 needle README.md", "rg -n -m 5 needle README.md", false, true],
  ["rg -nt md needle README.md", "rg -n -t md needle README.md", false, true],
  ["rg -ng *.md needle README.md", "rg -n -g *.md needle README.md", false, true],
  ["rg -nf README.md README.md", "rg -n -f README.md README.md", false, true],
  // QG-04 restatement (C80 W2-2 / C77 Hidden #2, denial-telemetry.test.mjs:257): read-only `-r`/`--replace` formatting is admitted on its own, while `-nr` stays refused as a cluster holding a value-taking flag.
  ["rg -nr x needle README.md", "rg -n -r x needle README.md", false, true],
  // rg: members that are not admitted on their own (follow, unrestricted, search-zip, help, pcre2, mutating or hidden-reaching)
  ["rg -nu needle README.md", "rg -n -u needle README.md", false, false],
  ["rg -nL needle README.md", "rg -n -L needle README.md", false, false],
  ["rg -nz needle README.md", "rg -n -z needle README.md", false, false],
  ["rg -nh needle README.md", "rg -n -h needle README.md", false, false],
  ["rg -nP needle README.md", "rg -n -P needle README.md", false, false],
  // rg: a cluster never widens the target
  ["rg -ln needle ../outside.txt", "rg -l -n needle ../outside.txt", false, false],
  ["rg -il needle ~/.ssh/id_rsa", "rg -i -l needle ~/.ssh/id_rsa", false, false],
  // rg: after `--` a dash-led word is the pattern, not a cluster
  ["rg -n -- -ln README.md", "rg -n -- -ln README.md", true, true],
  // rg pipelines
  ["rg -ln needle README.md | head -n 2", "rg -l -n needle README.md | head -n 2", true, true],
  ["rg -n needle README.md | rg -il x", "rg -n needle README.md | rg -i -l x", true, true],
  ["rg -nA 5 needle README.md | head -n 2", "rg -n -A 5 needle README.md | head -n 2", false, true],
  // grep: boolean members only
  ["grep -in needle README.md", "grep -i -n needle README.md", true, true],
  ["grep -cn needle README.md", "grep -c -n needle README.md", true, true],
  ["grep -nFv needle README.md", "grep -n -F -v needle README.md", true, true],
  ["grep -nEi needle README.md", "grep -n -E -i needle README.md", true, true],
  ["grep -Hno needle README.md", "grep -H -n -o needle README.md", true, true],
  ["grep -hn needle README.md", "grep -h -n needle README.md", true, true],
  ["grep -nn needle README.md", "grep -n -n needle README.md", true, true],
  ["grep -in needle README.md CLAUDE.md", "grep -i -n needle README.md CLAUDE.md", true, true],
  // grep: a member that takes a value stays refused in a cluster
  ["grep -nm 5 needle README.md", "grep -n -m 5 needle README.md", false, true],
  ["grep -nC5 needle README.md", "grep -n -C5 needle README.md", false, true],
  ["grep -nA 2 needle README.md", "grep -n -A 2 needle README.md", false, true],
  ["grep -ne needle README.md", "grep -n -e needle README.md", false, false],
  ["grep -nf README.md README.md", "grep -n -f README.md README.md", false, false],
  // grep: members that are not admitted on their own (follow-recursion, perl regex, devices). QG-04, restated in place (PO decision of 2026-11-09, recursive
  // grep behind its own screen; RCD22-RCD24): -r, -l and -s are now admitted flags, so the rows that pinned them as refused say admitted, in the cluster and
  // spelled out alike; the rule this table pins (a cluster is never admitted where its spelled-out form is refused) is unchanged and still asserted below.
  ["grep -rn needle README.md", "grep -r -n needle README.md", true, true],
  ["grep -nR needle README.md", "grep -n -R needle README.md", false, false],
  ["grep -nl needle README.md", "grep -n -l needle README.md", true, true],
  ["grep -nP needle README.md", "grep -n -P needle README.md", false, false],
  ["grep -ns needle README.md", "grep -n -s needle README.md", true, true],
  ["grep -nz needle README.md", "grep -n -z needle README.md", false, false],
  // grep: a cluster never widens the target
  ["grep -in needle ../outside.txt", "grep -i -n needle ../outside.txt", false, false],
  ["grep -in needle ~/.ssh/id_rsa", "grep -i -n needle ~/.ssh/id_rsa", false, false],
  ["grep -n -- -in README.md", "grep -n -- -in README.md", true, true],
  // grep pipelines: the sink keeps its own, narrower flag set (no -o, -H, -h)
  ["grep -in needle README.md | head -n 2", "grep -i -n needle README.md | head -n 2", true, true],
  ["grep -n needle README.md | grep -ic x", "grep -n needle README.md | grep -i -c x", true, true],
  ["grep -n needle README.md | grep -io x", "grep -n needle README.md | grep -i -o x", false, false],
  ["cat README.md | grep -in x", "cat README.md | grep -i -n x", true, true],
  ["cat README.md | grep -ol x", "cat README.md | grep -o -l x", false, false],
];

test("RCD19: C22B table - a short-flag cluster is admitted exactly when every member is admitted on its own, for rg and grep, never wider than its spelled-out form", () => {
  for (const [cluster, spelled, clusterAdmitted, spelledAdmitted] of CLUSTER_ROWS) {
    assert.equal(isReadOnlyDiagnosticCommand(spelled, root), spelledAdmitted, `baseline, spelled out: ${spelled}`);
    assert.equal(isReadOnlyDiagnosticCommand(cluster, root), clusterAdmitted, `cluster: ${cluster}`);
    if (clusterAdmitted) assert.equal(spelledAdmitted, true, `a cluster is never admitted where its spelled-out form is refused: ${cluster}`);
  }
});

test("RCD20: C22B - a refused cluster that holds a value-taking flag still prints the spelled-out form, and an admitted cluster prints nothing", async () => {
  assert.equal(firstUnadmittedFlag("rg -nA 5 needle README.md", root), "-nA");
  assert.equal(clusterSpellingHint("rg -nA 5 needle README.md", "-nA", root), "a combined short-flag cluster is not admitted here; give each flag on its own: -n -A");
  const refused = await refusal("rg -nA 5 needle README.md");
  assert.equal(refused.exitCode, 2);
  assert.match(String(refused.stderr), /Rejected element: the flag "-nA" \(a combined short-flag cluster is not admitted here; give each flag on its own: -n -A\)\./u);
  assert.equal(firstUnadmittedFlag("rg -ln needle README.md", root), null, "an admitted cluster is not a refusal");
  assert.equal(clusterSpellingHint("rg -ln needle README.md", "-ln", root), null, "no hint for an admitted cluster");
});

test("RCD21: C22B - every runner route reaches the same cluster grammar: Claude, Codex and Antigravity guard runs and the PowerShell tool agree with the Bash verdict", async () => {
  const guard = await import("../../hooks/guard-lifecycle-ready.mjs");
  for (const runner of ["claude", "codex", "antigravity"]) {
    // QG-04, restated in place (PO decision of 2026-11-09, recursive grep behind its own screen): this row pinned `grep -rn` as refused. It now uses -R,
    // which stays refused (it follows links), so the claim of this case - every runner reaches the one grammar and agrees on a refusal - is unchanged.
    for (const [command, exitCode] of [["rg -ln needle README.md", 0], ["grep -in needle README.md", 0], ["rg -nA 5 needle README.md", 2], ["grep -nR needle README.md", 2]]) {
      const result = await guard.evaluateLifecycleReadyGuard({ tool_name: "Bash", tool_input: { command } }, {
        projectDir: root, runner,
        inspectProjectOnboardingV3Fn() { throw new Error("fixture: no onboarding observation"); },
      });
      assert.equal(result.exitCode, exitCode, `${runner}: ${command}`);
    }
  }
  assert.equal((await powershellVerdict("rg -ln needle README.md")).exitCode, 0);
  assert.equal((await powershellVerdict("rg -nA 5 needle README.md")).exitCode, 2);
  for (const file of ["codex-pretool-guard.mjs", "antigravity-pretool-guard.mjs"]) {
    const source = readFileSync(join(root, "plugins", "pipeline-core", "hooks", file), "utf8");
    assert.match(source, /guard-lifecycle-ready\.mjs/u, `${file} runs the one lifecycle guard`);
  }
});

async function powershellVerdict(command) {
  const guard = await import("../../hooks/guard-lifecycle-ready.mjs");
  return guard.evaluateLifecycleReadyGuard({ tool_name: "PowerShell", tool_input: { command } }, {
    projectDir: root, runner: "claude",
    inspectProjectOnboardingV3Fn() { throw new Error("fixture: no onboarding observation"); },
  });
}

test("RCD18: the PowerShell tool admits the node and git version probes and a read-only rg exactly like the Bash grammar, and nothing wider", async () => {
  for (const command of ["node --version", "node -v", "git --version", "git status --short", "git log --oneline -n 3", "rg -n needle README.md"]) {
    assert.equal((await powershellVerdict(command)).exitCode, 0, command);
  }
  for (const command of [
    "node --eval 1", "node --version --help", "git --version --help", "git push origin main", "git checkout main",
    "rg --hidden needle README.md", "rg -n needle ../outside.txt", "rg -n a,b README.md",
    "cat README.md", "ls docs", "find docs -maxdepth 1",
    "C:/tools/git.exe --version", "C:/tools/node.exe --version",
  ]) {
    const result = await powershellVerdict(command);
    assert.equal(result.exitCode, 2, command);
    assert.match(String(result.stderr), /GUARD-/u, command);
  }
});

// C22B (AC-108, PO decision 2026-11-09): recursive grep is admitted for the shapes agents type, behind its own screen (passive-read-policy.mjs, option allFiles).
function repoFixture(t, files, links = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "grep-r-grammar-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const project = join(base, "repo");
  mkdirSync(project);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(project, path)), { recursive: true });
    writeFileSync(join(project, path), content);
  }
  for (const [path, target] of Object.entries(links)) symlinkSync(target, join(project, path));
  return project;
}
const PLAIN_FILES = { "src/a.mjs": "needle\n", "src/b.md": "needle\n", "sub/dir/c.txt": "needle\n", "README.md": "needle\n" };
const rgAvailable = spawnSync("rg", ["--version"], { encoding: "utf8" }).status === 0;

test("RCD22: C22B - recursive grep: the admitted shapes, and the spellings that stay refused", (t) => {
  const plain = repoFixture(t, PLAIN_FILES);
  const withGit = repoFixture(t, { ...PLAIN_FILES, ".git/config": "x\n" });
  const worktree = repoFixture(t, { ...PLAIN_FILES, ".git": "gitdir: ../w/.git/worktrees/w\n" });
  const withDotenv = repoFixture(t, { ...PLAIN_FILES, ".env": "NEEDLE=fake\n", ".git/config": "x\n" });
  const withKey = repoFixture(t, { ...PLAIN_FILES, "build/deploy.key": "fake\n", ".ignore": "build/\n" });
  const admitted = [
    "grep -rn needle src", "grep -rl needle src", "grep -rE needle src", "grep -ril needle src", "grep -rln needle src", "grep -rnw needle src",
    "grep --recursive needle src", "grep -r needle sub/dir", "grep -rn needle src sub", "grep -rn needle README.md", "grep -r -n needle src",
    "grep -rn --include='*.mjs' needle src", "grep -rn --include '*.mjs' needle src", "grep -rn --exclude='*.md' needle src",
    "grep -rn --exclude-dir=sub needle src", "grep -rn needle src --exclude-dir=sub", "grep -rn needle src --include='*.mjs' --exclude='*.md'",
    "grep -rn needle src | head -n 20", "grep -rn needle src | head -20", "grep -rn needle src | grep -v mjs",
    "grep -rn needle src | head -n 5 && git status", "grep -rl needle src 2>/dev/null",
    "grep -l needle README.md", "grep -ws needle README.md", "grep --files-with-matches needle README.md", "grep --word-regexp --no-messages needle README.md",
  ];
  for (const command of admitted) assert.equal(isReadOnlyDiagnosticCommand(command, plain), true, command);
  // the root of a repository: .git must be excluded by name, repeated at most 8 times, and --include/--exclude relax nothing
  assert.equal(isReadOnlyDiagnosticCommand("grep -rn needle .", plain), true, "no .git, nothing sensitive");
  assert.equal(isReadOnlyDiagnosticCommand("grep -rn needle .", withGit), false, ".git directory");
  assert.equal(isReadOnlyDiagnosticCommand("grep -rn needle .", worktree), false, ".git file");
  for (const command of [
    "grep -rn needle . --exclude-dir=.git", "grep -rn needle . --exclude-dir=.git --exclude-dir=node_modules", "grep -rn --exclude-dir=.git needle .",
    "grep -rn --exclude-dir=.git --include='*.mjs' needle .", "grep -rn needle . --exclude-dir=.git | head -n 20",
  ]) {
    assert.equal(isReadOnlyDiagnosticCommand(command, withGit), true, command);
    assert.equal(isReadOnlyDiagnosticCommand(command, worktree), true, `worktree: ${command}`);
    assert.equal(isReadOnlyDiagnosticCommand(command, withDotenv), false, `a secret name is never relaxed: ${command}`);
  }
  assert.equal(isReadOnlyDiagnosticCommand("grep -rn --include='*.md' needle .", withKey), false, "--include does not relax the screen");
  assert.equal(isReadOnlyDiagnosticCommand("grep -rn --exclude='*.key' needle .", withKey), false, "--exclude does not relax the screen");
  assert.equal(isReadOnlyDiagnosticCommand("grep -rn --exclude-dir=.git needle .", withKey), false, "an unrelated exclusion does not relax it");
  assert.equal(isReadOnlyDiagnosticCommand("grep -rn --exclude-dir=build needle .", withKey), true, "the named directory is pruned");
  const eight = Array.from({ length: 8 }, (_, index) => `--exclude-dir=d${index}`).join(" ");
  assert.equal(isReadOnlyDiagnosticCommand(`grep -rn needle src ${eight}`, plain), true, "8 exclusions");
  assert.equal(isReadOnlyDiagnosticCommand(`grep -rn needle src ${eight} --exclude-dir=d8`, plain), false, "9 exclusions");
  const refused = [
    "grep -Rn needle src", "grep -R needle src", "grep --dereference-recursive needle src", "grep -rf README.md src", "grep -r -f README.md needle src",
    "grep -rP needle src", "grep -rz needle src", "grep -r needle", "grep -rn", "grep -r --include='*.mjs' needle",
    "grep -n needle src", "grep -l needle src", "grep -s needle src", "grep needle src",
    "grep -rn --include=src/*.mjs needle src", "grep -rn --include='../*.mjs' needle src", "grep -rn --include='*.mjs/..' needle src", "grep -rn --include= needle src",
    "grep -rn --exclude-dir=src/lib needle src", "grep -rn --exclude-dir='*' needle src", "grep -rn --exclude-dir=.. needle src", "grep -rn --exclude-dir= needle src",
    "grep -rn --exclude-dir=. needle src", "grep -rn --exclude-dir .git needle src", "grep -rn --exclude-dir='sub/dir' needle src", "grep -rn --exclude-dir=-x needle src",
    "grep -rn --include-dir=src needle src", "grep -rn --exclude-from=README.md needle src", "grep -rn needle src -P", "grep -rn needle src --include",
    "grep -rn needle ~/.ssh", "grep -rn needle /etc", "grep -rn needle ../outside",
    "grep -n needle README.md | grep -r x", "grep -n needle README.md | grep -l x", "grep -n needle README.md | grep -s x", "grep -n needle README.md | grep --include='*.md' x",
    "grep -rn needle src | head -n 20 extra", "grep -rn needle src | cat", "grep -rn needle src > out.txt",
  ];
  for (const command of refused) assert.equal(isReadOnlyDiagnosticCommand(command, plain), false, command);
  // D96 (an ordinary directory outside the project is readable): the same rule gives an outside tree to grep -r that rg already has, and the all-files
  // screen refuses it on the same grounds as inside (a .git, a secret name). A link out of the tree is refused (see passive-read-policy.test.mjs).
  const outsideClean = repoFixture(t, PLAIN_FILES);
  const outsideGit = repoFixture(t, { ...PLAIN_FILES, ".git/config": "x\n" });
  const outsideKey = repoFixture(t, { ...PLAIN_FILES, ".cache/deploy.key": "fake\n" });
  assert.equal(isReadOnlyDiagnosticCommand(`rg -n needle ${outsideClean}`, plain), true, "baseline: rg reads an ordinary outside directory");
  assert.equal(isReadOnlyDiagnosticCommand(`grep -rn needle ${outsideClean}`, plain), true, "a clean outside tree");
  assert.equal(isReadOnlyDiagnosticCommand(`grep -rn needle ${outsideGit}`, plain), false, "an outside tree holding .git");
  assert.equal(isReadOnlyDiagnosticCommand(`grep -rn needle ${outsideGit} --exclude-dir=.git`, plain), true, "excluded by name");
  assert.equal(isReadOnlyDiagnosticCommand(`rg -n needle ${outsideKey}`, plain), true, "baseline: the rg screen skips hidden entries and passes this tree");
  assert.equal(isReadOnlyDiagnosticCommand(`grep -rn needle ${outsideKey}`, plain), false, "the hidden key is what grep -r reads and rg does not");
});

test("RCD23: C22B - the refusal of a recursive grep over a tree the screen rejects prints one command the grammar really admits, or nothing", (t) => {
  assert.equal(typeof diagnosis.recursiveGrepHint, "function", "the hint function exists");
  const withGit = repoFixture(t, { ...PLAIN_FILES, ".git/config": "x\n" });
  const withDotenv = repoFixture(t, { ...PLAIN_FILES, ".env": "NEEDLE=fake\n", ".git/config": "x\n" });
  const hint = (command, project) => diagnosis.recursiveGrepHint(command, project);
  assert.equal(hint("grep -rn needle .", withGit), "grep -rn needle . --exclude-dir=.git");
  assert.equal(hint("grep -rln needle .", withGit), "grep -rln needle . --exclude-dir=.git");
  assert.equal(hint("grep -ri --include='*.mjs' needle .", withGit), "grep -ri '--include=*.mjs' needle . --exclude-dir=.git");
  assert.equal(hint("grep -rn 'two words' .", withGit), "grep -rn 'two words' . --exclude-dir=.git");
  // a secret-named file under a hidden directory cannot be excluded by name: the rg form (rg skips hidden entries by its own rule, and the rg screen
  // admits that tree) is the other admitted spelling. A secret name at the top is refused by BOTH screens, so there is no spelling to print.
  const withHiddenKey = repoFixture(t, { ...PLAIN_FILES, ".cache/deploy.key": "fake\n" });
  assert.equal(hint("grep -rn needle .", withHiddenKey), rgAvailable ? "rg -n needle ." : null);
  assert.equal(hint("grep -ril needle .", withHiddenKey), rgAvailable ? "rg -il needle ." : null);
  assert.equal(hint("grep -rn needle .", withDotenv), null, "a .env at the top is refused by the rg screen too");
  for (const [command, project] of [["grep -rn needle .", withGit], ["grep -rln needle .", withGit], ["grep -rn needle .", withHiddenKey]]) {
    const printed = hint(command, project);
    if (printed !== null) assert.equal(isReadOnlyDiagnosticCommand(printed, project), true, `a printed hint is admitted: ${printed}`);
    assert.equal(isReadOnlyDiagnosticCommand(command, project), false, "the diagnosed command stays refused");
  }
  assert.equal(firstUnadmittedFlag("grep -rn needle .", withGit), null, "no single flag is the fault; the hint above carries the diagnosis");
  for (const [command, project, why] of [
    ["grep -rn needle src", withGit, "an admitted command"],
    ["grep -n needle .", withGit, "not a recursive grep"],
    ["grep -Rn needle .", withGit, "-R is refused for its own reason, no suggestion built on it"],
    ["grep -rn needle . | head -n 3", withGit, "pipelines are not diagnosed"],
    ["grep -rn needle . > out.txt", withGit, "redirects are not diagnosed"],
    ["grep -rn needle ~/.ssh", withGit, "a credential operand has no admitted spelling"],
    ["grep -rn needle . --exclude-dir=.git", withDotenv, "already excluded, and the rg form is not built from a filter"],
    ["grep -rn -- needle .", withGit, "no suggestion after --"],
    ["rg -n needle .", withGit, "not grep"],
    ["", withGit, "empty"],
    [undefined, withGit, "missing"],
  ]) assert.equal(hint(command, project), null, `${why}: ${command}`);
});

test("RCD24: C22B - Claude, Codex and Antigravity run the same recursive-grep rule, the refusal prints the admitted spelling, and the PowerShell tool is not widened", async (t) => {
  const guard = await import("../../hooks/guard-lifecycle-ready.mjs");
  // A governed, READY fixture: the guard enforces the closed grammar there (an ungoverned directory is not enforced at all).
  const project = repoFixture(t, {
    ...PLAIN_FILES, ".git/config": "x\n", "pipeline.user.yaml": "schema: pipeline.user.v3\n",
    ".agent-pipeline/onboarding-consent.json": JSON.stringify({ schema: "pipeline.onboarding-consent-marker.v1", status: "consent-given-onboarding-incomplete", consentGivenAt: "2026-09-29T00:00:00.000Z" }),
  });
  const ready = { schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "session" };
  const run = (tool, command, runner = "claude") => guard.evaluateLifecycleReadyGuard({ tool_name: tool, tool_input: { command } }, {
    projectDir: project, runner, requireProjectOnboardingReadyFn() { return ready; },
  });
  for (const runner of ["claude", "codex", "antigravity"]) {
    for (const [command, exitCode] of [
      ["grep -rn needle src", 0], ["grep -rln needle src | head -n 5", 0], ["grep -rn needle . --exclude-dir=.git", 0],
      ["grep -rn needle .", 2], ["grep -Rn needle src", 2], ["grep -rn needle src --include=src/x", 2],
    ]) assert.equal((await run("Bash", command, runner)).exitCode, exitCode, `${runner}: ${command}`);
  }
  const refused = await run("Bash", "grep -rn needle .");
  assert.match(String(refused.stderr), /GUARD-READ-COMMAND-UNSUPPORTED/u);
  assert.match(String(refused.stderr), /Rejected element: .*grep -rn needle \. --exclude-dir=\.git/u);
  assert.equal((await run("PowerShell", "grep -rn needle src")).exitCode, 2, "the PowerShell tool has no grep route; the rule widens nothing there");
  assert.equal((await run("PowerShell", "rg -n needle src")).exitCode, 0);
  const grammar = (await import("./grammar-denials.mjs")).ADMITTED_GRAMMAR_SHAPES.map((shape) => shape.spelling).join("\n");
  assert.match(grammar, /grep -r/u, "the printed grammar list names recursive grep");
  assert.match(grammar, /--exclude-dir/u);
  // C73 S7c (S7b item 5): the blob-hash pipeline the guard has admitted since R1 (RCD40) is part of the printed list, and the row's own example is admitted.
  const shapes = (await import("./grammar-denials.mjs")).ADMITTED_GRAMMAR_SHAPES;
  const blobRows = shapes.filter((shape) => /cat-file \(blob\|-p\) <rev> \| sha256sum/u.test(shape.spelling));
  assert.equal(blobRows.length, 1, "the printed grammar list names the blob-hash pipeline exactly once");
  assert.equal(blobRows[0].example, "git cat-file blob HEAD:probe.txt | sha256sum", "the example names probe.txt like every other row (the table walkers write probe.txt into their fixture)");
  writeFileSync(join(project, "probe.txt"), "needle\n");
  assert.equal(isReadOnlyDiagnosticCommand(blobRows[0].example, project), true, "the row's example is admitted by the guard itself");
});

test("RCD7: the helper never grants: the diagnosed command itself stays refused", () => {
  const command = "rg --hidden needle README.md";
  assert.equal(firstUnadmittedFlag(command, root), "--hidden");
  assert.equal(isReadOnlyDiagnosticCommand(command, root), false);
});

// C71 W14 (Claude Code Windows greenfield report): `node -e` that read the state file was refused as GUARD-READ-COMMAND-UNSUPPORTED with no hint why.
// The cause is that an inline interpreter program is opaque to the guard; the working routes are the native Read tool and the state reader script.
const INLINE_PROGRAMS = [
  ['node -e "console.log(1)"', "-e"], ['node -p "1+1"', "-p"], ["node --eval 1", "--eval"], ["node --eval=1", "--eval"],
  ["node --print 1", "--print"], ["node --print=1", "--print"], ["node -pe 1", "-pe"], ["node.exe -e 1", "-e"],
];

test("RCD25 (C71 W14): the refusal of an inline node program names the opaque-interpreter cause and both working routes, and stays a refusal", async () => {
  for (const [command, flag] of INLINE_PROGRAMS) {
    assert.equal(isReadOnlyDiagnosticCommand(command, root), false, `${command}: never admitted`);
    assert.equal(firstUnadmittedFlag(command, root), flag, command);
    const result = await refusal(command);
    const stderr = String(result.stderr);
    assert.equal(result.exitCode, 2, command);
    assert.match(stderr, /GUARD-READ-COMMAND-UNSUPPORTED/u, command);
    assert.match(stderr, new RegExp(`Rejected element: the flag "${flag}" \\(this starts an inline interpreter program, which is opaque to the guard`, "u"), command);
    assert.match(stderr, /native Read tool/u, command);
    assert.match(stderr, /re-spelling it does not help/u, command);
    assert.match(stderr, /pipeline-state\.mjs inspect/u, command);
    assert.ok(!stderr.includes("--eval=") && !stderr.includes("--print="), `${command}: the program text is never echoed`);
  }
});

test("RCD26 (C71 W14): the inline-program cause covers python -c and powershell -Command, and nothing else", () => {
  for (const [command, flag] of [
    ['python -c "print(1)"', "-c"], ['python3 -c "print(1)"', "-c"], ['python.exe -c "print(1)"', "-c"],
    ['powershell -NoProfile -Command "Get-Content x"', "-Command"], ['pwsh -c "Get-Content x"', "-c"], ['powershell.exe -command "1"', "-command"],
  ]) {
    assert.equal(firstUnadmittedFlag(command, root), flag, command);
    assert.match(String(diagnosis.opaqueInterpreterHint(command, flag, root)), /inline interpreter program/u, command);
  }
  for (const command of ["python scratch/x.py", "node scratch/x.mjs", "powershell -File x.ps1", "powershell -File x.ps1 -c y", "python x.py -c y", 'node -e 1 | head -n 1', "node -e 1 > out.txt"]) {
    assert.equal(firstUnadmittedFlag(command, root), null, command);
  }
  assert.equal(diagnosis.opaqueInterpreterHint("rg --hidden needle README.md", "--hidden", root), null);
  assert.equal(diagnosis.opaqueInterpreterHint("node -e 1", "-x", root), null, "the hint belongs to the flag the helper named");
});

test("RCD27 (C71 W14): the route the refusal names is a route the guard admits", async () => {
  const { isSanctionedLifecycleCommand } = await import("../../hooks/guard-lifecycle-ready.mjs");
  const script = join(root, "plugins", "pipeline-core", "scripts", "pipeline-state.mjs");
  assert.equal(isSanctionedLifecycleCommand(`node ${script} inspect`, root), true);
});

test("C41-READ-DIAGNOSTICS: git worktree list and read-only icacls <in-root-path> are admitted while mutating forms stay refused", (t) => {
  const plain = repoFixture(t, PLAIN_FILES);
  for (const okCmd of ["git worktree list", "git worktree list --porcelain", "git worktree list -v", "icacls README.md", "icacls src"]) {
    assert.equal(isReadOnlyDiagnosticCommand(okCmd, plain), true, okCmd);
  }
  for (const badCmd of ["git worktree add ../wt", "git worktree remove ../wt", "icacls README.md /grant Everyone:F", "icacls /etc/passwd", "icacls ../outside"]) {
    assert.equal(isReadOnlyDiagnosticCommand(badCmd, plain), false, badCmd);
  }
});

test("C42-RG-SORT-KEYS: rg --sort/--sortr with ripgrep's closed sort keys are admitted while unknown keys stay refused", (t) => {
  const plain = repoFixture(t, PLAIN_FILES);
  for (const okCmd of [
    "rg --sort path needle README.md",
    "rg --sortr modified needle README.md",
    "rg --files --sort path src",
  ]) {
    assert.equal(isReadOnlyDiagnosticCommand(okCmd, plain), true, okCmd);
  }
  for (const badCmd of [
    "rg --sort bogus needle README.md",
    "rg --sort=path needle README.md",
  ]) {
    assert.equal(isReadOnlyDiagnosticCommand(badCmd, plain), false, badCmd);
  }
});

// C71 K (W-T11, C70 toil T11): the refusals of the Elephant session of 2026-11-29 gave no working spelling (`retryActions: []`). Measured cause of all four Linux shapes:
// the directory operand `scratch` holds secret-named fixture files, so the recursive tree screen (passive-read-policy.mjs) refuses the WHOLE tree; the grammar parses
// each shape fine (a clean directory admits them). The screen stays; the refusal now names the tree and prints an admitted narrower form of the same read.
// The `.ignore` mirrors this repository, where `/scratch/` is git-ignored: the project root `.` (what a stdin-reading second `rg` stage is screened as) passes the tree screen,
// while the explicit operand `scratch` is walked whole and fails it. Without it the second stage of every pipeline would be refused for the root itself.
const TREE_FILES = {
  ".ignore": "/scratch/\n", "README.md": "needle\n", "docs/a.md": "needle\n", "scratch/work/a.jsonl": "needle\n", "scratch/work/n.md": "needle\n",
  "scratch/fixtures/.env": "X=fake\n", "scratch/fixtures/b.txt": "needle\n",
};

function governedProject(t, files) {
  return repoFixture(t, {
    ...files, "pipeline.user.yaml": "schema: pipeline.user.v3\n",
    ".agent-pipeline/onboarding-consent.json": JSON.stringify({ schema: "pipeline.onboarding-consent-marker.v1", status: "consent-given-onboarding-incomplete", consentGivenAt: "2026-09-29T00:00:00.000Z" }),
  });
}

async function guardVerdict(project, tool, command) {
  const guard = await import("../../hooks/guard-lifecycle-ready.mjs");
  const ready = { schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "session" };
  return guard.evaluateLifecycleReadyGuard({ tool_name: tool, tool_input: { command } }, { projectDir: project, runner: "claude", requireProjectOnboardingReadyFn() { return ready; } });
}

function retryActionsOf(stderr) {
  const line = String(stderr).split("\n").find((candidate) => candidate.startsWith("{\"schema\":\"pipeline.guard-retry-actions.v1\""));
  assert.ok(line, `the refusal prints the retryActions envelope: ${stderr}`);
  return JSON.parse(line).retryActions;
}

const TREE_SHAPES = [
  ["find scratch -maxdepth 3 -name \"*.jsonl\"", "find"],
  ["find scratch -maxdepth 1 -name \"*.md\"", "find"],
  ["rg --files scratch | rg \"jsonl\"", "rg"],
  ["rg -l needle scratch --glob *.jsonl", "rg"],
  ["rg -n \"a|b\" scratch | head -20", "rg"],
];

test("RCD28 (C71 K): the refusal of a read over a tree the screen rejects prints one narrower form of the same read that the grammar admits, in retryActions", async (t) => {
  assert.equal(typeof diagnosis.admittedReadForm, "function", "the form finder exists");
  const project = governedProject(t, TREE_FILES);
  for (const [command, executable] of TREE_SHAPES) {
    assert.equal(isReadOnlyDiagnosticCommand(command, project), false, `${command}: the screen refuses the whole scratch tree`);
    const found = diagnosis.admittedReadForm(command, project);
    assert.ok(found, command);
    assert.equal(isReadOnlyDiagnosticCommand(found.form, project), true, `the printed form is admitted: ${found.form}`);
    assert.ok(found.form.includes("scratch/work") && !found.form.includes("scratch/fixtures"), found.form);
    const result = await guardVerdict(project, "Bash", command);
    const stderr = String(result.stderr);
    assert.equal(result.exitCode, 2, `${command}: stays a refusal`);
    assert.match(stderr, /GUARD-READ-COMMAND-UNSUPPORTED/u, command);
    assert.doesNotMatch(stderr, /Rejected element: the operator/u, `${command}: a pipeline of readers is not refused for its operator`);
    assert.match(stderr, /Rejected element: .*scratch.*whole tree.*scratch\/work/su, command);
    const actions = retryActionsOf(stderr);
    assert.equal(actions.length, 1, `${command}: one working form`);
    assert.equal(actions[0].executable, executable, command);
    assert.equal(actions[0].mutation, false);
    assert.ok(actions[0].argv.includes("scratch/work"), command);
    assert.equal(isReadOnlyDiagnosticCommand([actions[0].executable, ...actions[0].argv.map((word) => `'${word}'`)].join(" "), project), true, `${command}: the action is itself admitted`);
    assert.equal((await guardVerdict(project, "Bash", found.form)).exitCode, 0, `${command}: the printed form runs`);
  }
});

test("RCD29 (C71 K): a refused read widens nothing: no form for a secret operand, an outside path, a missing path, a write, or a tree with no admitted subdirectory", async (t) => {
  const project = governedProject(t, TREE_FILES);
  const onlyBad = governedProject(t, { "README.md": "x\n", "scratch/fixtures/.env": "X=fake\n", "scratch/fixtures/b.txt": "x\n" });
  for (const [command, why] of [
    ["rg -n needle scratch/fixtures/.env | head -5", "secret-named operand"],
    ["find /etc -maxdepth 1", "outside the project root"],
    ["rg --files ../ | rg x", "parent directory"],
    ["rg -n needle docs/a.md | head -5 > out.txt", "a redirect"],
    ["find scratch -maxdepth 2 -name '*.md' -delete", "a writer"],
    ["find scratch -maxdepth 2 -exec rm {} ;", "a runner"],
    ["rg --files scratch | tee out.txt", "a non-reader stage"],
    ["rg -n needle docs | head -5", "an admitted command needs no form"],
  ]) assert.equal(diagnosis.admittedReadForm(command, project), null, `${why}: ${command}`);
  assert.equal(diagnosis.admittedReadForm("rg --files scratch | rg jsonl", onlyBad), null, "every subdirectory is refused too: no form is invented");
  const refused = await guardVerdict(onlyBad, "Bash", "rg --files scratch | rg jsonl");
  assert.equal(refused.exitCode, 2);
  assert.deepEqual(retryActionsOf(refused.stderr), [], "nothing to offer is stated as nothing");
});

test("RCD30 (C71 K): a reader pipeline refused for a missing operand or a third stage says so instead of blaming the operator, and prints the admitted form when one exists", async (t) => {
  const project = governedProject(t, TREE_FILES);
  const missing = await guardVerdict(project, "Bash", "rg -n \"a|b\" docs/nope.md | head -20");
  assert.equal(missing.exitCode, 2);
  assert.doesNotMatch(String(missing.stderr), /Rejected element: the operator/u);
  assert.match(String(missing.stderr), /Rejected element: .*docs\/nope\.md.*does not exist/su);
  const [probe] = retryActionsOf(missing.stderr);
  assert.ok(probe && probe.argv.includes("docs/nope.md"), "the existence probe of the path on its own is the form");
  assert.equal((await guardVerdict(project, "Bash", [probe.executable, ...probe.argv.map((word) => `'${word}'`)].join(" "))).exitCode, 0, "the probe is admitted");
  const three = "rg --files docs | rg a | head -5";
  assert.equal(isReadOnlyDiagnosticCommand(three, project), false);
  const found = diagnosis.admittedReadForm(three, project);
  assert.ok(found, "the leading two stages are an admitted pipeline");
  assert.equal(isReadOnlyDiagnosticCommand(found.form, project), true, found.form);
  const refused = await guardVerdict(project, "Bash", three);
  assert.equal(refused.exitCode, 2);
  assert.equal(retryActionsOf(refused.stderr).length, 1);
});

// C71 K shape 5 (W-T11): every GUARD-POWERSHELL-GRAMMAR refusal must carry one admitted form in retryActions, not a prose example alone.
test("RCD31 (C71 K): every PowerShell grammar refusal renders a non-empty retryActions whose one action the PowerShell tool admits", async (t) => {
  const project = governedProject(t, TREE_FILES);
  const refusedShapes = [
    "Get-Content docs/a.md; Get-Content README.md", "New-Item -Path docs/x -ItemType Directory", "Set-Content -Path docs/x.txt -Value hi", "Get-Content -Foo bar baz",
    "Remove-Item docs/a.md", "git commit -m x", "node scratch/x.mjs", "$env:FOO = 'x'; node y.mjs", "cat docs/a.md", "Get-Content ../outside.txt",
  ];
  for (const command of refusedShapes) {
    const result = await guardVerdict(project, "PowerShell", command);
    assert.equal(result.exitCode, 2, command);
    assert.match(String(result.stderr), /GUARD-(?:POWERSHELL-GRAMMAR|READ-TARGET)/u, command);
    const actions = retryActionsOf(result.stderr);
    assert.equal(actions.length, 1, `${command}: one admitted form`);
    const [action] = actions;
    assert.equal(typeof action.executable, "string", command);
    assert.ok(Array.isArray(action.argv), command);
    assert.equal(action.executionBoundary, "separate-tool-call");
    const rendered = [action.executable, ...action.argv.map((word) => (/\s/u.test(word) ? `"${word}"` : word))].join(" ");
    if (!rendered.includes("<plugin-root>") && !/pipeline-state\.mjs|--help/u.test(rendered)) {
      assert.equal((await guardVerdict(project, "PowerShell", rendered)).exitCode, 0, `${command}: the action ${rendered} is admitted`);
    }
    assert.equal(action.mutation, /^(?:new-item|set-content|add-content)$/iu.test(action.executable), `${command}: the mutation flag tells the truth`);
  }
});

// C72 W6-RC (W4-G3 follow-up): the sentence a glob refusal prints must be true. W4-G3 admits a bounded stem glob (`0*.md`) beside `*.ext`, so a hint that says the filter
// "admits only `*.ext`..." sends the reader away from a form the grammar accepts. RCD11 compares the printed sentence with the constant, so it needs no restating.
test("RCD32 (C72 W6-RC): the glob-form hint names the bounded stem glob and no longer claims the filter admits only the extension forms", () => {
  assert.doesNotMatch(GLOB_FORM_HINT, /admits only/u, "the hint does not claim an exclusive list");
  assert.match(GLOB_FORM_HINT, /`0\*\.md`/u, "the hint names a stem glob");
  for (const form of ["*.md", "*.test.mjs", "**/*.md", "*.d.ts", "0*.md", "**/0*.md"]) {
    assert.equal(isReadOnlyDiagnosticCommand(`rg --files docs -g '${form}'`, root), true, `${form} is admitted, as the hint says`);
  }
  assert.equal(firstUnadmittedGlobValue("rg --files docs -g '0*.md'", root), null, "a stem glob is not named as unadmitted");
  assert.equal(firstUnadmittedGlobValue("rg --files docs -g 'w130*'", root), "w130*", "a stem without an extension stays named");
});

// C72b R2 (G1 follow-up): a glob operand under the plugin root stays refused, but the text must not claim the file is missing.
test("RCD33 (C72b R2): a glob read under the plugin root says globs are not expanded and names the admitted listing form, and stays refused", async (t) => {
  const project = governedProject(t, { "README.md": "x\n" });
  const pluginRoot = realpathSync(join(dirname(fileURLToPath(import.meta.url)), "..", ".."));
  for (const command of [`ls ${pluginRoot}/scripts/*.mjs`, `cat ${pluginRoot}/scripts/*.mjs`, `cat ${pluginRoot}/scripts/pipeline-?.mjs`]) {
    const refused = await guardVerdict(project, "Bash", command);
    const text = String(refused.stderr);
    assert.equal(refused.exitCode, 2, `${command}: stays refused`);
    assert.match(text, /GUARD-READ-TARGET-MISSING/u, `${command}: same code`);
    assert.match(text, /globs are not expanded/u, command);
    assert.match(text, /rg --files /u, command);
    assert.match(text, /ls /u, command);
    assert.match(text, /\| rg <name>/u, command);
    assert.doesNotMatch(text, /file does not exist/u, `${command}: the file is not claimed missing`);
  }
  const guessed = await guardVerdict(project, "Bash", `cat ${pluginRoot}/scripts/absent-guessed.mjs`);
  assert.match(String(guessed.stderr), /the file does not exist in the Pipeline plugin/u, "a plain missing file keeps its text");
  assert.doesNotMatch(String(guessed.stderr), /globs are not expanded/u);
  assert.equal((await guardVerdict(project, "Bash", `ls ${pluginRoot}/scripts`)).exitCode, 0, "the listing the refusal names is admitted");
  for (const listing of [`rg --files ${pluginRoot}/scripts`, `rg --files ${pluginRoot}/scripts | rg pipeline-state`]) {
    assert.equal((await guardVerdict(project, "Bash", listing)).exitCode, 0, `${listing}: the other named listing form is admitted`);
  }
});

// C75 E2 R-12 (greenfield 070_15, Antigravity): `wc -l <dir>/*.js` (a shell glob in a project path) was refused with the generic "a flag, a repeated option or a spelling" text. The refusal stays (globs are
// not expanded here) but names the glob as the cause and the one admitted form of the same intent: list the files, then read the explicit paths.
test("RCD43 (C75 E2 R-12): a glob operand in a project read is named as the cause with the admitted listing form, in text and in retryActions, and the command stays refused", async (t) => {
  const project = governedProject(t, { "docs/a.md": "needle\n", "src/b.md": "needle\n", "lib/c.md": "needle\n", "README.md": "needle\n" });
  // C92-B4 (Rune_agy #5): safe in-root single-`*` globs are admitted for wc/stat, while cat/head/rg/recursive-glob stay refused with the rg --files listing diagnosis.
  for (const [command, listing] of [["cat src/*.md", "rg --files src"], ["head -n 5 lib/c?.md", "rg --files lib"], ["rg -n needle docs/*.md", "rg --files docs"], ["wc -l docs/**/*.md", "rg --files docs"]]) {
    const refused = await guardVerdict(project, "Bash", command);
    const text = String(refused.stderr);
    assert.equal(refused.exitCode, 2, `${command}: stays refused`);
    assert.match(text, /GUARD-READ-COMMAND-UNSUPPORTED/u, command);
    assert.match(text, /shell wildcard/u, `${command}: the glob is named as the cause`);
    assert.match(text, /not expanded/u, command);
    assert.ok(text.includes(listing), `${command}: names ${listing}`);
    const [action] = retryActionsOf(refused.stderr);
    assert.ok(action && `${action.executable} ${action.argv.join(" ")}` === listing, `${command}: the one typed action is the listing`);
    assert.equal((await guardVerdict(project, "Bash", listing)).exitCode, 0, `${command}: the listing form is admitted`);
  }
  assert.equal((await guardVerdict(project, "Bash", "rg --files docs | rg '\\.md$'")).exitCode, 0, "the narrowed listing the text prints is admitted");
  // A pattern that holds a wildcard is no glob operand, a quoted literal path is not rewritten, and an admitted command is never diagnosed.
  for (const admitted of ["rg -n 'a*b' docs", "cat docs/a.md", "wc -l docs/a.md"]) {
    assert.equal((await guardVerdict(project, "Bash", admitted)).exitCode, 0, admitted);
    assert.equal(diagnosis.refusedReadDiagnosis(admitted, project), null, `${admitted}: nothing is diagnosed`);
  }
  // A glob that leaves the project is no in-project glob: it keeps the outside-root refusal.
  assert.match(String((await guardVerdict(project, "Bash", "wc -l /etc/*.conf")).stderr), /GUARD-READ-SCOPE-OUTSIDE-ROOT/u);
});

// C75 E2 R-20 (greenfield 070_15, Codex): a read of a target that does not exist yet was answered "check the spelling or create it first", which is no instruction for a READ. The text now says the read can
// follow the step that creates the file. The outside-root refusal already names the native Read tool for one exact file elsewhere (RCD12) and the missing plugin file names the listing (RCD33).
test("RCD44 (C75 E2 R-20): the missing-project-target refusal says a read can follow the step that creates the file, and no longer tells the reader to create it", () => {
  const text = missingProjectTargetDenialText("docs/not-yet-written.md", join(root, "scratch", "no-such-project"));
  assert.match(text, /GUARD-READ-TARGET-MISSING/u);
  assert.match(text, /if a step you have not run yet creates it, read it after that step/u);
  assert.match(text, /otherwise check the spelling/u);
  assert.doesNotMatch(text, /create it first/u);
});

// C73 S2 (AC-264 closest criterion; greenfield 070_15, Claude F-2/P-A, 13 transcript passes). One case per form the three runners reached for. Every verdict below is measured through the
// real guard (evaluateLifecycleReadyGuard) in two lifecycle states: BOUND (a ready gate) and UNBOUND (the consent-given marker only, no ready gate, i.e. before the bind).
const C73_PLUGIN_ROOT = realpathSync(join(dirname(fileURLToPath(import.meta.url)), "..", ".."));
const C73_FILES = { "scratch/briefing.md": "needle\n", "docs/a.md": "needle\n", "src/b.md": "needle\n", "lib/c.md": "needle\n", "README.md": "needle\n" };

function guardUnbound(project, tool, input, extra = {}) {
  return import("../../hooks/guard-lifecycle-ready.mjs").then((guard) => guard.evaluateLifecycleReadyGuard({ tool_name: tool, tool_input: input, ...extra }, { projectDir: project, runner: "claude" }));
}
const guardBoth = async (project, command) => [["unbound", await guardUnbound(project, "Bash", { command })], ["bound", await guardVerdict(project, "Bash", command)]];

test("RCD34 (C73 S2): the read forms of the greenfield runs that the clone already admits stay admitted before and after the bind, with no refusal header", async (t) => {
  const project = governedProject(t, C73_FILES);
  const admitted = [
    "cat scratch/briefing.md", `cat ${project}/scratch/briefing.md`, "cat docs/a.md src/b.md", "sed -n '1,40p' scratch/briefing.md",
    "find docs src lib -type f", "find docs src lib -type f -name '*.md'", "find . -prune -o -name '*.md' -print", `find ${project} -prune -o -name '*.md' -print`,
    "rg -n needle docs -g '!*.test.mjs'", "rg -l needle docs --glob '*.md'", "rg -o needle README.md", "which node", "sha256sum README.md",
    `cat ${C73_PLUGIN_ROOT}/skills/pipeline-start/SKILL.md`, `head -n 40 ${C73_PLUGIN_ROOT}/scripts/pipeline-start-preflight.mjs`,
  ];
  for (const command of admitted) {
    for (const [state, result] of await guardBoth(project, command)) {
      assert.equal(result.exitCode, 0, `${state}: ${command}\n${result.stderr}`);
      assert.equal(String(result.stderr ?? ""), "", `${state}: an admitted read carries no refusal header: ${command}`);
    }
  }
  // The native Read tool of a plugin file before the bind: content is admitted without a header (the header only comes with a refusal).
  const read = await guardUnbound(project, "Read", { file_path: join(C73_PLUGIN_ROOT, "skills", "pipeline-start", "SKILL.md") });
  assert.equal(read.exitCode, 0, String(read.stderr));
  assert.equal(String(read.stderr ?? ""), "", "a plugin read before the bind is admitted without a GUARD-LIFECYCLE-NOT-READY header");
});

test("RCD35 (C73 S2): an rg filename filter over a directory outside the project stays refused and the refusal names the one admitted spelling, which the guard admits", async (t) => {
  const project = governedProject(t, C73_FILES);
  const directory = `${C73_PLUGIN_ROOT}/lib/guard`;
  const refused = `rg -l needle ${directory} --glob '*.md'`;
  for (const [state, result] of await guardBoth(project, refused)) {
    const text = String(result.stderr);
    assert.equal(result.exitCode, 2, `${state}: stays refused`);
    assert.match(text, /GUARD-READ-COMMAND-UNSUPPORTED/u, state);
    assert.match(text, /not for a directory outside it/u, state);
    assert.match(text, /rg -l <pattern> <dir> \| rg '\\\.md\$'/u, `${state}: the refusal names the one admitted spelling\n${text}`);
  }
  for (const spelling of [`rg -l needle ${directory} | rg '\\.md$'`, `rg --files ${directory} | rg '\\.md$'`]) {
    for (const [state, result] of await guardBoth(project, spelling)) assert.equal(result.exitCode, 0, `${state}: ${spelling}\n${result.stderr}`);
  }
});

// C73 R1 (S2 follow-up 1): restated from "refused with a drop-this-flag sentence" to the admitted verdict, because the rg flag table (guard-command-grammar-core.mjs SEARCH_BOOLEAN) now carries -N / --no-line-number;
// the same restatement flips ROPT021 in read-option-operands.test.mjs. The sentence that told an agent to drop the flag is removed with the refusal it explained.
test("RCD36 (C73 S2, restated by C73 R1): rg -N / --no-line-number are admitted before and after the bind and carry no hint; grep -N stays refused", async (t) => {
  const project = governedProject(t, C73_FILES);
  assert.equal(clusterSpellingHint("rg -o -N needle README.md", "-N", project), null, "an admitted flag gets no hint");
  assert.equal(clusterSpellingHint("ls -N docs", "-N", project), null, "another command's -N gets none");
  assert.doesNotMatch(String((await guardVerdict(project, "Bash", "ls -N docs")).stderr), /drop this flag/u);
  assert.equal(clusterSpellingHint("rg -n needle README.md", "-n", project), null, "an admitted flag gets no hint");
  for (const command of ["rg -o -N needle README.md", "rg -N needle docs", "rg --no-line-number needle README.md", "rg -n -N needle docs | head -5"]) {
    for (const [state, result] of await guardBoth(project, command)) {
      assert.equal(result.exitCode, 0, `${state}: ${command}\n${result.stderr}`);
      assert.equal(String(result.stderr ?? ""), "", `${state}: ${command}`);
    }
  }
  for (const [state, result] of await guardBoth(project, "grep -N needle README.md")) assert.equal(result.exitCode, 2, `${state}: grep has no -N, it stays refused`);
});

// Measured: the read of one configured key is admitted as `git config --get <key>`, with or without `-C <this root>`, before the bind too. The bare `git config <key>` (and its -C form) is NOT a
// read in the grammar and stays refused; hooks/guard-lifecycle-ready.test.mjs "C23 bootstrap-binding-required" pins that refusal as part of "exactly the two author-identity writes", so it was left
// as it is. The WRITE `git config user.name <value>` / `git -C <this root> config user.name <value>` under bootstrap-binding-required was fixed by C72b G1 (isAuthorIdentityConfigCommand).
test("RCD37 (C73 S2): git config --get <key> is admitted before the bind with or without -C <this root>; the bare key, a value, an unset and a second key stay unadmitted", async (t) => {
  const project = governedProject(t, C73_FILES);
  for (const command of ["git config --get user.name", "git config --get user.email", `git -C ${project} config --get user.name`, "git config --list"]) {
    const unbound = await guardUnbound(project, "Bash", { command });
    assert.equal(unbound.exitCode, 0, `unbound: ${command}\n${unbound.stderr}`);
    assert.equal(String(unbound.stderr ?? ""), "", command);
  }
  for (const command of ["git config user.name", `git -C ${project} config user.name`, "git config user.name Someone", "git config core.hooksPath x", "git config --unset user.name", "git config --add a.b c", "git config -e", "git config", "git config a.b c d"]) {
    assert.equal(isReadOnlyDiagnosticCommand(command, project), false, `${command} is not a read`);
  }
});

// P-A (Claude report): a fresh Explore reader could not read the runner's own session transcript directory. The refusing rule is the host-wide session-collection screen of a recursive read
// in the passive-read policy (SESSION_COLLECTION_HOME_PATHS: `~/.claude/projects`, `~/.codex/sessions`), measured here with HOME pointed at a fixture. The host-supplied transcript_path names the session; its directory is the runner's own session
// directory for THIS project, admitted as a read root exactly like its `memory/` sibling. Another project's directory, a directory without a transcript_path, and credentials stay refused.
test("RCD38 (C73 S2, P-A): the directory of the host-supplied transcript_path is readable (shell and Read tool); another project's sessions, a read without transcript_path and a credential file are not", async (t) => {
  const project = governedProject(t, C73_FILES);
  const home = realpathSync(mkdtempSync(join(tmpdir(), "c73-home-")));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const previousHome = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { if (previousHome === undefined) delete process.env.HOME; else process.env.HOME = previousHome; });
  const own = join(home, ".claude", "projects", "-enc-project");
  const other = join(home, ".claude", "projects", "-enc-other");
  mkdirSync(join(own, "own", "subagents"), { recursive: true });
  mkdirSync(other, { recursive: true });
  writeFileSync(join(own, "own.jsonl"), "{\"a\":\"needle\"}\n");
  writeFileSync(join(own, "earlier.jsonl"), "{\"a\":\"needle\"}\n");
  writeFileSync(join(own, "own", "subagents", "agent-x.jsonl"), "needle\n");
  writeFileSync(join(other, "z.jsonl"), "needle\n");
  writeFileSync(join(home, ".claude", ".credentials.json"), "{\"token\":\"fake\"}\n");
  const withPath = { transcript_path: join(own, "own.jsonl"), session_id: "c73-s2" };
  const verdict = (tool, input, extra) => guardUnbound(project, tool, input, extra);
  // The refusing rule is the host-wide session-collection screen of a RECURSIVE read (passive-read-policy.mjs SESSION_COLLECTION_HOME_PATHS): a directory search stays refused without the host field.
  for (const command of [`rg -n needle ${own}`, `rg --files ${own}`, `rg -l needle ${own} | rg jsonl`]) {
    assert.equal((await verdict("Bash", { command }, withPath)).exitCode, 0, `with transcript_path: ${command}`);
    assert.equal((await verdict("Bash", { command })).exitCode, 2, `non-vacuous: the same read without transcript_path stays refused: ${command}`);
  }
  // One exact file of a session is an ordinary outside read (D96) with or without the field; it is pinned so a later change cannot narrow it.
  for (const command of [`cat ${join(own, "earlier.jsonl")}`, `ls ${own}`, `cat ${join(own, "own", "subagents", "agent-x.jsonl")}`, `rg -n needle ${join(own, "earlier.jsonl")}`]) {
    assert.equal((await verdict("Bash", { command }, withPath)).exitCode, 0, `with transcript_path: ${command}`);
    assert.equal((await verdict("Bash", { command })).exitCode, 0, `an exact file is admitted without it too: ${command}`);
  }
  assert.equal((await verdict("Read", { file_path: join(own, "earlier.jsonl") }, withPath)).exitCode, 0, "the Read tool reads a session of the own directory");
  assert.equal((await verdict("Grep", { path: own, pattern: "needle" }, withPath)).exitCode, 0, "the Grep tool searches the own session directory");
  assert.equal((await verdict("Grep", { path: own, pattern: "needle" })).exitCode, 2, "non-vacuous: the Grep tool without transcript_path stays refused");
  for (const command of [`rg -n needle ${other}`, `rg --files ${join(home, ".claude", "projects")}`]) {
    assert.equal((await verdict("Bash", { command }, withPath)).exitCode, 2, `stays refused: ${command}`);
  }
  // The root is bounded to the per-project layout (<home>/.claude/projects/<project>/<session>.jsonl). Codex keeps one directory per DAY for every project, and an unrelated directory
  // holds whatever it holds: a transcript_path there makes no directory root, so the other sessions of that collection stay unreadable by recursion.
  const day = join(home, ".codex", "sessions", "2026", "11", "30");
  mkdirSync(day, { recursive: true });
  writeFileSync(join(day, "rollout-a.jsonl"), "needle\n");
  writeFileSync(join(day, "rollout-b.jsonl"), "needle\n");
  const codexPath = { transcript_path: join(day, "rollout-a.jsonl"), session_id: "c73-s2-codex" };
  for (const command of [`rg -n needle ${day}`, `rg --files ${day}`]) {
    assert.equal((await verdict("Bash", { command }, codexPath)).exitCode, 2, `a Codex day directory is no own-session directory: ${command}`);
  }
  assert.equal((await verdict("Grep", { path: day, pattern: "needle" }, codexPath)).exitCode, 2, "the Grep tool neither");
  const loose = join(home, "loose-dir");
  mkdirSync(loose);
  writeFileSync(join(loose, "t.jsonl"), "needle\n");
  writeFileSync(join(loose, "u.jsonl"), "needle\n");
  assert.equal((await verdict("Bash", { command: `rg -n needle ${loose}` }, { transcript_path: join(loose, "t.jsonl"), session_id: "c73-s2-loose" })).exitCode, 0, "a directory outside a runner session collection is an ordinary outside directory (D96), unaffected either way");
  for (const command of [`cat ${join(home, ".claude", ".credentials.json")}`, `rg -n token ${join(home, ".claude", ".credentials.json")}`]) {
    assert.equal((await verdict("Bash", { command }, withPath)).exitCode, 2, `a credential file stays refused: ${command}`);
  }
  assert.equal((await verdict("Read", { file_path: join(home, ".claude", ".credentials.json") }, withPath)).exitCode, 2, "a credential file is never admitted");
});

// C73 R1 (Codex Critic children, greenfield 2026-11-30): a pattern that starts with dashes needs the end-of-options separator. Measured through the real guard in both lifecycle states: the separator
// directly before the pattern is already admitted for rg and for grep, so this is a pin ("not reproduced in this clone"), not a behaviour change.
test("RCD39 (C73 R1): `--` directly before a dash-led pattern is admitted for rg and grep before and after the bind; without it the flag-looking pattern stays refused; the paths keep the read-scope rule", async (t) => {
  const project = governedProject(t, { ...C73_FILES, "docs/b.md": "--verify-command\n" });
  for (const command of ['rg -ln -- "--verify-command" docs src lib', "rg -ln -- '--verify-command' docs", 'rg -n -- "--verify-command" docs/b.md | head -5', 'grep -n -- "--verify-command" docs/b.md', 'grep -rn -- "--verify-command" docs src']) {
    for (const [state, result] of await guardBoth(project, command)) {
      assert.equal(result.exitCode, 0, `${state}: ${command}\n${result.stderr}`);
      assert.equal(String(result.stderr ?? ""), "", `${state}: ${command}`);
    }
  }
  for (const command of ['rg -ln "--verify-command" docs', 'grep -n "--verify-command" docs/b.md', 'rg -n -- "--verify-command" ../outside/.env']) {
    for (const [state, result] of await guardBoth(project, command)) assert.equal(result.exitCode, 2, `${state}: ${command} stays refused`);
  }
});

// C73 R1 (Codex Critic fa31 87-93): a reviewer compares the hash of a blob with a receipt. `sha256sum <path>` hashes the checked-out file, never an older revision or an arbitrary blob id.
const C73_BLOB = "0123456789abcdef0123456789abcdef01234567";
test("RCD40 (C73 R1): `git cat-file (blob|-p) <rev:path|id> | sha256sum[ -]` and `| shasum -a 256` are admitted before and after the bind; every other composition of the shape stays refused", async (t) => {
  const project = governedProject(t, C73_FILES);
  for (const command of ["git cat-file blob HEAD:README.md | sha256sum", `git cat-file blob ${C73_BLOB} | sha256sum`, "git cat-file -p HEAD:README.md | sha256sum -", `git cat-file blob ${C73_BLOB.slice(0, 7)} | shasum -a 256`,
    "git --no-pager cat-file blob HEAD:docs/a.md | sha256sum", `git cat-file -p ${C73_BLOB} | shasum -a 256 -`]) {
    for (const [state, result] of await guardBoth(project, command)) {
      assert.equal(result.exitCode, 0, `${state}: ${command}\n${result.stderr}`);
      assert.equal(String(result.stderr ?? ""), "", `${state}: ${command}`);
    }
  }
  const refused = ["git cat-file blob HEAD:.env | sha256sum", "git cat-file blob HEAD:../x | sha256sum", "git cat-file blob HEAD:README.md | sha256sum -c", "git cat-file blob HEAD:README.md | sha256sum --check", "git cat-file blob HEAD:README.md | sha256sum README.md",
    "git cat-file blob HEAD:README.md | shasum -a 1", "git cat-file blob HEAD:README.md | shasum -a 256 -c", "git cat-file blob HEAD:README.md | shasum", "git cat-file --batch | sha256sum", "git cat-file -e HEAD:README.md | sha256sum", "git cat-file -t HEAD:README.md | sha256sum",
    "git cat-file blob HEAD:README.md README.md | sha256sum", "git cat-file blob | sha256sum", "git cat-file blob HEAD:README.md | sha256sum | head -3", "git cat-file blob HEAD:README.md | sha256sum > out.txt", "git cat-file blob HEAD:README.md | sha256sum 2>/dev/null",
    "git -c core.pager=x cat-file blob HEAD:README.md | sha256sum", "git log | sha256sum", "cat README.md | sha256sum", "rg -n needle README.md | sha256sum", "git cat-file blob HEAD:README.md | md5sum", "git cat-file blob HEAD:README.md | tee x"];
  for (const command of refused) {
    for (const [state, result] of await guardBoth(project, command)) assert.equal(result.exitCode, 2, `${state}: ${command} stays refused`);
  }
  assert.equal(isReadOnlyDiagnosticCommand("sha256sum README.md", project), true, "the narrow hash form of a checked-out file is unchanged");
});

// C73 R1 (Codex Critic fa31 87): the inline program is NOT admitted by the push change in hooks/guard-push.mjs. Measured: before the bind the lifecycle guard refuses it by its own lane; after the bind the
// lifecycle guard (a read-lane guard) does not judge it and the refusing lane is guard-push (pinned in hooks/guard-push-read-search.test.mjs, which keeps the refusal and drops the push claim).
test("RCD42 (C73 R1): before the bind an inline interpreter program that reads a git object is refused by the lifecycle guard, and the refusal is no push refusal", async (t) => {
  const project = governedProject(t, C73_FILES);
  for (const command of [`python -c 'import subprocess; print(subprocess.check_output(["git","cat-file","blob","HEAD:README.md"]))'`, `node -e 'require("child_process").execSync("git cat-file blob HEAD:README.md")'`]) {
    const result = await guardUnbound(project, "Bash", { command });
    assert.equal(result.exitCode, 2, `unbound: ${command} stays refused\n${result.stderr}`);
    assert.doesNotMatch(String(result.stderr), /HGO-NARROWER-PUSH|push target is not unambiguous|GUARD-PUSH/u, command);
  }
});

// S2 follow-up 5: the refusal of a bare `git config <key>` names the admitted read; the C23 pin that the bare key stays refused is unchanged (hooks/guard-lifecycle-ready.test.mjs "C23 bootstrap-binding-required").
test("RCD41 (C73 R1): the lifecycle refusal of a bare `git config <key>` names `git config --get <key>`, which is admitted; a write or another shape gets no such line", async (t) => {
  const project = governedProject(t, C73_FILES);
  for (const command of ["git config user.name", "git config user.email", `git -C ${project} config user.name`]) {
    const refused = await guardUnbound(project, "Bash", { command });
    assert.equal(refused.exitCode, 2, command);
    const key = command.split(" ").at(-1);
    assert.match(String(refused.stderr), new RegExp(`git config --get ${key.replace(".", "\\.")}`, "u"), `${command}: the refusal names the admitted read`);
    assert.equal((await guardUnbound(project, "Bash", { command: `git config --get ${key}` })).exitCode, 0, `git config --get ${key} is the admitted read`);
  }
  for (const command of ["git config user.name Someone", "git config --unset user.name", "git config core.hooksPath x", "git config a b c"]) {
    const refused = await guardUnbound(project, "Bash", { command });
    assert.equal(refused.exitCode, 2, command);
    assert.doesNotMatch(String(refused.stderr), /git config --get/u, `${command}: no read hint for a write or an unnamed key`);
  }
  // C73 G7b follows: `git config` with no key at all names the SHAPE of the admitted read (git config --get <key>), never a listing and never a write.
  const unnamed = await guardUnbound(project, "Bash", { command: "git config" });
  assert.equal(unnamed.exitCode, 2, "git config");
  assert.match(String(unnamed.stderr), /git config --get <key>/u, "git config: the refusal names the shape of the admitted read");
});

// C75 GW-1 (greenfield 070_15, Claude on Windows): `git config --local --get user.name` was refused because the get flag had to be the first argument.
test("C75 GW-1: a scope or display flag may stand before the git config get flag; writes stay refused", () => {
  for (const good of ["git config --get user.name", "git config --local --get user.name", "git config --global --get-all user.email",
    "git config --show-origin --local --get-regexp ^user", "git config --type=bool --local --get commit.gpgsign"]) {
    assert.equal(isReadOnlyDiagnosticCommand(good, root), true, good);
  }
  for (const bad of ["git config --local user.name x", "git config --local --unset user.name", "git config --local --add user.name x",
    "git config --local --file x --get user.name", "git config --local --get", "git config --local --replace-all user.name x"]) {
    assert.equal(isReadOnlyDiagnosticCommand(bad, root), false, bad);
  }
});

test("C101 PO-3A: literal filename glob refusals on rg --files/-l print the concrete admitted replacement command and keep the glob refused", async () => {
  assert.equal(diagnosis.literalGlobReplacementHint("rg --files docs -g 'report.md'", "report.md", root), "rg --files docs | rg 'report\\.md$'");
  assert.equal(diagnosis.literalGlobReplacementHint("rg --files --glob '**/report.md' docs", "**/report.md", root), "rg --files docs | rg 'report\\.md$'");
  assert.equal(diagnosis.literalGlobReplacementHint("rg -l needle docs -g 'report.md'", "report.md", root), "rg -l needle docs | rg 'report\\.md$'");
  assert.equal(diagnosis.literalGlobReplacementHint("rg --files -g 'Makefile' docs", "Makefile", root), "rg --files docs | rg 'Makefile$'");
  assert.equal(diagnosis.literalGlobReplacementHint("rg --files plugins -g 'w130*'", "w130*", root), null, "wildcard stem is not a literal filename");
  assert.equal(diagnosis.literalGlobReplacementHint("rg -n needle docs -g 'report.md'", "report.md", root), null, "line-output rg -n does not emit bare file paths");
  assert.equal(diagnosis.literalGlobReplacementHint("rg --files docs -g '.env'", ".env", root), null, "dotfiles never get a replacement hint");
  assert.equal(diagnosis.literalGlobReplacementHint("rg --files docs -g '../report.md'", "../report.md", root), null, "traversals never get a replacement hint");
  assert.equal(diagnosis.literalGlobReplacementHint("rg --files docs -g 'report.md' -g 'other.md'", "report.md", root), null, "two unadmitted globs get no single replacement");

  const cmd = "rg --files docs -g 'report.md'";
  const res = await refusal(cmd);
  assert.equal(res.exitCode, 2);
  assert.match(String(res.stderr), /GUARD-READ-COMMAND-UNSUPPORTED/u);
  assert.match(String(res.stderr), /admitted equivalent here: `rg --files docs \| rg 'report\\\.md\$'`/u);
  assert.equal(isReadOnlyDiagnosticCommand(cmd, root), false, "original literal glob stays refused");
  assert.equal(isReadOnlyDiagnosticCommand("rg --files docs | rg 'report\\.md$'", root), true, "printed equivalent is admitted");

  const wildcardRes = await refusal("rg --files plugins -g 'w130*'");
  assert.doesNotMatch(String(wildcardRes.stderr), /admitted equivalent here:/u);
});

test("C107-W3: mixed existing + missing plugin paths in rg report GUARD-READ-TARGET-MISSING while outside-root non-plugin targets keep GUARD-READ-SCOPE-OUTSIDE-ROOT", async (t) => {
  const project = governedProject(t, { "README.md": "needle\n" });
  const pluginRoot = realpathSync(join(dirname(fileURLToPath(import.meta.url)), "..", ".."));
  const mixedPlugin = await guardVerdict(project, "Bash", `rg -n needle ${pluginRoot}/scripts/pipeline-state.mjs ${pluginRoot}/scripts/nonexistent-c107.mjs`);
  assert.equal(mixedPlugin.exitCode, 2);
  assert.match(String(mixedPlugin.stderr), /GUARD-READ-TARGET-MISSING/u);
  assert.match(String(mixedPlugin.stderr), /scripts\/nonexistent-c107\.mjs/u);
  assert.doesNotMatch(String(mixedPlugin.stderr), /GUARD-READ-SCOPE-OUTSIDE-ROOT/u);

  const mixedOutside = await guardVerdict(project, "Bash", `rg -n needle /etc/hostname ${pluginRoot}/scripts/nonexistent-c107.mjs`);
  assert.equal(mixedOutside.exitCode, 2);
  assert.match(String(mixedOutside.stderr), /GUARD-READ-SCOPE-OUTSIDE-ROOT/u);
  assert.doesNotMatch(String(mixedOutside.stderr), /GUARD-READ-TARGET-MISSING/u);
});

test("C114 P1-A: git -C <in-root> cat-file (blob|-p) <rev:path|oid> | sha256sum/shasum -a 256 is admitted; outside -C, secret paths, and extra -C stay refused", async (t) => {
  const project = governedProject(t, { ...C73_FILES, ".git/config": "[core]\n" });
  for (const command of [
    "git -C . cat-file blob HEAD:README.md | sha256sum",
    `git -C ${project} cat-file blob ${C73_BLOB} | sha256sum`,
    `git --no-pager -C ${project} cat-file -p HEAD:docs/a.md | sha256sum -`,
    `git -C . cat-file -p ${C73_BLOB.slice(0, 7)} | shasum -a 256`,
  ]) {
    for (const [state, result] of await guardBoth(project, command)) {
      assert.equal(result.exitCode, 0, `${state}: ${command}\n${result.stderr}`);
      assert.equal(String(result.stderr ?? ""), "", `${state}: ${command}`);
    }
  }
  for (const command of [
    "git -C /etc cat-file blob HEAD:README.md | sha256sum",
    "git -C .. cat-file blob HEAD:README.md | sha256sum",
    "git -C . cat-file blob HEAD:.env | sha256sum",
    "git -C . -C . cat-file blob HEAD:README.md | sha256sum",
    "git -C . cat-file blob HEAD:README.md | md5sum",
    "git -C . cat-file blob HEAD:README.md | sha256sum 2>/dev/null",
  ]) {
    for (const [state, result] of await guardBoth(project, command)) {
      assert.equal(result.exitCode, 2, `${state}: ${command} must stay refused`);
    }
  }
});
