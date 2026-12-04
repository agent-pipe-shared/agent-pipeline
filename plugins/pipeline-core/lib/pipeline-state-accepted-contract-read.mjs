// SPDX-License-Identifier: SUL-1.0
// Write-free home of the accepted-delivery-contract read (C72 W6-DC2): `readAcceptedDeliveryContract` and everything it needs, moved byte-identically
// out of lib/pipeline-state-accepted-contract-core.mjs, which re-exports every name. The policy and authority reads now come from their write-free
// twins (critical-human-proof-policy-read, po-gate-authority-read), the same bindings the write-capable modules re-export. What still reaches a writer is
// only the import edges named in the W6-DC2 notes (critic-accepted-contract-core, feature-package-topology, plan-approval-device-rebind, plan-spec-state-v2, pipeline-state-core).

import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { createHash } from "node:crypto";
import { createAcceptedDeliveryContractEnvelope, verifyAcceptedDeliveryContract } from "./critic-accepted-contract-core.mjs";
import { resolveCanonicalArtifactIdentity as acceptedContractArtifactIdentity } from "./feature-package-topology.mjs";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { canonical as canonicalDesignApproval } from "./po-approval-proof.mjs";
import { validatePoGateAuthorityForRepository } from "./po-gate-authority-read.mjs";
import { profileSourceChangedKeys } from "./plan-approval-device-rebind.mjs";
import { derivePlanLifecycle } from "./plan-spec-state-v2.mjs";
import { readCriticalHumanProofPolicy, readHumanApprovalMode } from "./critical-human-proof-policy-read.mjs";
import { projectDir, readState } from "./pipeline-state-core.mjs";

export function sha256Bytes(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function physicalRebindFile(dir, relativePath) {
  if (typeof relativePath !== "string" || relativePath.length < 1 || relativePath.length > 240
    || isAbsolute(relativePath) || relativePath.includes("\\") || relativePath.includes("\0")) return null;
  const parts = relativePath.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return null;
  let root;
  try {
    root = realpathSync(resolve(dir));
    if (root !== resolve(dir) || !lstatSync(root).isDirectory()) return null;
    let cursor = root;
    for (const part of parts) {
      cursor = join(cursor, part);
      const info = lstatSync(cursor);
      if (info.isSymbolicLink()) return null;
    }
    const info = lstatSync(cursor);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || realpathSync(cursor) !== cursor) return null;
    const bytes = readFileSync(cursor);
    const after = lstatSync(cursor);
    if (!after.isFile() || after.isSymbolicLink() || after.nlink !== 1
      || info.dev !== after.dev || info.ino !== after.ino || info.mode !== after.mode
      || info.size !== after.size || info.mtimeMs !== after.mtimeMs || realpathSync(cursor) !== cursor) return null;
    return {
      path: relativePath,
      absolute: cursor,
      bytes,
      sha256: sha256Bytes(bytes),
      // Canonical plan JSON accepts safe integers only; filesystem identity
      // values are platform-width values and mtimeMs may be fractional.
      identity: { dev: String(info.dev), ino: String(info.ino), mode: String(info.mode), size: String(info.size), mtimeMs: String(info.mtimeMs) },
    };
  } catch { return null; }
}

export function acceptedContractBlob(bytes, length = 40) {
  const raw = Buffer.from(bytes);
  return createHash(length === 64 ? "sha256" : "sha1").update(Buffer.from("blob " + raw.length + "\0")).update(raw).digest("hex");
}

export function acceptedContractFile(dir, path, maxBytes = 1048576) {
  const root = realpathSync(resolve(dir));
  if (typeof path !== "string" || !/^(?:specs\/[A-Za-z0-9_-]+\/evidence\/accepted-delivery-contract-[a-f0-9]{64}\.json)$/u.test(path)) throw Error("unsafe retained path");
  let target = root;
  for (const part of path.split("/")) {
    target = join(target, part);
    const stat = lstatSync(target);
    if (stat.isSymbolicLink() || realpathSync(target) !== target) throw Error("unsafe retained component");
    if (target === join(root,path) && (!stat.isFile() || stat.nlink !== 1 || stat.size > maxBytes)) throw Error("unsafe retained file");
  }
  return readFileSync(target);
}

export function acceptedCandidateFile({dir,candidate,path}) {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(candidate?.commit ?? "") || typeof path !== "string" || path.startsWith("/") || path.split("/").some(part=>part === ".." || part === "")) throw Error("unsafe candidate source");
  const result = spawnSync("git",["show",candidate.commit + ":" + path],{cwd:dir,maxBuffer:1048576});
  if (result.status !== 0) throw Error("original source unavailable");
  return result.stdout;
}

