// SPDX-License-Identifier: SUL-1.0
// Read-only half of the generic Critic batch (C72 W6-DC1): the review-unit reader and the helpers it needs, in a module whose own source holds
// no filesystem-write API. Declarations moved verbatim out of critic-generic-batch.mjs and critic-generic-batch-support.mjs, which re-export every
// name so each importer keeps its path. Keep this module write-free: scripts/import-closure-write-scan.mjs measures its import closure.
// Still outside this module (named, each needs a write-free home in a file this slice does not own): discoverRepository (worktree-lifecycle.mjs) and
// normalizePacketPath (critic-packet-checkout.mjs).
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { discoverRepository } from "./worktree-lifecycle.mjs";
import { isSuccessfulSpawn } from "./successful-spawn.mjs";
import { canonicalJson, sha256 } from "./critic-packet-preflight-read.mjs";
import { normalizePacketPath } from "./critic-packet-checkout.mjs";

export const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;

export const eq = (a, b) => canonicalJson(a) === canonicalJson(b);

export const exact = (v, keys) => v !== null && typeof v === "object" && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));

export const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;

export class GenericCriticBatchError extends Error {
  constructor(code, detail, releaseActions = null) { super(detail ?? "Generic Critic batch is unavailable or refused."); this.name = "GenericCriticBatchError"; this.code = code; this.detail = detail ?? null; this.releaseActions = releaseActions; }
}

export function fail(code, detail, releaseActions = null) { throw new GenericCriticBatchError(code, detail, releaseActions); }

export function shape(v, keys) { if (!exact(v, keys)) fail("CGB-SHAPE"); }

export function paths(v, max = 128) {
  if (!Array.isArray(v) || v.length < 1 || v.length > max) fail("CGB-BOUND");
  const values = v.map(x => normalizePacketPath(x));
  if (new Set(values).size !== values.length) fail("CGB-SHAPE");
  return values.sort(compare);
}

export function logical(v) {
  const values = paths(v);
  if (values.some(x => x.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/u.test(x))) fail("CGB-SHAPE");
  return values;
}

export function invoke(action) {
  try { return action(); }
  catch (error) {
    if (error instanceof GenericCriticBatchError) throw error;
    // The returned code stays CGB-PHYSICAL for compatibility; `cause` and the bounded detail name the
    // original failure so a foreign error (fs errno, git, JSON) is never mistaken for an opaque layout refusal.
    const cause = typeof error?.code === "string" ? error.code : typeof error?.name === "string" ? error.name : "unknown";
    const msg = typeof error?.message === "string" ? error.message.split(/\r?\n/u)[0].trim().slice(0, 160) : "";
    const refusal = new GenericCriticBatchError("CGB-PHYSICAL", `foreign error (${cause}${msg ? `: ${msg}` : ""})`);
    refusal.cause = cause;
    throw refusal;
  }
}

export function git(root, args) {
  const r = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", shell: false, timeout: 30_000, maxBuffer: 32 * 1024 * 1024 });
  if (!isSuccessfulSpawn(r)) fail("CGB-TARGET");
  return String(r.stdout);
}

export function reference(root, commit, p, role = "spec") {
  p = normalizePacketPath(p);
  // C20 w252 (G20-10, Codex greenfield): the bare "Generic Critic batch is unavailable or refused" sent the session into the source to
  // find that one `--guardrail .claude/settings.json` was the cause. Name the path, its role and the rule. Repository-relative only.
  if ((p.startsWith(".") && !(role === "guardrail" && [".claude/pipeline.yaml", ".claude/pipeline.json"].includes(p)))
    || p.startsWith("scratch/") || p.startsWith("evidence/")) {
    fail("CGB-REFERENCE", `CGB-REFERENCE: the ${role} path ${JSON.stringify(p)} cannot be a Critic reference. A reference must be a committed file outside scratch/ and evidence/ with no hidden (dot) segment; the only hidden guardrails admitted are .claude/pipeline.yaml and .claude/pipeline.json. Remove it from the request (or name the committed file it stands for) and retry.`);
  }
  const row = git(root, ["ls-tree", "-z", commit, "--", p]);
  const match = /^(100644|100755) blob ([a-f0-9]{40}|[a-f0-9]{64})\t([^\0]+)\0$/u.exec(row);
  if (!match || match[3] !== p) {
    fail("CGB-REFERENCE", `CGB-REFERENCE: the ${role} path ${JSON.stringify(p)} is not a regular committed file at ${commit}. Commit it first, or remove it from the request, then retry.`);
  }
  const bytes = git(root, ["show", `${commit}:${p}`]);
  return { path: p, commit, blobOid: match[2], sha256: sha256(bytes) };
}

