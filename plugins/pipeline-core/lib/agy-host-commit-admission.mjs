// SPDX-License-Identifier: SUL-1.0
import { inspectSourceOwnedNativeConcurrentAuthority } from "./native-goldfish-host-state.mjs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { resolveGitCommonDir } from "./po-key-directory.mjs";
import { CONSENT_LOCK_GIT_PATH, CONSENT_LOCK_SCHEMA } from "./onboarding-consent-marker.mjs";
import { runningGoldfishDispatches, scopesTouch } from "./running-goldfish-scope.mjs";
import { isOwnRedEvidencePath } from "./dispatch-briefing-build.mjs";

export const NATIVE_CONCURRENT_HOST_COMMIT_BASELINE_SCHEMA="pipeline.native-goldfish-host-commit-baseline.v2";
export const AGY_HOST_COMMIT_BASELINE_SCHEMA = "pipeline.agy-host-commit-baseline.v1";
const OID = /^[a-f0-9]{40,64}$/u;
const MAX_BASELINE_UNTRACKED = 64;
const MAX_BASELINE_FILE_BYTES = 4 * 1024 * 1024;

function fail(code) { return { ok: false, code }; }
/** AC-164: repository-relative paths only, at most 5, so a failure detail stays bounded and never carries a host path. */
function boundedPaths(list) { return list.filter(normalizedPath).slice(0, 5); }
// The Pipeline's own working files: the dispatch guard's route record and the signed quality package's isolated checkout.
// They only ever EXPLAIN a mismatch (they are never excluded from it), so the comparison below stays exact.
const PIPELINE_WORKING_PATH = /^(?:evidence\/dispatch-route-[A-Za-z0-9._-]+\.json|scratch\/.+)$/u;
function normalizedPath(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 240
    && !/[\\\0\r\n]/u.test(value) && !value.startsWith("/") && !/^[A-Za-z]:/u.test(value)
    && value.split("/").every((part) => part !== "" && part !== "." && part !== ".." && part !== ".git");
}
/**
 * C67 TC2 (ADR-0124): a briefing's declared generated paths (files, or directory prefixes ending in "/"). The list is closed: 1 to 16 distinct entries, each
 * normalized like an allowed path. `declaredGenerated` is the one predicate both the baseline capture and the commit assessment use: an entry covers a path
 * only when the path is NOT also an allowed path, so a declared path the dispatch is explicitly allowed to write stays an ordinary claim.
 */
function validGeneratedPaths(list) {
  return Array.isArray(list) && list.length >= 1 && list.length <= 16 && new Set(list).size === list.length
    && list.every((entry) => typeof entry === "string" && normalizedPath(entry.endsWith("/") ? entry.slice(0, -1) : entry));
}
export function declaredGenerated(path, generatedPaths, allowedPaths = []) {
  return !allowedPaths.includes(path) && generatedPaths.some((entry) => (entry.endsWith("/") ? path.startsWith(entry) : path === entry));
}
/** Git's ambient repository/index controls must not redirect the pinned root. */
export function agyHostGitEnvironment(source = process.env) {
  return Object.fromEntries(Object.entries(source).filter(([key]) => !/^GIT_/iu.test(key)));
}
function git(root, args) {
  const run = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", shell: false, timeout: 15_000, maxBuffer: 1024 * 1024, env: agyHostGitEnvironment() });
  return run.error || run.status !== 0 ? null : run.stdout;
}
/**
 * C66 WP-5 (S5 change B): the literal repository-relative path(s) of the RED evidence file a briefing declares for this dispatch, derived on the
 * host from the stored binding only (never from the child's return). The briefing names `evidence/<id>-red-evidence.txt`, or the same file under
 * `specs/<feature>/evidence/` when the package carries a spec; the binding keeps the dispatch id and, for an item delivery, the criterion's source
 * path, so both literals are returned and nothing else. Never a pattern.
 */
export function declaredRedEvidencePaths(binding) {
  const id = binding?.dispatchId;
  if (typeof id !== "string" || !/^[A-Za-z0-9._-]+$/u.test(id) || id === "." || id === "..") return [];
  const feature = /^specs\/([A-Za-z0-9._-]+)\//u.exec(binding.itemDelivery?.criterionLocator?.sourcePath ?? "")?.[1];
  return [`evidence/${id}-red-evidence.txt`, ...(feature === undefined || feature === "." || feature === ".." ? [] : [`specs/${feature}/evidence/${id}-red-evidence.txt`])];
}
/**
 * C72b F1: the paths of a sibling's recorded host commit that are NOT the sibling's own. Its own are its write scope (`allowedPaths`) and the literal RED evidence file(s) it declares
 * (`declaredRedEvidencePaths`), which the host commit carries beside the claimed paths (C72 W4-S3). Anything else, however it got into that commit, stays foreign. Order of `changedPaths` is kept.
 */
