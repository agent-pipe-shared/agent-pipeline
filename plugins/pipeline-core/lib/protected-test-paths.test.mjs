#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
//
// Direct unit tests for `extractShellWriteTargets()`, the shared write-target-extraction
// helper split out of `protectedTestPathShellHit()` (backlog:
// 2026-08-18-guard-devplan-and-guard-testpath-have-no-bash-write-lane.md, "Design,
// 2026-08-19", step 1). The behavioral proof that this split did not change
// `protectedTestPathShellHit()`'s own outward behavior is the TPSHELL-* suite in
// `guard-lifecycle-ready.test.mjs`, which imports and exercises `protectedTestPathShellHit()`
// end to end (it stays green, unmodified, across this refactor); this file instead exercises
// the NEW shared function directly, covering the same shapes that suite already tests.

import assert from "node:assert/strict";
import test from "node:test";

import { extractShellWriteTargets, protectedTestPathRuleFor, protectedTestPathShellHit } from "./protected-test-paths.mjs";

const TARGET = "plugins/pipeline-core/hooks/guard-push.test.mjs";

/** All candidate strings, order-preserved, for readable assertions. */
function candidates(command, opts = {}) {
  return extractShellWriteTargets({ command, root: "/repo", ...opts }).map((t) => t.candidate);
}

function lanes(command, opts = {}) {
  return extractShellWriteTargets({ command, root: "/repo", ...opts }).map((t) => t.lane);
}

test("extractShellWriteTargets: a redirect target is a candidate on the 'redirect' lane", () => {
  const targets = extractShellWriteTargets({ command: `printf x > ${TARGET}`, root: "/repo" });
  assert.deepEqual(targets, [{ candidate: TARGET, lane: "redirect" }]);
});

test("extractShellWriteTargets: an append redirect (>>) is also a candidate", () => {
  assert.ok(candidates(`printf x >> ${TARGET}`).includes(TARGET));
});

test("extractShellWriteTargets: write-capable executables yield their non-flag operands", () => {
  for (const command of [
    `cp scratch/fake.mjs ${TARGET}`,
    `mv scratch/fake.mjs ${TARGET}`,
    `rm ${TARGET}`,
    `truncate -s 0 ${TARGET}`,
    `tee ${TARGET}`,
  ]) {
    assert.ok(candidates(command).includes(TARGET), `no candidate for: ${command}`);
    assert.ok(lanes(command).includes("write-command"), `no write-command lane for: ${command}`);
  }
});

test("extractShellWriteTargets: copy-like writers inspect only their destination, while move keeps its destructive source", () => {
  const scratchDestination = "scratch/probe-copy.test.mjs";
  assert.deepEqual(candidates(`cp ${TARGET} ${scratchDestination}`), [scratchDestination]);
  assert.deepEqual(candidates(`install ${TARGET} ${scratchDestination}`), [scratchDestination]);
  assert.deepEqual(candidates(`ln ${TARGET} ${scratchDestination}`), [scratchDestination]);
  assert.deepEqual(candidates(`mv ${TARGET} ${scratchDestination}`), [TARGET, scratchDestination]);
});

test("extractShellWriteTargets: sed/perl/ruby only contribute a candidate when an in-place flag is present", () => {
  assert.ok(candidates(`sed -i s/a/b/ ${TARGET}`).includes(TARGET));
  assert.deepEqual(candidates(`sed s/a/b/ ${TARGET}`), [], "no in-place flag -> no candidate");
});

test("extractShellWriteTargets: git write verbs yield their operand on the 'git-working-tree-write' lane", () => {
  const targets = extractShellWriteTargets({ command: `git checkout HEAD -- ${TARGET}`, root: "/repo" });
  assert.ok(targets.some((t) => t.candidate === TARGET && t.lane === "git-working-tree-write"));
});

test("mutating git apply cannot masquerade as a scratch-only write", () => {
  for (const command of [
    "git apply scratch/change.patch",
    "git apply -R scratch/change.patch",
    "git apply --reverse scratch/change.patch",
    "git apply --cached scratch/change.patch",
    "git apply -",
    "git -C other apply scratch/change.patch",
    "git apply --check --apply scratch/change.patch",
    "git apply scratch/change.patch; true",
  ]) {
    assert.throws(() => extractShellWriteTargets({ command, root: "/repo" }),
      /mutating git apply has unbound patch targets/u, command);
  }
  assert.deepEqual(extractShellWriteTargets({ command: "git apply --check scratch/change.patch", root: "/repo" }), []);
  assert.deepEqual(extractShellWriteTargets({ command: "git apply --check -- scratch/change.diff", root: "/repo" }), []);
});

