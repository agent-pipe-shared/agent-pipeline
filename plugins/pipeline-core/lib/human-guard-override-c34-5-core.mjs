// SPDX-License-Identifier: SUL-1.0
// Guard module "human-guard-override-c34-5-core" (layer 4), split out of human-guard-override.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHmac, randomBytes } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readFileSync, readSync, readdirSync, realpathSync, unlinkSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { spawnSync } from "node:child_process";
import { buildGuardHandoffOfferEvent, GUARD_HANDOFF_JOURNAL_REFUSAL, GUARD_HANDOFF_OFFER_OMISSIONS, GUARD_HANDOFF_REDACTION_POLICY, recordGuardHandoffOffer } from "./guard-handoff-offer.mjs";
import { admissionProgress } from "./admission-progress.mjs";
import { assessWindowsPrivatePath } from "./windows-private-state.mjs";
import { inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";
import * as sessionAuthorityRegistry from "./session-authority-registry.mjs";
import { HumanGuardOverrideError, convertPatchEnvelopeToUnifiedDiff, fail, patchPreflightFail, patchUnsupportedFail } from "./human-guard-override-patch-core.mjs";
import { CAPABILITY_SCHEMA, DEFAULT_TTL_MS, NATIVE_CAPABILITY_SCHEMA, NATIVE_FILE_TOOLS, NATIVE_REQUEST_SCHEMA, REQUEST_SCHEMA, SHA256, canonical, controlPathTopology, exactKeys, isNativeRequestSchema, key, localPluginInstallSourceObservation, object, physicalRoot, readJson, safePrivateFile, sha, storage, toolInputIdentitySha256, topology, writeExclusive } from "./human-guard-override-c34-1-core.mjs";
import { NATIVE_TARGET_MAX_BYTES, assertRawDenials, captureNativeTargetPreimages, crossRepositoryTargetRoot, denialDigests, denialRetryActions, nativeTargetFrame, nativeTargetsValid, persistedDenialsValid, pluginIdentity, policyIdentity, repositoryObservation, safePath } from "./human-guard-override-c34-2-core.mjs";
import { AUDIT_LOCK_RECOVERY_FILE, classifyNonLiftableGuardDenials, decisionPreview, eligibility, lifecycleNotReadyRecovery, recoveryRoute, requestPath } from "./human-guard-override-c34-3-core.mjs";
import { appendAudit, appendCommandOfferJournal, auditState, hgoAuthorityPortByCommon, hgoLegacyAuthorityOperations, routeHandsCommandToHuman, verifiedAuditEntries } from "./human-guard-override-c34-4-core.mjs";

/**
 * The five SHA-256 context digests `buildGuardHandoffOfferEvent` requires, every
 * one derived with this module's own `sha()` over values the denial already holds
 * -- never over raw command text, argv, or tool input.
 */
function commandOfferDigests({ repo, repository, policy, toolName, eligiblePaths }) {
  return {
    candidateDigest: sha({
      kind: "pipeline.guard-handoff-offer-candidate.v1",
      fingerprint: repository?.fingerprintSha256 ?? null,
      head: repository?.head ?? null,
      tree: repository?.tree ?? null,
      statusSha256: repository?.statusSha256 ?? null,
    }),
    repositoryFingerprint: SHA256.test(String(repository?.fingerprintSha256))
      ? repository.fingerprintSha256
      : sha({ physicalRoot: repo.root, physicalCommon: repo.common }),
    scopeDigest: sha({
      kind: "pipeline.guard-handoff-offer-scope.v1",
      root: repo.root,
      toolName: String(toolName ?? ""),
      eligiblePaths: [...(eligiblePaths ?? [])].map(String).sort(),
    }),
    policyDigest: sha(policy),
    redactionPolicyDigest: sha({
      policy: GUARD_HANDOFF_REDACTION_POLICY,
      omissions: GUARD_HANDOFF_OFFER_OMISSIONS,
    }),
  };
}

/**
 * R-AC-08/R-AC-10 seam: no external-operator route leaves this module until its
 * hand-off has been journaled as a validated `command-offer` in state `offered`.
 *
 * Fail-closed shape on ANY journaling failure: the same `status`/`code` -- the
 * denial itself must still reach the caller -- with `nextAction` ABSENT and a
 * typed `journalRefusal`. Deliberately not a throw: this runs inside a PreToolUse
 * hook, where a throw would replace a typed refusal with an unroutable crash
 * (the exact defect ADR-0059 Decision 4 already had to close once).
 */
/**
 * True only when the route puts a command in front of the human: a non-empty `command` or `copyCommand` in its action. The route
 * builders disclose a command only for a non-secret Bash input (recoveryRoute, HGO-EXTERNAL-PROJECT-BOUNDARY); every other
 * external-operator route carries a tool name and a digest and nothing to run.
 */
/** A closed-text phase mark for the opt-in authority trace; only characters of a code or a tool name pass, everything else becomes "_". */
function hgoProgress(label, detail = "") {
  admissionProgress(detail === "" ? label : `${label}:${String(detail).replace(/[^A-Za-z0-9_.,:-]/gu, "_")}`);
}

function journaledExternalOperatorRoute(route, {
  repo, repository, pluginRoot, toolName, denials, eligiblePaths, nowMs, appendCommandOffer,
}) {
  try {
    const paths = storage(repo.common);
    const offer = buildGuardHandoffOfferEvent({
      route,
      toolName,
      ...commandOfferDigests({
        repo,
        repository,
        policy: policyIdentity(repo.root, pluginRoot, denials),
        toolName,
        eligiblePaths,
      }),
      occurredAtEpochMs: nowMs,
    });
    return hgoPlanningPublication({repo, paths, entry: "record-denial", intendedPath: paths.commandOffers, inputSha256: sha(offer)}, () => {
      recordGuardHandoffOffer({ offer, append: (value) => appendCommandOffer(value, { paths }) });
      return route;
    });
  } catch {
    const refused = Object.fromEntries(
      Object.entries(route).filter(([name]) => name !== "nextAction"),
    );
    return { ...refused, journalRefusal: GUARD_HANDOFF_JOURNAL_REFUSAL };
  }
}

const CAPABILITY_KEYS = [
  "schema",
  "status",
  "root",
  "requestSha256",
  "planSha256",
  "selectionSha256",
  "reasonSha256",
  "humanApproval",
  "plugin",
  "repository",
  // Part A step 5 (design doc §1.4): the exact candidate the PO's signature
  // covers ({commit, tree} | null) -- signature path only, null on the chat
  // path (Finding 1's scope). Additive on v2 (design doc §1.7 leaves the v2-vs-v3
  // choice to this dispatch; this is the only in-tree exact-key-set reader of
  // this schema outside this file's own tests, per grep, so keeping v2 does not
  // silently break another reader).
  "signedCandidate",
  "toolName",
  "toolInputSha256",
  "commandClass",
  "externalReadOnly",
  "denials",
  "policy",
  "preview",
  "eligiblePaths",
  "mode",
  "authorSourceRoot",
  "authorizedAt",
  "expiresAt",
  "consumedAt",
  "mac",
];

export function capabilityMac(secret, value) {
  const core = Object.fromEntries(
    Object.entries(value).filter(([name]) => name !== "mac"),
  );
  return createHmac("sha256", secret).update(canonical(core)).digest("hex");
}

export function validatedCapability(paths, path) {
  const value = readJson(path);
  const native = value.schema === NATIVE_CAPABILITY_SCHEMA;
  if (!exactKeys(value, native ? [...CAPABILITY_KEYS, "nativeTargets"] : CAPABILITY_KEYS)
    || !(value.schema === CAPABILITY_SCHEMA || native)
    || (native && (!NATIVE_FILE_TOOLS.has(value.toolName) || !nativeTargetsValid(value.nativeTargets, value.eligiblePaths)))
    || !new Set(["armed", "consumed"]).has(value.status)
    || !SHA256.test(value.requestSha256 ?? "")
    || !SHA256.test(value.planSha256 ?? "")
    || !SHA256.test(value.selectionSha256 ?? "")
    || !SHA256.test(value.reasonSha256 ?? "")
    || !(object(value.humanApproval)
      && ((value.humanApproval.mode === "chat-attributed-unattested"
        && exactKeys(value.humanApproval, ["mode", "kind"])
        && new Set(["human-guard-override", "external-read-only-po-chat"]).has(value.humanApproval.kind))
        || (value.humanApproval.mode === "signature-verified"
          && exactKeys(value.humanApproval, ["mode"]))))
    || !SHA256.test(value.toolInputSha256 ?? "")
    || typeof value.commandClass !== "string" || value.commandClass.trim() === ""
    || typeof value.externalReadOnly !== "boolean"
    || !(value.signedCandidate === null
      || (object(value.signedCandidate) && exactKeys(value.signedCandidate, ["commit", "tree"])
        && typeof value.signedCandidate.commit === "string" && value.signedCandidate.commit !== ""
        && typeof value.signedCandidate.tree === "string" && value.signedCandidate.tree !== ""))
    || !object(value.policy) || !object(value.preview)
    || !persistedDenialsValid(value)
    || !new Set(["standard", "pipeline-author-repair", "global-plugin-install"]).has(value.mode)
    || !(value.authorSourceRoot === null || typeof value.authorSourceRoot === "string")
    || !SHA256.test(value.mac ?? "")
    || !(value.consumedAt === null || typeof value.consumedAt === "string")
    || value.mac !== capabilityMac(key(paths), value)) {
    fail("HGO-CAPABILITY", "override capability authentication failed");
  }
  return value;
}

/**
 * ADR-0096 (D248): the consumed override capabilities of this device, each authenticated by its MAC, as the bounded facts the
 * close's gate-definition walk needs. Read-only: it creates no directory and no key; a missing store or key answers [] and an
 * unreadable or unauthenticated file is skipped (the walk then finds no proof for that change, which is the safe side).
 */
export function readConsumedOverrideCapabilities({ commonDir } = {}) {
  if (typeof commonDir !== "string" || commonDir === "") return [];
  const base = join(commonDir, "agent-pipeline", "human-guard-overrides");
  const paths = { base, capabilities: join(base, "capabilities"), key: join(base, "audit.key") };
  if (!existsSync(paths.capabilities) || !existsSync(paths.key)) return [];
  let names = [];
  try { names = readdirSync(paths.capabilities).filter((name) => name.endsWith(".json")).sort().slice(0, 4096); } catch { return []; }
  const found = [];
  for (const name of names) {
    let capability;
    try { capability = validatedCapability(paths, join(paths.capabilities, name)); } catch { continue; }
    if (capability.status !== "consumed" || !Array.isArray(capability.eligiblePaths)) continue;
    found.push(Object.freeze({
      planSha256: capability.planSha256,
      eligiblePaths: capability.eligiblePaths.filter((entry) => typeof entry === "string"),
      head: typeof capability.repository?.head === "string" ? capability.repository.head : null,
      mode: capability.humanApproval?.mode ?? null,
      signedCandidate: capability.signedCandidate ?? null,
      consumedAt: capability.consumedAt,
    }));
  }
  return found;
}

export function hasAuthorizedAuditEntry(paths, capability) {
  const entries = verifiedAuditEntries(paths, key(paths));
  return entries.some(({ event }) => event?.type === "authorized"
    && event.requestSha256 === capability.requestSha256
    && event.planSha256 === capability.planSha256
    && event.reasonSha256 === capability.reasonSha256
    && event.selectionSha256 === capability.selectionSha256
    && canonical(event.humanApproval) === canonical(capability.humanApproval)
    && event.mode === capability.mode
    && event.authorSourceRoot === capability.authorSourceRoot
    && event.at === capability.authorizedAt);
}

export function validatedRequest(paths, requestSha256, request = readJson(requestPath(paths, requestSha256))) {
  const native = isNativeRequestSchema(request.schema);
  const patchBearing = request.schema === NATIVE_REQUEST_SCHEMA;
  if (!exactKeys(request, [
    "schema", "root", "plugin", "repository", "toolName", "toolInputSha256", "denials",
    "policy", "preview", "eligiblePaths", "commandClass", "externalReadOnly", "mode", "authorSourceRoot", "createdAt", "expiresAt",
    ...(native ? ["nativeTargets"] : []),
    ...(patchBearing ? ["patchInput"] : []),
  ])
    || (patchBearing && !(request.toolName === "apply_patch"
      ? object(request.patchInput) && typeof request.patchInput.command === "string"
        && toolInputIdentitySha256(request.toolName, request.patchInput) === request.toolInputSha256
      : request.patchInput === null))
    || !(request.schema === REQUEST_SCHEMA || native) || request.root === undefined
    || (native && (!NATIVE_FILE_TOOLS.has(request.toolName) || !nativeTargetsValid(request.nativeTargets, request.eligiblePaths)))
    || !new Set(["standard", "pipeline-author-repair-candidate", "global-plugin-install"]).has(request.mode)
    || request.authorSourceRoot !== null
    || typeof request.externalReadOnly !== "boolean"
    || !SHA256.test(request.toolInputSha256) || !persistedDenialsValid(request)
    || sha(request) !== requestSha256) fail("HGO-REQUEST", "override request is invalid");
  return request;
}

// Runs inside prepareHumanGuardOverrideForSignature after planning and before any
// authorization, intent or signature material exists. Consume-time behaviour is unchanged.
export function preflightPatchBeforeSignature(repo, paths, requestSha256, spawn) {
  const request = validatedRequest(paths, requestSha256);
  if (request.toolName !== "apply_patch") return;
  if (request.schema !== NATIVE_REQUEST_SCHEMA) {
    fail("HGO-PATCH-LEGACY", "request predates the stored patch text; record a fresh denial");
  }
  // E17: an out-of-root patch is read and checked against its own bound root, with the
  // same relative names the preimages were captured under; an in-root request is unchanged.
  const frame = nativeTargetFrame(repo.root, request.commandClass, request.eligiblePaths);
  const frozen = new Map(request.nativeTargets.targets.map((row, index) => [frame.relatives[index], row.preimage]));
  const diff = convertPatchEnvelopeToUnifiedDiff(request.patchInput.command, (rawPath) => {
    const safe = safePath(frame.root, rawPath);
    const preimage = safe === null ? undefined : frozen.get(safe.relative);
    if (preimage === undefined) patchUnsupportedFail();
    if (preimage.status === "absent") return { path: safe.relative, text: null };
    const bytes = readFileSync(safe.absolute);
    if (sha(bytes) !== preimage.sha256) fail("HGO-NATIVE-TARGET-DRIFT", "signed native target preimages changed");
    const text = bytes.toString("utf8");
    if (!Buffer.from(text, "utf8").equals(bytes)) patchUnsupportedFail();
    return { path: safe.relative, text };
  });
  const scratch = `${requestPath(paths, requestSha256)}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
  let applied;
  try {
    writeExclusive(scratch, Buffer.from(diff, "utf8"));
    applied = spawn("git", ["apply", "--check", "--unidiff-zero", "--whitespace=nowarn", "--", scratch], {
      cwd: frame.root,
      encoding: "utf8",
      shell: false,
      timeout: 30000,
      env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(frame.root) },
    });
  } finally {
    try { unlinkSync(scratch); } catch {}
  }
  if (applied?.status !== 0 || applied?.error) patchPreflightFail();
}

// ---------------------------------------------------------------------------------
// ADR-0059 Decision 4: every denial reports its next step. recordHumanGuardDenial() below
// has THREE outcomes, not one -- it returns `planned` (there is a next step to print), it
// returns one of the other typed statuses (the route machinery worked and answered "not
// this way"), or it throws (the route machinery could not answer at all). Consuming guards
// rendered only the first and swallowed the other two, so a denial that could not be
// routed printed exactly like a denial that was never eligible for one: silence, the one
// outcome Decision 4 does not admit. Observed twice in the field -- a grammar denial
// against a path outside the repository root, and a TP-7 denial against a
// `plugins/pipeline-core/**` path (every write there is author repair and needs an explicit
// author source root, so it never reaches `planned`).
//
// This renders the line a guard prints INSTEAD of a route. The defect being closed is the
// swallowed reason, not the missing route, so this deliberately offers no command: it says
// that a route was attempted, and what the attempt observed.
//
// The digest omission below is a UX/attention nudge, not a security boundary: it is meant to
// make a human notice and personally drive a non-planned (e.g. author-repair) ceremony, not to
// keep an agent from learning requestSha256. It does not, because it cannot -- the underlying
// request record is written unconditionally to
// `<paths.requests>/<requestSha256>.json` before this function ever runs (`:1471`), and any
// session with ordinary filesystem read access can recover the digest from there. The real
// security boundary is downstream and unrelated to this rendering: authorizeHumanGuardOverride()
// and authorizeHumanGuardOverrideBySignature() cannot arm a capability without, respectively, an
// in-session activation gated to `chat` mode, or a genuine Ed25519 signature verified against the
// committed trust anchor (ADR-0059) -- neither of which knowing this digest grants. What this
// function still bounds, for its own sake (defense in depth, not the actual access control): only
// two tokens ever reach the output, each rendered only if it matches a typed-token shape and is
// short -- so no `/`, `\`, `:`, whitespace or newline can pass -- plus a fixed clause selected by
// the observed status. No error message, no stack, no digest, no path. `candidateSourceRoot`
// (the one field of a non-planned outcome carrying an absolute host path) is never read.
// ---------------------------------------------------------------------------------
const ROUTE_STATUS_TOKEN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;

const ROUTE_CODE_TOKEN = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*$/u;

const ROUTE_SUBJECT_TOKEN = /^[a-z]+(?: [a-z]+)*$/u;

const ROUTE_TOKEN_MAX_LENGTH = 64;

const ROUTE_UNTYPED_CODE = "HGO-UNTYPED";

const GRAMMAR_NO_OVERRIDE_CODE = "HGO-NONOVERRIDABLE-GRAMMAR";

const GRAMMAR_ADMITTED_EXAMPLE = "one simple command per call, such as `rg -n needle probe.txt` (the complete admitted list is printed above).";

const ROUTE_UNTYPED_STATUS = "unrecognized";

/**
 * Why THIS status carries no route. Keyed on the value actually observed; a status with no
 * entry here is still reported, just without a clause -- the guard never invents one.
 */
const ROUTE_STATUS_EXPLANATION = Object.freeze({
  "author-repair-required":
    "the target is Pipeline plugin source, so an override is author repair and needs an "
    + "explicit author source root, which a guard cannot select on the human's behalf",
  "narrower-recovery-required":
    "a narrower typed recovery is required instead of a general override",
  "external-operator-required":
    "the exact action must be carried out by an attended operator outside this session",
});

function routeToken(value, pattern, fallback) {
  return typeof value === "string"
    && value.length > 0
    && value.length <= ROUTE_TOKEN_MAX_LENGTH
    && pattern.test(value)
    ? value
    : fallback;
}

// T90-F2 (Ruling 125, Critic T90 F1/F2): the typed recovery of an ambiguous audit lock reaches a
// human. The recovery is produced by ambiguousAuditLockRefusal, but its `command` is never read
// here: every entry of `recovery.files` is re-validated against the closed shape below (one bad
// entry rejects the whole recovery, which fails closed to the unchanged two-line text) and the
// command is re-rendered from the validated files only.
const AUDIT_LOCK_AMBIGUOUS_CODE = "HGO-AUDIT-LOCK-AMBIGUOUS";

const AUDIT_LOCK_RECOVERY_MAX_FILES = 8;

const AUDIT_LOCK_RECOVERY_PRECONDITION = "only after confirming that no other Pipeline session is running an override ceremony";

/**
 * The ONE fixed attended-recovery line for an ambiguous audit lock, shared by the route renderer
 * below and the guard-human-override CLI.
 * @param {unknown} error a refusal carrying `code` and `recovery`.
 * @param {{platform?: string}} [options] delete-verb selector; the host platform when absent.
 * @returns {string|null} the line, or null when the code is not the ambiguous-lock code or the
 *   recovery is not well-formed (callers then print exactly what they printed before).
 */
export function humanGuardAuditLockRecoveryLine(error, options = {}) {
  try {
    if (error === null || typeof error !== "object" || error.code !== AUDIT_LOCK_AMBIGUOUS_CODE) return null;
    const recovery = error.recovery;
    if (recovery === null || typeof recovery !== "object" || Array.isArray(recovery)) return null;
    if (!Array.isArray(recovery.files)) return null;
    const files = Array.from(recovery.files);
    if (files.length === 0 || files.length > AUDIT_LOCK_RECOVERY_MAX_FILES) return null;
    for (const file of files) {
      if (typeof file !== "string" || !AUDIT_LOCK_RECOVERY_FILE.test(file)) return null;
    }
    const quoted = [...new Set(files)].map((file) => `'${file}'`);
    const requested = options !== null && typeof options === "object" ? options.platform : undefined;
    const win32 = (typeof requested === "string" ? requested : process.platform) === "win32";
    const caution = win32
      ? "; on win32 the lock owner may still be live, because a busy owner is reported as ambiguous too"
      : "";
    const command = win32
      ? `Remove-Item -LiteralPath ${quoted.join(", ")}`
      : `rm -- ${quoted.join(" ")}`;
    return `Recovery (attended, run from the main checkout root (the directory that holds .git), ${AUDIT_LOCK_RECOVERY_PRECONDITION}${caution}): ${command}`;
  } catch {
    return null;
  }
}

/**
 * @param {string} subject short noun the denying guard uses for the refused thing ("command", "edit").
 * @param {{planned?: object}|{error?: unknown}} outcome exactly what route planning produced.
 * @param {{platform?: string}} [options] selects the delete verb of the audit-lock recovery line; the host platform when absent.
 * @returns {string} two lines: that no route is offered, and the typed reason why; for code
 *   HGO-AUDIT-LOCK-AMBIGUOUS with a well-formed `error.recovery`, a third line carrying the
 *   attended recovery (humanGuardAuditLockRecoveryLine).
 */
export function humanGuardRouteUnavailableReason(subject, outcome = {}, options = {}) {
  const noun = routeToken(subject, ROUTE_SUBJECT_TOKEN, "action");
  // C73 G7e (C6): a refusal of the closed shell grammar has no override at all, so it never says the guard "attempted to plan one" and prints no planner reason: it says so plainly and names an admitted shape.
  const routeCode = object(outcome) ? (Object.hasOwn(outcome, "error") ? outcome.error?.code : outcome.planned?.code) : undefined;
  if (routeCode === GRAMMAR_NO_OVERRIDE_CODE) {
    return `No override exists for this ${noun}: the shell grammar is closed and no human can lift it. Re-spell it as one admitted shape, for example: ${GRAMMAR_ADMITTED_EXAMPLE}`;
  }
  const headline = `No human override route is offered for this exact ${noun}; the guard attempted to plan one.`;
  if (object(outcome) && Object.hasOwn(outcome, "error")) {
    const code = routeToken(outcome.error?.code, ROUTE_CODE_TOKEN, ROUTE_UNTYPED_CODE);
    const reason = `${headline}\nReason: planning the route failed with code=${code}.`;
    const recoveryLine = code === AUDIT_LOCK_AMBIGUOUS_CODE
      ? humanGuardAuditLockRecoveryLine(outcome.error, options)
      : code === "HGO-REQUEST-NAMESPACE-FULL"
        ? `Repair: ${HGO_SWEEP_REPAIR}`
        : null;
    return recoveryLine === null ? reason : `${reason}\n${recoveryLine}`;
  }
  const planned = object(outcome) && object(outcome.planned) ? outcome.planned : {};
  const status = routeToken(planned.status, ROUTE_STATUS_TOKEN, ROUTE_UNTYPED_STATUS);
  const code = Object.hasOwn(planned, "code")
    ? routeToken(planned.code, ROUTE_CODE_TOKEN, ROUTE_UNTYPED_CODE)
    : null;
  const explanation = ROUTE_STATUS_EXPLANATION[status] ?? null;
  return `${headline}\nReason: the override planner returned status=${status}`
    + (code === null ? "" : `, code=${code}`)
    + (explanation === null ? "" : ` (${explanation})`)
    + ".";
}

/**
 * Read-only companion for diagnostics. Unlike recordHumanGuardDenial(), this
 * deliberately does not construct repository topology or append a request.
 */
export function previewHumanGuardRecovery({ rootDir, pluginRoot, toolName, toolInput, eligibilityOptions = {} } = {}) {
  const root = physicalRoot(rootDir);
  const eligible = eligibility(root, toolName, toolInput, eligibilityOptions);
  if (eligible.eligible || eligible.authorCandidate) return null;
  return recoveryRoute(eligible.code, toolName, toolInput, eligible.paths, { root, pluginRoot, repository: null });
}

export function recordHumanGuardDenial({
  rootDir,
  pluginRoot,
  provider = "codex",
  toolName,
  toolInput,
  denials,
  nowMs = Date.now(),
  ttlMs = DEFAULT_TTL_MS,
  spawn = spawnSync,
  codexSpawn = spawnSync,
  // R-AC-08: injectable only so a test can substitute the append; production
  // always journals through this module's own fsync'd writer.
  appendCommandOffer = appendCommandOfferJournal,
} = {}) {
  assertRawDenials(denials);
  // Phase marks for the opt-in authority trace (a no-op without it): a native Windows consumer spent 126 to 144 s in ONE refusal and the
  // trace line could not say which step or which denial. The marks carry the tool name and the guard reason codes only (closed text,
  // no command, path or input).
  hgoProgress("hgo-start", `${toolName}:${denials.slice(0, 2).map((row) => String(row?.reason ?? "").split(":")[0]).join(",")}`);
  const pureRecovery = classifyNonLiftableGuardDenials(denials);
  if (pureRecovery !== null) return pureRecovery;
  const lifecycleRecovery = lifecycleNotReadyRecovery(denials);
  if (lifecycleRecovery !== null) return lifecycleRecovery;
  const physicalRootDir = physicalRoot(rootDir);
  let eligible = eligibility(physicalRootDir, toolName, toolInput);
  hgoProgress("hgo-eligibility", eligible.eligible ? "eligible" : (eligible.authorCandidate ? "author-candidate" : (eligible.code ?? "not-eligible")));
  const isLocalPluginInstall = eligible.eligible && eligible.mode === "global-plugin-install";
  // NVA-CROSSREPOLEDGER-1: bind command evaluation and ledger append to the guarded
  // command's actual cross-repository target repository, not this coordinating
  // session's own root -- see crossRepositoryTargetRoot()'s header. `null` covers both
  // an ordinary command AND an out-of-root target with no repository of its own; both
  // fall through unchanged to physicalRootDir exactly as before this fix.
  let crossRepositoryRoot = eligible.eligible && eligible.commandClass === "cross-repository-target"
    ? crossRepositoryTargetRoot(eligible.crossBoundaryTarget, spawn)
    : null;
  // E17: a native Write/Edit/apply_patch under the cross-repository class binds its
  // preimages to the resolved target root (nativeTargetFrame()). A target that cannot be
  // bound is a typed refusal through the existing external-project-boundary route --
  // never a throw, and never a request the human could not clear.
  if (eligible.eligible && eligible.commandClass === "cross-repository-target" && NATIVE_FILE_TOOLS.has(toolName)) {
    try { nativeTargetFrame(crossRepositoryRoot ?? physicalRootDir, eligible.commandClass, eligible.paths); }
    catch (error) {
      if (!(error instanceof HumanGuardOverrideError)) throw error;
      eligible = { eligible: false, code: "HGO-NONOVERRIDABLE-CROSS-BOUNDARY", paths: eligible.paths };
      crossRepositoryRoot = null;
    }
  }
  const repo = isLocalPluginInstall
    ? controlPathTopology(physicalRootDir)
    : topology(crossRepositoryRoot ?? physicalRootDir, spawn);
  const repository = isLocalPluginInstall
    ? localPluginInstallSourceObservation(repo, { spawn: codexSpawn })
    : repositoryObservation(repo.root, spawn, repo.planningDeadline);
  hgoProgress("hgo-observed");
  if (denials.some(({ guard }) => String(guard) === "guard-push.mjs")) {
    const pushRoute = recoveryRoute(
      eligible.code === "HGO-NONOVERRIDABLE-SECRET" ? "HGO-NONOVERRIDABLE-SECRET" : "HGO-PUBLICATION-REQUIRED",
      toolName,
      toolInput,
      [],
      { root: repo.root, pluginRoot, repository, denials },
    );
    return pushRoute.status === "external-operator-required" && routeHandsCommandToHuman(pushRoute)
      ? journaledExternalOperatorRoute(pushRoute, {
        repo,
        repository,
        pluginRoot,
        toolName,
        denials,
        eligiblePaths: eligible.paths,
        nowMs,
        appendCommandOffer,
      })
      : pushRoute;
  }
  const retryActions = denialRetryActions(denials);
  if (retryActions.length > 0) {
    return {
      status: "narrower-recovery-required",
      code: "HGO-NORMAL-RETRY-ACTIONS",
      nextAction: {
        kind: "typed-recovery",
        actions: retryActions,
      },
    };
  }
  if (!eligible.eligible && !eligible.authorCandidate) {
    const route = recoveryRoute(eligible.code, toolName, toolInput, eligible.paths, {
      root: repo.root,
      pluginRoot,
      repository,
      denials,
    });
    // Only a route that really hands a human a command needs a journaled offer first (R-AC-08: the offer exists BEFORE a command is
    // handed over). A route that carries no command (a read the adapter cannot attest, sensitive input, a file outside the project)
    // hands over nothing, so it is returned at once: PO decision 2026-11-04 (a Windows consumer measured 144 s of plugin-identity
    // hashing and journaling under the registry lock for such a refusal). Every other route is returned unchanged.
    return route.status === "external-operator-required" && routeHandsCommandToHuman(route)
      ? journaledExternalOperatorRoute(route, {
        repo,
        repository,
        pluginRoot,
        toolName,
        denials,
        eligiblePaths: eligible.paths,
        nowMs,
        appendCommandOffer,
      })
      : route;
  }
  const paths = storage(repo.common);
  hgoProgress("hgo-policy");
  const policy = policyIdentity(repo.root, pluginRoot, denials);
  hgoProgress("hgo-policy-done");
  const commandClass = eligible.commandClass
    ?? (eligible.authorCandidate ? "pipeline-author-repair" : "exact-project-action");
  const preview = decisionPreview({
    toolName,
    toolInput,
    paths: eligible.paths,
    commandClass,
    denials,
  });
  const nativeFrame = NATIVE_FILE_TOOLS.has(toolName)
    && (eligible.mode === "standard" || eligible.authorCandidate === true)
    && eligible.paths.length > 0
    ? nativeTargetFrame(repo.root, commandClass, eligible.paths) : null;
  const nativeTargets = nativeFrame === null
    ? null : captureNativeTargetPreimages(nativeFrame.root, eligible.paths, nativeFrame.relatives);
  if (nativeTargets !== null && toolName === "apply_patch"
    && (!object(toolInput) || typeof toolInput.command !== "string" || toolInput.command.length > NATIVE_TARGET_MAX_BYTES)) {
    fail("HGO-PATCH-BOUND", "patch input is outside its closed bound");
  }
  hgoProgress("hgo-plugin-identity");
  const request = {
    schema: nativeTargets === null ? REQUEST_SCHEMA : NATIVE_REQUEST_SCHEMA,
    ...(nativeTargets === null ? {} : { nativeTargets, patchInput: toolName === "apply_patch" ? toolInput : null }),
    root: repo.root,
    plugin: pluginIdentity(pluginRoot, provider),
    repository,
    toolName,
    toolInputSha256: toolInputIdentitySha256(toolName, toolInput),
    commandClass,
    // This fact never admits a command by itself. It is bound to the exact
    // command and denial digests; at consumption the lifecycle guard reruns
    // its strict read-only classifier before presenting the same denial.
    externalReadOnly: toolName === "Bash"
      && denials.length === 1
      && denials[0]?.guard === "guard-lifecycle-ready.mjs"
      && String(denials[0]?.reason ?? "").startsWith("GUARD-READ-SCOPE-OUTSIDE-ROOT:"),
    denials: denialDigests(denials),
    policy,
    preview,
    eligiblePaths: eligible.paths,
    mode: eligible.authorCandidate ? "pipeline-author-repair-candidate" : eligible.mode,
    authorSourceRoot: null,
    createdAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + ttlMs).toISOString(),
  };
  const requestSha256 = sha(request);
  const path = requestPath(paths, requestSha256);
  const held = existsSync(path) ? 0 : readdirSync(paths.requests).length;
  if (held >= HGO_REQUEST_SOFT_CAP) {
    fail("HGO-REQUEST-NAMESPACE-FULL", `the override request namespace holds ${held} requests (cap ${HGO_REQUEST_SOFT_CAP}); ${HGO_SWEEP_REPAIR}`);
  }
  hgoProgress("hgo-publish-wait");
  return hgoPlanningPublication({repo, paths, entry: "record-denial", intendedPath: path, inputSha256: requestSha256}, () => {
  hgoProgress("hgo-publish-held");
  if (!existsSync(path)) writeExclusive(path, Buffer.from(`${JSON.stringify(request)}\n`, "utf8"));
  else if (sha(readJson(path)) !== requestSha256) fail("HGO-REQUEST", "request replay conflicts");
  appendAudit(paths, {
    type: "denied",
    at: new Date(nowMs).toISOString(),
    requestSha256,
    toolName,
    commandClass,
    denialDigests: request.denials,
    policySha256: sha(policy),
    previewSha256: sha(preview),
  });
  // NVA-CROSSREPOGUIDANCE-1 (backlog/items/2026-08-18-codex-pretool-guard-cross-
  // repository-recovery-guidance-points-at-the-wrong-repo.md): carry back the root this
  // denial's ledger was ACTUALLY bound to just above -- `crossRepositoryRoot ?? repo.root`
  // is already resolved and is the only root under which `requestSha256` can be found
  // again. Without it a caller printing override-ceremony guidance has nothing but its own
  // `projectRoot` to name, which for a "cross-repository-target" denial is the wrong
  // repository: planHumanGuardOverride() reads the request from `storage(topology(--repo))`
  // and additionally refuses any `request.root !== repo.root` with HGO-EXPIRED, so guidance
  // naming the coordinator cannot resolve the request at all. Additive return field only --
  // no persisted schema carries it, so no schema/version bump is involved.
  return eligible.authorCandidate
    ? {
      status: "author-repair-required",
      requestSha256,
      root: repo.root,
      candidateSourceRoot: eligible.candidateSourceRoot,
    }
    : { status: "planned", requestSha256, root: repo.root };
  });
}

export function disclosureIndexPath(paths, intentSha256) {
  if (!SHA256.test(intentSha256)) fail("HGO-DIGEST", "disclosure intent digest is invalid");
  return join(paths.plans, intentSha256 + ".disclosure.json");
}

export const hgoAuthorityPlanning = new WeakMap();

const HGO_AUTHORITY_NAMESPACES = Object.freeze([
  "requests", "plans", "capabilities", "briefed-authorizations", "locks", "audit", "command-offers",
]);

export function hgoAuthorityFailure(reason) {
  const error = new HumanGuardOverrideError("SDC-AUTHORITY-UNAVAILABLE", reason);
  error.reason = reason;
  throw error;
}

export function hgoAuthorityRepository(input) {
  if (!exactKeys(input, ["primaryRoot", "commonDir", "candidate"])) hgoAuthorityFailure("hgo:repository-shape");
  const actual = inspectSignedDescriptorCustodyRepository(input.primaryRoot);
  if (canonical(actual) !== canonical(input)) hgoAuthorityFailure("hgo:repository-changed");
  return actual;
}

export function hgoAuthorityPaths(repository) {
  const base = join(repository.commonDir, "agent-pipeline", "human-guard-overrides");
  return {
    base, requests: join(base, "requests"), plans: join(base, "plans"),
    capabilities: join(base, "capabilities"), briefedAuthorizations: join(base, "briefed-authorizations"),
    locks: join(base, "locks"), key: join(base, "audit.key"), audit: join(base, "audit.jsonl"),
    auditHead: join(base, "audit.head.json"), auditLock: join(base, "audit.lock"),
    auditLockRecovery: join(base, "audit.lock.recover"), commandOffers: join(base, "command-offers.jsonl"),
    authorityHolds: join(base, "authority-holds"),
  };
}

export function hgoLegacyControlOperation(repo, operation) {
  // This is reached only from existing validated private source closures.
  // An absent catalogue is legacy custody, never a fabricated candidate/member.
  const actual = controlPathTopology(repo.root);
  if (actual.root !== repo.root || actual.common !== repo.common) hgoAuthorityFailure("hgo:legacy-control-changed");
  if (typeof sessionAuthorityRegistry.executeSourceOwnedLegacySessionAuthorityOperation !== "function") {
    hgoAuthorityFailure("hgo:legacy-registry-interface-unavailable");
  }
  const handle = Object.freeze({});
  const data = {primaryRoot: actual.root, commonDir: actual.common, operation, executed: false};
  hgoLegacyAuthorityOperations.set(handle, data);
  try {
    const observed = sessionAuthorityRegistry.executeSourceOwnedLegacySessionAuthorityOperation({
      primaryRoot: actual.root, commonDir: actual.common,
    }, handle);
    if (exactKeys(observed, ["status", "result"]) && observed.status === "legacy-completed" && data.executed) return observed;
    if (exactKeys(observed, ["status"]) && observed.status === "catalogue-present" && !data.executed) return observed;
    hgoAuthorityFailure("hgo:legacy-registry-result-shape");
  } finally { hgoLegacyAuthorityOperations.delete(handle); }
}

export function hgoPlanningPublication({repo, paths, entry, intendedPath, additionalPaths = [], inputSha256}, publish) {
  const legacy = hgoLegacyControlOperation(repo, publish);
  if (legacy.status === "legacy-completed") return legacy.result;
  // This closure is created only at the existing, fully validated source writer.
  // No public callback constructor or supplied writer result can create a brand.
  const repository = hgoAuthorityRepository(inspectSignedDescriptorCustodyRepository(repo.root));
  return sessionAuthorityRegistry.withSessionAuthorityBoundary({repository}, boundary => {
    let cataloguePresent;
    try { lstatSync(join(repository.commonDir, "agent-pipeline", "session-authority", "catalogue.json")); cataloguePresent = true; }
    catch (error) { if (error.code !== "ENOENT") throw error; cataloguePresent = false; }
    if (!cataloguePresent) return publish(); // real legacy evidence remains unbound
    const port = hgoAuthorityPortByCommon.get(repository.commonDir)
      ?? hgoPortCallbacks.createPort({repository});
    const before = hgoAuthorityInventory(repository), handle = Object.freeze({});
    const auditPaths = entry === "plan-override" ? [] : [paths.key, paths.audit, paths.auditHead];
    const allowedPaths = [intendedPath, ...additionalPaths, ...auditPaths];
    hgoAuthorityPlanning.set(handle, {port, repository, entry, inputSha256, publish, before,
      allowedPaths, executed: false, result: null, after: null});
    if (typeof sessionAuthorityRegistry.executeSourceOwnedSessionAuthorityPlanning !== "function") {
      hgoAuthorityFailure("hgo:planning-registry-interface-unavailable");
    }
    return sessionAuthorityRegistry.executeSourceOwnedSessionAuthorityPlanning({boundary, producerPort: port, planningHandle: handle});
  });
}

// PF-53 (Critic F2): sweep-requests is the repair the inventory-bound refusal names, so it must
// run at that bound. It only removes, so it reads the inventory with the file-count and total-byte
// bounds lifted; every per-file bound and every other check still applies.
export const hgoSweepBoundsState = { lifted: false };

export const hgoPortCallbacks = { createPort: null };

export function hgoAuthorityDirectory(path) {
  const info = lstatSync(path);
  if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(path) !== path
      || (typeof process.getuid === "function" && info.uid !== process.getuid())) {
    hgoAuthorityFailure("hgo:unsafe-namespace");
  }
  if (process.platform === "win32") {
    if (assessWindowsPrivatePath(path).status !== "secure") hgoAuthorityFailure("hgo:namespace-dacl");
  } else if ((info.mode & 0o077) !== 0) hgoAuthorityFailure("hgo:namespace-permissions");
}