export function undeclaredObservedPaths(binding, changedPaths) {
  const declared = declaredRedEvidencePaths(binding);
  return changedPaths.filter((path) => !binding.allowedPaths.includes(path) && !declared.includes(path));
}
/**
 * C66 TK (toil T33): the closed list of Pipeline-owned TRANSIENT runtime files, matched by exact path. The enrollment-consent lock is created and removed
 * around a real write by whichever process (another session, another Goldfish) writes the consent marker; at one dispatch's stop it is another process's
 * file, not a foreign change. It is excluded only while it is the writer's own regular file holding exactly its descriptor, or already gone, and only
 * as an untracked file the child did not claim. Never a pattern: any other path, even one ending in .lock, stays a foreign path.
 */
const CAPABILITY_PROBE_PATH = /^\.pipeline-capability-[a-f0-9]{36}\.(?:tmp|renamed)$/u;
const CAPABILITY_PROBE_BODY = Buffer.from("capability-probe", "utf8");
function capabilityProbeIsTransient(root, relPath) {
  if (typeof relPath !== "string" || !CAPABILITY_PROBE_PATH.test(relPath)) return false;
  let raw;
  try {
    const file = resolve(root, relPath);
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > CAPABILITY_PROBE_BODY.length) return false;
    if (stat.size === 0) return true;
    raw = readFileSync(file);
  } catch (error) { return error?.code === "ENOENT"; }
  return raw.equals(CAPABILITY_PROBE_BODY);
}
function consentLockIsTransient(root) {
  let raw;
  try {
    const file = resolve(root, CONSENT_LOCK_GIT_PATH);
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size === 0 || stat.size > 4096) return false;
    raw = readFileSync(file, "utf8");
  } catch (error) { return error?.code === "ENOENT"; }
  try {
    const value = JSON.parse(raw);
    return value !== null && typeof value === "object" && !Array.isArray(value) && value.schema === CONSENT_LOCK_SCHEMA
      && Object.keys(value).sort().join("|") === "dev|ino|pid|root|schema";
  } catch { return false; }
}
/**
 * C68 D5 (R2/X5): the scope entries that OTHER running, registered Goldfish dispatches reserve. The reader is the commit guard's
 * (lib/running-goldfish-scope.mjs: a host-written pending state with no stop outcome, stop failure or dispatch record), never a claim of a child. A dispatch
 * whose scope holds every one of this host commit's own allowed paths is this dispatch itself, not a sibling.
 */
function siblingReservations(root, allowedPaths) {
  if (allowedPaths.length === 0) return [];
  return runningGoldfishDispatches({ root }).filter((entry) => !allowedPaths.every((path) => entry.scope.includes(path)))
    .map((entry) => ({ dispatchId: entry.dispatchId, scope: entry.scope, red: siblingRedEvidence(root, entry.dispatchId) }));
}
/**
 * C71 B2 (W6): the literal RED evidence path(s) of a live sibling, derived like our own (`declaredRedEvidencePaths`) from the sibling's registered binding, read from the same
 * private pending states the running-dispatch reader reads. The file is the sibling's capture, written outside its write scope; it belongs to the sibling's own host commit.
 * A binding that cannot be read or matched derives nothing, so the path stays a foreign path.
 */
function siblingRedEvidence(root, dispatchId) {
  try {
    const directory = join(resolveGitCommonDir(root), "agent-pipeline", "run", "native-goldfish-host-commit");
    for (const name of readdirSync(directory).sort()) {
      if (!/^pending-.+\.json$/u.test(name)) continue;
      const binding = JSON.parse(readFileSync(join(directory, name), "utf8"))?.binding;
      if (binding?.dispatchId === dispatchId) return declaredRedEvidencePaths(binding);
    }
  } catch { /* unreadable: nothing is derived */ }
  return [];
}
/**
 * C72 W4-S3 (item 1): root `evidence/` is git-ignored, so the Goldfish's own RED evidence file never appears in the untracked listing (`--exclude-standard`) and never rode into the host
 * commit. The ONE ignored path this dispatch may carry is the literal `evidence/<its id>-red-evidence.txt` (the shared `isOwnRedEvidencePath`), taken from the host-derived
 * `evidencePaths` of the stored binding, never from the child's return: returned only while it is an ignored, untracked, regular, non-linked file of bounded size. No glob, no other file.
 */