export function acceptedCandidateAt({dir,candidate}) {
  const result = spawnSync("git",["rev-parse",candidate.commit,candidate.commit + "^{tree}"],{cwd:dir,encoding:"utf8"});
  const values = result.stdout?.trim().split(/\s+/u);
  return result.status === 0 && values?.length === 2 ? {ok:true,commit:values[0],tree:values[1]} : {ok:false};
}

function acceptedOriginalPolicy({dir,candidate,path}, reader) {
  const bytes = acceptedCandidateFile({dir,candidate,path});
  const physical = physicalRebindFile(dir,path);
  if (!physical) throw Error("current policy differs from original approval policy");
  // G20-64: the PO profile source may differ from the approved bytes in its model routing only (the rule rebind-approval
  // applies, G20-58); the approval mode, gates and every other key still have to be the approved ones.
  const routingOnly = path === "pipeline.user.yaml"
    && profileSourceChangedKeys(Buffer.from(bytes).toString("utf8"), Buffer.from(physical.bytes).toString("utf8")).length === 0;
  if (!Buffer.from(physical.bytes).equals(Buffer.from(bytes)) && !routingOnly) throw Error("current policy differs from original approval policy");
  return reader(dir);
}

function acceptedOriginalMode({dir,candidate}) {
  const selected = readHumanApprovalMode(dir);
  if (selected.scope === "default" && selected.source === "default") {
    // Default approval KEY may coexist with a committed language policy file.
    // Preserve original/current file equality before accepting that same mode.
    if (existsSync(join(dir,"pipeline.user.yaml"))) return acceptedOriginalPolicy({dir,candidate,path:"pipeline.user.yaml"},readHumanApprovalMode);
    const listed = spawnSync("git",["ls-tree",candidate.commit,"--","pipeline.user.yaml"],{cwd:dir,encoding:"utf8"});
    if (listed.status !== 0 || listed.stdout.trim() !== "") throw Error("original selected mode differs");
    return selected;
  }
  return acceptedOriginalPolicy({dir,candidate,path:"pipeline.user.yaml"},readHumanApprovalMode);
}

/** N14: the first registration check that fails, with the expected and the observed value, so a refusal says what to change. */
function acceptedRegistrationFault(registration, envelope, made, envelopePath) {
  const id = registration?.identity;
  if (registration?.status !== "resolved" || !id) return `the feature manifest registers no artifact at ${envelopePath} (resolver status ${registration?.status ?? "unavailable"})`;
  const show = value => typeof value === "string" && value.length === 64 ? `${value.slice(0,12)}...` : JSON.stringify(value);
  const checks = [["featureId",envelope.featureId,id.featureId],["manifest",envelope.manifestPath,id.manifest],["path",envelopePath,id.path],["sha256",made.sha256,id.sha256],
    ["class","candidate-evidence",id.class],["authority",false,id.authority],["mutability","immutable",id.mutability],["retention","retain",id.retention]];
  const bad = checks.find(([,expected,observed]) => expected !== observed);
  return bad ? `registration field ${bad[0]} is ${show(bad[2])}, the accepted-contract envelope needs ${show(bad[1])}` : null;
}