export function reviewUnitSource(root, d, work) {
  // A committed declaration proves ordering and bindings, not semantic coherence.
  const declarationCommit = Object.hasOwn(d, "declarationCommit") ? d.declarationCommit : d.baseCommit;
  if (typeof declarationCommit !== "string" || !OID.test(declarationCommit)) fail("CGB-REVIEW-UNIT-BINDING");
  try { if (git(root, ["cat-file", "-t", declarationCommit]).trim() !== "commit") fail("CGB-REVIEW-UNIT-BINDING"); }
  catch (error) { if (error?.code === "CGB-REVIEW-UNIT-BINDING") throw error; fail("CGB-REVIEW-UNIT-BINDING"); }
  const before = reference(root, declarationCommit, d.reviewUnitPath);
  const current = reference(root, d.candidateCommit, d.reviewUnitPath);
  if (before.blobOid !== current.blobOid) fail("CGB-REVIEW-UNIT-BINDING");
  let declaration;
  try { declaration = JSON.parse(git(root, ["show", `${declarationCommit}:${before.path}`])); }
  catch { fail("CGB-REVIEW-UNIT-SHAPE"); }
  shape(declaration, ["schema", "kind", "purpose", "specPath", "logicalWorkIds", "criterionIds", "deliveryBoundary", "singletonRationale"]);
  if (declaration.schema !== "pipeline.critic-review-unit.v1"
    || !["feature-section", "related-fixes", "independent-delivery", "urgent-isolated-risk"].includes(declaration.kind)
    || typeof declaration.purpose !== "string" || declaration.purpose.trim().length === 0 || declaration.purpose.length > 2048
    || !eq(logical(declaration.logicalWorkIds), work) || declaration.specPath !== d.specPath) fail("CGB-REVIEW-UNIT-BINDING");
  const criteria = logical(declaration.criterionIds);
  const spec = git(root, ["show", `${declarationCommit}:${normalizePacketPath(d.specPath)}`]);
  if (criteria.some(id => !spec.includes(id))) fail("CGB-REVIEW-UNIT-BINDING");
  const exception = ["independent-delivery", "urgent-isolated-risk"].includes(declaration.kind);
  if ((work.length === 1 && !exception) || (exception && (typeof declaration.singletonRationale !== "string"
    || declaration.singletonRationale.trim().length === 0 || declaration.singletonRationale.length > 2048))
    || (!exception && declaration.singletonRationale !== null)) fail("CGB-SINGLETON-RATIONALE");
  shape(declaration.deliveryBoundary, ["mainRef"]);
  const repo = discoverRepository(realpathSync(root));
  const primaryRef = git(repo.primaryRoot, ["symbolic-ref", "HEAD"]).trim();
  // A feat/ mainRef is admitted while primary is on main, and a main/master mainRef is admitted on a feature/* or feat/* branch once mainRef resolves to a real commit (candidate ancestry is checked below).
  const mainRef = declaration.deliveryBoundary.mainRef;
  const featOnMain = typeof mainRef === "string" && /^refs\/heads\/feat\/[^\s]+$/u.test(mainRef) && primaryRef === "refs/heads/main";
  const mainOnFeatureBranch = (mainRef === "refs/heads/main" || mainRef === "refs/heads/master")
    && /^refs\/heads\/(?:feat|feature)\/[^\s]+$/u.test(primaryRef);
  if ((mainRef !== primaryRef && !featOnMain && !mainOnFeatureBranch) || !primaryRef.startsWith("refs/heads/")) fail("CGB-MAIN-INTEGRATION");
  if (mainOnFeatureBranch) {
    try { if (git(root, ["cat-file", "-t", mainRef]).trim() !== "commit") fail("CGB-MAIN-INTEGRATION"); }
    catch { fail("CGB-MAIN-INTEGRATION"); }
  }
  try { git(root, ["merge-base", "--is-ancestor", declarationCommit, d.candidateCommit]); }
  catch { fail("CGB-REVIEW-UNIT-BINDING"); }
  git(root, ["merge-base", "--is-ancestor", d.baseCommit, d.candidateCommit]);
  try { git(root, ["merge-base", "--is-ancestor", d.candidateCommit, primaryRef]); }
  catch { fail("CGB-MAIN-INTEGRATION"); }
  return { reference: before, declaration };
}

/** Shared source-bound declaration reader; presence/bindings do not attest semantic coherence. */
export function readCriticReviewUnit(input) {
  return invoke(() => {
    const baseKeys = ["repoRoot", "baseCommit", "candidateCommit", "specPath", "logicalWorkIds", "reviewUnitPath"];
    shape(input, Object.hasOwn(input ?? {}, "declarationCommit") ? [...baseKeys, "declarationCommit"] : baseKeys);
    if (!OID.test(input.baseCommit) || !OID.test(input.candidateCommit)) fail("CGB-SHAPE");
    return reviewUnitSource(input.repoRoot, input, logical(input.logicalWorkIds));
  });
}
