// SPDX-License-Identifier: SUL-1.0
/**
 * gh-cmd.test.mjs -- RED pins for the `gh` delivery classifier (slice PR-S1, task PR-S1-T).
 *
 * Contract source: specs/sprint-alfred-epic/design/pr-delivery-mode-2026-10-08.md, section 2
 * ("Common to all (slice 1)") and section 3 (test-first order, item 1), under PO decision AN
 * (specs/sprint-alfred-epic/plans/po-decisions-2026-10-07.md row AN): pull request joins push as a second
 * delivery mode; platform merge and artifact hand-off are refused as typed "unsupported", never silently
 * allowed.
 *
 * The module under test, ./gh-cmd.mjs, does not exist yet. Every case in this file therefore fails at import.
 * That is the deliverable of a test-only dispatch (QG-04): the pin comes first, the implementation follows.
 *
 * Shape of the classifier (an ALLOWLIST plus a fail-closed marker rule, in the style of commandIsGitPush in
 * ./git-cmd.mjs; it must split compound commands the way that module does, so a gh word after `cd x &&` is seen):
 *
 *   classifyGhCommand(command) -> one of
 *     { kind: "none" }                                  no `gh` invocation in the command (an argument is data)
 *     { kind: "read-only" }                             a `gh` invocation that cannot deliver or mutate
 *     { kind: "delivery", action: "pr-create" }         the one admitted delivery action of this slice
 *     { kind: "refused", code }                         code is a member of GH_DELIVERY_CODES
 *
 * Only `kind`, `code` and `action` are pinned; the result may carry further fields.
 *
 * Out of scope on purpose: `gh release create` keeps its documented separate authority (the PO approval described
 * in docs/push-release-flow.md) and is not reclassified here. One case below pins that it is NOT turned into an
 * artifact hand-off refusal.
 *
 * Run:   node --test plugins/pipeline-core/lib/gh-cmd.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { classifyGhCommand, GH_DELIVERY_CODES } from "./gh-cmd.mjs";

const PLATFORM_MERGE = "DELIVERY-UNSUPPORTED-PLATFORM-MERGE";
const ARTIFACT_HANDOFF = "DELIVERY-UNSUPPORTED-ARTIFACT-HANDOFF";
const API_MUTATION = "DELIVERY-UNSUPPORTED-API-MUTATION";
const PR_RETARGET = "DELIVERY-UNSUPPORTED-PR-RETARGET";
const CROSS_REPO = "DELIVERY-UNSUPPORTED-CROSS-REPO";
const BINDING_INCOMPLETE = "DELIVERY-PR-BINDING-INCOMPLETE";
const AUTH_HOST_MUTATION = "DELIVERY-GH-AUTH-HOST-MUTATION";
const UNCLASSIFIED = "DELIVERY-GH-UNCLASSIFIED";

/** The closed code list of design note section 2, sorted for comparison. */
const EXPECTED_CODES = [
  ARTIFACT_HANDOFF,
  API_MUTATION,
  AUTH_HOST_MUTATION,
  BINDING_INCOMPLETE,
  CROSS_REPO,
  UNCLASSIFIED,
  PLATFORM_MERGE,
  PR_RETARGET,
].sort();

const refused = (code, command) => ({ kind: "refused", code, command });
const delivery = (action, command) => ({ kind: "delivery", action, command });
const readOnly = (command) => ({ kind: "read-only", command });
const none = (command) => ({ kind: "none", command });