export function readAcceptedDeliveryContract({dir,envelopePath} = {}, deps = {}) {
  try {
    const raw = (deps.readRetainedEnvelope ?? (({dir,path})=>acceptedContractFile(dir,path)))({dir,path:envelopePath});
    const envelope = JSON.parse(Buffer.from(raw).toString("utf8"));
    const made = createAcceptedDeliveryContractEnvelope(envelope && Object.fromEntries(Object.entries(envelope).filter(([key])=>key !== "schema")));
    if (!made.ok || envelope.schema !== "pipeline.accepted-delivery-contract-evidence.v1" || made.path !== envelopePath || !Buffer.from(raw).equals(Buffer.from(canonicalDesignApproval(envelope)))) return {ok:false,code:"CAC-ENVELOPE-UNAVAILABLE"};
    const registration = (deps.resolveCanonicalArtifactIdentity ?? acceptedContractArtifactIdentity)(dir,envelopePath);
    const id = registration?.identity;
    const registrationFault = acceptedRegistrationFault(registration,envelope,made,envelopePath);
    if (registrationFault) return {ok:false,code:"CAC-REGISTRATION-INVALID",detail:registrationFault};
    const current = (deps.readState ?? readState)(dir);
    const currentLifecycle = current?.status === "ok" ? derivePlanLifecycle(current.state) : null;
    if (current?.status !== "ok" || current.state?.planApproved !== true || !currentLifecycle?.ok || currentLifecycle.approvalCurrent !== true || !["approved", "implementing"].includes(currentLifecycle.status)) return {ok:false,code:"CAC-APPROVAL-STALE"};
    const candidate = envelope.request.approvalIntent.value.candidate;
    const candidateAt = (deps.gitCandidateAt ?? acceptedCandidateAt)({dir,candidate});
    if (!candidateAt?.ok || candidateAt.commit !== candidate.commit || candidateAt.tree !== candidate.tree) return {ok:false,code:"CAC-SOURCE-UNAVAILABLE"};
    const read = path => Buffer.from((deps.readCandidateFile ?? acceptedCandidateFile)({dir,candidate,path}));
    const policyBytes = read(envelope.policyBinding.path);
    if (sha256Bytes(policyBytes) !== envelope.policyBinding.sha256 || acceptedContractBlob(policyBytes,envelope.policyBinding.blobOid.length) !== envelope.policyBinding.blobOid) return {ok:false,code:"CAC-POLICY-BINDING-MISMATCH"};
    const selectedModeRaw = (deps.readOriginalApprovalMode ?? acceptedOriginalMode)({dir,candidate});
    const selectedMode = {mode:selectedModeRaw.mode,scope:selectedModeRaw.scope,source:selectedModeRaw.source};
    const policy = envelope.policyBinding.mode === "chat"
      ? (deps.readOriginalProofPolicy ? deps.readOriginalProofPolicy({dir,candidate}) : readCriticalHumanProofPolicy(dir))
      : (deps.readOriginalProofPolicy ?? ((request)=>acceptedOriginalPolicy({...request,path:"project/critical-human-proof.json"},readCriticalHumanProofPolicy)))({dir,candidate});
    const original = envelope.request.binding.sources;
    const source = entry => ({path:entry.path,sha256:sha256Bytes(read(entry.path))});
    const currentSources = {prd:source(original.prd),spec:source(original.spec),companions:original.companions.map(source)};
    const receipts = envelope.request.binding.reviewReceipts.map(entry=>({path:entry.path,bytes:read(entry.path)}));
    // Default runtime also rejects current source drift. Controlled fixture observations replace only public reads.
    // C75 AI: a signed ADR draft that materialize-architecture moved to docs/adr/materialized is read from there (only when the draft path itself is absent); the signed digest still binds the bytes.
    const currentFile = entry => physicalRebindFile(dir,entry.path.startsWith("docs/adr/draft-") && !existsSync(join(dir,entry.path)) ? entry.path.replace(/^docs\/adr\/draft-/u,"docs/adr/materialized/draft-") : entry.path);
    if (!deps.readCandidateFile && [currentSources.prd,currentSources.spec,...currentSources.companions].some(entry=>currentFile(entry)?.sha256 !== entry.sha256)) return {ok:false,code:"CAC-SOURCE-BINDING-MISMATCH"};
    const observedAuthority = deps.readState ? current.state.planApproval?.poGateAuthority : checkPoGateAuthority({repoRoot:dir}, deps)?.value;
    return verifyAcceptedDeliveryContract({envelope,observations:{repositoryFingerprint:observedAuthority?.repositoryFingerprint,manifestPath:id.manifest,submission:current.state.planSubmission,approval:current.state.planApproval,candidate:{commit:candidateAt.commit,tree:candidateAt.tree},receipts,currentSources,policy,policyBinding:envelope.policyBinding,selectedMode}});
  } catch { return {ok:false,code:"CAC-SOURCE-UNAVAILABLE"}; }
}

/**
 * Authority gate worktree/HEAD divergence checking (WP-A5-iii, Issue #106, AC-5, IR-1).
 *
 * Compares each authority path's worktree bytes against HEAD (`git show HEAD:<path>`).
 * Pre-commit checking is the gate's purpose, so worktree/HEAD divergence is emitted
 * as a warning/diagnostic rather than a hard refusal.
 * The PRD-cardinality check runs against both views and reports per view.
 */
