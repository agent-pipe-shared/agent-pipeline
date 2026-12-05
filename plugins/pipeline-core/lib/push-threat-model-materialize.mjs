// SPDX-License-Identifier: SUL-1.0
/**
 * Candidate 22 (CGR-18, CGF-19): what `materialize-push-threat-model` writes, and how an unchanged copy is recognised.
 *
 * The shipped template describes the signing ceremony and nothing about the project, so a copy of it that nobody completed still passed the
 * push threat-model gate and the push was signed under a document that never named the project. Materialising now fills every field the
 * project already knows (name, stakes, repository mode, push approval, how the human clears it, destination policy, branch, remote names) and
 * leaves the agent exactly the part that is judgement: one marked section. Deleting the marker line is the agent's statement that the section
 * is written; the gate (`push-threat-model-gate.mjs`) reports the file `template-unchanged` while the marker is there or while the file is
 * still the shipped template byte for byte (line endings aside, so a Windows checkout reads the same).
 *
 * Reading only: nothing here writes a file. Remote URLs are never copied (they can carry credentials); names only.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { derivePatterns } from "./check-private-identifiers-core.mjs";
import { readHumanApprovalMode } from "./critical-human-proof-policy.mjs";
import { gateConfig, loadManifestSafe } from "./manifest.mjs";
import { CALIBRATION_PATHS } from "./project-authority-read.mjs";

export const PUSH_THREAT_MODEL_UNCHANGED_MARKER = "<!-- push-threat-model: project judgement pending; delete this whole line once the questions below are answered for this project -->";

const lf = (text) => String(text).replace(/\r\n/gu, "\n");

function readCalibration(root) {
  for (const rel of CALIBRATION_PATHS) {
    const path = join(root, rel);
    if (!existsSync(path)) continue;
    try { const parsed = JSON.parse(readFileSync(path, "utf8")); return parsed !== null && typeof parsed === "object" ? parsed : {}; } catch { return {}; }
  }
  return {};
}

function gitLines(root, args) {
  try {
    const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", timeout: 5000, shell: false, stdio: ["ignore", "pipe", "pipe"] });
    return result.status === 0 && typeof result.stdout === "string" ? result.stdout.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean) : [];
  } catch { return []; }
}

const text = (value) => (typeof value === "string" && value.trim() !== "" ? value : null);

/**
 * The project-known facts. `deps` (`branch`, `remotes`, `approvalMode`) are test seams; absent, they are read from the repository.
 * @returns {{project: string|null, stakes: string|null, repositoryMode: string|null, pushApproval: string|null, approvalMode: string|null,
 *   checkpointNamespace: string|null, branch: string|null, remotes: string[]}}
 */
export function collectPushThreatModelFacts(root, deps = {}) {
  const calibration = readCalibration(root);
  let manifest = null;
  try { manifest = loadManifestSafe(root); } catch { manifest = null; }
  let pushApproval = null;
  try { pushApproval = text(gateConfig(manifest, "push")?.approval); } catch { pushApproval = null; }
  let approvalMode = deps.approvalMode ?? null;
  if (approvalMode === null) { try { approvalMode = text(readHumanApprovalMode(root, { legacyKind: "push" })?.mode); } catch { approvalMode = null; } }
  return {
    project: text(calibration.project),
    stakes: text(calibration.stakes),
    repositoryMode: text(calibration.repositoryMode),
    pushApproval,
    approvalMode,
    checkpointNamespace: text(manifest?.pushDestinationPolicy?.checkpointNamespace),
    branch: deps.branch !== undefined ? deps.branch : (gitLines(root, ["symbolic-ref", "--short", "-q", "HEAD"])[0] ?? null),
    remotes: deps.remotes !== undefined ? deps.remotes : gitLines(root, ["remote"]),
  };
}

export const PUSH_THREAT_MODEL_QUESTIONS = Object.freeze([
  "What does a push of this project release, to whom, and which remote and branch does it really reach?",
  "Which branch rules, deploy targets or consumers depend on that remote, and what happens when a wrong commit lands there?",
  "How is a pushed commit rolled back or superseded here?",
  "Which residual risk does the generic table above not cover for this project?",
]);
export const PUSH_THREAT_MODEL_ANSWER_MAX = 2000;

