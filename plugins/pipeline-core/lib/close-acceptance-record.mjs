// SPDX-License-Identifier: SUL-1.0
/**
 * C22 (AC-108; CGR-06, CGF-12, CGF-29): the human acceptance of a feature package as one recorded answer, and the closed-state block of the handover.
 *
 * The one-shot close asks the human once, in one generated sentence, before its irreversible part. The answer is stored as a managed section of the
 * feature's tracked acceptance.md (the literal answer, the candidate commit, the open checks), labelled as an attribution record and not a signature.
 * A registered acceptance.md that the approval binds (authority) is never edited: its record goes to evidence/human-acceptance.md. A non-authority
 * entry (the Pipeline-generated pointer) keeps its registered digest honest through the package's own amendment record, so no signature is needed.
 * Every read splits on /\r?\n/ and every write keeps the line ending of the file it changes (Windows).
 */
import { createHash } from "node:crypto";
import { spawnSyncClosed as spawnSync } from "./sync-process.mjs"; // stdin closed (C70 Q/R)
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { canonical, createPoApprovalIntent, verifyPoApprovalProof } from "./po-approval-proof.mjs";
import { criticalActionSha256, criticalActionSubjectSha256 } from "./critical-action-approval-request.mjs";
import { criticDispositionLines, criticDispositionSentence, isCriticDisposition, orderedCriticDisposition } from "./close-critic-disposition.mjs";
import { featureRangeBase, parseCommitPaths } from "./close-commit-split.mjs";
import { readHumanApprovalMode } from "./critical-human-proof-policy-read.mjs";
import { readCriticalHumanProofPolicy } from "./critical-human-proof-policy.mjs";
import { MAX_ACCEPTED_TRIAGE_ENTRIES, TRIAGE_DISMISSAL_PREFIX, proposedFindingLine } from "./security-triage-receipt.mjs"; // C73 S5a follow-up: the signed open-check list and the triage limit are one number
import { ACCEPTANCE_BEGIN, ACCEPTANCE_END, CHAT_RECORD_TYPE, SIGNED_RECORD_TYPE, isReleaseBlockingOpenCheck, normalizeAcceptedOpenChecks, normalizeVerifiedScope, parseAcceptanceRecord, renderStructuredAcceptanceLines } from "./close-acceptance-record-read.mjs";
import { isMergedFollowUpRecord, readPrivateApprovals, resolveCriticalApprovalCommonDir } from "./critical-action-authorization.mjs";

// C70 U: the section markers and the parser live in the read-only module (a kernel path reads the record without importing this writer); re-exported unchanged, so no caller changes.
export { ACCEPTANCE_BEGIN, ACCEPTANCE_END, isReleaseBlockingOpenCheck, normalizeAcceptedOpenChecks, normalizeVerifiedScope, parseAcceptanceRecord };
export const CLOSED_BLOCK_BEGIN = "<!-- pipeline:closed-state:begin -->";
export const CLOSED_BLOCK_END = "<!-- pipeline:closed-state:end -->";
/** The standing open check: what a close can never observe about the product. Always part of the list the human is asked about. */
export const STANDING_OPEN_CHECK = "any manual or real-device check of the product, which this close does not run";
export const STANDING_OPEN_CHECK_DE = "manuelle Prüfung oder Echtgerätetest des Produkts, die dieser Abschluss nicht ausführt";
const EXPLICIT_DEVICE_CHECK_RE = /\b(?:echtger[aä]t[\p{L}\p{N}_]*|real[- ]?device|tablet|manuelle\s+ger[aä]tepr[uü]fung)\b/iu;
const FEATURE = /^[a-z][a-z0-9-]{2,63}$/u;
const sha256Hex = (bytes) => createHash("sha256").update(bytes).digest("hex");
const fallbackPath = (featureId) => `specs/${featureId}/evidence/human-acceptance.md`;
const lines = (text) => String(text).split(/\r?\n/u);

/**
 * The checks the human is told are still open: the ones the caller named, then (C75 L2 R-16) the browser/device check of a browser product whose browser capability
 * is not `ready` (named with its owner, never silently passed), then the standing one. A caller that does not pass `browser` gets exactly the list of before.
 */
export function openChecksOf(named, { browserProduct = false, browserCapabilityState, browserEvidenceUnproven = false, owner, language = "en" } = {}) {
  const de = language === "de";
  const defaultOwner = de ? "Product Owner" : "the product owner";
  const cleanOwner = String(owner ?? defaultOwner).replace(/\s+/gu, " ").trim().slice(0, 80) || defaultOwner;
  const ownAll = (Array.isArray(named) ? named : []).map((value) => String(value).replace(/\s+/gu, " ").trim().slice(0, 200).trim()).filter((value) => value !== "");
  const browser = browserProduct === true && (browserCapabilityState !== "ready" || browserEvidenceUnproven === true)
    ? [de
        ? `Browser-/Geräteprüfung des Produkts wird hier nicht ausgeführt (Browser-Fähigkeit: ${browserCapabilityState ?? "unobserved"}); Zuständig: ${cleanOwner}`
        : `browser/device check of the product is not run here (browser capability: ${browserCapabilityState ?? "unobserved"}); owner: ${cleanOwner}`]
    : [];
  const ownPre = ownAll.slice(0, Math.min(MAX_ACCEPTED_TRIAGE_ENTRIES, Math.max(0, 9 - browser.length)));
  const hasExplicitDeviceCheck = ownPre.some((entry) => EXPLICIT_DEVICE_CHECK_RE.test(entry));
  const includeStanding = !(hasExplicitDeviceCheck && (browser.length > 0 || de));
  const ownLimit = Math.max(0, 9 - browser.length - (includeStanding ? 1 : 0));
  const own = ownPre.slice(0, Math.min(MAX_ACCEPTED_TRIAGE_ENTRIES, ownLimit));
  return [...own, ...browser, ...(includeStanding ? [de ? STANDING_OPEN_CHECK_DE : STANDING_OPEN_CHECK] : [])];
}

export function validateOneShotOpenChecks(openChecks) {
  if (!Array.isArray(openChecks)) return { ok: true };
  for (let i = 0; i < openChecks.length; i += 1) {
    const raw = String(openChecks[i]);
    const normalized = raw.replace(/\s+/gu, " ").trim();
    if (/[\u0000-\u001f\u007f]/u.test(raw) || normalized.length > 200) {
      return {
        ok: false,
        code: "ONESHOT-OPEN-CHECK-INVALID",
        reason: `--open-check #${i + 1} exceeds the 200-character limit (${normalized.length} chars) or contains control characters.`,
        repair: "shorten each --open-check to at most 200 single-line characters without control characters and rerun the identical command.",
      };
    }
  }
  return { ok: true };
}

/**
 * C75 Y (AC-264 is the closest existing accepted criterion; PO tile 2026-12-03, Codex report P2: the tablet check stayed open after the reader rounds): why a close names the browser/device check, or null.
 * "spec": the feature's own Spec requires browser-e2e evidence or names the reserved browser-smoke check (C75 O1 R-16, unchanged). "documentation": the own Spec does not, but the feature's diff changes user documentation AND an
 * earlier Spec of the project is a browser product: the same item stays open, and a ready browser capability does not close it, because no reader of browser evidence of THIS candidate exists and a documentation change does not make
 * any earlier evidence run. User documentation is the briefed fallback classifier (the existing documentation classifier of lib/administration-documentation-paths.mjs serves the Critic carry-forward and deliberately excludes the root README):
 * a README file anywhere, or a file under docs/, never under docs/adr/ and never inside node_modules. Never a block: an unreadable Spec, listing or range reads as no item. The three readers are injected; the diff is read only for a browser project.
 */
