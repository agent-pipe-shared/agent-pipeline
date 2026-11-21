// SPDX-License-Identifier: SUL-1.0
// Guard module "command-catalogue" (layer 4), split out of guard-lifecycle-ready.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep, win32 } from "node:path";
import { inspectSourceOwnedContinuityVerificationGuardContext, inspectSourceOwnedApprovedControllerCourse } from "../session-requester-bridge.mjs";
import { readOwnedVerificationPhysicalFile, recheckOwnedVerificationPhysicalRefs, readOwnedVerificationRegistration } from "../owned-continuity-verification.mjs";
import { inspectOwningVerificationControllerTaskSource } from "../owning-verification-controller-core.mjs";
import { inspectProjectOnboardingV3, renderProjectOnboardingAction } from "../project-onboarding-v3.mjs";
import { AUTHOR_IDENTITY_FIELD_MAX_BYTES } from "../project-onboarding-v3-author-identity.mjs";
import { observePipelineStartPreflight } from "../pipeline-start-preflight-observe-core.mjs";
import { readState as readDesignCourseState } from "../pipeline-state-core.mjs";
import { RUNNER_CAPABILITIES_SCRIPT, CHECK_PRIVATE_IDENTIFIERS_SCRIPT, CHECK_PO_GATE_AUTHORITY_SCRIPT, ANALYSIS_RUN_SCRIPT, AUDIT_PACK_SCRIPT, HUMAN_APPROVAL_TRACE_SCRIPT,AUTHORITY_RESTORE_SCRIPT, ARCHITECTURE_BASELINE_SCRIPT, CREATE_ADR_SCRIPT, BIND_ADR_PROPOSALS_SCRIPT, ARCHITECTURE_ADOPTION_SCRIPT, ARCHITECTURE_MEASURE_SCRIPT, ARCHITECTURE_FITNESS_SCRIPT, PHOENIX_AUTHORITY_REVISION_SCRIPT, DISPATCH_RECOVERY_SCRIPT, DISPATCH_RECORD_WRITE_SCRIPT, DESIGN_REVIEW_RECEIPT_SCRIPT, MODEL_ROLE_DISPATCH_SELECT_SCRIPT, REGISTER_FEATURE_PACKAGE_SCRIPT, APP_SERVER_SCRIPT, CLONE_HOOK_READINESS_SCRIPT, DOC_READER_COURSE_SCRIPT, DESIGN_COURSE_SCRIPT, DRIVER_SCRIPT, HEX, HOST_REPOSITORY_INIT_SCRIPT, HUMAN_OVERRIDE_SCRIPT, LAUNCH_SCRIPT, MIGRATION_SCRIPT, OBSERVATION_GOVERNANCE_BOOTSTRAP_SCRIPT, ONBOARDING_CONSENT_MARK_SCRIPT, ONBOARDING_SCRIPT, PIPELINE_STATE_SCRIPT, PO_HUMAN_APPROVAL_SCRIPT, PO_PROFILE_REPAIR_SCRIPT, PRE_PUSH_HOOK_INSTALL_SCRIPT, PRIVATE_OVERLAY_SCRIPT, PROJECT_AUTHORITY_MIGRATION_SCRIPT, PUSH_INIT_SCRIPT, READBACK_SCRIPT, REFRESH_MANDATORY_HOOKS_SCRIPT, REPAIR_MAP_SCRIPT, SESSION_CAPABILITY_DIAGNOSE_SCRIPT, SESSION_CLEANUP_SCRIPT, SESSION_CRITIC_FINALIZER_SCRIPT, SETTINGS_ALLOWLIST_MERGE_SCRIPT, START_PREFLIGHT_SCRIPT, TRANSCRIPT_RECOVERY_SCRIPT, V3_BOOTSTRAP_AUTHORITY_SCRIPT, VALID_RUNNERS } from "./constants.mjs";
import { MODULE_SLICE_PROPOSAL_SCRIPT } from "./constants.mjs";
import { exactRoot, matchFlagSpec, simpleWords } from "./shell-grammar.mjs";
import { isNodeInterpreterWord, relativeUnderRoot, sameNativePath, samePathSpelling } from "../path-spelling.mjs";
import { resolveSanctionedScriptInvocation, sanctionedDispatchRecordAttestedWriterArgs, sanctionedDocReaderCourseArgs, sanctionedDriverArgs, sanctionedHumanOverrideArgs, sanctionedMigrationArgs, sanctionedOnboardingConsentMarkArgs, sanctionedPipelineStateArgs, sanctionedPoProfileRepairArgs, sanctionedProjectAuthorityMigrationArgs, sanctionedPushInitArgs, sanctionedSessionCleanupArgs, sanctionedSessionCriticFinalizerArgs, sanctionedTranscriptRecoveryArgs } from "./sanctioned-args-scripts.mjs";
import { sanctionedOnboardingArgs } from "./sanctioned-args-onboarding.mjs";

const DESIGN_COURSE_SOURCES = ["input", "prd", "spec", "design", "traceability"];

const DESIGN_COURSE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

const DESIGN_COURSE_SHA = /^[a-f0-9]{64}$/u;
const AUDIT_PACK_ID = /^[a-z][a-z0-9-]{2,63}$/u;
const AUDIT_PACK_REQUEST = /^scratch\/[A-Za-z0-9][A-Za-z0-9._/-]{0,220}\.json$/u;
const auditExact = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

export function auditPackRequestPath(root, typed, dialect = process.platform === "win32" ? win32 : posix) {
  if (typeof root !== "string" || typeof typed !== "string") return null;
  const typedParts = dialect === win32 ? typed.split(/[\\/]/u) : typed.split("/");
  if (typedParts.some(part => part === "." || part === "..")) return null;
  const nativeRelative = dialect.isAbsolute(typed) ? dialect.relative(root, typed) : typed;
  const path = nativeRelative.split(dialect.sep).join("/");
  return AUDIT_PACK_REQUEST.test(path) && path.split("/").every(part => part && part !== "." && part !== "..")
    ? path : null;
}

// Only the source CLI's one --request form. This observes the request path and
// output scope; audit-pack.mjs remains responsible for proof/candidate checks.
function auditPackRequest(args, root) {
  if (args.length !== 3 || !["plan", "build", "publish", "verify"].includes(args[0]) || args[1] !== "--request"
    || typeof args[2] !== "string" || !isAbsolute(root) || resolve(root) !== root) return null;
  try {
    if (realpathSync(root) !== root) return null;
    const path = auditPackRequestPath(root, args[2]);
    if (path === null) return null;
    let cursor = root;
    const parts = path.split("/");
    for (const [index, part] of parts.entries()) {
      cursor = join(cursor, part);
      const info = lstatSync(cursor);
      if (info.isSymbolicLink() || realpathSync(cursor) !== cursor
        || (index < parts.length - 1 ? !info.isDirectory() : !info.isFile() || info.nlink !== 1 || info.size > 1048576)) return null;
    }
    const request = JSON.parse(readFileSync(cursor, "utf8"));
    if (request.repositoryRoot !== root) return null;
    if (args[0] === "plan") {
      const keys = ["repositoryRoot", "manifestPath", "packId", "outputPath", "criticPacketIds", "approvalPairs", "verifyEvidencePath"];
      return (auditExact(request, keys) || auditExact(request, [...keys, "securityEvidencePath"]))
        && AUDIT_PACK_ID.test(request.packId ?? "") && request.outputPath === `scratch/audit-packs/${request.packId}`
        ? { verb: "plan" } : null;
    }
    if (args[0] === "verify") {
      if (!auditExact(request, ["repositoryRoot", "packPath"])) return null;
      return /^scratch\/audit-packs\/[a-z][a-z0-9-]{2,63}$/u.test(request.packPath)
        || /^specs\/[a-z][a-z0-9-]{2,63}\/evidence\/audit-packs\/[a-z][a-z0-9-]{2,63}$/u.test(request.packPath)
        ? { verb: "verify" } : null;
    }
    const pack = request.plan?.pack;
    if (!AUDIT_PACK_ID.test(pack?.featureId ?? "") || !AUDIT_PACK_ID.test(pack?.packId ?? "")
      || pack.outputPath !== `scratch/audit-packs/${pack.packId}`) return null;
    if (args[0] === "build") return auditExact(request, ["repositoryRoot", "plan"])
      ? { verb: "build", outputPath: pack.outputPath } : null;
    const outputPath = `specs/${pack.featureId}/evidence/audit-packs/${pack.packId}`;
    return auditExact(request, ["repositoryRoot", "plan", "outputPath"]) && request.outputPath === outputPath
      ? { verb: "publish", outputPath } : null;
  } catch { return null; }
}

function humanApprovalTraceArgs(args, root) {
  if (args[0] !== "--repo" || args[1] !== root || args.length % 2 !== 0) return false;
  const seen = new Set();
  for (let index = 2; index < args.length; index += 2) {
    const flag = args[index], value = args[index + 1];
    if (seen.has(flag)) return false;
    seen.add(flag);
    if (flag === "--commit" ? !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(value) : flag === "--format" ? !["table", "json"].includes(value) : true) return false;
  }
  return true;
}

// C19 F2b: the closed analysis-run shape -- `--root` (`.` or the exact root), then optionally one
// `--commit` (HEAD or a 7-40 char lowercase hex sha) and one `--timeout-seconds` (1..1800, digits only), any order.
function sanctionedAnalysisRunArgs(args, root) {
  if (args.length % 2 !== 0) return false;
  const seen = new Set();
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index], value = args[index + 1];
    if (seen.has(flag)) return false;
    seen.add(flag);
    if (flag === "--root" ? !(value === "." || exactRoot(args, root, index))
      : flag === "--commit" ? !(value === "HEAD" || /^[0-9a-f]{7,40}$/u.test(value))
        : flag === "--timeout-seconds" ? !(/^[0-9]{1,4}$/u.test(value) && Number(value) >= 1 && Number(value) <= 1800)
          : true) return false;
  }
  return seen.has("--root");
}

function designCourseRelativePath(value) {
  return typeof value === "string" && value.length <= 240 && !/[\\:\0]/u.test(value)
    && value.split("/").every((part) => part && !part.startsWith(".") && part !== "scratch" && part !== "node_modules");
}

// The coordinator owns content/provenance validation and exclusive output CAS.
// This guard admits only its exact current course, with physically bound inputs
// and output names; this is no authority to approve or sign a package.
function physicalDesignCoursePath(root, path, { required = false, file = true } = {}) {
  if (!designCourseRelativePath(path)) return false;
  let current = root;
  const parts = path.split("/");
  try {
    for (let index = 0; index < parts.length; index += 1) {
      current = join(current, parts[index]);
      let info;
      try { info = lstatSync(current); }
      catch (error) { if (error.code === "ENOENT") return !required; throw error; }
      if (info.isSymbolicLink() || realpathSync(current) !== current
        || (index < parts.length - 1 ? !info.isDirectory() : file ? !info.isFile() : !info.isDirectory())) return false;
    }
    return true;
  } catch { return false; }
}

function designCourseInputDigest(root, path, digest) {
  return DESIGN_COURSE_SHA.test(digest ?? "") && physicalDesignCoursePath(root, path, { required: true })
    && createHash("sha256").update(readFileSync(join(root, path))).digest("hex") === digest;
}