// ---- The table named by the briefing ---------------------------------------------------------------------------
const BRIEFED_CASES = [
  // Platform merge: refused, typed, never silently allowed (decision AN).
  refused(PLATFORM_MERGE, "gh pr merge 12"),
  refused(PLATFORM_MERGE, "gh pr merge --auto --squash 12"),
  refused(PLATFORM_MERGE, "gh api -X PUT repos/o/r/pulls/12/merge"),
  refused(
    PLATFORM_MERGE,
    `gh api graphql -f query='mutation{mergePullRequest(input:{pullRequestId:"x"}){clientMutationId}}'`,
  ),
  refused(
    PLATFORM_MERGE,
    `gh api graphql -f query='mutation{enablePullRequestAutoMerge(input:{pullRequestId:"x"}){clientMutationId}}'`,
  ),

  // Artifact hand-off: refused, typed.
  refused(ARTIFACT_HANDOFF, "gh release upload v1 a.zip"),
  refused(ARTIFACT_HANDOFF, "gh gist create a.txt"),

  // Any other non-GET gh api call: refused, typed. A field flag implies POST.
  refused(API_MUTATION, "gh api -X POST repos/o/r/issues"),
  refused(API_MUTATION, "gh api --method DELETE repos/o/r/git/refs/heads/x"),
  refused(API_MUTATION, "gh api -f title=x repos/o/r/issues"),

  // Retargeting an approved PR would move it.
  refused(PR_RETARGET, "gh pr edit 12 --base main"),

  // Cross-repo and fork PRs are unsupported in this slice.
  refused(CROSS_REPO, "gh pr create --repo other/repo --base main --head feat/x"),
  refused(CROSS_REPO, "gh pr create --head someone:feat/x --base main"),

  // The one admitted delivery action, with an explicit head and base.
  delivery("pr-create", "gh pr create --base main --head feat/x --title t --body b"),
  delivery("pr-create", "gh pr create --draft --base main --head feat/x --fill"),

  // Read-only gh stays unclassified for delivery purposes.
  readOnly("gh pr view 12"),
  readOnly("gh pr list"),
  readOnly("gh api repos/o/r/pulls/12"),
  readOnly("gh pr diff 12"),
  readOnly("gh pr checks 12"),

  // Host-wide GitHub CLI account mutation: refused with dedicated code (D35-1).
  refused(AUTH_HOST_MUTATION, "gh auth switch --hostname github.com --user other"),

  // Fail closed: a gh word the allowlist does not know is refused, never waved through.
  refused(UNCLASSIFIED, "gh pr frobnicate"),
  refused(UNCLASSIFIED, "gh extension exec x"),
  refused(UNCLASSIFIED, "gh alias set m 'pr merge'"),

  // Compound commands and disguises of the executable word.
  refused(PLATFORM_MERGE, "cd repo && gh pr merge 1"),
  refused(PLATFORM_MERGE, "GH_TOKEN=x gh pr merge 1"),
  refused(PLATFORM_MERGE, "/usr/bin/gh pr merge 1"),
  none("echo gh pr merge 1"),

  // Not gh at all.
  none("git status"),
  none("ls gh"),
];

// ---- Cases the design note names that the briefing's table does not repeat -------------------------------------
// Design note section 2: DELIVERY-PR-BINDING-INCOMPLETE (a gh pr create without an explicit --head and --base) and
// the marker rule of DELIVERY-GH-UNCLASSIFIED (substitution, nested shell). Section 3, slice 1, item 1 lists both
// in this test file. Kept in their own block so each can be struck on its own if the PO decides otherwise.
const DESIGN_NOTE_CASES = [
  refused(BINDING_INCOMPLETE, "gh pr create --base main --title t --body b"),
  refused(BINDING_INCOMPLETE, "gh pr create --head feat/x --title t --body b"),
  refused(UNCLASSIFIED, "gh pr $(echo merge) 1"),
  refused(UNCLASSIFIED, "gh pr `echo merge` 1"),
  refused(UNCLASSIFIED, "bash -c 'gh pr merge 1'"),
  // Candidate 29 (Codex greenfield run 3, C5): a data value `gh` passed to a node script file runs nothing.
  none("node /p/scripts/push-driver.mjs --root /r --transport-reference gh --remote origin"),
  none("node scripts/x.mjs --transport-reference gh"),
  refused(UNCLASSIFIED, "node scripts/x.mjs gh pr merge 1"),
  refused(UNCLASSIFIED, "node -e 'x' gh"),
  refused(UNCLASSIFIED, "node --eval x --transport-reference gh"),
  refused(UNCLASSIFIED, "python3 x.py --transport-reference gh"),
];

