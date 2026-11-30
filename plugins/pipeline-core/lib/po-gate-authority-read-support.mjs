// SPDX-License-Identifier: SUL-1.0
// Guard module "po-gate-authority-read-support" (layer 0), split out of po-gate-authority-read.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { TextDecoder } from "node:util";

export const PO_GATE_PROFILE_RECEIPT_SCHEMA = "pipeline.po-gate-profile-receipt.v1";

export const PO_GATE_AUTHORITY_EVIDENCE_SCHEMA = "pipeline.po-gate-authority-evidence.v1";

export const PO_GATE_AUTHORITY_EVIDENCE_V2_SCHEMA = "pipeline.po-gate-authority.v2";

export const PO_GATE_PROFILE_RECEIPT_RELATIVE_PATH = join(
  "agent-pipeline",
  "po-gate",
  "profile-receipt.json",
);

export const PO_GATE_PRD_LANGUAGE_MARKER = (language) => `<!-- po-language: ${language} -->`;

// The literal (parameter-free) line the active PRD must carry, added by the PO
// -- never by an agent authoring or revising the PRD on the PO's behalf -- to
// record that they have personally read the PRD and judge it content-sound
// and consistent with the neighboring spec.md (backlog/items/2026-08-07-
// a-promoted-feature-can-never-pass-the-plan-gate.md, PO decision 2026-08-11:
// "A und PRD inhaltlich okay und passend zur Spec ist das gate"). This is
// additive to, never a replacement of, the mechanical prd_*.md/path check
// (PRD_NAME/PO-GATE-PRD-CARDINALITY/PO-GATE-PLAN-PATH-MISMATCH above) and the
// byte-exact technical-Spec-digest binding (TECHNICAL_SPEC_MARKER below): both
// stay load-bearing on their own causes, this marker only adds a third,
// independent, mandatory precondition. It deliberately carries no computed
// value (no digest, no timestamp) -- content-soundness is a judgment a
// machine cannot derive (ADR-0061 Decision 3), so there is nothing here for
// the gate to verify beyond the line's bare, exact presence; the actual
// review is the PO's own act, out of band, before this line is added.
export const PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER = "<!-- po-plan-acknowledged: content-sound-and-spec-consistent -->";

export const PO_GATE_PROFILE_SOURCE = "pipeline.user.yaml";

export const SUPPORTED_LANGUAGES = new Set(["de", "en"]);

export const SHA256 = /^[0-9a-f]{64}$/u;

export const PRD_NAME = /^prd_[^/\\]+\.md$/u;

// Exported so a promotion precondition check (onboarding-continuity.mjs) can
// refuse, at plan time, a PRD the gate below would refuse anyway -- from the
// same grammar, never a re-declared copy that could drift from this one.
export const PRD_LANGUAGE_MARKER = /^<!-- po-language: ([a-z]{2}) -->$/gmu;

export const TECHNICAL_SPEC_MARKER = /^<!-- technical-spec-sha256: ([0-9a-f]{64}) -->$/gmu;

// Same closed grammar as the two markers above: anchored, single-line, exact
// text, matched with matchAll so a caller can also detect an accidental
// duplicate rather than only its absence.
export const PRD_ACKNOWLEDGEMENT_MARKER = /^<!-- po-plan-acknowledged: content-sound-and-spec-consistent -->$/gmu;

export const RECEIPT_KEYS = [
  "schema",
  "repositoryFingerprint",
  "canonicalPrimaryRoot",
  "sourceSha256",
  "runtimeSha256",
  "humanFacing",
  "updatedAt",
];

// The first route exists only inside the Pipeline's own repository. A consumer
// project has the plugin but no setup.mjs, so naming only that route hands the
// PO guidance they cannot execute; the second sentence names the route they can
// run against their own project, including the operator-facing language ADR-0011
// leaves to them. Both act on the project's own primary checkout -- the receipt
// is shared through the Git common directory and is validated against the
// primary's bytes, so a linked worktree must not be able to publish it.
// PF-33: the consumer route names the absolute script, so it runs as printed.
const PROFILE_REPAIR_SCRIPT = fileURLToPath(new URL("../scripts/po-gate-profile-repair.mjs", import.meta.url));