const BROWSER_SPEC = /\bbrowser-e2e\b|(?<![A-Za-z0-9_./:-])command:browser-smoke(?![A-Za-z0-9_-])/u;
export function isUserDocumentationPath(path) {
  if (typeof path !== "string" || path === "" || path.length > 1024 || path.includes("\\") || /^docs\/adr\//iu.test(path)) return false;
  const parts = path.split("/");
  return !parts.some((part) => part === ".." || part === "node_modules") && (/^docs\/[^/]+/iu.test(path) || /^README(?:\.[A-Za-z0-9]+)?$/iu.test(parts.at(-1)));
}
export function closeBrowserBasis({ featureId, readSpec, listFeatures, changedPaths }) {
  try {
    if (BROWSER_SPEC.test(readSpec(featureId))) return "spec";
    const earlierBrowserSpec = listFeatures().some((id) => { try { return BROWSER_SPEC.test(readSpec(id)); } catch { return false; } });
    const paths = earlierBrowserSpec ? changedPaths() : null;
    return Array.isArray(paths) && paths.some(isUserDocumentationPath) ? "documentation" : null;
  } catch { return null; }
}
/** The paths of every commit of the feature's range (the range of lib/close-commit-split.mjs), or null when the range cannot be read. */
export function featureRangeChangedPaths({ rootDir, featureId, head = "HEAD", runGit = null } = {}) {
  const git = runGit ?? ((args) => spawnSync("git", ["-C", rootDir, ...args], { encoding: "utf8", timeout: 15000 }));
  const range = featureRangeBase({ rootDir, featureId, head, runGit: git });
  if (range.status !== "found") return null;
  const listing = git(["-c", "core.quotepath=off", "log", "--first-parent", "-m", "--no-renames", "--name-only", "--format=%x00%H", range.base === null ? head : `${range.base}..${head}`]);
  return listing?.status === 0 ? parseCommitPaths(String(listing.stdout ?? "")).flatMap((entry) => entry.paths) : null;
}

/**
 * C73 G3 (CX9; AC-264 is the closest existing accepted criterion, PRD and Spec unchanged): a check the caller named that says nothing but "the Verify is still pending" (`--open-check "Full Verify pending"`) goes stale the moment the close's own
 * candidate Verify has passed: every acceptance is asked or signed after that Verify, so the line is dropped from the list the human sees and signs, and named in the result. ONLY a whole check of that one shape; a mixed check
 * ("Full Verify pending and a real-device check") and every other text stay, so no manual check is ever lost.
 */
const VERIFY_QUALIFIER = "(?:(?:final|full|candidate|whole[- ]project|product)\\s+)*verify(?:\\s+(?:run|suite))?";
// C74 W7b (CX9): the producer wordings were enumerated (the Codex report, the C73 G3 notes, templates/prompts/goldfish-task.md `verify: pending`): `Full Verify pending`, `final verify: not yet run`, `pending: verify`, `verify: pending`, "the Verify is still pending".
// This expression already recognises every one of them (pinned by lib/close-acceptance-record.test.mjs); no other producer wording was found, and a line a human signs is never dropped on a guessed spelling.
const VERIFY_STATE = "(?:(?:is|still)\\s+)*(?:pending|outstanding|open|not\\s+(?:yet\\s+)?run|to\\s+be\\s+run)";
const STALE_VERIFY_CHECK = new RegExp(`^(?:the\\s+)?${VERIFY_QUALIFIER}\\s*[:,-]?\\s*${VERIFY_STATE}\\.?$|^(?:pending|open|outstanding)\\s*[:,-]?\\s*(?:the\\s+)?${VERIFY_QUALIFIER}\\.?$`, "iu");
export function refreshOpenChecks(named) {
  if (!Array.isArray(named)) return { checks: named, dropped: [] };
  const stale = (value) => STALE_VERIFY_CHECK.test(String(value).replace(/\s+/gu, " ").trim());
  return { checks: named.filter((value) => !stale(value)), dropped: named.filter(stale) };
}

/**
 * C28 (AC-108): the printed answer form of a yes (C29 widens what counts to the closed list below). The words come from the project's human-facing language as Continuity records it
 * (`continuity.runtime.humanFacingLanguage`), so a German-speaking human answers in German; every other language, and a project without a
 * Continuity binding, falls back to the English form. Only the form of the project's own language is a yes.
 */
export const ACCEPTANCE_YES_FORMS = Object.freeze({ en: "yes, I accept", de: "ja, ich akzeptiere" });
/**
 * Candidate 29 (Codex greenfield run 3, C8; PO tile 2026-11-13): a CLOSED list of clear yes answers per language. The run's human
 * answered "ja akzeptiert" and was told only "ja, ich akzeptiere" counts. Each list starts with the form the question prints; only the
 * list of the project's own language counts, a comma and repeated spaces do not matter (see yesKey), and nothing outside the list is a
 * yes: no keyword is searched in free text, so "ja, aber ..." or "yes, but ..." stays a decline.
 */
const ACCEPTANCE_YES_CORE = Object.freeze({
  en: Object.freeze(["yes, I accept", "yes", "yes, accepted", "accepted", "I accept"]),
  de: Object.freeze(["ja, ich akzeptiere", "ja", "ja, akzeptiert", "akzeptiert", "ich akzeptiere"]),
});
/**
 * PO decision 2026-11-17 ("gut" bzw. alles Positive soll als Abnahme gelten; the signature before a push remains the final gate): the closed list
 * grows by plainly positive answers. It is still a closed list, never a keyword search: "good, but ..." and "nicht gut" stay declines, and only the
 * core forms above are printed in the question (plus a few examples of the rest).
 */
const ACCEPTANCE_YES_POSITIVE = Object.freeze({
  en: Object.freeze(["good", "very good", "great", "fine", "ok", "okay", "perfect", "excellent", "nice", "sounds good", "looks good", "all good", "lgtm",
    "approved", "I approve", "agreed", "I agree", "sure", "yep", "yeah", "yes please", "go ahead", "confirmed", "yes, good", "yes, ok", "yes, okay", "yes, great", "yes, perfect"]),
  de: Object.freeze(["gut", "sehr gut", "super", "prima", "perfekt", "passt", "ok", "okay", "top", "toll", "klar", "gerne", "einverstanden", "in ordnung", "alles gut",
    "sieht gut aus", "genehmigt", "freigegeben", "abgenommen", "bestätigt", "stimmt", "genau", "korrekt", "richtig", "sauber", "ja gerne", "ja bitte", "ja, gut", "ja, passt",
    "ja, ok", "ja, okay", "ja, super", "ja, perfekt", "ja, klar", "ja, einverstanden"]),
});
export const ACCEPTANCE_YES_ANSWERS = Object.freeze({
  en: Object.freeze([...ACCEPTANCE_YES_CORE.en, ...ACCEPTANCE_YES_POSITIVE.en]),
  de: Object.freeze([...ACCEPTANCE_YES_CORE.de, ...ACCEPTANCE_YES_POSITIVE.de]),
});
const ACCEPTANCE_YES_EXAMPLES = Object.freeze({ en: ["good", "ok", "approved"], de: ["gut", "passt", "ok"] });
const languageKey = (language) => {
  const key = typeof language === "string" ? language.trim().toLowerCase().split(/[-_]/u)[0] : "";
  return Object.hasOwn(ACCEPTANCE_YES_FORMS, key) ? key : "en";
};
export function acceptanceYesForm(language) { return ACCEPTANCE_YES_FORMS[languageKey(language)]; }
const formLanguage = (form) => Object.keys(ACCEPTANCE_YES_FORMS).find((key) => ACCEPTANCE_YES_FORMS[key] === form) ?? null;
const yesKey = (value) => String(value).trim().replace(/[.!]+$/u, "").replace(/,/gu, " ").replace(/\s+/gu, " ").trim().toLowerCase();
/**
 * An acceptance only for an answer on the closed list of the form's language (normalised for case, commas, inner and surrounding
 * space and a closing `.` or `!`), or for an answer whose FIRST SENTENCE is such a form (C30d, PO decision 2026-11-16, Antigravity
 * greenfield: "yes! now please push" is an acceptance followed by the next request). The first sentence ends at a `.`, `!` or a line
 * break; a `?` never ends an accepting sentence, and a comma continues the sentence, so "yes, but ..." stays a decline. What follows the
 * first sentence is recorded with the answer and never read: no keyword is searched anywhere. A form outside ACCEPTANCE_YES_FORMS
 * keeps the old one-form rule.
 */
export function isAcceptanceYes(answer, form) {
  if (typeof answer !== "string") return false;
  const language = formLanguage(form);
  const allowed = language === null ? [form] : ACCEPTANCE_YES_ANSWERS[language];
  const accepts = (value) => allowed.some((entry) => yesKey(value) === yesKey(entry));
  if (accepts(answer)) return true;
  const boundary = /([.!?]+)(?=\s)|\r?\n/u.exec(answer.trim());
  if (boundary === null || (boundary[1] !== undefined && boundary[1].includes("?"))) return false;
  return accepts(answer.trim().slice(0, boundary.index));
}
/** The clear yes answers of the form's language, quoted for a sentence. */
export function acceptanceYesAnswersText(form) {
  const language = formLanguage(form);
  if (language === null) return `"${form}"`;
  const quote = (entries) => entries.map((entry) => `"${entry}"`).join(", ");
  return `${quote(ACCEPTANCE_YES_CORE[language])}${language === "de" ? " oder eine andere eindeutig zustimmende Antwort wie " : ", or another plainly positive answer such as "}${quote(ACCEPTANCE_YES_EXAMPLES[language])}`;
}

/**
 * C75 AB (Claude 070_15 V2; PO tile 2026-12-03): the security findings the agent only PROPOSED to accept, named where the human decides (id, rule, file, reason); at most 8 are shown, the rest counted. `by` is what decides them
 * ("answer" in the chat question, "signature" at the signing stop). Empty text for none, so a close without a dismissal keeps its text.
 */
export function proposedFindingsSentence(rows, language = "en", by = "answer") {
  if (!Array.isArray(rows) || rows.length === 0) return "";
  const shown = rows.slice(0, 8).map(proposedFindingLine).join("; "); const more = rows.length > 8 ? ` (+${rows.length - 8})` : "";
  return language === "de" ? `Sicherheitsbefunde, vom Agenten vorgeschlagen, über die Ihre ${by === "signature" ? "Signatur" : "Antwort"} entscheidet: ${shown}${more}.` : `Security findings proposed by the agent, which your ${by} decides: ${shown}${more}.`;
}
/**
 * C75 AB: the digest that names an acceptance in a decided receipt (`decidedBy.acceptanceSha256`): the proof digest of a signed acceptance, a digest of the candidate and the literal answer for an attribution record. Null when a signature has no proof digest.
 */
export function acceptanceDecisionDigest({ basis, authority = null, candidate, answer } = {}) {
  if (basis === "signature") return SHA.test(authority?.proofSha256 ?? "") ? authority.proofSha256 : null;
  return sha256Hex(Buffer.from(`${candidate}\n${answer}`, "utf8"));
}
/** The 16-character decision digests of every recorded acceptance of the project (any feature), for a reader that verifies a receipt's decidedBy claim against an acceptance record that exists. */
export function acceptedDecisionDigests(root) {
  let features = []; try { features = readdirSync(resolve(root, "specs")); } catch { return []; }
  return features.flatMap((id) => {
    if (!FEATURE.test(id)) return [];
    const record = readAcceptanceRecord(root, id); if (record === null) return [];
    const digest = record.basis === "signature" ? record.signature?.proof : acceptanceDecisionDigest({ basis: "attribution", candidate: record.candidate, answer: record.answer })?.slice(0, 16);
    return typeof digest === "string" && digest.length >= 16 ? [digest] : [];
  });
}

/** The one sentence the agent asks the human in the chat, in the project's language (the form's language); it names the clear yes answers. */
export function acceptanceQuestion({ featureId, candidate, openChecks, form = ACCEPTANCE_YES_FORMS.en, verifyPassed = false, criticDisposition = null, proposedFindings = [] }) {
  // C30G-E1: the question is asked after the candidate Verify, and says so (verifyPassed); a caller that did not run the Verify keeps the text as it was.
  // C68 D1: a reduced-assurance Critic disposition is named in the question, so the answer accepts it knowingly; a full native Critic adds nothing.
  // C75 AB: the findings the agent only proposed to accept are named here, so the answer decides them knowingly.
  const language = formLanguage(form) === "de" ? "de" : "en";
  const disposition = [criticDispositionSentence(criticDisposition, language), proposedFindingsSentence(proposedFindings, language)].filter((part) => part !== "").join(" ");
  if (formLanguage(form) === "de") {
    return `Nehmen Sie das Feature-Paket ${featureId} beim Kandidaten ${candidate} ab? ${verifyPassed ? "Der Kandidaten-Verify für diesen Kandidaten ist bestanden. " : ""}Der durchgeführte Close gilt als menschliche Abnahme dieses Feature-Pakets. ${disposition === "" ? "" : `${disposition} `}Noch offene Prüfungen: ${openChecks.join("; ")}. Zur Abnahme antworten Sie mit einer dieser Formen: ${acceptanceYesAnswersText(form)}; steht eine dieser Formen als erster Satz, darf danach Ihr nächster Auftrag folgen (er wird festgehalten, nicht als Teil der Abnahme gelesen); jede andere Antwort ist keine Abnahme.`;
  }
  return `Do you accept the feature package ${featureId} at candidate ${candidate}? ${verifyPassed ? "The candidate Verify has passed for this candidate. " : ""}The performed close counts as the human acceptance of this feature package. ${disposition === "" ? "" : `${disposition} `}Checks still open: ${openChecks.join("; ")}. To accept, answer with one of these forms: ${acceptanceYesAnswersText(form)}; when one of them is the first sentence, your next request may follow it (it is recorded, not read as part of the acceptance); any other answer is not an acceptance.`;
}

export const DECLINE_BEGIN = "<!-- close-decline:begin -->";
export const DECLINE_END = "<!-- close-decline:end -->";
/** Where the decline of this candidate with this answer is recorded: evidence, never one of the places `readAcceptanceRecord` reads. */
export function declineRecordPath({ featureId, candidate, answer }) {
  return `specs/${featureId}/evidence/human-decline-${candidate.slice(0, 12)}-${sha256Hex(Buffer.from(answer, "utf8")).slice(0, 8)}.md`;
}
export function renderDeclineRecord({ candidate, answer, openChecks, declinedAt }) {
  return [DECLINE_BEGIN, "## Human decline of this feature package", "",
    `- Candidate: \`${candidate}\``, `- Declined at: ${declinedAt}`, `- Answer (literal): ${JSON.stringify(answer)}`, "- Open checks:", ...openChecks.map((check) => `  - ${check}`),
    "- Record type: an attribution record of the human's answer in the chat. It is not an acceptance and not a signature; the feature returns to a correction round (correction dispatch, Critic delta round, then the close again) without reopening the design.",
    DECLINE_END, ""].join("\n");
}
/** The decline a text carries, or null. */
export function parseDeclineRecord(text) {
  const all = lines(text); const from = all.findIndex((line) => line.trim() === DECLINE_BEGIN); const to = all.findIndex((line, index) => index > from && line.trim() === DECLINE_END);
  if (from < 0 || to < 0) return null;
  const block = all.slice(from, to); let candidate = null; let answer = null;
  for (const line of block) {
    const found = /^- Candidate: `([0-9a-f]{40}|[0-9a-f]{64})`\s*$/u.exec(line); if (found) candidate = found[1];
    const literal = /^- Answer \(literal\): (".*")\s*$/u.exec(line); if (literal) { try { answer = JSON.parse(literal[1]); } catch { answer = null; } }
  }
  return candidate === null || typeof answer !== "string" ? null : { candidate, answer };
}
/** Writes (idempotently: the same candidate and answer keep their first record and time) the decline record. Returns its path and digest. */
export function writeDeclineRecord({ root, featureId, record, now = () => new Date().toISOString() }) {
  const path = declineRecordPath({ featureId, candidate: record.candidate, answer: record.answer }); const file = resolve(root, path);
  let existing = null; try { existing = parseDeclineRecord(readFileSync(file, "utf8")); } catch { existing = null; }
  if (existing === null || existing.candidate !== record.candidate || existing.answer !== record.answer) {
    mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, renderDeclineRecord({ ...record, declinedAt: now() }));
  }
  return { path, sha256: sha256Hex(readFileSync(file)) };
}

