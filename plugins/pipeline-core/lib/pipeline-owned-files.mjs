// SPDX-License-Identifier: SUL-1.0
/**
 * PF-31, PF-36, PF-40 (D56 (2)): files the Pipeline itself writes into the working tree.
 *
 * The governed slice queue (`specs/<feature>/slice-queue.json`) is written by a dispatch binding. An
 * older build also wrote the guard-override audit log into the tree on a signed push; a current build
 * writes it under the common Git directory (`lib/guard-override-ledger.mjs`), so in the tree it is only
 * that older build's leftover. Each then makes the tree dirty, and the
 * Pipeline's own clean-tree checks refused with a bare "commit or stash". The checks stay strict, so a
 * push candidate still binds every file; a refusal now recognizes these files and names the one
 * sanctioned command that commits exactly them, `scripts/commit-pipeline-owned.mjs`.
 */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { RESUME_HINT_PATH, anyResumeHintConsumptionReceipt } from "./resume-hint-receipt.mjs";
import { WRITER_COMMIT_SCHEMA, writerCommitMac, writerCommitStoreDir } from "./protected-test-paths.mjs";
import { LEGACY_GUARD_AUDIT, NEUTRAL_GUARD_AUDIT, resolveAuthorityArtifactPath } from "./project-authority.mjs";

export const COMMIT_PIPELINE_OWNED_SCRIPT = fileURLToPath(new URL("../scripts/commit-pipeline-owned.mjs", import.meta.url));
const RESUME_HINT_SCRIPT = fileURLToPath(new URL("../scripts/resume-hint.mjs", import.meta.url));
const QUEUE = /^specs\/[A-Za-z0-9][A-Za-z0-9._-]*\/slice-queue\.json$/u;
const AUDIT = new Set([NEUTRAL_GUARD_AUDIT, LEGACY_GUARD_AUDIT]);

export function isPipelineOwnedPath(path) {
  return typeof path === "string" && (QUEUE.test(path) || AUDIT.has(path));
}

// D3: the feature package's own files, written by the close route before the signing ceremony. They are owned
// only when the caller supplies the repository root and the dirty bytes are exactly what State already binds:
// the Result file with the digest `continuity.authority.result` carries (the result bootstrap's canonical
// fence), the package manifest when it is a valid-shaped manifest of the feature State is closing (the signed
// reconcile's postimage). Any other edit of those paths is a person's work and stays foreign.
const FEATURE_FILE = /^(specs\/[A-Za-z0-9][A-Za-z0-9._-]*)\/(lifecycle\.json|result\.md)$/u;

function featurePackageFileOwned(root, path) {
  const match = FEATURE_FILE.exec(path);
  if (!match) return false;
  try {
    const state = JSON.parse(readFileSync(resolveAuthorityArtifactPath("state", { rootDir: root }).path, "utf8"));
    const authority = state?.continuity?.authority;
    const bytes = readFileSync(join(root, path));
    if (match[2] === "result.md") {
      return authority?.result?.path === path && authority.result.sha256 === createHash("sha256").update(bytes).digest("hex");
    }
    const manifest = JSON.parse(bytes.toString("utf8"));
    return manifest?.schema === "pipeline.feature-package.v1" && typeof authority?.prd?.path === "string"
      && dirname(authority.prd.path) === match[1] && manifest.feature?.id === state.continuity.featureId;
  } catch { return false; }
}

// C114 P0-2/P0-3: untracked Pipeline-written close/evidence artifacts admitted in both Stage-0 commits and Critic carry-forward.
// Strictly untracked regular non-symlink files on disk (never modified tracked files or foreign paths).
const UNTRACKED_BROWSER_REPORT = /^specs\/([A-Za-z0-9][A-Za-z0-9._-]*)\/evidence\/([^/]+)$/u;
const BROWSER_REPORT_NAME = /browser[-_ ]?(?:verif|check|report|smoke)[^/]*\.(?:md|json)$/iu;
function untrackedCloseArtifactOwned(root, path) {
  if (typeof root !== "string" || typeof path !== "string") return false;
  try {
    const file = join(root, path);
    const info = lstatSync(file);
    if (!info.isFile() || info.isSymbolicLink() || info.size === 0) return false;
    if (path === "project/push-threat-model.md") {
      if (info.size > 1024 * 1024) return false;
      return /^#\s+\S/mu.test(readFileSync(file, "utf8"));
    }
    if (path === "telemetry/costs.md") return info.size <= 1024 * 1024;
    const match = UNTRACKED_BROWSER_REPORT.exec(path);
    if (!match || !BROWSER_REPORT_NAME.test(match[2]) || info.size > 4 * 1024 * 1024) return false;
    const state = JSON.parse(readFileSync(resolveAuthorityArtifactPath("state", { rootDir: root }).path, "utf8"));
    const activeId = state?.activeFeature?.id ?? state?.continuity?.featureId ?? null;
    return typeof activeId === "string" && activeId !== "" && match[1] === activeId;
  } catch { return false; }
}