const ROOT_RED_EVIDENCE = /^evidence\/([A-Za-z0-9._-]+)-red-evidence\.txt$/u;
function ignoredOwnRedEvidence(root, evidencePaths) {
  const own = evidencePaths.find((path) => { const id = ROOT_RED_EVIDENCE.exec(path)?.[1]; return id !== undefined && isOwnRedEvidencePath(path, id); });
  if (own === undefined) return null;
  try {
    const file = resolve(root, own);
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_BASELINE_FILE_BYTES || realpathSync(file) !== file) return null;
  } catch { return null; }
  // The id charset holds no glob character, so the path is literal as it stands (`check-ignore` does not accept the literal-pathspecs magic).
  if (git(root, ["check-ignore", "-q", "--", own]) === null) return null;
  const tracked = git(root, ["--literal-pathspecs", "ls-files", "-z", "--", own]);
  return tracked === "" ? own : null;
}
function paths(output) { return output === null ? null : output.split("\0").filter(Boolean).sort(); }
function same(left, right) { return JSON.stringify([...left].sort()) === JSON.stringify([...right].sort()); }
function physicalRoot(root) {
  try {
    if (typeof root !== "string" || root.length === 0) return null;
    const absolute = resolve(root);
    const stat = lstatSync(absolute);
    return stat.isDirectory() && !stat.isSymbolicLink() && realpathSync(absolute) === absolute ? absolute : null;
  } catch { return null; }
}
/** Git prints forward slashes on Windows; compare after path normalization, case-insensitively on win32. */
function sameTopLevel(output, expected) {
  if (typeof output !== "string" || typeof expected !== "string") return false;
  const given = output.trim();
  if (given.length === 0) return false;
  const left = resolve(given);
  const right = resolve(expected);
  return process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
}
function resultExists(root, resultPath) {
  try { lstatSync(resolve(root, resultPath)); return true; }
  catch (error) { return error?.code !== "ENOENT"; }
}
function validBaselineUntracked(entries) {
  return entries.length <= MAX_BASELINE_UNTRACKED
    && entries.every((entry) => entry !== null && typeof entry === "object" && !Array.isArray(entry)
      && Object.keys(entry).sort().join(",") === "path,sha256"
      && normalizedPath(entry.path) && /^[a-f0-9]{64}$/u.test(entry.sha256))
    && new Set(entries.map((entry) => entry.path)).size === entries.length;
}
function untrackedDigests(root, untracked) {
  if (untracked.length > MAX_BASELINE_UNTRACKED) return null;
  const values = [];
  for (const path of untracked) {
    if (!normalizedPath(path)) return null;
    try {
      const file = resolve(root, path);
      const stat = lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_BASELINE_FILE_BYTES || realpathSync(file) !== file) return null;
      values.push({ path, sha256: createHash("sha256").update(readFileSync(file)).digest("hex") });
    } catch { return null; }
  }
  return values;
}

/** Capture immediately before the Agy launch. No stage or commit occurs. */
function captureHostCommitBaseline({ root, candidateCommit, resultPath, generatedPaths } = {}, concurrent = null) {
  const physical = physicalRoot(root);
  if (physical === null || !OID.test(candidateCommit ?? "") || !normalizedPath(resultPath)) return fail("AGY-HOST-BASELINE-INPUT");
  if (generatedPaths !== undefined && !validGeneratedPaths(generatedPaths)) return fail("AGY-HOST-BASELINE-INPUT");
  const generated = generatedPaths ?? [];
  // C67 TC2 (ADR-0124): a declared generated path is neither a dirty tracked change nor an untracked baseline file (the way a concurrent foreign path is not).
  // A staged change stays dirty: the host stages through the index, so tolerating one could let it ride into the commit.
  const outside = (path) => !concurrent?.foreignPaths.includes(path) && !declaredGenerated(path, generated);
  const head = git(physical, ["rev-parse", "--verify", "HEAD^{commit}"]);
  const topLevel = git(physical, ["rev-parse", "--show-toplevel"]);
  const conflicts = git(physical, ["ls-files", "-u", "-z"]);
  const staged = paths(git(physical, ["diff", "--cached", "--name-only", "-z"]));
  const tracked = paths(git(physical, ["diff", "--no-renames", "--name-only", "-z", "HEAD"]));
  const untracked = paths(git(physical, ["ls-files", "--others", "--exclude-standard", "-z"]));
  if (head === null || topLevel === null || conflicts === null || staged === null || tracked === null || untracked === null) return fail("AGY-HOST-BASELINE-GIT");
  if (!sameTopLevel(topLevel, physical) || head.trim() !== candidateCommit || conflicts.length !== 0 || staged.length !== 0 || tracked.some(outside)) {
    // D52 (2): name what is dirty, so the refusal carries its repair instead of only a code.
    const dirtyPaths = [...new Set([...staged, ...tracked.filter(outside)])].sort().slice(0, 20);
    return { ...fail("AGY-HOST-BASELINE-DIRTY"), headMatches: head.trim() === candidateCommit, dirtyPaths };
  }
  if (resultExists(physical, resultPath)) return fail("AGY-HOST-BASELINE-RESULT-COLLISION");
  const transientLock = untracked.includes(CONSENT_LOCK_GIT_PATH) && consentLockIsTransient(physical);
  const files = untrackedDigests(physical, untracked.filter(path=>outside(path) && !(transientLock && path === CONSENT_LOCK_GIT_PATH) && !capabilityProbeIsTransient(physical, path)));
  if (files === null) return fail("AGY-HOST-BASELINE-UNSAFE");
  return { ok: true, code: "AGY-HOST-BASELINE-CAPTURED", baseline: { schema: AGY_HOST_COMMIT_BASELINE_SCHEMA, root: physical, candidateCommit, resultPath, untracked: files, ...(generatedPaths === undefined ? {} : { generatedPaths: [...generatedPaths] }),
    // C68 D5 (R2/X5): the plain route opts in to the reserved scopes of running siblings; the item-governed route (`concurrent`) has its own foreign paths, and a baseline
    // without the flag keeps the strict comparison (the examiner of the concurrent suites, NGHS17, relies on it).
    ...(concurrent === null ? { siblingReservations: true } : {}) } };
}

