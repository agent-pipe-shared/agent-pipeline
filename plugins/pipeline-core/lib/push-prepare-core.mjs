// SPDX-License-Identifier: SUL-1.0
// Moved verbatim from scripts/push-prepare.mjs (candidate 33, slice C33-L3PR1); the script imports and re-exports remoteCommit and keeps its CLI.
// C72b C1 (C28) adds the documentation path classes and the push preparation chain below; both are pure.
import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { boundedCopySafeCommand } from "./copy-safe-command.mjs";
import { resolveRecordedKeyPath, sshIdentityCommand } from "./git-cmd-core.mjs";
import { readPushTransport } from "./machine-plane.mjs";
import { PUSH_THREAT_MODEL_QUESTIONS } from "./push-threat-model-materialize.mjs";
import { spawnSyncClosed } from "./sync-process.mjs";
import { writerCommitSteps } from "./writer-commit-capability.mjs";

export const REMOTE_RE = /^[A-Za-z0-9._-]{1,80}$/u;
export const DESTINATION_RE = /^refs\/heads\/[A-Za-z0-9._/-]{1,200}$/u;
const REMOTE_OBJECT_ID_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
const GITHUB_OWNER_RE = /^(?:https?:\/\/github\.com\/|ssh:\/\/[^@]+@github\.com\/|git@github\.com:)([A-Za-z0-9._-]+)\/[^/\s]+?(?:\.git)?\/?$/u;

export function parseGitHubRemoteOwner(url) {
  if (typeof url !== "string") return null;
  const match = GITHUB_OWNER_RE.exec(url.trim());
  return match ? match[1] : null;
}

export function readActiveGhAccount(deps = {}) {
  try {
    const spawn = deps.ghSpawn ?? spawnSyncClosed;
    const res = spawn("gh", ["auth", "status"], { encoding: "utf8", shell: false, timeout: 3000, maxBuffer: 65536 });
    if (res?.error || res?.status !== 0) return null;
    const text = `${res.stdout ?? ""}\n${res.stderr ?? ""}`;
    const blocks = text.split(/(?=Logged in to github\.com\b)/u);
    let first = null;
    for (const block of blocks) {
      const match = /Logged in to github\.com\s+(?:account|as)\s+([A-Za-z0-9._-]+)/u.exec(block);
      if (!match) continue;
      first ??= match[1];
      if (/Active account:\s*true\b/iu.test(block)) return match[1];
    }
    return first;
  } catch { return null; }
}