// C73 S3-A (Claude greenfield 2026-11-30): answers carried the git-config email, the pre-commit private-identifier check blocked the committed file and the writer would not overwrite it. The answers are held to that
// check's categories up front: the home directory and user path of THIS machine (check-private-identifiers-core derivePatterns), and any email address or home-directory path whoever's it is.
export const PUSH_THREAT_MODEL_PRIVATE_IDENTIFIER_RULE = "the pre-commit private-identifier check (check-private-identifiers: home-path, user-path and email)";
const ANSWER_EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/u;
const ANSWER_HOME_PATH = /(?:^|[^A-Za-z0-9_])(?:\/home\/[A-Za-z0-9._-]+|\/Users\/[A-Za-z0-9._-]+|[A-Za-z]:[\\/]+Users[\\/]+[A-Za-z0-9._-]+)(?=[\\/\s]|$)/iu;
// Question 1 asks which remote a push reaches, and `git@host:org/repo.git` is the scp-style remote of every common host, not a person's address: it is taken out before the email shape is read.
const SCP_STYLE_REMOTE = /\bgit@[A-Za-z0-9.-]+:/gu;
function privateIdentifierCategory(line) {
  if (ANSWER_EMAIL.test(line.replace(SCP_STYLE_REMOTE, " "))) return "email";
  if (ANSWER_HOME_PATH.test(line)) return "home-path";
  let patterns = [];
  try { patterns = derivePatterns(); } catch { patterns = []; }
  return patterns.find((pattern) => pattern.expression.test(line))?.category ?? null;
}
/** The category (`email`, `home-path`, `user-path`) of the first answer that holds a private identifier, or null. The refusal names `PUSH_THREAT_MODEL_PRIVATE_IDENTIFIER_RULE`. */
export function pushThreatModelAnswerPrivateIdentifier(answers) {
  for (const answer of Array.isArray(answers) ? answers : []) { const category = typeof answer === "string" ? privateIdentifierCategory(answer) : null; if (category !== null) return category; }
  return null;
}

/** The four answers as one-line texts, or null unless there are exactly four non-blank strings (C68 D8 R6: all four together, never a partial record) and none holds a private identifier (C73 S3-A). */
export function normalizePushThreatModelAnswers(answers) {
  if (!Array.isArray(answers) || answers.length !== PUSH_THREAT_MODEL_QUESTIONS.length) return null;
  const lines = answers.map((answer) => (typeof answer === "string" ? answer.replace(/[\r\n]+/gu, " ").trim() : ""));
  return lines.every((line) => line !== "" && line.length <= PUSH_THREAT_MODEL_ANSWER_MAX) && pushThreatModelAnswerPrivateIdentifier(lines) === null ? lines : null;
}

