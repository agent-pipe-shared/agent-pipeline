// SPDX-License-Identifier: SUL-1.0
// Static embedded helper block for renderImpl() of pre-commit-hook-install-core.mjs (Candidate 34 pure extraction).
export const PRE_COMMIT_HOOK_IMPL_STATIC_HELPERS = `function git(args, cwd) {
  return spawnSync("git", args, { cwd, encoding: "utf8", timeout: 15000 });
}

function resolveProjectRoot() {
  const result = git(["rev-parse", "--show-toplevel"], process.cwd());
  return result.status === 0 && result.stdout?.trim() ? result.stdout.trim() : null;
}

function resolveGitCommonDir() {
  const result = git(["rev-parse", "--path-format=absolute", "--git-common-dir"], process.cwd());
  return result.status === 0 && result.stdout?.trim() ? result.stdout.trim() : null;
}

/** Every repo-relative path the staged index differs on from its comparison point --
 * \`HEAD\` normally, the well-known empty-tree sha for a repository's very first commit (the
 * same fallback git's own sample pre-commit hook uses). \`-z\` keeps this NUL-safe for any
 * filename. Returns \`null\` (never []) when the diff itself could not be enumerated, so the
 * caller can tell "nothing staged" apart from "cannot tell" and fail closed on the latter. */
export function stagedPaths(projectRoot) {
  const head = git(["rev-parse", "--verify", "-q", "HEAD"], projectRoot);
  const against = head.status === 0 ? "HEAD" : EMPTY_TREE_SHA;
  const result = git(["diff", "--cached", "--name-only", "-z", against], projectRoot);
  if (result.status !== 0) return null;
  const raw = result.stdout ?? "";
  return raw.length === 0 ? [] : raw.split("\\0").filter((entry) => entry.length > 0);
}

/** First-appearance exemption (PO decision, 2026-08-29, backlog/items/
 * 2026-08-29-a-node-script-defeats-every-file-protection-guard.md, candidate (b)): a
 * protected path's VERY FIRST appearance in this repository's git history is exempt from
 * this hook's block, because onboarding's own scaffold-authoring step writes
 * gate-strength-protected files directly to disk via trusted, privileged code, and the
 * first real commit that captures that scaffold is otherwise indistinguishable, from this
 * hook's point of view, from an untrusted bypass writing the same path. A LATER re-write of
 * content that some PRIOR commit already tracked at that exact path is NOT exempt -- that is
 * exactly the item's own reported repro shape (an already-committed \`project/pipeline.json\`
 * being bypass-written) and must stay blocked.
 *
 * Returns \`true\` (already tracked -- NOT exempt) whenever the answer cannot be established
 * with confidence, matching this hook's own fail-closed doctrine: an unborn HEAD (no commit
 * exists yet in this repository) is the one case that can be established as "never tracked"
 * with certainty, so it alone returns \`false\`. \`git log -- <path>\` (default, HEAD-reachable
 * history; never \`--all\`, which would also credit an unrelated branch's history) reports
 * every commit that ever added, modified, or removed content at \`relPath\` -- so a path that
 * was tracked and later deleted still counts as "already tracked", never re-exempted merely
 * because it is currently absent. */
export function pathAlreadyTrackedInHistory(projectRoot, relPath) {
  const head = git(["rev-parse", "--verify", "-q", "HEAD"], projectRoot);
  if (head.status !== 0) return false; // unborn HEAD: no commit exists yet -- nothing can be already tracked
  const result = git(["log", "--format=%H", "-1", "--", relPath], projectRoot);
  if (result.status !== 0) return true; // cannot tell -- fail closed toward "already tracked" (still blocked)
  return (result.stdout ?? "").trim().length > 0;
}

/**
 * TRUST-ANCHOR BOOTSTRAP EXEMPTION (PO decision, 2026-08-30, Option A, backlog/items/
 * 2026-08-29-trust-anchor-bootstrap-confirmed-still-circular-live.md): a second, narrower
 * exemption for the ONE circularity a genuinely fresh signature-mode project hits on its
 * very first trust-anchor bootstrap. Onboarding's own scaffold commit seeds
 * \`project/critical-human-proof.json\` with NO trust anchor (exempt above, first-appearance).
 * A signing key is only ever created AFTERWARD, by a human running \`po-human-approval.mjs
 * setup\` -- never by this hook's own first-appearance exemption, since the file is already
 * tracked by then. Adding that key's anchor is therefore an ordinary "already tracked"
 * rewrite this hook would otherwise block, with no route through except the
 * human-operator-only \`--no-verify\` escape this hook's own message names.
 *
 * Deliberately narrow: fires ONLY for \`project/critical-human-proof.json\`, ONLY for a
 * v1/v2/v3(no anchor) -> v3(exactly one anchor) transition, with \`requiredKinds\`/
 * \`waivedKinds\` unchanged in SEMANTIC content (order-insensitive; v1's absent \`waivedKinds\`
 * treated as equivalent to v2/v3's explicit empty array -- the only shape onboarding's own
 * \`freshCriticalHumanProofPolicyBytes\` ever seeds). Any parse failure, unexpected top-level
 * key, duplicate entry, or other ambiguity fails CLOSED (not exempt -- stays blocked),
 * matching \`pathAlreadyTrackedInHistory\`'s own doctrine above. Deliberately NOT a
 * re-implementation of critical-human-proof-policy.mjs's full schema validation -- this
 * hook's only job is to gate whether this one write may cross the commit boundary.
 */
const CRITICAL_HUMAN_PROOF_POLICY_PATH = "project/critical-human-proof.json";
const CRITICAL_HUMAN_PROOF_POLICY_V1 = "pipeline.critical-human-proof-policy.v1";
const CRITICAL_HUMAN_PROOF_POLICY_V2 = "pipeline.critical-human-proof-policy.v2";
const CRITICAL_HUMAN_PROOF_POLICY_V3 = "pipeline.critical-human-proof-policy.v3";

function trustAnchorEntryShapeOk(entry) {
  return entry !== null && typeof entry === "object" && !Array.isArray(entry)
    && typeof entry.keyReference === "string" && entry.keyReference.length > 0
    && typeof entry.publicKeySha256 === "string" && entry.publicKeySha256.length > 0;
}

/** Minimal, self-contained parse of the ONE shape this exemption cares about. Returns
 * \`null\` (cannot establish with confidence) on any unexpected field, duplicate entry, or
 * malformed shape -- the caller then treats the whole exemption as not applicable, never
 * as "assume the best". */
function readTrustAnchorBootstrapShape(parsed) {
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const schemaVersion = parsed.schema;
  if (schemaVersion !== CRITICAL_HUMAN_PROOF_POLICY_V1
    && schemaVersion !== CRITICAL_HUMAN_PROOF_POLICY_V2
    && schemaVersion !== CRITICAL_HUMAN_PROOF_POLICY_V3) return null;
  if (!Array.isArray(parsed.requiredKinds) || parsed.requiredKinds.some((kind) => typeof kind !== "string")) return null;
  const requiredKinds = new Set(parsed.requiredKinds);
  if (requiredKinds.size !== parsed.requiredKinds.length) return null; // duplicate -- ambiguous, fail closed

  const isV1 = schemaVersion === CRITICAL_HUMAN_PROOF_POLICY_V1;
  let waivedKindsRaw = [];
  if (Object.hasOwn(parsed, "waivedKinds")) {
    if (isV1 || !Array.isArray(parsed.waivedKinds)) return null; // v1 never carries waivedKinds
    waivedKindsRaw = parsed.waivedKinds;
  }
  const waiverKeys = [];
  for (const entry of waivedKindsRaw) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return null;
    if (typeof entry.kind !== "string" || typeof entry.reason !== "string") return null;
    waiverKeys.push(JSON.stringify([entry.kind, entry.reason]));
  }
  const waivedKindsSet = new Set(waiverKeys);
  if (waivedKindsSet.size !== waiverKeys.length) return null; // duplicate waiver -- ambiguous, fail closed

  let anchorCount;
  if (schemaVersion === CRITICAL_HUMAN_PROOF_POLICY_V3) {
    if (Object.hasOwn(parsed, "trustAnchor")) return null; // v3 never carries the singular field
    if (Object.hasOwn(parsed, "trustAnchors")) {
      if (!Array.isArray(parsed.trustAnchors) || parsed.trustAnchors.some((entry) => !trustAnchorEntryShapeOk(entry))) return null;
      anchorCount = parsed.trustAnchors.length;
    } else {
      anchorCount = 0;
    }
  } else {
    if (Object.hasOwn(parsed, "trustAnchors")) return null; // v1/v2 never carry the plural field
    if (Object.hasOwn(parsed, "trustAnchor")) {
      const anchor = parsed.trustAnchor;
      if (anchor === null) anchorCount = 0;
      else if (trustAnchorEntryShapeOk(anchor)) anchorCount = 1;
      else return null;
    } else {
      anchorCount = 0;
    }
  }

  return { schemaVersion, requiredKinds, waivedKindsSet, anchorCount };
}

function sameKindSet(left, right) {
  if (left.size !== right.size) return false;
  for (const value of left) if (!right.has(value)) return false;
  return true;
}

/** \`true\` ONLY for the exact anchor-only v1/v2/v3(no-anchor) -> v3(exactly-one-anchor)
 * upgrade of \`project/critical-human-proof.json\` -- see this section's own header comment
 * for the full narrow-shape contract. Reads the last-committed content via \`git show
 * HEAD:<path>\` and the staged (index) content via \`git show :<path>\`, the same \`git()\`
 * helper every other check in this hook already uses. Any git or parse failure fails
 * CLOSED (returns \`false\` -- not exempt, stays blocked). */
function isTrustAnchorBootstrapUpgrade(projectRoot, relPath) {
  if (relPath !== CRITICAL_HUMAN_PROOF_POLICY_PATH) return false;
  const headShow = git(["show", "HEAD:" + relPath], projectRoot);
  if (headShow.status !== 0) return false; // no committed version at this exact path -- cannot establish, fail closed
  let headParsed;
  try { headParsed = JSON.parse(headShow.stdout); } catch { return false; }
  const headShape = readTrustAnchorBootstrapShape(headParsed);
  if (!headShape || headShape.anchorCount !== 0) return false; // HEAD must carry NO trust anchor

  const stagedShow = git(["show", ":" + relPath], projectRoot);
  if (stagedShow.status !== 0) return false;
  let stagedParsed;
  try { stagedParsed = JSON.parse(stagedShow.stdout); } catch { return false; }
  const stagedShape = readTrustAnchorBootstrapShape(stagedParsed);
  if (!stagedShape || stagedShape.schemaVersion !== CRITICAL_HUMAN_PROOF_POLICY_V3 || stagedShape.anchorCount !== 1) return false; // staged must be v3 with EXACTLY one anchor

  if (!sameKindSet(headShape.requiredKinds, stagedShape.requiredKinds)) return false;
  if (!sameKindSet(headShape.waivedKindsSet, stagedShape.waivedKindsSet)) return false;

  return true;
}

// DESIGN-TO-IMPLEMENTATION VERIFY TRANSITION (NVA-B8.3, greenfield evidence
// 2026-09-13): pipeline-state.mjs set-phase --phase implementation
// --verify-command <command> is the one runtime-authorized writer for a
// project's verify contract.  It atomically changes both calibration twins and
// the tracked lifecycle state.  The generic commit backstop used to reject that
// exact result because it knew only human-override capabilities, creating a
// second, unnecessary signing ceremony after the writer had already been
// admitted by the lifecycle guard.
//
// This is deliberately NOT a general GS-10 exception and it does not trust a
// mutable marker.  It derives the only admissible staged semantic delta from
// HEAD and the index at the commit boundary: every existing calibration twin
// must change ONLY verify, from baseline-only to one identical non-blank
// command, while the tracked state must be the exact design -> implementation
// transition the sanctioned writer emits.  Parse/read ambiguity, a missing
// twin, a changed unrelated key, a pre-existing configured command, or any
// extra protected-path rewrite all fail closed and remain subject to the normal
// capability check.
// Kept equal to CALIBRATION_PATHS of lib/project-authority-read.mjs (same values, same order) by a pin in
// pre-commit-hook-install.test.mjs; this synchronous hook code does not import the shared list at hook time.
const VERIFY_CALIBRATION_PATHS = Object.freeze([
  "project/pipeline.json",
  ".claude/pipeline.json",
]);
const VERIFY_TRANSITION_STATE_PATH = "project/pipeline-state.json";
const UNCONFIGURED_VERIFY_MARKER = "the verify contract of this project is not configured";

function plainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function sameJsonValue(left, right) {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right)
      && left.length === right.length
      && left.every((entry, index) => sameJsonValue(entry, right[index]));
  }
  if (!plainObject(left) || !plainObject(right)) return false;
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return leftKeys.length === rightKeys.length
    && leftKeys.every((key, index) => key === rightKeys[index] && sameJsonValue(left[key], right[key]));
}

function jsonAt(projectRoot, revSpec) {
  const shown = git(["show", revSpec], projectRoot);
  if (shown.status !== 0) return null;
  try {
    const parsed = JSON.parse(shown.stdout);
    return plainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function classifyVerifyContract(command) {
  if (typeof command !== "string" || command.trim() === "") return "baseline-only";
  return command.includes(UNCONFIGURED_VERIFY_MARKER) ? "baseline-only" : "configured";
}

function sameExceptVerify(before, after) {
  const left = { ...before };
  const right = { ...after };
  delete left.verify;
  delete right.verify;
  return sameJsonValue(left, right);
}

function exactImplementationStateTransition(before, after) {
  if (!plainObject(before) || !plainObject(after)
    || !plainObject(before.activeFeature) || !plainObject(after.activeFeature)
    || !plainObject(before.planSubmission) || !plainObject(before.planApproval)
    || before.planApproved !== true
    || typeof before.activeFeature.id !== "string" || before.activeFeature.id.trim() === ""
    || typeof before.activeFeature.planPath !== "string" || before.activeFeature.planPath.trim() === ""
    || typeof before.planSubmission.submissionSha256 !== "string" || before.planSubmission.submissionSha256.trim() === ""
    || before.planApproval.submissionSha256 !== before.planSubmission.submissionSha256
    || before.activeFeature.phase !== "design" || after.activeFeature.phase !== "implementation"
    || typeof after.updatedAt !== "string" || after.updatedAt.trim() === "") return false;
  const beforeHistory = Object.hasOwn(before.activeFeature, "phaseHistory") ? before.activeFeature.phaseHistory : [];
  const afterHistory = after.activeFeature.phaseHistory;
  if (!Array.isArray(beforeHistory) || !Array.isArray(afterHistory)
    || afterHistory.length !== beforeHistory.length + 1
    || !beforeHistory.every((entry, index) => sameJsonValue(entry, afterHistory[index]))) return false;
  const appended = afterHistory.at(-1);
  if (!plainObject(appended) || appended.phase !== "implementation"
    || typeof appended.at !== "string" || appended.at.trim() === "") return false;
  const left = { ...before };
  const right = { ...after };
  delete left.updatedAt;
  delete right.updatedAt;
  left.activeFeature = { ...left.activeFeature };
  right.activeFeature = { ...right.activeFeature };
  delete left.activeFeature.phase;
  delete right.activeFeature.phase;
  delete left.activeFeature.phaseHistory;
  delete right.activeFeature.phaseHistory;
  return sameJsonValue(left, right);
}

// The late configure-verify route never rewrites lifecycle state. Its
// commit-bound exception therefore accepts only a prior, already-established
// implementation state -- not a hand-written state change staged beside the
// calibration twins. The committed state remains the authority here.
function establishedImplementationState(state) {
  if (typeof derivePlanLifecycle !== "function" || typeof isLateVerifyRecoveryLifecycle !== "function") return false;
  try {
    return isLateVerifyRecoveryLifecycle(derivePlanLifecycle(state));
  } catch {
    return false;
  }
}

/** Returns the exact calibration paths exempted by the sanctioned writer's
 * complete three-file transaction, or an empty set for every other diff.
 *
 * The WHOLE staged set is judged, not only its protected delta: the same
 * exact-set rule sanctionedLateVerifyRecoveryPaths enforces (AC-140), here with
 * the lifecycle State as the one additional admitted path. The writer stages
 * the calibration twins plus the State and nothing else, so a file that no
 * protection rule names, staged beside them, would otherwise ride along in a
 * commit whose twins were exempted for that exact transaction. It withholds the
 * exemption instead, and the ordinary refusal stands. */
function sanctionedVerifyTransitionPaths(projectRoot, paths) {
  if (!paths.every((path) => VERIFY_CALIBRATION_PATHS.includes(path) || path === VERIFY_TRANSITION_STATE_PATH)) return new Set();
  const stagedCalibrations = paths.filter((path) => VERIFY_CALIBRATION_PATHS.includes(path));
  if (stagedCalibrations.length === 0 || !paths.includes(VERIFY_TRANSITION_STATE_PATH)) return new Set();
  const expected = [];
  const commands = [];
  for (const path of VERIFY_CALIBRATION_PATHS) {
    const before = jsonAt(projectRoot, "HEAD:" + path);
    if (before === null) continue;
    const after = jsonAt(projectRoot, ":" + path);
    if (after === null || !sameExceptVerify(before, after)
      || classifyVerifyContract(before.verify) !== "baseline-only"
      || classifyVerifyContract(after.verify) !== "configured") return new Set();
    expected.push(path);
    commands.push(after.verify);
  }
  if (expected.length === 0 || stagedCalibrations.length !== expected.length
    || !expected.every((path) => stagedCalibrations.includes(path))
    || !commands.every((command) => command === commands[0])) return new Set();
  const stateBefore = jsonAt(projectRoot, "HEAD:" + VERIFY_TRANSITION_STATE_PATH);
  const stateAfter = jsonAt(projectRoot, ":" + VERIFY_TRANSITION_STATE_PATH);
  if (!exactImplementationStateTransition(stateBefore, stateAfter)) return new Set();
  return new Set(expected);
}

/**
 * The separately typed late recovery is narrower than the design transition:
 * its complete protected delta is exactly the two calibration twins and no
 * lifecycle state file. Both twins must move from an identical baseline-only
 * value to one identical real command, while HEAD already proves an established
 * implementing lifecycle. Any malformed/missing twin, calibration drift,
 * staged state rewrite or extra protected rewrite stays on the ordinary
 * capability path and is refused there.
 *
 * The WHOLE staged set is judged, not only its protected delta: the same
 * exact-set rule the untracked-State route enforces (CVCT-STAGED-SET, every
 * staged path is a calibration twin). A file that no protection rule names,
 * staged beside the twins, would otherwise ride along in a commit whose twins
 * were exempted for a twins-only recovery, so it withholds the exemption.
 */
function sanctionedLateVerifyRecoveryPaths(projectRoot, paths) {
  if (paths.includes(VERIFY_TRANSITION_STATE_PATH)) return new Set();
  if (!paths.every((path) => VERIFY_CALIBRATION_PATHS.includes(path))) return new Set();
  const stagedCalibrations = paths.filter((path) => VERIFY_CALIBRATION_PATHS.includes(path));
  if (stagedCalibrations.length !== VERIFY_CALIBRATION_PATHS.length
    || !VERIFY_CALIBRATION_PATHS.every((path) => stagedCalibrations.includes(path))) return new Set();
  const before = [];
  const after = [];
  for (const path of VERIFY_CALIBRATION_PATHS) {
    const head = jsonAt(projectRoot, "HEAD:" + path);
    const staged = jsonAt(projectRoot, ":" + path);
    if (head === null || staged === null
      || !sameExceptVerify(head, staged)
      || classifyVerifyContract(head.verify) !== "baseline-only"
      || classifyVerifyContract(staged.verify) !== "configured") return new Set();
    before.push(head);
    after.push(staged);
  }
  if (!sameJsonValue(before[0], before[1])
    || !sameJsonValue(after[0], after[1])
    || after[0].verify !== after[1].verify) return new Set();
  const state = jsonAt(projectRoot, "HEAD:" + VERIFY_TRANSITION_STATE_PATH);
  return establishedImplementationState(state) ? new Set(VERIFY_CALIBRATION_PATHS) : new Set();
}

/** Raw bytes of a blob (no decoding, so CRLF, a BOM and any byte sequence stay exact), or null when git cannot read it. */
function gitBlob(projectRoot, revSpec) {
  const result = spawnSync("git", ["cat-file", "blob", revSpec], { cwd: projectRoot, timeout: 15000, maxBuffer: 1048577 });
  return result.status === 0 && Buffer.isBuffer(result.stdout) ? result.stdout : null;
}

/** The git file mode of a path in HEAD or in the index (stage 0), or null. */
function gitEntryMode(projectRoot, path, staged) {
  const result = git(staged ? ["ls-files", "--stage", "--", path] : ["ls-tree", "HEAD", "--", path], projectRoot);
  const lines = result.status === 0 ? (result.stdout ?? "").split("\\n").filter(Boolean) : [];
  if (lines.length !== 1) return null;
  const parts = lines[0].split(" ");
  if (staged ? parts[2]?.charAt(0) !== "0" : parts[1] !== "blob") return null;
  return parts[0] === "100644" || parts[0] === "100755" ? parts[0] : null;
}
`;