const SSH_SHELL_META_RE = /[;&|<>$`\r\n\0]/u;

function firstCommandToken(command) {
  if (command.startsWith('"')) {
    const match = /^"([^"]*)"/u.exec(command);
    return match ? match[1] : null;
  }
  if (command.startsWith("'")) {
    const match = /^'([^']*)'/u.exec(command);
    return match ? match[1] : null;
  }
  const match = /^(\S+)/u.exec(command);
  return match ? match[1] : null;
}

function isOpenSshBatchSafe(command) {
  if (SSH_SHELL_META_RE.test(command) || /\s--$/u.test(command) || /batchmode=/iu.test(command)) return false;
  const token = firstCommandToken(command);
  if (token === null || token === "") return false;
  const base = token.replace(/\\/gu, "/").split("/").pop()?.replace(/^["']|["']$/gu, "").toLowerCase();
  return base === "ssh" || base === "ssh.exe";
}

/** Reads `core.sshCommand` from Git config for `dir` via closed-stdin spawn; returns trimmed single-line string or null. */
export function readConfiguredSshCommand(dir, deps = {}) {
  if (deps.configuredSshCommand === null) return null;
  if (typeof deps.configuredSshCommand === "string") {
    const trimmed = deps.configuredSshCommand.trim();
    return trimmed === "" || /[\r\n\0]/u.test(trimmed) ? null : trimmed;
  }
  if (typeof dir !== "string" || dir === "") return null;
  try {
    const spawn = deps.gitConfigSpawn ?? spawnSyncClosed;
    const res = spawn("git", ["-C", dir, "config", "--get", "core.sshCommand"], {
      encoding: "utf8",
      shell: false,
      timeout: 3000,
      maxBuffer: 16384,
      ...(deps.env !== undefined ? { env: deps.env } : {}),
    });
    if (res?.error || res?.status !== 0 || typeof res.stdout !== "string") return null;
    const trimmed = res.stdout.trim();
    return trimmed === "" || /[\r\n\0]/u.test(trimmed) ? null : trimmed;
  } catch { return null; }
}

/** Env for non-interactive `git ls-remote`: disables terminal prompts and defaults SSH to BatchMode=yes so missing keys fail fast instead of hanging on a passphrase prompt, while respecting configured `core.sshCommand` and `GIT_SSH`. */
export function nonInteractiveLsRemoteEnv(baseEnv = process.env, { hasSshOption = false, configuredSshCommand = null } = {}) {
  const env = { ...(baseEnv ?? {}), GIT_TERMINAL_PROMPT: "0" };
  if (env.GIT_SSH_COMMAND || hasSshOption || env.GIT_SSH) return env;
  const trimmed = typeof configuredSshCommand === "string" ? configuredSshCommand.trim() : "";
  if (trimmed !== "") {
    if (isOpenSshBatchSafe(trimmed)) env.GIT_SSH_COMMAND = `${trimmed} -o BatchMode=yes`;
    return env;
  }
  env.GIT_SSH_COMMAND = "ssh -o BatchMode=yes";
  return env;
}

/**
 * D161: the commit the remote holds at `destination`, or `null` for anything short of one
 * unambiguous answer. A bounded, read-only `git ls-remote`; it never fetches and never writes a
 * ref. A remote-tracking ref is deliberately NOT consulted: it only moves on a fetch, and a
 * repository whose fetch configuration is broken keeps a stale one forever.
 */
export function remoteCommit(dir, remote, destination, deps = {}) {
  if (!REMOTE_RE.test(remote ?? "") || String(remote).startsWith("-")) return null;
  if (!DESTINATION_RE.test(destination ?? "")) return null;
  const spawn = deps.lsRemoteSpawn ?? spawnSyncClosed;
  let sshOption = [];
  if (deps.readPushTransport !== false) {
    try {
      const readTransport = deps.readPushTransport ?? readPushTransport;
      const recorded = readTransport(remote, deps);
      if (recorded?.kind === "ssh-key") {
        const home = typeof deps.homedirFn === "function" ? deps.homedirFn() : homedir();
        const sshCommand = sshIdentityCommand(resolveRecordedKeyPath(recorded.reference, dir, home));
        if (sshCommand !== null) sshOption = ["-c", `core.sshCommand=${sshCommand}`];
      }
    } catch { /* fall back to default git ls-remote */ }
  }
  const baseEnv = deps.env ?? process.env;
  const configuredSshCommand = (sshOption.length > 0 || baseEnv.GIT_SSH_COMMAND || baseEnv.GIT_SSH)
    ? null
    : readConfiguredSshCommand(dir, deps);
  try {
    const result = spawn("git", ["-C", dir, ...sshOption, "ls-remote", "--", remote, destination],
      { encoding: "utf8", shell: false, timeout: 15000, maxBuffer: 65536, env: nonInteractiveLsRemoteEnv(baseEnv, { hasSshOption: sshOption.length > 0, configuredSshCommand }) });
    if (result?.status !== 0 || typeof result.stdout !== "string") return null;
    const matches = result.stdout.split("\n").filter((line) => line !== "").map((line) => line.split("\t"))
      .filter((fields) => fields.length === 2 && fields[1] === destination);
    if (matches.length !== 1 || !REMOTE_OBJECT_ID_RE.test(matches[0][0])) return null;
    return matches[0][0];
  } catch { return null; }
}

/**
 * C72b C1 (C28): the documentation path classes, closed and by path (never by file type beyond `.md`): every Markdown file under `docs/` and the root `README.md` and `CHANGELOG.md`.
 * Nothing else is documentation here: `CLAUDE.md` and `AGENTS.md` steer agents, `project/`, `specs/` (spec, plan, PRD) and the calibration are consumed by gates, and an image or a script under
 * `docs/` is not a Markdown text. No classifier of documentation existed before this one; the close-evidence classes of lib/evidence-carry-forward.mjs name evidence records, a different set.
 */
export const DOCS_ONLY_PATH_PATTERNS = Object.freeze([/^docs\/(?:[^/]+\/)*[^/]+\.md$/u, /^(?:README|CHANGELOG)\.md$/u]);

export function isDocsOnlyPath(path) {
  if (typeof path !== "string" || path === "" || path.startsWith("/") || path.split("/").some((part) => part === ".." || part === "." || part === "")) return false;
  return DOCS_ONLY_PATH_PATTERNS.some((pattern) => pattern.test(path));
}

const PUSH_CHAIN_SCHEMA = "pipeline.push-chain.v1";
const THREAT_MODEL_ANSWERS_FILE = "scratch/push-threat-answers.json";
const nodeCommand = ({ executable = process.execPath, argv }) => boundedCopySafeCommand({ executable, argv }).command;

/**
 * C72b C1 (C28; AC-264 is the closest existing accepted criterion): what is missing before the signature, as ONE ordered chain of agent steps ending in the PO's one signature.
 * Pure: every input is already computed by the report. `promotion` is the repository-mode notice (its typed action and commit steps), `threatModel` is true while the model is missing or unanswered,
 * `verifyAgain` while the Verify evidence no longer binds the head the chain will produce. Returns null when neither the promotion nor the threat model is pending.
 * The signing command and its wait bind the subject of the head the commits above create, so the chain names who prints them (`printedBy`) rather than a command that would be stale.
 */
export function buildPushChain({ promotion = null, threatModel = false, threatModelPath, pipelineState, verifyAgain = false, verifyProduce = null, pushInit, pushInitRange = false, approvePush, gitPush, chat = false } = {}) {
  if (promotion === null && threatModel !== true) return null;
  const steps = [];
  const add = (id, who, text, command = null, extra = {}) => steps.push({ n: steps.length + 1, id, who, text, command, ...extra });
  if (promotion !== null) {
    const [stage, commit] = promotion.commit.steps;
    add("repository-mode-promote", "agent", "Calibration: set repositoryMode to remote-tracked with the one narrow command (no signature; it changes only that value).", nodeCommand({ argv: promotion.action.argv }));
    add("repository-mode-stage", "agent", "Stage the promoted calibration.", stage);
    add("repository-mode-commit", "agent", "Commit the promotion as its own commit (the commit hook admits the one-token change without a signature).", commit);
  }
  if (threatModel === true) {
    add("push-threat-model-answers", "agent", `Write ${THREAT_MODEL_ANSWERS_FILE}: a JSON array of four texts, one answer per question, from the project's design (ask the PO only what the design does not say): ${PUSH_THREAT_MODEL_QUESTIONS.map((question, index) => `${index + 1}. ${question}`).join(" ")}`);
    add("push-threat-model-materialize", "agent", "Record the four answers with the sanctioned writer; it creates the file with the project facts filled in (an existing file with answers, or one edited around its generated block, is never rewritten).", nodeCommand({ argv: [pipelineState, "materialize-push-threat-model", "--answers-file", THREAT_MODEL_ANSWERS_FILE] }));
    const [stage, message, commit] = writerCommitSteps([threatModelPath], "chore(pipeline): commit the materialize-push-threat-model output");
    add("push-threat-model-stage", "agent", "Stage the threat model.", stage);
    add("push-threat-model-message", "agent", message);
    add("push-threat-model-commit", "agent", "Commit the threat model as its own commit.", commit);
  }
  if (verifyAgain === true) add("verify-again", "agent", `Run Verify again: its evidence is bound to the new HEAD (the calibration is not an evidence-only change)${verifyProduce === null ? "; the verify-evidence check's remedy names the exact producer command and its base" : ""}.`, verifyProduce === null ? null : nodeCommand(verifyProduce));
  add("push-init", "agent", `Run push-init: it re-checks everything on the new HEAD and prints the one signing command with its exact wait.${pushInitRange ? " This project has harness/scripts/check-doc-reconciliation.mjs, so push-init also takes --base <ref> --candidate <ref> (the range this candidate is reconciled against)." : ""}`, nodeCommand(pushInit));
  if (!chat) add("sign-and-wait", "human", "Signature: the PO signs the one command push-init prints; the agent starts the printed wait in the same turn and the PO reports nothing back.", null, { printedBy: "push-init" });
  add("approve-push", "agent", "Once the proof has arrived, record the approval.", nodeCommand(approvePush));
  add("git-push", "agent", "Push.", nodeCommand(gitPush));
  return { schema: PUSH_CHAIN_SCHEMA, steps };
}