export function hgoAuthorityScopePresent(repository, path) {
  const local = relative(repository.commonDir, path);
  if (local.startsWith("..") || isAbsolute(local)) hgoAuthorityFailure("hgo:scope-outside-common");
  let current = repository.commonDir;
  for (const part of local.split(/[\\/]/u)) {
    current = join(current, part);
    try { lstatSync(current); }
    catch (error) { if (error.code === "ENOENT") return false; throw error; }
    hgoAuthorityDirectory(current);
  }
  return true;
}

const HGO_AUTHORITY_SOURCE_BOUND = 1048576, HGO_AUTHORITY_JOURNAL_BOUND = 67108864, HGO_AUTHORITY_INVENTORY_BOUND = 16777216;

const HGO_AUTHORITY_JOURNALS = Object.freeze(["audit.jsonl", "command-offers.jsonl"]);

const HGO_SWEEP_REPAIR = "remove expired requests with: node <plugin-root>/scripts/guard-human-override.mjs sweep-requests --repo <absolute-root> --all (one invocation; reports removed, retained and remainingEligible)";

// New requests stop below the inventory bound, so the namespace never reaches a state that
// only a lifted-bound sweep can read (PF-53, Critic F2).
const HGO_REQUEST_SOFT_CAP = 3072;

function hgoAuthorityShownPath(local) {
  return local.replace(/\\/gu, "/").replace(/^agent-pipeline\/human-guard-overrides\//u, "");
}

function hgoAuthorityJournal(local) { return HGO_AUTHORITY_JOURNALS.includes(hgoAuthorityShownPath(local)); }

function hgoAuthorityBoundRepair(shown) {
  if (shown === "command-offers.jsonl") return "the journal rotates aside at the next guard denial; retry after one";
  if (shown === "audit.jsonl") return "the authenticated audit ledger cannot be rotated yet (backlog item hgo-audit-ledger-segment-checkpoint); report it";
  return "this file is not written by the Pipeline at this size; move it out of the override namespace";
}

export function hgoAuthorityPhysical(repository, path, namespaceId) {
  const local = relative(repository.commonDir, path);
  if (local.startsWith("..") || isAbsolute(local)) hgoAuthorityFailure("hgo:outside-common-directory");
  let cursor = repository.commonDir;
  for (const part of local.split(/[\\/]/u)) {
    cursor = join(cursor, part);
    if (lstatSync(cursor).isSymbolicLink()) hgoAuthorityFailure("hgo:symlink-component");
  }
  const before = safePrivateFile(path), shown = hgoAuthorityShownPath(local);
  if (typeof process.getuid === "function" && before.uid !== process.getuid()) {
    hgoAuthorityFailure(`hgo:source-owner ${shown} is not owned by the current user; restore its ownership`);
  }
  // The two append-only journals grow with every denial (PF-51); they get their own bound.
  const bound = hgoAuthorityJournal(local) ? HGO_AUTHORITY_JOURNAL_BOUND : HGO_AUTHORITY_SOURCE_BOUND;
  if (before.size > bound) {
    hgoAuthorityFailure(`hgo:source-size-bound ${shown} ${before.size} bytes exceeds ${bound}; ${hgoAuthorityBoundRepair(shown)}`);
  }
  let bytes, after;
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fstatSync(fd);
    if (opened.dev !== before.dev || opened.ino !== before.ino || opened.mode !== before.mode
        || opened.nlink !== 1 || opened.size !== before.size) hgoAuthorityFailure("hgo:opened-source-identity");
    const first = Buffer.alloc(before.size + 1), second = Buffer.alloc(before.size + 1);
    const firstCount = readSync(fd, first, 0, first.length, 0), secondCount = readSync(fd, second, 0, second.length, 0);
    bytes = first.subarray(0, firstCount); after = safePrivateFile(path);
    const final = fstatSync(fd);
    if (firstCount !== before.size || secondCount !== before.size || sha(bytes) !== sha(second.subarray(0, secondCount))
        || before.dev !== after.dev || before.ino !== after.ino || before.mode !== after.mode || before.size !== after.size
        || final.dev !== before.dev || final.ino !== before.ino || final.mode !== before.mode || final.nlink !== 1 || final.size !== before.size) {
      hgoAuthorityFailure("hgo:physical-source-drift");
    }
  } finally { closeSync(fd); }
  const fact = Object.freeze({
    namespaceId, pathSha256: sha(local.replace(/\\/gu, "/")), sha256: sha(bytes), size: bytes.length,
    identity: Object.freeze({dev: String(after.dev), ino: String(after.ino), mode: after.mode, nlink: after.nlink}),
    semanticSha256: sha(bytes),
  });
  return {path, bytes, fact, ref: Object.freeze({path: `.git/${local.replace(/\\/gu, "/")}`, sha256: sha(bytes), size: bytes.length})};
}