// C20b G20-53: the agent-admitted plan/apply route comes first, with the exact apply arguments; the guard refuses
// the source-checkout publisher to an agent, so naming it first sent every session on a detour. It stays as the
// human alternative.
export const PROFILE_REPAIR = `Run node ${PROFILE_REPAIR_SCRIPT} plan --root <primary checkout>, then`
  + ` node ${PROFILE_REPAIR_SCRIPT} apply --root <primary checkout> --plan-sha256 <planSha256 from plan> --activate,`
  + " then retry; add --human-facing <de|en> to set or correct the operator-facing language."
  + " Alternative for a human in a source checkout: Run node setup.mjs --publish-po-profile from the canonical primary checkout, then retry.";

export const PRD_REPAIR = "Repair activeFeature.planPath and the active feature directory; do not create child PRDs.";

// PO-GATE-PRD-SPEC-MISMATCH is a document-binding defect: the PRD's technical
// Spec marker and the neighboring spec.md bytes disagree, or that spec.md is not
// readable as a physical regular file. activeFeature.planPath is correct in this
// state, so PRD_REPAIR's route repairs nothing here -- worse, it invites an edit
// to authority state in order to fix a document. Name the two documents, the
// exact marker grammar this module parses, and -- for the approved-plan case,
// where editing the PRD by hand would break the recorded approval -- the
// sanctioned rebind route pipeline-state.mjs itself provides, in the flag form
// its own usage line accepts. No absolute path appears in either sentence.
// The unqualified "bring those two documents back into agreement" used to be
// the whole remedy, and it is wrong in exactly one of the three lifecycle
// states this failure can occur in: once a kickoff promotion has bound this
// PRD's bytes but the plan is not yet approved, editing the PRD in place
// breaks that binding without making the gate pass, and there is no
// sanctioned in-place fix from this state -- so the remedy below is
// conditioned on which of the three states the reader is actually in, rather
// than naming an edit that only two of the three states can safely make.
export const SPEC_REPAIR = "The active PRD must bind the neighboring spec.md of the same feature directory:"
  + " that spec.md must exist as a physical regular file, and the PRD must carry its digest exactly once,"
  + " as <!-- technical-spec-sha256: <sha256-of-spec.md> --> on its own line."
  + " Which remedy applies depends on this PRD's lifecycle state, and only one of the three below is correct for it:"
  + " if this PRD has not been bound by a kickoff promotion, do not recompute or hand-edit the digest: in onboarding staging (no Pipeline State yet) run"
  + " node <plugin-root>/scripts/project-onboarding-v3.mjs intake-spec-marker-plan --root <project-dir>, then the intake-spec-marker-apply action it prints"
  + " (it rewrites only the 64-digit digest and refuses an acknowledged PRD); in a draft package that has a Pipeline State, pipeline-state.mjs submit-plan"
  + " --by <name> --profile <epic|feature|mini> writes the current digest itself and tells you to commit the PRD;"
  + " if a kickoff promotion has already bound this PRD and the plan is not yet approved, do not edit either document in place --"
  + " the promotion already bound their exact bytes, so an in-place edit only breaks that binding and does not make this check pass;"
  + " instead the design is reopened with the pipeline-core script pipeline-state.mjs reopen-design --by <attribution>, which is the PO's own step"
  + " (ask the PO to run it in their own terminal; you may preview it with --dry-run); after it, edit the spec or marker, then re-submit and approve the plan;"
  + " if the plan is already approved and the Spec changed during implementation, use the sanctioned rebind rather than editing the marker by hand:"
  + " run the pipeline-core script pipeline-state.mjs po-authority-rebind-plan, then pipeline-state.mjs po-authority-rebind-apply"
  + " --plan-sha256 <sha256> --updated-at <ISO-8601> --activate with the digest and timestamp that plan reports."
  + " In every case, do not change activeFeature.planPath, which is not what is wrong here.";

// PO-GATE-PRD-SPEC-MARKER-MISSING is the "absent" half of what used to be a
// single PO-GATE-PRD-SPEC-MISMATCH: the PRD carries no technical Spec marker
// at all, or more than one, so there is no single recorded digest to compare
// against spec.md in the first place -- a different defect from "the recorded
// digest is wrong" (SPEC_REPAIR), and it needs its own remedy rather than
// reusing that one. If a kickoff promotion has already bound this PRD's
// bytes, adding the marker now would change those bytes and break the
// binding without making this check pass; instead reopen design via
// pipeline-state.mjs reopen-design --by <attribution> to return to the design
// stage, add the marker, then re-submit and approve the plan.
export const SPEC_MARKER_MISSING_REPAIR = "The active PRD does not carry the technical Spec marker exactly once, as"
  + " <!-- technical-spec-sha256: <sha256-of-spec.md> --> on its own line, with the neighboring spec.md's own digest."
  + " If this PRD has not been bound by a kickoff promotion, add that single line to the PRD."
  + " If a kickoff promotion has already bound this PRD, do not add or edit that line in place: the promotion already"
  + " bound these exact bytes, and an in-place edit only breaks that binding without making this check pass;"
  + " instead the design is reopened with the pipeline-core script pipeline-state.mjs reopen-design --by <attribution>, which is the PO's own step"
  + " (ask the PO to run it in their own terminal; you may preview it with --dry-run); after it, add the marker, then re-submit and approve the plan;"
  + " do not change activeFeature.planPath, which is not what is wrong here.";