/**
 * ADR-0106 stage 1 (slice S2; AC-108; PO decisions 2026-11-20): in signature mode the feature acceptance is a signed proof. The request is built exactly like the SBOM override request
 * (`lib/sbom-override-authority.mjs`): an approval intent of the kind `feature-acceptance` over `po-human-approval.mjs sign-intent --request`, no member of the critical-action kind list.
 * What binds: the feature, the candidate commit and tree (HEAD at the question), the Critic COURSE key (`courseIdentity.courseKey` of `critic-course-admission.mjs`: it is derived from the
 * course genesis and stays the same in every round of the course, so a later delta round on the same commit stays covered; null binds commit and tree only), the exact open checks
 * the human was shown and the optional note of how the feature was really started. The shared intent primitive wants a plan and a specification digest; a close-time acceptance has
 * neither of its own, so both carry the digest of the subject, as the SBOM request does. The Verify result is not part of the proof (E5): the rerun regenerates it.
 */
export const FEATURE_ACCEPTANCE_REQUEST_SCHEMA = "pipeline.feature-acceptance-request.v1";
export const FEATURE_ACCEPTANCE_KIND = "feature-acceptance";
export const FEATURE_ACCEPTANCE_CODES = Object.freeze({ invalid: "ACCEPTANCE-PROOF-INVALID", untrusted: "ACCEPTANCE-PROOF-KEY-UNTRUSTED", noAnchor: "ACCEPTANCE-NO-TRUST-ANCHOR", unreadable: "ACCEPTANCE-PROOF-UNREADABLE" });
const OID = /^[a-f0-9]{40,64}$/u;
const SHA = /^[a-f0-9]{64}$/u;
const REQUEST_KEYS = ["schema", "intentSha256", "approvalIntent", "featureId", "criticCourseKey", "openChecks", "startedNote", "candidate"];
// C68 D1: a request whose Critic assurance is reduced carries ONE more key, the disposition; a request without it keeps exactly the keys and digest older plugins wrote.
const REQUEST_KEYS_WITH_DISPOSITION = [...REQUEST_KEYS, "criticDisposition"];
const exact = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const validCandidate = (candidate) => exact(candidate, ["commit", "tree"]) && OID.test(candidate.commit) && OID.test(candidate.tree) && candidate.commit !== candidate.tree;
const validOpenChecks = (checks) => Array.isArray(checks) && checks.length >= 1 && checks.length <= 9 && checks.every((check) => typeof check === "string" && check !== "" && check.length <= 200 && check === check.replace(/\s+/gu, " ").trim());
// At most 500 characters, one line, no control character, no path (the repository carries no machine path): the note is shown to the signer and kept in the record.
const PATH_IN_NOTE = /(?:^|[\s"'(=])(?:\/[^\s/]+\/|~\/|[A-Za-z]:[\\/]|\\\\)/u;
const validNote = (note) => note === null || (typeof note === "string" && note !== "" && note.length <= 500 && note === note.trim() && !/[\u0000-\u001f\u007f]/u.test(note) && !PATH_IN_NOTE.test(note));
export const isValidAcceptanceNote = validNote;
const validCourseKey = (key) => key === null || (typeof key === "string" && SHA.test(key));
const subjectSha256Of = (subject) => createHash("sha256").update(canonical({ schema: FEATURE_ACCEPTANCE_REQUEST_SCHEMA, ...subject })).digest("hex");

/** The request the human signs; null when its inputs are not a feature id, a candidate, a Critic course key (or null), a list of open checks and (optionally) a safe note. */
export function createFeatureAcceptanceRequest({ featureId, candidate, criticCourseKey, openChecks, startedNote = null, criticDisposition = null } = {}) {
  const note = startedNote ?? null;
  const disposition = criticDisposition ?? null;
  if (typeof featureId !== "string" || !FEATURE.test(featureId) || !validCandidate(candidate) || !validCourseKey(criticCourseKey) || !validOpenChecks(openChecks) || !validNote(note)) return null;
  if (disposition !== null && !isCriticDisposition(disposition)) return null;
  const subjectSha256 = subjectSha256Of({ featureId, criticCourseKey, openChecks, startedNote: note, ...(disposition === null ? {} : { criticDisposition: orderedCriticDisposition(disposition) }) });
  const approvalIntent = createPoApprovalIntent({ kind: FEATURE_ACCEPTANCE_KIND, featureId, planSha256: subjectSha256, specSha256: subjectSha256, candidate: { commit: candidate.commit, tree: candidate.tree }, policyRevision: "feature-acceptance-1", subjectSha256, decision: "accept-feature" });
  return { schema: FEATURE_ACCEPTANCE_REQUEST_SCHEMA, intentSha256: approvalIntent.sha256, approvalIntent, featureId, criticCourseKey, openChecks: [...openChecks], startedNote: note, candidate: { commit: candidate.commit, tree: candidate.tree }, ...(disposition === null ? {} : { criticDisposition: orderedCriticDisposition(disposition) }) };
}

// C75 AB (V2): the card line that says who decides the dismissed findings listed among the open checks: the agent only proposed them (derived from the signed open checks alone, so no request digest changes).
const DISMISSAL_DECISION_LINE = Object.freeze({ en: "signing decides the dismissed security findings listed above: the agent only proposed them", de: "Mit der Signatur entscheiden Sie über die oben genannten zurückgestellten Sicherheitsbefunde: der Agent hat sie nur vorgeschlagen" });
/** What the signer is shown, derived from the request alone and only when it re-derives to the digest being signed; null otherwise (the signature then refuses). */
export function describeFeatureAcceptanceRequest(record, intentSha256, language = "en") {
  if (!(exact(record, REQUEST_KEYS) || exact(record, REQUEST_KEYS_WITH_DISPOSITION)) || record.schema !== FEATURE_ACCEPTANCE_REQUEST_SCHEMA || record.intentSha256 !== intentSha256) return null;
  const rebuilt = createFeatureAcceptanceRequest({ featureId: record.featureId, candidate: record.candidate, criticCourseKey: record.criticCourseKey, openChecks: record.openChecks, startedNote: record.startedNote, criticDisposition: record.criticDisposition });
  if (rebuilt === null || canonical(rebuilt) !== canonical(record)) return null;
  const de = /^de(?:[-_]|$)/iu.test(String(language ?? ""));
  const t = (english, german) => (de ? german : english);
  return {
    resolved: true,
    lines: [
      t("action: accept this feature package as the product owner (product acceptance at a feature close)", "Aktion: dieses Feature-Paket als Product Owner abnehmen (Produktabnahme beim Feature-Abschluss)"),
      `${t("feature", "Feature")}: ${record.featureId}`,
      `${t("candidate commit", "Kandidat Commit")}: ${record.candidate.commit}`,
      `${t("candidate tree", "Kandidat Tree")}: ${record.candidate.tree}`,
      record.criticCourseKey === null
        ? t("Critic course: not bound (no Critic course key was available at the close)", "Critic-Verlauf: nicht gebunden (beim Abschluss lag kein Critic-Verlaufsschlüssel vor)")
        : `${t("Critic course", "Critic-Verlauf")}: ${record.criticCourseKey}`,
      ...criticDispositionLines(record.criticDisposition, de ? "de" : "en"),
      t("the close ran the candidate Verify before asking and it passed (a statement of the close; the proof does not bind the Verify result)", "der Abschluss hat den Kandidaten-Verify vor der Frage ausgeführt und er war grün (Aussage des Abschlusses; der Nachweis bindet das Verify-Ergebnis nicht)"),
      ...record.openChecks.map((check) => `${t("open check", "offene Prüfung")}: ${check}`),
      ...(record.openChecks.some((check) => check.startsWith(TRIAGE_DISMISSAL_PREFIX)) ? [de ? DISMISSAL_DECISION_LINE.de : DISMISSAL_DECISION_LINE.en] : []),
      record.startedNote === null
        ? t("how it was really started: no note was given", "wie es wirklich gestartet wurde: keine Notiz angegeben")
        : `${t("how it was really started (the agent's note)", "wie es wirklich gestartet wurde (Notiz des Agenten)")}: ${record.startedNote}`,
      t("this accepts ONLY this feature at this candidate; the open checks above stay open; it approves no push, publication or release", "dies nimmt NUR dieses Feature bei diesem Kandidaten ab; die offenen Prüfungen oben bleiben offen; es gibt keinen Push, keine Veröffentlichung und kein Release frei"),
    ],
  };
}

/**
 * Verifies a detached proof for exactly this feature, candidate, Critic course, open checks and note. `trustAnchors` comes from the project's configured policy, never from the proof.
 * Returns { verified: true, request, authority } with the record fields the close keeps, or { verified: false, code }.
 */
export function verifyFeatureAcceptanceProof({ featureId, candidate, criticCourseKey, openChecks, startedNote, proof, trustAnchors, criticDisposition = null } = {}) {
  const request = createFeatureAcceptanceRequest({ featureId, candidate, criticCourseKey, openChecks, startedNote, criticDisposition });
  if (request === null || !exact(proof, ["schema", "intentSha256", "keyReference", "publicKey", "signatureBase64"])) return { verified: false, code: FEATURE_ACCEPTANCE_CODES.invalid };
  if (!Array.isArray(trustAnchors) || trustAnchors.length === 0) return { verified: false, code: FEATURE_ACCEPTANCE_CODES.noAnchor };
  const anchor = trustAnchors.find((entry) => entry?.keyReference === proof.keyReference);
  if (anchor === undefined) return { verified: false, code: FEATURE_ACCEPTANCE_CODES.untrusted };
  const checked = verifyPoApprovalProof({ intent: request.approvalIntent, trustPolicy: anchor, proof });
  if (checked.verified !== true) return { verified: false, code: FEATURE_ACCEPTANCE_CODES.invalid };
  return { verified: true, request, authority: { kind: "po-signature", keyReference: proof.keyReference, intentSha256: request.intentSha256, proofSha256: checked.proofSha256, candidateCommit: request.candidate.commit } };
}

/**
 * C70 Z (T1 S3; ADR-0056 addendum 2026-11-28): the MERGED acceptance-and-push request. At the acceptance stop of a close whose push target is settled, the PO signs ONE critical-action `push` intent over the
 * accepted candidate A: a product acceptance first, which also carries the close's own delivery push. The subject is v2 -- `{ sourceCommit: A, remote, destination, threatModel, acceptance, followUp }` -- exactly what
 * `authorizeRecordedPush` rebuilds from the approval record (lib/critical-action-authorization.mjs). Every item the signer is shown lives in that subject or in the request itself, and the card is produced from the
 * request alone (`describeMergedAcceptanceRequest`). The signed expiry (12 hours) bounds the PUSH only: the acceptance is verified without it (`verifyMergedAcceptanceProof`), so a close that runs on past the window keeps
 * its acceptance. A signature cannot prove that the PO tested the result (ADR-0106); the card makes the test list unavoidable to see and its purpose line says what signing means.
 */
export const MERGED_ACCEPTANCE_REQUEST_SCHEMA = "pipeline.feature-acceptance-push-request.v1";
export const MERGED_ACCEPTANCE_PURPOSE = Object.freeze({ en: "Signing means: I tested this result and accept it, and it may be pushed.", de: "Mit der Signatur erkläre ich: Ich habe dieses Ergebnis getestet und nehme es ab, und es darf gepusht werden." });
export const MERGED_FOLLOW_UP_RULE = "close-own-paths.v1";
export const MERGED_EXPIRY_MS = 12 * 3_600_000;
export const MAX_CRITERION_TEXT_CHARS = 600;
export function boundedCriterionText(raw, fallback = "") {
  const normalized = String(raw ?? "").replace(/\s+/gu, " ").trim();
  if (normalized === "") return fallback;
  if (normalized.length <= MAX_CRITERION_TEXT_CHARS) return normalized;
  const maxBody = MAX_CRITERION_TEXT_CHARS - 1;
  const slice = normalized.slice(0, maxBody);
  if (/\s/u.test(normalized[maxBody])) return `${slice.replace(/\s+$/u, "")}…`;
  const lastSpace = slice.lastIndexOf(" ");
  return `${(lastSpace > 0 ? slice.slice(0, lastSpace).replace(/\s+$/u, "") : slice)}…`;
}
const MERGED_KEYS = ["schema", "intentSha256", "approvalIntent", "candidate", "action", "subject", "language"];
const REMOTE_NAME = /^[A-Za-z0-9._][A-Za-z0-9._-]{0,79}$/u; // never a leading dash: a remote name is an argument of `git push`
const DESTINATION_REF = /^refs\/heads\/[A-Za-z0-9._/-]{1,200}$/u;
const REPO_PATH = /^[A-Za-z0-9._/-]{1,200}$/u;
const CRITERION_ID = /^AC-[A-Za-z0-9-]{1,60}$/u;
const oneLine = (value, max) => typeof value === "string" && value !== "" && value.length <= max && value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value);
const isoInstant = (value) => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const repoPath = (value) => typeof value === "string" && REPO_PATH.test(value) && !value.split("/").some((part) => part === "" || part === "." || part === "..");
const boundDigest = (value) => exact(value, ["path", "sha256"]) && repoPath(value.path) && SHA.test(value.sha256);
function builtAcceptance(featureId, language, input) {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return null;
  const { openChecks, startedNote = null, verified, criteria, start, criticDisposition = null } = input;
  if (!validOpenChecks(openChecks) || !validNote(startedNote) || !oneLine(verified, 240) || !boundDigest(start)) return null;
  if (!exact(criteria, ["specSha256", "ids", "rows"]) || !SHA.test(criteria.specSha256) || !Array.isArray(criteria.ids) || criteria.ids.length < 1 || criteria.ids.length > 30
    || new Set(criteria.ids).size !== criteria.ids.length || !criteria.ids.every((id) => typeof id === "string" && CRITERION_ID.test(id))
    || !Array.isArray(criteria.rows) || criteria.rows.length !== criteria.ids.length || !criteria.rows.every((row, index) => exact(row, ["id", "text"]) && row.id === criteria.ids[index] && oneLine(row.text, MAX_CRITERION_TEXT_CHARS))) return null;
  if (criticDisposition !== null && !isCriticDisposition(criticDisposition)) return null;
  // The language of the card is signed with it: a request whose display language was switched after it was written no longer re-derives.
  return { featureId, language, openChecks: [...openChecks], startedNote, verified, criteria: { specSha256: criteria.specSha256, ids: [...criteria.ids], rows: criteria.rows.map((row) => ({ id: row.id, text: row.text })) }, start: { path: start.path, sha256: start.sha256 },
    ...(criticDisposition === null ? {} : { criticDisposition: orderedCriticDisposition(criticDisposition) }) };
}

/** The request the PO signs at the acceptance stop; null unless every input is complete and closed. `planSha256` and `specSha256` are the closed-feature projection at A (the plan and its sibling spec.md read from A's tree). */
export function createMergedAcceptanceRequest(input = {}) {
  try {
    const { featureId, candidate, planSha256, specSha256, remote, destination, threatModel, expiresAt, language, acceptance } = input ?? {};
    if (typeof featureId !== "string" || !FEATURE.test(featureId) || !validCandidate(candidate) || !SHA.test(planSha256 ?? "") || !SHA.test(specSha256 ?? "") || typeof remote !== "string" || !REMOTE_NAME.test(remote)
      || typeof destination !== "string" || !DESTINATION_REF.test(destination) || !boundDigest(threatModel) || !isoInstant(expiresAt) || !Object.hasOwn(MERGED_ACCEPTANCE_PURPOSE, language)) return null;
    const accepted = builtAcceptance(featureId, language, acceptance);
    if (accepted === null) return null;
    const bound = { commit: candidate.commit, tree: candidate.tree };
    const subject = { sourceCommit: bound.commit, remote, destination, threatModel: { path: threatModel.path, sha256: threatModel.sha256 }, acceptance: accepted, followUp: { rule: MERGED_FOLLOW_UP_RULE, featureId, maxCommits: 3 } };
    const action = { kind: "push", subjectSha256: criticalActionSubjectSha256({ kind: "push", candidate: bound, subject }), expiresAt };
    const approvalIntent = createPoApprovalIntent({ kind: "critical-action", featureId, planSha256, specSha256, candidate: bound, policyRevision: "critical-human-proof-v1", subjectSha256: criticalActionSha256(action), decision: "approved" });
    return { schema: MERGED_ACCEPTANCE_REQUEST_SCHEMA, intentSha256: approvalIntent.sha256, approvalIntent, candidate: bound, action, subject, language };
  } catch { return null; }
}

/** What the signer is shown, derived from the request alone and only when it re-derives byte for byte to the digest being signed; null otherwise (the signature then refuses). The purpose line comes first. */
export function describeMergedAcceptanceRequest(record, intentSha256) {
  if (!exact(record, MERGED_KEYS) || record.schema !== MERGED_ACCEPTANCE_REQUEST_SCHEMA || record.intentSha256 !== intentSha256 || record.subject === null || typeof record.subject !== "object" || record.subject.acceptance === null || typeof record.subject.acceptance !== "object") return null;
  const { featureId, ...rest } = record.subject.acceptance;
  const rebuilt = createMergedAcceptanceRequest({ featureId, candidate: record.candidate, planSha256: record.approvalIntent?.value?.planSha256, specSha256: record.approvalIntent?.value?.specSha256, remote: record.subject.remote, destination: record.subject.destination,
    threatModel: record.subject.threatModel, expiresAt: record.action?.expiresAt, language: record.language, acceptance: rest });
  if (rebuilt === null || canonical(rebuilt) !== canonical(record)) return null;
  const de = record.language === "de"; const a = record.subject.acceptance; const t = (english, german) => (de ? german : english);
  const lines = [
    MERGED_ACCEPTANCE_PURPOSE[record.language],
    t("This is a product acceptance first. You accept this result as the product owner; the same signature also allows the close's own delivery commits to be pushed to the target below.", "Das ist zuerst eine Produktabnahme: Sie nehmen dieses Ergebnis als Product Owner ab; dieselbe Signatur erlaubt außerdem, die eigenen Abschluss-Commits an das unten genannte Ziel zu pushen."),
    `${t("feature", "Feature")}: ${a.featureId}`, `${t("candidate commit", "Kandidat Commit")}: ${record.candidate.commit}`, `${t("candidate tree", "Kandidat Tree")}: ${record.candidate.tree}`,
    t(`what to test - how to start: ${a.start.path} (sha256 ${a.start.sha256}) at this candidate`, `Was zu testen ist - so starten Sie: ${a.start.path} (sha256 ${a.start.sha256}) bei diesem Kandidaten`),
    a.startedNote === null ? t("how it was really started: no note was given (the agent's statement)", "wie es wirklich gestartet wurde: keine Notiz (Aussage des Agenten)")
      : t(`how it was really started (the agent's statement, not verified): ${a.startedNote}`, `wie es wirklich gestartet wurde (Aussage des Agenten, nicht geprüft): ${a.startedNote}`),
    t(`what to test - acceptance criteria (spec sha256 ${a.criteria.specSha256}):`, `Was zu testen ist - Abnahmekriterien (Spec sha256 ${a.criteria.specSha256}):`), ...a.criteria.rows.map((row) => `  ${row.id}: ${row.text}`),
    ...a.openChecks.map((check) => t(`what to test - open check: ${check}`, `Was zu testen ist - offene Prüfung: ${check}`)),
    ...(a.openChecks.some((check) => check.startsWith(TRIAGE_DISMISSAL_PREFIX)) ? [t(DISMISSAL_DECISION_LINE.en, DISMISSAL_DECISION_LINE.de)] : []),
    ...criticDispositionLines(a.criticDisposition, record.language),
    t(`the candidate Verify (a statement of the close; the proof does not bind the Verify result): ${a.verified}`, `Kandidaten-Verify (Aussage des Abschlusses; der Nachweis bindet das Verify-Ergebnis nicht): ${a.verified}`),
    t(`push target: remote ${record.subject.remote}, destination ${record.subject.destination}; threat model ${record.subject.threatModel.path} (sha256 ${record.subject.threatModel.sha256})`, `Push-Ziel: Remote ${record.subject.remote}, Ziel ${record.subject.destination}; Threat-Model ${record.subject.threatModel.path} (sha256 ${record.subject.threatModel.sha256})`),
    t(`the push permission is valid until: ${record.action.expiresAt}`, `Die Push-Freigabe gilt bis: ${record.action.expiresAt}`),
    t(`follow-up rule ${MERGED_FOLLOW_UP_RULE}: only the close's own commits of ${a.featureId} (at most ${record.subject.followUp.maxCommits}) may follow the accepted candidate; anything else needs its own approval`, `Folgeregel ${MERGED_FOLLOW_UP_RULE}: nur die eigenen Abschluss-Commits von ${a.featureId} (höchstens ${record.subject.followUp.maxCommits}) dürfen dem abgenommenen Kandidaten folgen; alles andere braucht eine eigene Freigabe`),
  ];
  return { resolved: true, lines, displayLimit: Math.min(60, Math.max(15, lines.length)) };
}

/** Verifies the detached proof of a merged request against the project's trust anchors. The push expiry is NOT part of the acceptance: it is checked where the push is approved (`verifyMergedPushRequest`). */
export function verifyMergedAcceptanceProof({ request, proof, trustAnchors } = {}) {
  if (describeMergedAcceptanceRequest(request, request?.intentSha256) === null || !exact(proof, ["schema", "intentSha256", "keyReference", "publicKey", "signatureBase64"])) return { verified: false, code: FEATURE_ACCEPTANCE_CODES.invalid };
  if (!Array.isArray(trustAnchors) || trustAnchors.length === 0) return { verified: false, code: FEATURE_ACCEPTANCE_CODES.noAnchor };
  const anchor = trustAnchors.find((entry) => entry?.keyReference === proof.keyReference);
  if (anchor === undefined) return { verified: false, code: FEATURE_ACCEPTANCE_CODES.untrusted };
  const checked = verifyPoApprovalProof({ intent: request.approvalIntent, trustPolicy: anchor, proof });
  if (checked.verified !== true) return { verified: false, code: FEATURE_ACCEPTANCE_CODES.invalid };
  return { verified: true, request, authority: { kind: "po-signature", keyReference: proof.keyReference, intentSha256: request.intentSha256, proofSha256: checked.proofSha256, candidateCommit: request.candidate.commit },
    criticalProof: { proofSha256: checked.proofSha256, intentSha256: request.approvalIntent.sha256, action: request.action, proof } };
}

/**
 * `approve-push --merged-feature <id>` (pipeline-state): the signed merged request and proof the close committed to the feature's evidence (read at HEAD, not from the work tree) become the push approval fields.
 * Returns `{ ok: true, forCommit: A, deliveryTip: HEAD, acceptance, followUp, criticalProof }` or `{ ok: false, code }`. Refuses: unreadable evidence, a proof that does not verify, another remote or destination, other threat-model
 * bytes than the signed ones, a signed expiry that has passed, a candidate tree that is not A's, and an A that is not an ancestor of HEAD. `git` is injectable (args) => { status, stdout }.
 */
export function verifyMergedPushRequest({ root, featureId, headCommit, remote, destination, threatModel, trustAnchors, now, authorityOf = null, git = (args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8", timeout: 5000 }) } = {}) {
  const show = (name) => { try { const out = git(["show", `${headCommit}:specs/${featureId}/evidence/${name}`]); return out?.status === 0 ? JSON.parse(String(out.stdout)) : null; } catch { return null; } };
  const request = typeof featureId === "string" && FEATURE.test(featureId) && OID.test(headCommit ?? "") ? show("acceptance-signature-request.json") : null; const proof = request === null ? null : show("acceptance-signature-proof.json");
  if (request?.schema !== MERGED_ACCEPTANCE_REQUEST_SCHEMA || proof === null || request.subject?.acceptance?.featureId !== featureId) return { ok: false, code: "MERGED-PUSH-REQUEST-UNREADABLE" };
  const verified = verifyMergedAcceptanceProof({ request, proof, trustAnchors });
  if (verified.verified !== true) return { ok: false, code: verified.code };
  const { subject, candidate, action } = request;
  if (subject.remote !== remote || subject.destination !== destination) return { ok: false, code: "MERGED-PUSH-BINDING-MISMATCH" };
  if (threatModel?.path !== subject.threatModel.path || threatModel?.sha256 !== subject.threatModel.sha256) return { ok: false, code: "MERGED-PUSH-THREAT-MODEL" };
  if (!(Date.parse(action.expiresAt) >= Date.parse(now))) return { ok: false, code: "MERGED-PUSH-EXPIRED" };
  const tree = git(["rev-parse", "--verify", "--quiet", `${candidate.commit}^{tree}`]);
  if (tree?.status !== 0 || String(tree.stdout).trim() !== candidate.tree) return { ok: false, code: "MERGED-PUSH-CANDIDATE-MISMATCH" };
  if (git(["merge-base", "--is-ancestor", candidate.commit, headCommit])?.status !== 0) return { ok: false, code: "MERGED-PUSH-CANDIDATE-NOT-ANCESTOR" };
  // The intent must be the one the push readers rebuild: the closed-feature projection (feature id, plan and spec digests read at A) of `authorityOf`; the caller that holds the State passes it.
  if (authorityOf !== null) { const authority = authorityOf({ commit: candidate.commit, tree: candidate.tree }); const signed = request.approvalIntent.value; if (authority?.featureId !== signed.featureId || authority?.planSha256 !== signed.planSha256 || authority?.specSha256 !== signed.specSha256) return { ok: false, code: "CRITICAL-PROOF-AUTHORITY" }; }
  return { ok: true, forCommit: candidate.commit, deliveryTip: headCommit, acceptance: subject.acceptance, followUp: subject.followUp, criticalProof: verified.criticalProof };
}

// The signed basis of a record (its shape, the Record type lines and the parser live in close-acceptance-record-read.mjs).
const KEY_REFERENCE = /^[^\s(),\u0000-\u001f\u007f]{1,80}$/u;
// `basis` is the word parseAcceptanceRecord returns ("attribution" renders as a chat record, so a parsed chat record written back stays byte-identical); "signature" needs the `authority`
// verifyFeatureAcceptanceProof returns (key reference, intent digest, proof digest).
function basisLineOf(basis, authority) {
  if (basis === undefined || basis === null || basis === "attribution") return null;
  if (basis !== "signature" || authority === null || typeof authority !== "object" || typeof authority.keyReference !== "string" || !KEY_REFERENCE.test(authority.keyReference) || !SHA.test(authority.intentSha256 ?? "") || !SHA.test(authority.proofSha256 ?? "")) {
    throw new TypeError('the acceptance record basis is "attribution" or "signature" with an authority of a key reference without spaces, parentheses or commas, an intent digest and a proof digest');
  }
  return `- Basis: signature (key ${authority.keyReference}, intent ${authority.intentSha256.slice(0, 16)}, proof ${authority.proofSha256.slice(0, 16)})`;
}
export function acceptanceClosureClassification({ openChecks = [], acceptedOpenChecks = [], resolvedBacklogItems = [] } = {}) {
  const normalizedAccepted = normalizeAcceptedOpenChecks(acceptedOpenChecks);
  const resolvedIds = new Set();
  for (const item of (Array.isArray(resolvedBacklogItems) ? resolvedBacklogItems : [])) {
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (trimmed !== "") resolvedIds.add(trimmed);
      continue;
    }
    if (item && typeof item === "object") {
      const status = item.status === undefined || item.status === null ? "done" : String(item.status).trim().toLowerCase();
      if (!["done", "closed", "resolved"].includes(status)) continue;
      for (const candidateId of [item.checkId, item.openCheckId, item.id]) {
        if (typeof candidateId === "string" && candidateId.trim() !== "") resolvedIds.add(candidateId.trim());
      }
    }
  }
  const openManualChecks = [];
  const resolvedManualChecks = [];
  const coveredDescriptions = new Set();
  for (const entry of normalizedAccepted) {
    coveredDescriptions.add(entry.description);
    coveredDescriptions.add(entry.id);
    if (resolvedIds.has(entry.id)) resolvedManualChecks.push({ ...entry, status: "resolved" });
    else openManualChecks.push(entry);
  }
  for (const raw of (Array.isArray(openChecks) ? openChecks : [])) {
    const check = typeof raw === "string" ? raw.trim() : "";
    if (check === "" || check === STANDING_OPEN_CHECK || check === STANDING_OPEN_CHECK_DE || coveredDescriptions.has(check)) continue;
    if (resolvedIds.has(check)) resolvedManualChecks.push({ id: check, description: check, informationalOnly: true, releaseBlocking: false, status: "resolved" });
    else openManualChecks.push({ id: check, description: check, owner: "", targetDate: "", informationalOnly: true, releaseBlocking: false });
  }
  return {
    technicalClose: "complete",
    functionalAcceptance: openManualChecks.length > 0 ? "pending-manual-checks" : "complete",
    openManualChecks,
    resolvedManualChecks,
  };
}

export function renderAcceptanceSection({ candidate, answer, openChecks, basis, authority, criticDisposition = null, verifiedScope = null, acceptedOpenChecks = null, resolvedBacklogItems = null, poTestNote = null, poTestNoteRecordedAt = null }) {
  const basisLine = basisLineOf(basis, authority);
  if (criticDisposition !== null && !isCriticDisposition(criticDisposition)) throw new TypeError("the acceptance record names a Critic disposition only in its closed shape");
  const normalizedPoNote = poTestNote ?? null;
  if (normalizedPoNote !== null && !validNote(normalizedPoNote)) throw new TypeError("the PO test note must be one line of at most 500 characters, without a control character, leading or trailing space or a path");
  const poTestNoteLines = normalizedPoNote === null ? [] : [`**PO manual test confirmation (confirmed-by-po-in-chat):** ${normalizedPoNote} (${typeof poTestNoteRecordedAt === "string" && poTestNoteRecordedAt !== "" ? poTestNoteRecordedAt : new Date().toISOString()})`];
  const closureLines = acceptedOpenChecks !== null || resolvedBacklogItems !== null
    ? (() => {
        const closure = acceptanceClosureClassification({ openChecks, acceptedOpenChecks: acceptedOpenChecks ?? [], resolvedBacklogItems: resolvedBacklogItems ?? [] });
        return [`- Closure status: technical-close=${closure.technicalClose}; functional-acceptance=${closure.functionalAcceptance}`];
      })()
    : [];
  return [ACCEPTANCE_BEGIN, "## Human acceptance of this feature package", "",
    `- Candidate: \`${candidate}\``, `- Answer (literal): ${JSON.stringify(answer)}`, ...(basisLine === null ? [] : [basisLine]),
    ...(criticDisposition === null ? [] : [`- Critic disposition: ${JSON.stringify(orderedCriticDisposition(criticDisposition))}`]), "- Open checks:", ...openChecks.map((check) => `  - ${check}`),
    ...renderStructuredAcceptanceLines({ verifiedScope, acceptedOpenChecks }),
    ...closureLines,
    ...poTestNoteLines,
    basisLine === null ? CHAT_RECORD_TYPE : SIGNED_RECORD_TYPE,
    ACCEPTANCE_END].join("\n");
}

/**
 * C68 D1: the Critic disposition the recorded acceptance of `featureId` names, and how it is vouched for, or null when there is no usable acceptance. A signed record counts only through its own
 * evidence: the request and the proof kept in the feature's evidence folder must verify against the project's trust anchors, and the request is what names the disposition (`{ disposition, source: "signature" }`;
 * disposition null when the signed request names none). An attribution record counts only in a project whose approval mode is chat (`{ disposition, source: "attribution" }`): in a signature project a record
 * without a verified signature is never an acceptance, whatever it says.
 */
export function acceptedCriticDisposition({ root, featureId, readApprovalMode = (dir) => readHumanApprovalMode(dir, { legacyKind: "push" }) } = {}) {
  const record = readAcceptanceRecord(root, featureId);
  if (record === null) return null;
  if (record.basis === "signature") {
    if (record.signature === null) return null;
    const read = (name) => { try { return JSON.parse(readFileSync(resolve(root, `specs/${featureId}/evidence/${name}`), "utf8")); } catch { return null; } };
    const request = read("acceptance-signature-request.json"); const proof = read("acceptance-signature-proof.json");
    if (request === null || proof === null || request.candidate === undefined) return null;
    const policy = readCriticalHumanProofPolicy(root);
    const trustAnchors = policy?.ok === true ? (policy.trustAnchors ?? (policy.trustAnchor ? [policy.trustAnchor] : [])) : [];
    // C70 Z: a merged acceptance-and-push request is verified by its own reader (no push expiry: the acceptance stands after the window).
    if (request.schema === MERGED_ACCEPTANCE_REQUEST_SCHEMA) {
      const merged = verifyMergedAcceptanceProof({ request, proof, trustAnchors });
      return merged.verified !== true || record.signature.intent !== merged.authority.intentSha256.slice(0, 16) || record.candidate !== request.candidate.commit ? null : { disposition: request.subject.acceptance.criticDisposition ?? null, source: "signature" };
    }
    const verified = verifyFeatureAcceptanceProof({ featureId, candidate: request.candidate, criticCourseKey: request.criticCourseKey, openChecks: request.openChecks, startedNote: request.startedNote, criticDisposition: request.criticDisposition ?? null, proof, trustAnchors });
    if (verified.verified !== true || canonical(verified.request) !== canonical(request) || record.signature.intent !== verified.authority.intentSha256.slice(0, 16) || record.candidate !== request.candidate.commit) return null;
    return { disposition: verified.request.criticDisposition ?? null, source: "signature" };
  }
  let mode = null;
  try { mode = readApprovalMode(root)?.mode ?? null; } catch { mode = null; }
  return mode === "chat" ? { disposition: record.criticDisposition ?? null, source: "attribution" } : null;
}

/** The text with the managed section replaced (or appended), in the line ending the text already uses; a missing text becomes a small document. */
export function applyAcceptanceSection(existing, section) {
  const eol = typeof existing === "string" && existing.includes("\r\n") ? "\r\n" : "\n"; const block = section.split("\n").join(eol);
  if (typeof existing !== "string") return `# Human acceptance${eol}${eol}${block}${eol}`;
  const all = existing.split(eol); const from = all.findIndex((line) => line.trim() === ACCEPTANCE_BEGIN); const to = all.findIndex((line, index) => index > from && line.trim() === ACCEPTANCE_END);
  if (from >= 0 && to >= 0) return [...all.slice(0, from), ...block.split(eol), ...all.slice(to + 1)].join(eol);
  return `${existing.replace(/\s+$/u, "")}${eol}${eol}${block}${eol}`;
}

/** Where the record belongs: the registered acceptance.md, unless the approval binds it (authority), then the evidence file. `entry` is the package entry to keep honest, else null. */
export function acceptanceTarget(root, featureId) {
  const manifestPath = `specs/${featureId}/lifecycle.json`; let entry = null;
  try { entry = JSON.parse(readFileSync(resolve(root, manifestPath), "utf8")).artifacts.find((item) => item?.class === "acceptance") ?? null; } catch { entry = null; }
  const safe = typeof entry?.path === "string" && entry.path.startsWith(`specs/${featureId}/`) && !entry.path.split("/").includes("..") && !entry.path.includes("\\");
  if (entry !== null && entry.authority === true) return { path: fallbackPath(featureId), manifestPath, entry: null };
  return { path: safe ? entry.path : `specs/${featureId}/acceptance.md`, manifestPath, entry: safe ? entry : null };
}

/** The recorded acceptance of the feature (either place), or null. */
export function readAcceptanceRecord(root, featureId) {
  for (const path of [acceptanceTarget(root, featureId).path, `specs/${featureId}/acceptance.md`, fallbackPath(featureId)]) {
    try { const record = parseAcceptanceRecord(readFileSync(resolve(root, path), "utf8")); if (record !== null) return { ...record, path }; } catch { /* next place */ }
  }
  return null;
}

/**
 * C28 (AC-108, Codex run): ONE status vocabulary, four facts shown apart where the State inspector and the close print status. After a design reopen the package's lifecycle record
 * still said `completed` next to State design/draft, and reports mixed 'package registered', 'implementation delivered', 'technically qualified' and 'human-accepted'.
 * Every projection derives from this one function, so a reopen (phase design) or a declined acceptance (the bound Result retired: `resultBound` false) moves all of them together:
 * a reopened or declined feature is never delivered, qualified or human-accepted. `packageState` is what the package's lifecycle record says (null: none).
 * `headCandidate` is the commit an acceptance must name: null skips the comparison (a closed feature: the acceptance names the candidate it was given for); the empty string
 * (HEAD unreadable) can never match, so an acceptance that cannot be shown to name this candidate is not reported as one. `resultBound` null: no Continuity binding to read.
 */
export function featureStatusVocabulary({ packageState = null, phase = null, resultBound = null, closed = false, acceptedCandidate = null, headCandidate = null } = {}) {
  const registered = typeof packageState === "string" && packageState !== "";
  const delivered = registered && (closed === true || phase !== "design") && ["verifying", "completed"].includes(packageState) && resultBound !== false;
  const qualified = delivered && packageState === "completed";
  const accepted = qualified && typeof acceptedCandidate === "string" && (headCandidate === null || acceptedCandidate === headCandidate);
  const recordLag = packageState === "completed" && !delivered
    ? { packageState, reason: `the package's lifecycle record still says completed, but the feature is ${phase === "design" ? "back in design (reopened)" : resultBound === false ? "back in a correction round (the acceptance was declined and the Result retired)" : "not delivered"}; read the four statuses, not the record` }
    : null;
  const yn = (value) => (value ? "yes" : "no");
  return { schema: "pipeline.feature-status.v1",
    packageRegistered: { reached: registered, state: registered ? packageState : null },
    implementationDelivered: { reached: delivered },
    technicallyQualified: { reached: qualified },
    humanAccepted: { reached: accepted, candidate: accepted ? acceptedCandidate : null },
    recordLag,
    summary: `package registered: ${registered ? packageState : "no"}; implementation delivered: ${yn(delivered)}; technically qualified: ${yn(qualified)}; human-accepted: ${yn(accepted)}` };
}

/** Writes (idempotently) the record and, for a registered non-authority entry, rebinds its digest with the package's amendment record. Returns the paths written. */
export function writeAcceptanceRecord({ root, featureId, record, now = () => new Date().toISOString() }) {
  const target = acceptanceTarget(root, featureId); const file = resolve(root, target.path); const written = [];
  let before = null; try { before = readFileSync(file, "utf8"); } catch { before = null; }
  const existingNote = before === null ? null : parseAcceptanceRecord(before)?.poTestNote;
  const noteRecord = record?.poTestNote === undefined || record?.poTestNote === null ? record : { ...record, poTestNoteRecordedAt: record.poTestNoteRecordedAt ?? (existingNote?.note === record.poTestNote ? existingNote.recordedAt : now()) };
  const text = applyAcceptanceSection(before, renderAcceptanceSection(noteRecord));
  if (text !== before) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); written.push(target.path); }
  if (target.entry !== null) {
    const manifestFile = resolve(root, target.manifestPath); const manifest = JSON.parse(readFileSync(manifestFile, "utf8")); const index = manifest.artifacts.findIndex((item) => item?.class === "acceptance");
    const digest = sha256Hex(readFileSync(file));
    if (index >= 0 && manifest.artifacts[index].sha256 !== digest) {
      const previous = manifest.artifacts[index].sha256;
      manifest.artifacts[index] = { ...manifest.artifacts[index], sha256: digest, amendment: { at: now(), reason: record.basis !== "signature" ? "close acceptance record: the human's answer was recorded in this acceptance file (attribution record, no signature)" : "close acceptance record: a signed acceptance of the human was recorded in this acceptance file (see its Basis line; the proof is kept in the feature's evidence folder)", previousSha256: previous } };
      writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`); written.push(target.manifestPath);
    }
  }
  return written;
}

/**
 * The technical-close line, read from the recorded close entry of Pipeline State (C22B, CGF-12) instead of stating "done" from memory. This text is committed in
 * the close commit, before the freeze, the final Verify and the cleanup, so it names only what the entry records: when, by whom, the close lifecycle and the
 * phase the State close recorded. An entry that carries none of them is named as such.
 */
function technicalCloseLine(entry) {
  const recorded = typeof entry?.closedAt === "string" && entry.closedAt !== "" ? entry.closedAt : null;
  const lifecycle = typeof entry?.coordinatorClose?.lifecycleId === "string" ? entry.coordinatorClose.lifecycleId : null;
  const phase = typeof entry?.coordinatorClose?.phase === "string" ? entry.coordinatorClose.phase : null;
  const by = typeof entry?.closedBy === "string" && entry.closedBy !== "" ? entry.closedBy : null;
  const tail = "The freeze, the final Verify and the cleanup follow this text in the close and are not claimed here; it says nothing about product acceptance or push.";
  if (recorded === null || lifecycle === null) return `**Technical close:** recorded in Pipeline State, but the entry's close time or close lifecycle is not readable here. ${tail}`;
  return `**Technical close:** recorded in Pipeline State at \`${recorded}\`${by === null ? "" : ` by \`${by}\``}, close lifecycle \`${lifecycle}\`${phase === null ? "" : `, recorded phase \`${phase}\``}. ${tail}`;
}

function latestPublicationReadbackRecord(root) {
  try {
    const common = resolveCriticalApprovalCommonDir(root);
    if (common === null) return null;
    const file = resolve(common, "agent-pipeline", "publication-readback", "records.jsonl");
    let raw; try { raw = readFileSync(file, "utf8"); } catch { return null; }
    let lastDigest = null;
    let latest = null;
    for (const line of raw.split("\n").filter((entry) => entry !== "")) {
      const record = JSON.parse(line);
      if (record?.schema !== "pipeline.publication-readback.v1" || record.previousSha256 !== lastDigest) return null;
      latest = record;
      lastDigest = sha256Hex(line);
    }
    return latest;
  } catch { return null; }
}

function confirmedFeaturePush(root, commits) {
  try {
    if (!(commits instanceof Set) || commits.size === 0) return null;
    const common = resolveCriticalApprovalCommonDir(root);
    if (common !== null) {
      const approvals = readPrivateApprovals(common, "push");
      for (let index = approvals.length - 1; index >= 0; index -= 1) {
        const approval = approvals[index]?.approval;
        if (!approval) continue;
        const matches = (typeof approval.forCommit === "string" && commits.has(approval.forCommit))
          || (typeof approval.deliveryTip === "string" && commits.has(approval.deliveryTip));
        if (!matches) continue;
        if (!/^[A-Za-z0-9._-]{1,64}$/u.test(approval.remote ?? "") || !/^refs\/heads\/[A-Za-z0-9._/-]{1,200}$/u.test(approval.destination ?? "")) continue;
        const commit = isMergedFollowUpRecord(approval) && typeof approval.deliveryTip === "string" && /^[a-f0-9]{40,64}$/u.test(approval.deliveryTip)
          ? approval.deliveryTip
          : approval.forCommit;
        if (typeof commit !== "string" || !/^[a-f0-9]{40,64}$/u.test(commit)) continue;
        const remoteRef = `refs/remotes/${approval.remote}/${approval.destination.slice("refs/heads/".length)}`;
        const hasRef = spawnSync("git", ["-C", root, "rev-parse", "--verify", "--quiet", remoteRef], { encoding: "utf8", timeout: 5000 });
        if (hasRef.status !== 0) continue;
        const contained = spawnSync("git", ["-C", root, "merge-base", "--is-ancestor", commit, remoteRef], { encoding: "utf8", timeout: 5000 });
        if (contained.status === 0) return { remote: approval.remote, destination: approval.destination, commit, remoteRef };
      }
    }
    const rec = latestPublicationReadbackRecord(root);
    if (rec?.status === "confirmed" && REMOTE_NAME.test(rec.remote ?? "") && DESTINATION_REF.test(rec.destination ?? "") && OID.test(rec.head ?? "")) {
      for (const commit of commits) {
        if (spawnSync("git", ["-C", root, "merge-base", "--is-ancestor", commit, rec.head], { encoding: "utf8", timeout: 5000 })?.status === 0) {
          return { remote: rec.remote, destination: rec.destination, commit: rec.head, remoteRef: "publication-readback" };
        }
      }
    }
  } catch { /* best-effort read-only push check */ }
  return null;
}

export function fallbackPublicationPushTarget(root, runGit) {
  try {
    const rec = latestPublicationReadbackRecord(root);
    if (!rec || !REMOTE_NAME.test(rec.remote ?? "") || !DESTINATION_REF.test(rec.destination ?? "")) return null;
    const out = typeof runGit === "function" ? runGit(["remote"]) : spawnSync("git", ["-C", root, "remote"], { encoding: "utf8", timeout: 5000 });
    const remotes = out?.status === 0 ? String(out.stdout ?? "").split(/\r?\n/u).map((s) => s.trim()).filter(Boolean) : [];
    return remotes.includes(rec.remote) ? { remote: rec.remote, destination: rec.destination } : null;
  } catch { return null; }
}

/** The generated closed-state lines of the handover (technical close, product acceptance and push as three different facts), or null when the feature has no readable package. `entry` is the feature's closedFeatures entry. */
export function closedHandoverLines(root, featureId, entry = null) {
  if (!FEATURE.test(featureId ?? "")) return null;
  let candidate = null; try { const value = JSON.parse(readFileSync(resolve(root, `specs/${featureId}/lifecycle.json`), "utf8"))?.candidate?.commit; candidate = typeof value === "string" ? value : null; } catch { candidate = null; }
  const record = readAcceptanceRecord(root, featureId);
  const featureCommits = new Set([candidate, record?.candidate, entry?.forCommit].filter((v) => typeof v === "string" && /^[a-f0-9]{40,64}$/u.test(v)));
  const pushed = confirmedFeaturePush(root, featureCommits);
  const confirmation = pushed === null ? null : (pushed.remoteRef === "publication-readback" ? "confirmed in `publication-readback`" : `confirmed in local remote-tracking ref \`${pushed.remoteRef}\``);
  const pushLine = pushed === null
    ? "**Push:** not done by the close. Publication and push are separate human-gated steps. This sentence is written before any push and is not updated by one: what a remote holds is read with `<plugin-root>/scripts/publication-readback.mjs inspect --root <repo>`."
    : `**Push:** recorded for \`${pushed.remote}\` \`${pushed.destination}\` at commit \`${pushed.commit}\` (${confirmation}). What a remote holds is read with \`<plugin-root>/scripts/publication-readback.mjs inspect --root <repo>\`.`;
  return [`Feature \`${featureId}\` is closed locally; its verified candidate is ${candidate === null ? "not readable from its package" : `\`${candidate}\``}, and the close commit that carries this text is the one the close then freezes as the candidate.`,
    technicalCloseLine(entry),
    record === null ? "**Product acceptance:** not recorded in this feature's acceptance record; the human has not answered the acceptance question through the close."
      : `**Product acceptance:** recorded in \`${record.path}\` for candidate \`${record.candidate}\` (${record.basis === "signature" ? `a signed acceptance by the PO's key ${record.signature.keyReference}, intent ${record.signature.intent}, proof ${record.signature.proof}; the close verified the proof when it wrote the record, it is not verified again here` : "an attribution record of the human's answer, not a signature"}); open checks: ${record.openChecks.join("; ")}.`,
    ...(record?.poTestNote ? [`**PO manual test confirmation (confirmed-by-po-in-chat):** ${record.poTestNote.note} (${record.poTestNote.recordedAt})`] : []),
    pushLine];
}