export function hgoAuthorityInventory(repository) {
  const paths = hgoAuthorityPaths(repository), groups = new Map(HGO_AUTHORITY_NAMESPACES.map(id => [id, []]));
  let count = 0, total = 0;
  function file(path, namespaceId) {
    const observed = hgoAuthorityPhysical(repository, path, namespaceId);
    if (!hgoAuthorityJournal(relative(repository.commonDir, path))) total += observed.bytes.length;
    if ((++count > 4096 || total > HGO_AUTHORITY_INVENTORY_BOUND) && !hgoSweepBoundsState.lifted) {
      hgoAuthorityFailure(`hgo:inventory-bound ${count} files (bound 4096), ${total} bytes outside the journals (bound ${HGO_AUTHORITY_INVENTORY_BOUND}); ${HGO_SWEEP_REPAIR}`);
    }
    groups.get(namespaceId).push(observed);
  }
  function directory(path, namespaceId, depth = 0) {
    if (depth > 6) hgoAuthorityFailure("hgo:namespace-depth");
    hgoAuthorityDirectory(path);
    for (const name of readdirSync(path).sort()) {
      const entry = join(path, name), info = lstatSync(entry);
      if (info.isDirectory()) hgoAuthorityFailure("hgo:unknown-nested-namespace");
      else file(entry, namespaceId);
    }
  }
  if (hgoAuthorityScopePresent(repository, paths.base)) {
    hgoAuthorityDirectory(paths.base);
    for (const name of readdirSync(paths.base).sort()) {
      if (["requests", "plans", "capabilities", "briefed-authorizations", "locks"].includes(name)) {
        directory(join(paths.base, name), name);
      } else if (name === "authority-holds") {
        directory(join(paths.base, name), "audit");
      } else if (["audit.key", "audit.jsonl", "audit.head.json"].includes(name)) {
        file(join(paths.base, name), "audit");
      } else if (name === "command-offers.jsonl") {
        file(join(paths.base, name), "command-offers");
      } else if (name.startsWith("audit.lock") || name.endsWith(".tmp")) {
        file(join(paths.base, name), "locks");
      } else hgoAuthorityFailure("hgo:unknown-private-entry");
    }
  }
  const memberships = HGO_AUTHORITY_NAMESPACES.map(namespaceId => {
    const entries = groups.get(namespaceId), sourceFacts = entries.map(entry => entry.fact);
    const physical = namespaceId === "briefed-authorizations" ? paths.briefedAuthorizations
      : namespaceId === "audit" || namespaceId === "command-offers" ? paths.base : paths[namespaceId];
    return Object.freeze({namespaceId, rootSha256: sha({commonDir: repository.commonDir, path: physical}),
      entrySetSha256: sha(sourceFacts), entryCount: entries.length, sourceFacts: Object.freeze(sourceFacts)});
  });
  if (groups.get("audit").length > 0) {
    const state = auditState(paths, key(paths));
    if (state.status !== "valid") hgoAuthorityFailure("hgo:authenticated-audit-unavailable");
  }
  return {paths, groups, memberships: Object.freeze(memberships)};
}
