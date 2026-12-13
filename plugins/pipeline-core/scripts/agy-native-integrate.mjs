#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * agy-native-integrate.mjs -- the Elephant's sanctioned take-over of an Antigravity native Goldfish's result (candidate 20, G20-8 B, M4b).
 * A code-writing native child commits on its own branch in its own worktree; the commit sits in the shared object database and nothing is
 * merged, copied or patched back (M4b item 3). This script lands the branch's NET change in the Elephant's working tree, uncommitted and
 * unstaged, which is exactly the state the existing host-commit recovery consumes next (scripts/goldfish-host-commit-recover.mjs plan|apply,
 * which makes the ordinary dispatch-trailer commit). No raw cherry-pick, merge or checkout is needed, so the guard admits only this closed argv.
 *
 *   plan  --root <root> --branch <subagent-...> --allowed-path <p>...                              read-only
 *   apply --root <root> --branch <subagent-...> --allowed-path <p>... --expect-sha256 <digest>     writes the working tree only
 *   apply ... --commit-dispatch-id <id>   (C28C) the same, then the recovery route's own plan and apply commit exactly those paths with the dispatch trailer
 *   apply ... --keep-authorship <id>      (C29 R5, ADR-0099) instead lands the child's own commits unchanged by fast-forward; only when plan's
 *                                         `fastForward.eligible` (branch cut from the current HEAD, every commit `Dispatch: <id> (goldfish)`)
 *   apply ... --commit-dispatch-id <id> --briefing <file> --handback <file>   (C30d) the one-call route for every branch that cannot fast-forward (a second
 *                                         parallel slice, whose HEAD a sibling already moved): take-over, dispatch-trailer commit and the typed
 *                                         orchestrator-attested dispatch record in one command. The two files are forwarded to the recovery route unchanged.
 *
 * A refusal of the commit step never undoes the applied change: the result carries `commit: {status: "refused", ...}` and `next` names the manual route.
 *
 * --allowed-path (at least one, repeated) is the briefed write scope; a branch that changed any other path is refused. The digest binds HEAD,
 * the branch tip, the merge base, the paths and the patch bytes, so a moved HEAD or branch makes `apply` refuse before writing. `git apply`
 * is all-or-nothing: a refusal leaves nothing behind. Exit 0 ready/applied, 2 refused. Output is JSON `pipeline.agy-native-integrate-plan.v1`.
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, resolve, isAbsolute, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveGitCommonDir } from "../lib/po-key-directory.mjs";
import { DISPATCH_ADMISSION_BRIEFING_RUNNERS, parseNativeGoldfishBriefing } from "../lib/native-goldfish-host-return.mjs";

