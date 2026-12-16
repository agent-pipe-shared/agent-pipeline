// SPDX-License-Identifier: SUL-1.0
/**
 * C68 D1 (PO decision 2026-11-27, docs/adr/draft-two-signatures-at-the-end.md): at most two signatures close a feature, product acceptance and push. The
 * Critic disposition of the close is therefore not asked as a signature of its own any more. When the consumed Critic round carries a reduced assurance
 * (today: the verdict was authored by the calling agent, `caller-authored-fallback`), the product-acceptance request NAMES it, in the card the signer reads and in
 * the signed binding: the Critic round (packet), the route, why the assurance is reduced, whether the review passed and how many findings are open.
 * The close admits the disposition only when the verified acceptance names exactly the disposition recorded for the consumed round.
 *
 * A full native isolated Critic has no disposition (`null`): nothing is added to the request, so its digest is the one older plugins computed and an older
 * signed acceptance keeps verifying. Pure functions only: the disposition of a consumed receipt is derived in `critic-acknowledgement.mjs` (`criticDispositionOf`),
 * and the acceptance, with its signature, is read and verified in `close-acceptance-record.mjs` (`acceptedCriticDisposition`).
 */
import { canonical } from "./po-approval-proof.mjs";

export const CRITIC_DISPOSITION_SCHEMA = "pipeline.close-critic-disposition.v1";
export const CRITIC_DISPOSITION_ROUTES = Object.freeze(["native-isolated", "instruction-bound-fallback", "caller-authored"]);
/** The closed list of reasons a Critic assurance is reduced, each with the plain sentence the signer reads. */
export const CRITIC_DISPOSITION_REASONS = Object.freeze({
  "no-source-return": "no host-issued Source return record exists for this round, so the verdict was authored by the calling agent and carries no independent-context attestation",
  "instruction-only-protection": "the round ran protected by instruction only, without an attested read-only sandbox or an attested model identity",
});
export const MINI_CRITIC_WAIVER_ROUTE = "po-waived-mini";
export const MINI_CRITIC_WAIVER_REASON = "po-waived-mini-critical-surface";
export const MINI_CRITIC_WAIVER_TRIGGERS = Object.freeze(["architecture", "guardrails", "security", "critical-zones"]);

const KEYS = Object.freeze(["schema", "packetId", "criticReceiptSha256", "route", "independence", "reason", "reviewPass", "openFindings"]);
const WAIVER_KEYS = Object.freeze(["schema", "route", "reason", "profile", "triggers", "triggeredPaths", "totalTriggeredPaths"]);
const MAX_WAIVER_TRIGGERED_PATHS = 12;
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isSortedUnique = (entries) => entries.every((entry, idx) => idx === 0 || entries[idx - 1] < entry);
const isSafeWaiverPath = (path) => typeof path === "string"
  && path.length > 0 && path.length <= 200
  && !path.startsWith("/")
  && !path.includes("\\")
  && !/[\u0000-\u001f\u007f]/u.test(path)
  && !path.split("/").some((part) => part === "" || part === "." || part === "..");

function isReducedAssuranceDisposition(value) {
  return object(value) && Object.keys(value).length === KEYS.length && KEYS.every((key) => Object.hasOwn(value, key))
    && value.schema === CRITIC_DISPOSITION_SCHEMA && typeof value.packetId === "string" && /^[a-f0-9]{32}$/u.test(value.packetId)
    && typeof value.criticReceiptSha256 === "string" && /^[a-f0-9]{64}$/u.test(value.criticReceiptSha256)
    && CRITIC_DISPOSITION_ROUTES.includes(value.route) && typeof value.independence === "string" && /^[a-z][a-z-]{0,63}$/u.test(value.independence)
    && Object.hasOwn(CRITIC_DISPOSITION_REASONS, value.reason) && typeof value.reviewPass === "boolean"
    && Number.isSafeInteger(value.openFindings) && value.openFindings >= 0 && value.openFindings <= 9999;
}

