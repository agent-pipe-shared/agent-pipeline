// SPDX-License-Identifier: SUL-1.0
/**
 * Commit the exact diff admitted after a validated Agy final. This is a host
 * operation, not a model tool: the caller must have checked the final and the
 * stored consent before calling, and retain its original admission outside
 * child control. Matching the prior admission detects drift; the plain object
 * is not a signature or independent authority. It uses ordinary Git hooks.
 * Publication of the exclusive v4 dispatch record is a separate, later step.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { isSafeTaskId } from "./dispatch-record.mjs";
import { isOwnRedEvidencePath } from "./dispatch-briefing-build.mjs";
import { AGY_HOST_OBSERVED_TRAILER, AGY_FAMILY_HOST_OBSERVED_TRAILER } from "./agy-host-observed-receipt.mjs";
import { commitTypeFindings, finishedCommitMessageFindings } from "./commit-message-policy.mjs";
import { agyHostGitEnvironment, assessAgyHostCommit, declaredGenerated, assessSourceOwnedNativeHostCommit, inspectSourceOwnedNativeConcurrentAdmission } from "./agy-host-commit-admission.mjs";

const TIMEOUT_MS = 300_000;
function fail(code) { return { ok: false, code }; }
function runGit(root, args, spawn = spawnSync) {
  return spawn("git", ["-C", root, ...args], {
    encoding: "utf8", shell: false, timeout: TIMEOUT_MS, maxBuffer: 1024 * 1024,
    env: agyHostGitEnvironment(),
  });
}
function git(root, args, spawn) {
  const result = runGit(root, args, spawn);
  return result.error || result.status !== 0 ? null : result.stdout;
}
function paths(output) { return output === null ? null : output.split("\0").filter(Boolean).sort(); }
function same(left, right) { return JSON.stringify(left) === JSON.stringify(right); }
// One read of the commit object answers the readback's tree, first parent and message (C71-I: three spawns became this one).
function committedObject(root, commit, spawn) {
  const object = git(root, ["cat-file", "commit", commit], spawn);
  if (object === null) return null;
  const boundary = object.indexOf("\n\n");
  const header = boundary < 0 ? object : object.slice(0, boundary);
  return { tree: /^tree ([a-f0-9]+)$/mu.exec(header)?.[1], parent: /^parent ([a-f0-9]+)$/mu.exec(header)?.[1], message: boundary < 0 ? null : object.slice(boundary + 2) };
}
function stagedBlob(root, path, spawn) {
  const output = git(root, ["--literal-pathspecs", "ls-files", "--stage", "-z", "--", path], spawn); // K-32: `[ ]` is a filename, not a glob
  if (output === null) return undefined;
  const entries = output.split("\0").filter(Boolean);
  if (entries.length === 0) return null;
  if (entries.length !== 1) return undefined;
  const match = /^(?:100644|100755) ([a-f0-9]{40}|[a-f0-9]{64}) 0\t([^\0]+)$/u.exec(entries[0]);
  return match && match[2] === path ? match[1] : undefined;
}

// The same judgement as `stagedBlob(...) === oid` for every admitted blob, from ONE ls-files over all paths (C71-I). A path holds when exactly one
// stage-0 entry lies at or under it and that entry is the path with the admitted oid (a deletion: no entry and oid null); anything else, or a failed read, is drift.
function stagedBlobsMatch(root, blobs, spawn) {
  if (blobs.length === 0) return true;
  const output = git(root, ["--literal-pathspecs", "ls-files", "--stage", "-z", "--", ...blobs.map(({ path }) => path)], spawn);
  if (output === null) return false;
  const entries = output.split("\0").filter(Boolean).map((entry) => ({ entry, name: entry.slice(entry.indexOf("\t") + 1) }));
  return blobs.every(({ path, oid }) => {
    const under = entries.filter(({ name }) => name === path || name.startsWith(`${path}/`));
    if (under.length === 0) return oid === null;
    const match = under.length === 1 ? /^(?:100644|100755) ([a-f0-9]{40}|[a-f0-9]{64}) 0\t([^\0]+)$/u.exec(under[0].entry) : null;
    return match !== null && match[2] === path && match[1] === oid;
  });
}

// Physical snapshots are only retry prerequisites; an unavailable snapshot
// cannot turn ordinary success into failure or authorize another commit.
function physicalIndexSnapshot(path) {
  let fd;
  try {
    if (!isAbsolute(path) || /[\r\n\0]/u.test(path)) return null;
    const parentPath = dirname(path), parent = lstatSync(parentPath);
    if (!parent.isDirectory() || parent.isSymbolicLink() || realpathSync(parentPath) !== parentPath) return null;
    const before = lstatSync(path);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > 16 * 1024 * 1024) return null;
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    const opened = fstatSync(fd), bytes = readFileSync(fd), after = fstatSync(fd), named = lstatSync(path), parentAfter = lstatSync(parentPath);
    const identity = s => ({dev:s.dev,ino:s.ino,mode:s.mode,nlink:s.nlink,uid:s.uid,gid:s.gid,size:s.size,mtimeMs:s.mtimeMs,ctimeMs:s.ctimeMs});
    if (!same(identity(before),identity(opened)) || !same(identity(opened),identity(after))
      || !same(identity(after),identity(named)) || bytes.length !== after.size
      || parent.dev !== parentAfter.dev || parent.ino !== parentAfter.ino || parent.mode !== parentAfter.mode) return null;
    return {path, parent:{dev:parent.dev,ino:parent.ino,mode:parent.mode},
      identity:identity(after),sha256:createHash("sha256").update(bytes).digest("hex")};
  } catch { return null; } finally { if (fd !== undefined) closeSync(fd); }
}
function lockHasCeased(path) {
  try { lstatSync(path); return false; } catch (error) { return error.code === "ENOENT"; }
}
function exactIndexLockRefusal(result, lockPath) {
  if (!lockPath || result.error || result.signal || result.status !== 128 || result.stdout !== "" || typeof result.stderr !== "string") return false;
  const first = `fatal: Unable to create '${lockPath}': File exists.`;
  const advice = "\n\nAnother git process seems to be running in this repository, e.g.\n"
    + "an editor opened by 'git commit'. Please make sure all processes\n"
    + "are terminated then try again. If it still fails, a git process\n"
    + "may have crashed in this repository earlier:\n"
    + "remove the file manually to continue.";
  const text = result.stderr.replace(/\r\n/gu,"\n");
  return text === first + "\n" || text === first + advice + "\n";
}
// C72 W1-I (B18): does any git process run on this host? true / false / null (could not tell: never read as "none"). Injected as `dependencies.liveGitProcess`.
function liveGitProcess(spawn) {
  try {
    const windows = process.platform === "win32";
    const out = windows ? spawn("tasklist", ["/FI", "IMAGENAME eq git.exe", "/NH", "/FO", "CSV"], { encoding: "utf8", shell: false, timeout: 10_000 }) : spawn("pgrep", ["-x", "git"], { encoding: "utf8", shell: false, timeout: 10_000 });
    if (out.error || out.signal) return null;
    if (windows) return out.status === 0 ? /"git\.exe"/iu.test(String(out.stdout)) : null;
    return out.status === 0 ? true : out.status === 1 ? false : null;
  } catch { return null; }
}
// C72 W1-I (B2, B18): a refused host commit says WHY when the commit's own output proves it: a stale hook snapshot (with the refresh command the hook printed) or an index.lock
// that stays while no git process holds it. The code other consumers read is unchanged; a lock is never deleted here.
function commitRefusalDetail(result, lockPath, probe, spawn) {
  const text = `${result.stderr ?? ""}\n${result.stdout ?? ""}`;
  const stale = /HOOK-SNAPSHOT-STALE: [^\n]*refresh it with: (.+?) \(run it once/u.exec(text);
  if (stale) return { detail: { reason: "hook-snapshot-stale", refreshCommand: stale[1] } };
  if (lockPath && /index\.lock': File exists/u.test(text) && !lockHasCeased(lockPath) && (probe ?? liveGitProcess)(spawn) === false) {
    return { detail: { reason: "stale-index-lock", lockPath, liveGitProcess: false,
      message: `${lockPath} exists and no git process holds it; nothing was deleted and the staged snapshot is still in place. Report this to the coordinator, who removes that one file once nothing runs, then repeats the host commit.` } };
  }
  return {};
}
function unchangedRetryAdmission(root, admitted, stagedTree, originalIndex, spawn) {
  if (!originalIndex) return false;
  const head = git(root,["rev-parse","--verify","HEAD^{commit}"],spawn)?.trim();
  // Verify the admitted tree without rewriting the index whose physical
  // identity is pinned below. Optional refreshes and external diff are disabled.
  const treeCheck = runGit(root,["--no-optional-locks","diff-index","--cached","--quiet","--no-ext-diff",stagedTree,"--"],spawn);
  if (treeCheck.error || treeCheck.signal !== null || treeCheck.status !== 0 || treeCheck.stdout !== "") return false;
  const staged = paths(git(root,["--no-optional-locks","diff","--no-ext-diff","--cached","--name-only","-z"],spawn));
  const unstaged = paths(git(root,["--no-optional-locks","diff","--no-ext-diff","--name-only","-z"],spawn));
  if (head !== admitted.candidateCommit || !same(staged,admitted.paths)
    || unstaged === null || unstaged.length !== 0
    || admitted.admittedBlobs.some(({path,oid}) => stagedBlob(root,path,spawn) !== oid)) return false;
  const currentIndex = physicalIndexSnapshot(originalIndex.path);
  return same(currentIndex,originalIndex) && lockHasCeased(join(dirname(originalIndex.path),"index.lock"));
}

function commitAdmittedReturn({ baseline, final, allowedPaths, evidencePaths, taskId, priorAdmission, nativeAuthority } = {}, dependencies = {}, {
  runner, subject, body, marker, codePrefix,
} = {}) {
  const code = (suffix) => `${codePrefix}-${suffix}`;
  if (!isSafeTaskId(taskId) || final?.outcome !== "succeeded") return fail(code("HOST-COMMIT-INPUT"));
  const admitted = nativeAuthority && runner!=="antigravity" ? assessSourceOwnedNativeHostCommit({baseline,final,allowedPaths,evidencePaths,authority:nativeAuthority}) : assessAgyHostCommit({ baseline, final, allowedPaths, evidencePaths });
  const nativePlan=nativeAuthority&&runner!=="antigravity"&&admitted.ok?inspectSourceOwnedNativeConcurrentAdmission(admitted):null;
  if(nativePlan)baseline={...baseline,candidateCommit:nativePlan.parentCommit};
  if (!admitted.ok) return { ...admitted, code: admitted.code.replace(/^AGY-/u, `${codePrefix}-`) };
  if (priorAdmission?.code !== "AGY-HOST-COMMIT-ADMITTED"
    || priorAdmission.candidateCommit !== admitted.candidateCommit
    || !same(priorAdmission.paths, admitted.paths)
    || !same(priorAdmission.admittedBlobs, admitted.admittedBlobs)) {
    return fail(code("HOST-COMMIT-PRIOR-ADMISSION-DRIFT"));
  }
  const root = admitted.root;
  const spawn = dependencies.spawnSync ?? spawnSync;
  const message = `${subject}\n\n${body}\n\nDispatch: ${taskId} (goldfish)\n${marker}\nAI-Assisted: true\n`;
  if (commitTypeFindings(subject).findings.length > 0
    || finishedCommitMessageFindings(message, { requireMarker: true, requireDispatch: true }).findings.length > 0) {
    return fail(code("HOST-COMMIT-MESSAGE"));
  }
  // C72 W4-S3 (item 1): the ignored own RED evidence file is the one path staged with `add -f`, and only the literal of THIS dispatch (the id the commit is made for);
  // every other path keeps the plain `add -A`, which refuses an ignored path.
  const forced = admitted.ignoredPaths ?? [];
  if (forced.length > 1 || forced.some((path) => !isOwnRedEvidencePath(path, taskId) || !admitted.paths.includes(path))) return fail(code("HOST-COMMIT-INPUT"));
  const plain = admitted.paths.filter((path) => !forced.includes(path));
  if (plain.length > 0 && git(root, ["--literal-pathspecs", "add", "-A", "--", ...plain], spawn) === null) return fail(code("HOST-COMMIT-STAGE-FAILED"));
  if (forced.length > 0 && git(root, ["--literal-pathspecs", "add", "-f", "--", ...forced], spawn) === null) return fail(code("HOST-COMMIT-STAGE-FAILED"));
  const staged = paths(git(root, ["diff", "--cached", "--name-only", "-z"], spawn));
  const unstaged = paths(git(root, ["diff", "--name-only", "-z"], spawn));
  if (staged === null || unstaged === null || !same(staged, admitted.paths) || unstaged.some(path=>!nativePlan?.foreignPaths.includes(path)&&!declaredGenerated(path,baseline.generatedPaths??[],allowedPaths))) { // C67 TC2W: a declared generated path is never drift (and never staged: it is not in admitted.paths)
    return fail(code("HOST-COMMIT-STAGED-DRIFT"));
  }
  if (!stagedBlobsMatch(root, admitted.admittedBlobs, spawn)) {
    return fail(code("HOST-COMMIT-CONTENT-DRIFT"));
  }
  // A patch or diff file stores its context lines as " " + the line, so every blank context line is a trailing-whitespace "error" in
  // the file that carries it: the check must not read those files as source, or every Goldfish that delivers a held patch fails here
  // (measured 2026-11-01: 16 stop failures, 12 of them in the last two days, and a member left armed for the repair to clear).
  // C66 WP-5: the same holds for this dispatch's own RED evidence file when its briefed scope names it: captured output, not source. Only the literal
  // `<id>-red-evidence.txt` of THIS dispatch (the id is a safe-id charset, no glob metacharacter), never another file under evidence/.
  const check = runGit(root, ["diff", "--cached", "--check", "--", ".", ":(exclude,glob)**/*.patch", ":(exclude,glob)**/*.diff", `:(exclude,glob)**/${taskId}-red-evidence.txt`], spawn);
  if (check.error || check.status !== 0) {
    // K-33 (Glossover, 29c): the refusal leaves the index as it found it (the admission demanded an empty one), so the recovery route
    // can run at once, and it names the files git flagged. A generated file (a framework's SQL migration) is excused by the project's
    // own `.gitattributes` line `<pattern> -whitespace`, which git honours in this same check; the check itself is never skipped.
    const flagged = [...new Set(String(check.stdout ?? "").split("\n").map((line) => /^(.+?):\d+: /u.exec(line)?.[1]).filter((path) => admitted.paths.includes(path)))];
    const restored = runGit(root, ["--literal-pathspecs", "reset", "-q", "--", ...admitted.paths], spawn);
    return { ...fail(code("HOST-COMMIT-DIFF-CHECK")), detail: { reason: "staged-diff-whitespace", condition: restored.error || restored.status !== 0 ? "index-left-staged" : "index-restored",
      ...(flagged.length > 0 ? { paths: flagged.slice(0, 5) } : {}), ...(flagged.length > 5 ? { extraCount: flagged.length - 5 } : {}) } };
  }
  const stagedTree = git(root, ["write-tree"], spawn)?.trim();
  if (!stagedTree) return fail(code("HOST-COMMIT-TREE"));
  // Neither --no-verify nor a temporary hooksPath is permitted here. A hook
  // rejection leaves the staged snapshot visible for explicit recovery.
  const indexPath = git(root,["rev-parse","--path-format=absolute","--git-path","index"],spawn)?.trim();
  const originalIndex = indexPath ? physicalIndexSnapshot(indexPath) : null;
  const beforeHead = git(root,["rev-parse","--verify","HEAD^{commit}"],spawn)?.trim();
  const commitArgs = ["commit", "-m", subject, "-m", body,
    "-m", `Dispatch: ${taskId} (goldfish)\n${marker}\nAI-Assisted: true`];
  let committed = runGit(root,commitArgs,spawn);
  const lockPath = originalIndex ? join(dirname(originalIndex.path),"index.lock") : null;
  if (beforeHead === admitted.candidateCommit && exactIndexLockRefusal(committed,lockPath)
    && unchangedRetryAdmission(root,admitted,stagedTree,originalIndex,spawn)) {
    // At most one retry. Never delete a lock, override hooks/signing, or retry
    // timeout, unknown outcome or a changed physical/staged snapshot.
    committed = runGit(root,commitArgs,spawn);
  }
  if (committed.error || committed.status !== 0) {
    const observedHead = git(root, ["rev-parse", "--verify", "HEAD^{commit}"], spawn)?.trim();
    // A timeout or a changed/unreadable HEAD cannot honestly be reduced to
    // "the guard rejected before a commit". Preserve the observed OID for
    // recovery, and never publish a no-delivery record from this result.
    if (committed.error || committed.signal || !observedHead || observedHead !== baseline.candidateCommit) {
      return { ...fail(code("HOST-COMMIT-OUTCOME-UNKNOWN")), commit: observedHead ?? null };
    }
    return { ...fail(code("HOST-COMMIT-GUARD-OR-GIT-FAILED")), ...commitRefusalDetail(committed, lockPath, dependencies.liveGitProcess, spawn) };
  }
  const commit = git(root, ["rev-parse", "--verify", "HEAD^{commit}"], spawn)?.trim();
  const committedPaths = paths(git(root, ["diff-tree", "--no-commit-id", "--name-only", "-r", "-z", "HEAD"], spawn));
  const object = commit ? committedObject(root, commit, spawn) : null;
  const parent = object?.parent, committedTree = object?.tree, actualMessage = object?.message ?? null;
  const finalHead = git(root, ["rev-parse", "--verify", "HEAD^{commit}"], spawn)?.trim();
  if (!commit || parent !== baseline.candidateCommit || committedTree !== stagedTree
    || committedPaths === null || !same(committedPaths, admitted.paths) || actualMessage !== message
    || finalHead !== commit) {
    return { ...fail(code("HOST-COMMIT-READBACK-MISMATCH")), commit: commit ?? null };
  }
  return {
    ok: true, code: code("HOST-COMMIT-READBACK-VERIFIED"), commit,
    parent, tree: committedTree, paths: committedPaths,
  };
}

function commitSubject(scope, dispatchId) {
  const id = typeof dispatchId === "string" ? dispatchId.trim() : "";
  return id && !/\p{Cc}/u.test(id)
    ? `feat(${scope}): deliver slice ${id}`
    : `feat(${scope}): deliver validated Goldfish return`;
}

export function commitAdmittedAgyReturn(input = {}, dependencies = {}) {
  const { adapterVersion = 1, ...admittedInput } = input;
  if (![1, 2].includes(adapterVersion)) return { ok: false, code: "AGY-HOST-COMMIT-ADAPTER-VERSION" };
  return commitAdmittedReturn(admittedInput, dependencies, { runner: "antigravity",
    subject: commitSubject("agy", admittedInput.dispatchId),
    body: "Host commit after validated Agy final and exact-path admission.",
    marker: adapterVersion === 2 ? AGY_FAMILY_HOST_OBSERVED_TRAILER : AGY_HOST_OBSERVED_TRAILER, codePrefix: "AGY" });
}

/** Claude/Codex native hook return adapter; no caller-controlled runner, model, or marker. */
export function commitAdmittedNativeGoldfishReturn({ runner, adapterVersion = 1, ...input } = {}, dependencies = {}) {
  if (runner !== "claude" && runner !== "codex") return fail("NATIVE-HOST-COMMIT-RUNNER");
  if (!Number.isSafeInteger(adapterVersion) || (runner === "claude" && adapterVersion !== 1)
    || (runner === "codex" && ![1, 2].includes(adapterVersion))) return fail("NATIVE-HOST-COMMIT-ADAPTER-VERSION");
  return commitAdmittedReturn(input, dependencies, { runner,
    subject: commitSubject(runner, input.dispatchId),
    body: `Host commit after validated ${runner} native Goldfish return and exact-path admission.`,
    marker: `Native-Host-Observed: v${adapterVersion} (${runner})`, codePrefix: "NATIVE" });
}
