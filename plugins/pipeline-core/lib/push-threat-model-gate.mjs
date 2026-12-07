// SPDX-License-Identifier: SUL-1.0
/**
 * D4a (candidate 19): the push threat model must exist before the push gate when a push approval is active.
 *
 * One pure-reading decision for a project root, shared by the three places that need the model first: the plan approval request
 * (`pipeline-state.mjs submit-plan`), `push-prepare.mjs` before it issues a push candidate and the close coordinator before the Critic/audit
 * step (`feature-close-prepared`). It reads the manifest and the model file and writes nothing.
 *
 * "A push approval is active" means the manifest's push gate asks for approval (`gates.push.approval: required`): the reader the close
 * coordinator already used. The `gates.push_approval` key of `pipeline.user.yaml` only chooses HOW a human clears the gate (signature or
 * chat) and always has a value, so it cannot say whether an approval is active.
 *
 * A project without an active push approval is never refused here. When it is active the file must exist as a regular file, hold more than
 * whitespace and carry at least one markdown heading (the shipped template does; a handwritten model is free in its words).
 */
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { gateConfig, loadManifestSafe } from "./manifest.mjs";
import { isPushThreatModelTemplateUnchanged } from "./push-threat-model-materialize.mjs";
import { isCriticalStakes, readCalibrationStakes } from "./security-close-status.mjs";

export const PUSH_THREAT_MODEL_FILE = "project/push-threat-model.md";
export const PUSH_THREAT_MODEL_GATE_SCHEMA = "pipeline.push-threat-model-gate.v1";
export const MATERIALIZE_PUSH_THREAT_MODEL_COMMAND = "node <plugin-root>/scripts/pipeline-state.mjs materialize-push-threat-model";
export const PUSH_THREAT_MODEL_COMMIT_RULE = `commit ${PUSH_THREAT_MODEL_FILE} in the same draft commit as the feature package registration, before the item binding is generated; created later it moves the candidate after the Critic and Verify ran and forces a second round`;
const MAX_MODEL_BYTES = 1024 * 1024;
const HEADING = /^#{1,6}[ \t]+\S/mu;

/** Does the manifest of `root` ask for a push approval? Never throws; an absent or invalid manifest means no. */
export function pushApprovalActive(root, deps = {}) {
  try {
    return gateConfig((deps.loadManifest ?? loadManifestSafe)(root), "push")?.approval === "required";
  } catch { return false; }
}

const refused = (code, message, repairCommand) => ({
  schema: PUSH_THREAT_MODEL_GATE_SCHEMA, active: true, ok: false, code, path: PUSH_THREAT_MODEL_FILE, message,
  repair: { command: repairCommand, commitRule: PUSH_THREAT_MODEL_COMMIT_RULE },
});
// Candidate 22 (CGR-18, CGF-19): a file that is still the shipped template, or still carries the judgement marker `materialize-push-threat-model` leaves,
// is named `template-unchanged`. It blocks only in the critical profile (stakes in the project calibration), the way a scanner that did not execute does.
export const PUSH_THREAT_MODEL_TEMPLATE_STATE = "template-unchanged";
export const PUSH_THREAT_MODEL_TEMPLATE_CODE = "PUSH-THREAT-MODEL-TEMPLATE-UNCHANGED";
const SHIPPED_TEMPLATE_PATH = fileURLToPath(new URL("../docs/default-push-threat-model.md", import.meta.url));
const TEMPLATE_UNCHANGED_FACT = `${PUSH_THREAT_MODEL_FILE} is still the unchanged shipped template (${PUSH_THREAT_MODEL_TEMPLATE_STATE}): it describes the signing ceremony, not this project`;
export const PUSH_THREAT_MODEL_TEMPLATE_NOTICE = `Notice: ${TEMPLATE_UNCHANGED_FACT}. Answer the questions of its "Project judgement" section and delete the marker line above them; this does not block outside the critical profile.`;
const TEMPLATE_UNCHANGED_REPAIR = `answer the questions of the "Project judgement" section of ${PUSH_THREAT_MODEL_FILE} for this project and delete the marker line above them (a file that was never created from the template needs the same: write the project's own threat model; the command that creates the file refuses while a file exists)`;

function shippedTemplate() {
  try { return readFileSync(SHIPPED_TEMPLATE_PATH, "utf8"); } catch { return null; }
}

/** True when the file at the conventional path exists as a regular file and reads template-unchanged. Never throws; false for anything unreadable. */
export function pushThreatModelFileUnchanged(root) {
  try {
    const target = join(root, PUSH_THREAT_MODEL_FILE);
    const info = lstatSync(target);
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_MODEL_BYTES) return false;
    return isPushThreatModelTemplateUnchanged(readFileSync(target, "utf8"), shippedTemplate());
  } catch { return false; }
}

