// SPDX-License-Identifier: SUL-1.0
/**
 * Evidence-only carry-forward (candidate 19, D4b/E3; docs/adr/draft-authority-carry-forward-and-signed-reconcile-commit.md, point 2).
 *
 * A Verify or Security record is bound to one candidate commit. A commit that changes only evidence records (the registration commit,
 * the evidence commit, the generated lifecycle files, the audit bundle) moves HEAD although no product line changed, which makes the
 * record stale for HEAD. This module answers one question and grants nothing: "may the record bound to `evidenceCommit` be carried to
 * `candidateCommit`?" It is a pure, read-only decision. NO reader calls it yet: wiring it into the push guard and the close coordinator
 * is the next stage and sits behind its own opt-in (the ADR has had one review and no second one).
 *
 * The evidence set is closed, defined here in plugin source, and by record class (never by file type): data files are consumed by gates,
 * guards and code, so the feature spec, plan and PRD, `project/guard-config.json`, every other `project/` file and any source, script or
 * configuration extension are product-bound and are never in the set. Security evidence is carried only together with a clean secret scan
 * of the files the passed-over commits changed (SEC-01); an unavailable scan or a finding fails closed.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { DOCS_ONLY_PATH_PATTERNS, isDocsOnlyPath } from "./push-prepare-core.mjs";

export const CARRY_FORWARD_SCHEMA = "pipeline.evidence-carry-forward.v1";

/** The closed evidence path classes. Each pattern must match the whole repository-relative path. */
export const EVIDENCE_PATH_PATTERNS = Object.freeze([
  /^specs\/[^/]+\/evidence\/.+$/u,
  /^specs\/[^/]+\/audit-bundles\/.+$/u,
  // The writer, the close-commit split and the administration paths all use the repository-root location audit-bundles/<feature>/...;
  // the specs/<feature>/audit-bundles/ form above stays for compatibility (candidate 30e, first Antigravity greenfield report).
  /^audit-bundles\/[^/]+\/.+$/u,
  /^specs\/[^/]+\/lifecycle\.json$/u,
  /^specs\/[^/]+\/result\.md$/u,
  /^project\/push-threat-model\.md$/u,
]);

const FULL_SHA = /^[0-9a-f]{40}$/u;

export function isEvidencePath(path) {
  if (typeof path !== "string" || path === "" || path.startsWith("/") || path.split("/").some((part) => part === ".." || part === "." || part === "")) return false;
  return EVIDENCE_PATH_PATTERNS.some((pattern) => pattern.test(path));
}