/** True for the closed 7-key PO mini-profile Critic waiver disposition shape. */
export function isMiniCriticWaiverDisposition(value) {
  return object(value) && Object.keys(value).length === WAIVER_KEYS.length && WAIVER_KEYS.every((key) => Object.hasOwn(value, key))
    && value.schema === CRITIC_DISPOSITION_SCHEMA
    && value.route === MINI_CRITIC_WAIVER_ROUTE
    && value.reason === MINI_CRITIC_WAIVER_REASON
    && value.profile === "mini"
    && Array.isArray(value.triggers) && value.triggers.length >= 1 && value.triggers.length <= MINI_CRITIC_WAIVER_TRIGGERS.length
    && value.triggers.every((entry) => typeof entry === "string" && MINI_CRITIC_WAIVER_TRIGGERS.includes(entry))
    && isSortedUnique(value.triggers)
    && Array.isArray(value.triggeredPaths) && value.triggeredPaths.length <= MAX_WAIVER_TRIGGERED_PATHS
    && value.triggeredPaths.every(isSafeWaiverPath)
    && isSortedUnique(value.triggeredPaths)
    && Number.isSafeInteger(value.totalTriggeredPaths)
    && value.totalTriggeredPaths >= value.triggeredPaths.length
    && value.totalTriggeredPaths <= 9999;
}