/**
 * C75 L2 (R-8 follow-up): the subset of `paths` the materialization wrote: a path an HMAC-authenticated record of the writer `pipeline-state.mjs materialize-architecture` (the writer-commit store under
 * the git common directory) lists with the sha256 of the bytes now on disk. The same rule `scripts/commit-pipeline-owned.mjs` applies when it commits them (that script still holds its own copy; a library file
 * never imports a script, so the shared home is here). A record that cannot be read or authenticated, a symlink and an edited file grant nothing.
 */
const MATERIALIZE_WRITER = "pipeline-state.mjs materialize-architecture";
export const APPROVE_PLAN_WRITER = "pipeline-state.mjs approve-plan";
export const isW3P2ApprovePlanPath = (path) =>
  path === "architecture/boundary-policy.json"
  || /^docs\/adr\/\d{4}-[a-z0-9][a-z0-9-]*\.(?:md|json)$/u.test(path)
  || /^project\/architecture-chat-selections\/\d{4}-[a-z0-9][a-z0-9-]*\.json$/u.test(path);

/**
 * C75 AI (V10): materialize-architecture moves the signed ADR drafts to docs/adr/materialized (lib/architecture-prospective-materialization.mjs materializedDraftPath, which this mirrors). The new copy
 * is an ordinary written file of the writer's record; the DELETED draft path has no bytes to record, so it is the writer's output only when ALL of this holds: it is a docs/adr/draft-<slug>.md|json path,
 * it is gone from the work tree, the writer's authenticated record (`armed`, a set of `path NUL sha256`) lists its materialized copy with the digest now on disk, and the draft at HEAD is byte for byte that copy.
 * Nothing else is admitted by this rule: a deletion without an identical armed copy stays foreign.
 */
const MOVED_DRAFT = /^docs\/adr\/draft-[a-z0-9][a-z0-9-]*\.(?:md|json)$/u;
export const movedDraftTarget = (path) => path.replace(/^docs\/adr\/draft-/u, "docs/adr/materialized/draft-");
export function deletedMovedDrafts(root, paths, armed, spawn = spawnSync) {
  return paths.filter((path) => {
    if (!MOVED_DRAFT.test(path)) return false;
    try {
      try { lstatSync(join(root, path)); return false; } catch (error) { if (error?.code !== "ENOENT") return false; }
      const moved = movedDraftTarget(path), file = join(root, moved), info = lstatSync(file);
      if (!info.isFile() || info.isSymbolicLink()) return false;
      const digest = createHash("sha256").update(readFileSync(file)).digest("hex");
      if (!armed.has(`${moved}\0${digest}`)) return false;
      const head = spawn("git", ["-C", root, "cat-file", "blob", `HEAD:${path}`], { maxBuffer: 4 * 1024 * 1024, timeout: 15000 });
      return head?.status === 0 && Buffer.isBuffer(head.stdout) && createHash("sha256").update(head.stdout).digest("hex") === digest;
    } catch { return false; }
  });
}
function materializedOutputPaths(root, paths, spawn = spawnSync) {
  try {
    const store = writerCommitStoreDir(root, { spawn });
    if (store === null || !existsSync(join(store, "mac.key"))) return [];
    const keyHex = readFileSync(join(store, "mac.key"), "utf8").trim();
    if (!/^[a-f0-9]{64}$/u.test(keyHex)) return [];
    const armed = new Set();
    for (const name of readdirSync(store).filter((entry) => entry.endsWith(".json")).sort()) {
      try {
        const record = JSON.parse(readFileSync(join(store, name), "utf8"));
        const isMaterialize = record?.writer === MATERIALIZE_WRITER;
        const isApprovePlan = record?.writer === APPROVE_PLAN_WRITER;
        if (record?.schema !== WRITER_COMMIT_SCHEMA || (!isMaterialize && !isApprovePlan) || !Array.isArray(record.entries) || record.mac !== writerCommitMac(keyHex, record)) continue;
        for (const entry of record.entries) {
          if (typeof entry?.path === "string" && /^[a-f0-9]{64}$/u.test(entry.sha256 ?? "") && (isMaterialize || isW3P2ApprovePlanPath(entry.path))) {
            armed.add(`${entry.path}\0${entry.sha256}`);
          }
        }
      } catch { /* a record that cannot be read or authenticated grants nothing */ }
    }
    const written = paths.filter((path) => {
      try {
        const file = join(root, path);
        const info = lstatSync(file);
        return info.isFile() && !info.isSymbolicLink() && armed.has(`${path}\0${createHash("sha256").update(readFileSync(file)).digest("hex")}`);
      } catch { return false; }
    });
    return [...written, ...deletedMovedDrafts(root, paths.filter((path) => !written.includes(path)), armed, spawn)];
  } catch { return []; }
}

/** The paths of `git status --porcelain` (v1) output; a rename yields both its sides. A caller may have trimmed
 * the output, which drops the first line's leading blank status column, so one or two status columns are read. */