// pipeline.codex-signed-candidate-worktree-admission, acceptance clause 'the exact strict read-only preflight must also be
// admitted without admitting an actual patch write, mixed commands, an unsafe path, or ambiguous arguments'.
// Delivered in d02409a8a (readOnlyGitApplyCheckArguments); pinned here for the strict spellings and every listed refusal.
test("the strict read-only git apply --check preflight is admitted; a write, a mixed command, an unsafe path or an ambiguous argument is not", () => {
  for (const command of [
    "git apply --check --whitespace=error scratch/change.patch",
    "git apply --check --whitespace error scratch/change.patch",
    "git apply --check --whitespace=error-all -- scratch/change.diff",
    "git -C other apply --check --whitespace=error scratch/change.patch",
    "git --no-pager -C other apply --check scratch/change.patch",
  ]) {
    assert.deepEqual(extractShellWriteTargets({ command, root: "/repo" }), [], command);
  }
  for (const command of [
    "git apply --check --whitespace=bogus scratch/change.patch",
    "git apply --check --whitespace scratch/change.patch",
    "git apply --whitespace=error --check scratch/change.patch",
    "git apply --check --index scratch/change.patch",
    "git apply --check --directory=src scratch/change.patch",
    "git apply --check --reject scratch/change.patch",
    "git apply --check scratch/change.txt",
    "git apply --check ../outside.patch",
    "git apply --check",
    "git apply --check -",
    "git -C .. apply --check scratch/change.patch",
    "git -C other -C other apply --check scratch/change.patch",
    "git -c core.hooksPath=x apply --check scratch/change.patch",
    "git apply --check scratch/change.patch && git apply scratch/change.patch",
    "git apply --check scratch/change.patch; git apply scratch/change.patch",
  ]) {
    assert.throws(() => extractShellWriteTargets({ command, root: "/repo" }),
      /mutating git apply has unbound patch targets/u, command);
  }
});

// C66 T32: `git apply --stat/--numstat/--summary` only print what a patch would do, exactly like `--check`; they are
// admitted alone or combined with `--check`/`--reverse` (each once), under the same patch-path validation.
test("C66 T32: git apply --stat, --numstat and --summary (alone or combined with --check) are read-only and admitted", () => {
  for (const command of [
    "git apply --stat scratch/change.patch",
    "git apply --numstat scratch/change.patch",
    "git apply --summary scratch/change.patch",
    "git apply --stat --summary scratch/change.patch",
    "git apply --stat --numstat --summary --check scratch/change.patch",
    "git apply --check --stat scratch/change.patch",
    "git apply --check --summary --whitespace=error scratch/change.patch",
    "git apply --reverse --stat scratch/change.patch",
    "git apply --stat --reverse scratch/change.patch",
    "git apply --stat -- scratch/change.diff",
    "git -C other apply --stat scratch/change.patch",
  ]) {
    assert.deepEqual(extractShellWriteTargets({ command, root: "/repo" }), [], command);
  }
});

test("C66 T32: a stat form never admits a write, a repeated flag, an unsafe path or an ambiguous argument", () => {
  for (const command of [
    "git apply --stat",
    "git apply --stat -",
    "git apply --stat ../outside.patch",
    "git apply --stat scratch/change.txt",
    "git apply --stat --stat scratch/change.patch",
    "git apply --stat --apply scratch/change.patch",
    "git apply --stat --index scratch/change.patch",
    "git apply --stat --cached scratch/change.patch",
    "git apply --stat --directory=src scratch/change.patch",
    "git apply --reverse scratch/change.patch",
    "git apply --whitespace=error --stat scratch/change.patch",
    "git apply --stat scratch/change.patch && git apply scratch/change.patch",
    "git apply --stat scratch/change.patch; git apply scratch/change.patch",
  ]) {
    assert.throws(() => extractShellWriteTargets({ command, root: "/repo" }),
      /mutating git apply has unbound patch targets/u, command);
  }
});

test("NVA-B8: Git revision-only working-tree verbs never invent a path from a commit or ref", () => {
  for (const command of [
    "git revert --no-edit d2b1dbfc",
    "git cherry-pick 0123456789abcdef0123456789abcdef01234567",
    "git merge --no-ff feature/recovery-route",
  ]) assert.deepEqual(candidates(command), [], command);
});

test("NVA-B8: explicit pathspec-bearing Git writes and rebase shell payloads stay detected", () => {
  const checkout = candidates(`git checkout HEAD -- ${TARGET}`);
  assert.ok(checkout.includes(TARGET));
  const payload = extractShellWriteTargets({
    command: `git rebase --exec 'rm ${TARGET}' main`,
    root: "/repo",
  });
  assert.ok(payload.some((target) => target.candidate === TARGET && target.lane === "opaque-interpreter-code"));
});