/** The chain as stderr text: one numbered line per step, its command (when it has one) on the next line. */
export function renderPushChain(chain) {
  return ["Push preparation, in this order (every step is the agent's unless marked [human]):",
    ...chain.steps.flatMap((step) => [`${step.n}. [${step.who}] ${step.text}`, ...(step.command === null ? [] : [`   ${step.command}`])])].join("\n");
}

export function formatCriticBoundVerifyRemedy({ bases = [], closedFeatureIds = [] } = {}) {
  const safeBases = Array.isArray(bases) ? bases : [];
  const closedSet = new Set(Array.isArray(closedFeatureIds) ? closedFeatureIds.filter((id) => typeof id === "string" && id !== "") : []);
  const closedPrefix = safeBases
    .filter((row) => typeof row?.featureId === "string" && closedSet.has(row.featureId))
    .map((row) => `For already-closed feature ${row.featureId}, refresh release Verify evidence via carry-forward instead of starting a new Critic round (a fresh Critic round on a consumed passed package refuses RE-CONSUMED-PACKAGE-PASS): node \${PIPELINE_PLUGIN_ROOT}/scripts/verify-evidence-producer.mjs --root <root> --mode release --critic-packet-id <last-passed-packet-id> --critic-evidence-feature-id ${row.featureId} --out evidence/verify-latest.json. `)
    .join("");
  const publicationBase = "<merge base of HEAD with the publication target>";
  const first = safeBases.length > 0 ? safeBases[0].lastRegisteredCandidate : publicationBase;
  const registered = safeBases.map((row) => ` Feature ${row.featureId} has a registered Critic course through round ${row.lastRegisteredRound}: its preflight base is ${row.lastRegisteredCandidate} (the last registered round's candidate), not the merge base (CCA-PARENT); add --spec specs/${row.featureId}/spec.md and the course selectors of the CCA-PARENT repair.`).join("");
  return `${closedPrefix}run node \${PIPELINE_PLUGIN_ROOT}/scripts/critic-dispatch-preflight.mjs --base ${first} --candidate HEAD (a late-added review unit may use that merge base as its first base), then Verify that exact candidate.${registered} The --evidence file must be a Verify evidence of mode critic: the Verify evidence must be of mode critic (node \${PIPELINE_PLUGIN_ROOT}/scripts/verify-evidence-producer.mjs --root <root> --mode critic --out <file>); push-mode or security evidence is refused (CDP-EVIDENCE-SCHEMA, CDP-EVIDENCE-MODE). If the range contains the handover file or a retained Critic result, first run critic-correction-input-bindings.mjs derive --root <root> --base <base> --head <candidate> --out <file under scratch/> and pass that file as --correction-input-bindings <file> (admit and finalize: review.correctionInputBindings, same value). Optional: the preflight derives the same bindings itself when the flag is omitted (echoed with derived: true); a history-named file in the range is refused early with CDP-HISTORY-IN-RANGE. If the bound Critic verdict is FAIL with only minor findings, the route that lets Verify bind it is the PO's signed residual acceptance, not another Critic round: node \${PIPELINE_PLUGIN_ROOT}/scripts/pipeline-state.mjs approve-residual-acceptance --by <name> --critic-packet <packet-id> (a major finding of past authorship that no commit can correct needs --reason-class uncorrectable-past-authorship, a blocker is never accepted; see the close-feature skill).`;
}