const ALL_CASES = [...BRIEFED_CASES, ...DESIGN_NOTE_CASES];

function describeExpectation(expected) {
  if (expected.kind === "refused") return `refused ${expected.code}`;
  if (expected.kind === "delivery") return `delivery ${expected.action}`;
  return expected.kind;
}

function assertClassification(expected) {
  const result = classifyGhCommand(expected.command);
  assert.ok(
    result !== null && typeof result === "object",
    `classifyGhCommand must return an object for: ${expected.command}`,
  );
  assert.equal(result.kind, expected.kind, `kind for: ${expected.command}`);
  if (expected.kind === "refused") {
    assert.equal(result.code, expected.code, `code for: ${expected.command}`);
    assert.ok(
      Array.isArray(GH_DELIVERY_CODES) && GH_DELIVERY_CODES.includes(result.code),
      `returned code ${String(result.code)} must be a member of GH_DELIVERY_CODES, for: ${expected.command}`,
    );
  } else {
    assert.equal(result.code, undefined, `a ${expected.kind} result carries no refusal code, for: ${expected.command}`);
  }
  if (expected.kind === "delivery") {
    assert.equal(result.action, expected.action, `action for: ${expected.command}`);
  }
}

for (const expected of ALL_CASES) {
  test(`PR-S1: ${describeExpectation(expected)}: ${expected.command}`, () => {
    assertClassification(expected);
  });
}

// ---- The closed code list ---------------------------------------------------------------------------------------
test("PR-S1: GH_DELIVERY_CODES is exactly the closed code list, without duplicates", () => {
  assert.ok(Array.isArray(GH_DELIVERY_CODES), "GH_DELIVERY_CODES must be an array");
  assert.equal(new Set(GH_DELIVERY_CODES).size, GH_DELIVERY_CODES.length, "no duplicate code");
  assert.deepEqual([...GH_DELIVERY_CODES].sort(), EXPECTED_CODES);
});

test("PR-S1: the table uses only codes from GH_DELIVERY_CODES", () => {
  assert.ok(Array.isArray(GH_DELIVERY_CODES), "GH_DELIVERY_CODES must be an array");
  const used = ALL_CASES.filter((c) => c.kind === "refused").map((c) => c.code);
  for (const code of used) {
    assert.ok(GH_DELIVERY_CODES.includes(code), `table code ${code} is not in GH_DELIVERY_CODES`);
  }
});

test("PR-S1: every code in GH_DELIVERY_CODES is exercised by at least one table case", () => {
  assert.ok(Array.isArray(GH_DELIVERY_CODES), "GH_DELIVERY_CODES must be an array");
  const used = new Set(ALL_CASES.filter((c) => c.kind === "refused").map((c) => c.code));
  for (const code of GH_DELIVERY_CODES) {
    assert.ok(used.has(code), `GH_DELIVERY_CODES member ${code} has no table case`);
  }
});

// ---- Out of scope: gh release create ----------------------------------------------------------------------------
test("PR-S1: gh release create is not reclassified as an artifact hand-off (its authority lives elsewhere)", () => {
  // `gh release create` keeps its documented separate PO approval (docs/push-release-flow.md); this slice must not
  // absorb it. Two things are wrong: calling it an artifact hand-off, and calling it read-only (it publishes). Which
  // other kind it gets (for example a fail-closed unclassified refusal) is left open on purpose.
  const result = classifyGhCommand("gh release create v1 --title t --notes n");
  assert.ok(result !== null && typeof result === "object", "classifyGhCommand must return an object");
  assert.ok(
    result.kind !== "refused" || result.code !== ARTIFACT_HANDOFF,
    `gh release create must not be classified as ${ARTIFACT_HANDOFF}`,
  );
  assert.notEqual(result.kind, "read-only", "gh release create publishes; it is not read-only");
});