export function checkPoGateAuthority(request = {}, deps = {}) {
  const dir = request.repoRoot ?? deps.dir ?? projectDir();
  const baseResult = (deps.validateAuthority ?? validatePoGateAuthorityForRepository)({ ...request, repoRoot: dir }, deps);

  const spawn = deps.spawn ?? spawnSync;
  const divergences = [];
  let prdCardinality = {
    worktree: { count: 0, paths: [], ok: false },
    head: { count: 0, paths: [], ok: false },
  };

  try {
    let featureDir = null;
    let planPath = baseResult.value?.planPath ?? null;
    let specPath = baseResult.value?.specPath ?? null;

    if (planPath) {
      featureDir = dirname(planPath).split(sep).join("/");
    } else {
      const state = readState(dir);
      if (state.status === "ok" && state.state.activeFeature?.planPath) {
        planPath = state.state.activeFeature.planPath;
        featureDir = dirname(planPath).split(sep).join("/");
        specPath = `${featureDir}/spec.md`;
      }
    }

    if (featureDir) {
      const resolvedFeatureDir = resolve(dir, featureDir);
      let worktreePrds = [];
      if (existsSync(resolvedFeatureDir)) {
        try {
          const files = readdirSync(resolvedFeatureDir);
          worktreePrds = files
            .filter((name) => /^prd_[^/\\]+\.md$/u.test(name))
            .map((name) => `${featureDir}/${name}`)
            .sort();
        } catch {}
      }
      prdCardinality.worktree = {
        count: worktreePrds.length,
        paths: worktreePrds,
        ok: worktreePrds.length === 1,
      };

      let headPrds = [];
      // C28: the PRD sits directly in the feature directory, exactly as the worktree read above takes it, so only the direct entries are listed.
      // A recursive list of a feature directory that holds its evidence (thousands of files after a few candidates) outgrew the 1 MiB default
      // buffer of spawnSync: the call failed with ENOBUFS, HEAD counted no PRD and every dispatch and close stopped with CVCT-AUTHORITY-STALE.
      const gitLs = spawn("git", ["ls-tree", "--name-only", "HEAD", `${featureDir}/`], {
        cwd: dir,
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
      });
      if (gitLs.status === 0 && typeof gitLs.stdout === "string") {
        const lines = gitLs.stdout.split("\n").map((l) => l.trim()).filter(Boolean);
        headPrds = lines
          .filter((p) => /^prd_[^/\\]+\.md$/u.test(basename(p)))
          .sort();
      }
      prdCardinality.head = {
        count: headPrds.length,
        paths: headPrds,
        ok: headPrds.length === 1,
      };

      if (headPrds.length !== 1) {
        divergences.push({
          code: "AUTHORITY-WORKTREE-HEAD-DIVERGENCE",
          path: featureDir,
          divergence: "prd-cardinality-divergence",
          message: `PRD cardinality in HEAD is ${headPrds.length}, expected 1.`,
          headPrds,
          worktreePrds,
        });
      }

      const allAuthorityPaths = new Set([
        ...(planPath ? [planPath] : []),
        ...(specPath ? [specPath] : []),
        ...worktreePrds,
        ...headPrds,
      ]);

      for (const authPath of allAuthorityPaths) {
        const fullWorktree = resolve(dir, authPath);
        const existsInWorktree = existsSync(fullWorktree);
        let worktreeSha256 = null;
        if (existsInWorktree) {
          try {
            worktreeSha256 = sha256Bytes(readFileSync(fullWorktree));
          } catch {}
        }

        const gitShow = spawn("git", ["show", `HEAD:${authPath}`], {
          cwd: dir,
          encoding: "buffer",
        });
        const existsInHead = gitShow.status === 0;
        let headSha256 = null;
        if (existsInHead) {
          headSha256 = sha256Bytes(gitShow.stdout);
        }

        if (existsInWorktree && !existsInHead) {
          divergences.push({
            code: "AUTHORITY-WORKTREE-HEAD-DIVERGENCE",
            path: authPath,
            divergence: "missing-in-head",
            message: `Authority path "${authPath}" exists in worktree but is untracked/unstaged in HEAD.`,
            worktreeSha256,
            headSha256: null,
          });
        } else if (!existsInWorktree && existsInHead) {
          divergences.push({
            code: "AUTHORITY-WORKTREE-HEAD-DIVERGENCE",
            path: authPath,
            divergence: "missing-in-worktree",
            message: `Authority path "${authPath}" exists in HEAD but is missing in worktree.`,
            worktreeSha256: null,
            headSha256,
          });
        } else if (existsInWorktree && existsInHead && worktreeSha256 !== headSha256) {
          divergences.push({
            code: "AUTHORITY-WORKTREE-HEAD-DIVERGENCE",
            path: authPath,
            divergence: "differs",
            message: `Authority path "${authPath}" differs between worktree and HEAD.`,
            worktreeSha256,
            headSha256,
          });
        }
      }
    }
  } catch {
    // Non-fatal git errors
  }

  return {
    ...baseResult,
    divergences,
    prdCardinality,
    warnings: [
      ...(baseResult.warnings ?? []),
      ...divergences,
    ],
    diagnostics: [
      ...(baseResult.diagnostics ?? []),
      ...divergences,
    ],
  };
}