export const PUSH_THREAT_MODEL_PREFILL_TAG = "Prefilled from repository facts — PO confirm or edit:";
/** GF16-19: Auto-prefill the 3 fact-derived push threat model answers from concrete repository facts. */
export function prefillPushThreatModelAnswers(root, facts = collectPushThreatModelFacts(root), deps = {}) {
  const f = facts ?? {}, hr = typeof root === "string" && root.trim() !== "", workflows = Array.isArray(deps.workflows) ? deps.workflows.filter((n) => typeof n === "string" && n.trim()).sort() : [];
  if (!Array.isArray(deps.workflows) && hr) try { const wf = join(root, ".github", "workflows"); if (existsSync(wf)) workflows.push(...readdirSync(wf).filter((n) => /\.(?:ya?ml)$/iu.test(n)).sort()); } catch {}
  let vis = typeof deps.visibility === "string" && deps.visibility.trim() ? deps.visibility.trim() : "visibility not declared";
  if (!deps.visibility && hr) try { const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")); vis = pkg?.private === true ? "private repository" : pkg?.private === false ? "public repository" : vis; } catch {}
  const b = text(f.branch) ?? "HEAD", r = Array.isArray(f.remotes) && f.remotes.length ? f.remotes.join(", ") : "none configured", wf = workflows.length ? workflows.join(", ") : "none present", c = (v) => v.replace(/[\r\n]+/gu, " ").trim().slice(0, PUSH_THREAT_MODEL_ANSWER_MAX);
  const raw = [c(`${PUSH_THREAT_MODEL_PREFILL_TAG} Project ${text(f.project) ?? "this project"} pushes branch ${b} to remote(s) ${r} (${vis}; mode ${text(f.repositoryMode) ?? "not set"}).`), c(`${PUSH_THREAT_MODEL_PREFILL_TAG} CI workflows under .github/workflows: ${wf}; stakes ${text(f.stakes) ?? "not set"}; a wrong commit on ${b} affects ${workflows.length ? `configured CI checks (${wf}) and downstream consumers` : "the target branch and its consumers (no CI workflow configured)"}.`), c(`${PUSH_THREAT_MODEL_PREFILL_TAG} Roll back or supersede a pushed commit via a follow-up revert commit (git revert) or PR on branch ${b} (never force-push or rewrite history).`)];
  return { answers: [...raw.map((a) => (privateIdentifierCategory(a) === null ? a : `${PUSH_THREAT_MODEL_PREFILL_TAG} Redacted fact summary; PO confirm or edit.`)), null], prefilledIndices: [0, 1, 2], facts: { ...f, workflows, visibility: vis } };
}

/** The shipped template, whole and first, then the filled facts, then the one judgement section: marked while unanswered, the project's own four answers once recorded (`answers`). */
export function renderPushThreatModel(templateText, facts, answers = null, options = {}) {
  const recorded = answers === null ? null : normalizePushThreatModelAnswers(answers);
  if (answers !== null && recorded === null) throw new TypeError(`the four answers must be non-blank texts of at most ${PUSH_THREAT_MODEL_ANSWER_MAX} characters`);
  const prefill = recorded === null ? prefillPushThreatModelAnswers(options?.rootDir ?? null, facts, options) : null;
  const one = (value) => (value === null || value === undefined || value === "" ? "not set" : `\`${String(value).replace(/[`\r\n]+/gu, " ").trim()}\``);
  const remotes = Array.isArray(facts.remotes) && facts.remotes.length > 0 ? facts.remotes.map(one).join(", ") : "not set";
  const lines = [
    "",
    "## Project facts (filled in when this file was created)",
    "",
    "These are read from the project, not judged: correct a line below if the project changed since.",
    "",
    `- Project: ${one(facts.project)}`,
    `- Calibrated stakes: ${one(facts.stakes)}`,
    `- Repository mode (calibration): ${one(facts.repositoryMode)}`,
    `- Push approval gate (manifest): ${one(facts.pushApproval)}`,
    `- How the human clears the push gate (\`gates.push_approval\`): ${one(facts.approvalMode)}`,
    `- Checkpoint destination namespace (manifest): ${one(facts.checkpointNamespace)}`,
    `- Branch when this file was created: ${one(facts.branch)}`,
    `- Configured remotes (names only): ${remotes}`,
    "",
    "## Project judgement (the part only the project can answer)",
    "",
    ...judgementLines(recorded, prefill),
    "",
  ];
  const head = String(templateText);
  return `${head}${head.endsWith("\n") ? "" : "\n"}${lines.join("\n")}`;
}

/** The judgement block as the writer generates it: the marker and the four open questions (with fact-prefilled drafts), or the four questions with the recorded answers (no marker). */
function judgementLines(recorded, prefill = null) {
  return recorded === null ? [
    PUSH_THREAT_MODEL_UNCHANGED_MARKER,
    "",
    `Answer each question for this project in plain words${prefill ? " (confirm or edit the prefilled answers below)" : ""}, then delete the marker line above. Until then this file reads as the unchanged template.`,
    "",
    ...PUSH_THREAT_MODEL_QUESTIONS.flatMap((q, i) => (prefill && typeof prefill.answers[i] === "string" ? [`${i + 1}. ${q}`, `   ${prefill.answers[i]}`] : [`${i + 1}. ${q}`])),
  ] : [
    "The project answered each question below (recorded by the sanctioned writer, `pipeline-state.mjs materialize-push-threat-model`).",
    "",
    ...PUSH_THREAT_MODEL_QUESTIONS.flatMap((question, index) => [`${index + 1}. ${question}`, "", `   Answer: ${recorded[index]}`, ""]),
  ];
}