export function porcelainPaths(status) {
  const paths = [];
  for (const line of String(status ?? "").split("\n")) {
    const match = /^[ MADRCUT?!]{1,2} (.+)$/u.exec(line);
    if (!match) continue;
    paths.push(...match[1].replace(/^"(.*)"$/u, "$1").split(" -> "));
  }
  return paths;
}

/** owned: the Pipeline's own dirty files; others: everything else that is dirty. */
export function classifyDirtyTree(status, root = null, { withMaterialized = false } = {}) {
  const paths = porcelainPaths(status);
  const untrackedSet = new Set(porcelainPaths(String(status ?? "").split("\n").filter((line) => line.startsWith("?? ")).join("\n")));
  const owned = (path) => isPipelineOwnedPath(path) || (typeof root === "string" && (featurePackageFileOwned(root, path) || (untrackedSet.has(path) && untrackedCloseArtifactOwned(root, path))));
  // C75 L2 (R-8 follow-up): the files the materialization wrote are the Pipeline's own too, where an authenticated writer-commit record lists the path with the digest on disk
  // (`commit-pipeline-owned.mjs` commits exactly those); a clean-tree refusal (`withMaterialized`, set by the two remedy functions only) no longer calls them foreign. The command's own classification keeps them apart (its materialization step).
  const rest = paths.filter((path) => !owned(path));
  const materialized = new Set(withMaterialized && typeof root === "string" && rest.length > 0 ? materializedOutputPaths(root, rest) : []);
  return { owned: paths.filter((path) => owned(path) || materialized.has(path)), others: rest.filter((path) => !materialized.has(path)) };
}

/**
 * C55/C70: whether `project/resume-hint.json` is a regular non-link file, strictly untracked (`??` and nothing else
 * from `git status --porcelain=v1 -- <path>`), whose current card digest a consumption receipt matches. Removes nothing.
 * Tracked or unconsumed cards answer false.
 */
export function isConsumedUntrackedResumeHint(root, deps = {}) {
  const target = resolve(root, RESUME_HINT_PATH);
  if (!existsSync(target)) return false;
  let stat;
  try { stat = lstatSync(target); } catch { return false; }
  if (!stat.isFile() || stat.isSymbolicLink()) return false;
  const runGit = deps.runGit ?? ((args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8", shell: false, timeout: 5000 }));
  const status = runGit(["status", "--porcelain=v1", "--", RESUME_HINT_PATH]);
  if (status?.status !== 0) return false;
  const lines = String(status.stdout ?? "").split(/\r?\n/u).filter(Boolean);
  if (lines.length !== 1 || lines[0] !== `?? ${RESUME_HINT_PATH}`) return false;
  const receipt = (deps.anyConsumptionReceiptFn ?? anyResumeHintConsumptionReceipt)({ rootDir: root });
  return receipt?.outcome === "found";
}

/** Removes the consumed, untracked resume hint (see `isConsumedUntrackedResumeHint`); true iff it was removed. */
export function discardConsumedUntrackedResumeHint(root, deps = {}) {
  if (!isConsumedUntrackedResumeHint(root, deps)) return false;
  rmSync(resolve(root, RESUME_HINT_PATH), { force: true });
  return true;
}

/** The remedy a clean-tree refusal names, or null when the dirt is not only the Pipeline's own. */
export function pipelineOwnedRemedy(status, root) {
  const { owned, others } = classifyDirtyTree(status, root, { withMaterialized: true });
  if (!owned.length || others.length) return null;
  return `only the Pipeline's own state files are uncommitted (${owned.join(", ")}); commit exactly them with: node ${COMMIT_PIPELINE_OWNED_SCRIPT} --root ${root} --agent (an agent session: records the AI-Assisted provenance; a PO terminal commit uses --human instead)`;
}

/** D3: the remedy of a clean-tree refusal, never null for a dirty tree: the one command that commits the Pipeline's
 * own files, or, when other files are dirty, the command that lists them and the order to follow. */
export function cleanTreeRemedy(status, root) {
  const owned = pipelineOwnedRemedy(status, root);
  if (owned !== null) return owned;
  const { owned: own, others } = classifyDirtyTree(status, root, { withMaterialized: true });
  if (!others.length) return null;
  if (others.length === 1 && !own.length && String(status).split("\n").some((line) => line.trim() === `?? ${RESUME_HINT_PATH}`)) {
    return `the only uncommitted file is ${RESUME_HINT_PATH}, a resume hint that has not been consumed yet: read it with \`node ${RESUME_HINT_SCRIPT} inspect --root ${root}\`, then consume it with \`node ${RESUME_HINT_SCRIPT} consume --session-id onboarding --root ${root}\` (any fixed id works; a later query with the same --session-id onboarding reads the receipt; a consumed, untracked hint is removed by the check itself) or discard it with \`node ${RESUME_HINT_SCRIPT} discard --root ${root}\``;
  }
  return `these uncommitted files are not the Pipeline's own (${others.join(", ")}): list them with \`git status --short\`, then commit or stash them`
    + (own.length ? `; afterwards commit the Pipeline's own files (${own.join(", ")}) with: node ${COMMIT_PIPELINE_OWNED_SCRIPT} --root ${root} --agent` : "");
}