/** Build a validated, canonical-ordered 7-key PO mini-profile Critic waiver disposition. */
export function buildMiniCriticWaiverDisposition({ triggers, triggeredPaths = [] } = {}) {
  if (!Array.isArray(triggers)) throw new TypeError("mini critic waiver triggers must be an array");
  for (const trigger of triggers) {
    if (typeof trigger !== "string" || !MINI_CRITIC_WAIVER_TRIGGERS.includes(trigger)) {
      throw new TypeError(`invalid mini critic waiver trigger: ${String(trigger)}`);
    }
  }
  const sortedTriggers = [...new Set(triggers)].sort();
  if (sortedTriggers.length === 0) throw new TypeError("mini critic waiver requires at least one trigger");
  if (!Array.isArray(triggeredPaths)) throw new TypeError("mini critic waiver triggeredPaths must be an array");
  const normalizedPaths = [];
  for (const raw of triggeredPaths) {
    if (typeof raw !== "string") throw new TypeError("triggered path must be a string");
    const path = raw.replace(/^\.\//u, "");
    if (!isSafeWaiverPath(path)) throw new TypeError(`unsafe triggered path: ${raw}`);
    normalizedPaths.push(path);
  }
  const uniquePaths = [...new Set(normalizedPaths)].sort();
  if (uniquePaths.length > 9999) throw new TypeError("triggeredPaths exceeds maximum count (9999)");
  return {
    schema: CRITIC_DISPOSITION_SCHEMA,
    route: MINI_CRITIC_WAIVER_ROUTE,
    reason: MINI_CRITIC_WAIVER_REASON,
    profile: "mini",
    triggers: sortedTriggers,
    triggeredPaths: uniquePaths.slice(0, MAX_WAIVER_TRIGGERED_PATHS),
    totalTriggeredPaths: uniquePaths.length,
  };
}

/** True for either the closed 8-key reduced-assurance shape or the closed 7-key PO mini waiver shape. */
export function isCriticDisposition(value) {
  return isReducedAssuranceDisposition(value) || isMiniCriticWaiverDisposition(value);
}

/** The disposition in the fixed key order of the closed shape (the order the stored acceptance record and the request print). */
export function orderedCriticDisposition(value) {
  const keys = isMiniCriticWaiverDisposition(value) ? WAIVER_KEYS : KEYS;
  return Object.fromEntries(keys.map((key) => [key, value[key]]));
}

/** Two dispositions are the same when both are absent or both are valid and byte-equal in canonical form. A missing or malformed side never matches a present one. */
export function sameCriticDisposition(a, b) {
  const x = a ?? null; const y = b ?? null;
  if (x === null || y === null) return x === y;
  return isCriticDisposition(x) && isCriticDisposition(y) && canonical(x) === canonical(y);
}

/** The lines the signer reads in the signing terminal (empty for no disposition). */
export function criticDispositionLines(value, language = "en") {
  const de = /^de(?:[-_]|$)/iu.test(String(language ?? ""));
  if (isMiniCriticWaiverDisposition(value)) {
    const extra = value.totalTriggeredPaths - value.triggeredPaths.length;
    if (de) {
      const pathsDe = value.triggeredPaths.length === 0 ? "keine aufgezeichnet" : `${value.triggeredPaths.join(", ")}${extra > 0 ? ` und ${extra} weitere` : ""}`;
      return [
        "Critic: DURCH PO VERZICHTET (Mini-Profil — es lief kein unabhängiges Critic-Review)",
        `Grund für Critic-Verzicht: ${value.reason}`,
        `Ausgelöste Bereiche: ${value.triggers.join(", ")}`,
        `Ausgelöste Pfade (${value.totalTriggeredPaths}): ${pathsDe}`,
        "Deterministische Prüfungen bleiben verpflichtend: Kandidaten-Verify, Security-Scan, SBOM",
        "Mit dieser Abnahme-Signatur verzichten Sie bewusst auf ein unabhängiges Critic-Review für dieses Mini-Feature",
      ];
    }
    const pathsText = value.triggeredPaths.length === 0
      ? "none recorded"
      : `${value.triggeredPaths.join(", ")}${extra > 0 ? ` and ${extra} more` : ""}`;
    return [
      "Critic: WAIVED BY PO (mini profile — no independent Critic review ran)",
      `Critic waiver reason: ${value.reason}`,
      `Triggered surfaces: ${value.triggers.join(", ")}`,
      `Triggered paths (${value.totalTriggeredPaths}): ${pathsText}`,
      "Deterministic checks still enforced: candidate Verify, Security-Scan, SBOM",
      "signing this acceptance consciously waives independent Critic review for this mini feature",
    ];
  }
  if (!isReducedAssuranceDisposition(value)) return [];
  if (de) {
    const reasonDe = value.reason === "no-source-return"
      ? "kein vom Host ausgestellter Source-Return, das Urteil stammt vom aufrufenden Agenten und trägt keine Unabhängigkeits-Bestätigung"
      : "die Runde lief nur anweisungsgeschützt, ohne bestätigte Read-Only-Sandbox oder Modellkennung";
    return [
      `Critic-Runde: ${value.packetId}`,
      `Critic-Route: ${value.route} (Unabhängigkeit ${value.independence})`,
      `Critic-Zusicherung ist vermindert, weil: ${reasonDe}`,
      `Critic-Review bestanden: ${value.reviewPass ? "ja" : "nein"}`,
      `Offene Critic-Befunde: ${value.openFindings}`,
      "Mit dieser Abnahme-Signatur akzeptieren Sie diese Critic-Zusicherung bewusst; keine separate Kenntnisnahme nötig",
    ];
  }
  return [`Critic round: ${value.packetId}`, `Critic route: ${value.route} (independence ${value.independence})`, `Critic assurance is reduced because: ${CRITIC_DISPOSITION_REASONS[value.reason]}`,
    `Critic review passed: ${value.reviewPass ? "yes" : "no"}`, `Critic open findings: ${value.openFindings}`, "signing this acceptance consciously accepts that Critic disposition; no separate acknowledgement is asked"];
}

/** One sentence naming the disposition, for the acceptance question and the purpose text; empty for no disposition. */
export function criticDispositionSentence(value, language = "en") {
  if (isMiniCriticWaiverDisposition(value)) {
    const extra = value.totalTriggeredPaths - value.triggeredPaths.length;
    if (language === "de") {
      const pathsDe = value.triggeredPaths.length === 0
        ? "0 ausgelöste Pfade"
        : `${value.totalTriggeredPaths} ausgelöste Pfad(e): ${value.triggeredPaths.join(", ")}${extra > 0 ? ` und ${extra} weitere` : ""}`;
      return `Damit verzichten Sie für dieses Mini-Feature bewusst auf eine unabhängige Critic-Prüfung (Route ${value.route}, es lief kein unabhängiges Critic-Review; ausgelöste Bereiche: ${value.triggers.join(", ")}; ${pathsDe}; deterministische Prüfungen Verify, Security-Scan und SBOM bleiben verpflichtend).`;
    }
    const pathsEn = value.triggeredPaths.length === 0
      ? "0 triggered paths"
      : `${value.totalTriggeredPaths} triggered path(s): ${value.triggeredPaths.join(", ")}${extra > 0 ? ` and ${extra} more` : ""}`;
    return `Doing so also consciously waives independent Critic review for this mini feature (route ${value.route}, no independent Critic review ran; triggered surfaces: ${value.triggers.join(", ")}; ${pathsEn}; deterministic Verify, Security-Scan, SBOM checks remain enforced).`;
  }
  if (!isReducedAssuranceDisposition(value)) return "";
  if (language === "de") {
    return `Damit nehmen Sie bewusst die verminderte Critic-Zusicherung an: Runde ${value.packetId}, Route ${value.route}, Grund: ${value.reason === "no-source-return" ? "kein vom Host ausgestellter Source-Return, das Urteil stammt vom aufrufenden Agenten" : "Schutz nur durch Anweisung, ohne bestätigte Sandbox oder Modellkennung"}, Review ${value.reviewPass ? "bestanden" : "nicht bestanden"}, ${value.openFindings} offene Befunde.`;
  }
  return `Doing so also consciously accepts the reduced Critic assurance: round ${value.packetId}, route ${value.route}, reason: ${CRITIC_DISPOSITION_REASONS[value.reason]}, review ${value.reviewPass ? "passed" : "did not pass"}, ${value.openFindings} open findings.`;
}

/** Build the ONESHOT-CRITIC-PACKET-MISSING choice stop payload when a mini feature touches critical surfaces. */
export function buildMiniCriticChoiceStop({ waiverDisposition, rerunBase, again = null } = {}) {
  const triggers = Array.isArray(waiverDisposition?.triggers) ? waiverDisposition.triggers : [];
  const triggeredPaths = Array.isArray(waiverDisposition?.triggeredPaths) ? waiverDisposition.triggeredPaths : [];
  const totalTriggeredPaths = Number.isSafeInteger(waiverDisposition?.totalTriggeredPaths) ? waiverDisposition.totalTriggeredPaths : triggeredPaths.length;
  const extra = totalTriggeredPaths - triggeredPaths.length;
  const pathsDesc = triggeredPaths.length === 0 ? "0 recorded paths" : `${triggeredPaths.join(", ")}${extra > 0 ? ` and ${extra} more (${totalTriggeredPaths} total)` : ""}`;
  const resumePart = again === null || again === undefined ? "" : ` --resume-lifecycle-id ${again}`;
  const criticCommand = `${rerunBase}${resumePart} --critic-packet-id <packet-id>`;
  const waiveCommand = `${rerunBase}${resumePart} --waive-mini-critic`;
  const miniCriticChoice = { schema: "pipeline.mini-critic-choice.v1", profile: "mini", triggers, triggeredPaths, totalTriggeredPaths, waiveCommand };
  const reason = `This mini feature touched critical surface(s) (${triggers.join(", ") || "critical-zones"}) at ${pathsDesc}, so an independent Critic review is required unless the PO actively waives it.`;
  const repair = `Ask the PO actively in chat to choose between: (Option 1) Run the independent Critic review and fixes (this can take noticeable time), then rerun: ${criticCommand}; (Option 2) Close this mini feature in one-shot without an independent Critic review using: ${waiveCommand} (deterministic Verify, Security-Scan, and SBOM still run, and in signature mode the PO's single final acceptance signature explicitly shows and binds the Critic waiver in the PO's terminal with no extra signature). Never pass --waive-mini-critic without the PO actively choosing Option 2 in chat.`;
  return { reason, repair, miniCriticChoice };
}