/**
 * C68 D8 R6: the text of an existing file with ONLY the generated, still unanswered judgement block replaced by the recorded answers; everything else (a corrected fact line,
 * the template, the line endings) stays byte for byte. null unless the file holds that generated block exactly once and the answers are valid: a file that was edited around the
 * block, or that never carried it, is never rewritten by the writer.
 */
export function completePushThreatModelAnswers(existingText, answers) {
  const recorded = normalizePushThreatModelAnswers(answers);
  if (recorded === null) return null;
  const body = lf(existingText);
  const open = judgementLines(null).join("\n");
  if (body.split(open).length === 2) return ((n) => (String(existingText).includes("\r\n") ? n.replace(/\n/gu, "\r\n") : n))(body.replace(open, () => judgementLines(recorded).join("\n")));
  if (body.split(PUSH_THREAT_MODEL_UNCHANGED_MARKER).length !== 2) return null;
  const s = body.indexOf(PUSH_THREAT_MODEL_UNCHANGED_MARKER), q4 = `4. ${PUSH_THREAT_MODEL_QUESTIONS[3]}`, rel = body.slice(s).indexOf(q4), e = rel < 0 ? -1 : s + rel + q4.length, sl = e < 0 ? "" : body.slice(s, e);
  if (e < 0 || !sl.includes("Answer each question for this project in plain words (confirm or edit the prefilled answers below), then delete the marker line above. Until then this file reads as the unchanged template.") || !PUSH_THREAT_MODEL_QUESTIONS.every((q, i) => sl.includes(`${i + 1}. ${q}`)) || sl.slice(sl.indexOf(`1. ${PUSH_THREAT_MODEL_QUESTIONS[0]}`)).split("\n").some((l) => !/^[1-4]\. /u.test(l) && !l.startsWith(`   ${PUSH_THREAT_MODEL_PREFILL_TAG}`))) return null;
  return ((n) => (String(existingText).includes("\r\n") ? n.replace(/\n/gu, "\r\n") : n))(`${body.slice(0, s)}${judgementLines(recorded).join("\n")}${body.slice(e)}`);
}

/**
 * C73 S3-A: the typed rewrite. The text of an existing file with ONLY the writer's own earlier ANSWERED block replaced by new answers (the same four, checked by the same rules); everything else stays byte for byte.
 * null unless the file holds that generated answered block exactly once and unedited (the block rebuilt from its own answers must equal what the file holds): an unanswered file is completed, an edited one is never rewritten.
 */
export function rewritePushThreatModelAnswers(existingText, answers) {
  const recorded = normalizePushThreatModelAnswers(answers);
  if (recorded === null) return null;
  const body = lf(existingText);
  const head = judgementLines(recorded)[0];
  const start = body.indexOf(head);
  if (start < 0 || body.indexOf(head, start + 1) >= 0) return null;
  const earlier = [...body.slice(start).matchAll(/^ {3}Answer: (.*)$/gmu)].slice(0, PUSH_THREAT_MODEL_QUESTIONS.length).map((match) => match[1]);
  if (earlier.length !== PUSH_THREAT_MODEL_QUESTIONS.length) return null;
  const old = judgementLines(earlier).join("\n");
  if (!body.slice(start).startsWith(old)) return null;
  const next = `${body.slice(0, start)}${judgementLines(recorded).join("\n")}${body.slice(start + old.length)}`;
  return String(existingText).includes("\r\n") ? next.replace(/\n/gu, "\r\n") : next;
}

/** True while the marker is still there, or the file is the shipped template itself (line endings aside). */
export function isPushThreatModelTemplateUnchanged(fileText, templateText) {
  const body = lf(fileText);
  return body.includes(PUSH_THREAT_MODEL_UNCHANGED_MARKER) || (typeof templateText === "string" && body.trimEnd() === lf(templateText).trimEnd());
}