// PO-GATE-PRD-ACKNOWLEDGEMENT-MISSING is additive to, never a substitute for,
// PO-GATE-PRD-SPEC-MARKER-MISSING/-MISMATCH above: those bind the PRD to the
// Spec's *bytes*; this one records that the PO has actually judged the result
// -- content-sound and consistent with that Spec -- which no digest can stand
// in for. Same caveat as the Spec marker: adding this line to an
// already-promotion-bound PRD changes its bytes and breaks that binding
// without making this check pass, and there is no sanctioned route back from
// that state today, so the remedy below names the fix only for the
// still-freely-editable case and is honest that the bound case has none.
export const ACKNOWLEDGEMENT_REPAIR = "The active PRD does not carry the PO's plan acknowledgement marker exactly once, as"
  + ` ${PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER} on its own line.`
  + " This line is the PO's own record -- after personally reading the PRD -- that its content is sound and it is"
  + " consistent with the neighboring spec.md; it is additive to the mechanical prd_*.md/path check and the technical"
  + " Spec digest binding above, not a replacement for either, and an agent must never add it on the PO's behalf"
  + " without that review having actually happened."
  + " If this PRD has not been bound by a kickoff promotion, the PO adds that single line to the PRD once satisfied."
  + " If a kickoff promotion has already bound this PRD, do not add that line by direct Edit/Write: the promotion"
  + " already bound these exact bytes, and an ungoverned edit only breaks that binding without making this check"
  + " pass; instead use the sanctioned acknowledge route, which adds the marker through the same atomic,"
  + " crash-safe transaction primitive already used for other bound-authority updates rather than a raw file write:"
  + " run the pipeline-core script pipeline-state.mjs po-authority-acknowledge-plan --by <name>, then"
  + " pipeline-state.mjs po-authority-acknowledge-apply --plan-sha256 <sha256> --updated-at <ISO-8601> --by <name>"
  + " --activate with the exact digest, timestamp and name that plan reports (2026-08-19: --by is required and"
  + " covered by the plan's own digest, so a mismatched name is refused as a stale plan, not silently accepted)."
  + " An agent must never run this route without that PO review having actually happened, and must never invent"
  + " a --by value -- the name must come from the PO's own instruction, not be guessed or defaulted."
  + " The apply step (2026-08-25, AGY-PRDGATE-1, docs/adr/0021-prd-po-gate.md addendum) is no longer merely a"
  + " moral prohibition on an agent running it unattended: it is wired through the same attended chat-gate"
  + " ceremony already used for push approval and kickoff (lib/chat-gate-ceremony.mjs), so an agent's own tool"
  + " call cannot complete it at all. The PO must run po-authority-acknowledge-apply themselves, directly in"
  + " their own attended terminal, and retype the --by value shown back to them when prompted."
  + " A signed final design approval of these exact PRD and Spec bytes needs no such line: the signature is the acknowledgement."
  + " Do not change activeFeature.planPath, which is not what is wrong here.";

// A PRD whose bytes are not decodable UTF-8 never reaches any marker check. The
// defect is the encoding of one file; no path, directory or PRD count is
// involved, and no script in this repository re-encodes a document for the PO.
export const ENCODING_REPAIR = "The active PRD is not canonical UTF-8 text; this is a file-encoding defect, not a plan-path defect."
  + " Re-save the PRD at its current location as UTF-8 text, then retry; do not change activeFeature.planPath.";