function sanctionedDesignCourseArgs(args, root) {
  try {
    if (!isAbsolute(root) || resolve(root) !== root || realpathSync(root) !== root || !lstatSync(root).isDirectory()) return false;
    const observed = readDesignCourseState(root);
    if (observed.status !== "ok") return false;
    const state = observed.state;
    const submitted = state.planSubmission;
    const featureId = state.activeFeature?.id;
    if (state.planApproved !== false || state.activeFeature?.phase !== "design" || state.activeFeature?.planPath !== submitted?.planPath
      || !DESIGN_COURSE_ID.test(featureId ?? "") || submitted?.featureId !== featureId
      || !["feature", "epic"].includes(submitted?.profile)
      || !designCourseRelativePath(submitted.planPath) || !designCourseRelativePath(submitted.specPath)
      || !DESIGN_COURSE_SHA.test(submitted.planSha256 ?? "") || !DESIGN_COURSE_SHA.test(submitted.specSha256 ?? "")) return false;
    if (args[0] === "--inspect") {
      return args.length === 5 && exactRoot(args, root, 1) && args[3] === "--runner" && VALID_RUNNERS.has(args[4]);
    }
    const runV2 = args[0] === "--run-v2";
    let index = runV2 ? 1 : 0;
    const take = (flag, check) => {
      if (args[index] !== flag || typeof args[index + 1] !== "string" || !check(args[index + 1])) return false;
      index += 2; return true;
    };
    let runner; let stage;
    if (!take("--root", value => value === root) || !take("--runner", value => {
      runner = value; return VALID_RUNNERS.has(value);
    })) return false;
    if (!runV2 && !take("--stage", value => { stage = value; return ["advisor", "readiness"].includes(value); })) return false;
    const authoringDispatchId = state.continuity?.queueHead?.dispatch?.dispatchId
      ?? state.continuity?.queueHead?.dispatchId ?? state.continuity?.queueHead?.dispatch?.id;
    const prefix = `evidence/design-course/${featureId}/${runner}`;
    if (!DESIGN_COURSE_ID.test(authoringDispatchId ?? "")
      || !take("--feature-id", value => value === featureId)
      || !take("--authoring-dispatch-id", value => value === authoringDispatchId)
      || !take("--profile", value => value === submitted.profile)
      || !take("--output-prefix", value => value === prefix && physicalDesignCoursePath(root, value))) return false;
    const directory = dirname(submitted.specPath).split(sep).join("/");
    const expectedPaths = { input: `${directory}/design-input.md`, prd: submitted.planPath, spec: submitted.specPath,
      design: `${directory}/design.md`, traceability: `${directory}/traceability.md` };
    const paths = new Set();
    for (const name of DESIGN_COURSE_SOURCES) {
      if (args[index] !== "--source" || args[index + 1] !== name || args[index + 2] !== expectedPaths[name]
        || paths.has(args[index + 2]) || !designCourseInputDigest(root, args[index + 2], args[index + 3])
        || (name === "prd" && args[index + 3] !== submitted.planSha256)
        || (name === "spec" && args[index + 3] !== submitted.specSha256)) return false;
      paths.add(args[index + 2]); index += 4;
    }
    if (stage === "advisor") return args[index] === "--execute" && index + 1 === args.length;
    if (!take("--readiness-dispatch-id", value => DESIGN_COURSE_ID.test(value) && value !== authoringDispatchId)
      || !take("--queue-revision", value => /^(0|[1-9][0-9]*)$/u.test(value) && Number.isSafeInteger(Number(value))
        && Number(value) === state.continuity?.revision)
      || !take("--receipt", value => value === `${prefix}.readiness.json` && physicalDesignCoursePath(root, value))
      || !take("--preparation", value => value === `${prefix}.preparation.json`
        && physicalDesignCoursePath(root, value, { required: !runV2 }))) return false;
    if (runV2 && !take("--package", value => value === `${prefix}.package.json` && physicalDesignCoursePath(root, value))) return false;
    if (runner === "codex" && (!take("--session-id", value => /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/u.test(value))
      || !take("--descriptor-sha256", value => DESIGN_COURSE_SHA.test(value)))) return false;
    if (runV2) {
      const takeReference = (flag, path) => {
        if (args[index] !== flag || args[index + 1] !== path || !designCourseInputDigest(root, path, args[index + 2])) return false;
        index += 3; return true;
      };
      if (runner === "codex") {
        if (!takeReference("--disposition", `${prefix}.disposition.json`)
          || !takeReference("--revisions", `${prefix}.revisions.json`)) return false;
      } else if (!takeReference("--exception-rationale", `${prefix}.exception-rationale.txt`)) return false;
      if (args[index] === "--advisor-result" && !takeReference("--advisor-result", `${prefix}.advisor-result.json`)) return false;
    }
    return args[index] === "--execute" && index + 1 === args.length;
  } catch { return false; }
}

// D64 (catalogue-admit-prescribed-lifecycle-verbs): closed argument grammars for the fixed installed entry points the
// Pipeline prescribes before the first implementation dispatch. Each grammar mirrors the script's OWN argv parser, pins
// the root to the observed root, bounds every value, and admits nothing the script would not accept; a producer-derived
// value flag (a time, a digest, a runner, a model) is never admitted. Inputs must be physical regular files, an output
// must be a new .json under specs/, evidence/ or docs/, so none of these is a general write primitive.
const MODEL_ROLE_ROUTE = /^[a-z0-9][a-z0-9._-]{0,127}$/u;
const NATIVE_SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const RECEIPT_OUT = /^(?:specs|evidence|docs)\/[A-Za-z0-9._/-]{1,200}\.json$/u;
const FINDING_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/u;
const REQUESTED_ROUTE = /^[A-Za-z0-9][\x21-\x7e]{0,127}$/u;
const OBSERVED_IDENTITY = /^[A-Za-z0-9][A-Za-z0-9._:[\]-]{0,127}$/u;
// K128/D247: the typed fallback route is the only one that may name a requested route and an observed identity, and it names its
// reason code; the same pattern scripts/design-review-receipt.mjs checks.
const FALLBACK_REASON_CODE = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+){1,7}$/u;
const GIT_REVISION = /^[A-Za-z0-9][A-Za-z0-9._/~^@-]{0,127}$/u;
const GIT_OBJECT_ID = /^[a-f0-9]{7,64}$/u;

function sanctionedModelRoleDispatchSelectArgs(args, root) {
  const antigravity = args.length === 8;
  if (args.length !== 6 && !antigravity) return false;
  if (args[0] !== "--repo-root" || args[1] !== root || args[2] !== "--runner" || args[4] !== "--task-route") return false;
  if (!["codex", "claude", "antigravity"].includes(args[3]) || (args[3] === "antigravity") !== antigravity) return false;
  return MODEL_ROLE_ROUTE.test(args[5])
    && (!antigravity || (args[6] === "--host-session-id" && NATIVE_SESSION_ID.test(args[7])));
}

function sanctionedRegisterFeaturePackageArgs(allArgs, root) {
  // D41: a sole `--help` prints the evidence route; it takes no root and combines with nothing.
  if (allArgs.length === 1 && allArgs[0] === "--help") return true;
  // C28c: a trailing `--stage` (stage exactly the printed commitPaths, never commit) combines with every root form; the form before it is judged as before.
  const staged = allArgs.length > 2 && allArgs.at(-1) === "--stage" ? allArgs.slice(0, -1) : allArgs;
  // C30J-J14: the lineage and the delta request forms take ONE trailing `--feature <feature id>` (a lowercase id of the registrar's own shape, never a path), also before `--stage`; no other verb takes it.
  const selected = staged.length >= 6 && staged.at(-2) === "--feature" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(staged.at(-1))
    && ["--add-review-lineage", "--add-delta-request", "--write-delta-skeleton"].includes(staged[2]);
  const args = selected ? staged.slice(0, -2) : staged;
  if (!exactRoot(args, root, 0)) return false;
  if (args.length === 2) return true;
  if (args.length === 3) return args[2] === "--add-review-unit";
  // PF-94: the lineage form names one 32-character lowercase hex packet id (never a path, never a dash-start value).
  const relativeInput = (value) => typeof value === "string" && value !== ""
    && !value.startsWith("-") && !value.startsWith("/") && !/^[A-Za-z]:/u.test(value) && !value.includes("\\") && !value.split("/").includes("..");
  if (args.length === 5) {
    if (args[2] === "--add-review-lineage") return args[3] === "--packet" && /^[a-f0-9]{32}$/u.test(args[4]);
    // C30d: the delta request form takes one trailing `--confirm-full-round` (the Coordinator's explicit yes to a full next round); no other form does.
    return args[2] === "--add-delta-request" && relativeInput(args[3]) && args[4] === "--confirm-full-round";
  }
  // PF-94: the delta request form names one repository-relative input file (same path rules as the diagnostic form).
  // D165-CDR: the diagnostic evidence form names one repository-relative path (no dash, no absolute path, no `..`).
  // The Verify evidence form (feature-close audit route) takes the same single repository-relative path.
  // ADR-0095: the Spec addendum form names the approval record; it registers only what a private PO approval already covers.
  return args.length === 4 && ["--add-diagnostic-evidence", "--add-delta-request", "--write-delta-skeleton", "--add-verify-evidence", "--add-spec-addendum"].includes(args[2]) && relativeInput(args[3]);
}

// D247: the observed review text becomes the report under the same design-course paths a receipt's inputs use.
const EXPORTED_REPORT_OUT = /^(?:specs|evidence|docs)\/[A-Za-z0-9._/-]{1,200}\.(?:md|txt)$/u;
function sanctionedDesignReviewReceiptArgs(args, root) {
  try {
    if (args[0] === "export-report") {
      return matchFlagSpec(args.slice(1), {
        requiredValue: { "--repo": (value) => value === root, "--out": (value) => EXPORTED_REPORT_OUT.test(value) && physicalDesignCoursePath(root, value) },
        optionalValue: { "--observation": (value) => /^[a-f0-9]{64}$/u.test(value) },
      });
    }
    if (args[0] !== "create") return false;
    const companions = [], findings = [], remainder = [];
    for (let index = 1; index < args.length; index += 1) {
      if (args[index] === "--companion" || args[index] === "--open-finding") {
        if (args[index + 1] === undefined) return false;
        (args[index] === "--companion" ? companions : findings).push(args[index + 1]);
        index += 1;
      } else remainder.push(args[index]);
    }
    // C20 w256: one superseding ADR binding already needs 8 companions (design, traceability, 6 binding files); the signed SourceSet bound is 64.
    if (companions.length > 32 || findings.length > 64
      || new Set(companions).size !== companions.length || new Set(findings).size !== findings.length) return false;
    const input = (path) => physicalDesignCoursePath(root, path, { required: true });
    if (!companions.every(input) || !findings.every((id) => FINDING_ID.test(id))) return false;
    return matchFlagSpec(remainder, {
      requiredValue: {
        "--repo": (value) => value === root,
        "--feature": (value) => DESIGN_COURSE_ID.test(value),
        "--report": input,
        "--prd": input,
        "--spec": input,
        "--out": (value) => RECEIPT_OUT.test(value) && physicalDesignCoursePath(root, value),
      },
      optionalValue: {
        "--previous": input,
        "--original-report": input,
        "--sources-at": (value) => /^[0-9a-f]{7,40}$/u.test(value),
        "--requested-route": (value) => REQUESTED_ROUTE.test(value),
        "--observed-identity": (value) => OBSERVED_IDENTITY.test(value),
        "--fallback-reason-code": (value) => FALLBACK_REASON_CODE.test(value),
      },
    });
  } catch { return false; }
}

// Read-only assessment forms, the documented help, and (D115, PO decision 2026-10-22) exactly one write form:
// `--root <root> --compile-summary`, which the script answers with the single fixed output
// project/architecture-decisions.compiled.json (it has no output flag). That output must stay physically sound: `project` must be
// a real directory (or absent) and the target a regular file (or absent), so the fixed write cannot be redirected by a link.
// --validate reads an arbitrary path and stays refused; --compile-summary combined with any other flag or argument stays refused.
const COMPILED_SUMMARY_OUT = "project/architecture-decisions.compiled.json";
// C20 w252 (G20-7, Antigravity greenfield): the architecture-decision skill tells the agent to validate each ADR sidecar and
// to compile the summary while drafting the design. `--validate` was not admitted at all and `--compile-summary --format json`
// was refused for its format flag, so every check ended in a human-override offer. `--validate` only reads one sidecar.
const ADR_SIDECAR = /^docs\/adr\/[A-Za-z0-9][A-Za-z0-9._-]{0,200}\.json$/u;
function adrSidecarPath(root, value) {
  if (typeof value !== "string" || value.includes("\0")) return false;
  const rel = posix.isAbsolute(value) || win32.isAbsolute(value)
    ? relative(root, value).split(sep).join("/")
    : value;
  return ADR_SIDECAR.test(rel) && !rel.split("/").some((part) => part === "." || part === "..")
    && (rel === value || resolve(root, rel) === value);
}
function sanctionedArchitectureBaselineArgs(args, root) {
  if (args.includes("--validate")) {
    return args.length === 2 && args[0] === "--validate" && adrSidecarPath(root, args[1]);
  }
  if (args.includes("--compile-summary")) {
    const base = args.length >= 3 && args[0] === "--root" && args[1] === root && args[2] === "--compile-summary";
    const format = args.length === 3 || (args.length === 5 && args[3] === "--format" && (args[4] === "json" || args[4] === "text"));
    return base && format && physicalDesignCoursePath(root, COMPILED_SUMMARY_OUT);
  }
  if (args.length === 1) return args[0] === "--help" || args[0] === "-h";
  const matched = matchFlagSpec(args, {
    requiredValue: { "--root": (value) => value === root },
    optionalValue: {
      "--format": (value) => value === "json" || value === "text",
      "--diff": (value) => GIT_REVISION.test(value) && !value.includes(".."),
      "--from": (value) => GIT_OBJECT_ID.test(value),
      "--through": (value) => GIT_OBJECT_ID.test(value),
    },
  });
  if (!matched) return false;
  const has = (flag) => args.includes(flag);
  return !(has("--diff") && (has("--from") || has("--through"))) && has("--from") === has("--through");
}

