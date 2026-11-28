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
const KEYS = Object.freeze(["schema", "packetId", "criticReceiptSha256", "route", "independence", "reason", "reviewPass", "openFindings"]);
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** True for exactly the closed shape: these eight keys, a packet id, a receipt digest, a known route and reason, a boolean and a bounded count. */
export function isCriticDisposition(value) {
  return object(value) && Object.keys(value).length === KEYS.length && KEYS.every((key) => Object.hasOwn(value, key))
    && value.schema === CRITIC_DISPOSITION_SCHEMA && typeof value.packetId === "string" && /^[a-f0-9]{32}$/u.test(value.packetId)
    && typeof value.criticReceiptSha256 === "string" && /^[a-f0-9]{64}$/u.test(value.criticReceiptSha256)
    && CRITIC_DISPOSITION_ROUTES.includes(value.route) && typeof value.independence === "string" && /^[a-z][a-z-]{0,63}$/u.test(value.independence)
    && Object.hasOwn(CRITIC_DISPOSITION_REASONS, value.reason) && typeof value.reviewPass === "boolean"
    && Number.isSafeInteger(value.openFindings) && value.openFindings >= 0 && value.openFindings <= 9999;
}

/** The disposition in the fixed key order of the closed shape (the order the stored acceptance record and the request print). */
export function orderedCriticDisposition(value) { return Object.fromEntries(KEYS.map((key) => [key, value[key]])); }

/** Two dispositions are the same when both are absent or both are valid and byte-equal in canonical form. A missing or malformed side never matches a present one. */
export function sameCriticDisposition(a, b) {
  const x = a ?? null; const y = b ?? null;
  if (x === null || y === null) return x === y;
  return isCriticDisposition(x) && isCriticDisposition(y) && canonical(x) === canonical(y);
}

/** The lines the signer reads in the signing terminal (empty for no disposition). */
export function criticDispositionLines(value) {
  if (!isCriticDisposition(value)) return [];
  return [`Critic round: ${value.packetId}`, `Critic route: ${value.route} (independence ${value.independence})`, `Critic assurance is reduced because: ${CRITIC_DISPOSITION_REASONS[value.reason]}`,
    `Critic review passed: ${value.reviewPass ? "yes" : "no"}`, `Critic open findings: ${value.openFindings}`, "signing this acceptance consciously accepts that Critic disposition; no separate acknowledgement is asked"];
}

/** One sentence naming the disposition, for the acceptance question and the purpose text; empty for no disposition. */
export function criticDispositionSentence(value, language = "en") {
  if (!isCriticDisposition(value)) return "";
  if (language === "de") {
    return `Damit nehmen Sie bewusst die verminderte Critic-Zusicherung an: Runde ${value.packetId}, Route ${value.route}, Grund: ${value.reason === "no-source-return" ? "kein vom Host ausgestellter Source-Return, das Urteil stammt vom aufrufenden Agenten" : "Schutz nur durch Anweisung, ohne bestätigte Sandbox oder Modellkennung"}, Review ${value.reviewPass ? "bestanden" : "nicht bestanden"}, ${value.openFindings} offene Befunde.`;
  }
  return `Doing so also consciously accepts the reduced Critic assurance: round ${value.packetId}, route ${value.route}, reason: ${CRITIC_DISPOSITION_REASONS[value.reason]}, review ${value.reviewPass ? "passed" : "did not pass"}, ${value.openFindings} open findings.`;
}