const REPLACE_COMMAND =`write the reviewed threat model into ${PUSH_THREAT_MODEL_FILE} (start from the shipped template plugins/pipeline-core/docs/default-push-threat-model.md; the command that creates the file from that template refuses while a file exists)`;

/** @returns {{schema: string, active: boolean, ok: boolean, code: string|null, path: string, message: string|null, repair: {command: string, commitRule: string}|null}} */
export function pushThreatModelVerdict(root, deps = {}) {
  if (!pushApprovalActive(root, deps)) return { schema: PUSH_THREAT_MODEL_GATE_SCHEMA, active: false, ok: true, code: null, path: PUSH_THREAT_MODEL_FILE, message: null, repair: null };
  const target = join(root, PUSH_THREAT_MODEL_FILE);
  let info;
  try { info = lstatSync(target); } catch (error) {
    if (error?.code === "ENOENT") return refused("PUSH-THREAT-MODEL-MISSING", `${PUSH_THREAT_MODEL_FILE} does not exist and the push approval is active`, MATERIALIZE_PUSH_THREAT_MODEL_COMMAND);
    return refused("PUSH-THREAT-MODEL-INVALID", `${PUSH_THREAT_MODEL_FILE} cannot be read (${error?.code ?? "error"})`, REPLACE_COMMAND);
  }
  if (!info.isFile() || info.isSymbolicLink()) return refused("PUSH-THREAT-MODEL-INVALID", `${PUSH_THREAT_MODEL_FILE} is not a regular file`, REPLACE_COMMAND);
  if (info.size > MAX_MODEL_BYTES) return refused("PUSH-THREAT-MODEL-INVALID", `${PUSH_THREAT_MODEL_FILE} is larger than ${MAX_MODEL_BYTES} bytes`, REPLACE_COMMAND);
  let text;
  try { text = readFileSync(target, "utf8"); } catch (error) { return refused("PUSH-THREAT-MODEL-INVALID", `${PUSH_THREAT_MODEL_FILE} cannot be read (${error?.code ?? "error"})`, REPLACE_COMMAND); }
  if (text.trim() === "") return refused("PUSH-THREAT-MODEL-EMPTY", `${PUSH_THREAT_MODEL_FILE} is empty and the push approval is active`, REPLACE_COMMAND);
  if (!HEADING.test(text)) return refused("PUSH-THREAT-MODEL-INVALID", `${PUSH_THREAT_MODEL_FILE} has no markdown heading, so it is not a threat model document`, REPLACE_COMMAND);
  if (isPushThreatModelTemplateUnchanged(text, shippedTemplate())) {
    const ok = !isCriticalStakes(readCalibrationStakes(root));
    if (!ok) return { ...refused(PUSH_THREAT_MODEL_TEMPLATE_CODE, `${TEMPLATE_UNCHANGED_FACT}, and this project is calibrated critical (stakes in the project calibration)`, TEMPLATE_UNCHANGED_REPAIR), templateState: PUSH_THREAT_MODEL_TEMPLATE_STATE };
    return { schema: PUSH_THREAT_MODEL_GATE_SCHEMA, active: true, ok: true, code: null, path: PUSH_THREAT_MODEL_FILE, message: null, repair: null, templateState: PUSH_THREAT_MODEL_TEMPLATE_STATE, notice: PUSH_THREAT_MODEL_TEMPLATE_NOTICE };
  }
  return { schema: PUSH_THREAT_MODEL_GATE_SCHEMA, active: true, ok: true, code: null, path: PUSH_THREAT_MODEL_FILE, message: null, repair: null };
}

/** The one-sentence refusal every enforcement point prints (code, file, repair command, commit rule); null for a passing verdict. */
export function pushThreatModelRefusalText(verdict, where = "this step") {
  if (verdict === null || typeof verdict !== "object" || verdict.ok !== false) return null;
  return `${where} refused (${verdict.code}): ${verdict.message}. Repair: ${verdict.repair.command}. Commit rule: ${verdict.repair.commitRule}.`;
}

const RISK_SECTION_HEADING = /^#{1,4}[ \t]+(.+)$/u;
const RISK_HEADING_MATCH = /\b(?:residual|accepted|open)\s+risks?\b|\brisk\s+acceptances?\b|\brestrisik(?:o|en)\b|\bakzeptierte\s+risik(?:o|en)\b/iu;
const ANY_HEADING = /^#{1,6}[ \t]+\S/u;
const RISK_LINE_PREFIX = /^(?:[-*]\s*)?(?:\*\*)?(?:Residual risk|Accepted risk|Risk acceptance|Restrisiko|Akzeptiertes Risiko)\s*:(?:\*\*)?/iu;
const RISK_LINE_VALUE_PREFIX = /^(?:Residual risk|Accepted risk|Risk acceptance|Restrisiko|Akzeptiertes Risiko)\s*:\s*(.*)$/iu;
const RISK_LINE_ACCEPTED_FOR = /\baccepted\s+for\s+(?:a\s+|this\s+)?(?:private|internal|local|test)\b/iu;
const TRIVIAL_NONE_RISK = /^(?:none|n\/?a|not\s+applicable|keine[rs]?|no\s+(?:extra\s+)?(?:residual|accepted|open)\s+risks?|keine\s+(?:weiteren\s+)?restrisiken|keine\s+akzeptierten\s+risiken|[-–—]+)\.?$/iu;