// C20 w253 (G20-26): scripts/create-adr.mjs writes exactly docs/adr/draft-<slug>.md and .json (status `proposed`; it has no output flag,
// no status flag and no path flag) or, with --refresh, recomputes that sidecar's digest. Two closed argv shapes bound to this root; the
// script validates its own inputs again and refuses with a repair. Slug/modules/supersedes are path-safe tokens, the title is free text
// without control characters, so none of them can name a file outside docs/adr.
const CREATE_ADR_SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/u;
const CREATE_ADR_MODULES = /^[a-z][a-z0-9-]{0,79}(?:,[a-z][a-z0-9-]{0,79}){0,31}$/u;
const CREATE_ADR_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
const CREATE_ADR_TITLE = (value) => typeof value === "string" && value.length > 0 && value.length <= 160
  && value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value);
function sanctionedCreateAdrArgs(args, root) {
  const rooted = { "--root": (value) => value === root, "--slug": (value) => CREATE_ADR_SLUG.test(value) };
  // C28 (plan gates): `--discard --reason "<why>"` writes ONE record under docs/adr/discarded/ and leaves the draft as history. Exactly --root,
  // --slug, --discard and a one-line reason of 1 to 300 characters; it never mixes with --refresh or any title/scope flag.
  if (args.includes("--discard")) {
    return !args.includes("--refresh") && matchFlagSpec(args, {
      required: { "--discard": true },
      requiredValue: { ...rooted, "--reason": (value) => typeof value === "string" && value.length > 0 && value.length <= 300 && value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value) },
    });
  }
  // AC-112 (candidate 31, L4 stage 3): `--from-design` creates the drafts of the design's declared ADR paths; exactly --root and --from-design, no slug, title or other flag.
  if (args.includes("--from-design")) return matchFlagSpec(args, { required: { "--from-design": true }, requiredValue: { "--root": rooted["--root"] } });
  if (args.includes("--refresh") && !args.includes("--slug")) return matchFlagSpec(args, { required: { "--refresh": true }, requiredValue: { "--root": rooted["--root"] } });
  if (args.includes("--refresh")) return matchFlagSpec(args, { required: { "--refresh": true }, requiredValue: rooted });
  return matchFlagSpec(args, {
    requiredValue: { ...rooted, "--title": CREATE_ADR_TITLE },
    optionalValue: {
      "--scope": (value) => value === "project" || value === "global",
      "--modules": (value) => CREATE_ADR_MODULES.test(value),
      "--supersedes": (value) => CREATE_ADR_ID.test(value),
      "--date": (value) => /^\d{4}-\d{2}-\d{2}$/u.test(value),
    },
  });
}

// C20 w256 (G20-23): scripts/bind-adr-proposals.mjs writes only the binding files next to the named design carrier and the bindings block
// inside it (it has no output, status or authority flag; it validates its own inputs again and refuses with a repair). One closed argv
// shape bound to this root: --feature, --carrier (.md), --selection (.json) once each, --draft one to sixteen times, order-free.
const BIND_ADR_RELATIVE = /^[A-Za-z0-9_@][A-Za-z0-9._@/-]{0,239}$/u;
const bindAdrPath = (extension) => (value) => typeof value === "string" && BIND_ADR_RELATIVE.test(value) && value.endsWith(extension)
  && value.split("/").every((part) => part !== "" && !part.startsWith("."));
function sanctionedBindAdrProposalsArgs(args, root) {
  const drafts = args.filter((token, index) => token === "--draft" && index % 2 === 0);
  if (drafts.length < 1 || drafts.length > 16) return false;
  const named = [];
  const rest = [];
  for (let index = 0; index < args.length; index += 2) {
    if (args[index] === "--draft") named.push(args[index + 1]); else rest.push(args[index], args[index + 1]);
  }
  if (rest.includes(undefined) || named.includes(undefined) || new Set(named).size !== named.length || !named.every((slug) => CREATE_ADR_SLUG.test(slug))) return false;
  return matchFlagSpec(rest, {
    requiredValue: {
      "--root": (value) => value === root,
      "--feature": (value) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(value),
      "--carrier": bindAdrPath(".md"),
      "--selection": bindAdrPath(".json"),
    },
  });
}

// AC-245 (D139): scripts/dispatch-recovery.mjs keeps ONE bounded recovery state file per dispatch under
// <root>/evidence (it validates its own inputs and refuses with a repair). Admitted as exactly three argv shapes,
// all bound to this root; the packet and result are repository-relative regular .json paths without a dot segment.
const RECOVERY_DISPATCH_ID = /^[a-z0-9][a-z0-9._-]{0,79}$/u;
const RECOVERY_INPUT = /^(?:scratch|evidence)\/[A-Za-z0-9][A-Za-z0-9._/-]{0,200}\.json$/u;
function sanctionedDispatchRecoveryArgs(args, root) {
  if (!exactRoot(args, root, 1)) return false;
  const rest = args.slice(3);
  if (args[0] === "inspect") return rest.length === 2 && rest[0] === "--dispatch-id" && RECOVERY_DISPATCH_ID.test(rest[1]);
  if (args[0] === "clear") {
    return rest[0] === "--dispatch-id" && RECOVERY_DISPATCH_ID.test(rest[1] ?? "")
      && (rest.length === 2 || (rest.length === 3 && rest[2] === "--discard-corrupt"));
  }
  if (args[0] !== "record") return false;
  const input = (value) => RECOVERY_INPUT.test(value ?? "") && !value.split("/").some((part) => part === "." || part === "..");
  return rest[0] === "--packet" && input(rest[1]) && rest[2] === "--result" && input(rest[3])
    && (rest.length === 4 || (rest.length === 6 && rest[4] === "--expected-attempts" && /^(?:0|[1-9][0-9]{0,2})$/u.test(rest[5])));
}

import { DURABLE_EVIDENCE_SCRIPT, MODEL_ROLE_BOOTSTRAP_SCRIPT, ANTIGRAVITY_NATIVE_DISPATCH_PREPARE_SCRIPT, CODEX_NATIVE_DISPATCH_PREPARE_SCRIPT, AGY_NATIVE_INTEGRATE_SCRIPT, HOST_COMMIT_RECOVER_SCRIPT, ROUTINE_REPAIR_SCRIPT, SECURITY_GATE_CONFIGURE_SCRIPT, REPOSITORY_MODE_PROMOTE_SCRIPT, SESSION_AUTHORITY_REPAIR_SCRIPT, PROOF_WAIT_SCRIPT } from "./constants.mjs";

// K152 (G7): scripts/model-role-bootstrap.mjs mirrors its own parser (model-role-bootstrap.mjs main): exactly
// `--repo-root <this root> --runner <runner>` and, with the runner's native session, a final `--host-session-id <id>`.
function sanctionedModelRoleBootstrapArgs(args, root) {
  if (args.length !== 4 && args.length !== 6) return false;
  if (args[0] !== "--repo-root" || args[1] !== root || args[2] !== "--runner") return false;
  if (!["codex", "claude", "antigravity"].includes(args[3])) return false;
  return args.length === 4 || (args[4] === "--host-session-id" && NATIVE_SESSION_ID.test(args[5]));
}

// K152 (G7): scripts/antigravity-native-dispatch-prepare.mjs accepts exactly `prepare --root <root> --request <json>`
// (its requestFromArgv). The request is a repository-relative .json under scratch/ or evidence/ with no dot segment.
const NATIVE_DISPATCH_REQUEST = /^(?:scratch|evidence)\/[A-Za-z0-9][A-Za-z0-9._/-]{0,200}\.json$/u;
function sanctionedAntigravityNativeDispatchPrepareArgs(args, root) {
  return args.length === 5 && args[0] === "prepare" && args[1] === "--root" && args[2] === root
    && args[3] === "--request" && NATIVE_DISPATCH_REQUEST.test(args[4])
    && !args[4].split("/").some((part) => part === "." || part === "..");
}

// G20-63: scripts/codex-native-dispatch-prepare.mjs accepts exactly `prepare --root <root> --briefing <md>` (its argvRequest). The briefing is a
// repository-relative scratch/*.md file (what `dispatch-briefing.mjs build --out` writes) with no dot segment.
const CODEX_DISPATCH_BRIEFING = /^scratch\/[A-Za-z0-9][A-Za-z0-9._/-]{0,200}\.md$/u;
function sanctionedCodexNativeDispatchPrepareArgs(args, root) {
  return args.length === 5 && args[0] === "prepare" && args[1] === "--root" && args[2] === root
    && args[3] === "--briefing" && CODEX_DISPATCH_BRIEFING.test(args[4])
    && !args[4].split("/").some((part) => part === "." || part === "..");
}

