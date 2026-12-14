// SPDX-License-Identifier: SUL-1.0
// Guard module "command-catalogue-core" (layer 0), split out of command-catalogue.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, posix, relative, resolve, sep, win32 } from "node:path";
import { readState as readDesignCourseState } from "../pipeline-state-core.mjs";
import { isCredentialReadTarget, isHostCredentialLocation, PASSIVE_READ_CREDENTIAL_ROOTS } from "../passive-read-policy.mjs";
import { isPhysicalScratchTarget } from "../physical-scratch-boundary.mjs";
import { ARCHITECTURE_MEASURE_SCRIPT, ARCHITECTURE_FITNESS_SCRIPT, PLUGIN_ROOT, VALID_RUNNERS } from "./constants.mjs";
import { relativeUnderRoot, sameNativePath } from "../path-spelling.mjs";
import { exactRoot, matchFlagSpec } from "./shell-grammar.mjs";
import { resolveSanctionedScriptInvocation } from "./sanctioned-args-scripts.mjs";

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
export function auditPackRequest(args, root) {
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

export function humanApprovalTraceArgs(args, root) {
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
export function sanctionedAnalysisRunArgs(args, root) {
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

export function sanctionedDesignCourseArgs(args, root) {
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

export function sanctionedModelRoleDispatchSelectArgs(args, root) {
  const antigravity = args.length === 8;
  if (args.length !== 6 && !antigravity) return false;
  if (args[0] !== "--repo-root" || args[1] !== root || args[2] !== "--runner" || args[4] !== "--task-route") return false;
  if (!["codex", "claude", "antigravity"].includes(args[3]) || (args[3] === "antigravity") !== antigravity) return false;
  return MODEL_ROLE_ROUTE.test(args[5])
    && (!antigravity || (args[6] === "--host-session-id" && NATIVE_SESSION_ID.test(args[7])));
}

export function sanctionedRegisterFeaturePackageArgs(allArgs, root) {
  // D41: a sole `--help` prints the evidence route; it takes no root and combines with nothing.
  if (allArgs.length === 1 && allArgs[0] === "--help") return true;
  // C28c + C106 (CX-06): trailing `--stage` or `--commit` (C66-TI: commits ONLY result.commitPaths, refusing FPR-COMMIT-STAGED-OTHER) combines with every root form.
  const staged = allArgs.length > 2 && (allArgs.at(-1) === "--stage" || allArgs.at(-1) === "--commit") ? allArgs.slice(0, -1) : allArgs;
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

export function sanctionedDesignReviewReceiptArgs(args, root) {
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
    // C80 W2: admit repo-relative physical `scratch/...` paths (no traversal, symlink, or directory) for `--original-report`.
    const scratchOriginalReport = (path) => {
      if (typeof path !== "string" || !path.startsWith("scratch/") || /[\\:\0]/u.test(path)
        || path.split("/").some((part) => part === "" || part === "." || part === "..")
        || !isPhysicalScratchTarget(path, { rootDir: root })) return false;
      try { return lstatSync(join(root, path)).isFile(); }
      catch (error) { return error?.code === "ENOENT"; }
    };
    if (!companions.every(input) || !findings.every((id) => FINDING_ID.test(id))) return false;
    return matchFlagSpec(remainder, {
      optional: {
        "--overwrite-uncommitted": true,
      },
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
        "--original-report": (path) => input(path) || scratchOriginalReport(path),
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

export function sanctionedArchitectureBaselineArgs(args, root) {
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

export function sanctionedCreateAdrArgs(args, root) {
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
// shape bound to this root: --feature, --carrier (.md), optional --selection (.json), and --draft one to sixteen times, order-free.
const BIND_ADR_RELATIVE = /^[A-Za-z0-9_@][A-Za-z0-9._@/-]{0,239}$/u;

const bindAdrPath = (extension) => (value) => typeof value === "string" && BIND_ADR_RELATIVE.test(value) && value.endsWith(extension)
  && value.split("/").every((part) => part !== "" && !part.startsWith("."));

export function sanctionedBindAdrProposalsArgs(args, root) {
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
    },
    optionalValue: {
      "--selection": bindAdrPath(".json"),
    },
  });
}

// AC-245 (D139): scripts/dispatch-recovery.mjs keeps ONE bounded recovery state file per dispatch under
// <root>/evidence (it validates its own inputs and refuses with a repair). Admitted as exactly three argv shapes,
// all bound to this root; the packet and result are repository-relative regular .json paths without a dot segment.
const RECOVERY_DISPATCH_ID = /^[a-z0-9][a-z0-9._-]{0,79}$/u;

const RECOVERY_INPUT = /^(?:scratch|evidence)\/[A-Za-z0-9][A-Za-z0-9._/-]{0,200}\.json$/u;

export function sanctionedDispatchRecoveryArgs(args, root) {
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

// K152 (G7): scripts/model-role-bootstrap.mjs mirrors its own parser (model-role-bootstrap.mjs main): exactly
// `--repo-root <this root> --runner <runner>` and, with the runner's native session, a final `--host-session-id <id>`,
// optionally followed by `--non-interactive`.
export function sanctionedModelRoleBootstrapArgs(args, root) {
  if (!Array.isArray(args)) return false;
  const nonInteractive = args.at(-1) === "--non-interactive";
  const core = nonInteractive ? args.slice(0, -1) : args;
  if (core.length !== 4 && core.length !== 6) return false;
  let hasRoot = false, hasRunner = false, hasSession = false;
  for (let i = 0; i < core.length; i += 2) {
    const flag = core[i], val = core[i + 1];
    if (typeof val !== "string" || val === "" || val.startsWith("--")) return false;
    if (flag === "--repo-root" || flag === "--root") {
      if (hasRoot || !sameNativePath(val, root)) return false;
      hasRoot = true;
    } else if (flag === "--runner") {
      if (hasRunner || !["codex", "claude", "antigravity"].includes(val)) return false;
      hasRunner = true;
    } else if (flag === "--host-session-id") {
      if (hasSession || !NATIVE_SESSION_ID.test(val)) return false;
      hasSession = true;
    } else return false;
  }
  return hasRoot && hasRunner && (core.length === 4 ? !hasSession : hasSession);
}

// K152 (G7): scripts/antigravity-native-dispatch-prepare.mjs accepts exactly `prepare --root <root> --request <json>`
// (its requestFromArgv). The request is a repository-relative .json under scratch/ or evidence/ with no dot segment.
const NATIVE_DISPATCH_REQUEST = /^(?:scratch|evidence)\/[A-Za-z0-9][A-Za-z0-9._/-]{0,200}\.json$/u;

export function sanctionedAntigravityNativeDispatchPrepareArgs(args, root) {
  return args.length === 5 && args[0] === "prepare" && args[1] === "--root" && args[2] === root
    && args[3] === "--request" && NATIVE_DISPATCH_REQUEST.test(args[4])
    && !args[4].split("/").some((part) => part === "." || part === "..");
}

// G20-63: scripts/codex-native-dispatch-prepare.mjs accepts exactly `prepare --root <root> --briefing <md>` (its argvRequest). The briefing is a
// repository-relative scratch/*.md file (what `dispatch-briefing.mjs build --out` writes) with no dot segment.
const CODEX_DISPATCH_BRIEFING = /^scratch\/[A-Za-z0-9][A-Za-z0-9._/-]{0,200}\.md$/u;

export function sanctionedCodexNativeDispatchPrepareArgs(args, root) {
  return (args.length === 5 || (args.length === 6 && args[5] === "--claim"))
    && args[0] === "prepare" && args[1] === "--root" && args[2] === root
    && args[3] === "--briefing" && CODEX_DISPATCH_BRIEFING.test(args[4])
    && !args[4].split("/").some((part) => part === "." || part === "..");
}

// D165 (S1): the brownfield adoption route. Each script is admitted as exact argv shapes only; `architecture-adoption.mjs apply`
// is admitted only in its signed shape (C20 w252, below), never with a chat approval. Every flag is single-use except `prepare --scope` (at most 8, handled by a pre-pass
// because matchFlagSpec refuses repeats). The fitness script ignores unknown flags itself, so this catalogue is the strict side.
const ADOPTION_MAX_SCOPES = 8;

const ADOPTION_TEXT = /^[\p{L}\p{N}][\p{L}\p{N} ._:,+@/()-]{0,400}$/u;

const ADOPTION_OUT = /^scratch\/[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/u;

const ADOPTION_SIGNED_FILE = /^scratch\/[A-Za-z0-9][A-Za-z0-9._/-]{0,200}\.json$/u;

function canonicalFoldPath(value) {
  const slashed = String(value).replace(/\\/gu, "/").replace(/\/+$/u, "");
  return /^[A-Za-z]:(?:\/|$)/u.test(slashed) ? slashed.toLowerCase() : slashed;
}

function sameAdoptionRoot(value, root) {
  if (typeof value !== "string" || value.length === 0 || value.length > 1024 || /[\x00-\x1f]/u.test(value)) return false;
  if (value === root || value === ".") return true;
  const normRoot = canonicalFoldPath(root);
  const normVal = canonicalFoldPath(value);
  if (normVal === normRoot) return true;
  try {
    const rp = realpathSync.native ?? realpathSync;
    return canonicalFoldPath(rp(resolve(root, value))) === canonicalFoldPath(rp(root));
  } catch { return canonicalFoldPath(resolve(root, value)) === normRoot; }
}

function normalizeAdoptionScratchPath(root, value, { requireJson = false } = {}) {
  if (typeof value !== "string" || value.length === 0 || value.length > 1024 || /[\x00-\x1f]/u.test(value)) return null;
  const slashed = value.replace(/\\/gu, "/");
  if (slashed.split("/").some((part) => part === "." || part === "..")) return null;
  let rel = slashed;
  const normRoot = canonicalFoldPath(root);
  const normVal = canonicalFoldPath(slashed);
  if (normVal.startsWith(`${normRoot}/`)) rel = slashed.slice(normRoot.length + 1);
  return (requireJson ? ADOPTION_SIGNED_FILE : ADOPTION_OUT).test(rel) ? rel : null;
}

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
  const rp = realpathSync.native ?? realpathSync;
  try {
    let realRoot;
    try { realRoot = canonicalFoldPath(rp(root)); } catch (error) { return error?.code === "ENOENT"; }
    for (let index = 0; index < parts.length; index += 1) {
      current = join(current, parts[index]);
      let info;
      try { info = lstatSync(current); } catch (error) { if (error.code === "ENOENT") return true; throw error; }
      const realCur = canonicalFoldPath(rp(current));
      if (info.isSymbolicLink() || realCur !== canonicalFoldPath(`${realRoot}/${parts.slice(0, index + 1).join("/")}`)
        || (index < parts.length - 1 ? !info.isDirectory() : !info.isFile())) return false;
    }
    return true;
  } catch { return false; }
}

// A local copy of architecture-fitness.mjs's EVALUATION_MODES: the guard runs on every tool call and must not import the
// evaluator. A test pins this list to the script's own export so the two cannot drift apart.
export const FITNESS_EVALUATION_MODES = Object.freeze(["planning", "dispatch", "candidate", "pre-close", "push", "ci"]);

export function sanctionedArchitectureAdoptionToolArgs(script, args, root) {
  const rootFlag = { "--root": (value) => sameAdoptionRoot(value, root) };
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
    const signedFile = (value) => { const rel = normalizeAdoptionScratchPath(root, value, { requireJson: true }); return rel !== null && adoptionPhysicalOut(root, rel); };
    return matchFlagSpec(rest, {
      requiredValue: {
        ...rootFlag,
        "--request": signedFile,
        "--proof": signedFile,
      },
      optionalValue: {
        "--decision": (value) => value === "approved-scoped" || value === "partial",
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
      "--out": (value) => { const rel = normalizeAdoptionScratchPath(root, value); return rel !== null && adoptionPhysicalOut(root, rel); },
    },
    optional: { "--json": true },
  });
}

// ADR-0130 D3: closed argv for standalone prepare-mini-plan.mjs (--by, physical scratch/*.json --input, optional --root).
export function sanctionedPrepareMiniPlanArgs(args, root) {
  const validBy = (v) => typeof v === "string" && v.trim() !== "" && !v.startsWith("--") && Buffer.byteLength(v, "utf8") <= 500;
  const scratchInput = (v) => {
    const rel = normalizeAdoptionScratchPath(root, v, { requireJson: true });
    if (rel === null || !adoptionPhysicalOut(root, rel)) return false;
    try { return lstatSync(resolve(root, rel)).isFile(); } catch { return false; }
  };
  return matchFlagSpec(args, { requiredValue: { "--by": validBy, "--input": scratchInput }, optionalValue: { "--root": (v) => sameAdoptionRoot(v, root) } });
}

// D166-PH (PO 2026-10-27): exactly the read-only `plan` argv of phoenix-authority-revision.mjs; `apply` stays refused.
// The external --directory is absolute with no dot segment and no NUL; the proposal is a scratch|evidence .json; --out stays under scratch/.
function phoenixExternalDirectory(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 1024 && !value.includes("\0")
    && (posix.isAbsolute(value) || win32.isAbsolute(value)) && !value.split(/[\\/]/u).some((part) => part === "." || part === "..");
}

export function sanctionedPhoenixRevisionArgs(args, root) {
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
const ROUTINE_REPAIR_KINDS = new Set(["heal", "stop-failure-aside", "settled-pending-aside", "move-aside", "slice-cancel", "stale-record-aside"]);

const ROUTINE_REPAIR_CANCEL_CLASSES = new Set(["budget", "integrated-elsewhere"]);

// C69-I3B: restated from STALE_RECORD_MIN_DAYS in lib/routine-repair.mjs (not imported: that module's fs/spawn graph stays out of the guard); the test pins both to one value.
const ROUTINE_REPAIR_STALE_MIN_DAYS = 7;
const ROUTINE_REPAIR_STALE_DAYS = /^[1-9][0-9]{0,3}$/u;

export function sanctionedRoutineRepairArgs(args, root) {
  if (args[0] === "list") return args.length === 1;
  if (args[0] !== "run" || !ROUTINE_REPAIR_KINDS.has(args[1])) return false;
  const kind = args[1];
  const values = new Map(), booleans = new Set(), positional = [];
  for (let index = 2; index < args.length; index += 1) {
    const token = args[index];
    if (token === "--root" || token === "--reason" || token === "--class" || (token === "--older-than-days" && kind === "stale-record-aside")) {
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
  if (kind === "stale-record-aside") {
    const days = values.get("--older-than-days");
    return positional.length === 0 && values.size === 3 && booleans.size === 1 && booleans.has("--no-goldfish-running")
      && ROUTINE_REPAIR_STALE_DAYS.test(days ?? "") && Number(days) >= ROUTINE_REPAIR_STALE_MIN_DAYS;
  }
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

// C73 G7a (AC-264): the verbs C73 added, each admitted by the exact flags of its own parser (scripts/prepare-dispatch.mjs, scripts/usage-ledger.mjs) and nothing wider.
// readFlagsStrict reads `--flag value` pairs and bare switches in any order; a repeated flag, an unknown flag, a bare word or a missing value refuses the whole command.
function readFlagsStrict(args, from, { valued, switches }) {
  const values = new Map(), seenSwitches = new Set();
  for (let index = from; index < args.length; index += 1) {
    const token = args[index];
    if (switches.includes(token)) { if (seenSwitches.has(token)) return null; seenSwitches.add(token); continue; }
    const value = args[index + 1];
    if (!valued.includes(token) || values.has(token) || typeof value !== "string" || value === "" || value.startsWith("--")) return null;
    values.set(token, value);
    index += 1;
  }
  return { values, switches: seenSwitches };
}
const C73_REL_PATH = (value) => typeof value === "string" && value.length > 0 && value.length <= 300 && !value.startsWith("-") && !value.startsWith("/") && !/^[A-Za-z]:/u.test(value)
  && !/[\u0000-\u001f\u007f\\]/u.test(value) && !value.split("/").some((part) => part === "" || part === "." || part === "..");
const C73_IDENT = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/u;
const C73_LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;

/**
 * C75 W: `audit-bundle.mjs export --root <root> --to <store>` and `audit-bundle.mjs readback --root <root> --from <store>` (the run audit manifest's evidence store). Exactly the two flags of the verb, this root,
 * and a store that is an absolute path with no dot segment, no backslash and no control character and that is neither the root nor inside it (the script re-checks the physical path, symlinks included).
 */
export function sanctionedAuditBundleRunStoreArgs(args, root) {
  const flag = args[0] === "export" ? "--to" : args[0] === "readback" ? "--from" : null;
  if (flag === null) return false;
  const flags = readFlagsStrict(args, 1, { valued: ["--root", flag], switches: [] });
  const store = flags?.values.get(flag);
  return flags !== null && flags.values.size === 2 && flags.values.get("--root") === root && typeof store === "string" && store.length <= 400 && /^(?:\/|[A-Za-z]:\/)/u.test(store)
    && !/[\u0000-\u001f\u007f\\]/u.test(store) && !store.split("/").some((part, index) => part === "." || part === ".." || (part === "" && index > 0 && index < store.split("/").length - 1))
    && store !== root && !store.startsWith(`${root}/`) && !store.startsWith(`${root}\\`);
}

const SAFE_LEDGER_LABEL = /^[A-Za-z0-9][A-Za-z0-9 ._:/-]{0,127}$/u;
const SAFE_LEDGER_MODEL = /^[A-Za-z0-9._-]{1,80}$/u;
const AGY_BRAIN_TRANSCRIPT = /^((?:\/|[A-Za-z]:\/).+?)\/\.gemini\/(antigravity[A-Za-z0-9._-]*)\/brain\/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\/\.system_generated\/logs\/transcript\.jsonl$/u;
function safeAntigravityBrainTranscriptPath(value, root) {
  if (typeof value !== "string" || value.length === 0 || value.length > 400 || value.startsWith("-") || /[\u0000-\u001f\u007f]/u.test(value)) return false;
  const normalized = value.replace(/\\/gu, "/");
  const parts = normalized.split("/");
  if (parts.some((part, index) => part === "." || part === ".." || (part === "" && index > 0))) return false;
  const match = AGY_BRAIN_TRANSCRIPT.exec(normalized);
  if (match === null) return false;
  const lower = normalized.toLowerCase();
  if (PASSIVE_READ_CREDENTIAL_ROOTS.posixAbsolutePaths.some((entry) => lower === entry.toLowerCase() || lower.startsWith(`${entry.toLowerCase()}/`))) return false;
  if (PASSIVE_READ_CREDENTIAL_ROOTS.systemPseudoRoots.some((entry) => lower === entry.toLowerCase() || lower.startsWith(`${entry.toLowerCase()}/`))) return false;
  if (isHostCredentialLocation(normalized)) return false;
  const lowerHome = `${match[1].toLowerCase()}/`;
  if (PASSIVE_READ_CREDENTIAL_ROOTS.homeRelativePaths.some((entry) => lowerHome.includes(`/${entry.toLowerCase()}/`))) return false;
  if (/^[a-z]:\//u.test(lowerHome) && PASSIVE_READ_CREDENTIAL_ROOTS.windowsProfileRelativePaths.some((entry) => lowerHome.includes(`/${entry.toLowerCase()}/`))) return false;
  if (isAbsolute(value)) {
    try { if (isCredentialReadTarget(value, { rootDir: root })) return false; } catch { return false; }
  }
  return true;
}
function safeContainedLedgerPath(value, root) {
  if (typeof value !== "string" || value.length === 0 || value.length > 400 || value.startsWith("-") || /[\u0000-\u001f\u007f\\]/u.test(value)) return false;
  const parts = value.split("/");
  if (parts.some((part, index) => part === "." || part === ".." || (part === "" && index > 0))) return false;
  if (C73_REL_PATH(value)) return true;
  if (typeof root !== "string" || root === "" || (!value.startsWith("/") && !/^[A-Za-z]:\//u.test(value))) return false;
  const normRoot = root.replace(/\\/gu, "/").replace(/\/+$/u, "");
  return normRoot.length > 0 && value.startsWith(`${normRoot}/`) && value.length > normRoot.length + 1;
}

const SAFE_RUN_SESSION_ID = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._-]{1,127}$/u;
const SAFE_RUN_ISO = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/u;
/** `usage-ledger.mjs` read-only modes: `--run --root <root> [--runner ...] [--since <ISO>] [--until <ISO>] [--session <id>...] [--json]`, `--timeline <contained-or-brain-file> [--json]`, and `--row [label] --codex-rollout|--antigravity-transcript <contained-or-brain-file> [--model <name>]`. */
export function sanctionedUsageLedgerRunArgs(args, root) {
  if (args.includes("--run")) {
    let runSeen = false, jsonSeen = false, sessions = 0;
    const values = new Map();
    for (let index = 0; index < args.length; index += 1) {
      const token = args[index];
      if (token === "--run") { if (runSeen) return false; runSeen = true; continue; }
      if (token === "--json") { if (jsonSeen) return false; jsonSeen = true; continue; }
      const value = args[index + 1];
      if (typeof value !== "string" || value === "" || value.startsWith("--")) return false;
      if (token === "--session") { if (sessions >= 50 || !SAFE_RUN_SESSION_ID.test(value)) return false; sessions += 1; index += 1; continue; }
      if (!["--root", "--runner", "--since", "--until"].includes(token) || values.has(token)) return false;
      values.set(token, value); index += 1;
    }
    return runSeen && values.get("--root") === root && (!values.has("--runner") || VALID_RUNNERS.has(values.get("--runner")))
      && (!values.has("--since") || SAFE_RUN_ISO.test(values.get("--since"))) && (!values.has("--until") || SAFE_RUN_ISO.test(values.get("--until")));
  }
  const timelineFlags = readFlagsStrict(args, 0, { valued: ["--timeline"], switches: ["--json"] });
  if (timelineFlags !== null && timelineFlags.values.has("--timeline")) {
    const file = timelineFlags.values.get("--timeline");
    return safeContainedLedgerPath(file, root) || safeAntigravityBrainTranscriptPath(file, root);
  }
  let rowSeen = false, transcriptFlag = null, transcriptFile = null, modelSeen = false;
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    if (token === "--row") {
      if (rowSeen) return false;
      rowSeen = true;
      const next = args[index + 1];
      if (typeof next === "string" && !next.startsWith("-")) {
        if (!SAFE_LEDGER_LABEL.test(next) || next.includes("..")) return false;
        index += 1;
      }
    } else if (token === "--codex-rollout" || token === "--antigravity-transcript") {
      const file = args[index + 1];
      const allowed = safeContainedLedgerPath(file, root) || (token === "--antigravity-transcript" && safeAntigravityBrainTranscriptPath(file, root));
      if (transcriptFlag !== null || !allowed) return false;
      transcriptFlag = token; transcriptFile = file; index += 1;
    } else if (token === "--model") {
      const value = args[index + 1];
      if (modelSeen || typeof value !== "string" || value.startsWith("-") || !SAFE_LEDGER_MODEL.test(value)) return false;
      modelSeen = true; index += 1;
    } else return false;
  }
  return rowSeen && transcriptFile !== null && (!modelSeen || transcriptFlag === "--antigravity-transcript");
}

/**
 * `prepare-dispatch.mjs wave --root <root> --dir scratch/<dir> [--no-goldfish-running]` and
 * `prepare-dispatch.mjs critic-round prepare ... --delta --delta-input <path> [--commit] [--confirm-full-round] --label <name> -- <check>`, and (C75 P) the plain full round with `--confirm-full-round`.
 * Returns false for every other verb, so the caller falls through to the design-review shape.
 */
export function sanctionedPrepareDispatchRoundArgs(args, root) {
  if (args[0] === "wave") {
    const flags = readFlagsStrict(args, 1, { valued: ["--root", "--dir"], switches: ["--no-goldfish-running"] });
    return flags !== null && flags.values.get("--root") === root && C73_REL_PATH(flags.values.get("--dir")) && flags.values.get("--dir").startsWith("scratch/");
  }
  if (args[0] !== "critic-round" || args[1] !== "prepare") return false;
  const split = args.indexOf("--");
  // C75 P R-1: the plain full round (no --delta, no check command) is admitted only with --confirm-full-round, the form C75 B prints.
  if (split < 0) return sanctionedPlainFullRoundArgs(args, root);
  const check = args.slice(split + 1);
  // The check is run by the delta driver: `node` and plain repository-relative words only (no inline code, no absolute or parent path, no shell metacharacter).
  if (check.length < 2 || check.length > 16 || check[0] !== "node" || ["-e", "-p", "--eval", "--print"].includes(check[1])) return false;
  if (!check.slice(1).every((word) => /^[A-Za-z0-9._=:@/-]+$/u.test(word) && !word.startsWith("/") && !word.split("/").includes(".."))) return false;
  // A test run (`node --test ...`) or a script of the repository; a script the caller just wrote under scratch/ or .claude/ is not a check this lane runs and commits behind.
  if (!check[1].startsWith("--test") && (!check[1].endsWith(".mjs") || check[1].startsWith("scratch/") || check[1].startsWith(".claude/"))) return false;
  if (check.slice(1).some((word) => word.startsWith("scratch/") || word.startsWith(".claude/")) && !check[1].startsWith("--test")) return false;
  const flags = readFlagsStrict(args.slice(0, split), 2, {
    valued: ["--root", "--spec", "--base", "--candidate", "--model-id", "--effort", "--label", "--delta-input", "--session-label", "--agent-type", "--route-id", "--adapter", "--provider"],
    switches: ["--delta", "--commit", "--confirm-full-round"],
  });
  if (flags === null || !flags.switches.has("--delta") || flags.values.get("--root") !== root) return false;
  const { values } = flags;
  return ["--spec", "--base", "--candidate", "--delta-input", "--label"].every((flag) => values.has(flag))
    && C73_REL_PATH(values.get("--delta-input")) && C73_LABEL.test(values.get("--label")) && roundRangeAndRouteOk(values);
}

/** The range and route flags both round shapes share: spec, base, candidate (full commit id), and the optional route identity and effort. */
function roundRangeAndRouteOk(values) {
  return C73_REL_PATH(values.get("--spec")) && /^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/u.test(values.get("--base")) && !values.get("--base").includes("..")
    && /^[a-f0-9]{40,64}$/u.test(values.get("--candidate"))
    && ["--model-id", "--session-label", "--agent-type", "--route-id", "--adapter", "--provider"].every((flag) => !values.has(flag) || C73_IDENT.test(values.get(flag)))
    && (!values.has("--effort") || ["low", "medium", "high", "xhigh", "max"].includes(values.get("--effort")));
}

/**
 * C75 P R-1 (PO tile: attempt 2 replaces attempt 1): `prepare-dispatch.mjs critic-round prepare --root <root> --spec <spec> --base <ref> --candidate <full commit id> --model-id <id> --effort <effort> [route flags] --confirm-full-round`,
 * the plain full round C75 B prints for SCF-PARTIAL-ROUND-FULL-REPEAT. No --delta, --delta-input, --commit, --label or check command, and no evidence or guardrail flag: those belong to other shapes.
 */
function sanctionedPlainFullRoundArgs(args, root) {
  const flags = readFlagsStrict(args, 2, {
    valued: ["--root", "--spec", "--base", "--candidate", "--model-id", "--effort", "--session-label", "--agent-type", "--route-id", "--adapter", "--provider"],
    switches: ["--confirm-full-round", "--auto", "--allow-missing-verify"],
  });
  if (flags === null || flags.values.get("--root") !== root) return false;
  const { values, switches } = flags;
  if (switches.has("--auto")) {
    return (!values.has("--spec") || C73_REL_PATH(values.get("--spec")))
      && (!values.has("--base") || (/^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/u.test(values.get("--base")) && !values.get("--base").includes("..")))
      && (!values.has("--candidate") || /^[a-f0-9]{40,64}$/u.test(values.get("--candidate")))
      && ["--model-id", "--session-label", "--agent-type", "--route-id", "--adapter", "--provider"].every((flag) => !values.has(flag) || C73_IDENT.test(values.get(flag)))
      && (!values.has("--effort") || ["low", "medium", "high", "xhigh", "max"].includes(values.get("--effort")));
  }
  if (!switches.has("--confirm-full-round") || switches.has("--allow-missing-verify")) return false;
  return ["--spec", "--base", "--candidate", "--model-id", "--effort"].every((flag) => values.has(flag)) && roundRangeAndRouteOk(values);
}

/** C75 P R-13 (PO tile: batch triage): `security-scan.mjs --record-triage-file scratch/<list>.json [--root <root>]`, the form C75 K prints; the other flags of the scan and of `--record-triage` stay refused. */
export function sanctionedSecurityScanTriageFileArgs(args, root) {
  const flags = readFlagsStrict(args, 0, { valued: ["--record-triage-file", "--root"], switches: [] });
  if (flags === null || !flags.values.has("--record-triage-file") || (flags.values.has("--root") && flags.values.get("--root") !== root)) return false;
  const file = flags.values.get("--record-triage-file");
  return C73_REL_PATH(file) && file.startsWith("scratch/") && file.endsWith(".json");
}

const ARCH_BOUNDARY_SCRIPTS_DIR = join(PLUGIN_ROOT, "scripts");
const ARCH_BOUNDARY_PRD_PATH = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*\.md$/u;
const isArchBoundaryMarkdown = (value) => ARCH_BOUNDARY_PRD_PATH.test(value ?? "") && !value.split("/").includes("..");

/** AC-264 (C86-W4): read-only `architecture-boundary-check.mjs` (`--preview-prd` / plain check / `--json`), in layer 11 so both `devplan-shell-lane` and `lifecycle-gate` (layer 15) import strictly downward. */
export function isReadOnlyArchitectureBoundaryCheckInvocation(invocation, root, options = {}) {
  const name = relativeUnderRoot(invocation.script, ARCH_BOUNDARY_SCRIPTS_DIR, { platform: options.platform ?? process.platform, lstatFn: options.lstatFn });
  if (name !== "architecture-boundary-check.mjs") return false;
  return matchFlagSpec(invocation.args, {
    optional: { "--json": true },
    optionalValue: { "--root": (value) => value === root, "--preview-prd": isArchBoundaryMarkdown },
  });
}

export function isReadOnlyArchitectureBoundaryCheckCommand(command, root, options = {}) {
  if (typeof command !== "string" || command === "") return false;
  const invocation = resolveSanctionedScriptInvocation(command, root, options);
  return invocation !== null && isReadOnlyArchitectureBoundaryCheckInvocation(invocation, root, options);
}
const PR_MERGE_EXEC_REF_RE = /^refs\/heads\/[A-Za-z0-9._/-]{1,200}$/u;
const PR_MERGE_EXEC_REMOTE_RE = /^[A-Za-z0-9._-]{1,80}$/u;
const PR_MERGE_EXEC_OID_RE = /^[a-f0-9]{40,64}$/u;
const PR_MERGE_EXEC_REQ_RE = /^scratch\/pr-merge-request-[a-f0-9]{64}\.json$/u;
const PR_MERGE_EXEC_PROOF_RE = /^scratch\/pr-merge-proof-[a-f0-9]{64}\.json$/u;
const isPrMergeBranchRef = (v) => typeof v === "string" && PR_MERGE_EXEC_REF_RE.test(v) && !v.includes("..") && !v.endsWith("/") && !v.includes("//");
const isStrictUtcIso = (v) => typeof v === "string" && Number.isFinite(Date.parse(v)) && new Date(Date.parse(v)).toISOString() === v;

/** ADR-0131 (C103): closed argv admission for `pr-merge-executor.mjs` (`prepare` anytime; `execute` ready-only). */
export function sanctionedPrMergeExecutorArgs(args, root, options = {}) {
  const sub = args[0];
  if (sub !== "prepare" && sub !== "execute") return false;
  if (sub === "execute" && options.notReady === true) return false;
  const valued = sub === "prepare"
    ? ["--root", "--pr", "--remote", "--head-ref", "--base-ref", "--merge-method", "--delete-remote-branch", "--expires-at"]
    : ["--root", "--pr", "--remote", "--head-ref", "--base-ref", "--merge-method", "--delete-remote-branch", "--candidate", "--request", "--proof", "--audit-store"];
  const flags = readFlagsStrict(args, 1, { valued, switches: [] });
  if (flags === null) return false;
  const { values } = flags;
  if (values.get("--root") !== root) return false;
  const prRaw = values.get("--pr") ?? "";
  if (!/^[1-9][0-9]{0,9}$/u.test(prRaw) || !Number.isSafeInteger(Number(prRaw))) return false;
  if (!PR_MERGE_EXEC_REMOTE_RE.test(values.get("--remote") ?? "")) return false;
  const headRef = values.get("--head-ref"), baseRef = values.get("--base-ref");
  if (!isPrMergeBranchRef(headRef) || !isPrMergeBranchRef(baseRef) || headRef === baseRef) return false;
  if (!["merge", "squash", "rebase"].includes(values.get("--merge-method"))) return false;
  if (values.has("--delete-remote-branch") && !["true", "false"].includes(values.get("--delete-remote-branch"))) return false;
  if (sub === "prepare") {
    return !values.has("--expires-at") || isStrictUtcIso(values.get("--expires-at"));
  }
  if (values.has("--candidate") && !PR_MERGE_EXEC_OID_RE.test(values.get("--candidate"))) return false;
  if (values.has("--request") !== values.has("--proof")) return false;
  if (values.has("--request")) {
    const spelling = { platform: options.platform ?? process.platform, lstatFn: options.lstatFn };
    const toRel = (v) => (typeof v === "string" && v.startsWith("scratch/") ? v : relativeUnderRoot(v, root, spelling));
    if (!PR_MERGE_EXEC_REQ_RE.test(toRel(values.get("--request")) ?? "") || !PR_MERGE_EXEC_PROOF_RE.test(toRel(values.get("--proof")) ?? "")) return false;
  }
  if (values.has("--audit-store") && !sanctionedAuditBundleRunStoreArgs(["export", "--root", root, "--to", values.get("--audit-store")], root)) return false;
  return true;
}
