#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { inspectRepositoryFreshness } from "./repository-freshness.mjs";

const SCRIPT = fileURLToPath(new URL("./repository-freshness.mjs", import.meta.url));
const roots = [];
let passed = 0;
const failures = [];

function git(cwd, ...args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed`);
  return result.stdout.trim();
}

function configure(repo) {
  git(repo, "config", "user.email", "freshness@example.invalid");
  git(repo, "config", "user.name", "Freshness Test");
}

function commit(repo, label) {
  writeFileSync(join(repo, `${label}.txt`), `${label}\n`);
  git(repo, "add", `${label}.txt`);
  git(repo, "commit", "-q", "-m", label);
}

function fixture(name) {
  const root = mkdtempSync(join(tmpdir(), `repository-freshness-${name}-`));
  roots.push(root);
  const remote = join(root, "remote.git");
  const seed = join(root, "seed");
  const checkout = join(root, "checkout");
  git(root, "init", "--bare", "-q", remote);
  git(root, "init", "-q", "-b", "main", seed);
  configure(seed);
  commit(seed, "base");
  git(seed, "remote", "add", "origin", remote);
  git(seed, "push", "-q", "-u", "origin", "main");
  git(root, "clone", "-q", "-b", "main", remote, checkout);
  configure(checkout);
  return { root, remote, seed, checkout };
}

function setRepositoryMode(repo, mode) {
  const directory = join(repo, ".claude");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "pipeline.json"), `${JSON.stringify({ repositoryMode: mode })}\n`);
}

function snapshot(repo) {
  const fetchHead = join(repo, ".git", "FETCH_HEAD");
  return {
    head: git(repo, "rev-parse", "HEAD"),
    refs: git(repo, "show-ref"),
    config: git(repo, "config", "--local", "--list"),
    status: git(repo, "status", "--porcelain=v1"),
    index: readFileSync(join(repo, ".git", "index")).toString("base64"),
    objects: git(repo, "count-objects", "-v"),
    fetchHead: existsSync(fetchHead) ? readFileSync(fetchHead, "utf8") : null,
  };
}

function freshnessTemps() {
  return readdirSync(tmpdir()).filter((name) => name.startsWith("pipeline-freshness-")).sort();
}

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`PASS  ${name}`);
  } catch (error) {
    failures.push(`${name}: ${error.message}`);
    console.log(`FAIL  ${name}: ${error.message}`);
  }
}

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

check("equal and source checkout remains byte-logically unchanged", () => {
  const { checkout } = fixture("equal");
  const before = snapshot(checkout);
  const tempsBefore = freshnessTemps();
  const inspected = inspectRepositoryFreshness(checkout);
  expect(inspected.exitCode === 0, "exit must be 0");
  expect(inspected.result.status === "equal", `status=${inspected.result.status}`);
  expect(inspected.result.ahead === 0 && inspected.result.behind === 0, "counts must be 0/0");
  expect(JSON.stringify(snapshot(checkout)) === JSON.stringify(before), "source checkout changed");
  expect(JSON.stringify(freshnessTemps()) === JSON.stringify(tempsBefore), "temporary repository leaked");
});

check("configured non-origin upstream is honored", () => {
  const { checkout } = fixture("non-origin");
  git(checkout, "remote", "rename", "origin", "mirror");
  const result = inspectRepositoryFreshness(checkout).result;
  expect(result.status === "equal" && result.upstream === "mirror/main", `status/upstream=${result.status}/${result.upstream}`);
});

check("Phoenix branch equality follows only origin/sprint_phoenix while marketplace-shaped main differs", () => {
  const { root, remote, seed, checkout } = fixture("phoenix-upstream");
  git(seed, "checkout", "-q", "-b", "sprint_phoenix");
  commit(seed, "phoenix");
  git(seed, "push", "-q", "-u", "origin", "sprint_phoenix");
  git(checkout, "fetch", "-q", "origin", "sprint_phoenix");
  git(checkout, "checkout", "-q", "-b", "sprint_phoenix", "origin/sprint_phoenix");

  const publisher = join(root, "publisher");
  git(root, "clone", "-q", "-b", "main", remote, publisher);
  configure(publisher);
  commit(publisher, "main-moved");
  git(publisher, "push", "-q", "origin", "main");

  const before = snapshot(checkout);
  const result = inspectRepositoryFreshness(checkout).result;
  expect(result.status === "equal", `status=${result.status}`);
  expect(result.branch === "sprint_phoenix" && result.upstream === "origin/sprint_phoenix",
    `branch/upstream=${result.branch}/${result.upstream}`);
  expect(result.ahead === 0 && result.behind === 0, "Phoenix counts must be 0/0");
  expect(result.otherUnmergedRemoteBranches.includes("main"), "differing main should remain bounded metadata");
  expect(JSON.stringify(snapshot(checkout)) === JSON.stringify(before), "Phoenix checkout changed");
});

check("ahead is writable and counted", () => {
  const { checkout } = fixture("ahead");
  commit(checkout, "local");
  const result = inspectRepositoryFreshness(checkout).result;
  expect(result.status === "ahead", `status=${result.status}`);
  expect(result.ahead === 1 && result.behind === 0, "counts must be 1/0");
});

check("behind observes remote without updating source tracking refs", () => {
  const { root, remote, checkout } = fixture("behind");
  const pusher = join(root, "pusher");
  git(root, "clone", "-q", "-b", "main", remote, pusher);
  configure(pusher);
  commit(pusher, "remote");
  git(pusher, "push", "-q", "origin", "main");
  const trackingBefore = git(checkout, "rev-parse", "refs/remotes/origin/main");
  const result = inspectRepositoryFreshness(checkout).result;
  expect(result.status === "behind", `status=${result.status}`);
  expect(result.ahead === 0 && result.behind === 1, "counts must be 0/1");
  expect(git(checkout, "rev-parse", "refs/remotes/origin/main") === trackingBefore, "tracking ref changed");
});

check("diverged is counted in both directions", () => {
  const { root, remote, checkout } = fixture("diverged");
  const pusher = join(root, "pusher");
  git(root, "clone", "-q", "-b", "main", remote, pusher);
  configure(pusher);
  commit(pusher, "remote");
  git(pusher, "push", "-q", "origin", "main");
  commit(checkout, "local");
  const result = inspectRepositoryFreshness(checkout).result;
  expect(result.status === "diverged", `status=${result.status}`);
  expect(result.ahead === 1 && result.behind === 1, "counts must be 1/1");
});

check("detached and no-upstream do not fetch", () => {
  const detached = fixture("detached").checkout;
  git(detached, "checkout", "-q", "--detach");
  git(detached, "remote", "set-url", "origin", "/definitely/missing/private-url");
  const detachedResult = inspectRepositoryFreshness(detached).result;
  expect(detachedResult.status === "detached" && detachedResult.fetchAttempted === false, "detached classification wrong");

  const noUpstream = fixture("no-upstream").checkout;
  git(noUpstream, "config", "--unset", "branch.main.remote");
  git(noUpstream, "config", "--unset", "branch.main.merge");
  const noUpstreamResult = inspectRepositoryFreshness(noUpstream).result;
  expect(noUpstreamResult.status === "no-upstream" && noUpstreamResult.fetchAttempted === false, "no-upstream classification wrong");
});

check("declared local-only repositories and pre-HEAD roots are typed without a remote probe", () => {
  const { checkout } = fixture("local-only");
  setRepositoryMode(checkout, "local-only");
  const local = inspectRepositoryFreshness(checkout).result;
  expect(local.status === "local-only" && local.repositoryMode === "local-only", `local=${local.status}/${local.repositoryMode}`);
  expect(local.fetchAttempted === false && local.upstream === null, "local-only must not inspect an upstream");

  const root = mkdtempSync(join(tmpdir(), "repository-freshness-pre-head-"));
  roots.push(root);
  git(root, "init", "-q", "-b", "main");
  const preHead = inspectRepositoryFreshness(root).result;
  expect(preHead.status === "pre-head" && preHead.repositoryMode === "remote-tracked", `pre-head=${preHead.status}/${preHead.repositoryMode}`);
  expect(preHead.fetchAttempted === false, "pre-head must not fetch");
});

check("invalid repository mode is fail-closed without a remote probe", () => {
  const { checkout } = fixture("invalid-mode");
  setRepositoryMode(checkout, "later");
  const result = inspectRepositoryFreshness(checkout).result;
  expect(result.status === "unknown" && result.reason === "invalid-repository-mode", `status/reason=${result.status}/${result.reason}`);
  expect(result.fetchAttempted === false, "invalid mode must not fetch");
});

check("physical host-managed controls return the narrow non-Git result without any remote action", () => {
  const root = mkdtempSync(join(tmpdir(), "repository freshness host managed with spaces-"));
  roots.push(root);
  mkdirSync(join(root, ".git"));
  mkdirSync(join(root, ".codex"));
  setRepositoryMode(root, "host-managed");
  chmodSync(join(root, ".git"), 0o500);
  chmodSync(join(root, ".codex"), 0o500);
  let fetchCalls = 0;
  let directCalls = 0;
  try {
    const result = inspectRepositoryFreshness(root, {
      runFetch: () => { fetchCalls++; throw new Error("host-managed must not fetch"); },
      runDirect: () => { directCalls++; throw new Error("host-managed must not inspect a remote"); },
    }).result;
    expect(result.status === "host-managed", `status=${result.status}`);
    expect(result.repositoryMode === "host-managed", `repositoryMode=${result.repositoryMode}`);
    for (const key of ["head", "branch", "upstream", "remoteHead", "ahead", "behind"]) {
      expect(result[key] === null, `${key} must be null`);
    }
    expect(result.fetchAttempted === false, "host-managed must not fetch");
    expect(result.otherUnmergedRemoteBranches.length === 0, "host-managed must not claim remote branches");
    expect(fetchCalls === 0 && directCalls === 0, `remote calls=${fetchCalls}/${directCalls}`);
  } finally {
    chmodSync(join(root, ".git"), 0o700);
    chmodSync(join(root, ".codex"), 0o700);
  }
});

check("durable host initialization admits the physical post-restart repository without remote action", () => {
  const root = mkdtempSync(join(tmpdir(), "repository freshness initialized host with spaces-"));
  roots.push(root);
  mkdirSync(join(root, ".git"));
  setRepositoryMode(root, "host-managed");
  let fetchCalls = 0;
  let directCalls = 0;
  let admissionCalls = 0;
  const result = inspectRepositoryFreshness(root, {
    readHostInitAdmission: (observedRoot) => {
      admissionCalls++;
      expect(observedRoot === root, "admission root drifted");
      return { gitVersion: "2.53.0" };
    },
    runFetch: () => { fetchCalls++; throw new Error("admitted host init must not fetch"); },
    runDirect: () => { directCalls++; throw new Error("admitted host init must not inspect a remote"); },
  }).result;
  expect(result.status === "host-managed", `status=${result.status}`);
  expect(result.repositoryMode === "host-managed" && result.reason === null,
    `repositoryMode/reason=${result.repositoryMode}/${result.reason}`);
  expect(result.fetchAttempted === false, "admitted host init must not fetch");
  expect(admissionCalls === 1, `admission calls=${admissionCalls}`);
  expect(fetchCalls === 0 && directCalls === 0, `remote calls=${fetchCalls}/${directCalls}`);
});

check("host-managed declaration with writable or nonempty controls fails closed before Git or remote observation", () => {
  for (const [label, mutate] of [
    ["writable", () => {}],
    ["nonempty", (root) => writeFileSync(join(root, ".git", "unexpected"), "host bytes\n")],
  ]) {
    const root = mkdtempSync(join(tmpdir(), `repository freshness invalid host ${label} with spaces-`));
    roots.push(root);
    mkdirSync(join(root, ".git"));
    mkdirSync(join(root, ".codex"));
    setRepositoryMode(root, "host-managed");
    mutate(root);
    if (label === "nonempty") {
      chmodSync(join(root, ".git"), 0o500);
      chmodSync(join(root, ".codex"), 0o500);
    }
    let fetchCalls = 0;
    try {
      const result = inspectRepositoryFreshness(root, {
        readHostInitAdmission: () => null,
        runFetch: () => { fetchCalls++; throw new Error("invalid host controls must not fetch"); },
      }).result;
      expect(result.status === "unknown" && result.reason === "invalid-host-managed-layout",
        `${label}=${result.status}/${result.reason}`);
      expect(result.fetchAttempted === false && fetchCalls === 0, `${label} attempted a fetch`);
    } finally {
      chmodSync(join(root, ".git"), 0o700);
      chmodSync(join(root, ".codex"), 0o700);
    }
  }
});

check("host-init admission errors remain sanitized fail-closed unknown", () => {
  const root = mkdtempSync(join(tmpdir(), "repository freshness admission error with spaces-"));
  roots.push(root);
  mkdirSync(join(root, ".git"));
  setRepositoryMode(root, "host-managed");
  const result = inspectRepositoryFreshness(root, {
    readHostInitAdmission: () => { throw new Error("/private/admission/path"); },
  }).result;
  expect(result.status === "unknown" && result.reason === "invalid-host-managed-layout",
    `status/reason=${result.status}/${result.reason}`);
  expect(JSON.stringify(result).includes("/private/admission/path") === false, "private admission error leaked");
  expect(result.fetchAttempted === false, "failed admission must not fetch");
});

check("configured core.sshCommand is passed to temporary fetch without changing source", () => {
  const { checkout } = fixture("ssh-config");
  const transport = `ssh -o \"ProxyCommand=echo safe; exit 0\" -i \"/tmp/key with spaces\"`;
  git(checkout, "config", "core.sshCommand", transport);
  const before = snapshot(checkout);
  const calls = [];
  const inspected = inspectRepositoryFreshness(checkout, {
    runFetch: (args, options) => {
      calls.push(args);
      return spawnSync("git", args, options);
    },
  });
  expect(inspected.result.status === "equal", `status=${inspected.result.status}`);
  expect(calls.length === 1, `fetch calls=${calls.length}`);
  const index = calls[0].indexOf(`core.sshCommand=${transport}`);
  expect(index > 0 && calls[0][index - 1] === "-c", "transport must be one Git config argv value");
  expect(calls[0].filter((arg) => arg === transport).length === 0, "transport was split into argv fragments");
  expect(JSON.stringify(snapshot(checkout)) === JSON.stringify(before), "source checkout changed");
});