function cleanRiskAcceptanceLine(raw) {
  const noCtrl = raw.replace(/\t/gu, " ").replace(/[\u0000-\u001f\u007f-\u009f]/gu, "").trim();
  const unbulleted = noCtrl.replace(/^(?:[-*]\s+|[-*](?=\*\*))+/u, "").trim();
  const cleaned = unbulleted.replace(/^\*\*([^*\n]+?)\*\*(\s*:?)/u, "$1$2").replace(/^\*\*|\*\*$/gu, "").trim();
  if (cleaned === "" || TRIVIAL_NONE_RISK.test(cleaned)) return null;
  const labeled = RISK_LINE_VALUE_PREFIX.exec(cleaned);
  if (labeled !== null && (labeled[1].trim() === "" || TRIVIAL_NONE_RISK.test(labeled[1].trim()))) return null;
  return cleaned.slice(0, 220).trimEnd();
}

/** Extracts up to 5 explicit risk-acceptance or residual-risk entries from push-threat-model markdown. */
export function extractThreatModelRiskAcceptances(markdownText) {
  if (typeof markdownText !== "string" || markdownText.trim() === "") return [];
  const entries = [];
  const seen = new Set();
  let inRiskSection = false;
  let inHtmlComment = false;
  for (const rawLine of markdownText.split(/\r?\n/u)) {
    let line = rawLine;
    if (inHtmlComment) {
      const end = line.indexOf("-->");
      if (end < 0) continue;
      line = line.slice(end + 3);
      inHtmlComment = false;
    }
    line = line.replace(/<!--[\s\S]*?-->/gu, "");
    const open = line.indexOf("<!--");
    if (open >= 0) {
      line = line.slice(0, open);
      inHtmlComment = true;
    }
    const trimmed = line.trim();
    if (trimmed === "") continue;
    if (ANY_HEADING.test(trimmed)) {
      const heading = RISK_SECTION_HEADING.exec(trimmed);
      inRiskSection = Boolean(heading && RISK_HEADING_MATCH.test(heading[1]));
      continue;
    }
    if (!inRiskSection && !RISK_LINE_PREFIX.test(trimmed) && !RISK_LINE_ACCEPTED_FOR.test(trimmed)) continue;
    const entry = cleanRiskAcceptanceLine(trimmed);
    if (entry === null || seen.has(entry)) continue;
    seen.add(entry);
    entries.push(entry);
    if (entries.length >= 5) break;
  }
  return entries;
}

/** Safely reads explicit risk acceptances from a regular non-symlink threat-model file inside `root`. */
export function readThreatModelRiskAcceptances(root, { threatModelPath = PUSH_THREAT_MODEL_FILE } = {}) {
  try {
    if (typeof root !== "string" || root.trim() === "" || typeof threatModelPath !== "string" || threatModelPath.trim() === "") return [];
    const rootAbs = resolve(root);
    const target = resolve(rootAbs, threatModelPath);
    const rel = relative(rootAbs, target);
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return [];
    const info = lstatSync(target);
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_MODEL_BYTES) return [];
    const relReal = relative(realpathSync(rootAbs), realpathSync(target));
    if (relReal === "" || relReal.startsWith("..") || isAbsolute(relReal)) return [];
    const text = readFileSync(target, "utf8");
    if (isPushThreatModelTemplateUnchanged(text, shippedTemplate())) return [];
    return extractThreatModelRiskAcceptances(text);
  } catch { return []; }
}

/** Returns confirmation disclosure lines for agent-proposed push risk acceptances, or [] when none exist. */
export function pushThreatModelRiskConfirmationLines(root, { threatModelPath = PUSH_THREAT_MODEL_FILE, language = "en" } = {}) {
  const entries = readThreatModelRiskAcceptances(root, { threatModelPath });
  if (entries.length === 0) return [];
  const label = language === "de"
    ? "vom Agenten vorgeschlagene Push-Risikoakzeptanz (Ihre Signatur entscheidet)"
    : "agent-proposed push risk acceptance (signing decides this)";
  return entries.map((entry) => `${label}: "${entry}"`);
}