test("extractShellWriteTargets: read-only git subcommands and plain readers contribute nothing", () => {
  for (const command of [
    `cat ${TARGET}`,
    `rg -n describe ${TARGET}`,
    `git add ${TARGET}`,
    `git diff ${TARGET}`,
    `git log ${TARGET}`,
    `node --test ${TARGET}`,
    `node ${TARGET}`,
  ]) {
    assert.deepEqual(candidates(command), [], `unexpected candidate for a read/run command: ${command}`);
  }
});

test("extractShellWriteTargets: opaque interpreter payloads contribute every path-shaped token, on the 'opaque-interpreter-code' lane", () => {
  const command = `node -e "require('fs').writeFileSync('${TARGET}','x')"`;
  const targets = extractShellWriteTargets({ command, root: "/repo" });
  assert.ok(targets.some((t) => t.candidate === TARGET && t.lane === "opaque-interpreter-code"));
});

test("extractShellWriteTargets: an opaque payload naming only a bare basename yields the basename as a candidate (needle-matching happens one layer up)", () => {
  const command = `node -e "writeFileSync(join(dir,'guard-push.test.mjs'),'x')"`;
  const targets = extractShellWriteTargets({ command, root: "/repo" });
  assert.ok(targets.some((t) => t.candidate === "guard-push.test.mjs" && t.lane === "opaque-interpreter-code"));
});

// C68 D2 (A15, AC-239): creating a new branch from the current commit changes no file, so its branch name is no path candidate; a start point can move the tree and keeps the old reading.
test("extractShellWriteTargets: creating a new branch with no start point yields no candidate, a start point or a pathspec still does", () => {
  const cands = (command) => extractShellWriteTargets({ command, root: "/repo" }).map((t) => t.candidate);
  for (const command of ["git checkout -b feat/new-branch", "git switch -c feat/new-branch", "git -C /repo checkout -b feat/new-branch"]) {
    assert.deepEqual(cands(command), [], command);
  }
  assert.deepEqual(cands("git checkout -B feat/new-branch"), ["feat/new-branch"], "a reset of an existing branch keeps the conservative reading");
  assert.deepEqual(cands("git checkout -b feat/new-branch origin/main"), ["feat/new-branch", "origin/main"], "a start point can switch the tree");
  assert.deepEqual(cands("git switch -c feat/new-branch origin/main"), ["feat/new-branch", "origin/main"]);
  assert.ok(cands("git checkout feat/x -- src/app.js").includes("src/app.js"), "a pathspec checkout is still a write");
  assert.ok(cands("git checkout feat/x").includes("feat/x"), "a plain switch keeps its conservative reading");
  assert.deepEqual(cands("git checkout -b ../escape"), ["../escape"], "a name that is not a plain branch name keeps the old reading");
});

// C68 D2 (R7, AC-239): `node -e "const ..."` named the keyword `const` as a product path in the design phase. A bare identifier OUTSIDE a quoted literal of a code-language
// payload is code, never a path; the same word INSIDE a literal stays a candidate, and a shell payload (`sh -c`) keeps every word.
test("extractShellWriteTargets: code words outside the quoted literals of a node -e payload are not candidates", () => {
  const candidates = (command) => extractShellWriteTargets({ command, root: "/repo" }).filter((t) => t.lane === "opaque-interpreter-code").map((t) => t.candidate);
  for (const word of ["const", "fs", "let", "console", "require", "process"]) {
    assert.ok(!candidates(`node -e "const fs = require('fs'); let x = 1; console.log(process.argv.length)"`).includes(word), word);
  }
  // A property chain outside a literal is code too (`console.log`, `process.argv.length`); a path with a slash or a dash is not.
  assert.deepEqual(candidates(`node -e "const n = 1; console.log(process.argv.length + n)"`).filter((c) => c !== "-e"), []);
  assert.ok(candidates(`node -e "const n = 1; ./scratch/run.mjs"`).includes("./scratch/run.mjs"));
});

test("extractShellWriteTargets: a literal inside the code stays a candidate, also a bare name held in a variable or in a shell payload", () => {
  const candidates = (command) => extractShellWriteTargets({ command, root: "/repo" }).filter((t) => t.lane === "opaque-interpreter-code").map((t) => t.candidate);
  assert.ok(candidates(`node -e "var p = 'Makefile'; require('fs').writeFileSync(p, 'x')"`).includes("Makefile"));
  assert.ok(candidates(`node -e "require('fs').writeFileSync('Makefile', 'x')"`).includes("Makefile"));
  assert.ok(candidates(`python3 -c "p = 'Makefile'; open(p, 'w')"`).includes("Makefile"));
  assert.ok(candidates(`sh -c "rm Makefile"`).includes("Makefile"), "a shell payload keeps every word");
  assert.ok(candidates(`node -e "const p = 'unterminated; require('fs')"`).includes("unterminated"), "an unbalanced quote keeps its words");
});