/** Renders a handover acceptance summary distinguishing technical close from functional acceptance (open vs resolved manual checks). */
export function renderHandoverAcceptanceSummary({ featureId = null, candidate = null, openChecks = [], acceptedOpenChecks = [], resolvedBacklogItems = [], record = null } = {}) {
  const effectiveOpenChecks = Array.isArray(record?.openChecks) ? record.openChecks : openChecks;
  const effectiveAccepted = Array.isArray(record?.acceptedOpenChecks) ? record.acceptedOpenChecks : acceptedOpenChecks;
  const effectiveCandidate = candidate ?? record?.candidate ?? null;
  const classification = acceptanceClosureClassification({
    openChecks: effectiveOpenChecks,
    acceptedOpenChecks: effectiveAccepted,
    resolvedBacklogItems,
  });
  const out = [];
  if (typeof featureId === "string" && featureId !== "") {
    out.push(`### Acceptance summary (${featureId}${effectiveCandidate ? ` @ \`${effectiveCandidate}\`` : ""})`);
  }
  out.push(`- Closure status: technical-close=${classification.technicalClose}; functional-acceptance=${classification.functionalAcceptance}`);
  if (classification.openManualChecks.length > 0) {
    out.push("- Open manual checks (informational-only):");
    for (const check of classification.openManualChecks) {
      const meta = [check.owner ? `owner: \`${check.owner}\`` : "", check.targetDate ? `targetDate: \`${check.targetDate}\`` : ""].filter(Boolean).join(", ");
      out.push(`  - \`${check.id}\`${meta ? ` (${meta})` : ""}: ${check.description}`);
    }
  }
  if (classification.resolvedManualChecks.length > 0) {
    out.push("- Resolved manual checks (via backlog):");
    for (const check of classification.resolvedManualChecks) {
      out.push(`  - \`${check.id}\`: resolved — ${check.description}`);
    }
  }
  return out.join("\n");
}
