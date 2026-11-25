// SPDX-License-Identifier: SUL-1.0
// Guard module "po-human-approval-part-3" (layer 2), split out of po-human-approval.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash } from "node:crypto";
import { readFileSync, readSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { observeCleanCandidate } from "./po-approval-request.mjs";
import { decodeTypedLine } from "../lib/chat-gate-ceremony.mjs";
import { readPublicRepositoryFile } from "../lib/threat-model-approval-request.mjs";
import { criticalActionSubjectSha256, createCriticalActionApprovalRequest, GATE_CHANGE_ACKNOWLEDGEMENT_KIND, MAINTENANCE_RED_ACKNOWLEDGEMENT_KIND, VERIFY_REPLACEMENT_KIND } from "../lib/critical-action-approval-request.mjs";
import { RESIDUAL_REASON_CLASS, residualAcceptanceSubject, residualReasonClassRefusal } from "../lib/critic-verify-lifecycle.mjs";
import { readConsumedCandidateReceipt, readConsumedCandidateResult } from "./critic-packet-preflight.mjs";
import { CRITIC_ACKNOWLEDGEMENT_KIND, criticAcknowledgementSubject } from "../lib/critic-acknowledgement.mjs";
import { SPEC_ADDENDUM_KIND, buildSpecAddendumSubject } from "../lib/spec-addendum.mjs";
import { buildGateChangeAcknowledgementSubject } from "../lib/gate-definition-changes.mjs";
import { buildMaintenanceAcknowledgementSubjectAtHead } from "../lib/maintenance-delivery.mjs";
import { buildVerifyReplacementSubject } from "../lib/verify-replacement.mjs";
import { governanceForkDispositionApprovalSubject, inspectForkedGovernanceStream } from "../lib/governance-event-store.mjs";
import { resolveAuthorityArtifactPath } from "../lib/project-authority.mjs";
import { createTrustAnchorRotationIntent, isWellFormedEd25519PublicKey, readCriticalHumanProofPolicy, rotateTrustAnchorPolicy, verifyAgainstTrustAnchors } from "../lib/critical-human-proof-policy.mjs";
import { own, text } from "../lib/po-human-approval-read.mjs";
import { artifactPath, externalDirectory, fail, publicKeyPolicy } from "../lib/po-human-approval-core.mjs";
import { SHA, currentGitCandidate, json } from "./po-human-approval-part-1.mjs";
import { CONFIRMATION_TOKEN, DEFAULT_HUMAN_FACING_LANGUAGE, RESIDUAL_ACCEPTANCE_KIND, assertAttendedTerminalWhenPassphraseKey, assertPoPrivateKeyProtected, isPrivateKeyPassphraseProtected, runSigningOpenssl, spawnOpenssl } from "./po-human-approval-part-2.mjs";

const CONFIRMATION_PROMPT_FRAME = Object.freeze({
  en: Object.freeze({
    header: "PO APPROVAL CONFIRMATION -- read before you enter your passphrase:",
    consequence: "This authorizes OpenSSL to sign the digest above with your private key; it cannot be undone once signed.",
    instruction: `Type exactly "${CONFIRMATION_TOKEN}" to continue; anything else cancels: `,
  }),
  de: Object.freeze({
    header: "PO-FREIGABE BESTÄTIGEN -- bitte lesen, bevor Sie Ihre Passphrase eingeben:",
    consequence: "Damit signiert OpenSSL den oben genannten Digest mit Ihrem privaten Schlüssel; einmal signiert, lässt sich das nicht mehr rückgängig machen.",
    instruction: `Tippen Sie exakt "${CONFIRMATION_TOKEN}" (genau dieses englische Wort) zum Fortfahren; jede andere Eingabe bricht ab: `,
  }),
});

/**
 * Resolve the human-facing language for the prompt above from the same value the
 * rest of the session uses: `continuity.runtime.humanFacingLanguage` in this
 * repository's project-state artifact, located through the shared authority
 * resolver (lib/project-authority.mjs) rather than a fourth hardcoded state path.
 *
 * Never throws and never returns a language the table above has no entry for: a
 * missing checkout, an absent/malformed/unreadable state file, a state file with
 * no continuity block, and an unrecognised value all yield English. The gate must
 * degrade to a fully-formed English prompt, never to a missing one.
 *
 * `dependencies.resolveHumanFacingLanguageFn` is the injectable seam. It is
 * deliberately its own named seam rather than a reuse of `dependencies.readFile`/
 * `readFileSyncFn`: those are already overridden by existing tests to serve PEM
 * and key-directory fixtures, and routing this read through them would silently
 * feed the resolver the wrong payload -- which, because every failure here falls
 * back to English, would look exactly like a passing test.
 */
export function resolveHumanFacingLanguage(repository, dependencies = {}) {
  const known = (value) => (typeof value === "string" && Object.hasOwn(CONFIRMATION_PROMPT_FRAME, value) ? value : DEFAULT_HUMAN_FACING_LANGUAGE);
  if (typeof dependencies.resolveHumanFacingLanguageFn === "function") {
    try { return known(dependencies.resolveHumanFacingLanguageFn(repository)); }
    catch { return DEFAULT_HUMAN_FACING_LANGUAGE; }
  }
  try {
    const artifact = resolveAuthorityArtifactPath("state", { rootDir: repository });
    if (!artifact.exists) return DEFAULT_HUMAN_FACING_LANGUAGE;
    const state = JSON.parse(readFileSync(artifact.path, "utf8"));
    return known(state?.continuity?.runtime?.humanFacingLanguage);
  } catch { return DEFAULT_HUMAN_FACING_LANGUAGE; }
}

/**
 * Reads one line of plain-text confirmation from the real controlling
 * terminal. Synchronous by design: this file already blocks on `spawnSync`
 * for the OpenSSL passphrase prompt, and a human confirmation gate that must
 * complete before that prompt has to block the same way, not hand control to
 * an async callback the rest of this CLI does not have.
 */
function defaultReadConfirmation(prompt) {
  process.stdout.write(prompt);
  const buffer = Buffer.alloc(1); const bytes = [];
  for (;;) {
    let read;
    try { read = readSync(0, buffer, 0, 1, null); }
    catch (error) { if (error?.code === "EAGAIN") continue; if (error?.code === "EOF") break; throw error; }
    if (read === 0 || buffer[0] === 10) break;
    bytes.push(buffer[0]);
  }
  // Shared with `lib/chat-gate-ceremony.mjs`'s `readAttendedLine()`, imported
  // rather than repeated: the comment there records why a legacy Windows
  // console's non-UTF-8 bytes must still decode to what the human typed, and
  // two copies of that reasoning would drift.
  return decodeTypedLine(bytes);
}

/**
 * The deliberate, plain-language gate the PO requires before any passphrase
 * prompt: a human must read what is being authorized and its consequence,
 * then type the exact confirmation token. Anything else cancels, and the
 * caller must never reach the OpenSSL sign step or write any artifact.
 *
 * NVA-BL-74: `language` selects the prompt FRAME only (see
 * CONFIRMATION_PROMPT_FRAME). The acceptance test itself is untouched and stays
 * language-independent -- one comparison against one English constant, so no
 * language variant can widen, weaken or reorder what counts as consent. An
 * unknown or omitted `language` renders the English frame.
 */
/**
 * The disclosure half of the frame above (header, the caller-supplied summary
 * lines, the consequence sentence) shared by `requireExplicitConfirmation` and
 * `printDisclosureOnly` below -- factored out so the two can never drift apart:
 * both must show the human the identical "what is being signed" content, and
 * only the confirming variant appends the typed-token instruction on top.
 */
function composeDisclosureLines(summaryLines, language = DEFAULT_HUMAN_FACING_LANGUAGE) {
  const frame = CONFIRMATION_PROMPT_FRAME[language] ?? CONFIRMATION_PROMPT_FRAME[DEFAULT_HUMAN_FACING_LANGUAGE];
  return [frame.header, ...summaryLines.map((line) => `  ${line}`), frame.consequence];
}

export function requireExplicitConfirmation(summaryLines, dependencies, language = DEFAULT_HUMAN_FACING_LANGUAGE) {
  const frame = CONFIRMATION_PROMPT_FRAME[language] ?? CONFIRMATION_PROMPT_FRAME[DEFAULT_HUMAN_FACING_LANGUAGE];
  const prompt = [...composeDisclosureLines(summaryLines, language), frame.instruction].join("\n");
  const read = dependencies.readConfirmation ?? defaultReadConfirmation;
  const typed = read(prompt);
  // C42: the prompt displays `"approve"` in quotes; accept the exact token with optional matching quotes.
  const accepted = typed === CONFIRMATION_TOKEN || typed === `"${CONFIRMATION_TOKEN}"` || typed === `'${CONFIRMATION_TOKEN}'`;
  if (!accepted) fail("approval cancelled: explicit confirmation was not given");
}

/**
 * NVA-SIGNONCE-1: the disclosure alone, printed with no token read from stdin --
 * used only when the private key about to sign is passphrase-protected (see the
 * call site in the `sign-intent` branch), where entering that passphrase next at
 * the OpenSSL prompt is already the deliberate human act; a second typed token
 * first would only train the human to type past it without reading. Same frame,
 * same disclosure content as `requireExplicitConfirmation` (header, the
 * caller-supplied summary lines, the consequence sentence) via the shared
 * `composeDisclosureLines`; the one thing this omits is the instruction line
 * asking for a typed token, because nothing here is being typed.
 */
export function printDisclosureOnly(summaryLines, language = DEFAULT_HUMAN_FACING_LANGUAGE) {
  process.stdout.write(`${composeDisclosureLines(summaryLines, language).join("\n")}\n`);
}

/**
 * C66-SIGNONCE: the one rule every signing command shares (sign-intent, authorize-critical, approve,
 * approve-critical, the signed trust-anchor rotation). When the key about to sign is passphrase-protected,
 * the passphrase entered at OpenSSL's own prompt is the deliberate human act, so only the disclosure is
 * printed; signIntentIntoProof refuses that case without an attended terminal, so a passphrase can never
 * arrive unattended. A key without a passphrase keeps the typed token, because it would otherwise leave no
 * human act at all. Commands that sign nothing (the lost-key recovery) call requireExplicitConfirmation
 * directly and keep the token.
 */
export function confirmBeforeSigning(summaryLines, privateKeyPath, dependencies, language = DEFAULT_HUMAN_FACING_LANGUAGE) {
  if (isPrivateKeyPassphraseProtected(privateKeyPath, dependencies)) printDisclosureOnly(summaryLines, language);
  else requireExplicitConfirmation(summaryLines, dependencies, language);
}

/** Pairing gate (ALF-C-F2-01): the public key the OpenSSL derivation yields from `po-private.pem` must equal the
 * stored `po-public.pem` before setup reuses, recovers or anchors that pair. Nothing is written by this check.
 * The derivation runs through the module's own spawn route; a passphrase prompt is the same terminal prompt
 * the `--existing-key` route already uses (stdin/stderr are inherited, only stdout is captured). */
export function assertPoKeyPairing(paths, directory, dependencies) {  const read = dependencies.readFile ?? readFileSync;
  const result = spawnOpenssl(["pkey", "-in", paths.privateKey, "-pubout"], { cwd: directory, encoding: "utf8", stdio: ["inherit", "pipe", "inherit"] }, dependencies);
  if (result?.status !== 0 || typeof result.stdout !== "string" && !Buffer.isBuffer(result.stdout)) {
    const error = new Error(`PO-KEY-PAIR-UNVERIFIABLE: the public key could not be derived from the PO private key (openssl exit ${result?.status ?? "none"}); the key pair was not reused, recovered or anchored`);
    error.code = "PO-KEY-PAIR-UNVERIFIABLE";
    throw error;
  }
  const squash = (value) => String(value).replace(/\s+/gu, "");
  if (squash(result.stdout) !== squash(read(paths.publicKey, "utf8"))) {
    const error = new Error("PO-KEY-PAIR-MISMATCH: the PO private key does not belong to the stored public key; the key pair was not reused, recovered or anchored");
    error.code = "PO-KEY-PAIR-MISMATCH";
    throw error;
  }
}

/**
 * Names the flag that made a critical request unacceptable instead of only
 * stating that it is, and normalizes `--expires-at` rather than rejecting a
 * perfectly valid timestamp that just is not already in one exact byte shape
 * (GF-080 Gap B). The action object this builds is validated downstream by
 * `actionValid()`/`iso()` in critical-action-approval-request.mjs, which
 * requires the exact `Date#toISOString()` round trip before it will compute
 * a digest at all -- so *some* canonical string is genuinely required before
 * the digest is bound, but the human should never need to know or produce
 * that exact shape by hand. A real operator round trip was lost to exactly
 * this: an `--expires-at` of `2026-08-07T12:00:00Z` parses fine, is obviously
 * an ISO-8601 timestamp, and was still rejected outright because it was not
 * already the exact round-trip form. The fix normalizes any timestamp
 * `Date.parse` accepts into that canonical form and rewrites `args.expiresAt`
 * in place *before* it is used anywhere downstream (the request written to
 * disk, and the digest computed from it) -- so a caller reading
 * `args.expiresAt` after this function returns `null` always sees the
 * canonical value, never the human's original spelling.
 */
function criticalRequestFieldError(args) {
  if (!text(args.plan)) return "critical approval request is invalid: --plan is required and must be a repository-relative path";
  if (!text(args.spec)) return "critical approval request is invalid: --spec is required and must be a repository-relative path";
  // ADR-0064 Decision 4: with --subject supplied, resolveSubjectPreimage() (below) has
  // already derived args.subjectSha256 from it before this runs, so the general shape
  // check is unconditional here -- only WHERE the digest came from differs by caller.
  if (!SHA.test(args.subjectSha256 ?? "")) return "critical approval request is invalid: --subject-sha256 must be exactly 64 lowercase hexadecimal characters, or supply --subject <repo-relative-path> to derive it";
  if (!text(args.expiresAt)) return "critical approval request is invalid: --expires-at is required";
  const expiresAtMs = Date.parse(args.expiresAt);
  if (!Number.isFinite(expiresAtMs)) return `critical approval request is invalid: --expires-at is not a parsable timestamp: ${JSON.stringify(args.expiresAt)}`;
  args.expiresAt = new Date(expiresAtMs).toISOString();
  return null;
}

/**
 * ADR-0064 Decision 4: the one additive, kind-agnostic input. When --subject is
 * supplied, its bytes -- read through the same `readPublicRepositoryFile` primitive
 * --plan/--spec already use -- are the JSON preimage `criticalActionSubjectSha256` is
 * computed over. The digest is REBUILT from that preimage and the observed candidate,
 * never trusted from a caller-supplied --subject-sha256: a --subject-sha256 supplied
 * alongside --subject must agree with the rebuilt digest or the request is refused.
 * Kind-agnostic because `criticalActionSubjectSha256` itself is: this never inspects
 * the preimage's own shape, so it works unchanged for `push`/`deploy`/`publication`
 * subjects too, not only for `release-preflight`.
 *
 * Mutates `args.subjectSha256` in place, mirroring `criticalRequestFieldError`'s own
 * existing `--expires-at` normalization -- so every downstream reader of `args` sees
 * the one derived value, never the caller's omitted one.
 */
function resolveSubjectPreimage({ args, repository, candidate }) {
  if (!text(args.subject)) return null;
  let bytes;
  try { bytes = readPublicRepositoryFile(repository, args.subject); }
  catch { fail("critical approval request is invalid: --subject could not be read as a repository-relative file"); }
  let preimage;
  try { preimage = JSON.parse(bytes.toString("utf8")); }
  catch { fail("critical approval request is invalid: --subject must be valid JSON"); }
  if (args.kind === "interruption-promotion") {
    preimage = validInterruptionPromotionSubject(preimage)
      ? preimage
      : interruptionPromotionSubjectFromBaseline(preimage, bytes);
    if (!preimage) fail("critical approval request is invalid: --subject must be the eligible interruption baseline or its exact promotion subject");
  }
  let computed;
  try { computed = criticalActionSubjectSha256({ kind: args.kind, candidate, subject: preimage }); }
  catch { fail("critical approval request is invalid: --subject could not be hashed for this --kind"); }
  if (text(args.subjectSha256) && args.subjectSha256 !== computed) {
    fail(`critical approval request is invalid: --subject-sha256 does not match the digest computed from --subject (expected ${computed})`);
  }
  args.subjectSha256 = computed;
  return preimage;
}

/**
 * D190: the subject of a PO acceptance of residual Critic findings, rebuilt from the consumed
 * Critic packet (receipt digest plus every open finding id and severity) through the one shared
 * definition. A non-minor or an empty finding list is refused before any prompt or write; a
 * typed --subject-sha256 must agree with the rebuilt digest, never replace it.
 */
function resolveResidualAcceptanceSubject({ args, candidate, gitCommonDir, dependencies }) {
  const controlRoot = join(gitCommonDir, "agent-pipeline", "critic-packets");
  const packetId = args.criticPacket;
  let receipt;
  let findings;
  try {
    receipt = (dependencies.readConsumedCandidateReceiptFn ?? readConsumedCandidateReceipt)({ controlRoot, packetId }).receipt;
    findings = (dependencies.readOpenFindingsFn ?? (({ controlRoot: root, packetId: id }) => readConsumedCandidateResult({ controlRoot: root, packetId: id }).result.verdict.findings))({ controlRoot, packetId });
  } catch (error) { fail(`critical approval request is invalid: the consumed Critic packet could not be read (${typeof error?.code === "string" ? error.code : "CRITIC-PACKET-UNREADABLE"})`); }
  if (!receipt || !Array.isArray(findings)) fail("critical approval request is invalid: the consumed Critic packet could not be read (CRITIC-PACKET-UNREADABLE)");
  const classRefusal = residualReasonClassRefusal(findings, args.reasonClass);
  if (classRefusal === "SEVERITY") {
    fail(`critical approval request is invalid (RESIDUAL-PROOF-SEVERITY): only findings of the lowest severity (minor) can be accepted, a blocker never, and a major finding only with --reason-class ${RESIDUAL_REASON_CLASS} (a defect of past authorship that no commit can correct)`);
  }
  if (classRefusal === "CLASS") {
    fail(`critical approval request is invalid (RESIDUAL-PROOF-CLASS): --reason-class takes exactly ${RESIDUAL_REASON_CLASS} and only for a list that contains a major finding`);
  }
  // N22: the subject (and the request) bind the candidate the Critic reviewed, exactly as the writer does,
  // never the checkout's current HEAD; the clean-tree observation stays the caller's precondition.
  const reviewed = { commit: receipt.candidate?.commit, tree: receipt.candidate?.tree };
  if (typeof reviewed.commit !== "string" || typeof reviewed.tree !== "string") {
    fail("critical approval request is invalid: the consumed Critic packet could not be read (CRITIC-PACKET-UNREADABLE)");
  }
  const subject = residualAcceptanceSubject({ receipt, findings, reasonClass: args.reasonClass });
  const computed = criticalActionSubjectSha256({ kind: RESIDUAL_ACCEPTANCE_KIND, candidate: reviewed, subject });
  if (text(args.subjectSha256) && args.subjectSha256 !== computed) {
    fail(`critical approval request is invalid: --subject-sha256 does not match the digest computed from the consumed Critic packet (expected ${computed})`);
  }
  args.subjectSha256 = computed;
  return { subject, candidate: reviewed };
}

/** C21B: the acknowledgement counterpart of the resolver above: the subject and the candidate come from the consumed receipt, never from HEAD. */
function resolveCriticAcknowledgementSubject({ args, gitCommonDir, dependencies }) {
  const controlRoot = join(gitCommonDir, "agent-pipeline", "critic-packets");
  const packetId = args.criticPacket;
  let receipt;
  try { receipt = (dependencies.readConsumedCandidateReceiptFn ?? readConsumedCandidateReceipt)({ controlRoot, packetId }).receipt; }
  catch (error) { fail(`critical approval request is invalid: the consumed Critic packet could not be read (${typeof error?.code === "string" ? error.code : "CRITIC-PACKET-UNREADABLE"})`); }
  const reviewed = { commit: receipt?.candidate?.commit, tree: receipt?.candidate?.tree };
  if (typeof reviewed.commit !== "string" || typeof reviewed.tree !== "string") fail("critical approval request is invalid: the consumed Critic packet could not be read (CRITIC-PACKET-UNREADABLE)");
  if (receipt.independence !== "caller-authored-fallback") fail("critical approval request is invalid (CRITIC-ACK-NOT-CALLER-AUTHORED): this Critic verdict is not caller-authored, so it needs no acknowledgement");
  const subject = criticAcknowledgementSubject({ packetId, receipt });
  const computed = criticalActionSubjectSha256({ kind: CRITIC_ACKNOWLEDGEMENT_KIND, candidate: reviewed, subject });
  if (text(args.subjectSha256) && args.subjectSha256 !== computed) fail(`critical approval request is invalid: --subject-sha256 does not match the digest computed from the consumed Critic packet (expected ${computed})`);
  args.subjectSha256 = computed;
  return { subject, candidate: reviewed };
}

export function criticAcknowledgementConfirmationLines(kind, subject) {
  if (kind !== CRITIC_ACKNOWLEDGEMENT_KIND || subject === null || typeof subject !== "object" || Array.isArray(subject)) return [];
  return [
    `critic packet: ${subject.packetId}`,
    `critic receipt sha256: ${subject.criticReceiptSha256}`,
    "this acknowledges that the calling agent, not a Critic subagent's stop, supplied this verdict; the close record keeps that label.",
  ];
}

export function specAddendumConfirmationLines(kind, subject) {
  if (kind !== SPEC_ADDENDUM_KIND || subject === null || typeof subject !== "object" || Array.isArray(subject)) return [];
  return [
    `spec addendum: ${subject.addendumPath} (sha256 ${subject.addendumSha256})`,
    `base spec: ${subject.specPath} (sha256 ${subject.specSha256}), unchanged`,
    `critic packet: ${subject.packetId}, findings: ${subject.findingIds.join(", ")}`,
    "this approval accepts ONLY this addendum as a correction of the approved Spec inside its existing criteria; the design approval is not reopened and the next Critic round reviews the correction.",
  ];
}

export function residualAcceptanceConfirmationLines(kind, subject) {
  if (kind !== RESIDUAL_ACCEPTANCE_KIND || subject === null || typeof subject !== "object") return [];
  return [
    `critic receipt sha256: ${subject.criticReceiptSha256}`,
    ...subject.findings.map((finding) => `accepted finding: ${finding.severity} ${finding.id}`),
    ...(subject.reasonClass === undefined
      ? ["this approval accepts ONLY the minor findings listed above as residual for the candidate above; it is not a Critic pass, it does not accept any finding that is not listed, and a new finding blocks again."]
      : [`reason class: ${subject.reasonClass}`,
        "this approval accepts ONLY the findings listed above as residual for the candidate above and it includes a MAJOR finding that no commit can correct (past authorship); it is not a Critic pass, it does not accept any finding that is not listed, a blocker is never accepted, and a new finding blocks again."]),
  ];
}

/**
 * The one construction of a critical request, shared by the agent-facing
 * `prepare-critical` and the human-facing `authorize-critical`. Deliberately a
 * single call site of `createCriticalActionApprovalRequest`: a second way of
 * building the intent digest would be a second definition of the binding, and
 * it would agree right up until the moment it did not.
 *
 * Returns `subjectPreimage` alongside `request` (null unless --subject was supplied)
 * so a caller that wants to *show* the human what they are approving -- only
 * `authorize-critical` does -- has it, without re-reading or re-parsing the file.
 */
export function criticalApprovalRequest({ args, repository, featureId, gitCommonDir, dependencies }) {
  let candidate = (dependencies.observeCandidate ?? observeCleanCandidate)(repository);
  let subjectPreimage;
  if (args.kind === RESIDUAL_ACCEPTANCE_KIND) {
    const resolved = resolveResidualAcceptanceSubject({ args, candidate, gitCommonDir, dependencies });
    subjectPreimage = resolved.subject;
    candidate = resolved.candidate;
  } else if (args.kind === CRITIC_ACKNOWLEDGEMENT_KIND && text(args.criticPacket)) {
    const resolved = resolveCriticAcknowledgementSubject({ args, gitCommonDir, dependencies });
    subjectPreimage = resolved.subject;
    candidate = resolved.candidate;
  } else if (args.kind === SPEC_ADDENDUM_KIND) {
    // ADR-0095: the one builder the recording step uses too; the candidate is the clean HEAD that holds the addendum.
    const built = buildSpecAddendumSubject({ root: repository, featureId, addendumPath: args.addendum, controlRoot: join(gitCommonDir, "agent-pipeline", "critic-packets"),
      readReceipt: dependencies.readConsumedCandidateReceiptFn ?? readConsumedCandidateReceipt, readResult: dependencies.readConsumedCandidateResultFn ?? readConsumedCandidateResult });
    if (!built.ok) fail(`critical approval request is invalid (${built.code}): ${built.detail}`);
    if (built.candidate.commit !== candidate.commit || built.candidate.tree !== candidate.tree) fail("critical approval request is invalid (SPEC-ADDENDUM-UNCOMMITTED): the addendum's commit is not the clean HEAD");
    const computed = criticalActionSubjectSha256({ kind: SPEC_ADDENDUM_KIND, candidate, subject: built.subject });
    if (text(args.subjectSha256) && args.subjectSha256 !== computed) fail(`critical approval request is invalid: --subject-sha256 does not match the digest computed from the addendum (expected ${computed})`);
    args.subjectSha256 = computed;
    subjectPreimage = built.subject;
  } else if (args.kind === GATE_CHANGE_ACKNOWLEDGEMENT_KIND) {
    // ADR-0096: the one builder the recording step uses too; the candidate is the clean HEAD of the feature range.
    const built = (dependencies.buildGateChangeAcknowledgementSubjectFn ?? buildGateChangeAcknowledgementSubject)({ root: repository, featureId, commonDir: gitCommonDir });
    if (!built.ok) fail(`critical approval request is invalid (${built.code}): ${built.detail}`);
    if (built.candidate.commit !== candidate.commit || built.candidate.tree !== candidate.tree) fail("critical approval request is invalid (GCA-CANDIDATE): the acknowledged range does not end at the clean HEAD");
    const computed = criticalActionSubjectSha256({ kind: GATE_CHANGE_ACKNOWLEDGEMENT_KIND, candidate, subject: built.subject });
    if (text(args.subjectSha256) && args.subjectSha256 !== computed) fail(`critical approval request is invalid: --subject-sha256 does not match the digest computed from the feature range (expected ${computed})`);
    args.subjectSha256 = computed;
    subjectPreimage = built.subject;
  } else if (args.kind === MAINTENANCE_RED_ACKNOWLEDGEMENT_KIND) {
    // ADR-0097: the one builder the recording step uses too; the candidate is the clean HEAD the red observations were made at.
    const built = (dependencies.buildMaintenanceAcknowledgementSubjectFn ?? buildMaintenanceAcknowledgementSubjectAtHead)({ root: repository, commonDir: gitCommonDir });
    if (!built.ok) fail(`critical approval request is invalid (${built.code}): ${built.detail}`);
    if (built.candidate.commit !== candidate.commit || built.candidate.tree !== candidate.tree) fail("critical approval request is invalid (MRA-CANDIDATE): the red observations were not made at the clean HEAD");
    const computed = criticalActionSubjectSha256({ kind: MAINTENANCE_RED_ACKNOWLEDGEMENT_KIND, candidate, subject: built.subject });
    if (text(args.subjectSha256) && args.subjectSha256 !== computed) fail(`critical approval request is invalid: --subject-sha256 does not match the digest computed from the red observations (expected ${computed})`);
    args.subjectSha256 = computed;
    subjectPreimage = built.subject;
  } else if (args.kind === VERIFY_REPLACEMENT_KIND) {
    // ADR-0100: the one builder the replace route uses too; the newest passing test run at the clean HEAD names the new command.
    const built = (dependencies.buildVerifyReplacementSubjectFn ?? buildVerifyReplacementSubject)({ root: repository, commonDir: gitCommonDir });
    if (!built.ok) fail(`critical approval request is invalid (${built.code}): ${built.detail}`);
    if (built.candidate.commit !== candidate.commit || built.candidate.tree !== candidate.tree) fail("critical approval request is invalid (CVR-CANDIDATE): the test run was not made at the clean HEAD");
    const computed = criticalActionSubjectSha256({ kind: VERIFY_REPLACEMENT_KIND, candidate, subject: built.subject });
    if (text(args.subjectSha256) && args.subjectSha256 !== computed) fail(`critical approval request is invalid: --subject-sha256 does not match the digest computed from the replacement (expected ${computed})`);
    args.subjectSha256 = computed;
    subjectPreimage = built.subject;
  } else {
    subjectPreimage = resolveSubjectPreimage({ args, repository, candidate });
  }
  if (args.kind === "interruption-promotion" && subjectPreimage === null) {
    fail("critical approval request is invalid: interruption-promotion requires the current baseline through --subject");
  }
  const invalid = criticalRequestFieldError(args);
  if (invalid) fail(invalid);
  const request = createCriticalActionApprovalRequest({
    candidate,
    featureId,
    planBytes: readPublicRepositoryFile(repository, args.plan),
    specBytes: readPublicRepositoryFile(repository, args.spec),
    action: { kind: args.kind, subjectSha256: args.subjectSha256, expiresAt: args.expiresAt },
  });
  return { request, subjectPreimage };
}

/**
 * ADR-0061 Decision 4 requires the command's own output to state what is being
 * approved; a bare digest is adequate for `push` only because
 * `docs/push-release-flow.md:103-110` documents that shape out of band (ADR-0064
 * Decision 4). For `release-preflight` it is not, so this decodes the subject
 * preimage (when --subject supplied one) and always states the kind-specific scope
 * -- true of the KIND itself, not of any one preimage, so it is shown even when no
 * preimage was supplied (a bare --subject-sha256 invocation still needs to hear it).
 */
export function releasePreflightConfirmationLines(kind, subjectPreimage) {
  if (kind !== "release-preflight") return [];
  const decoded = subjectPreimage !== null && typeof subjectPreimage === "object" && !Array.isArray(subjectPreimage)
    ? [
      `release version: ${subjectPreimage.version}`,
      `base commit: ${subjectPreimage.base?.commit}`,
      `lifecycle feature id: ${subjectPreimage.lifecycle?.featureId}`,
      `lifecycle manifest path: ${subjectPreimage.lifecycle?.manifestPath}`,
      `lifecycle manifest sha256: ${subjectPreimage.lifecycle?.manifestSha256}`,
      `retention policy sha256: ${subjectPreimage.retentionPolicySha256}`,
    ]
    : [];
  return [
    ...decoded,
    "this consents that a release attempt for the candidate above may be prepared and taken to the independently operated final gates; it is not a release, not a publication authorization, and not a pass of any of those gates.",
  ];
}

function validInterruptionPromotionSubject(value) {
  const own = (object, keys) => object !== null && typeof object === "object" && !Array.isArray(object)
    && Object.keys(object).length === keys.length && keys.every((key) => Object.hasOwn(object, key));
  const sha = (entry) => typeof entry === "string" && /^[a-f0-9]{64}$/u.test(entry);
  const windowPart = (entry) => own(entry, ["value", "status"])
    && entry.status === "measured" && typeof entry.value === "string"
    && Number.isFinite(Date.parse(entry.value)) && new Date(entry.value).toISOString() === entry.value;
  return own(value, ["baselineSha256", "registrySha256", "window", "coverage", "scope", "limitations"])
    && sha(value.baselineSha256) && sha(value.registrySha256)
    && own(value.window, ["start", "end"]) && windowPart(value.window.start) && windowPart(value.window.end)
    && Date.parse(value.window.start.value) <= Date.parse(value.window.end.value)
    && own(value.coverage, ["receipts", "followup"])
    && value.coverage.receipts === "measured" && value.coverage.followup === "measured"
    && own(value.scope, ["featureId", "packageId", "dispatchId"])
    && Object.values(value.scope).every((entry) => entry === null)
    && Array.isArray(value.limitations) && value.limitations.every((entry) => typeof entry === "string");
}

function interruptionPromotionSubjectFromBaseline(value, baselineBytes) {
  const own = (object, keys) => object !== null && typeof object === "object" && !Array.isArray(object)
    && Object.keys(object).length === keys.length && keys.every((key) => Object.hasOwn(object, key));
  const sha = (entry) => typeof entry === "string" && /^[a-f0-9]{64}$/u.test(entry);
  const validTime = (entry) => typeof entry === "string" && Number.isFinite(Date.parse(entry))
    && new Date(entry).toISOString() === entry;
  if (!own(value, ["requestedWindow", "window", "coverage", "registrySha256", "scope", "limitations", "generatedAt"])
    || !sha(value.registrySha256) || !validTime(value.generatedAt)
    || !own(value.window, ["start", "end"])
    || !own(value.window.start, ["value", "status"]) || !own(value.window.end, ["value", "status"])
    || !new Set(["measured", "unknown"]).has(value.window.start.status)
    || !new Set(["measured", "unknown"]).has(value.window.end.status)
    || (value.window.start.value !== null && !validTime(value.window.start.value))
    || (value.window.end.value !== null && !validTime(value.window.end.value))
    || (value.requestedWindow !== null && (!own(value.requestedWindow, ["start", "end"])
      || !own(value.requestedWindow.start, ["value", "status"]) || !own(value.requestedWindow.end, ["value", "status"])))
    || value.coverage === null || typeof value.coverage !== "object" || Array.isArray(value.coverage)
    || !own(value.scope, ["featureId", "packageId", "dispatchId"])
    || Object.values(value.scope).some((entry) => entry !== null && (typeof entry !== "string" || entry.trim() === ""))
    || !Array.isArray(value.limitations) || value.limitations.some((entry) => typeof entry !== "string")) return null;
  const subject = {
    baselineSha256: createHash("sha256").update(baselineBytes).digest("hex"),
    registrySha256: value.registrySha256,
    window: structuredClone(value.window),
    coverage: structuredClone(value.coverage),
    scope: structuredClone(value.scope),
    limitations: structuredClone(value.limitations),
  };
  return validInterruptionPromotionSubject(subject) ? subject : null;
}

export function interruptionPromotionConfirmationLines(kind, subjectPreimage) {
  if (kind !== "interruption-promotion") return [];
  if (subjectPreimage === null || typeof subjectPreimage !== "object" || Array.isArray(subjectPreimage)) {
    return ["promotion subject: unavailable; refuse approval"];
  }
  return [
    `baseline sha256: ${subjectPreimage.baselineSha256}`,
    `registry sha256: ${subjectPreimage.registrySha256}`,
    `measurement window: ${JSON.stringify(subjectPreimage.window)}`,
    `coverage: ${JSON.stringify(subjectPreimage.coverage)}`,
    `scope: ${JSON.stringify(subjectPreimage.scope)}`,
    `limitations: ${JSON.stringify(subjectPreimage.limitations)}`,
    "this signs only the displayed measured baseline subject; changing the baseline bytes invalidates this approval.",
  ];
}

/**
 * The single signing step: hand the digest to the external OpenSSL prompt and
 * record the resulting detached proof. No signer of this program's own, no key
 * material read into this process, and the temporary intent/signature files are
 * removed on every path.
 */
export function signIntentIntoProof({ intentSha256, keys, artifacts, io, dependencies, beforePrivateKey, beforePublish }) {
  beforePrivateKey?.();
  // TR-S1 (Ruling 78), defence in depth: the gate ran earlier in the verb, but a typed confirmation or a
  // passphrase decision can sit between that check and this spawn, so the armor is checked once more
  // immediately before the intent file is written and OpenSSL receives the key path.
  assertPoPrivateKeyProtected(keys.privateKey, dependencies);
  // pipeline.signing-requires-attended-terminal: fail closed BEFORE ever writing the
  // intent file or spawning OpenSSL when the key about to sign will make OpenSSL run
  // its own interactive prompt (NVA-SIGNONCE-1: exactly the passphrase-protected
  // case) and this process has no controlling terminal to run that prompt on. An
  // unprotected key never prompts, so it never needed a terminal and this check
  // stays byte-for-byte inert for it -- unaffected, not merely unlikely to fire.
  // Deliberately silent on what OpenSSL would have prompted for -- the point of this
  // check is that the human never sees OpenSSL's own noise, which is what reads as a
  // rejected key on a correct entry.
  assertAttendedTerminalWhenPassphraseKey(keys, dependencies);
  io.write(artifacts.intent, intentSha256, { mode: 0o600 });
  // The signing spawn runs from the PO key directory (it already receives the key path there), never
  // from the process's inherited working directory, which may be a repository.
  try { runSigningOpenssl(["pkeyutl", "-sign", "-rawin", "-inkey", keys.privateKey, "-in", artifacts.intent, "-out", artifacts.signature], dirname(keys.privateKey), dependencies, isPrivateKeyPassphraseProtected(keys.privateKey, dependencies)); }
  finally { rmSync(artifacts.intent, { force: true }); }
  try {
    const authority = json(keys.authority); const publicKey = io.read(keys.publicKey, "utf8");
    // NVA-SIGDISCLOSE-1 Finding 3/4: two different questions, two different messages
    // (mirrors the FIXTURE-2 split runHumanApproval's own "setup" branch already
    // performs, below) -- is this the right key (identity: accept BOTH the pre-humanName
    // legacy shape and the named shape, so a merely-missing humanName can never masquerade
    // as a key mismatch), and separately, does this record simply predate --human-name
    // (fixable by `setup --human-name`, not a key problem at all -- see GF-112).
    const legacyShape = own(authority, ["keyReference", "publicKeySha256"]);
    const namedShape = own(authority, ["keyReference", "publicKeySha256", "humanName"]);
    if ((!legacyShape && !namedShape) || !text(authority.keyReference)
      || authority.publicKeySha256 !== publicKeyPolicy(publicKey, authority.keyReference).publicKeySha256) {
      fail("external trust policy does not match the local public key");
    }
    if (!namedShape || !text(authority.humanName)) {
      fail('local PO authority record predates --human-name and has no name recorded; run setup again with --human-name "<the human this key\'s approvals will be attributed to>" to add one.');
    }
    const proof = { schema: "pipeline.po-approval-proof.v1", intentSha256, keyReference: authority.keyReference, publicKey, signatureBase64: Buffer.from(io.read(artifacts.signature)).toString("base64") };
    beforePublish?.();
    io.write(artifacts.proof, `${JSON.stringify(proof, null, 2)}\n`, { mode: 0o600 });
    // SETUP-1: recorded on EVERY approval, independent of whether the project's trust
    // policy restricts which key may sign -- "not restricted" must never become "not
    // recorded". This is public data, same as `proof`, and shares its artifact lifecycle.
    const signer = {
      schema: "pipeline.po-approval-signer.v1", intentSha256,
      keyReference: authority.keyReference, publicKeySha256: authority.publicKeySha256, humanName: authority.humanName,
    };
    io.write(artifacts.signer, `${JSON.stringify(signer, null, 2)}\n`, { mode: 0o600 });
    return { proof, signer };
  } finally { rmSync(artifacts.signature, { force: true }); }
}

/**
 * The subject of a fork disposition, rebuilt from the fork that ACTUALLY
 * exists right now — never from anything the operator typed. The only caller
 * inputs are the three coordinates that locate the fork; the conflicting
 * entries' content digests, the derived candidate and the signed digest all
 * come from `inspectForkedGovernanceStream` and
 * `governanceForkDispositionApprovalSubject`, i.e. from the exact two exports
 * the store itself uses at verification time. Recomputing either here would be
 * a second definition of the binding, which is the duplication class this
 * neighbourhood has already paid for once.
 */
export async function forkDispositionSubject(args, repository, sequence) {
  const inspection = await inspectForkedGovernanceStream({
    repositoryRoot: repository,
    repositoryFingerprint: args.repositoryFingerprint,
    streamId: args.streamId,
  });
  const fork = inspection.forks.find((entry) => entry.sequence === sequence);
  if (!fork) fail(`stream ${args.streamId} has no forked position at sequence ${sequence}`);
  const subject = governanceForkDispositionApprovalSubject({
    repositoryFingerprint: inspection.repositoryFingerprint,
    streamId: args.streamId,
    sequence,
    forkedEventDigests: fork.entries.map((entry) => entry.eventDigest),
  });
  return { ...subject, acknowledgedEventIds: fork.entries.map((entry) => entry.eventId) };
}

/**
 * Attended PO trust-anchor rotation (ADR-0117):
 * - Normal mode: current anchored key in `--directory` signs a canonical rotation intent over the
 *   previous anchors, new anchor, and reason; proof is verified against the current anchor set before
 *   replacing `trustAnchors` in `project/critical-human-proof.json` and appending the audit entry.
 * - Lost-key recovery mode (`--lost-current-key --confirm-recovery`): requires explicit attended
 *   terminal confirmation, replaces `trustAnchors`, and records the recovery basis in the audit log.
 */
export function runRotateTrustAnchor({ args, repository, paths, dependencies, humanFacingLanguage }) {
  const read = dependencies.readFile ?? readFileSync;
  const write = dependencies.writeFile ?? writeFileSync;
  const policy = readCriticalHumanProofPolicy(repository);
  if (!policy.ok) fail(`TRUST-ANCHOR-ROTATE-POLICY: project/critical-human-proof.json could not be read (${policy.code})`);
  const currentAnchors = Array.isArray(policy.trustAnchors) && policy.trustAnchors.length > 0
    ? policy.trustAnchors
    : (policy.trustAnchor !== null ? [policy.trustAnchor] : []);
  if (currentAnchors.length === 0) {
    fail("TRUST-ANCHOR-ROTATE-NO-ANCHOR: project/critical-human-proof.json has no trust anchor yet; run setup first instead of rotate-trust-anchor");
  }
  let newPublicKeyPem;
  let newKeyReference;
  if (text(args.newDirectory)) {
    const newDir = externalDirectory(repository, args.newDirectory, { create: false, source: "--new-directory" });
    const newPubPath = artifactPath(newDir, "po-public.pem");
    const newAuthPath = artifactPath(newDir, "trust-policy.json");
    newPublicKeyPem = read(newPubPath, "utf8");
    const newAuth = JSON.parse(read(newAuthPath, "utf8"));
    newKeyReference = text(args.newKeyReference) ? args.newKeyReference : newAuth.keyReference;
  } else {
    newPublicKeyPem = read(args.newPublicKey, "utf8");
    newKeyReference = args.newKeyReference;
  }
  if (!isWellFormedEd25519PublicKey(newPublicKeyPem)) {
    fail("TRUST-ANCHOR-ROTATE-NEW-KEY-INVALID: new public key is not a valid Ed25519 PEM public key");
  }
  const newAnchor = publicKeyPolicy(newPublicKeyPem, newKeyReference);
  if (currentAnchors.length === 1 && currentAnchors[0].publicKeySha256 === newAnchor.publicKeySha256 && currentAnchors[0].keyReference === newAnchor.keyReference) {
    fail("TRUST-ANCHOR-ROTATE-SAME-KEY: the new anchor is identical to the current trust anchor");
  }

  const summaryBase = [
    "action: rotate PO trust anchor in project/critical-human-proof.json",
    `previous anchors: ${currentAnchors.map((a) => `${a.keyReference} (${a.publicKeySha256.slice(0, 16)}...)`).join(", ")}`,
    `new anchor: ${newAnchor.keyReference} (${newAnchor.publicKeySha256})`,
    `reason: ${args.reason.trim()}`,
    "consequence: all previous trust anchor key(s) are immediately revoked; commit project/critical-human-proof.json and evidence/trust-anchor-rotations.ndjson afterwards",
  ];

  if (args.lostCurrentKey === true) {
    requireExplicitConfirmation([
      ...summaryBase,
      "mode: LOST-CURRENT-KEY ATTENDED RECOVERY (no signature from the retiring key)",
    ], dependencies, humanFacingLanguage);
    const rotated = rotateTrustAnchorPolicy(repository, {
      newAnchor,
      reason: args.reason,
      mode: "lost-key-attended-recovery",
      authorization: { recoveryConfirmed: true, lostCurrentKey: true },
      ...(dependencies.now ? { now: dependencies.now } : {}),
    });
    if (!rotated.ok) fail(`TRUST-ANCHOR-ROTATE-FAILED: ${rotated.code}`);
    return { ...rotated, ok: true, mode: "lost-key-attended-recovery" };
  }

  const currentAuthority = json(paths.authority);
  const currentPub = read(paths.publicKey, "utf8");
  const currentPolicy = publicKeyPolicy(currentPub, currentAuthority.keyReference);
  const matched = currentAnchors.find((a) => a.keyReference === currentPolicy.keyReference && a.publicKeySha256 === currentPolicy.publicKeySha256);
  if (!matched) {
    fail("TRUST-ANCHOR-ROTATE-CURRENT-KEY-UNTRUSTED: the key in --directory does not match any active trust anchor in project/critical-human-proof.json; supply the retiring key directory or use --lost-current-key --confirm-recovery");
  }
  const candidate = (dependencies.observeCandidate ?? currentGitCandidate)(repository);
  const rotationIntent = createTrustAnchorRotationIntent({
    previousAnchors: currentAnchors,
    newAnchor,
    reason: args.reason,
    candidate,
  });
  confirmBeforeSigning([
    ...summaryBase,
    `mode: signed by current anchor ${matched.keyReference}`,
    `rotation intent sha256: ${rotationIntent.intentSha256}`,
  ], paths.privateKey, dependencies, humanFacingLanguage);
  const signed = signIntentIntoProof({
    intentSha256: rotationIntent.intentSha256,
    keys: paths,
    artifacts: paths,
    io: { read, write },
    dependencies,
  });
  const verified = verifyAgainstTrustAnchors({
    intent: rotationIntent.approvalIntent,
    anchors: currentAnchors,
    proof: signed.proof,
  });
  if (!verified.verified) {
    fail(`TRUST-ANCHOR-ROTATE-PROOF-INVALID: signature from current anchor did not verify (${verified.code})`);
  }
  const rotated = rotateTrustAnchorPolicy(repository, {
    newAnchor,
    reason: args.reason,
    mode: "signed-by-current-anchor",
    authorization: {
      signedByKeyReference: verified.signer.keyReference,
      signedByPublicKeySha256: verified.signer.publicKeySha256,
      intentSha256: rotationIntent.intentSha256,
      proofSha256: verified.proofSha256,
      candidateCommit: candidate.commit,
    },
    ...(dependencies.now ? { now: dependencies.now } : {}),
  });
  if (!rotated.ok) fail(`TRUST-ANCHOR-ROTATE-FAILED: ${rotated.code}`);
  return { ...rotated, ok: true, mode: "signed-by-current-anchor", intentSha256: rotationIntent.intentSha256, proofSha256: verified.proofSha256 };
}