// ---- PR-S1-T2: the classifier's fail-open paths (Critic PR-F1, PR-F2, PR-F4; dispatcher ruling 28) -------------------
// Contract source: specs/sprint-alfred-epic/evidence/critic-2026-10-07/pr-s1-full.md, finding PR-F1 (a redirection
// prefix or an unlisted wrapper hides the gh word, so the command classifies `none`), PR-F2 (GH_REPO / GH_HOST are
// ignored, so a cross-repo or cross-host pull request is admitted) and PR-F4 (two deliveries in one command report
// only the first), and the "Dispatcher disposition" ruling 28 beneath them. These pins are RED by design until the
// classifier follows the ruling (QG-04: the pin comes first, the implementation follows). Every input below is only
// ever handed to classifyGhCommand as text; none of it is executed. The cases reuse the helpers and the assertion
// above and live in their own table so the existing cases and the closed-code-list checks are untouched.
const PR_S1_T2_GROUPS = [
  {
    // Ruling 28 (a): redirection tokens (`[0-9]*[<>]...`, `&>...`) are skipped when locating the command word, so the
    // command is classified exactly like the plain `gh pr merge 1`.
    label: "(a) a redirection prefix is skipped",
    cases: [
      refused(PLATFORM_MERGE, "2>/dev/null gh pr merge 1"),
      refused(PLATFORM_MERGE, ">out.txt gh pr merge 1"),
      refused(PLATFORM_MERGE, "</dev/null gh pr merge 1"),
      refused(PLATFORM_MERGE, "&>/dev/null gh pr merge 1"),
      refused(PLATFORM_MERGE, "gh pr view 1 >/dev/null && 2>/dev/null gh pr merge 1"),
    ],
  },
  {
    // Ruling 28 (b), the fail-closed marker rule: a segment whose command word is not gh, a transparent wrapper or an
    // opaque runner, but whose text holds a gh word followed by pr, api, release, repo or gist, is unclassified
    // (refused), never `none` and never `read-only`. `env -S` and the git / vim shapes are pinned for gh only.
    label: "(b) the marker rule refuses an unlisted wrapper",
    cases: [
      refused(UNCLASSIFIED, "winpty gh pr merge 1"),
      refused(UNCLASSIFIED, "strace -f gh pr merge 1"),
      refused(UNCLASSIFIED, "flock /tmp/l gh pr merge 1"),
      refused(UNCLASSIFIED, "op run -- gh pr merge 1"),
      refused(UNCLASSIFIED, "coproc gh pr merge 1"),
      refused(UNCLASSIFIED, "winpty gh api -X PUT repos/o/r/pulls/12/merge"),
      refused(UNCLASSIFIED, "env -S 'gh pr merge 1'"),
      refused(UNCLASSIFIED, "git -c alias.x='!gh pr merge 1' x"),
      refused(UNCLASSIFIED, "vim -c '!gh pr merge 1'"),
    ],
  },
  {
    // Ruling 28 (c): any GH_REPO or GH_HOST assignment in the command (prefix, `env`, `export`) makes a delivery
    // unsupported cross-repo, in the shape the existing --repo case asserts.
    label: "(c) a GH_REPO / GH_HOST assignment is cross-repo",
    cases: [
      refused(CROSS_REPO, "GH_REPO=other/repo gh pr create --base main --head feat/x"),
      refused(CROSS_REPO, "env GH_REPO=o/r gh pr create --base main --head feat/x"),
      refused(CROSS_REPO, "export GH_REPO=other/repo && gh pr create --base main --head feat/x"),
      refused(CROSS_REPO, "GH_HOST=evil.example gh pr create --base main --head feat/x"),
    ],
  },
  {
    // Ruling 28 (d): more than one delivery action in one command cannot be bound to one head and base.
    label: "(d) two deliveries in one command are an incomplete binding",
    cases: [
      refused(BINDING_INCOMPLETE, "gh pr create --base main --head feat/x && gh pr create --base release --head feat/y"),
    ],
  },
];

for (const { label, cases } of PR_S1_T2_GROUPS) {
  for (const expected of cases) {
    test(`PR-S1-T2: ${label}: ${describeExpectation(expected)}: ${expected.command}`, () => {
      assertClassification(expected);
    });
  }
}