export const PLAN_SCHEMA = "pipeline.agy-native-integrate-plan.v1";
export const INTEGRATED_SCHEMA = "pipeline.agy-native-integrated.v1";
const integratedDirectory = (commonDir) => join(commonDir, "agent-pipeline", "run", "agy-native-integrated");
const SELF = fileURLToPath(import.meta.url);
const RECOVER = fileURLToPath(new URL("./goldfish-host-commit-recover.mjs", import.meta.url));
const BRANCH = /^subagent-[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/u;
const SYNTAX = "plan|apply --root|--repo-root <root> --branch <subagent-...> (--allowed-path <p>... | --briefing <briefing file>) [--expect-sha256 <digest>] [--commit-dispatch-id <briefed dispatch id> [--briefing <briefing file> --handback <hand-back file>] | --keep-authorship <briefed dispatch id>, apply only]";
const DISPATCH_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/u; // the same token the recovery route accepts
const MAX_COMMITS = 200;
const MAX_PRESERVED_EVIDENCE_BYTES = 2 * 1024 * 1024;

const git = (cwd, args, input, extraEnv = null) => {
  const res = spawnSync("git", args, {
    cwd, encoding: "utf8", shell: false, timeout: 60_000, maxBuffer: 1 << 28,
    ...(input === undefined ? {} : { input }),
    ...(extraEnv === null ? {} : { env: { ...process.env, ...extraEnv } }),
  });
  return { ok: res.status === 0, out: String(res.stdout ?? ""), err: String(res.stderr ?? "") };
};
const sha = (value) => createHash("sha256").update(value).digest("hex");
const refuse = (code, message, next) => ({ code, message, next });
const shellWord = (value) => (/^[A-Za-z0-9_@%+=:,./-]+$/u.test(value) ? value : JSON.stringify(value));

export function parseArgs(argv) {
  const [verb, ...rest] = argv;
  if (verb !== "plan" && verb !== "apply") return { error: `unknown verb; usage: ${SYNTAX}` };
  const out = { verb, root: null, branch: null, allowed: [], expect: null, commitDispatchId: null, keepAuthorship: null, briefing: null, handback: null };
  let rootFlag = null;
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i], value = rest[i + 1];
    if (flag === "--worktree") return { error: `agy-native-integrate.mjs has no --worktree flag; pass --branch <subagent-...> instead of --worktree (git worktree list names the branch); usage: ${SYNTAX}` };
    if (typeof value !== "string" || value === "" || /[\u0000-\u001f\u007f]/u.test(value)) return { error: `flag ${flag} needs one value; usage: ${SYNTAX}` };
    if (flag === "--root" || flag === "--repo-root") {
      if (out.root === null) { out.root = value; rootFlag = flag; }
      else if (rootFlag !== flag) return { error: `--root and --repo-root exclude each other; usage: ${SYNTAX}` };
      else return { error: `unexpected or repeated flag ${flag}; usage: ${SYNTAX}` };
    } else if (flag === "--branch" && out.branch === null) out.branch = value;
    else if (flag === "--allowed-path") out.allowed.push(value);
    else if (flag === "--expect-sha256" && out.expect === null) out.expect = value;
    // C28C: apply may also land the ordinary dispatch-trailer commit through the recovery route in the same call (one path, no extra decision).
    else if (flag === "--commit-dispatch-id" && out.commitDispatchId === null && DISPATCH_ID.test(value)) out.commitDispatchId = value;
    // C29 R5 (ADR-0099): apply may instead land the child's own commits unchanged by fast-forward, keeping their authorship.
    else if (flag === "--keep-authorship" && out.keepAuthorship === null && DISPATCH_ID.test(value)) out.keepAuthorship = value;
    // C30d + C102-W4: --briefing may also supply allowedPaths on plan/apply/keep-authorship; --handback still requires both --commit-dispatch-id and --briefing.
    else if (flag === "--briefing" && out.briefing === null) out.briefing = value;
    else if (flag === "--handback" && out.handback === null) out.handback = value;
    else return { error: `unexpected or repeated flag ${flag}; usage: ${SYNTAX}` };
  }
  if (out.commitDispatchId !== null && verb !== "apply") return { error: `--commit-dispatch-id belongs to apply; usage: ${SYNTAX}` };
  if (out.keepAuthorship !== null && verb !== "apply") return { error: `--keep-authorship belongs to apply; usage: ${SYNTAX}` };
  if (out.keepAuthorship !== null && out.commitDispatchId !== null) return { error: `--keep-authorship and --commit-dispatch-id exclude each other; usage: ${SYNTAX}` };
  if (out.handback !== null && out.commitDispatchId === null) return { error: `--briefing and --handback belong to --commit-dispatch-id; usage: ${SYNTAX}` };
  if (out.commitDispatchId !== null && (out.briefing === null) !== (out.handback === null)) return { error: `--briefing and --handback come together; usage: ${SYNTAX}` };
  return out;
}

/** A repository-relative, forward-slash path with no dot segment; null when it is anything else. */
function cleanPath(root, value) {
  if (typeof value !== "string" || value === "" || /[\u0000-\u001f\u007f\\]/u.test(value)) return null;
  const rel = isAbsolute(value) ? relative(root, value).split("\\").join("/") : value;
  if (rel === "" || rel.startsWith("-") || posix.isAbsolute(rel) || rel.split("/").some((part) => part === "" || part === "." || part === "..")) return null;
  return rel;
}

/** Derives clean repository-relative allowedPaths from a physical repo-local briefing file, rejecting symlinks, path escapes, and invalid bindings. */
function deriveAllowedFromBriefing(root, briefingPath) {
  const rel = cleanPath(root, briefingPath);
  if (!rel || rel === ".git" || rel.startsWith(".git/")) return { error: "briefing path escapes the repository root or is invalid" };
  let cursor = root;
  for (const seg of rel.split("/")) {
    cursor = join(cursor, seg);
    let info;
    try { info = lstatSync(cursor); } catch { return { error: `briefing ${rel} is not readable` }; }
    if (info.isSymbolicLink()) return { error: `briefing path ${rel} must not contain symlinks` };
  }
  let text;
  try {
    const abs = join(root, rel);
    const info = lstatSync(abs);
    if (!info.isFile() || info.size === 0 || info.size > MAX_PRESERVED_EVIDENCE_BYTES) return { error: `briefing ${rel} must be a non-empty bounded file` };
    const realRel = relative(root, realpathSync(abs)).split("\\").join("/");
    if (realRel === "" || realRel.startsWith("..") || isAbsolute(realRel) || realRel !== rel) return { error: `briefing ${rel} resolves outside its repository path` };
    text = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(abs));
  } catch { return { error: `briefing ${rel} is not valid UTF-8 or unreadable` }; }
  const parsed = parseNativeGoldfishBriefing(text, { runners: DISPATCH_ADMISSION_BRIEFING_RUNNERS });
  if (!parsed.ok) return { error: `briefing ${rel} carries no valid native binding (${parsed.code})` };
  const derived = [...new Set(parsed.binding.allowedPaths.map((value) => cleanPath(root, value)))];
  if (derived.length === 0 || derived.includes(null)) return { error: `briefing ${rel} declares invalid allowedPaths` };
  return { allowed: derived };
}