// D165 (S1): the brownfield adoption route. Each script is admitted as exact argv shapes only; `architecture-adoption.mjs apply`
// is admitted only in its signed shape (C20 w252, below), never with a chat approval. Every flag is single-use except `prepare --scope` (at most 8, handled by a pre-pass
// because matchFlagSpec refuses repeats). The fitness script ignores unknown flags itself, so this catalogue is the strict side.
const ADOPTION_MAX_SCOPES = 8;
const ADOPTION_TEXT = /^[A-Za-z0-9][A-Za-z0-9 ._:,+@/()-]{0,400}$/u;
const ADOPTION_OUT = /^scratch\/[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/u;
const ADOPTION_SIGNED_FILE = /^scratch\/[A-Za-z0-9][A-Za-z0-9._/-]{0,200}\.json$/u;
function adoptionScope(value) {
  if (typeof value !== "string" || value.startsWith("/") || !/^[A-Za-z0-9._][A-Za-z0-9._/-]{0,200}$/u.test(value)) return false;
  const parts = value.split("/");
  if (parts[parts.length - 1] === "") parts.pop();
  return parts.length > 0 && !parts.some((part) => part === "" || part === "." || part === "..");
}
// A path under scratch/ with no dot segment whose existing prefix is physical (no link) and whose target is absent or a regular file.
function adoptionPhysicalOut(root, value) {
  const parts = value.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return false;
  let current = root;
  try {
    for (let index = 0; index < parts.length; index += 1) {
      current = join(current, parts[index]);
      let info;
      try { info = lstatSync(current); } catch (error) { if (error.code === "ENOENT") return true; throw error; }
      if (info.isSymbolicLink() || realpathSync(current) !== current
        || (index < parts.length - 1 ? !info.isDirectory() : !info.isFile())) return false;
    }
    return true;
  } catch { return false; }
}
// A local copy of architecture-fitness.mjs's EVALUATION_MODES: the guard runs on every tool call and must not import the
// evaluator. A test pins this list to the script's own export so the two cannot drift apart.
export const FITNESS_EVALUATION_MODES = Object.freeze(["planning", "dispatch", "candidate", "pre-close", "push", "ci"]);
function sanctionedArchitectureAdoptionToolArgs(script, args, root) {
  const rootFlag = { "--root": (value) => value === root };
  if (script === ARCHITECTURE_MEASURE_SCRIPT) return matchFlagSpec(args, { requiredValue: rootFlag, optional: { "--apply": true } });
  if (script === ARCHITECTURE_FITNESS_SCRIPT) {
    // 17 (Toolbox + PO 2026-11-01, "a user repo must be able to analyse"): the read-only evaluation with an explicit mode
    // and a candidate path list, e.g. `--mode planning --json --diff docs/a.md specs/x/`. `--diff` takes one or more
    // repository-relative paths (the script reads every following word that does not start with `--`); each path has no dot
    // segment and no leading slash. Only evaluation modes the script itself lists are admitted. `--checkpoint`, `--qualify`
    // and `--commit` (a materialised-model qualification) stay outside the catalogue.
    const diffAt = args.indexOf("--diff");
    let rest = args, diffPaths = [];
    if (diffAt !== -1) {
      let end = diffAt + 1;
      while (end < args.length && !args[end].startsWith("--")) end += 1;
      diffPaths = args.slice(diffAt + 1, end);
      rest = [...args.slice(0, diffAt), ...args.slice(end)];
      const FITNESS_DIFF_PATH = /^[A-Za-z0-9._][A-Za-z0-9._/@+-]{0,239}$/u;
      if (diffPaths.length === 0 || diffPaths.length > 64 || args.indexOf("--diff", diffAt + 1) !== -1
        || diffPaths.some((value) => !FITNESS_DIFF_PATH.test(value) || value.split("/").some((part) => part === "." || part === ".."))) return false;
    }
    return matchFlagSpec(rest, {
      requiredValue: rootFlag,
      optionalValue: { "--mode": (value) => FITNESS_EVALUATION_MODES.includes(value) },
      optional: { "--check": true, "--json": true },
    });
  }
  const rest = args.slice(1);
  if (["propose", "status", "check"].includes(args[0])) return matchFlagSpec(rest, { requiredValue: rootFlag, optional: { "--json": true } });
  // C20 w252 (G20-5): the signed apply. D165 S1 kept `apply` out of the catalogue, so the agent needed a human-override
  // ceremony (two more PO commands and a second signature) to record a decision the PO had just signed. The script
  // verifies the Ed25519 proof against the request itself (verifyAdoptionAuthority, requireCurrent) and binds every
  // field to the signed subject digest, so the agent cannot change what was signed. Only this exact shape is admitted:
  // a scratch/ request and proof, no --chat-approval (an attribution record, not a proof), no --by (EL-36), no
  // --scope/--rationale/--decision-ref (they are read from the signed request).
  if (args[0] === "apply") {
    const signedFile = (value) => ADOPTION_SIGNED_FILE.test(value) && adoptionPhysicalOut(root, value);
    return matchFlagSpec(rest, {
      requiredValue: {
        ...rootFlag,
        "--decision": (value) => value === "approved-scoped" || value === "partial",
        "--request": signedFile,
        "--proof": signedFile,
      },
      optional: { "--json": true },
    });
  }
  if (args[0] !== "prepare") return false;
  const others = [];
  let scopes = 0;
  for (let i = 0; i < rest.length; i += 1) {
    if (rest[i] !== "--scope") { others.push(rest[i]); continue; }
    scopes += 1;
    if (scopes > ADOPTION_MAX_SCOPES || !adoptionScope(rest[i + 1])) return false;
    i += 1;
  }
  const text = (value) => ADOPTION_TEXT.test(value);
  return matchFlagSpec(others, {
    requiredValue: { ...rootFlag, "--decision": (value) => value === "approved-scoped" || value === "partial" },
    optionalValue: {
      "--expires": text, "--review-date": text, "--decision-ref": text, "--decided-at": text, "--rationale": text,
      "--out": (value) => ADOPTION_OUT.test(value) && adoptionPhysicalOut(root, value),
    },
    optional: { "--json": true },
  });
}

// D166-PH (PO 2026-10-27): exactly the read-only `plan` argv of phoenix-authority-revision.mjs; `apply` stays refused.
// The external --directory is absolute with no dot segment and no NUL; the proposal is a scratch|evidence .json; --out stays under scratch/.
function phoenixExternalDirectory(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 1024 && !value.includes("\0")
    && (posix.isAbsolute(value) || win32.isAbsolute(value)) && !value.split(/[\\/]/u).some((part) => part === "." || part === "..");
}
function sanctionedPhoenixRevisionArgs(args, root) {
  if (args[0] !== "plan") return false;
  const noDot = (value) => !value.split("/").some((part) => part === "." || part === "..");
  return matchFlagSpec(args.slice(1), {
    requiredValue: {
      "--repo-root": (value) => value === root,
      "--directory": phoenixExternalDirectory,
      "--proposal-file": (value) => NATIVE_DISPATCH_REQUEST.test(value) && noDot(value),
    },
    optionalValue: { "--out": (value) => ADOPTION_OUT.test(value) && adoptionPhysicalOut(root, value) },
  });
}

// W7 D197: the plugin's OWN routine-repair verb. The closed D194 list must stay reachable exactly when the lifecycle is not ready, so
// its argv shapes are admitted here by exact match (never by prefix or basename): `list`, or `run <kind> --root <this root>
// --reason <non-empty one-line value>` plus the kind's own flags, each flag at most once, in any order.
const ROUTINE_REPAIR_KINDS = new Set(["heal", "stop-failure-aside", "settled-pending-aside", "move-aside", "slice-cancel"]);
const ROUTINE_REPAIR_CANCEL_CLASSES = new Set(["budget", "integrated-elsewhere"]);
function sanctionedRoutineRepairArgs(args, root) {
  if (args[0] === "list") return args.length === 1;
  if (args[0] !== "run" || !ROUTINE_REPAIR_KINDS.has(args[1])) return false;
  const kind = args[1];
  const values = new Map(), booleans = new Set(), positional = [];
  for (let index = 2; index < args.length; index += 1) {
    const token = args[index];
    if (token === "--root" || token === "--reason" || token === "--class") {
      const value = args[index + 1];
      if (typeof value !== "string" || value.startsWith("--") || values.has(token)) return false;
      values.set(token, value);
      index += 1;
    } else if (token === "--started" || token === "--no-goldfish-running") {
      if (booleans.has(token)) return false;
      booleans.add(token);
    } else if (token.startsWith("--")) return false;
    else positional.push(token);
  }
  const reason = values.get("--reason");
  if (values.get("--root") !== root
    || typeof reason !== "string" || reason.trim() === "" || reason.length > 500 || /[\u0000-\u001f\u007f]/u.test(reason)) return false;
  if (kind === "slice-cancel") {
    return positional.length === 1 && ROUTINE_REPAIR_CANCEL_CLASSES.has(values.get("--class")) && !booleans.has("--no-goldfish-running");
  }
  if (kind === "move-aside") {
    return positional.length === 0 && values.size === 2 && booleans.size === 1 && booleans.has("--no-goldfish-running");
  }
  // heal names --no-goldfish-running as its own next step when a member was left in flight (lib/routine-repair.mjs), so the flag has to be reachable here.
  if (kind === "heal") return positional.length === 0 && values.size === 2 && !booleans.has("--started");
  return positional.length === 0 && values.size === 2 && booleans.size === 0;
}

// AC-164 (C18-1B): scripts/goldfish-host-commit-recover.mjs lands an uncommitted Goldfish result as one orchestrator commit.
// Admitted as exact argv shapes bound to this root: `plan --root <root>` or `apply --root <root> ... --expect-sha256 <64 hex>`, with
// optional --dispatch-id (once) and repeated --allowed-path / --path (repository-relative or absolute, no dot segment).
// The script validates its own inputs and refuses with a typed code; `--expect-sha256` is required for apply and refused for plan.
const HOST_COMMIT_RECOVER_DISPATCH_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/u; // briefed ids are upper case (e.g. C18-1B-...)
function sanctionedHostCommitRecoverArgs(args, root) {
  if ((args[0] !== "plan" && args[0] !== "apply") || !exactRoot(args, root, 1)) return false;
  const pathValue = (value) => typeof value === "string" && value.length > 0 && value.length <= 300 && !value.startsWith("-")
    && !/[\u0000-\u001f\u007f\\]/u.test(value) && !value.split("/").some((part) => part === "." || part === "..");
  // E1: --briefing / --handback (once each) name the generated briefing and the Goldfish's returned text for the record route; the
  // script itself restricts them to scratch/, evidence/ or specs/, so the guard only requires a relative path of the same shape.
  let dispatchId = false, expect = false, briefing = false, handback = false;
  for (let index = 3; index < args.length; index += 2) {
    const flag = args[index], value = args[index + 1];
    if (flag === "--dispatch-id" && !dispatchId && HOST_COMMIT_RECOVER_DISPATCH_ID.test(value ?? "")) dispatchId = true;
    else if (flag === "--briefing" && !briefing && pathValue(value) && !value.startsWith("/")) briefing = true;
    else if (flag === "--handback" && !handback && pathValue(value) && !value.startsWith("/")) handback = true;
    else if (flag === "--expect-sha256" && !expect && args[0] === "apply" && /^[a-f0-9]{64}$/u.test(value ?? "")) expect = true;
    else if (!((flag === "--allowed-path" || flag === "--path") && pathValue(value))) return false;
  }
  return args[0] === "plan" ? !expect : expect;
}

// C20 G20-8 B (M4b): scripts/agy-native-integrate.mjs takes over a native Goldfish's branch worktree result. Exact argv only:
// `plan --root <root> --branch <subagent-...> --allowed-path <p>...` or the same with `apply` and one `--expect-sha256 <64 hex>`.
// plan writes nothing; apply changes the working tree only (never the index, HEAD or a ref), all-or-nothing.
// C28C: `apply` may add one `--commit-dispatch-id <id>`: it then also runs the recovery route's own plan and apply (the ordinary dispatch-trailer commit of
// exactly the paths this apply wrote). C29 R5 (ADR-0099): apply may instead add one `--keep-authorship <id>`, a fast-forward to the child's own
// commits after the script checked base == HEAD and each commit's `Dispatch: <id> (goldfish)` trailer. The two flags exclude each other. These are
// the only ways this lane reaches HEAD; plan never does.
function sanctionedAgyNativeIntegrateArgs(args, root) {
  if ((args[0] !== "plan" && args[0] !== "apply") || !exactRoot(args, root, 1)) return false;
  const pathValue = (value) => typeof value === "string" && value.length > 0 && value.length <= 300 && !value.startsWith("-") && !value.startsWith("/")
    && !/[\u0000-\u001f\u007f\\]/u.test(value) && !value.split("/").some((part) => part === "" || part === "." || part === "..");
  // C30d: the two files of the one-call route (take-over, commit and typed attested record). They are the recovery route's own inputs: repository-relative, under scratch/, evidence/ or specs/.
  const inputFile = (value) => pathValue(value) && /^(?:scratch|evidence|specs)\/[A-Za-z0-9._/-]+$/u.test(value);
  let branch = false, expect = false, commit = false, commitFlag = null, briefing = false, handback = false, allowedCount = 0;
  for (let index = 3; index < args.length; index += 2) {
    const flag = args[index], value = args[index + 1];
    if (flag === "--branch" && !branch && /^subagent-[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/u.test(value ?? "")) branch = true;
    else if (flag === "--expect-sha256" && !expect && args[0] === "apply" && /^[a-f0-9]{64}$/u.test(value ?? "")) expect = true;
    else if ((flag === "--commit-dispatch-id" || flag === "--keep-authorship") && !commit && args[0] === "apply" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/u.test(value ?? "")) { commit = true; commitFlag = flag; }
    else if (flag === "--briefing" && !briefing && args[0] === "apply" && inputFile(value)) briefing = true;
    else if (flag === "--handback" && !handback && args[0] === "apply" && inputFile(value)) handback = true;
    else if (flag === "--allowed-path" && pathValue(value) && allowedCount < 50) allowedCount += 1;
    else return false;
  }
  return branch && allowedCount > 0 && (args[0] === "apply" ? expect : !expect) && briefing === handback && (!briefing || commitFlag === "--commit-dispatch-id");
}

// G20-20: only the read-only verbs, each with exactly its own flags: `inspect --root <root>`, `inspect-aside --root <root>
// --aside <name>`, `wait --root <root> [--timeout <1-600>]`. Every mutating verb (heal, move-aside, release-lock, take-over) stays
// outside this lane.
function sanctionedSessionAuthorityRepairReadArgs(args, root) {
  if (args[1] !== "--root" || args[2] !== root) return false;
  if (args[0] === "inspect") return args.length === 3;
  if (args[0] === "inspect-aside") return args.length === 5 && args[3] === "--aside" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(args[4] ?? "") && !args[4].includes("..");
  if (args[0] === "wait") return args.length === 3 || (args.length === 5 && args[3] === "--timeout" && /^(?:[1-9][0-9]{0,2})$/u.test(args[4] ?? "") && Number(args[4]) <= 600);
  return false;
}

// C20 G20-30: scripts/proof-wait.mjs observes one named proof file (read-only, never prints it, never verifies it). Exact argv only:
// `--root <root> --proof <scratch/<name>proof<name>.json | /abs/proof-<64 hex>.json> [--timeout <1-600>] [--subject <64 hex>]`, no dot segment, no backslash.
function sanctionedProofWaitArgs(args, root) {
  if (args[0] !== "--root" || args[1] !== root || args[2] !== "--proof" || typeof args[3] !== "string") return false;
  const proof = args[3];
  if (proof.length > 400 || /[\u0000-\u001f\u007f\\]/u.test(proof) || proof.split("/").some((part) => part === "." || part === "..")) return false;
  const shaped = proof.startsWith("/") ? /\/proof-[a-f0-9]{64}\.json$/u.test(proof) : /^scratch\/[A-Za-z0-9._-]*proof[A-Za-z0-9._-]*\.json$/u.test(proof);
  if (!shaped) return false;
  // C20e G20-76: optionally `--subject <64 lowercase hex>` (the subject the wait ends for), only after `--timeout` when both are given.
  let at = 4;
  if (args[at] === "--timeout") {
    if (!/^(?:[1-9][0-9]{0,2})$/u.test(args[at + 1] ?? "") || Number(args[at + 1]) > 600) return false;
    at += 2;
  }
  if (args[at] === "--subject") {
    if (!/^[a-f0-9]{64}$/u.test(args[at + 1] ?? "")) return false;
    at += 2;
  }
  return args.length === at;
}

// PO 2026-11-09: asking a plugin script for its usage is admitted in every lifecycle state, before onboarding too. Only a script that really answers
// the flag is listed: one without a help branch would simply run its main, so a wildcard over scripts/ would execute mutating code. The list holds each
// script's own flags, and g23-read-help.test.mjs runs every entry in an empty directory and fails when a script with a help branch is missing here.
const BOTH_HELP_FLAGS = ["--help", "-h"], LONG_HELP_FLAG = ["--help"];
export const SCRIPTS_ANSWERING_HELP = new Map([
  // Candidate 33: audit-bundle, critic-split-merge, finish-feature and usage-ledger gained a help branch of their own (commit 48ca10b0a: --help and -h print the usage and exit zero),
  // so they are listed here; audit-bundle and finish-feature leave the list below (a script is on one list only).
  ...["antigravity-native-dispatch-prepare", "architecture-baseline", "audit-bundle", "audit-proof-followup", "check-evidence-drift", "critic-bare", "critic-split-merge", "design-review-receipt", "dispatch-briefing", "dispatch-budget-grant", "dispatch-model-exception", "finish-feature", "maintenance-red-check", "onboarding-init",
    "pipeline-state", "prepare-dispatch", "plan-runtime-projection-v2", "plan-runtime-projection-v3", "po-human-approval", "project-authority-migration", "project-onboarding-v3",
    "publication-readback", "push-init", "report-interruptions", "runner-profile-migration-v2", "runner-profile-migration-v3", "settings-allowlist-merge", "usage-ledger", "v3-bootstrap-authority",
    "validate-runner-profiles-v2", "wait-host-commit"].map((name) => [`${name}.mjs`, BOTH_HELP_FLAGS]),
  ...["check-backlog-done-predicate", "check-protected-delta", "close-coordinator", "codex-host-advisor-route", "critic-diagnostic-evidence", "critic-export-consent", "handover-rotate",
    "publish-evidence-run", "reconcile-backlog-delivery", "register-feature-package", "repair-map", "rotate-handover-sections", "run-codex-critic-isolation",
    "session-critic-finalizer", "verify-evidence-producer"].map((name) => [`${name}.mjs`, LONG_HELP_FLAG]),
]);
// PO tile 2026-11-09: these have no help branch but refuse `--help` as an unknown argument and print their usage, with a non-zero exit and no write
// (measured for each, and re-run by the same test). Only `--help`: `-h` was not measured for them.
export const SCRIPTS_PRINTING_USAGE_ON_HELP = new Set(["advisor-capability-preflight", "advisory-host-bridge", "agy-native-integrate", "agy-session-consent",
  "architecture-boundary-check", "audit-pack", "authority-restore", "bootstrap-trust-recovery", "capture-evidence", "change-control",
  "check-backlog-state", "check-completeness-vocabulary-doclint", "check-critic-bound-verify", "check-critic-skip-coverage", "check-po-gate-authority",
  "check-private-identifiers", "check-protected-path-integrity", "check-resume-consumption", "clean-candidate-run", "clone-hook-readiness",
  "codex-advisory-bootstrap", "codex-app-server-health", "codex-private-overlay-activation", "commit-msg-hook-install", "commit-pipeline-owned",
  "critic-correction-input-bindings", "critic-notes-write", "critic-t1-po-override", "dispatch-authorship-verify", "dispatch-record-liveness",
  "dispatch-record-write", "document-adapter", "document-binding", "durable-evidence", "evidence-viewer", "external-reference",
  "generate-architecture-overview", "generate-runbook", "github-issue-operations", "gitlab-forge-adapter", "goldfish-antigravity-host",
  "goldfish-host-commit-recover", "governance-authority", "governance-event", "governance-export", "governance-replay", "governance-replay-viewer",
  "guard-human-override", "guard-maintenance-window", "human-approval-trace", "human-authority-grant", "human-terminal-action",
  "model-family-approval-request", "model-role-bootstrap", "model-role-dispatch-select", "module-slice-proposal", "observation-governance-bootstrap",
  "onboarding-consent", "onboarding-consent-mark", "organization-policy", "phoenix-authority-approval", "po-approval-gate", "po-approval-request",
  "po-gate-profile-repair", "pre-commit-hook-install", "pre-push-hook-install", "private-overlay-activation", "project-reset", "public-baseline-diagnose",
  "publication-gate-evidence", "push-batch-executor", "push-gate-satisfiability", "push-prepare", "reconcile-backlog-ledger", "recover-sentinel-backlog",
  "refresh-mandatory-hooks", "release-preflight-cli", "remote-provisional-approval", "repository-freshness", "repository-mode-promote", "resume-hint",
  "routine-repair", "ruleset-freshness", "ruleset-freshness-host", "runner-capabilities", "sbom-discovery", "scratch-custody-check",
  "security-gate-configure", "session-authority-repair", "session-capability-diagnose", "session-cleanup", "session-power", "session-power-address-repair",
  "signing-ceremony", "toolchain-preflight", "worktree-create"].map((name) => `${name}.mjs`));
const PLUGIN_SCRIPTS_DIR = fileURLToPath(new URL("../../scripts", import.meta.url));

const flagsAnsweredBy = (name) => SCRIPTS_ANSWERING_HELP.get(name) ?? (SCRIPTS_PRINTING_USAGE_ON_HELP.has(name) ? LONG_HELP_FLAG : undefined);

function isAnsweredScriptHelp(script, args, options) {
  if (args.length !== 1 || typeof script !== "string") return false;
  const name = relativeUnderRoot(script, PLUGIN_SCRIPTS_DIR, { platform: options.platform ?? process.platform, lstatFn: options.lstatFn });
  return name !== null && flagsAnsweredBy(name)?.includes(args[0]) === true;
}

/** PO tile 2026-11-09: what a refusal owes a usage question on a plugin script that cannot answer it, instead of a sentence about the lifecycle; null for every other command. */
export function scriptHelpRefusalHint(command, root, options = {}) {
  const resolved = resolveSanctionedScriptInvocation(command, root, options);
  // Candidate 29 (AGY run 3, R7): `pipeline-state.mjs status` does not exist; the read-only state view is `inspect`.
  if (resolved !== null && resolved.script === PIPELINE_STATE_SCRIPT && resolved.args[0] === "status") {
    return `pipeline-state.mjs has no \`status\` command. The read-only view of the feature state is \`node ${PIPELINE_STATE_SCRIPT} inspect\`, run from the project root; it is admitted in every lifecycle state. This refusal is about the command name, not about the feature's lifecycle.`;
  }
  if (resolved === null || resolved.args.length !== 1 || !["--help", "-h"].includes(resolved.args[0])) return null;
  const name = relativeUnderRoot(resolved.script, PLUGIN_SCRIPTS_DIR, { platform: options.platform ?? process.platform, lstatFn: options.lstatFn });
  if (name === null || name === "" || name.includes("/") || !name.endsWith(".mjs")) return null;
  try { if (!lstatSync(join(PLUGIN_SCRIPTS_DIR, name)).isFile()) return null; } catch { return null; }
  const flags = flagsAnsweredBy(name);
  if (flags !== undefined) return `${name} answers ${flags.join(" and ")}, not ${resolved.args[0]}: ask with that flag. This refusal is about the flag, not about the feature's lifecycle.`;
  return `${name} has no usable help: ${resolved.args[0]} would start the script or be refused by it without a usage text, so it is refused here. This refusal is about that, not about the feature's lifecycle, and it offers no signature: it is not a write. Read the comment at the top of ${resolved.script} for its usage; the admitted read is \`head -n 40 ${resolved.script}\`.`;
}

function sanctionedLifecycleScriptArgs(script, typedArgs, root, options = {}) {
  // Every shape below compares its root argument byte for byte. `D:/x` and `D:\x` name one folder on Windows, so the check sees the canonical spelling; Linux keeps its one spelling.
  const args = typedArgs.map((arg) => (typeof arg === "string" && arg !== root && sameNativePath(arg, root, { platform: options.platform, lstatFn: options.lstatFn }) ? root : arg));
  if (isAnsweredScriptHelp(script, args, options)) return true;
  if (script === PROOF_WAIT_SCRIPT) return sanctionedProofWaitArgs(args, root);
  if (script === SESSION_AUTHORITY_REPAIR_SCRIPT) return sanctionedSessionAuthorityRepairReadArgs(args, root);
  if (script === HOST_COMMIT_RECOVER_SCRIPT) return sanctionedHostCommitRecoverArgs(args, root);
  if (script === AGY_NATIVE_INTEGRATE_SCRIPT) return sanctionedAgyNativeIntegrateArgs(args, root);
  if (script === ROUTINE_REPAIR_SCRIPT) return sanctionedRoutineRepairArgs(args, root);
  if (script === PHOENIX_AUTHORITY_REVISION_SCRIPT) return sanctionedPhoenixRevisionArgs(args, root);
  if (script === ARCHITECTURE_ADOPTION_SCRIPT || script === ARCHITECTURE_MEASURE_SCRIPT || script === ARCHITECTURE_FITNESS_SCRIPT) {
    return sanctionedArchitectureAdoptionToolArgs(script, args, root);
  }
  // The source CLI returns its static usage before parsing or reading signing state.
  if (script === PO_HUMAN_APPROVAL_SCRIPT) return args.length === 1 && ["--help", "-h"].includes(args[0]);
  if (script === AUDIT_PACK_SCRIPT) return ["plan", "verify"].includes(auditPackRequest(args, root)?.verb);
  // Q3: the read-only human-approval trace. One closed shape -- `--repo <this root>` plus optional `--commit <full oid>` and
  // `--format table|json`, each at most once. `--out` (the only write the script has) is deliberately not admitted here.
  if (script === HUMAN_APPROVAL_TRACE_SCRIPT) return humanApprovalTraceArgs(args, root);
  if (script === ANALYSIS_RUN_SCRIPT) return sanctionedAnalysisRunArgs(args, root);
  if (script === MODEL_ROLE_BOOTSTRAP_SCRIPT) return sanctionedModelRoleBootstrapArgs(args, root);
  if (script === ANTIGRAVITY_NATIVE_DISPATCH_PREPARE_SCRIPT) return sanctionedAntigravityNativeDispatchPrepareArgs(args, root);
  if (script === CODEX_NATIVE_DISPATCH_PREPARE_SCRIPT) return sanctionedCodexNativeDispatchPrepareArgs(args, root);
  if (script === DOC_READER_COURSE_SCRIPT) return sanctionedDocReaderCourseArgs(args, root, options);
  if (script === DESIGN_COURSE_SCRIPT) return sanctionedDesignCourseArgs(args, root);
  if (script === MODEL_ROLE_DISPATCH_SELECT_SCRIPT) return sanctionedModelRoleDispatchSelectArgs(args, root);
  // Read-only by construction: each prints a verdict and writes nothing. No other flag (the detector's --patterns-file included) is admitted.
  if (script === RUNNER_CAPABILITIES_SCRIPT) return args.length === 2 && args[0] === "--runner" && VALID_RUNNERS.has(args[1]);
  // The PRD path only: the script prints the slice proposal and writes nothing. Its optional --root is not admitted, the project root is the current directory.
  if (script === MODULE_SLICE_PROPOSAL_SCRIPT) return args.length === 2 && args[0] === "--prd" && /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*\.md$/u.test(args[1] ?? "") && !args[1].split("/").includes("..");
  if (script === CHECK_PRIVATE_IDENTIFIERS_SCRIPT || script === CHECK_PO_GATE_AUTHORITY_SCRIPT) return args.length === 2 && exactRoot(args, root, 0);
  if (script === DESIGN_REVIEW_RECEIPT_SCRIPT) return sanctionedDesignReviewReceiptArgs(args, root);
  if (script === REGISTER_FEATURE_PACKAGE_SCRIPT) return sanctionedRegisterFeaturePackageArgs(args, root);
  if (script === ARCHITECTURE_BASELINE_SCRIPT) return sanctionedArchitectureBaselineArgs(args, root);
  if (script === CREATE_ADR_SCRIPT) return sanctionedCreateAdrArgs(args, root);
  if (script === BIND_ADR_PROPOSALS_SCRIPT) return sanctionedBindAdrProposalsArgs(args, root);
  if (script === ONBOARDING_SCRIPT) return sanctionedOnboardingArgs(args, root, options);
  // NVA-K-DRIVERREACH: admitted read-only by exact argv shape (sanctionedDriverArgs() above)
  // -- grants no authority beyond ONBOARDING_SCRIPT's own admissions just above, since every
  // mutating step this driver spawns is itself re-checked against this same guard when it
  // runs, on its own terms, exactly as if an agent had typed it directly.
  if (script === DRIVER_SCRIPT) return sanctionedDriverArgs(args, root);
  // NVA-V4-PUSHDRIVER: same admission discipline as DRIVER_SCRIPT immediately above --
  // exact argv shape only (sanctionedPushInitArgs() above), grants no authority beyond what
  // push-init.mjs's own three read-only steps could already do if hand-typed one at a time.
  if (script === PUSH_INIT_SCRIPT) return sanctionedPushInitArgs(args, root);
  if (script === TRANSCRIPT_RECOVERY_SCRIPT) return sanctionedTranscriptRecoveryArgs(args, root);
  if (script === MIGRATION_SCRIPT) return sanctionedMigrationArgs(args, root);
  if (script === V3_BOOTSTRAP_AUTHORITY_SCRIPT) {
    return exactRoot(args, root, 0) && args.length === 2;
  }
  if (script === LAUNCH_SCRIPT) {
    return exactRoot(args, root, 0)
      && args[2] === "--barrier-sha256" && HEX.test(args[3] ?? "")
      && args[4] === "--activate" && args.length === 5;
  }
  if (script === READBACK_SCRIPT) return exactRoot(args, root, 0) && args.length === 2;
  // C20 w257 (G20-25): exactly `--root <this root>`; the script validates the manifest itself and refuses without writing.
  if (script === SECURITY_GATE_CONFIGURE_SCRIPT) return exactRoot(args, root, 0) && args.length === 2;
  // The one narrow calibration change the push and close notices name; the script needs a configured remote and writes only that value, the commit stays at the hook.
  if (script === REPOSITORY_MODE_PROMOTE_SCRIPT) return exactRoot(args, root, 0) && args[2] === "--to" && args[3] === "remote-tracked" && args.length === 4;
  // C20 w260 (G20-29): exactly `sync|check --root <this root>`; sync writes only under audit/ and never overwrites an entry.
  if (script === DURABLE_EVIDENCE_SCRIPT) return ["sync", "check"].includes(args[0]) && exactRoot(args, root, 1) && args.length === 3;
  if (script === START_PREFLIGHT_SCRIPT) return args.length === 0;
  if (script === PRE_PUSH_HOOK_INSTALL_SCRIPT) return args[0] === "--install" && args.length === 1;
  // ALF-C-P8-02B (AC-167): a freshly reset clone in `draft` must be able to run the two mandatory-hook
  // actions the preflight itself publishes, and nothing else. Each is ONE exact argv shape: the physical
  // plugin script, `--root <this root>` and -- provisioning only -- a final `--apply`. No other flag, no
  // other root, and no `--apply`-less or extra-argument variant is admitted.
  if (script === CLONE_HOOK_READINESS_SCRIPT) return exactRoot(args, root, 0) && args[2] === "--apply" && args.length === 3;
  if (script === REFRESH_MANDATORY_HOOKS_SCRIPT) return exactRoot(args, root, 0) && args.length === 2;
  if (script === OBSERVATION_GOVERNANCE_BOOTSTRAP_SCRIPT) return exactRoot(args, root, 0) && args.length === 2;
  // AC-123 (PF-21): the bootstrap's mandatory resume-hint read, exactly `inspect --root <this root>`, in every lifecycle state.
  if (script === fileURLToPath(new URL("../../scripts/resume-hint.mjs", import.meta.url))) {
    if (args[0] === "inspect") return exactRoot(args, root, 1) && args.length === 3;
    // Candidate 29 (AGY run 3, R7): `consume` and `query` record or read only whether this session received the card (observation,
    // no readiness/authority/approval effect; lib/resume-hint.mjs). The bootstrap tells the agent to run `consume` once delivery
    // begins, which in a draft project used to be refused as an opaque script. Exactly `<verb> --root <this root> --session-id <id>`.
    if (args[0] === "consume" || args[0] === "query") {
      return exactRoot(args, root, 1) && args.length === 5 && args[3] === "--session-id"
        && typeof args[4] === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(args[4]);
    }
    // 17: the bootstrap skill (pipeline-start step 7) tells an agent to capture the material input BEFORE a restart, in a session that is
    // not ready, and names exactly one argv shape for it: the card at the fixed path, consumed, no other flag. That shape is admitted in
    // every lifecycle state, nothing wider (no other card path, no other flag). `--help` is decided above, at the head of this function.
    return args[0] === "capture" && exactRoot(args, root, 1) && args.length === 6
      && args[3] === "--card-file" && args[4] === join(root, "project", ".resume-hint-input.json") && args[5] === "--consume-card";
  }
  // F6 is an obligatory read-only diagnosis after governance bootstrap reports failure.
  if (script === resolve(root, "harness/scripts/check-observation-governance.mjs")) return args.length === 0;
  // OBLIGROUTE-1. templates/prompts/agent-obligations.md SS5 tells every dispatched agent to
  // ASK which refusals can be lifted -- `node <plugin-root>/scripts/repair-map.mjs` -- rather
  // than read a static table, and the map's own `GUARD-LIFECYCLE-NOT-READY` row is the row an
  // agent needs precisely in the state this branch decides. Until this line the instruction was
  // unreachable in exactly that state: the answer to "am I stuck?" was itself blocked.
  //
  // Admitted as narrowly as the sibling above and for the same reason: this is the file that
  // stops an agent weakening the gate authorizing it, so the admission is one exact argv shape
  // -- the absolute path of THIS plugin's own repair-map.mjs (resolved from import.meta.url,
  // never a directory, prefix or wildcard) with NO arguments at all. That is the whole of its
  // interface: the script parses no subcommand and no flag, and reads its root from
  // CLAUDE_PROJECT_DIR/cwd, so every other argv is a shape it would ignore and this gate has no
  // reason to admit. `node --check <path>` and the sanctioned list stay the only `node` lanes.
  //
  // Read-only is a property of the script, not an assumption made here: repair-map.mjs calls
  // `eligibility()` (pure) and reaches `recordHumanGuardDenial()` only on the branch that
  // returns before `storage()` -- its own AC-5 test pins that it writes nothing.
  if (script === REPAIR_MAP_SCRIPT) return args.length === 0;
  if (script === DISPATCH_RECOVERY_SCRIPT) return sanctionedDispatchRecoveryArgs(args, root);
  // D31 / AC-115: the typed self-revert of an edited bound PRD/Spec. One closed shape per verb: `--root <this root>` and an
  // optional full-length `--commit` revision; the script itself refuses (no state written) unless the restored bytes hash to the approved digest.
  if (script === AUTHORITY_RESTORE_SCRIPT) {
    return ["inspect", "restore"].includes(args[0]) && exactRoot(args, root, 1)
      && (args.length === 3 || (args[3] === "--commit" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(args[4] ?? "") && args.length === 5));
  }
  if (script === SESSION_CAPABILITY_DIAGNOSE_SCRIPT) return args[0] === "--repo" && args[1] === root && args.length === 2;
  if (script === SESSION_CLEANUP_SCRIPT) return sanctionedSessionCleanupArgs(args, root);
  if (script === SESSION_CRITIC_FINALIZER_SCRIPT) return sanctionedSessionCriticFinalizerArgs(args, root);
  if (script === DISPATCH_RECORD_WRITE_SCRIPT) return sanctionedDispatchRecordAttestedWriterArgs(args, root);
  if (script === PIPELINE_STATE_SCRIPT) {
    // Explicit public prose publication; exact no-argument form only. This
    // remains subject to READY and all outer command/write policies.
    if (args[0] === "update-public-handover") return args.length === 1;
    return sanctionedPipelineStateArgs(args, root);
  }
  if (script === PO_PROFILE_REPAIR_SCRIPT) return sanctionedPoProfileRepairArgs(args, root);
  if (script === PROJECT_AUTHORITY_MIGRATION_SCRIPT) {
    return sanctionedProjectAuthorityMigrationArgs(args, root);
  }
  if (script === HUMAN_OVERRIDE_SCRIPT) return sanctionedHumanOverrideArgs(args, root);
  if (script === PRIVATE_OVERLAY_SCRIPT) {
    return args[0] === "route"
      && args[1] === "--project-root"
      && args[2] === root
      && args.length === 3;
  }
  if (script === HOST_REPOSITORY_INIT_SCRIPT) {
    if (args[0] === "plan") return exactRoot(args, root, 1) && args.length === 3;
    return args[0] === "apply"
      && exactRoot(args, root, 1)
      && args[3] === "--plan-sha256" && HEX.test(args[4] ?? "")
      && args[5] === "--activate" && args.length === 6;
  }
  if (script === ONBOARDING_CONSENT_MARK_SCRIPT) return sanctionedOnboardingConsentMarkArgs(args, root);
  return script === APP_SERVER_SCRIPT
    && ["--recover", "--doctor"].includes(args[0])
    && args.length === 1;
}


// Exact local publication routes, deliberately NOT lifecycle/read-only exemptions.
// The whole shell/READY/security policy and the CLI's source/content CAS still apply.
export function resolveBoundArtifactPublicationInvocation(command, root, options = {}) {
  const invocation = resolveSanctionedScriptInvocation(command, root, options);
  if (invocation === null || typeof root !== "string" || !isAbsolute(root) || resolve(root) !== root) return null;
  const transfer = fileURLToPath(new URL("../../scripts/bound-artifact-transfer.mjs", import.meta.url));
  const comparison = fileURLToPath(new URL("../../scripts/greenfield-public-comparison.mjs", import.meta.url));
  if (invocation.script === AUDIT_PACK_SCRIPT) {
    const request = auditPackRequest(invocation.args, root);
    return ["build", "publish"].includes(request?.verb)
      ? Object.freeze({ kind: `audit-pack-${request.verb}`, outputPath: request.outputPath }) : null;
  }
  if (![transfer, comparison].includes(invocation.script)) return null;
  const relativePath = value => typeof value === "string" && value.length > 0 && value.length <= 512
    && !/[\\:\x00-\x1f\x7f]/u.test(value)
    && value.split("/").every(part => /^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(part) && part !== "." && part !== "..");
  function physical(path, { input = false, maxBytes = 0, singleLink = false } = {}) {
    if (!relativePath(path)) return false;
    let current = root;
    const parts = path.split("/");
    for (let index = 0; index < parts.length; index += 1) {
      current = join(current, parts[index]);
      let info;
      try { info = lstatSync(current); }
      catch (error) { return error.code === "ENOENT" && !input && index === parts.length - 1; }
      if (info.isSymbolicLink() || realpathSync(current) !== current) return false;
      if (index < parts.length - 1) { if (!info.isDirectory()) return false; }
      else if (!input || !info.isFile() || info.size > maxBytes || (singleLink && info.nlink !== 1)) return false;
    }
    return input;
  }
  try {
    const rootInfo = lstatSync(root), scriptInfo = lstatSync(invocation.script);
    if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink() || realpathSync(root) !== root
      || !scriptInfo.isFile() || scriptInfo.isSymbolicLink() || realpathSync(invocation.script) !== invocation.script) return null;
    const args = invocation.args;
    if (invocation.script === transfer) {
      if ((options.platform ?? process.platform) !== "linux" || args.length !== 7 || args[0] !== "prepare"
        || args[1] !== "--root" || args[2] !== root || args[3] !== "--manifest" || args[5] !== "--output"
        || !/^scratch\/[A-Za-z0-9_./-]+\.json$/u.test(args[4])
        || !/^scratch\/[A-Za-z0-9_-]{1,80}$/u.test(args[6])
        || !physical(args[4], { input: true, maxBytes: 131072, singleLink: true }) || !physical(args[6])) return null;
      return Object.freeze({ kind: "bound-artifact-transfer", outputPath: args[6] });
    }
    if (args.length !== 6 || args[0] !== "--input" || args[2] !== "--input-sha256" || args[4] !== "--output"
      || !HEX.test(args[3] ?? "") || ![args[1], args[5]].every(path => relativePath(path)
        && ["docs/", "evidence/", "public/"].some(prefix => path.startsWith(prefix)))
      || !args[5].endsWith(".json") || !physical(args[1], { input: true, maxBytes: 65536 }) || !physical(args[5])) return null;
    const bytes = readFileSync(join(root, args[1]));
    if (bytes.length < 1 || bytes.length > 65536 || createHash("sha256").update(bytes).digest("hex") !== args[3]) return null;
    return Object.freeze({ kind: "greenfield-public-comparison", outputPath: args[5] });
  } catch { return null; }
}


// Initial Controller admission is a readonly synchronous guard observation.
// It never creates a requester, approves a course, or replaces a READY receipt.
const owningControllerAdmissions = new WeakMap();
const controllerCanonical = value => Array.isArray(value)
  ? '[' + value.map(controllerCanonical).join(',') + ']'
  : value !== null && typeof value === 'object'
    ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + controllerCanonical(value[key])).join(',') + '}'
    : JSON.stringify(value);