function git(root, args) {
  return execFileSync("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
}

function requireCommit(name, value) {
  if (typeof value !== "string" || !FULL_SHA.test(value)) throw new Error(`${name} must be a full 40-hex commit id`);
  return value;
}

/** Hash over the tree entries of `commit` that lie OUTSIDE the evidence set (mode, type, object id and path of each). */
export function productTreeSha256(root, commit) {
  requireCommit("commit", commit);
  const entries = git(root, ["ls-tree", "-r", "-z", "--full-tree", commit]).split("\0").filter(Boolean);
  const kept = [];
  for (const entry of entries) {
    const tab = entry.indexOf("\t");
    const path = entry.slice(tab + 1);
    if (!isEvidencePath(path)) kept.push(entry);
  }
  kept.sort();
  return createHash("sha256").update(kept.join("\n")).digest("hex");
}

// C66-TJ2 (ADR-0122 Decision 2): the product set is a calibration fact. The optional calibration key `productPaths` lists 1 to 256
// repository-relative entries, each a directory prefix ending in "/" or an exact file path (no absolute path, no "..", no backslash, no glob).
// A follower commit whose product set is byte-identical to the verified commit's reuses a Verify record; a project that leaves the key unset
// (or malformed, which is reported) keeps the exact-commit binding.
export const PRODUCT_PATHS_MAX = 256;
export const PRODUCT_PATHS_REFUSALS = Object.freeze({
  NOT_ARRAY: "PRODUCT-PATHS-NOT-ARRAY",
  COUNT: "PRODUCT-PATHS-COUNT",
  ENTRY: "PRODUCT-PATHS-ENTRY-INVALID",
  CALIBRATION_UNPARSEABLE: "PRODUCT-PATHS-CALIBRATION-UNPARSEABLE",
});
/** The calibration files that declare productPaths (neutral location first, legacy second), as the calibration reader resolves them. */
export const CALIBRATION_PATHS = Object.freeze(["project/pipeline.json", ".claude/pipeline.json"]);

function validProductPathEntry(entry) {
  if (typeof entry !== "string" || entry === "" || entry.startsWith("/") || /[\\*?[\]{}:\u0000-\u001f]/u.test(entry)) return false;
  return (entry.endsWith("/") ? entry.slice(0, -1) : entry).split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

/** The one validating reader of a `productPaths` value: the frozen set, "undeclared" (absent or empty) or a typed refusal code. Never throws. */
export function validateProductPaths(value) {
  if (value === undefined) return { status: "undeclared" };
  if (!Array.isArray(value)) return { status: "invalid", code: PRODUCT_PATHS_REFUSALS.NOT_ARRAY };
  if (value.length === 0) return { status: "undeclared" };
  if (value.length > PRODUCT_PATHS_MAX) return { status: "invalid", code: PRODUCT_PATHS_REFUSALS.COUNT };
  if (!value.every(validProductPathEntry)) return { status: "invalid", code: PRODUCT_PATHS_REFUSALS.ENTRY };
  return { status: "declared", paths: Object.freeze([...new Set(value)].sort()) };
}

/** `productPaths` as the calibration file of `commit` declares it (committed bytes, never the working tree). Never throws; an unreadable repository is undeclared. */
export function readProductPaths(root, commit) {
  try {
    requireCommit("commit", commit);
    for (const path of CALIBRATION_PATHS) {
      let bytes;
      try { bytes = git(root, ["show", `${commit}:${path}`]); } catch { continue; }
      let parsed;
      try { parsed = JSON.parse(bytes); } catch { return { status: "invalid", code: PRODUCT_PATHS_REFUSALS.CALIBRATION_UNPARSEABLE }; }
      return validateProductPaths(parsed?.productPaths);
    }
    return { status: "undeclared" };
  } catch {
    return { status: "undeclared" };
  }
}

function inProductSet(path, productPaths) {
  return productPaths.some((entry) => (entry.endsWith("/") ? path.startsWith(entry) : path === entry));
}

/** Digest of the tree entries of `commit` under the declared entries: sha256 of the sorted `mode type oid path` lines (same style as productTreeSha256). */
function productSet(root, commit, productPaths) {
  requireCommit("commit", commit);
  const kept = [];
  for (const entry of git(root, ["ls-tree", "-r", "-z", "--full-tree", commit]).split("\0").filter(Boolean)) {
    const tab = entry.indexOf("\t");
    const path = entry.slice(tab + 1);
    if (inProductSet(path, productPaths)) kept.push(`${entry.slice(0, tab)} ${path}`);
  }
  kept.sort();
  return { count: kept.length, sha256: createHash("sha256").update(kept.join("\n")).digest("hex") };
}

export function productSetSha256(root, commit, productPaths) {
  return productSet(root, commit, productPaths).sha256;
}

/**
 * @param {object} input
 * @param {string} input.root repository root
 * @param {string} input.evidenceCommit the full commit id the record is bound to
 * @param {string} input.candidateCommit the full commit id the record would be carried to
 * @param {"verify"|"security"} input.kind
 * @param {(files: string[], context: {root: string, commit: string, evidenceCommit: string}) => {status: "clean"|"finding"|"unavailable"}} [input.secretScan] required for kind "security"
 * @param {readonly string[]} [input.productPaths] the validated calibration product set; only a Verify record uses it
 * @param {boolean} [input.recordGreen] the caller vouches that the Verify record has exitCode 0; without it a documentation-only follower is not carried (C72b R4)
 * @returns {{carried: boolean, reason: string, ...}} `carried: true` only when every changed path lies in the evidence set (and, for security, the scan is clean), or (Verify, productPaths declared) the product set is byte-identical
 */
export function evaluateEvidenceCarryForward({ root, evidenceCommit, candidateCommit, kind, secretScan, productPaths, recordGreen } = {}) {
  if (kind !== "verify" && kind !== "security") throw new Error('kind must be "verify" or "security"');
  requireCommit("evidenceCommit", evidenceCommit);
  requireCommit("candidateCommit", candidateCommit);
  const result = (carried, reason, extra = {}) => ({ schema: CARRY_FORWARD_SCHEMA, kind, carried, reason, evidenceCommit, candidateCommit, ...extra });
  if (evidenceCommit === candidateCommit) {
    return result(true, "SAME-COMMIT", { passedOverCommits: [], changedEvidencePaths: [], productTreeSha256: productTreeSha256(root, candidateCommit) });
  }
  try { git(root, ["merge-base", "--is-ancestor", evidenceCommit, candidateCommit]); } catch { return result(false, "NOT-AN-ANCESTOR"); }
  const passedOverCommits = git(root, ["rev-list", "--reverse", `${evidenceCommit}..${candidateCommit}`]).split("\n").filter(Boolean);
  const changedPaths = [...new Set(git(root, ["diff", "--name-only", "-z", "--no-renames", evidenceCommit, candidateCommit]).split("\0").filter(Boolean))].sort();
  const productPath = changedPaths.find((path) => !isEvidencePath(path));
  if (productPath !== undefined) {
    // C72b R4: the documentation-only reuse push preparation reports (lib/push-prepare-core.mjs `isDocsOnlyPath`, the one classifier). A Verify only, a green record the
    // caller vouches for, every changed path documentation, and a project that declares no product set: a declared set keeps its own verdict (it names what is product).
    if (kind === "verify" && recordGreen === true && !(Array.isArray(productPaths) && productPaths.length > 0) && changedPaths.every(isDocsOnlyPath)) {
      const provenance = { reuse: "the close's Verify: every path changed since it is documentation", verifiedCommit: evidenceCommit, verifiedTree: git(root, ["rev-parse", `${evidenceCommit}^{tree}`]).trim(), changedPaths, pathClasses: DOCS_ONLY_PATH_PATTERNS.map((pattern) => pattern.source) };
      return result(true, "DOCS-ONLY", { passedOverCommits, changedPaths, provenance });
    }
    if (kind !== "verify" || !Array.isArray(productPaths) || productPaths.length === 0) return result(false, "PRODUCT-PATH-CHANGED", { path: productPath });
    // A calibration change in ANY passed-over commit (even one reverted before the follower) can change what the product set means.
    if (git(root, ["rev-list", "--full-history", `${evidenceCommit}..${candidateCommit}`, "--", ...CALIBRATION_PATHS]).trim() !== "") return result(false, "CALIBRATION-CHANGED");
    const followerSet = productSet(root, candidateCommit, productPaths);
    if (followerSet.count === 0) return result(false, "PRODUCT-SET-EMPTY");
    if (productSet(root, evidenceCommit, productPaths).sha256 !== followerSet.sha256) {
      const changed = changedPaths.find((path) => inProductSet(path, productPaths));
      return changed === undefined ? result(false, "PRODUCT-TREE-CHANGED") : result(false, "PRODUCT-PATH-CHANGED", { path: changed });
    }
    const provenance = { verifiedCommit: evidenceCommit, verifiedTree: git(root, ["rev-parse", `${evidenceCommit}^{tree}`]).trim(), followerCommit: candidateCommit, productSetSha256: followerSet.sha256 };
    return result(true, "PRODUCT-SET-IDENTICAL", { passedOverCommits, changedPaths, provenance });
  }
  const before = productTreeSha256(root, evidenceCommit);
  const after = productTreeSha256(root, candidateCommit);
  if (before !== after) return result(false, "PRODUCT-TREE-CHANGED");
  if (kind === "security") {
    if (typeof secretScan !== "function") return result(false, "SECRET-SCAN-UNAVAILABLE");
    let scan;
    try { scan = secretScan(changedPaths, { root, commit: candidateCommit, evidenceCommit }); } catch { scan = null; }
    if (scan?.status !== "clean") return result(false, scan?.status === "finding" ? "SECRET-SCAN-FINDING" : "SECRET-SCAN-UNAVAILABLE");
  }
  return result(true, "EVIDENCE-ONLY", { passedOverCommits, changedEvidencePaths: changedPaths, productTreeSha256: after });
}
