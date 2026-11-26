// SPDX-License-Identifier: SUL-1.0
/**
 * C37-ENFORCE-SURGICAL-CRITIC-DELTA: Derives the strictly structural, prose-free `delta-targets.json`
 * manifest (`pipeline.critic-delta-targets.v1`) and private packet `delta-scope.json` for Round >= 2
 * Delta Critic reviews.
 *
 * Contains ZERO finding prose, ZERO Elephant rationale, and ZERO implementor commentary, preserving
 * 100% Critic sandbox isolation (`CRITIC-FAIL-CLOSED`) and anti-contamination compliance.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  CRITIC_DELTA_TARGETS_SCHEMA,
  constrainDeltaVerdictToDiffHunks,
  extractFindingCitations,
} from "./critic-delta-confinement-core.mjs";

export { CRITIC_DELTA_TARGETS_SCHEMA, constrainDeltaVerdictToDiffHunks };
export const DELTA_SCOPE_FILE = "delta-scope.json";

const CRITERION_TOKEN = /\b(AC-\d+|R-\d+|ADR-\d{3,4}|MP-\d+|GIT-\d+)\b/u;
const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u;

/** Extract `{ path, oldStart, oldLines, newStart, newLines }[]` and `changedPaths` from `git diff --unified=0`. */
export function extractGitDiffHunks(root, base, candidate, excludedPaths = new Set()) {
  if (typeof root !== "string" || typeof base !== "string" || typeof candidate !== "string") {
    return { changedPaths: [], diffHunks: [] };
  }
  const res = spawnSync(
    "git",
    ["-C", root, "-c", "core.quotepath=false", "diff", "--unified=0", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", base, candidate],
    { encoding: "utf8", shell: false, timeout: 15_000, maxBuffer: 64 * 1024 * 1024 },
  );
  if (res.status !== 0 || typeof res.stdout !== "string") return { changedPaths: [], diffHunks: [] };

  const changedSet = new Set();
  const diffHunks = [];
  let currentPath = null;
  for (const line of res.stdout.split(/\r?\n/u)) {
    if (line.startsWith("+++ b/")) {
      const p = line.slice("+++ b/".length).trim();
      currentPath = excludedPaths.has(p) ? null : p;
      if (currentPath !== null) changedSet.add(currentPath);
      continue;
    }
    if (line.startsWith("+++ /dev/null")) {
      currentPath = null;
      continue;
    }
    if (line.startsWith("--- a/") && currentPath === null) {
      const oldP = line.slice("--- a/".length).trim();
      if (!excludedPaths.has(oldP)) changedSet.add(oldP);
      continue;
    }
    if (currentPath === null) continue;
    const m = HUNK_HEADER.exec(line);
    if (m !== null) {
      diffHunks.push({
        path: currentPath,
        oldStart: Number(m[1]),
        oldLines: m[2] === undefined ? 1 : Number(m[2]),
        newStart: Number(m[3]),
        newLines: m[4] === undefined ? 1 : Number(m[4]),
      });
    }
  }
  return { changedPaths: [...changedSet].sort(), diffHunks };
}

/** Convert raw parent Critic findings into prose-free structural target coordinates. */
export function sanitizePriorFindingsToTargets(parentPacketId, rawFindings = []) {
  const prefix = typeof parentPacketId === "string" && parentPacketId.length >= 8 ? parentPacketId.slice(0, 12) : "prior";
  const targets = [];
  for (let i = 0; i < (Array.isArray(rawFindings) ? rawFindings.length : 0); i += 1) {
    const f = rawFindings[i];
    if (!f || typeof f !== "object") continue;
    const citations = extractFindingCitations(f);
    const primary = citations[0] ?? { path: null, lineStart: null, lineEnd: null };
    const critMatch = CRITERION_TOKEN.exec(String(f.spec_ref ?? ""));
    targets.push({
      id: `CRF-${prefix}-${i + 1}`,
      severity: ["blocker", "major", "minor"].includes(f.severity) ? f.severity : "major",
      path: primary.path,
      lineStart: primary.lineStart,
      lineEnd: primary.lineEnd,
      criterionId: critMatch ? critMatch[1] : null,
    });
  }
  return targets;
}

/** The sorted, unique paths of a recorded `unreviewedEntries` list; empty for anything that is not a well-formed list (a malformed record narrows nothing and adds nothing). */
function unreviewedPathsOf(entries) {
  if (!Array.isArray(entries)) return [];
  const paths = new Set();
  for (const entry of entries) for (const path of Array.isArray(entry?.paths) ? entry.paths : []) if (typeof path === "string" && path !== "") paths.add(path);
  return [...paths].sort();
}

/** Locate the consumed parent packet whose `candidate.commit === base` to extract structural prior targets. */
export function findConsumedParentFindings(controlRoot, baseCommit) {
  if (typeof controlRoot !== "string" || !existsSync(controlRoot) || typeof baseCommit !== "string") {
    return { parentPacketId: null, findings: [] };
  }
  try {
    for (const name of readdirSync(controlRoot).sort()) {
      if (!/^[a-f0-9]{32}$/u.test(name)) continue;
      const resultPath = join(controlRoot, name, "result.json");
      if (!existsSync(resultPath)) continue;
      const parsed = JSON.parse(readFileSync(resultPath, "utf8"));
      const body = parsed?.body ?? parsed;
      if (body?.candidate?.commit === baseCommit && Array.isArray(body?.verdict?.findings)) {
        // C66 TF1 (3): the entries the round recorded as unreviewed, with the base of the range the round reviewed (the full round-1 range starts there).
        const unreviewed = unreviewedPathsOf(body.unreviewedEntries);
        return { parentPacketId: name, findings: body.verdict.findings, ...(unreviewed.length === 0 || typeof body.reviewRange?.base !== "string" ? {} : { unreviewedPaths: unreviewed, round1Base: body.reviewRange.base }) };
      }
    }
  } catch {
    /* non-fatal */
  }
  return { parentPacketId: null, findings: [] };
}

/** Build the deterministic, prose-free `pipeline.critic-delta-targets.v1` manifest. */
export function deriveCriticDeltaTargets({
  root,
  base,
  candidate,
  round = 2,
  controlRoot = null,
  excludedPaths = new Set(),
  directConsequencePaths = [],
} = {}) {
  let { changedPaths, diffHunks } = extractGitDiffHunks(root, base, candidate, excludedPaths);
  const parent = findConsumedParentFindings(controlRoot, base);
  const targets = sanitizePriorFindingsToTargets(parent.parentPacketId, parent.findings);
  // C66 TF1 (3): the entries a split round left unreviewed enter this delta scope, reviewed against the FULL round-1 range (the base of that round to this candidate), not only the correction
  // diff: their paths join `changedPaths` and their hunks are those of the full range. A path the bound exclusions leave out stays out.
  const unreviewedPaths = (parent.unreviewedPaths ?? []).filter((path) => !excludedPaths.has(path));
  if (unreviewedPaths.length > 0) {
    const full = extractGitDiffHunks(root, parent.round1Base, candidate, excludedPaths);
    const wanted = new Set(unreviewedPaths.filter((path) => full.changedPaths.includes(path)));
    changedPaths = [...new Set([...changedPaths, ...wanted])].sort();
    diffHunks = [...diffHunks.filter((hunk) => !wanted.has(hunk.path)), ...full.diffHunks.filter((hunk) => wanted.has(hunk.path))];
  }
  const core = {
    schema: CRITIC_DELTA_TARGETS_SCHEMA,
    round,
    base,
    candidate,
    parentPacketId: parent.parentPacketId,
    changedPaths,
    directConsequencePaths: [...new Set(directConsequencePaths)].sort(),
    targets,
    diffHunks,
    ...(unreviewedPaths.length === 0 ? {} : { unreviewedPaths }),
  };
  const digestSha256 = createHash("sha256").update(JSON.stringify(core), "utf8").digest("hex");
  return { ...core, digestSha256 };
}

export function writePacketDeltaScope(packetDir, deltaScope) {
  try {
    if (typeof packetDir !== "string" || !deltaScope) return;
    writeFileSync(join(packetDir, DELTA_SCOPE_FILE), `${JSON.stringify(deltaScope, null, 2)}\n`, { mode: 0o600 });
  } catch {
    /* non-fatal */
  }
}

export function readPacketDeltaScope(packetDir) {
  try {
    const p = join(packetDir, DELTA_SCOPE_FILE);
    if (!existsSync(p)) return null;
    const parsed = JSON.parse(readFileSync(p, "utf8"));
    return parsed?.schema === CRITIC_DELTA_TARGETS_SCHEMA ? parsed : null;
  } catch {
    return null;
  }
}