const controllerEqual = (a, b) => controllerCanonical(a) === controllerCanonical(b);
function owningControllerEntry() {
  return fileURLToPath(new URL('../../scripts/owning-verification-controller.mjs', import.meta.url));
}
export function isFixedOwningVerificationControllerCandidate(command, root) {
  const words = simpleWords(command, root);
  return words !== null && ['node', 'node.exe'].includes(basename(words[0] ?? '').toLowerCase())
    && words.slice(1).includes(owningControllerEntry());
}
function observeOwningControllerCommand(command, root) {
  if (typeof root !== 'string' || !isAbsolute(root) || resolve(root) !== root
    || realpathSync(root) !== root || process.cwd() !== root) throw new Error('OSV-CONTROLLER-ROOT');
  const entry = owningControllerEntry(), words = simpleWords(command, root);
  const prefix = [realpathSync(process.execPath), ...process.execArgv, entry];
  if (words === null || words.length !== prefix.length + 6
    || prefix.some((value, index) => words[index] !== value)) throw new Error('OSV-CONTROLLER-ARGV');
  const args = words.slice(prefix.length);
  if (args[0] !== '--root' || args[1] !== root || args[2] !== '--suite'
    || !/^[a-z0-9][a-z0-9._-]{0,119}$/u.test(args[3] ?? '') || args[4] !== '--task-source'
    || typeof args[5] !== 'string' || !isAbsolute(args[5]) || resolve(args[5]) !== args[5]
    || !args[5].startsWith(join(root, 'scratch') + sep) || realpathSync(args[5]) !== args[5]) throw new Error('OSV-CONTROLLER-SELECTORS');
  // Both shared inspectors are real Source readers. Caller dependencies cannot replace them.
  const approved = inspectSourceOwnedApprovedControllerCourse({ rootDir: root });
  const approvedKeys = ['status', 'repository', 'course', 'selectedStateRef', 'approvalRefs', 'expectedStateSha256', 'expectedRevision', 'sessionCleanup'];
  if (approved === null || typeof approved !== 'object' || Array.isArray(approved)
    || Object.keys(approved).sort().join('\0') !== approvedKeys.sort().join('\0')
    || approved.status !== 'current' || approved.sessionCleanup !== null
    || approved.repository?.primaryRoot !== root || !Array.isArray(approved.approvalRefs)
    || approved.selectedStateRef?.sha256 !== approved.expectedStateSha256) throw new Error('OSV-CONTROLLER-COURSE');
  const registered = readOwnedVerificationRegistration(approved.repository, args[3]);
  if (!controllerEqual(registered.candidate, approved.repository.candidate)) throw new Error('OSV-CONTROLLER-CANDIDATE');
  try { lstatSync(registered.selectedSuite.file); throw new Error('OSV-CONTROLLER-TARGET-OCCUPIED'); }
  catch (error) { if (error?.code !== 'ENOENT') throw error; }
  const task = inspectOwningVerificationControllerTaskSource({ rootDir: root, suiteId: args[3], taskSource: args[5] });
  if (task === null || typeof task !== 'object' || Array.isArray(task)
    || Object.keys(task).sort().join('\0') !== ['kind', 'taskSourceRef', 'sourceClosure', 'registration'].sort().join('\0')
    || !['task', 'check'].includes(task.kind) || task.taskSourceRef?.path !== args[5]
    || !Array.isArray(task.sourceClosure) || !controllerEqual(task.registration, registered)) throw new Error('OSV-CONTROLLER-TASK');
  const entryRef = readOwnedVerificationPhysicalFile(entry).ref;
  const refs = [entryRef, approved.selectedStateRef, ...approved.approvalRefs,
    registered.registration.physicalRef, task.taskSourceRef, ...task.sourceClosure];
  recheckOwnedVerificationPhysicalRefs(refs);
  const again = inspectSourceOwnedApprovedControllerCourse({ rootDir: root });
  if (!controllerEqual(approved, again)) throw new Error('OSV-CONTROLLER-COURSE-DRIFT');
  return { command, root, kind: task.kind, suiteId: args[3], approved, registered, refs };
}
export function acquireSourceOwnedOwningControllerCommandAdmission(command, root) {
  try {
    const value = observeOwningControllerCommand(command, root), handle = Object.freeze({});
    owningControllerAdmissions.set(handle, value); return handle;
  } catch { return null; }
}
export function isSourceOwnedOwningVerificationControllerCommand(command, root, options = {}) {
  const handle = options.sourceOwnedOwningControllerCommandAdmissionHandle;
  const original = handle && owningControllerAdmissions.get(handle);
  if (!original || original.command !== command || original.root !== root) return false;
  try { return controllerEqual(original, observeOwningControllerCommand(command, root)); }
  catch { return false; }
}
export function releaseSourceOwnedOwningControllerCommandAdmission(handle) {
  if (handle) owningControllerAdmissions.delete(handle);
}