export function captureAgyHostCommitBaseline(input={}){return captureHostCommitBaseline(input);}
export function captureSourceOwnedNativeHostCommitBaseline(input={}){
  const concurrent=inspectSourceOwnedNativeConcurrentAuthority(input.authority,{root:input.root});
  // Candidate 23 (PO tile 2026-11-09): the authority's plan already proved that base..HEAD is a disjoint advance, so the dirty check runs against HEAD and the baseline keeps the briefing's base.
  if(concurrent.baseCommit!==input.candidateCommit)return fail('NATIVE-HOST-BASELINE-HEAD');
  const captured=captureHostCommitBaseline({...input,candidateCommit:concurrent.parentCommit},concurrent);return captured.ok?{...captured,baseline:{...captured.baseline,candidateCommit:input.candidateCommit,schema:NATIVE_CONCURRENT_HOST_COMMIT_BASELINE_SCHEMA,nativeRef:concurrent.reference}}:captured;
}
const nativeConcurrentAdmissions=new WeakMap();
export function inspectSourceOwnedNativeConcurrentAdmission(admission){
  const plan=nativeConcurrentAdmissions.get(admission);if(!plan)throw Error('NATIVE-HOST-ADMISSION-UNOWNED');return plan;
}
export function assessSourceOwnedNativeHostCommit(input={}){
  const concurrent=inspectSourceOwnedNativeConcurrentAuthority(input.authority,{root:input.baseline?.root});
  if(input.baseline?.schema!==NATIVE_CONCURRENT_HOST_COMMIT_BASELINE_SCHEMA||Object.keys(input.baseline).sort().join(',')!==(input.baseline.generatedPaths===undefined?'candidateCommit,nativeRef,resultPath,root,schema,untracked':'candidateCommit,generatedPaths,nativeRef,resultPath,root,schema,untracked')||concurrent.baseCommit!==input.baseline.candidateCommit||input.baseline.nativeRef!==concurrent.reference)return fail('NATIVE-HOST-BASELINE-BINDING');
  const admission=assessHostCommit({...input,baseline:{...input.baseline,schema:AGY_HOST_COMMIT_BASELINE_SCHEMA,candidateCommit:concurrent.parentCommit}},concurrent);
  if(admission.ok)nativeConcurrentAdmissions.set(admission,concurrent);return admission;
}
/** No-commit observations must not be published after an unobserved child-side commit. */
export function observeAgyHostHead({ baseline } = {}) {
  if (baseline?.schema !== AGY_HOST_COMMIT_BASELINE_SCHEMA
    || physicalRoot(baseline.root) !== baseline.root
    || !OID.test(baseline.candidateCommit ?? "")) return fail("AGY-HOST-HEAD-INPUT");
  const head = git(baseline.root, ["rev-parse", "--verify", "HEAD^{commit}"]);
  const topLevel = git(baseline.root, ["rev-parse", "--show-toplevel"]);
  if (head === null || topLevel === null) return fail("AGY-HOST-HEAD-UNAVAILABLE");
  if (!sameTopLevel(topLevel, baseline.root) || head.trim() !== baseline.candidateCommit) {
    return fail("AGY-HOST-HEAD-DRIFT");
  }
  return { ok: true, code: "AGY-HOST-HEAD-UNCHANGED" };
}