test("extractShellWriteTargets: an unparseable command with a named write executable falls back to path tokens on the 'unparsed-command' lane", () => {
  // A `;`-composed command is refused by the closed shell grammar and therefore unparseable
  // by parseGuardCommand -- the same shape guard-lifecycle-ready.mjs's own grammar tests use.
  const command = `rm ${TARGET}; echo done`;
  const targets = extractShellWriteTargets({ command, root: "/repo" });
  assert.ok(targets.some((t) => t.candidate === TARGET && t.lane === "unparsed-command"));
});

test("NVA-B-UNPARSED-CAVEAT-1: an unparsed command may refuse a protected-path MENTION after a writer elsewhere", () => {
  // This command is never executed. The semicolon makes it unparseable to the
  // closed grammar; `rm` names a writer for an unprotected target and the protected
  // path is only printf content. The conservative fallback must say that distinction.
  const command = `rm scratch/note.txt; printf '%s' ${TARGET}`;
  const targets = extractShellWriteTargets({ command, root: "/repo" });
  assert.ok(
    targets.some((t) => t.candidate === TARGET
      && t.lane === "unparsed-command"
      && t.classification === "conservative-possible-write"),
    `missing conservative classification: ${command}`,
  );
});

test("NVA-B-UNPARSED-CAVEAT-1: a resolved shell write stays a confirmed target", () => {
  const targets = extractShellWriteTargets({ command: `rm ${TARGET}`, root: "/repo" });
  assert.ok(
    targets.some((t) => t.candidate === TARGET
      && t.lane === "write-command"
      && t.classification === undefined),
  );
});

test("extractShellWriteTargets: an unparseable command naming no writer yields nothing", () => {
  const command = `cat ${TARGET}; echo done`;
  assert.deepEqual(candidates(command), []);
});

test("extractShellWriteTargets: PowerShell write cmdlets yield the operand on the 'powershell-write-cmdlet' lane, Get-Content yields nothing", () => {
  const targets = extractShellWriteTargets({ command: `Set-Content ${TARGET} "x"`, toolName: "PowerShell" });
  assert.ok(targets.some((t) => t.candidate === TARGET && t.lane === "powershell-write-cmdlet"));
  assert.deepEqual(
    extractShellWriteTargets({ command: `Get-Content ${TARGET}`, toolName: "PowerShell" }),
    [],
  );
});

test("extractShellWriteTargets: empty/blank command and a caller passing no arguments both yield an empty array", () => {
  assert.deepEqual(extractShellWriteTargets({ command: "", root: "/repo" }), []);
  assert.deepEqual(extractShellWriteTargets({ command: "   ", root: "/repo" }), []);
  assert.deepEqual(extractShellWriteTargets(), []);
});

// NVA-B-GITARGV (backlog:
// 2026-09-01-an-authorized-rebase-demands-a-fresh-po-signature-after-every-conflict.md,
// Requirement 3): git commands are parsed per subcommand rather than by the generic
// `operands(argv)` walk, so a `-c` global option's value and the subcommand itself are never
// mistaken for a path. Positive cases 3, 4, 5 from that item.

test("NVA-B-GITARGV case 3: a global -c KEY=VALUE is never a candidate, even as a separate argv entry", () => {
  assert.deepEqual(candidates("git -c core.editor=true rebase --continue"), []);
  // The glued form was never actually buggy (it already starts with "-"), pinned here so a
  // future change to the global-option skip cannot silently regress it either.
  assert.deepEqual(candidates("git -ccore.editor=true rebase --continue"), []);
});

test("NVA-B-GITARGV: a -c value is excluded independent of the rebase-specific no-pathspec rule", () => {
  // Case 3's own reproduction uses `rebase`, which is unconditionally candidate-free on its
  // own (see the GIT_NO_PATHSPEC_VERBS test below) -- this uses `restore` instead, so the
  // absence of "core.editor=true" here can only be explained by the global-option-value
  // exclusion, not by rebase's separate blanket rule.
  assert.deepEqual(candidates(`git -c core.editor=true restore -- ${TARGET}`), [TARGET]);
});

test("NVA-B-GITARGV case 4: git checkout --ours -- <path> yields only the real pathspec, never checkout/--ours/a revision", () => {
  assert.deepEqual(candidates(`git checkout --ours -- ${TARGET}`), [TARGET]);
  // The same shape with an explicit revision before "--" must drop the revision too.
  assert.deepEqual(candidates(`git checkout HEAD --ours -- ${TARGET}`), [TARGET]);
});

test("NVA-B-GITARGV: without a \"--\" separator, checkout still yields the bare token as a candidate (no narrowing)", () => {
  // git itself resolves this shape as a branch switch OR a restore-from-HEAD depending on
  // repository state; treating it as never a pathspec would stop detecting the genuine
  // "restore a protected file from HEAD without the safety --" bypass.
  assert.deepEqual(candidates(`git checkout ${TARGET}`), [TARGET]);
});