export function plan(options) {
  const refusals = [];
  const refused = (code) => ({ schema: PLAN_SCHEMA, status: "refused", code: refusals[0]?.code ?? code, paths: [], refusals });
  let root;
  try { root = realpathSync(resolve(options.root)); } catch {
    refusals.push(refuse("AGYI-ROOT", "the root is not readable", "pass the project root with --root"));
    return refused("AGYI-ROOT");
  }
  const head = git(root, ["rev-parse", "--verify", "HEAD^{commit}"]);
  if (!head.ok) {
    refusals.push(refuse("AGYI-NOT-A-REPOSITORY", "the root is not a git repository with a HEAD", "run it with the project root"));
    return refused("AGYI-NOT-A-REPOSITORY");
  }
  if (typeof options.branch !== "string" || !BRANCH.test(options.branch)) {
    refusals.push(refuse("AGYI-BRANCH", "the branch is not a native child branch (subagent-<...>)", "pass the branch name the child's worktree is on (git worktree list names it)"));
    return refused("AGYI-BRANCH");
  }
  const tip = git(root, ["rev-parse", "--verify", `refs/heads/${options.branch}^{commit}`]);
  if (!tip.ok) {
    refusals.push(refuse("AGYI-BRANCH-UNKNOWN", `no local branch ${options.branch}`, "git worktree list shows the child's branch; the child must have committed on it before it is taken over"));
    return refused("AGYI-BRANCH-UNKNOWN");
  }
  const rawAllowed = Array.isArray(options.allowed) ? options.allowed : [];
  let allowed = [...new Set(rawAllowed.map((value) => cleanPath(root, value)))];
  if (allowed.length === 0 && typeof options.briefing === "string" && options.briefing !== "") {
    const derived = deriveAllowedFromBriefing(root, options.briefing);
    if (derived.error) {
      refusals.push(refuse("AGYI-BRIEFING-INVALID", derived.error, "pass a valid physical repository-local briefing file with --briefing or pass --allowed-path explicitly"));
      return refused("AGYI-BRIEFING-INVALID");
    }
    allowed = derived.allowed;
  }
  if (allowed.length === 0 || allowed.includes(null)) {
    refusals.push(refuse("AGYI-ALLOWED-REQUIRED", "the briefed write scope is required as repository-relative --allowed-path values (or --briefing)", "pass every briefed path with --allowed-path or pass --briefing <file>"));
    return refused("AGYI-ALLOWED-REQUIRED");
  }
  const base = git(root, ["merge-base", "HEAD", tip.out.trim()]);
  const commits = base.ok ? git(root, ["rev-list", "--count", `${base.out.trim()}..${tip.out.trim()}`]) : null;
  const merges = base.ok ? git(root, ["rev-list", "--merges", "--max-count=1", `${base.out.trim()}..${tip.out.trim()}`]) : null;
  if (!base.ok || !commits.ok || Number(commits.out.trim()) < 1 || Number(commits.out.trim()) > MAX_COMMITS || merges.out.trim() !== "") {
    refusals.push(refuse("AGYI-NO-COMMITS", "the branch has no commits beyond HEAD's history, too many, or contains a merge", "the child must commit its result on its own branch; a merge commit is not taken over"));
    return refused("AGYI-NO-COMMITS");
  }
  const names = git(root, ["diff", "--name-only", "-z", "--no-renames", base.out.trim(), tip.out.trim()]);
  const paths = names.ok ? names.out.split("\0").filter(Boolean).sort() : [];
  const outside = paths.filter((path) => !allowed.includes(path));
  if (paths.length === 0) refusals.push(refuse("AGYI-NO-CHANGES", "the branch changes no file", "nothing to take over; check what the child reported"));
  else if (outside.length > 0) {
    refusals.push(refuse("AGYI-PATH-OUTSIDE-ALLOWED", `the branch changed paths outside the briefed scope: ${outside.slice(0, 10).join(", ")}`,
      "do not take it over; ask the child to remove those changes on its branch (send_message) or stop it and dispatch again"));
  }
  if (refusals.length > 0) return refused("AGYI-NO-CHANGES");
  const dirty = git(root, ["status", "--porcelain", "-z", "--untracked-files=all", "--", ...paths]);
  if (!dirty.ok || dirty.out !== "") {
    refusals.push(refuse("AGYI-PATH-DIRTY", "a path the child changed has changes in this working tree, which would be mixed with the child's result",
      `commit or restore those paths (git status --short -- ${paths.slice(0, 5).map(shellWord).join(" ")}), then plan again`));
    return refused("AGYI-PATH-DIRTY");
  }
  const patch = git(root, ["diff", "--binary", "--full-index", "--no-renames", base.out.trim(), tip.out.trim()]);
  if (!patch.ok) {
    refusals.push(refuse("AGYI-APPLY-CONFLICT", `the child's change cannot be read: ${String(patch.err).trim().split("\n").slice(-2).join(" | ")}`, "plan again; if it persists integrate it by hand"));
    return refused("AGYI-APPLY-CONFLICT");
  }
  const planSha256 = sha(JSON.stringify({ head: head.out.trim(), tip: tip.out.trim(), base: base.out.trim(), paths, patchSha256: sha(patch.out) }));
  const applyArgv = ["node", SELF, "apply", "--root", root, "--branch", options.branch, ...allowed.flatMap((p) => ["--allowed-path", p]), "--expect-sha256", planSha256];
  // C58: the fast-forward and replay facts come FIRST. An eligible fast-forward needs no `git apply` at all, and an eligible replay is already checked
  // against HEAD's own tree in a temporary index. The LF patch built from the blobs is never checked against the working tree: on Windows (autocrlf=false,
  // index LF, working tree CRLF) that check refuses a clean child branch. The fallback route checks against the index, which holds the blob form.
  const authored = validateBranchAuthoredCommits(root, base.out.trim(), tip.out.trim(), allowed);
  const fastForward = fastForwardFacts(head.out.trim(), base.out.trim(), authored);
  if (fastForward.eligible) fastForward.next = [...applyArgv, "--keep-authorship", fastForward.dispatchId].map(shellWord).join(" ");
  const replayAuthorship = replayAuthorshipFacts(root, head.out.trim(), base.out.trim(), authored);
  if (replayAuthorship.eligible) replayAuthorship.next = [...applyArgv, "--keep-authorship", replayAuthorship.dispatchId].map(shellWord).join(" ");
  if (!fastForward.eligible && !replayAuthorship.eligible) {
    const check = git(root, ["apply", "--check", "--cached", "-"], patch.out);
    if (!check.ok) {
      refusals.push(refuse("AGYI-APPLY-CONFLICT", `the child's change does not apply to this working tree: ${String(check.err).trim().split("\n").slice(-2).join(" | ")}`,
        "HEAD moved on in a path the child changed; dispatch the work again from the current HEAD (Workspace: \"branch\") or integrate it by hand"));
      return refused("AGYI-APPLY-CONFLICT");
    }
  }
  return { schema: PLAN_SCHEMA, status: "ready", code: "AGYI-READY", root, branch: options.branch, head: head.out.trim(), tip: tip.out.trim(),
    base: base.out.trim(), commits: Number(commits.out.trim()), paths, planSha256, refusals: [], fastForward, replayAuthorship,
    // C30d: the one-call fallback route when a branch cannot keep its metadata: take-over, dispatch-trailer commit and the typed attested record. `applyOnly` is the
    // plain take-over that leaves the change uncommitted in the working tree.
    next: `${applyArgv.map(shellWord).join(" ")} --commit-dispatch-id <the briefed dispatch id> --briefing <the generated briefing file> --handback <the file holding the child's hand-back text>`,
    applyOnly: applyArgv.map(shellWord).join(" ") };
}