const CRITICAL_PROOF_PATH_RE = /^scratch\/critical-([a-z-]+)-proof-([a-f0-9]+)\.json$/u;
const CRITICAL_MIRROR_ROLES = Object.freeze(["request", "proof", "authority", "signer"]);
const HEX64_RE = /^[a-f0-9]{64}$/u;

function regularFileInScratch(scratchDir, fileName) {
  const target = join(scratchDir, fileName);
  try {
    const stat = lstatSync(target);
    if (!stat.isFile() || stat.isSymbolicLink()) return null;
    return dirname(realpathSync(target)) === scratchDir ? target : null;
  } catch { return null; }
}

function scratchSlotOccupied(path) {
  try { lstatSync(path); return true; } catch (error) { return error?.code !== "ENOENT"; }
}

/** Fail-open archiving of stale `scratch/critical-<kind>-*-<fp>.json` mirror files when preparing a new subject. */
export function archiveStaleCriticalPushMirrors({ root, proofPath, subjectSha256 } = {}) {
  try {
    if (typeof root !== "string" || root === "" || typeof subjectSha256 !== "string" || !HEX64_RE.test(subjectSha256)) return { archived: [] };
    const normalizedProof = typeof proofPath === "string" ? proofPath.replaceAll("\\", "/") : "";
    const match = CRITICAL_PROOF_PATH_RE.exec(normalizedProof);
    if (!match) return { archived: [] };
    const [, kind, fp] = match;
    const rootReal = realpathSync(resolve(root));
    const scratchCandidate = join(rootReal, "scratch");
    const scratchStat = lstatSync(scratchCandidate);
    if (!scratchStat.isDirectory() || scratchStat.isSymbolicLink()) return { archived: [] };
    const scratchDir = realpathSync(scratchCandidate);
    if (regularFileInScratch(scratchDir, `critical-${kind}-proof-${fp}.json`) === null) return { archived: [] };

    let oldSubject = null;
    const requestFile = regularFileInScratch(scratchDir, `critical-${kind}-request-${fp}.json`);
    if (requestFile !== null) {
      try {
        const req = JSON.parse(readFileSync(requestFile, "utf8"));
        if (req?.action?.subjectSha256 === subjectSha256) return { archived: [] };
        if (typeof req?.action?.subjectSha256 === "string" && HEX64_RE.test(req.action.subjectSha256)) oldSubject = req.action.subjectSha256;
      } catch { oldSubject = null; }
    }
    const oldTag = oldSubject !== null ? oldSubject.slice(0, 12) : "stale";
    const archived = [];
    for (const role of CRITICAL_MIRROR_ROLES) {
      const src = regularFileInScratch(scratchDir, `critical-${kind}-${role}-${fp}.json`);
      if (src === null) continue;
      let destName = `critical-${kind}-prev-${oldTag}-${role}-${fp}.json`;
      let n = 1;
      while (scratchSlotOccupied(join(scratchDir, destName))) {
        destName = `critical-${kind}-prev-${oldTag}-${role}-${fp}-${n}.json`;
        n += 1;
      }
      renameSync(src, join(scratchDir, destName));
      archived.push(`scratch/${destName}`);
    }
    return { archived };
  } catch { return { archived: [] }; }
}