/** Admit only the exact child-claimed diff and consent-bound paths. */
export function assessAgyHostCommit(input={}){return assessHostCommit(input);}
function assessHostCommit({ baseline, final, allowedPaths, evidencePaths = [] } = {}, concurrent=null) {
  if (baseline?.schema !== AGY_HOST_COMMIT_BASELINE_SCHEMA || physicalRoot(baseline.root) !== baseline.root
    || !OID.test(baseline.candidateCommit ?? "") || !normalizedPath(baseline.resultPath)
    || !Array.isArray(baseline.untracked) || !validBaselineUntracked(baseline.untracked) || !Array.isArray(final?.changedPaths)
    || !Array.isArray(evidencePaths) || evidencePaths.length > 2 || !evidencePaths.every(normalizedPath)
    || !Array.isArray(allowedPaths) || !final.changedPaths.every(normalizedPath)
    || !allowedPaths.every(normalizedPath) || new Set(final.changedPaths).size !== final.changedPaths.length
    || new Set(allowedPaths).size !== allowedPaths.length
    || (baseline.generatedPaths !== undefined && !validGeneratedPaths(baseline.generatedPaths))
    || (baseline.siblingReservations !== undefined && baseline.siblingReservations !== true)) return fail("AGY-HOST-COMMIT-INPUT");
  // C67 TC2 (ADR-0124): the baseline's declared generated paths are outside the comparison and never part of the admitted (staged, committed) set,
  // unless the path is also an allowed path.
  const generated = baseline.generatedPaths ?? [];
  const isGenerated = (path) => declaredGenerated(path, generated, allowedPaths);
  // C68 D5 (R2/X5): a path in the reserved scope of another running dispatch is that dispatch's, never this host commit's: it stays unstaged and uncommitted.
  // C71 B2 (W6): the same holds for the derived RED evidence file of a running sibling; the owner is named so the result and a refusal stay readable.
  const siblings = baseline.siblingReservations === true ? siblingReservations(baseline.root, allowedPaths) : [];
  const siblingOwner = (path) => reservationOwner(siblings, allowedPaths, path);
  const ownedBySibling = (path) => siblingOwner(path) !== undefined;
  const head = git(baseline.root, ["rev-parse", "--verify", "HEAD^{commit}"]);
  const topLevel = git(baseline.root, ["rev-parse", "--show-toplevel"]);
  const conflicts = git(baseline.root, ["ls-files", "-u", "-z"]);
  const staged = paths(git(baseline.root, ["diff", "--cached", "--name-only", "-z"]));
  const trackedAll = paths(git(baseline.root, ["diff", "--no-renames", "--name-only", "-z", "HEAD"]));
  const untrackedAll = paths(git(baseline.root, ["ls-files", "--others", "--exclude-standard", "-z"]));
  if (head === null || topLevel === null || conflicts === null || staged === null || trackedAll === null || untrackedAll === null) return fail("AGY-HOST-COMMIT-GIT");
  const tracked = trackedAll.filter((path) => !isGenerated(path));
  const untracked = untrackedAll.filter((path) => !isGenerated(path));
  // C18-1C: a sibling host commit may have moved HEAD. Tolerated only on the normal path, only when the baseline is an ancestor of HEAD
  // and nothing between them touches an allowed or claimed path. The admission then carries the HEAD it admitted against.
  const headMoved = head.trim() !== baseline.candidateCommit;
  const tolerated = headMoved && concurrent === null && sameTopLevel(topLevel, baseline.root) && conflicts.length === 0 && staged.length === 0
    && siblingMovedHeadIsDisjoint(baseline.root, baseline.candidateCommit, head.trim(), [...allowedPaths, ...final.changedPaths]);
  const admittedAgainst = tolerated ? head.trim() : baseline.candidateCommit;
  if (!sameTopLevel(topLevel, baseline.root) || (headMoved && !tolerated) || conflicts.length !== 0 || staged.length !== 0) {
    // AC-164: name which sub-condition fired (the admission decision itself is unchanged).
    const conditions = [!sameTopLevel(topLevel, baseline.root) ? "top-level-differs" : null, headMoved ? "head-moved" : null,
      conflicts.length !== 0 ? "unmerged-paths" : null, staged.length !== 0 ? "index-staged" : null].filter(Boolean);
    // C75 AM: the closed cause record (class, paths, sibling, HEAD pair), and whether the cause is transient; a field of the result, so the pinned `detail` stays as it was.
    const { drift, transient } = classifyDrift({ root: baseline.root, expected: baseline.candidateCommit, head: head.trim(), headMoved, topLevelOk: sameTopLevel(topLevel, baseline.root),
      unmerged: conflicts.split("\0").filter(Boolean).map((entry) => entry.split("\t")[1]), staged, watched: [...allowedPaths, ...final.changedPaths], allowedPaths,
      reservations: baseline.siblingReservations === true ? siblings : null });
    return { ...fail("AGY-HOST-COMMIT-DRIFT"), detail: { conditions, ...(staged.length !== 0 ? { stagedPaths: boundedPaths(staged) } : {}) }, drift, ...(transient ? { transient: true } : {}) };
  }
  // A re-dispatch inherits the untracked files of its stopped predecessor, so they are in the baseline. A child that claims such a path, inside its consent, owns it: it counts
  // as this child's change and leaves the preserved set. Any other baseline file stays preserved byte for byte.
  const reclaimed = baseline.untracked.map((entry) => entry.path).filter((path) => final.changedPaths.includes(path) && allowedPaths.includes(path));
  // C66 WP-5: the dispatch's declared RED evidence file, when the child leaves it unclaimed, is outside the comparison (a re-dispatch may rewrite its
  // predecessor's copy). It is never staged or committed: only the literal declared path, only as an untracked file, never when claimed.
  // C66 TK: the same for the transient consent lock (gone, or the writer's own descriptor), judged once for this assessment.
  const lockTransient = consentLockIsTransient(baseline.root);
  const unclaimedEvidence = (path) => (evidencePaths.includes(path) || (path === CONSENT_LOCK_GIT_PATH && lockTransient) || (!tracked.includes(path) && capabilityProbeIsTransient(baseline.root, path))) && !final.changedPaths.includes(path);
  const kept = baseline.untracked.filter((entry) => !reclaimed.includes(entry.path) && !unclaimedEvidence(entry.path) && !ownedBySibling(entry.path));
  const preserved = untrackedDigests(baseline.root, kept.map((entry) => entry.path));
  if (preserved === null || !same(preserved.map((entry) => `${entry.path}:${entry.sha256}`), kept.map((entry) => `${entry.path}:${entry.sha256}`))) return fail("AGY-HOST-COMMIT-BASELINE-CHANGED");
  const newUntracked = untracked.filter((path) => (reclaimed.includes(path) || !baseline.untracked.some((entry) => entry.path === path)) && path !== baseline.resultPath && !unclaimedEvidence(path));
  // C72 W4-S3: the ignored own RED evidence file. Claimed (and then consent-bound like any claim) or not, it is staged with `add -f`; unclaimed it joins the admitted set only after the consent check.
  const ignoredOwn = ignoredOwnRedEvidence(baseline.root, evidencePaths);
  const claimedIgnored = ignoredOwn !== null && final.changedPaths.includes(ignoredOwn);
  const actual = [...new Set([...tracked, ...newUntracked, ...(claimedIgnored ? [ignoredOwn] : [])])].filter(path=>!concurrent?.foreignPaths.includes(path)&&!ownedBySibling(path)).sort();
  // C71 B2: what this host commit left alone because a running sibling owns it (never staged, never committed), each with its owner.
  const left = [...new Set([...tracked, ...untracked])].filter(ownedBySibling).sort().map((path) => ({ path, dispatchId: siblingOwner(path) }));
  const leftShown = left.filter((entry) => normalizedPath(entry.path)).slice(0, 5);
  const leftDetail = leftShown.length === 0 ? {} : { siblingOwnedPaths: leftShown.map((entry) => entry.path), siblingOwners: leftShown.map((entry) => entry.dispatchId) };
  if (!same(actual, final.changedPaths)) {
    // pipeline.owned-gitignore-without-evidence-breaks-every-item-governed-host-commit: when the claim is exactly the actual change
    // minus unignored Pipeline working files, say so; any other mismatch keeps its code.
    const unignored = actual.filter((path) => newUntracked.includes(path) && PIPELINE_WORKING_PATH.test(path) && !final.changedPaths.includes(path));
    if (unignored.length > 0 && same(actual.filter((path) => !unignored.includes(path)), final.changedPaths)) {
      return { ...fail("AGY-HOST-COMMIT-PIPELINE-PATH-UNIGNORED"), pipelinePaths: unignored.slice(0, 20) };
    }
    const extra = actual.filter((path) => !final.changedPaths.includes(path));
    const missing = final.changedPaths.filter((path) => !actual.includes(path)).sort();
    return { ...fail("AGY-HOST-COMMIT-PATH-MISMATCH"), detail: { extraPaths: boundedPaths(extra), missingPaths: boundedPaths(missing),
      extraCount: extra.length, missingCount: missing.length, ...leftDetail } };
  }
  const noOpReturn = final.noOp === true && final.changedPaths.length === 0 && actual.length === 0 && ignoredOwn === null;
  if ((!noOpReturn && actual.length === 0) || !actual.every((path) => allowedPaths.includes(path))) {
    return { ...fail("AGY-HOST-COMMIT-CONSENT-PATH"), detail: { outsideAllowed: boundedPaths(actual.filter((path) => !allowedPaths.includes(path))), ...leftDetail } };
  }
  if (noOpReturn) {
    return { ok: true, code: "AGY-HOST-COMMIT-NO-OP", noOp: true, root: baseline.root, candidateCommit: admittedAgainst, paths: [], admittedBlobs: [], ...(left.length > 0 ? { siblingOwnedPaths: left.slice(0, 20) } : {}), ...(tolerated ? { headMoved: true, baselineCommit: baseline.candidateCommit } : {}) };
  }
  const admittedPaths = ignoredOwn === null ? actual : [...new Set([...actual, ignoredOwn])].sort();
  const admittedBlobs = [];
  for (const path of admittedPaths) {
    try {
      const stat = lstatSync(resolve(baseline.root, path));
      if (stat.isSymbolicLink() || !stat.isFile()) return fail("AGY-HOST-COMMIT-PATH-UNSAFE");
      // Match Git's clean-filtered blob, not raw file bytes: the later index
      // comparison must work for repositories with declared text filters.
      const oid = git(baseline.root, ["hash-object", `--path=${path}`, "--", path])?.trim();
      if (!OID.test(oid ?? "")) return fail("AGY-HOST-COMMIT-CONTENT-UNAVAILABLE");
      admittedBlobs.push({ path, oid });
    } catch (error) {
      if (error?.code !== "ENOENT") return fail("AGY-HOST-COMMIT-PATH-UNSAFE");
      admittedBlobs.push({ path, oid: null });
    }
  }
  return { ok: true, code: "AGY-HOST-COMMIT-ADMITTED", root: baseline.root, candidateCommit: admittedAgainst, paths: admittedPaths, admittedBlobs, ...(ignoredOwn === null ? {} : { ignoredPaths: [ignoredOwn] }), ...(left.length > 0 ? { siblingOwnedPaths: left.slice(0, 20) } : {}), ...(tolerated ? { headMoved: true, baselineCommit: baseline.candidateCommit } : {}) };
}
/** True only when `from` is an ancestor of `head` and no path changed between them equals one of `watched`. Any git failure is false. */
function siblingMovedHeadIsDisjoint(root, from, head, watched) {
  const changed = advancedPaths(root, from, head);
  return changed !== null && changed.every((path) => !watched.includes(path));
}
/** The paths changed between `from` and `head`, or null when `from` is not an ancestor of `head` or git failed. */
function advancedPaths(root, from, head) {
  if (!OID.test(head)) return null;
  const ancestor = spawnSync("git", ["-C", root, "merge-base", "--is-ancestor", from, head], { encoding: "utf8", shell: false, timeout: 15_000, env: agyHostGitEnvironment() });
  if (ancestor.error || ancestor.status !== 0) return null;
  return paths(git(root, ["diff", "--no-renames", "--name-only", "-z", from, head]));
}

