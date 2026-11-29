#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Report whether one checkout is equal to, ahead of, behind, or diverged from its
 * configured upstream. The source checkout is never fetched or otherwise mutated:
 * remote objects land in a disposable bare repository whose object lookup reads the
 * source object directory through GIT_ALTERNATE_OBJECT_DIRECTORIES.
 */
import { existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

import {
  hasCodexHostControlLayout,
  readCodexHostRepositoryInitAdmission,
} from "../lib/codex-host-layout.mjs";
import {
  LEGACY_CALIBRATION,
  NEUTRAL_CALIBRATION,
  resolveProjectAuthorityPaths,
} from "../lib/project-authority.mjs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";

const SCHEMA = "pipeline.repository-freshness.v0";
const FETCH_TIMEOUT_MS = 8000;

function git(repo, args, options = {}) {
  return spawnSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    timeout: options.timeout ?? 5000,
    env: options.env ?? process.env,
  });
}

function defaultFetch(args, options) {
  return spawnSync("git", args, options);
}

function defaultDirect(args, options) {
  return spawnSync("git", args, options);
}

function sourceTransport(repo) {
  // Ask Git for the effective checkout config rather than parsing .git/config.
  // Passing the value back through Git's -c argv form preserves Git's own
  // command parsing for quoted/multi-argument ssh commands and avoids shell
  // concatenation. An absent key deliberately leaves GIT_SSH_COMMAND and the
  // rest of the inherited environment untouched.
  const configured = git(repo, ["config", "--get", "core.sshCommand"]);
  if (configured.status === 1 && !configured.stderr) return { ok: true, configArgs: [] };
  if (configured.status !== 0 || typeof configured.stdout !== "string") return { ok: false };
  const value = configured.stdout.replace(/\r?\n$/u, "");
  if (!value || /[\r\n]/u.test(value)) return { ok: false };
  return { ok: true, configArgs: ["-c", `core.sshCommand=${value}`] };
}

function outputBase(status, fields = {}) {
  return {
    schema: SCHEMA,
    status,
    head: fields.head ?? null,
    branch: fields.branch ?? null,
    upstream: fields.upstream ?? null,
    remoteHead: fields.remoteHead ?? null,
    ahead: fields.ahead ?? null,
    behind: fields.behind ?? null,
    fetchAttempted: fields.fetchAttempted ?? false,
    otherUnmergedRemoteBranches: fields.otherUnmergedRemoteBranches ?? [],
    otherUnmergedRemoteBranchesTruncated: fields.otherUnmergedRemoteBranchesTruncated ?? 0,
    repositoryMode: fields.repositoryMode ?? "remote-tracked",
    reason: fields.reason ?? null,
  };
}

// Exported for push-prepare (candidate 22, CGR-19): the one reader of the calibrated repository mode.
export function declaredRepositoryMode(repo) {
  const authority = resolveProjectAuthorityPaths({ rootDir: repo });
  const calibration = join(
    repo,
    authority.status === "ready"
      ? authority.calibration
      : (existsSync(join(repo, NEUTRAL_CALIBRATION)) ? NEUTRAL_CALIBRATION : LEGACY_CALIBRATION),
  );
  if (!existsSync(calibration)) return { mode: "remote-tracked" };
  try {
    const parsed = JSON.parse(readFileSync(calibration, "utf8"));
    if (parsed.repositoryMode === undefined) return { mode: "remote-tracked" };
    if (parsed.repositoryMode === "local-only"
      || parsed.repositoryMode === "remote-tracked"
      || parsed.repositoryMode === "host-managed") {
      return { mode: parsed.repositoryMode };
    }
  } catch {}
  return { mode: null, reason: "invalid-repository-mode" };
}

/**
 * C71-N (W-T12): the remote git actually has for the checked-out branch: its push remote, else the configured default push remote, else its
 * upstream remote, else `origin` or the first configured remote; `none` when no remote is configured; null when git cannot answer.
 * Read-only: nothing is fetched, written or contacted.
 */