// OSV authenticates a local guard-process brand, not a command filename or JSON.
// It clears only the opaque-script classification; real readiness and every
// unrelated policy remain mandatory. The requester owner alone issues/revokes it.
export function isSourceOwnedContinuityVerificationCommand(command, root, options = {}) {
  const handle = options.sourceOwnedVerificationGuardContextHandle;
  if (handle === undefined) return false;
  try {
    const observed = inspectSourceOwnedContinuityVerificationGuardContext({ guardContextHandle: handle });
    const keys = ["repository", "executable", "argv", "cwd", "command", "commandSha256", "bindingSha256", "candidateCommit", "candidateTree", "courseSha256", "suiteSha256"];
    if (observed === null || typeof observed !== "object" || Array.isArray(observed)
      || Object.keys(observed).sort().join("\0") !== keys.sort().join("\0")) return false;
    const entry = fileURLToPath(new URL("../../scripts/owned-continuity-verification.mjs", import.meta.url));
    // The captured guard and executor inherit the same real Node prefix.
    // Preserve it exactly; a caller cannot select or erase inherited preloads.
    const argv = [...process.execArgv, entry, "--consume-owned-verification", "--channel-fd", "4"];
    const words = simpleWords(command, root);
    return typeof root === "string" && isAbsolute(root) && resolve(root) === root
      && observed.repository === root && observed.cwd === root && process.cwd() === root
      && typeof command === "string" && command === observed.command
      && typeof observed.executable === "string" && isAbsolute(observed.executable)
      && Array.isArray(observed.argv) && observed.argv.length === argv.length
      && argv.every((value, index) => observed.argv[index] === value)
      && words !== null && words.length === argv.length + 1
      && words[0] === observed.executable
      && argv.every((value, index) => words[index + 1] === value)
      && [observed.commandSha256, observed.bindingSha256, observed.courseSha256, observed.suiteSha256].every(value => /^[a-f0-9]{64}$/u.test(value ?? ""))
      && [observed.candidateCommit, observed.candidateTree].every(value => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(value ?? ""))
      && observed.candidateCommit.length === observed.candidateTree.length
      && createHash("sha256").update(command, "utf8").digest("hex") === observed.commandSha256;
  } catch { return false; }
}