test("PR-S1-T2: (b) negative control: `echo gh` stays non-refused (no pr, api, release, repo or gist after the gh word)", () => {
  const result = classifyGhCommand("echo gh");
  assert.ok(result !== null && typeof result === "object", "classifyGhCommand must return an object");
  assert.notEqual(result.kind, "refused", "a bare gh word with no pr, api, release, repo or gist after it is data");
});

// ---- PR-S1-T3: the marker rule across redirections and glued options (Critic PR-D1; dispatcher ruling 43) -----------
// Contract source: specs/sprint-alfred-epic/evidence/critic-2026-10-07/pr-s1-delta.md, finding PR-D1 and ruling 43.
// A redirection between the gh word and its subcommand, or an option glued to its value, must not hide the marker.
// Every input is only ever handed to classifyGhCommand as text; none of it is executed.
const PR_S1_T3_REFUSED = [
  "winpty gh 2>/dev/null pr merge 1",
  "strace -f gh >/dev/null pr merge 1",
  "winpty gh 2>&1 pr create",
  "flock /tmp/l -c'gh pr merge 1'",
  "env -S'gh pr merge 1'",
];

for (const command of PR_S1_T3_REFUSED) {
  test(`PR-S1-T3: ${command}`, () => {
    assertClassification(refused(UNCLASSIFIED, command));
  });
}

// Controls: the module's current result is `{ kind: "none" }` for both.
for (const command of ["winpty gh 2>/dev/null --version", "echo gh 2>/dev/null pr merge 1"]) {
  test(`PR-S1-T3: control stays none: ${command}`, () => {
    const result = classifyGhCommand(command);
    assert.ok(result !== null && typeof result === "object", "classifyGhCommand must return an object");
    assert.equal(result.kind, "none", `control must keep its current result for: ${command}`);
  });
}

// ---- D230 (PO tile, 2026-11-01): the closed `gh run` class ---------------------------------------------------------
// `gh run rerun <numeric id> [--failed]` is its own kind `ci-rerun` (no guard refuses it); `gh run watch <numeric id>` and
// `gh run view|list` are read-only; every other `gh run` shape stays unclassified. Inputs are only text for the classifier.
const D230_RERUN = [
  ["gh run rerun 12345", "12345", false],
  ["gh run rerun 12345 --failed", "12345", true],
  ["gh run rerun --failed 12345", "12345", true],
  ["gh run rerun '12345'", "12345", false],
  ["cd repo && gh run rerun 7 --failed", "7", true],
  ["GH_TOKEN=x gh run rerun 7", "7", false],
  ["/usr/bin/gh run rerun 7", "7", false],
];

for (const [command, runId, failedOnly] of D230_RERUN) {
  test(`D230: ci-rerun: ${command}`, () => {
    const result = classifyGhCommand(command);
    assert.equal(result.kind, "ci-rerun");
    assert.equal(result.action, "ci-rerun");
    assert.equal(result.runId, runId);
    assert.equal(result.failedOnly, failedOnly);
    assert.equal(result.code, undefined, "a ci-rerun result carries no refusal code");
  });
}

const D230_READ_ONLY = [
  "gh run watch 12345",
  "gh run watch 12345 --exit-status",
  "gh run watch 12345 --exit-status --compact --interval 20",
  "gh run watch 12345 -i 5",
  "gh run view 12345",
  "gh run view 12345 --log-failed",
  "gh run list",
  "gh run list --branch main",
];

for (const command of D230_READ_ONLY) {
  test(`D230: read-only: ${command}`, () => {
    assertClassification(readOnly(command));
  });
}

const D230_UNCLASSIFIED = [
  "gh run rerun",
  "gh run rerun abc",
  "gh run rerun 12345 67890",
  "gh run rerun 12345 --job 99",
  "gh run rerun 12345 -j 99",
  "gh run rerun 12345 --debug",
  "gh run rerun 12345 --repo other/repo",
  "gh run rerun 12345 --failed=true",
  "gh run rerun 12345abc",
  "gh run rerun 12345; echo x && gh run rerun 6 7",
  "gh run watch",
  "gh run watch abc",
  "gh run watch 12345 --interval x",
  "gh run watch 12345 --repo other/repo",
  "gh run cancel 12345",
  "gh run delete 12345",
  "gh run download 12345",
  "gh run",
  "gh run frobnicate 1",
];