check("no configured core.sshCommand preserves the inherited transport environment", () => {
  const { checkout } = fixture("no-ssh-config");
  let args = null;
  const result = inspectRepositoryFreshness(checkout, {
    runFetch: (fetchArgs, options) => {
      args = fetchArgs;
      return spawnSync("git", fetchArgs, options);
    },
  }).result;
  expect(result.status === "equal", `status=${result.status}`);
  expect(!args.some((arg) => arg.startsWith("core.sshCommand=")), "unexpected transport override");
});

check("fetch failure with configured transport is sanitized unknown, never fresh", () => {
  const { checkout } = fixture("offline");
  git(checkout, "remote", "set-url", "origin", "/definitely/missing/private-url");
  git(checkout, "config", "core.sshCommand", `ssh -o \"IdentityFile=/tmp/key with spaces\"`);
  const inspected = inspectRepositoryFreshness(checkout);
  expect(inspected.exitCode === 0 && inspected.result.status === "unknown", "unknown classification wrong");
  expect(inspected.result.reason === "fetch-failed", `reason=${inspected.result.reason}`);
  expect(!JSON.stringify(inspected.result).includes("/definitely"), "remote URL leaked");
  expect(inspected.result.fetchAttempted === true, "fetchAttempted must be true");
});

check("direct OID fallback uses the configured transport and only exact equality is fresh", () => {
  const { checkout } = fixture("direct-oid");
  const transport = `ssh -o \"ProxyCommand=echo safe; exit 0\" -i \"/tmp/key with spaces\"`;
  git(checkout, "config", "core.sshCommand", transport);
  git(checkout, "remote", "set-url", "origin", "/definitely/missing/private-url");
  const head = git(checkout, "rev-parse", "HEAD");
  let directArgs = null;
  const equal = inspectRepositoryFreshness(checkout, {
    runDirect: (args) => {
      directArgs = args;
      return { status: 0, stdout: `${head}\trefs/heads/main\n` };
    },
  }).result;
  expect(equal.status === "equal" && equal.reason === "direct-oid-equality-fallback", `status/reason=${equal.status}/${equal.reason}`);
  expect(directArgs.includes(`core.sshCommand=${transport}`), "direct fallback omitted configured transport");
  expect(directArgs.filter((arg) => arg === `core.sshCommand=${transport}`).length === 1, "direct fallback split transport");

  const mismatch = inspectRepositoryFreshness(checkout, {
    runDirect: () => ({ status: 0, stdout: `${"b".repeat(40)}\trefs/heads/main\n` }),
  }).result;
  expect(mismatch.status === "unknown" && mismatch.reason === "fetch-failed", `mismatch=${mismatch.status}/${mismatch.reason}`);
});