export function isSanctionedLifecycleCommand(command, root, options = {}) {
  const resolved = resolveSanctionedScriptInvocation(command, root, options);
  return resolved !== null && sanctionedLifecycleScriptArgs(resolved.script, resolved.args, root, options);
}

/**
 * NVA-B8: a non-ready onboarding observation must never hand the session a
 * command that this guard refuses merely because the producer's absolute Node
 * executable differs from the guard host's. This is not an executable
 * allowlist: the observed executable and every argv element must be identical,
 * and the bundled script/argv still has to pass the existing closed lifecycle
 * validator. A neighbouring executable, an altered argument, a ready or
 * foreign-root observation, and any producer action outside that validator all
 * remain refused.
 *
 * ALF-C-HK-01C: the inspection below is expensive (on native Windows one
 * PowerShell DACL probe per private path) and every shell command reaches it,
 * so a pure precondition on the parsed words runs first. Every producer of a
 * `kind: "command"` next action publishes the executable as the literal `node`
 * or an absolute Node path, with an absolute script path as argv[0]; a command
 * whose words do not have that shape cannot equal any observed action, so it
 * returns null without an inspection. The set of matching commands is unchanged.
 */
const NODE_BASENAMES = new Set(["node", "node.exe"]);
const isNodeName = (path) => NODE_BASENAMES.has(basename(String(path).replace(/\\/gu, "/")).toLowerCase());
/**
 * C20 w252 (greenfield G20-1): the observed action names the Node of the process that inspected (`process.execPath`), and the guard
 * inspects inside the hook, whose Node can differ from the one the agent's shell resolves (a runner sandbox and a version manager
 * each bring their own). Byte equality of the interpreter then refused the very repair the inspection returned, a deadlock.
 * Equality stays the first rule. Besides it, only when the observed executable is itself a Node interpreter, a command may name
 * `node` from PATH, or an absolute path whose basename is node/node.exe, that resolves to an executable regular file OUTSIDE the
 * project root (so an agent cannot plant its own "node" in scratch/ or anywhere in the repository). The argv stays byte-exact.
 */
export function sameNodeInterpreter(word, executable, root, dependencies = {}) {
  if (word === executable) return true;
  if (typeof word !== "string" || typeof executable !== "string" || !isNodeName(executable)) return false;
  // C20 separator sweep: the shared rule (lib/path-spelling.mjs) also admits node.exe on win32 and any separator /
  // drive-letter-case / MSYS spelling of the observed executable itself.
  return isNodeInterpreterWord(word, {
    root,
    platform: dependencies.platform ?? process.platform,
    trustedNode: executable,
    realpathFn: dependencies.realpathFn,
    lstatFn: dependencies.lstatFn,
  });
}

/**
 * C20 separator sweep: an observed argv word is matched exactly, except that an ABSOLUTE expected path may be typed in any
 * equivalent spelling on win32/darwin (lib/path-spelling.mjs). Flags, digests and relative values stay byte-exact.
 */
export function sameObservedArgvWord(word, expected, dependencies = {}) {
  if (word === expected) return true;
  if (typeof word !== "string" || typeof expected !== "string") return false;
  const platform = dependencies.platform ?? process.platform;
  if (platform !== "win32" && platform !== "darwin") return false;
  if (!(win32.isAbsolute(expected) || posix.isAbsolute(expected))) return false;
  return samePathSpelling(word, expected, { platform, lstatFn: dependencies.lstatFn });
}

export function observedOnboardingCommandMatch(command, root, dependencies = {}) {
  const words = simpleWords(command, root);
  if (!words) return null;
  const abs = (word) => win32.isAbsolute(word) || posix.isAbsolute(word);
  if (words.length < 2 || !(isNodeName(words[0]) || abs(words[0])) || !abs(words[1])) return null;
  let observed;
  try {
    observed = (dependencies.inspectProjectOnboardingV3Fn ?? inspectProjectOnboardingV3)({
      rootDir: root,
      intent: "session",
      runner: dependencies.runner,
    });
  } catch {
    return null;
  }
  const action = observed?.nextAction;
  if (observed?.schema !== "pipeline.project-onboarding.v4"
    || observed?.status === "ready"
    || typeof observed?.status !== "string"
    || observed?.root !== root
    || observed?.intent !== "session"
    || action?.kind !== "command"
    || typeof action.executable !== "string"
    || !Array.isArray(action.argv)
    || !action.argv.every((value) => typeof value === "string")
    || typeof action.mutation !== "boolean"
    || typeof action.requiresConfirmation !== "boolean"
    || words.length !== action.argv.length + 1
    || !sameNodeInterpreter(words[0], action.executable, root, dependencies)
    || action.argv.some((value, index) => !sameObservedArgvWord(words[index + 1], value, dependencies))) return null;
  return {observed, action};
}

export function isExactObservedOnboardingNextAction(command, root, dependencies = {}) {
  const match = observedOnboardingCommandMatch(command, root, dependencies);
  if (!match) return false;
  const action = match.action;
  const [script, ...args] = action.argv;
  // The rebind planner is intentionally not a generally sanctioned lifecycle
  // command: outside a currently observed action it would make unrelated
  // partial states look repairable. Here its fixed read-only argv is still
  // closed by this exact observation/equality corridor.
  const observedOnlyPlanner = script === PIPELINE_STATE_SCRIPT
    && args.length === 1 && args[0] === "po-authority-rebind-plan";
  return typeof script === "string"
    && (observedOnlyPlanner || sanctionedLifecycleScriptArgs(script, args, root, dependencies));
}

/**
 * C23 (AC-108): `bootstrap-binding-required` is the status where the onboarding asks the PO for the commit author, and the skill and the
 * ask's own guidance then say to run `git config user.name "<name>"` / `git config user.email "<email>"`. This is exactly that shape and
 * nothing wider: `git config <user.name|user.email> <one value>` in the repository's own local config. No flag, no other key, no read, no
 * second value, and a value the shell would expand (`$`, a backtick, `\`, a glob character, a leading `~`) is refused. The value bound is
 * the one the onboarding itself applies to the answer (AUTHOR_IDENTITY_FIELD_MAX_BYTES). The caller gates this on the status.
 */