// C75 AM (PO tile 2026-12-03, Claude 070_15 V7): a host commit that does not land says WHY. The cause is one closed record (a field of the failed result, written into the stop-failure record
// and read by goldfish-host-commit-recover.mjs plan): a class, at most 20 repository-relative paths, the sibling dispatch id when a sibling owns the foreign paths or the moved HEAD, the HEAD
// expected and observed, and the attempt count. Two causes are transient and retried briefly (an index.lock, staged paths of a running sibling whose own commit is in flight); no other is.
export const HOST_COMMIT_DRIFT_CAUSES = Object.freeze(["index-locked", "index-staged-foreign", "head-moved-overlapping", "head-moved-disjoint-but-refused", "worktree-foreign-change", "unknown"]);
export function sanitizeHostCommitDrift(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value) || !HOST_COMMIT_DRIFT_CAUSES.includes(value.cause)) return null;
  return { cause: value.cause, paths: Array.isArray(value.paths) ? value.paths.filter(normalizedPath).slice(0, 20) : [],
    ...(typeof value.sibling === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(value.sibling) ? { sibling: value.sibling } : {}),
    ...(OID.test(value.headExpected ?? "") ? { headExpected: value.headExpected } : {}), ...(OID.test(value.headObserved ?? "") ? { headObserved: value.headObserved } : {}),
    attempts: Number.isSafeInteger(value.attempts) && value.attempts >= 1 && value.attempts <= 16 ? value.attempts : 1 };
}
/** The running sibling that owns `path` (its reserved scope or its RED evidence file); a path of this dispatch's own scope is never a sibling's. */
function reservationOwner(reservations, allowedPaths, path) {
  return allowedPaths.includes(path) ? undefined : reservations.find((entry) => entry.red.includes(path) || entry.scope.some((scope) => scopesTouch(scope, path)))?.dispatchId;
}
/** Is an index.lock present in this checkout's git directory right now? (An unreadable answer is "no": the lock is never assumed.) */
function indexLockPresent(root) {
  const lock = git(root, ["rev-parse", "--path-format=absolute", "--git-path", "index.lock"])?.trim();
  if (!lock) return false;
  try { lstatSync(lock); return true; } catch { return false; }
}
/** The sibling dispatch whose registered pending state reserves any of `changed` (read raw: a sibling that has already stopped, and moved HEAD, is no longer "running"). */
function pendingSiblingOf(root, changed, allowedPaths) {
  try {
    const directory = join(resolveGitCommonDir(root), "agent-pipeline", "run", "native-goldfish-host-commit");
    for (const name of readdirSync(directory).sort()) {
      if (!/^pending-.+\.json$/u.test(name)) continue;
      const binding = JSON.parse(readFileSync(join(directory, name), "utf8"))?.binding;
      const scope = [...(Array.isArray(binding?.allowedPaths) ? binding.allowedPaths : []), ...(Array.isArray(binding?.itemDelivery?.checks) ? binding.itemDelivery.checks.map((check) => check?.path) : [])].filter((entry) => typeof entry === "string");
      if (typeof binding?.dispatchId !== "string" || allowedPaths.every((path) => scope.includes(path))) continue;
      if (changed.some((path) => scope.some((entry) => scopesTouch(entry, path)))) return binding.dispatchId;
    }
  } catch { /* unreadable: no sibling is named */ }
  return undefined;
}
/** The sibling dispatch named by the `Dispatch: <id> (goldfish)` trailer of a commit that touched `changed` between `from` and `head` (a sibling whose pending state is already consumed). */
function trailerSiblingOf(root, from, head, changed) {
  return /^Dispatch: ([A-Za-z0-9][A-Za-z0-9._-]{0,127}) \(goldfish\)\s*$/mu.exec(git(root, ["--literal-pathspecs", "log", "--format=%B", `${from}..${head}`, "--", ...changed]) ?? "")?.[1];
}
/** Which of the six classes fired, and whether it is transient. Never throws: a classification that cannot be made is `unknown` and not retried. */
function classifyDrift(context) {
  const { root, expected, head, headMoved, topLevelOk, unmerged, staged, watched, allowedPaths } = context;
  const record = (cause, list, sibling) => ({ drift: sanitizeHostCommitDrift({ cause, paths: list, sibling, headExpected: expected, headObserved: head, attempts: 1 }), transient: false });
  try {
    // A non-retryable cause wins: HEAD facts are judged first, independently of what is staged.
    let changed = [];
    if (headMoved) {
      changed = advancedPaths(root, expected, head);
      if (changed === null) return record("unknown", []); // history rewritten, or git could not say
      const overlap = changed.filter((path) => watched.includes(path));
      if (overlap.length > 0) return record("head-moved-overlapping", overlap, pendingSiblingOf(root, overlap, allowedPaths) ?? trailerSiblingOf(root, expected, head, overlap));
    }
    if (!topLevelOk) return record("unknown", []);
    if (unmerged.length > 0) return record("worktree-foreign-change", unmerged);
    const reservations = context.reservations ?? siblingReservations(root, allowedPaths);
    const owners = staged.map((path) => reservationOwner(reservations, allowedPaths, path));
    const sibling = owners.find((owner) => owner !== undefined);
    if (indexLockPresent(root)) return { ...record("index-locked", staged, sibling), transient: true };
    if (staged.some((path) => !allowedPaths.includes(path))) return { ...record("index-staged-foreign", staged, sibling), transient: owners.every((owner) => owner !== undefined) };
    return headMoved ? record("head-moved-disjoint-but-refused", changed) : record("unknown", staged);
  } catch { return record("unknown", []); }
}