test("NVA-B-GITARGV case 5: git rebase --show-current-patch is a repository-wide mutator with no real pathspec, so it yields no candidates", () => {
  assert.deepEqual(candidates("git rebase --show-current-patch"), []);
  // Every other ordinary rebase invocation is equally candidate-free -- rebase never takes a
  // user-specified working-tree pathspec.
  assert.deepEqual(candidates("git rebase --continue"), []);
  assert.deepEqual(candidates("git rebase main"), []);
});

test("NVA-B-GITARGV: the git subcommand itself is never a candidate for any git write verb", () => {
  assert.ok(!candidates(`git restore ${TARGET}`).includes("restore"));
  assert.ok(candidates(`git restore ${TARGET}`).includes(TARGET));
});

// NVA-B-ROUNDK (round-K review findings F1 and F2 against the NVA-B-GITARGV change above).
// Both are regressions of Requirement 3/4 of the same backlog item, not new requirements.

/**
 * F1. Requirement 3 names `checkout` AND `restore` as the two subcommands whose real pathspecs
 * must be determined; only `checkout` got the `[<tree-ish>] [--] <pathspec>` grammar, so
 * `restore`'s tree-ish -- spelled `--source <rev>`, as a SEPARATE argv entry -- was still
 * extracted as a file candidate. The glued `--source=<rev>` form was never affected (it starts
 * with "-"), which is exactly why the defect survived: the two spellings disagreed.
 */
test("NVA-B-ROUNDK F1: git restore uses the same tree-ish/pathspec grammar as checkout", () => {
  assert.deepEqual(candidates(`git restore --source HEAD -- ${TARGET}`), [TARGET]);
  assert.deepEqual(candidates(`git restore --source=HEAD -- ${TARGET}`), [TARGET]);
  // Both spellings must now agree, which is the property the defect broke.
  assert.deepEqual(
    candidates(`git restore --source HEAD -- ${TARGET}`),
    candidates(`git restore --source=HEAD -- ${TARGET}`),
  );
  // No "--" at all: the bare "restore a protected file from HEAD without the safety --" bypass
  // shape must STILL be detected. Narrowing detection is not an acceptable way to close F1.
  assert.deepEqual(candidates(`git restore ${TARGET}`), [TARGET]);
});

/**
 * F2. `rebase`'s own operands are revisions and must never become file candidates
 * (Requirement 3), but the string argument of `--exec` is an opaque SHELL PAYLOAD, a different
 * token class in the same argv -- and Requirement 4 lists `exec` among the shapes that must
 * stay refused. The blanket `rebase -> []` rule dropped both classes at once. The payload is
 * handled on the established `opaque-interpreter-code` lane, the same lane `node -e`/`python3
 * -c` payloads already use, because it is the same kind of input: one opaque word whose
 * path-shaped runs are the candidates.
 */
test("NVA-B-ROUNDK F2: a git rebase --exec payload contributes its path-shaped tokens", () => {
  for (const command of [
    `git rebase --exec "sed -i s/a/b/ ${TARGET}" main`,
    `git rebase --exec="sed -i s/a/b/ ${TARGET}" main`,
    `git rebase -x "sed -i s/a/b/ ${TARGET}" main`,
    `git rebase --onto upstream --exec "rm ${TARGET}" main`,
  ]) {
    const targets = extractShellWriteTargets({ command, root: "/repo" });
    assert.ok(
      targets.some((t) => t.candidate === TARGET && t.lane === "opaque-interpreter-code"),
      `payload path not extracted: ${command}`,
    );
  }
});

test("NVA-B-ROUNDK F2, other direction: rebase's own revisions stay non-candidates", () => {
  // The whole point of the blanket rule stands: a revision is never a file candidate. Closing
  // F2 must not buy the payload back by reintroducing invented revision candidates.
  const withExec = candidates(`git rebase --exec "sed -i s/a/b/ ${TARGET}" main`);
  assert.ok(!withExec.includes("main"), "reintroduced a revision candidate");
  assert.ok(!withExec.includes("rebase"), "reintroduced the subcommand as a candidate");
  assert.ok(!withExec.includes("--exec"), "reintroduced the flag itself as a candidate");
  assert.deepEqual(candidates("git rebase main"), []);
  assert.deepEqual(candidates("git rebase --continue"), []);
  assert.deepEqual(candidates("git rebase --onto upstream topic"), []);
  assert.deepEqual(candidates("git -c core.editor=true rebase --continue"), []);
  // NVA-B-OPAQUELANE-1: before this fix, the payload's own tokens were contributed unfiltered
  // (a bare word is path-shaped too), which is exactly the over-broad "mention, not write"
  // behaviour that item corrects -- the payload now gets the SAME write-target extraction this
  // module performs on any shell command, recursively, and `true` writes nothing. What must
  // still never appear is a token from rebase's own operands -- here, `main`.
  assert.deepEqual(candidates('git rebase --exec "true" main'), []);
});