export function observedPushRemote(repo, run = git) {
  const listed = run(repo, ["remote"]);
  if (listed.status !== 0 || typeof listed.stdout !== "string") return null;
  const remotes = listed.stdout.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  if (remotes.length === 0) return "none";
  const branch = run(repo, ["symbolic-ref", "-q", "--short", "HEAD"]).stdout?.trim();
  const keys = [...(branch ? [`branch.${branch}.pushRemote`] : []), "remote.pushDefault", ...(branch ? [`branch.${branch}.remote`] : [])];
  for (const key of keys) {
    const value = run(repo, ["config", "--get", key]).stdout?.trim();
    if (value && remotes.includes(value)) return value;
  }
  return remotes.includes("origin") ? "origin" : remotes[0];
}

/**
 * C71-N (W-T12): names the disagreement between the declared repository mode and the observed remote, null when they agree (or the mode is
 * host-managed or unreadable). Advice only: it never writes the calibration and never adds or removes a remote. repository-mode-promote.mjs offers
 * local-only -> remote-tracked only, so the opposite direction names that command as unavailable and the signed guard-override route.
 */
export function repositoryModeDisagreement(declaredMode, observedRemote) {
  if (typeof observedRemote !== "string") return null;
  if (declaredMode === "remote-tracked" && observedRemote === "none") {
    return {
      declaredRepositoryMode: declaredMode,
      observedRemote,
      code: "REPOSITORY-MODE-REMOTE-TRACKED-WITHOUT-REMOTE",
      message: `the calibration declares repositoryMode "remote-tracked", but this repository has no remote (observed remote: none). `
        + "node <plugin-root>/scripts/repository-mode-promote.mjs offers only local-only -> remote-tracked, so the correction to \"local-only\" is unavailable there; "
        + "it stays on the signed guard-override route (node <plugin-root>/scripts/guard-human-override.mjs plan), or add the remote you meant. Nothing was written and no remote was changed.",
    };
  }
  if (declaredMode === "local-only" && observedRemote !== "none") {
    return {
      declaredRepositoryMode: declaredMode,
      observedRemote,
      code: "REPOSITORY-MODE-LOCAL-ONLY-WITH-REMOTE",
      message: `the calibration declares repositoryMode "local-only", but this repository has the configured remote "${observedRemote}". `
        + "Correct the calibration with the one narrow command node <plugin-root>/scripts/repository-mode-promote.mjs --root <project-root> --to remote-tracked. Nothing was written and no remote was changed.",
    };
  }
  return null;
}

function fullOid(value) {
  return /^[0-9a-f]{40,64}$/i.test(value ?? "");
}

function freshUnmergedRemoteBranches(temp, env, upstreamBranch) {
  const refs = spawnSync(
    "git",
    [
      "--git-dir",
      temp,
      "for-each-ref",
      "--no-merged=refs/freshness/local",
      "--format=%(refname)",
      "refs/freshness/remotes/",
    ],
    { encoding: "utf8", timeout: 5000, env },
  );
  if (refs.status !== 0) return { names: [], truncated: 0 };
  const names = refs.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .filter((ref) => ref !== `refs/freshness/remotes/${upstreamBranch}`)
    .map((ref) => ref.slice("refs/freshness/remotes/".length))
    .sort();
  return { names: names.slice(0, 20), truncated: Math.max(0, names.length - 20) };
}