for (const command of D230_UNCLASSIFIED) {
  test(`D230: unclassified: ${command}`, () => {
    assertClassification(refused(UNCLASSIFIED, command));
  });
}

test("D230: two reruns in one command are refused unclassified", () => {
  assertClassification(refused(UNCLASSIFIED, "gh run rerun 1 && gh run rerun 2"));
});

test("D230: a GH_REPO or GH_HOST assignment beside a rerun is a cross-repo refusal", () => {
  assertClassification(refused(CROSS_REPO, "GH_REPO=other/repo gh run rerun 12345"));
  assertClassification(refused(CROSS_REPO, "export GH_HOST=example.invalid && gh run rerun 12345"));
});

// Residue, pinned as known and not widened by D230: the marker rule of this module names pr/api/release/repo/gist, so a `gh run`
// shape hidden behind an UNLISTED wrapper (`winpty gh run cancel 1`, `env -S'gh run rerun 1'`) reads as `none`, exactly as before
// D230 for `gh run cancel`. Adding `run` to the marker would make every `git commit -m "... gh run ..."` an unclassified refusal.
test("D230: substitution or a shell wrapper hiding the rerun is never ci-rerun and never none", () => {
  for (const command of ["gh run rerun $(echo 1)", "gh run rerun `echo 1`", "bash -c 'gh run rerun 1'"]) {
    const result = classifyGhCommand(command);
    assert.notEqual(result.kind, "ci-rerun", `must not be ci-rerun: ${command}`);
    assert.notEqual(result.kind, "none", `must not be none: ${command}`);
  }
});

test("D230: the most severe result wins: a rerun beside a pull request create stays delivery, beside a merge stays refused", () => {
  assert.equal(classifyGhCommand("gh run rerun 1 && gh pr create --base main --head feat/x").kind, "delivery");
  assert.equal(classifyGhCommand("gh run rerun 1 && gh pr merge 1").kind, "refused");
  assert.equal(classifyGhCommand("gh run watch 1 && gh run rerun 1").kind, "ci-rerun");
});

test("D35-1: gh auth switch/login/logout fails closed with DELIVERY-GH-AUTH-HOST-MUTATION and names the PO terminal reason while gh auth status stays read-only", () => {
  assert.equal(classifyGhCommand("gh auth status").kind, "read-only");
  for (const cmd of ["gh auth switch -u other", "gh auth switch --hostname github.com --user other", "gh auth login", "gh auth logout"]) {
    const res = classifyGhCommand(cmd);
    assert.equal(res.kind, "refused", cmd);
    assert.equal(res.code, AUTH_HOST_MUTATION, cmd);
    assert.match(res.reason, /mutates the host-wide GitHub CLI account state.*attended terminal/u, cmd);
  }
});