/**
 * Validates that every commit in `base..tip` carries `Dispatch: <id> (goldfish)` (one dispatch id), `AI-Assisted: true`, and touches only `allowed` paths.
 */
function validateBranchAuthoredCommits(root, base, tip, allowed) {
  const no = (reason) => ({ eligible: false, reason });
  const listed = git(root, ["rev-list", "--reverse", `${base}..${tip}`]);
  if (!listed.ok) return no("the branch's commits are not readable");
  const chain = listed.out.split("\n").filter(Boolean);
  let dispatchId = null;
  for (const commit of chain) {
    const message = git(root, ["log", "-1", "--format=%B", commit]);
    const trailers = message.ok ? git(root, ["interpret-trailers", "--parse"], message.out) : null;
    if (!trailers?.ok) return no(`the trailers of ${commit.slice(0, 12)} are not readable`);
    const lines = trailers.out.split("\n").filter(Boolean);
    const dispatch = lines.filter((line) => /^Dispatch:/iu.test(line)).map((line) => /^Dispatch: ([A-Za-z0-9][A-Za-z0-9._-]{0,95}) \(goldfish\)$/u.exec(line)?.[1] ?? null);
    if (dispatch.length !== 1 || dispatch[0] === null) return no(`commit ${commit.slice(0, 12)} does not carry exactly one "Dispatch: <id> (goldfish)" trailer`);
    if (!lines.includes("AI-Assisted: true")) return no(`commit ${commit.slice(0, 12)} does not carry "AI-Assisted: true"`);
    if (dispatchId !== null && dispatch[0] !== dispatchId) return no("the branch's commits name more than one dispatch id");
    const touched = git(root, ["diff-tree", "--no-commit-id", "--name-only", "--no-renames", "-r", "-z", commit]);
    if (!touched.ok) return no(`the paths of ${commit.slice(0, 12)} are not readable`);
    const outside = touched.out.split("\0").filter(Boolean).filter((path) => !allowed.includes(path));
    if (outside.length > 0) return no(`commit ${commit.slice(0, 12)} touched paths outside the briefed scope (${outside.slice(0, 5).join(", ")}), even if a later commit undid it; its history cannot land unchanged`);
    dispatchId = dispatch[0];
  }
  return { eligible: true, dispatchId, commits: chain };
}

function fastForwardFacts(head, base, authored) {
  if (base !== head) return { eligible: false, reason: "HEAD moved on since the child's branch was cut, so its commits cannot land unchanged; use replayAuthorship (--keep-authorship) when eligible, else the patch route below" };
  return authored.eligible ? { eligible: true, dispatchId: authored.dispatchId, commits: authored.commits } : { eligible: false, reason: authored.reason };
}