test("NVA-B-ROUNDK F2: the exec payload lane is only opened for the verb that has one", () => {
  // `git clean -x` is a real flag that takes NO value; treating "-x" as a payload option for
  // every git write verb would invent candidates out of its neighbours.
  assert.ok(!lanes(`git clean -x -d -f`).includes("opaque-interpreter-code"));
  assert.deepEqual(candidates("git clean -x -d -f"), []);
});

/**
 * F1 (round L). git's `parse-options` resolves any UNAMBIGUOUS prefix of a long option, so a
 * table keyed on the byte-identical spelling `--exec` was a bypass rather than a rule: the
 * abbreviation missed the table, `rebase` yields no operand candidates by design, and the
 * command was admitted with no candidate at all.
 *
 * MEASURED, not inferred -- real git executed in a throwaway fixture repository
 * (`scratch/nva-roundl/measure-f1.mjs`, output `scratch/nva-roundl/evidence/f1-measurement.txt`,
 * git 2.53.0): `git rebase --exe <cmd> main`, `--ex <cmd>`, `--exe=<cmd>` and `--ex=<cmd>` all
 * exited 0 and EXECUTED the payload; `--e` was refused as ambiguous ("could be --empty or
 * --exec"); `--execute` was refused as an unknown option. The finding is confirmed.
 */
test("NVA-B-ROUNDL F1: an abbreviated --exec spelling git actually accepts still yields the payload", () => {
  for (const command of [
    `git rebase --exe "sed -i s/a/b/ ${TARGET}" main`,
    `git rebase --ex "sed -i s/a/b/ ${TARGET}" main`,
    `git rebase --exe="sed -i s/a/b/ ${TARGET}" main`,
    `git rebase --ex="sed -i s/a/b/ ${TARGET}" main`,
    // Ambiguous for git itself, so this exact command never runs. Over-approximating git's
    // ambiguity check is the fail-CLOSED direction and costs only a candidate on a command git
    // already rejects -- the alternative is re-encoding git's ambiguity table here, which is
    // the same enumeration mistake one layer down.
    `git rebase --e "sed -i s/a/b/ ${TARGET}" main`,
  ]) {
    const targets = extractShellWriteTargets({ command, root: "/repo" });
    assert.ok(
      targets.some((t) => t.candidate === TARGET && t.lane === "opaque-interpreter-code"),
      `abbreviated payload option not extracted: ${command}`,
    );
  }
});

test("NVA-B-ROUNDL F1: a rebase long option enumerated in NEITHER table still yields its argument as a payload", () => {
  // The structural half of the finding, and the half a fix that merely adds `--exe` to a list
  // would leave open: behind a verb with no other candidate source, an unrecognised option must
  // fail CLOSED. None of these spellings is in the payload table or the known-option table --
  // including one that is not even a prefix of `--exec`.
  for (const command of [
    `git rebase --frobnicate "rm ${TARGET}" main`,
    `git rebase --run-command="rm ${TARGET}" main`,
    `git rebase --exec-on-each "rm ${TARGET}" main`,
  ]) {
    const targets = extractShellWriteTargets({ command, root: "/repo" });
    assert.ok(
      targets.some((t) => t.candidate === TARGET && t.lane === "opaque-interpreter-code"),
      `an unenumerated option's argument was not treated as a payload: ${command}`,
    );
  }
});

test("NVA-B-ROUNDL F1: closing the abbreviation hole narrows nothing -- ordinary rebase stays candidate-free", () => {
  // The four shapes the finding's own scope names, re-asserted here so a future change to the
  // payload lane cannot buy coverage by inventing revision candidates.
  assert.deepEqual(candidates("git rebase main"), []);
  assert.deepEqual(candidates("git rebase --continue"), []);
  assert.deepEqual(candidates("git rebase --onto upstream topic"), []);
  assert.deepEqual(candidates("git -c core.editor=true rebase --continue"), []);
  // Abbreviations of a KNOWN non-payload option must stay non-payload as well, or every
  // short-hand invocation starts inventing candidates out of its neighbours.
  assert.deepEqual(candidates("git rebase --cont"), []);
  assert.deepEqual(candidates("git rebase --ont upstream topic"), []);
  assert.deepEqual(candidates("git rebase --no-autosquash main"), []);
  // And the payload lane still contributes nothing beside `main` -- NVA-B-OPAQUELANE-1: `true`
  // writes nothing, so recursive write-target extraction on the payload correctly finds none.
  assert.deepEqual(candidates('git rebase --exe "true" main'), []);
});