// C73 S8 (AC-264, greenfield 2026-11-30 E3): push-init takes the gh word as the VALUE of its own --transport-reference flag (a Git credential helper
// reference, data to the script). With the absolute root the command classified `none`; with `"$PWD"` the substitution marker beside the gh word
// refused it DELIVERY-GH-UNCLASSIFIED. The exemption below is exactly that one shape; every other gh word beside a substitution stays refused.
const PUSH_INIT = "node /p/scripts/push-init.mjs";
const PUSH_INIT_TAIL = "--by APS --remote rune-test --destination refs/heads/x --transport-kind credential-helper";
const E3_NONE = [
  `${PUSH_INIT} --root /abs/root ${PUSH_INIT_TAIL} --transport-reference "!gh auth git-credential"`,
  `${PUSH_INIT} --root "$PWD" ${PUSH_INIT_TAIL} --transport-reference "!gh auth git-credential"`,
  `${PUSH_INIT} --root "\${PWD}" ${PUSH_INIT_TAIL} --transport-reference "!gh auth git-credential"`,
  `node "/p/scripts/push-init.mjs" --root "$PWD" ${PUSH_INIT_TAIL} --transport-reference "!gh auth git-credential"`,
  `${PUSH_INIT} --root "$PWD" ${PUSH_INIT_TAIL} --transport-reference gh`,
  `${PUSH_INIT} --root "$PWD" --transport-reference 'gh' ${PUSH_INIT_TAIL}`,
];
const E3_STAYS_REFUSED = [
  // the substitution is not a plain variable
  `${PUSH_INIT} --root "$(pwd)" ${PUSH_INIT_TAIL} --transport-reference "!gh auth git-credential"`,
  `${PUSH_INIT} --root "\`pwd\`" ${PUSH_INIT_TAIL} --transport-reference "!gh auth git-credential"`,
  `${PUSH_INIT} --root "\${X:-gh pr merge 1}" ${PUSH_INIT_TAIL} --transport-reference "!gh auth git-credential"`,
  `${PUSH_INIT} --root $(pwd) ${PUSH_INIT_TAIL} --transport-reference "!gh auth git-credential"`,
  // the value itself reaches a gh subcommand or a substitution
  `${PUSH_INIT} --root "$PWD" ${PUSH_INIT_TAIL} --transport-reference "!gh pr merge 1"`,
  `${PUSH_INIT} --root /abs/root ${PUSH_INIT_TAIL} --transport-reference "!gh pr merge 1"`,
  `${PUSH_INIT} --root "$PWD" ${PUSH_INIT_TAIL} --transport-reference "!gh $X"`,
  // a gh word in the value with a subcommand in the NEXT word (the node-script marker rule refused these before the exemption too)
  `${PUSH_INIT} --root /abs/root --transport-reference gh pr merge 1`,
  `${PUSH_INIT} --root "$PWD" --transport-reference gh pr merge 1`,
  `${PUSH_INIT} --root "$PWD" --transport-reference "gh" api x`,
  // a gh word outside that one value, a second reference flag, another script, a different interpreter or a wrapper
  `${PUSH_INIT} --root "$PWD" --note "gh auth" ${PUSH_INIT_TAIL} --transport-reference "!gh auth git-credential"`,
  `${PUSH_INIT} --root "$PWD" ${PUSH_INIT_TAIL} --transport-reference "!gh auth git-credential" --transport-reference gh`,
  `node /p/scripts/other.mjs --root "$PWD" ${PUSH_INIT_TAIL} --transport-reference "!gh auth git-credential"`,
  `node -e x /p/scripts/push-init.mjs --root "$PWD" --transport-reference "!gh auth git-credential"`,
  `bash -c 'node /p/scripts/push-init.mjs --root "$PWD" --transport-reference "!gh auth git-credential"'`,
  // a second command, a here-document or a line break in the invocation
  `${PUSH_INIT} --root "$PWD" ${PUSH_INIT_TAIL} --transport-reference "!gh auth git-credential" && gh pr merge 1`,
  `${PUSH_INIT} --root "$PWD" ${PUSH_INIT_TAIL} --transport-reference "!gh auth git-credential" ; gh pr merge 1`,
  `${PUSH_INIT} --root "$PWD" ${PUSH_INIT_TAIL}\ngh pr merge 1 --transport-reference "!gh auth git-credential"`,
  `gh pr merge 1 "$PWD" --transport-reference "!gh auth git-credential"`,
];
test("C73 S8 E3: a gh word only inside push-init's own --transport-reference value classifies none, with a plain variable beside it too", () => {
  for (const command of E3_NONE) assert.deepEqual(classifyGhCommand(command), { kind: "none" }, command);
});
test("C73 S8 E3: every other gh word beside a substitution, and every wider shape around push-init, stays refused DELIVERY-GH-UNCLASSIFIED", () => {
  for (const command of E3_STAYS_REFUSED) {
    const result = classifyGhCommand(command);
    assert.equal(result.kind, "refused", command);
    assert.equal(result.code, UNCLASSIFIED, command);
  }
});