/**
 * C34-AUD: checks whether a branch's validated commits can keep their original commit metadata when replayed onto HEAD (parallel wave sibling branches).
 * Uses a temporary GIT_INDEX_FILE so nothing in .git/index, refs or the working tree is touched during `plan`.
 */
function replayAuthorshipFacts(root, head, base, authored) {
  if (!authored.eligible) return { eligible: false, reason: authored.reason };
  if (base === head) return { eligible: true, mode: "fast-forward", dispatchId: authored.dispatchId, commits: authored.commits };
  const tempDir = mkdtempSync(join(tmpdir(), "agyi-replay-check-"));
  const indexEnv = { GIT_INDEX_FILE: join(tempDir, "index") };
  try {
    if (!git(root, ["read-tree", head], undefined, indexEnv).ok) {
      return { eligible: false, reason: "HEAD tree could not be loaded into a temporary index" };
    }
    let prev = base;
    for (const commit of authored.commits) {
      const diff = git(root, ["diff", "--binary", "--full-index", "--no-renames", prev, commit]);
      if (!diff.ok) return { eligible: false, reason: `diff of ${commit.slice(0, 12)} could not be read` };
      if (diff.out !== "" && !git(root, ["apply", "--cached", "-"], diff.out, indexEnv).ok) {
        return { eligible: false, reason: `commit ${commit.slice(0, 12)} does not apply cleanly onto HEAD individually` };
      }
      prev = commit;
    }
    return { eligible: true, mode: "rebased-commits", dispatchId: authored.dispatchId, commits: authored.commits };
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function replayChainOntoHead(root, head, base, chain) {
  const tempDir = mkdtempSync(join(tmpdir(), "agyi-replay-apply-"));
  const indexEnv = { GIT_INDEX_FILE: join(tempDir, "index") };
  try {
    if (!git(root, ["read-tree", head], undefined, indexEnv).ok) return { ok: false, err: "HEAD tree read-tree failed" };
    let parent = head;
    let prev = base;
    const created = [];
    for (const commit of chain) {
      const meta = git(root, ["log", "-1", "--format=%an%x00%ae%x00%aI%x00%cn%x00%ce%x00%cI", commit]);
      const msg = git(root, ["log", "-1", "--format=%B", commit]);
      const diff = git(root, ["diff", "--binary", "--full-index", "--no-renames", prev, commit]);
      if (!meta.ok || !msg.ok || !diff.ok) return { ok: false, err: `metadata or diff of ${commit.slice(0, 12)} unreadable` };
      const [an, ae, ai, cn, ce, ci] = meta.out.trimEnd().split("\0");
      if (diff.out !== "" && !git(root, ["apply", "--cached", "-"], diff.out, indexEnv).ok) {
        return { ok: false, err: `commit ${commit.slice(0, 12)} failed to apply onto HEAD` };
      }
      const tree = git(root, ["write-tree"], undefined, indexEnv);
      if (!tree.ok) return { ok: false, err: `write-tree failed for ${commit.slice(0, 12)}` };
      const built = git(root, ["commit-tree", tree.out.trim(), "-p", parent, "-F", "-"], msg.out, {
        GIT_AUTHOR_NAME: an, GIT_AUTHOR_EMAIL: ae, GIT_AUTHOR_DATE: ai,
        GIT_COMMITTER_NAME: cn || an, GIT_COMMITTER_EMAIL: ce || ae, GIT_COMMITTER_DATE: ci || ai,
      });
      if (!built.ok) return { ok: false, err: String(built.err).trim() || `commit-tree failed for ${commit.slice(0, 12)}` };
      parent = built.out.trim();
      created.push(parent);
      prev = commit;
    }
    return { ok: true, tip: parent, commits: created };
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

/**
 * What the child's branch delivered, per path: the blob at its tip, null for a deletion. Written before the working tree changes, so a failed
 * write leaves nothing applied; an apply that fails afterwards leaves a record no working tree matches. The commit route requires a match.
 */
function recordIntegration(planned, extra = {}) {
  const commonDir = resolveGitCommonDir(planned.root);
  if (!commonDir) throw new Error("the git common directory is not resolvable");
  const blobs = {};
  for (const path of planned.paths) {
    const blob = git(planned.root, ["rev-parse", "--verify", "--quiet", `${planned.tip}:${path}`]);
    blobs[path] = blob.ok ? blob.out.trim() : null;
  }
  const directory = integratedDirectory(commonDir);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, `${planned.tip}.json`), `${JSON.stringify({ schema: INTEGRATED_SCHEMA, branch: planned.branch, tip: planned.tip, base: planned.base, blobs, ...extra }, null, 2)}\n`, "utf8");
}

/** True when one taken-over child branch delivered exactly the working-tree content of every path. Unreadable records never match. */
export function integratedResultCovers({ root, commonDir, paths }) {
  let names;
  try { names = readdirSync(integratedDirectory(commonDir)); } catch { return false; }
  return names.filter((name) => /^[a-f0-9]{40,64}\.json$/u.test(name)).some((name) => {
    let blobs;
    try {
      const record = JSON.parse(readFileSync(join(integratedDirectory(commonDir), name), "utf8"));
      if (record?.schema !== INTEGRATED_SCHEMA || record.blobs === null || typeof record.blobs !== "object") return false;
      blobs = record.blobs;
    } catch { return false; }
    return paths.every((path) => {
      if (!Object.hasOwn(blobs, path)) return false;
      if (blobs[path] === null) return !existsSync(join(root, path));
      const current = git(root, ["hash-object", "--", path]);
      return current.ok && current.out.trim() === blobs[path];
    });
  });
}

/**
 * AGY17-3: preserve ephemeral child worktree RED evidence and briefing text under `<root>/evidence/`
 * before Antigravity deletes the child's branched worktree. Fail-open / non-blocking on any read error.
 */
export function preserveWorktreeEvidence({ root, branch, dispatchId, briefingPath = null } = {}) {
  let redEvidencePath = null;
  let briefingCopyPath = null;
  if (typeof root !== "string" || root === "" || typeof dispatchId !== "string" || !DISPATCH_ID.test(dispatchId)) {
    return { redEvidencePath, briefingCopyPath };
  }
  let rootReal;
  try { rootReal = realpathSync(resolve(root)); } catch { return { redEvidencePath, briefingCopyPath }; }
  try {
    if (typeof branch === "string" && branch !== "") {
      const list = git(rootReal, ["worktree", "list", "--porcelain"]);
      if (list.ok) {
        let childWorktree = null;
        for (const block of list.out.split(/\r?\n\r?\n/u)) {
          let wtPath = null;
          let wtBranch = null;
          for (const line of block.split(/\r?\n/u)) {
            if (line.startsWith("worktree ")) wtPath = line.slice("worktree ".length).trim();
            else if (line.startsWith("branch ")) wtBranch = line.slice("branch ".length).trim();
          }
          if (wtPath !== null && wtBranch === `refs/heads/${branch}`) {
            try {
              const wtReal = realpathSync(wtPath);
              if (wtReal !== rootReal) { childWorktree = wtReal; break; }
            } catch { /* unreadable worktree */ }
          }
        }
        if (childWorktree !== null) {
          const srcRed = join(childWorktree, "evidence", `${dispatchId}-red-evidence.txt`);
          const srcInfo = lstatSync(srcRed);
          if (srcInfo.isFile() && !srcInfo.isSymbolicLink() && srcInfo.size <= MAX_PRESERVED_EVIDENCE_BYTES) {
            const dstRel = `evidence/${dispatchId}-red-evidence.txt`;
            const dstAbs = join(rootReal, dstRel);
            let skip = false;
            try {
              const dstInfo = lstatSync(dstAbs);
              if (dstInfo.isSymbolicLink() || dstInfo.isDirectory() || (dstInfo.isFile() && dstInfo.size > 0)) skip = true;
            } catch { /* absent */ }
            if (!skip) {
              mkdirSync(join(rootReal, "evidence"), { recursive: true });
              copyFileSync(srcRed, dstAbs);
              redEvidencePath = dstRel;
            }
          }
        }
      }
    }
  } catch { redEvidencePath = null; }
  try {
    let hasEvidenceDir = false;
    try {
      const evInfo = lstatSync(join(rootReal, "evidence"));
      hasEvidenceDir = evInfo.isDirectory() && !evInfo.isSymbolicLink();
    } catch { /* absent */ }
    if (hasEvidenceDir && typeof briefingPath === "string" && briefingPath !== "") {
      const srcBrief = resolve(rootReal, briefingPath);
      const relBrief = relative(rootReal, srcBrief);
      if (relBrief !== "" && !relBrief.startsWith("..") && !isAbsolute(relBrief)) {
        const srcInfo = lstatSync(srcBrief);
        if (srcInfo.isFile() && !srcInfo.isSymbolicLink() && srcInfo.size <= MAX_PRESERVED_EVIDENCE_BYTES) {
          const srcReal = realpathSync(srcBrief);
          const realRel = relative(rootReal, srcReal);
          if (realRel !== "" && !realRel.startsWith("..") && !isAbsolute(realRel)) {
            const dstBriefRel = `evidence/briefing-${dispatchId}.md`;
            const dstBriefAbs = join(rootReal, dstBriefRel);
            let skip = false;
            try { lstatSync(dstBriefAbs); skip = true; } catch { /* absent */ }
            if (!skip) {
              copyFileSync(srcReal, dstBriefAbs);
              briefingCopyPath = dstBriefRel;
            }
          }
        }
      }
    }
  } catch { briefingCopyPath = null; }
  return { redEvidencePath, briefingCopyPath };
}

export function apply(options) {
  if (!options.expect || !/^[a-f0-9]{64}$/u.test(options.expect)) {
    return { schema: PLAN_SCHEMA, status: "refused", code: "AGYI-EXPECT-SHA256-REQUIRED", paths: [],
      refusals: [refuse("AGYI-EXPECT-SHA256-REQUIRED", "apply writes only what plan showed", "run plan and pass its planSha256 as --expect-sha256")] };
  }
  const planned = plan(options);
  if (planned.status !== "ready") return planned;
  if (planned.planSha256 !== options.expect) {
    const scopeFlags = Array.isArray(options.allowed) && options.allowed.length > 0 ? options.allowed.flatMap((p) => ["--allowed-path", p]) : options.briefing ? ["--briefing", options.briefing] : [];
    return { ...planned, status: "refused", code: "AGYI-PLAN-DIGEST-MISMATCH", paths: [],
      refusals: [refuse("AGYI-PLAN-DIGEST-MISMATCH", "HEAD, the branch or the change moved since plan", `run plan again and use its new planSha256: ${["node", SELF, "plan", "--root", planned.root, "--branch", planned.branch, ...scopeFlags].map(shellWord).join(" ")}`)] };
  }
  if (options.keepAuthorship != null) return landWithAuthorship(planned, options.keepAuthorship, options.briefing ?? null);
  const fallbackReason = planned.replayAuthorship?.eligible === true
    ? "patch route (--commit-dispatch-id) selected instead of --keep-authorship"
    : (planned.replayAuthorship?.reason ?? planned.fastForward?.reason ?? "branch metadata could not be kept");
  try { recordIntegration(planned, { landedMode: "patch", ...(options.commitDispatchId ? { dispatchId: options.commitDispatchId } : {}), authorshipFallbackReason: fallbackReason }); } catch (error) {
    return { ...planned, status: "refused", code: "AGYI-RECORD-FAILED", paths: [],
      refusals: [refuse("AGYI-RECORD-FAILED", `the take-over record could not be written (${error?.code ?? error?.name ?? "Error"})`, "nothing was written to the working tree; repair the git directory's permissions and plan again")] };
  }
  const patch = git(planned.root, ["diff", "--binary", "--full-index", "--no-renames", planned.base, planned.tip]);
  const applied = patch.ok ? git(planned.root, ["apply", "-"], patch.out) : { ok: false, err: patch.err };
  if (!applied.ok) {
    return { ...planned, status: "refused", code: "AGYI-APPLY-FAILED", paths: [],
      refusals: [refuse("AGYI-APPLY-FAILED", String(applied.err).trim().split("\n").slice(-2).join(" | "), "nothing was written (git apply is all-or-nothing); plan again")] };
  }
  const worktreeCleanup = "Once committed, call manage_subagents(Action: \"kill\", ConversationIds: [\"<childId>\"]) so Antigravity deletes the child's branched worktree (logs and artifacts are preserved).";
  const next = `the child's change is now in the working tree, uncommitted: commit it with the existing recovery route: node ${shellWord(RECOVER)} plan --root ${shellWord(planned.root)} --dispatch-id <the briefed dispatch id> ${planned.paths.map((p) => `--allowed-path ${shellWord(p)}`).join(" ")}, then the same command as apply with the --expect-sha256 digest it printed`;
  if (options.commitDispatchId == null) return { ...planned, status: "applied", code: "AGYI-APPLIED", authorshipPreserved: false, authorshipFallbackReason: fallbackReason, worktreeCleanup, next };
  const preservedEvidence = preserveWorktreeEvidence({ root: planned.root, branch: planned.branch, dispatchId: options.commitDispatchId, briefingPath: options.briefing ?? null });
  const commit = commitThroughRecovery(planned, options.commitDispatchId, { briefing: options.briefing, handback: options.handback });
  return { ...planned, status: "applied", code: "AGYI-APPLIED", authorshipPreserved: false, authorshipFallbackReason: fallbackReason, commit, preservedEvidence, worktreeCleanup,
    next: commit.status !== "committed" ? next
      : commit.record ? "nothing left to do for this child: its change is committed with the dispatch trailer and the typed orchestrator-attested dispatch record is written (not host-observed evidence)"
        : "its change is committed with the dispatch trailer; no dispatch record is written (the briefing and hand-back files were not passed): write it with dispatch-record-write.mjs --attested-request, or pass --briefing and --handback next time" };
}

/**
 * C29 R5 (ADR-0099) + C34-AUD: land the child's commits keeping their original authorship and trailers — by fast-forward when `base === head`,
 * or by atomic commit-tree replay onto `HEAD` when a parallel sibling branch already moved `HEAD`.
 */
function landWithAuthorship(planned, dispatchId, briefingPath = null) {
  const refused = (code, message, next) => ({ ...planned, status: "refused", code, paths: [], refusals: [refuse(code, message, next)] });
  const replay = planned.replayAuthorship;
  if (!planned.fastForward?.eligible && !replay?.eligible) {
    return refused("AGYI-FAST-FORWARD-UNAVAILABLE", replay?.reason ?? planned.fastForward?.reason ?? "the branch cannot land with authorship", `use the patch route instead: ${planned.next}`);
  }
  const branchDispatchId = planned.fastForward?.eligible ? planned.fastForward.dispatchId : replay.dispatchId;
  if (branchDispatchId !== dispatchId) {
    return refused("AGYI-FAST-FORWARD-DISPATCH-MISMATCH", `the branch's commits carry Dispatch: ${branchDispatchId}, not the briefed ${dispatchId}`,
      "pass the briefed dispatch id; a branch that carries another id is not this dispatch's result");
  }
  const mode = planned.fastForward?.eligible ? "fast-forward" : "rebased-commits";
  let targetTip = planned.tip;
  let landedCommits = planned.fastForward?.eligible ? planned.fastForward.commits : replay.commits;
  if (mode === "rebased-commits") {
    const built = replayChainOntoHead(planned.root, planned.head, planned.base, replay.commits);
    if (!built.ok) return refused("AGYI-REPLAY-FAILED", built.err, `use the patch route instead: ${planned.next}`);
    targetTip = built.tip;
    landedCommits = built.commits;
  }
  try { recordIntegration(planned, { landedMode: mode, dispatchId, landedCommits, originalCommits: replay.commits }); } catch (error) {
    return refused("AGYI-RECORD-FAILED", `the take-over record could not be written (${error?.code ?? error?.name ?? "Error"})`, "nothing was landed; repair the git directory's permissions and plan again");
  }
  const landed = git(planned.root, ["merge", "--ff-only", "--quiet", targetTip]);
  if (!landed.ok) return refused("AGYI-FAST-FORWARD-FAILED", String(landed.err).trim().split("\n").slice(-2).join(" | "), "nothing was landed (a fast-forward is all-or-nothing); plan again");
  const preservedEvidence = dispatchId != null ? preserveWorktreeEvidence({ root: planned.root, branch: planned.branch, dispatchId, briefingPath }) : null;
  const recordWriter = fileURLToPath(new URL("./dispatch-record-write.mjs", import.meta.url));
  const worktreeCleanup = "Once committed, call manage_subagents(Action: \"kill\", ConversationIds: [\"<childId>\"]) so Antigravity deletes the child's branched worktree (logs and artifacts are preserved).";
  return { ...planned, status: "landed", code: "AGYI-LANDED-WITH-AUTHORSHIP", landed: { mode, commits: landedCommits, originalCommits: replay.commits, dispatchId }, ...(preservedEvidence ? { preservedEvidence } : {}), worktreeCleanup,
    next: `the child's commits are on HEAD with their original authorship (${mode}). Write the dispatch record over exactly these commits: put {"schema":"pipeline.dispatch-attested-request.v1","briefingPath":"<generated briefing>","handbackPath":"<the child's hand-back text>","commits":${JSON.stringify(landedCommits)}} into a file under scratch/, then node ${shellWord(recordWriter)} --root ${shellWord(planned.root)} --attested-request <that file>` };
}

/**
 * C28C: the recovery route's own plan, then its apply with the digest that plan printed, run back to back for exactly the paths this take-over wrote. The
 * paths are the integrate plan's own, so there is nothing new to review between the two pairs; every refusal of the recovery route is returned as it is and the
 * working tree keeps the applied change (the manual route in `next` still works).
 */
function commitThroughRecovery(planned, dispatchId, files = {}) {
  const run = (args) => {
    const res = spawnSync(process.execPath, [RECOVER, ...args], { encoding: "utf8", shell: false, timeout: 120_000, maxBuffer: 1 << 26 });
    let json = null;
    try { json = JSON.parse(String(res.stdout ?? "")); } catch { /* typed below */ }
    return { json };
  };
  const planArgs = ["plan", "--root", planned.root, "--dispatch-id", dispatchId, ...planned.paths.flatMap((p) => ["--allowed-path", p]),
    ...(files.briefing == null || files.handback == null ? [] : ["--briefing", files.briefing, "--handback", files.handback])];
  const recoveryPlan = run(planArgs).json;
  if (recoveryPlan?.status !== "ready" || !Array.isArray(recoveryPlan.next) || recoveryPlan.next[2] !== "apply" || !recoveryPlan.next.every((word) => typeof word === "string")) {
    return { status: "refused", code: recoveryPlan?.code ?? "AGYI-COMMIT-PLAN-UNREADABLE", refusals: recoveryPlan?.refusals ?? [] };
  }
  const committed = run(recoveryPlan.next.slice(2)).json;
  if (committed?.status !== "committed") return { status: "refused", code: committed?.code ?? "AGYI-COMMIT-APPLY-UNREADABLE", refusals: committed?.refusals ?? [] };
  return { status: "committed", commit: committed.commit, dispatchId, ...(committed.record ? { record: committed.record } : {}) };
}

if (process.argv[1] && resolve(process.argv[1]) === SELF) {
  const parsed = parseArgs(process.argv.slice(2));
  const result = parsed.error
    ? { schema: PLAN_SCHEMA, status: "refused", code: "AGYI-ARGUMENTS", paths: [], refusals: [refuse("AGYI-ARGUMENTS", parsed.error, SYNTAX)] }
    : parsed.verb === "plan" ? plan(parsed) : apply(parsed);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exitCode = result.status === "refused" ? 2 : 0;
}