export function isAuthorIdentityConfigCommand(command, root) {
  const words = simpleWords(command, root);
  if (!words || words.length !== 4 || words[0] !== "git" || words[1] !== "config") return false;
  if (words[2] !== "user.name" && words[2] !== "user.email") return false;
  const value = words[3];
  return value.trim().length > 0 && value.length <= AUTHOR_IDENTITY_FIELD_MAX_BYTES
    && !value.startsWith("-") && !value.startsWith("~") && !/[\r\n\0$`\\*?[]/u.test(value);
}

/**
 * C23 (AC-108): at `runtime-initialization-required` the refusal told the agent to re-run the inspection and name no action. The action is
 * the onboarding's own `nextAction` (the same object the producer returns, rendered by the same renderer), re-observed here exactly as
 * observedOnboardingCommandMatch() does, never composed in text. Returns the rendered one-line command, or null when the observation is
 * unavailable, disagrees on status/root/intent, or carries no well-formed command action: then the refusal stands without it.
 */
export function observedRuntimeInitializationCommand(root, dependencies = {}) {
  let observed;
  try {
    observed = (dependencies.inspectProjectOnboardingV3Fn ?? inspectProjectOnboardingV3)({
      rootDir: root,
      intent: "session",
      runner: dependencies.runner,
    });
  } catch {
    return null;
  }
  const action = observed?.nextAction;
  if (observed?.schema !== "pipeline.project-onboarding.v4"
    || observed?.status !== "runtime-initialization-required"
    || observed?.root !== root
    || observed?.intent !== "session"
    || action?.kind !== "command"
    || action.mutation !== false) return null;
  try {
    return renderProjectOnboardingAction(action);
  } catch {
    return null;
  }
}

/**
 * NVA-B8-IPA: a newly installed local Codex plugin has no receipt until its
 * own preflight publishes the one host writer that creates it. The guard used
 * to reject that writer whenever its separate onboarding readback was malformed,
 * creating an install loop. This admits no independently constructed command:
 * it re-observes this installed plugin's preflight and requires byte-for-byte
 * executable/argv equality with its sole typed host-postinstall action.
 */
export function isExactObservedInstalledPluginAttestationAction(command, root, dependencies = {}) {
  const words = simpleWords(command, root);
  if (!words) return false;
  let observed;
  try {
    observed = (dependencies.observePipelineStartPreflightFn ?? observePipelineStartPreflight)({
      cwd: root,
      scriptUrl: new URL("../../scripts/pipeline-start-preflight.mjs", import.meta.url).href,
      ...(dependencies.preflightEnv === undefined ? {} : { env: dependencies.preflightEnv }),
    });
  } catch {
    return false;
  }
  const action = observed?.nextAction;
  const expected = action?.expected;
  const exactKeys = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).sort().join("\0") === [...keys].sort().join("\0");
  const argv = action?.argv;
  // This is deliberately stronger than equality with a freshly observed
  // action.  The emergency lane exists only for Codex's registry-selected
  // receipt writer; a matching preflight that named the generic writer would
  // otherwise turn exact-observation equality into a generic host-write lane.
  // The optional source root remains data for the writer to compare against
  // the registry, but its flag position and the installed root are closed
  // here before the host command can run.
  const codexWriterArgv = Array.isArray(argv)
    && argv[0] === resolve(observed?.pluginRoot ?? "", "scripts", "installed-plugin-attestation-host.mjs")
    && argv[1] === "write-local-from-codex-registry"
    && argv[2] === "--version"
    && argv[3] === observed?.version
    && typeof argv[3] === "string" && argv[3] !== ""
    && (() => {
      const sourceOffset = argv[4] === "--source-plugin-root" ? 2 : 0;
      return (sourceOffset === 0 || (typeof argv[5] === "string" && isAbsolute(argv[5])))
        && argv.length === 6 + sourceOffset
        && argv[4 + sourceOffset] === "--installed-plugin-root"
        && argv[5 + sourceOffset] === observed.pluginRoot;
    })();
  return observed?.schema === "pipeline.start-preflight.v1"
    && observed?.status === "plugin-attestation-required"
    && typeof observed?.pluginRoot === "string" && isAbsolute(observed.pluginRoot)
    && exactKeys(action, ["schema", "kind", "executable", "argv", "mutation", "requiresPoApproval", "executionBoundary", "expected"])
    && action.schema === "pipeline.installed-plugin-attestation-setup-action.v1"
    && action.kind === "host-postinstall"
    && action.executable === "node"
    && Array.isArray(action.argv) && action.argv.every((value) => typeof value === "string")
    && codexWriterArgv
    && action.mutation === true && action.requiresPoApproval === false && action.executionBoundary === "host"
    && exactKeys(expected, ["schema", "status"])
    && expected.schema === "pipeline.installed-plugin-attestation-host-result.v1"
    && expected.status === "written"
    && words.length === action.argv.length + 1
    && sameNodeInterpreter(words[0], action.executable, root, dependencies)
    && action.argv.every((value, index) => sameObservedArgvWord(words[index + 1], value, dependencies));
}

/**
 * NVA-B8-RUNNER-PERMISSIONS: a versioned local plugin may be unable to run its
 * own next installation/recovery action until its four exact runner-permission
 * entries have been merged. The producer already publishes one digest-bound
 * repair action. If the settings merge cannot safely construct a write, the
 * same producer instead returns its closed, read-only planner. Admit only
 * either freshly observed action; never a reconstructed settings write or an
 * unobserved planner invocation.
 */
export function isExactObservedRunnerPermissionsRepairAction(command, root, dependencies = {}) {
  const words = simpleWords(command, root);
  if (!words) return false;
  let observed;
  try {
    observed = (dependencies.inspectProjectOnboardingV3Fn ?? inspectProjectOnboardingV3)({
      rootDir: root,
      intent: "session",
      runner: dependencies.runner,
    });
  } catch {
    return false;
  }
  const action = observed?.nextAction;
  const expected = action?.expected;
  const exactKeys = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).sort().join("\0") === [...keys].sort().join("\0");
  return observed?.schema === "pipeline.project-onboarding.v4"
    && observed?.status === "projection-drift"
    && observed?.root === root
    && observed?.intent === "session"
    // A newly initialized runner reports the same exact merge action as
    // `pending-runtime-initialization`; a formerly initialized one reports
    // `drifted`.  Both are producer-defined repair states, while all command
    // bytes below remain re-observed and exact.
    && ["drifted", "pending-runtime-initialization"].includes(observed?.runnerPermissions?.status)
    && exactKeys(action, ["kind", "executable", "argv", "mutation", "requiresConfirmation", "expected"])
    && action.kind === "command" && action.executable === "node"
    && Array.isArray(action.argv) && action.argv.length === 7 && action.argv.every((value) => typeof value === "string")
    && action.argv[0] === SETTINGS_ALLOWLIST_MERGE_SCRIPT
    && action.argv[1] === "apply-runner-permissions"
    && action.argv[2] === "--root" && action.argv[3] === root
    && action.argv[4] === "--plan-sha256" && HEX.test(action.argv[5])
    && action.argv[6] === "--activate"
    && action.mutation === true && action.requiresConfirmation === true
    && exactKeys(expected, ["schema", "statuses"])
    && expected.schema === "pipeline.settings-allowlist-merge-apply.v1"
    && Array.isArray(expected.statuses) && expected.statuses.length === 2
    && expected.statuses[0] === "ready" && expected.statuses[1] === "no-op"
    && words.length === action.argv.length + 1
    && sameNodeInterpreter(words[0], action.executable, root, dependencies)
    && action.argv.every((value, index) => sameObservedArgvWord(words[index + 1], value, dependencies));
}

export function isExactObservedRunnerPermissionsPlannerAction(command, root, dependencies = {}) {
  const words = simpleWords(command, root);
  if (!words) return false;
  let observed;
  try {
    observed = (dependencies.inspectProjectOnboardingV3Fn ?? inspectProjectOnboardingV3)({
      rootDir: root,
      intent: "session",
      runner: dependencies.runner,
    });
  } catch {
    return false;
  }
  const action = observed?.nextAction;
  const expected = action?.expected;
  const exactKeys = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).sort().join("\0") === [...keys].sort().join("\0");
  const observedApplyAction = exactKeys(action, ["kind", "executable", "argv", "mutation", "requiresConfirmation", "expected"])
    && action.kind === "command" && action.executable === "node"
    && Array.isArray(action.argv) && action.argv.length === 7 && action.argv.every((value) => typeof value === "string")
    && action.argv[0] === SETTINGS_ALLOWLIST_MERGE_SCRIPT
    && action.argv[1] === "apply-runner-permissions"
    && action.argv[2] === "--root" && action.argv[3] === root
    && action.argv[4] === "--plan-sha256" && HEX.test(action.argv[5])
    && action.argv[6] === "--activate"
    && action.mutation === true && action.requiresConfirmation === true
    && exactKeys(expected, ["schema", "statuses"])
    && expected.schema === "pipeline.settings-allowlist-merge-apply.v1"
    && Array.isArray(expected.statuses) && expected.statuses.length === 2
    && expected.statuses[0] === "ready" && expected.statuses[1] === "no-op";
  const observedPlannerAction = exactKeys(action, ["kind", "executable", "argv", "mutation", "requiresConfirmation", "expected"])
    && action.kind === "command" && action.executable === "node"
    && Array.isArray(action.argv) && action.argv.length === 4 && action.argv.every((value) => typeof value === "string")
    && action.argv[0] === SETTINGS_ALLOWLIST_MERGE_SCRIPT
    && action.argv[1] === "plan-runner-permissions"
    && action.argv[2] === "--root" && action.argv[3] === root
    && action.mutation === false && action.requiresConfirmation === false
    && exactKeys(expected, ["schema", "statuses"])
    && expected.schema === "pipeline.settings-allowlist-merge-plan.v1"
    && Array.isArray(expected.statuses) && expected.statuses.length === 3
    && expected.statuses[0] === "ready" && expected.statuses[1] === "no-op" && expected.statuses[2] === "unrepairable";
  return observed?.schema === "pipeline.project-onboarding.v4"
    && observed?.status === "projection-drift"
    && observed?.root === root
    && observed?.intent === "session"
    && ["drifted", "pending-runtime-initialization", "unavailable"].includes(observed?.runnerPermissions?.status)
    && observedPlannerAction
    && words.length === action.argv.length + 1
    && sameNodeInterpreter(words[0], action.executable, root, dependencies)
    && action.argv.every((value, index) => sameObservedArgvWord(words[index + 1], value, dependencies));
}

/**
 * GF-097: a bare `gh --version` and a bare `gh auth status` are GitHub CLI's own
 * documented read-only diagnostics -- the former only prints the installed CLI version
 * (`gh --help`), the latter only reports which account(s) are authenticated and to which
 * hosts (`gh auth status --help`); neither writes to the repository, the remote, or any
 * credential store. Confirmed live 2026-08-10: a Codex session had both refused with the
 * generic GUARD-LIFECYCLE-NOT-READY denial, identically to a real mutating `gh` command,
 * while diagnosing an unrelated push problem.
 *
 * Deliberately NOT a branch inside isSanctionedLifecycleCommand() above: that function's
 * simpleWords()-based dispatch is keyed on a trusted `node <script>` first word, and `gh`
 * is a different binary entirely -- one this codebase does not own the source of. That is
 * a materially different trust basis than GF-093's `--help` admission (sanctionedOnboardingArgs()
 * above), which could point at the bundled script's own source (`main()` returns before any
 * filesystem access) as its proof of safety; no such proof is available for a third-party
 * binary. The trust basis here is instead GitHub CLI's OWN documented behaviour for exactly
 * these two invocation shapes, stated rather than papered over.
 *
 * Narrow by construction, exactly like every sibling admission in this file: only these two
 * EXACT bare shapes -- no extra flag, no other subcommand, no partial-match tolerance, never
 * a blanket `gh` carve-out. `gh pr create`, `gh auth login`, `gh repo clone`,
 * `gh --version --help` and `gh auth status --hostname <host>` all still fall through to the
 * ordinary GUARD-LIFECYCLE-NOT-READY refusal below, unchanged.
 */
export function isSanctionedGhReadOnlyDiagnostic(command, root, options = {}) {
  const words = simpleWords(command, root, options);
  if (!words || words.length === 0) return false;
  if (!["gh", "gh.exe"].includes(basename(words[0]).toLowerCase())) return false;
  const args = words.slice(1);
  if (args.length === 1 && args[0] === "--version") return true;
  return args.length === 2 && args[0] === "auth" && args[1] === "status";
}
