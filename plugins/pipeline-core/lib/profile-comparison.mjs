// SPDX-License-Identifier: SUL-1.0
/**
 * Concrete PO-facing profile comparison (mini vs feature vs epic) in de/en.
 * C80 PO decision: PO decides the profile explicitly and sees concrete differences upfront.
 */

const COMPARISONS = Object.freeze({
  en: [
    "Profile comparison (PO choice):",
    "- mini: direct Elephant implementation with no line/file cap once approved (optional Goldfish slicing/dispatch permitted); low-risk Critic skip unless architecture, guardrails, security, critical zones, or security-triage receipts (`project/security-triage-receipts.json`) are touched; 1 Ed25519 design-approval signature at present-plan + push signature in signature mode (chat approval only in chat mode); Verify & security-scan always mandatory.",
    "- feature: Goldfish worker dispatch from the first implementation edit; PRD/Spec + Advisor/Readiness review; independent Critic always mandatory; start signature + Close+Push signature in signature mode; Verify & security-scan always mandatory.",
    "- epic: cross-package initiative; Goldfish worker dispatch from the first implementation edit; full PRD/Spec + Advisor/Readiness + architecture design; independent Critic always mandatory; start signature + Close+Push signature in signature mode; Verify & security-scan always mandatory.",
  ].join("\n"),
  de: [
    "Profilvergleich (PO-Entscheidung):",
    "- mini: direkte Elephant-Umsetzung ohne Zeilen-/Dateigrenze nach Plan-Freigabe (optionales Goldfish-Slicing/-Dispatch erlaubt); Low-Risk-Critic-Skip (kein Critic, solange weder Architektur, Guardrails, Security, kritische Zonen noch Security-Triage-Quittungen (`project/security-triage-receipts.json`) berührt werden); 1 Ed25519-Design-Approval-Signatur bei present-plan + Push-Signatur im Signaturmodus (Chat-Freigabe nur im Chat-Modus); Verify & Security-Scan immer Pflicht.",
    "- feature: Goldfish-Worker-Dispatch ab dem ersten Implementierungs-Edit; PRD/Spec + Advisor/Readiness-Review; unabhängiger Critic immer Pflicht; Start-Signatur + Close+Push-Signatur im Signaturmodus; Verify & Security-Scan immer Pflicht.",
    "- epic: paketübergreifende Initiative; Goldfish-Worker-Dispatch ab dem ersten Implementierungs-Edit; vollständiges PRD/Spec + Advisor/Readiness + Architekturdesign; unabhängiger Critic immer Pflicht; Start-Signatur + Close+Push-Signatur im Signaturmodus; Verify & Security-Scan immer Pflicht.",
  ].join("\n"),
});

export function normalizeProfileComparisonLanguage(language) {
  return /^de(?:[-_]|$)/iu.test(String(language ?? "")) ? "de" : "en";
}

export function formatProfileComparison({ language = "en" } = {}) {
  return COMPARISONS[normalizeProfileComparisonLanguage(language)];
}