check("unavailable configured remote is unknown without a false fetch claim", () => {
  const { checkout } = fixture("missing-remote");
  git(checkout, "config", "branch.main.remote", "missing-remote");
  const result = inspectRepositoryFreshness(checkout).result;
  expect(result.status === "unknown" && result.reason === "upstream-unavailable", `status/reason=${result.status}/${result.reason}`);
  expect(result.fetchAttempted === false, "fetchAttempted must stay false before a fetch starts");
});

check("bounded fetch timeout is unknown", () => {
  const { checkout } = fixture("timeout");
  let observedTimeout = null;
  const result = inspectRepositoryFreshness(checkout, {
    fetchTimeoutMs: 20,
    runFetch: (_args, options) => {
      observedTimeout = options.timeout;
      return { status: null, signal: "SIGTERM", error: { code: "ETIMEDOUT" } };
    },
  }).result;
  expect(observedTimeout === 20, `fetch timeout option=${observedTimeout}`);
  expect(result.status === "unknown" && result.reason === "timeout", `status/reason=${result.status}/${result.reason}`);
});

check("fresh remote branch visibility follows the remote, not tracking refs", () => {
  const { root, remote, checkout } = fixture("branches");
  const pusher = join(root, "pusher");
  git(root, "clone", "-q", "-b", "main", remote, pusher);
  configure(pusher);
  git(pusher, "checkout", "-q", "-b", "feature-visible");
  commit(pusher, "feature");
  git(pusher, "push", "-q", "origin", "feature-visible");
  let result = inspectRepositoryFreshness(checkout).result;
  expect(result.otherUnmergedRemoteBranches.includes("feature-visible"), "new remote branch was not visible");
  git(pusher, "push", "-q", "origin", "--delete", "feature-visible");
  result = inspectRepositoryFreshness(checkout).result;
  expect(!result.otherUnmergedRemoteBranches.includes("feature-visible"), "deleted remote branch remained visible");
});