// NVA-B-OPAQUELANE-1 (backlog:
// 2026-09-02-the-opaque-payload-lane-refuses-a-mention-not-a-write.md). The lane's own denial
// text claimed a mention was admitted and only a detected write refused, but the classifier
// could not tell the two apart. These pin resolution 1: the write/mention distinction for the
// shapes the lane can resolve into a call structure, and the fail-closed default for the rest.

test("NVA-B-OPAQUELANE-1: a protected path merely MENTIONED in a write call's content argument is admitted -- node -e and python3 -c both", () => {
  // The round-L case: prose written to an UNPROTECTED scratch note happens to name the
  // protected suite. The write target is scratch/note.txt; the protected name is only in the
  // content being written, never itself a write call's own first argument. Harmless glue tokens
  // (the "-e"/"-c" flag, a bare ".") and the genuine, unprotected "scratch/note.txt" target are
  // still legitimately extracted -- this asserts the PROTECTED name specifically is absent, the
  // same convention every other "not claimed" assertion in this file already uses.
  assert.ok(
    !candidates(`node -e "require('fs').writeFileSync('scratch/note.txt','mentions ${TARGET}')"`)
      .includes(TARGET),
  );
  assert.ok(
    !candidates(`python3 -c "open('scratch/note.txt','w').write('mentions ${TARGET}')"`)
      .includes(TARGET),
  );
});

test("NVA-B-OPAQUELANE-1: python3 -c open() with no write-capable mode is never a target -- reading is unaffected", () => {
  assert.ok(!candidates(`python3 -c "open('${TARGET}').read()"`).includes(TARGET));
  assert.ok(!candidates(`python3 -c "open('${TARGET}','r').read()"`).includes(TARGET));
});

test("NVA-B-OPAQUELANE-1: git rebase --exec RUNNING a protected suite (node --test, no eval flag) is admitted, not refused as a write", () => {
  assert.deepEqual(candidates(`git rebase --exec "node --test ${TARGET}" main`), []);
  assert.deepEqual(candidates(`git rebase -x "node --test ${TARGET}" main`), []);
});

test("NVA-B-OPAQUELANE-1: a shape this lane cannot resolve into a call structure stays refused (fail-closed) -- variable indirection", () => {
  // A realistic bypass attempt, not a contrived parse failure: the protected path is assigned
  // to a variable first, so it is never itself a recognised call's own literal argument. The
  // lane cannot follow the indirection and must not guess it is safe.
  const command = `node -e "var p='${TARGET}'; require('fs').writeFileSync(p,'x')"`;
  const targets = extractShellWriteTargets({ command, root: "/repo" });
  assert.ok(
    targets.some((t) => t.candidate === TARGET
      && t.lane === "opaque-interpreter-code"
      && t.classification === "conservative-possible-write"),
    `an unresolved shape was silently admitted: ${command}`,
  );
});

test("NVA-B-UNPARSED-CAVEAT-1: a structured opaque known-write target remains resolved", () => {
  const command = `node -e "require('fs').writeFileSync('${TARGET}','x')"`;
  const targets = extractShellWriteTargets({ command, root: "/repo" });
  assert.ok(
    targets.some((t) => t.candidate === TARGET
      && t.lane === "opaque-interpreter-code"
      && t.classification === undefined),
  );
});

test("NVA-B-UNPARSED-CAVEAT-1: a dynamic opaque known-write expression remains conservative", () => {
  const command = `node -e "require('fs').writeFileSync(resolveDestination('${TARGET}'),'x')"`;
  const targets = extractShellWriteTargets({ command, root: "/repo" });
  assert.ok(
    targets.some((t) => t.candidate === TARGET
      && t.lane === "opaque-interpreter-code"
      && t.classification === "conservative-possible-write"),
  );
});

// ALF-C-C6G24-LIVE (G24-D3-F1): the live matchers must normalise separators like
// protected-baseline.mjs normal(): fold backslashes, collapse runs of "/", strip "./".
const GUARD_FILE = "plugins/pipeline-core/hooks/guard-git.mjs";
const GUARD_RULES = [{ id: "TP-ALIAS", re: /plugins\/pipeline-core\/hooks\/guard-git\.mjs$/iu, reason: "alias pin" }];
const GUARD_SPELLINGS = [
  GUARD_FILE,
  "plugins//pipeline-core//hooks//guard-git.mjs",
  "plugins\\\\pipeline-core\\\\hooks\\\\guard-git.mjs",
  "plugins\\/pipeline-core//hooks\\\\guard-git.mjs",
  "./plugins//pipeline-core/hooks/guard-git.mjs",
  "plugins/./pipeline-core/./hooks/guard-git.mjs",
];