const RETRY_ATTEMPTS = 3, RETRY_TOTAL_MS = 5_000, RETRY_BASE_MS = 250;
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** A failed add (git could not take the index) while an index.lock is present: nothing was staged, so it is the same transient cause the admission names. */
function stageLockDrift(result, root, headExpected) {
  if (!/HOST-COMMIT-STAGE-FAILED$/u.test(result?.code ?? "") || !indexLockPresent(root)) return null;
  return sanitizeHostCommitDrift({ cause: "index-locked", paths: [], headExpected, headObserved: git(root, ["rev-parse", "--verify", "HEAD^{commit}"])?.trim(), attempts: 1 });
}
/**
 * C75 AM: runs `run` (a fresh admission, or the whole commit call: it re-admits before it stages anything) up to 3 times, a jittered 250 ms x 2^n wait between attempts, only while the previous
 * failure is transient. The total wait stays within 5 s and within `remainingMs()` (what the stop's own deadline leaves; null = unbounded). A lock is never removed and nothing else is retried.
 * The failure that is returned carries `drift` with the attempt count of the run that ended it. `sleep` and `random` are injectable.
 */
export function retryTransientHostCommit(run, { root, headExpected, remainingMs = () => null, sleep = pause, random = Math.random, attempts = RETRY_ATTEMPTS, totalMs = RETRY_TOTAL_MS } = {}) {
  let waited = 0;
  for (let attempt = 1; ; attempt += 1) {
    // A held index.lock is another process's staging window: no attempt is made while it is present (an add or a commit would fail on it, or a Windows retry would fight it).
    const locked = indexLockPresent(root);
    const result = locked ? { ...fail("AGY-HOST-COMMIT-DRIFT"), detail: { conditions: ["index-locked"] }, transient: true,
      drift: sanitizeHostCommitDrift({ cause: "index-locked", paths: [], headExpected, headObserved: git(root, ["rev-parse", "--verify", "HEAD^{commit}"])?.trim(), attempts: 1 }) } : run(attempt);
    if (result?.ok) return result;
    const onStage = result?.drift === undefined ? stageLockDrift(result, root, headExpected) : null;
    const drift = result?.drift ?? onStage;
    const outcome = drift ? { ...result, drift: { ...drift, attempts: attempt } } : result;
    if (!(result?.transient === true || onStage !== null) || attempt >= attempts) return outcome;
    const wait = Math.round(RETRY_BASE_MS * 2 ** (attempt - 1) * (0.5 + Math.min(Math.max(Number(random()) || 0, 0), 0.999999)));
    const left = remainingMs();
    if (waited + wait > totalMs || (left !== null && wait > left)) return outcome;
    sleep(wait);
    waited += wait;
  }
}