check("remote branch information is bounded with a truncation count", () => {
  const { remote, seed, checkout } = fixture("branch-cap");
  const base = git(seed, "rev-parse", "HEAD");
  for (let i = 0; i < 23; i++) {
    git(seed, "checkout", "-q", "-B", `topic-${String(i).padStart(2, "0")}`, base);
    commit(seed, `topic-${i}`);
    git(seed, "push", "-q", remote, `HEAD:refs/heads/topic-${String(i).padStart(2, "0")}`);
  }
  const result = inspectRepositoryFreshness(checkout).result;
  expect(result.otherUnmergedRemoteBranches.length === 20, `reported=${result.otherUnmergedRemoteBranches.length}`);
  expect(result.otherUnmergedRemoteBranchesTruncated === 3, `truncated=${result.otherUnmergedRemoteBranchesTruncated}`);
});

check("unequal shallow checkout is unknown, not false-diverged", () => {
  const { root, remote } = fixture("shallow");
  const shallow = join(root, "shallow-checkout");
  git(root, "clone", "-q", "--depth", "1", "-b", "main", pathToFileURL(remote).href, shallow);
  configure(shallow);
  const pusher = join(root, "pusher");
  git(root, "clone", "-q", "-b", "main", remote, pusher);
  configure(pusher);
  commit(pusher, "new-remote");
  git(pusher, "push", "-q", "origin", "main");
  const result = inspectRepositoryFreshness(shallow).result;
  expect(result.status === "unknown" && result.reason === "shallow-history", `status/reason=${result.status}/${result.reason}`);
});