function inspectCore(
  repoPath,
  {
    fetchTimeoutMs = FETCH_TIMEOUT_MS,
    runFetch = defaultFetch,
    runDirect = defaultDirect,
    readHostInitAdmission = readCodexHostRepositoryInitAdmission,
  } = {},
) {
  const repo = resolve(repoPath);
  try {
    const root = lstatSync(repo);
    if (!root.isDirectory() || root.isSymbolicLink() || realpathSync(repo) !== repo) {
      return { exitCode: 2, error: "repository root is unavailable" };
    }
  } catch {
    return { exitCode: 2, error: "repository root is unavailable" };
  }
  const declared = declaredRepositoryMode(repo);
  if (!declared.mode) return { exitCode: 0, result: outputBase("unknown", { reason: declared.reason }) };
  const repositoryMode = declared.mode;
  if (repositoryMode === "host-managed") {
    const physicalHostControls = hasCodexHostControlLayout(repo);
    let durableHostInit = false;
    try {
      const admission = readHostInitAdmission(repo);
      durableHostInit = typeof admission?.gitVersion === "string" && admission.gitVersion.length > 0;
    } catch {
      durableHostInit = false;
    }
    const admitted = physicalHostControls || durableHostInit;
    return {
      exitCode: 0,
      result: outputBase(admitted ? "host-managed" : "unknown", {
        repositoryMode,
        reason: admitted ? null : "invalid-host-managed-layout",
      }),
    };
  }
  const headResult = git(repo, ["rev-parse", "--verify", "HEAD"]);
  const head = headResult.stdout?.trim();
  if (headResult.status !== 0 || !fullOid(head)) {
    return { exitCode: 0, result: outputBase("pre-head", { repositoryMode }) };
  }

  const branchResult = git(repo, ["symbolic-ref", "-q", "--short", "HEAD"]);
  const branch = branchResult.stdout?.trim() || null;
  if (!branch) return { exitCode: 0, result: outputBase("detached", { head, repositoryMode }) };
  if (repositoryMode === "local-only") return { exitCode: 0, result: outputBase("local-only", { head, branch, repositoryMode }) };

  const remoteResult = git(repo, ["config", "--get", `branch.${branch}.remote`]);
  const mergeResult = git(repo, ["config", "--get", `branch.${branch}.merge`]);
  const remote = remoteResult.stdout?.trim();
  const mergeRef = mergeResult.stdout?.trim();
  if (remoteResult.status !== 0 || mergeResult.status !== 0 || !remote || !mergeRef?.startsWith("refs/heads/")) {
    return { exitCode: 0, result: outputBase("no-upstream", { head, branch, repositoryMode }) };
  }

  const upstreamBranch = mergeRef.slice("refs/heads/".length);
  const upstream = remote === "." ? upstreamBranch : `${remote}/${upstreamBranch}`;
  let remoteUrl;
  if (remote === ".") {
    remoteUrl = repo;
  } else {
    const urlResult = git(repo, ["remote", "get-url", remote]);
    remoteUrl = urlResult.stdout?.trim();
    if (urlResult.status !== 0 || !remoteUrl) {
      return { exitCode: 0, result: outputBase("unknown", { head, branch, upstream, reason: "upstream-unavailable" }) };
    }
  }

  const objectResult = git(repo, ["rev-parse", "--git-path", "objects"]);
  const objectPathRaw = objectResult.stdout?.trim();
  if (objectResult.status !== 0 || !objectPathRaw) return { exitCode: 2, error: "repository object store is unavailable" };
  const objectPath = isAbsolute(objectPathRaw) ? objectPathRaw : resolve(repo, objectPathRaw);

  const temp = mkdtempSync(join(tmpdir(), "pipeline-freshness-"));
  try {
    const init = spawnSync("git", ["init", "--bare", "--quiet", temp], { encoding: "utf8", timeout: 5000 });
    if (init.status !== 0) return { exitCode: 2, error: "temporary comparison repository could not be initialized" };
    const env = {
      ...process.env,
      GIT_ALTERNATE_OBJECT_DIRECTORIES: objectPath,
      GIT_TERMINAL_PROMPT: "0",
    };
    const transport = sourceTransport(repo);
    if (!transport.ok) {
      return { exitCode: 0, result: outputBase("unknown", { head, branch, upstream, reason: "transport-unavailable" }) };
    }
    const localRef = spawnSync("git", ["--git-dir", temp, "update-ref", "refs/freshness/local", head], {
      encoding: "utf8",
      timeout: 5000,
      env,
    });
    if (localRef.status !== 0) return { exitCode: 2, error: "local comparison ref could not be prepared" };

    const fetch = runFetch(
      [
        "--git-dir",
        temp,
        ...transport.configArgs,
        "-c",
        "maintenance.auto=false",
        "fetch",
        "--quiet",
        "--no-tags",
        "--no-recurse-submodules",
        "--no-write-fetch-head",
        remoteUrl,
        "+refs/heads/*:refs/freshness/remotes/*",
      ],
      { encoding: "utf8", timeout: fetchTimeoutMs, env },
    );
    if (fetch.status !== 0) {
      // Some WSL/SSH setups authenticate direct remote reads but reject the
      // temporary bare-repository fetch used for ancestry comparison. An exact
      // OID equality is still safe evidence of freshness; any mismatch or
      // failed probe remains unknown and therefore write-blocking.
      if (runFetch === defaultFetch) {
        const direct = runDirect([...transport.configArgs, "ls-remote", remoteUrl, `refs/heads/${upstreamBranch}`], {
          encoding: "utf8",
          timeout: fetchTimeoutMs,
          env,
        });
        const directHead = direct.stdout?.trim().split(/\s+/u)[0];
        if (direct.status === 0 && fullOid(directHead) && directHead === head) {
          return {
            exitCode: 0,
            result: outputBase("equal", {
              head,
              branch,
              upstream,
              remoteHead: directHead,
              ahead: 0,
              behind: 0,
              fetchAttempted: true,
              reason: "direct-oid-equality-fallback",
            }),
          };
        }
      }
      const reason = fetch.error?.code === "ETIMEDOUT" || fetch.signal ? "timeout" : "fetch-failed";
      return { exitCode: 0, result: outputBase("unknown", { head, branch, upstream, fetchAttempted: true, reason }) };
    }

    const remoteRef = `refs/freshness/remotes/${upstreamBranch}`;
    const remoteHeadResult = spawnSync("git", ["--git-dir", temp, "rev-parse", remoteRef], {
      encoding: "utf8",
      timeout: 5000,
      env,
    });
    const remoteHead = remoteHeadResult.stdout?.trim();
    const counts = spawnSync(
      "git",
      ["--git-dir", temp, "rev-list", "--left-right", "--count", `refs/freshness/local...${remoteRef}`],
      { encoding: "utf8", timeout: 5000, env },
    );
    const match = counts.stdout?.trim().match(/^(\d+)\s+(\d+)$/);
    if (remoteHeadResult.status !== 0 || !fullOid(remoteHead)) {
      return { exitCode: 0, result: outputBase("unknown", { head, branch, upstream, fetchAttempted: true, reason: "upstream-unavailable" }) };
    }
    const shallowResult = git(repo, ["rev-parse", "--is-shallow-repository"]);
    const shallow = shallowResult.status === 0 && shallowResult.stdout.trim() === "true";
    if (shallow && remoteHead !== head) {
      return { exitCode: 0, result: outputBase("unknown", { head, branch, upstream, fetchAttempted: true, reason: "shallow-history" }) };
    }
    if (counts.status !== 0 || !match) {
      return { exitCode: 2, error: "freshness comparison was internally inconsistent" };
    }
    const ahead = Number(match[1]);
    const behind = Number(match[2]);
    const status = ahead === 0 ? (behind === 0 ? "equal" : "behind") : behind === 0 ? "ahead" : "diverged";
    const otherBranches = freshUnmergedRemoteBranches(temp, env, upstreamBranch);
    return {
      exitCode: 0,
      result: outputBase(status, {
        head,
        branch,
        upstream,
        remoteHead,
        ahead,
        behind,
        fetchAttempted: true,
        otherUnmergedRemoteBranches: otherBranches.names,
        otherUnmergedRemoteBranchesTruncated: otherBranches.truncated,
      }),
    };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export function inspectRepositoryFreshness(repoPath, options) {
  const inspected = inspectCore(repoPath, options);
  if (!inspected.result) return inspected;
  const mode = inspected.result.repositoryMode;
  if (inspected.result.status === "unknown" && inspected.result.reason === "invalid-repository-mode") return inspected;
  if (mode !== "remote-tracked" && mode !== "local-only") return inspected;
  const disagreement = repositoryModeDisagreement(mode, observedPushRemote(resolve(repoPath)));
  if (!disagreement) return inspected;
  const { declaredRepositoryMode, observedRemote, code, message } = disagreement;
  return { ...inspected, result: { ...inspected.result, declaredRepositoryMode, observedRemote, repositoryModeCode: code, repositoryModeMessage: message } };
}

function parseArgs(argv) {
  if (argv.length === 0) return process.env.CLAUDE_PROJECT_DIR || process.cwd();
  if (argv.length === 2 && argv[0] === "--repo" && argv[1]) return argv[1];
  return null;
}

const isCli = isDirectInvocation(import.meta.url);
if (isCli) {
  const repo = parseArgs(process.argv.slice(2));
  if (!repo) {
    process.stderr.write("repository-freshness: usage: repository-freshness.mjs [--repo <path>]\n");
    process.exit(2);
  }
  const inspected = inspectRepositoryFreshness(repo);
  if (inspected.result) process.stdout.write(`${JSON.stringify(inspected.result)}\n`);
  else process.stderr.write(`repository-freshness: ${inspected.error}\n`);
  process.exit(inspected.exitCode);
}