// The digest-staleness failures say the caller's snapshot is older than the
// documents it binds -- the path it names is still the right one. The remedy is
// to re-read the authority and re-submit with the digests it reports. Deliberately
// no script is named: the operation to repeat is whichever one the operator was
// running, and this repository's own checker does not exist in a consumer project.
export const SNAPSHOT_REPAIR = "The authority snapshot is older than the documents it binds:"
  + " the active PRD or its Spec changed, or the active feature was cleared, after those digests were taken."
  + " Re-read the current PO gate authority and re-submit the operation with the digests it reports,"
  + " or restore the documents to the state the snapshot was taken from; if the active feature was cleared, re-establish it first."
  + " Do not change activeFeature.planPath.";

// A PRD language marker that disagrees with the configured language is not a
// plan-path defect, and PRD_REPAIR's route repairs nothing about it. The PO in
// this state has two legitimate resolutions: change the configured language to
// match the document, or change the marker to match the configuration. Name the
// first one first -- ADR-0011 leaves the operator-facing language to the PO, so
// guidance that led with "edit the marker" would read as an instruction to mark
// the document inaccurately. The invocation is the one po-gate-profile-repair.mjs
// itself parses and emits; it names the operator's own project root and no
// absolute path, which keeps this string inside the no-machine-path contract the
// rest of this module's failures hold to.
export const LANGUAGE_REPAIR = (expected, documentLanguageSet) =>
  documentLanguageSet
    ? `The active PRD must declare its independently configured document language exactly once, as ${PO_GATE_PRD_LANGUAGE_MARKER(expected)} on its own line;`
      + ` this feature's documentLanguage is set to "${expected}".`
      + " There is no separate command to change this after the fact: correct the marker in the PRD to match the configured document language,"
      + " or, if the document language itself genuinely needs to change, go through the same reviewed process any other material PRD change already requires."
    : `The active PRD must declare the configured operator-facing language exactly once, as ${PO_GATE_PRD_LANGUAGE_MARKER(expected)} on its own line;`
      + ` this project is configured for "${expected}".`
      + " If the document is genuinely written in the other language, change the configuration rather than the document:"
      + " run the pipeline-core script po-gate-profile-repair.mjs plan --root <project-root> --human-facing <de|en>"
      + " against that project's own primary checkout, then po-gate-profile-repair.mjs apply --root <project-root>"
      + " --human-facing <de|en> --plan-sha256 <sha256> --activate with the digest that plan reports."
      + " Otherwise correct the marker in the PRD to match the configured language.";

const UTF8 = new TextDecoder("utf-8", { fatal: true });

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function decodeUtf8(value) {
  return UTF8.decode(Buffer.from(value));
}

export function fail(code, reason, repair) {
  return { ok: false, code, reason, repair };
}

export function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function hasExactKeys(value, expected) {
  return isPlainObject(value)
    && Object.keys(value).length === expected.length
    && expected.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

export function isCanonicalIso(value) {
  if (typeof value !== "string") return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

export function normalizeAbsolute(path) {
  if (typeof path !== "string" || !isAbsolute(path) || path.includes("\0")) return null;
  const normalized = resolve(path);
  return normalized === path ? normalized : null;
}

function inside(root, candidate) {
  const rel = relative(root, candidate);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

export function assertPhysicalDirectory(path) {
  const absolute = normalizeAbsolute(path);
  if (absolute === null) throw new Error("unsafe directory");
  const info = lstatSync(absolute);
  if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(absolute) !== absolute) {
    throw new Error("unsafe directory");
  }
  return absolute;
}

export function physicalPath(root, relativePath, kind) {
  const rootReal = assertPhysicalDirectory(root);
  const normalized = normalizeRepositoryPath(relativePath);
  if (normalized === null) throw new Error("unsafe relative path");
  let cursor = rootReal;
  for (const component of normalized.split("/")) {
    cursor = join(cursor, component);
    const info = lstatSync(cursor);
    if (info.isSymbolicLink()) throw new Error("symlink is not allowed");
  }
  const real = realpathSync(cursor);
  if (!inside(rootReal, real) || real !== cursor) throw new Error("physical path escapes root");
  const info = lstatSync(cursor);
  if (kind === "file" && !info.isFile()) throw new Error("regular file required");
  if (kind === "directory" && !info.isDirectory()) throw new Error("directory required");
  return cursor;
}

/** Reject absolute, platform-specific, aliasing and traversal forms. */
export function normalizeRepositoryPath(value) {
  if (
    typeof value !== "string"
    || value.length === 0
    || value.includes("\0")
    || value.includes("\\")
    || value.startsWith("/")
    || /^[A-Za-z]:/u.test(value)
  ) return null;
  const parts = value.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return null;
  return parts.join("/");
}