check("CLI emits one schema-valid JSON object", () => {
  const { checkout } = fixture("cli");
  const cli = spawnSync(process.execPath, [SCRIPT, "--repo", checkout], { encoding: "utf8" });
  expect(cli.status === 0, `CLI exit=${cli.status}`);
  expect(cli.stdout.trim(), `CLI stdout empty; stderr=${cli.stderr.trim()}`);
  const parsed = JSON.parse(cli.stdout);
  expect(parsed.schema === "pipeline.repository-freshness.v0" && parsed.status === "equal", "CLI payload wrong");
  const bad = spawnSync(process.execPath, [SCRIPT, "--repo", join(checkout, "missing")], { encoding: "utf8" });
  expect(bad.status === 2 && !bad.stderr.includes(checkout), "invalid repo error must be sanitized");
});

// C71-N (W-T12; AC-264 closest accepted criterion): the reader names the declared mode and the observed remote when they disagree.
check("C71-N-1: remote-tracked declared with no remote names both values and the unavailable direction; nothing is written", () => {
  const { checkout } = fixture("c71n-no-remote");
  setRepositoryMode(checkout, "remote-tracked");
  git(checkout, "remote", "remove", "origin");
  const before = snapshot(checkout);
  const result = inspectRepositoryFreshness(checkout).result;
  expect(result.declaredRepositoryMode === "remote-tracked", `declared=${result.declaredRepositoryMode}`);
  expect(result.observedRemote === "none", `observed=${result.observedRemote}`);
  expect(result.repositoryModeCode === "REPOSITORY-MODE-REMOTE-TRACKED-WITHOUT-REMOTE", `code=${result.repositoryModeCode}`);
  expect(/"remote-tracked"/u.test(result.repositoryModeMessage) && /none/u.test(result.repositoryModeMessage), "message must name both values");
  expect(/repository-mode-promote\.mjs/u.test(result.repositoryModeMessage) && /unavailable/u.test(result.repositoryModeMessage), "message must name the promote command as unavailable in this direction");
  expect(JSON.stringify(snapshot(checkout)) === JSON.stringify(before), "checkout changed");
  expect(readFileSync(join(checkout, ".claude", "pipeline.json"), "utf8") === `${JSON.stringify({ repositoryMode: "remote-tracked" })}\n`, "calibration rewritten");
});