test("G24-D3-F1: protectedTestPathRuleFor resolves doubled/mixed separator spellings to the canonical rule", () => {
  for (const spelling of GUARD_SPELLINGS) {
    assert.equal(protectedTestPathRuleFor(GUARD_RULES, spelling), GUARD_RULES[0], spelling);
  }
  assert.equal(protectedTestPathRuleFor(GUARD_RULES, "plugins//pipeline-core//hooks//guard-git.mjs.bak"), null);
  assert.equal(protectedTestPathRuleFor(GUARD_RULES, "plugins//pipeline-core//hooks//guard-other.mjs"), null);
});

test("G24-D3-F1: the shell/candidate path (protectedTestPathShellHit) matches doubled-separator spellings", () => {
  for (const spelling of GUARD_SPELLINGS) {
    const hit = protectedTestPathShellHit({ command: `printf x > ${spelling}`, rules: GUARD_RULES, root: "/repo" });
    assert.equal(hit?.rule, GUARD_RULES[0], spelling);
  }
  const neighbour = protectedTestPathShellHit({
    command: "printf x > plugins//pipeline-core//hooks//guard-other.mjs", rules: GUARD_RULES, root: "/repo",
  });
  assert.equal(neighbour, null);
});

// C75 AO (AC-264, PO tile 2026-12-03): the dev-plan shell lane names the directories `mkdir` creates itself (lib/guard/devplan-shell-lane.mjs); the shared extraction does not list `mkdir` as a writer.
test("C75-AO: a command that only names mkdir beside a protected path it reads is no write (the unparsed fallback does not widen)", () => {
  for (const command of [
    "mkdir scratch/x ; rg -n x plugins/pipeline-core/hooks/guard-git.mjs",
    "echo mkdir ; node --test plugins/pipeline-core/hooks/guard-git.mjs | tail -3",
    "mkdir scratch/x && node --test plugins/pipeline-core/hooks/guard-git.mjs | tail -3",
    "rg -n mkdir plugins/pipeline-core/hooks/guard-git.mjs | head -5",
  ]) {
    assert.equal(protectedTestPathShellHit({ command, rules: GUARD_RULES, root: "/repo" }), null, command);
  }
});

// C76 FU1 (C75 AO follow-up; AC-264 is the closest existing accepted criterion): the admitted mkdir shapes are pinned against the protected-test-path lane, so making `mkdir` a writer there can never newly refuse them.
test("C76-FU1: the admitted mkdir shapes name no protected test path", () => {
  for (const command of ["mkdir scratch/x", "mkdir -p scratch/x", "mkdir -m 755 scratch/x", "mkdir -p .claude/worktrees/x", "mkdir -p src/app"]) {
    assert.equal(protectedTestPathShellHit({ command, rules: GUARD_RULES, root: "/repo" }), null, command);
  }
});

// C76 FU1b (C75 AO follow-up, part 1 of FU1; AC-264 is the closest existing accepted criterion): a parsed `mkdir` is judged by the protected-test-path rules like `touch`; the unparsed fallback stays narrow (the C75-AO pin above).
test("C76-FU1b: mkdir of a protected test path is judged like touch (same rule, candidate and lane)", () => {
  const expected = protectedTestPathShellHit({ command: `touch ${GUARD_FILE}`, rules: GUARD_RULES, root: "/repo" });
  assert.equal(expected?.rule, GUARD_RULES[0]);
  assert.equal(expected.lane, "write-command");
  for (const command of [
    `mkdir ${GUARD_FILE}`,
    `mkdir -p ${GUARD_FILE}`,
    `mkdir -p -- ${GUARD_FILE}`,
    `mkdir -m 755 ${GUARD_FILE}`,
    `mkdir --mode 755 ${GUARD_FILE}`,
    `mkdir --mode=755 ${GUARD_FILE}`,
    `mkdir -pm 755 ${GUARD_FILE}`,
    `mkdir -p scratch/x ${GUARD_FILE}`,
    `mkdir -p ${GUARD_FILE} scratch/x`,
  ]) {
    const result = protectedTestPathShellHit({ command, rules: GUARD_RULES, root: "/repo" });
    assert.equal(result?.rule, expected.rule, command);
    assert.equal(result?.candidate, expected.candidate, command);
    assert.equal(result?.lane, expected.lane, command);
  }
});

test("C76-FU1b: the mode value of mkdir is no target and the targets are marked as directory creation", () => {
  const targetsOf = (command) => extractShellWriteTargets({ command, root: "/repo", toolName: "Bash", platform: "linux" });
  for (const command of ["mkdir -m 755 app", "mkdir --mode 755 app", "mkdir --mode=755 app", "mkdir -pm 755 app", "mkdir -p -m 755 app"]) {
    const targets = targetsOf(command);
    assert.deepEqual(targets.map((target) => target.candidate), ["app"], command);
    assert.ok(targets.every((target) => target.directoryCreate === true && target.lane === "write-command"), command);
  }
  assert.deepEqual(targetsOf("mkdir -p -- -odd scratch/x").map((target) => target.candidate), ["-odd", "scratch/x"]);
});