check("C71-N-2: local-only declared with a configured remote names both values and the sanctioned promote command", () => {
  const { checkout } = fixture("c71n-local-with-remote");
  setRepositoryMode(checkout, "local-only");
  const result = inspectRepositoryFreshness(checkout).result;
  expect(result.status === "local-only", `status=${result.status}`);
  expect(result.declaredRepositoryMode === "local-only" && result.observedRemote === "origin", `declared/observed=${result.declaredRepositoryMode}/${result.observedRemote}`);
  expect(result.repositoryModeCode === "REPOSITORY-MODE-LOCAL-ONLY-WITH-REMOTE", `code=${result.repositoryModeCode}`);
  expect(/"local-only"/u.test(result.repositoryModeMessage) && /"origin"/u.test(result.repositoryModeMessage), "message must name both values");
  expect(/repository-mode-promote\.mjs --root <project-root> --to remote-tracked/u.test(result.repositoryModeMessage), "message must name the one sanctioned command");
});

check("C71-N-3: an agreeing declaration adds none of the new keys (output unchanged)", () => {
  const tracked = fixture("c71n-agree-tracked").checkout;
  setRepositoryMode(tracked, "remote-tracked");
  const a = inspectRepositoryFreshness(tracked).result;
  const localOnly = fixture("c71n-agree-local").checkout;
  git(localOnly, "remote", "remove", "origin");
  setRepositoryMode(localOnly, "local-only");
  const b = inspectRepositoryFreshness(localOnly).result;
  for (const result of [a, b]) {
    for (const key of ["declaredRepositoryMode", "observedRemote", "repositoryModeCode", "repositoryModeMessage"]) {
      expect(!Object.hasOwn(result, key), `${key} must be absent when the mode and the remote agree`);
    }
  }
  expect(a.status === "equal" && b.status === "local-only", `status=${a.status}/${b.status}`);
});

check("C71-N-4: the push remote of the current branch is the observed remote", () => {
  const { checkout } = fixture("c71n-push-remote");
  setRepositoryMode(checkout, "local-only");
  git(checkout, "remote", "add", "mirror", "https://example.invalid/mirror.git");
  git(checkout, "config", "branch.main.pushRemote", "mirror");
  const result = inspectRepositoryFreshness(checkout).result;
  expect(result.observedRemote === "mirror", `observed=${result.observedRemote}`);
});

for (const root of roots) rmSync(root, { recursive: true, force: true });

const total = passed + failures.length;
console.log(`\n${passed}/${total} cases passed.`);
if (failures.length) {
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
}
