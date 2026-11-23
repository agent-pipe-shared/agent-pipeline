// SPDX-License-Identifier: SUL-1.0
/** Candidate-bound AC-18 map currency for governed public contracts. */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { parseYaml } from "./yaml-lite.mjs";

const OID = /^[0-9a-f]{40,64}$/iu;
const MAP_INDEX = "architecture/map/index.md";
const RECEIPT_PATH = "architecture/design-materialization.json";
const STATE_PATHS = Object.freeze(["project/pipeline-state.json", ".claude/pipeline-state.json"]);

function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function git(rootDir, args, run) {
  const result = run("git", ["-C", rootDir, ...args], { encoding: "utf8", timeout: 10000 });
  return result?.status === 0 && typeof result.stdout === "string" ? result.stdout.trim() : null;
}

function gitShow(rootDir, spec, run) {
  const result = run("git", ["-C", rootDir, "show", spec], { encoding: "utf8", timeout: 10000 });
  return result?.status === 0 && typeof result.stdout === "string" ? result.stdout : null;
}

function latest(rootDir, commit, file, run) {
  return git(rootDir, ["log", "-1", "--format=%H", commit, "--", file], run);
}

function readMaterializationReceipt(projectDir, commit, run) {
  const raw = gitShow(projectDir, `${commit}:${RECEIPT_PATH}`, run);
  if (raw === null || Buffer.byteLength(raw, "utf8") > 262144) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.schema !== "pipeline.architecture-design-materialization.v1"
      || typeof parsed.featureId !== "string" || parsed.featureId.length === 0
      || !Array.isArray(parsed.targets)) return null;
    const targetHashes = new Map();
    for (const target of parsed.targets) {
      if (typeof target?.path === "string" && /^[0-9a-f]{64}$/u.test(target?.sha256 ?? "")) {
        targetHashes.set(target.path, target.sha256);
      }
    }
    return { featureId: parsed.featureId, targetHashes };
  } catch {
    return null;
  }
}

function featureClosedAtCommit(projectDir, commit, featureId, run) {
  for (const statePath of STATE_PATHS) {
    const raw = gitShow(projectDir, `${commit}:${statePath}`, run);
    if (raw === null) continue;
    try {
      const state = JSON.parse(raw);
      if (Array.isArray(state?.closedFeatures) && state.closedFeatures.some((entry) => entry?.id === featureId)) {
        return true;
      }
    } catch { /* ignore unreadable alternate state file */ }
  }
  return false;
}

function coveredByGreenfieldMaterialization({ projectDir, receipt, concept, rawConcept, mapCommit, contract, contractCommit, run }) {
  if (!receipt || typeof rawConcept !== "string") return false;
  const sealedSha = receipt.targetHashes.get(concept);
  if (!sealedSha || sha256(rawConcept) !== sealedSha) return false;
  const existedAtMap = run("git", ["-C", projectDir, "cat-file", "-e", `${mapCommit}:${contract}`], { encoding: "utf8", timeout: 10000 });
  if (existedAtMap?.status === 0) return false;
  if (featureClosedAtCommit(projectDir, contractCommit, receipt.featureId, run)) return false;
  return true;
}

/**
 * The one sanctioned step for a stale map (D208). There is no relief: a comment-only contract change and a
 * map-only commit are exactly as stale as any other change, so the only way out is a covering map commit.
 */
export function architectureMapSanctionedStep(staleContracts = []) {
  const targets = [...new Set(staleContracts.map((entry) => entry?.target).filter((target) => typeof target === "string"))];
  const where = targets.length > 0 ? targets.join(", ") : "architecture/map/<concept>.md";
  const materialized = staleContracts.some((entry) => entry?.materialized === true);
  const editInstruction = materialized
    ? `update the concept map in ${where} under a "## Contract Notes" section below the sealed design header (do not alter the sealed frontmatter or generated heading) so it covers the contract change, commit it, then rebuild the candidate before Critic/Verify`
    : `update the concept map in ${where} so it covers the contract change, commit it, then rebuild the candidate before Critic/Verify`;
  return `${editInstruction} (a stale map stays stale whatever the change was: comment-only changes are not exempt)`;
}

/**
 * The one refusal text every caller shares (guard-push, push-init, the Critic dispatch preflight), so no caller
 * can name only a count again. `lines` is the complete text; `reason` / `remedy` / `staleContracts` are the same
 * content in the pieces a caller needs separately.
 */
export function describeArchitectureCurrencyRefusal(currency) {
  if (!currency?.ok) {
    const reason = `Reason: ${currency?.reason ?? "the architecture map currency could not be determined"}.`;
    return { reason, remedy: null, staleContracts: [], lines: [reason] };
  }
  const rawStale = currency.staleContracts ?? [];
  const staleContracts = rawStale.map(({ contract, target, module }) => ({ contract, target, module }));
  const reason = [
    `${staleContracts.length} declared public contract(s) changed after their concept map:`,
    ...staleContracts.map(({ contract, target }) => `  - ${contract} (concept map: ${target})`),
  ].join("\n");
  const remedy = `Sanctioned step: ${architectureMapSanctionedStep(rawStale)}.`;
  return { reason, remedy, staleContracts, lines: [...reason.split("\n"), remedy] };
}

export function formatArchitectureCurrencyRefusal(currency) {
  return describeArchitectureCurrencyRefusal(currency).lines;
}

export function inspectArchitecturePushCurrency({ projectDir, commit, checkpoint = false, deps = {} } = {}) {
  const run = deps.run ?? spawnSync;
  if (!projectDir || !OID.test(commit ?? "")) return { ok: false, reason: "candidate commit is invalid" };
  const tree = git(projectDir, ["rev-parse", "--verify", `${commit}^{tree}`], run);
  if (!OID.test(tree ?? "")) return { ok: false, reason: "candidate tree is unavailable" };
  const paths = git(projectDir, ["ls-tree", "-r", "--name-only", commit, "--", "architecture/map"], run);
  if (paths === null) return { ok: false, reason: "candidate architecture map cannot be enumerated" };
  // A candidate cannot opt out by deleting a previously committed map. A
  // never-adopted repository remains outside this gate during deferred rollout.
  if (paths === "") {
    const adopted = git(projectDir, ["ls-tree", "-r", "--name-only", commit, "--", "architecture/adoption-state.json"], run);
    const priorIndex = git(projectDir, ["log", "-1", "--format=%H", commit, "--", MAP_INDEX], run);
    if (adopted === null || priorIndex === null) return { ok: false, reason: "candidate architecture adoption history cannot be checked" };
    if (priorIndex !== "") return { ok: false, reason: "candidate architecture map was removed after adoption" };
    if (adopted !== "") {
      const raw = git(projectDir, ["show", `${commit}:architecture/adoption-state.json`], run);
      if (raw === null || Buffer.byteLength(raw, "utf8") > 65536) return { ok: false, reason: "candidate architecture adoption state is unreadable" };
      let state;
      try { state = JSON.parse(raw); } catch { return { ok: false, reason: "candidate architecture adoption state is malformed" }; }
      if (state?.schema !== "pipeline.adoption-state.v1" || state?.state !== "deferred"
        || !Array.isArray(state.scope) || state.scope.some((scope) => typeof scope !== "string" || scope.length === 0)) {
        return { ok: false, reason: "candidate architecture adoption state requires a map" };
      }
    }
    return { ok: true, applicable: false, commit, tree, stalenessDebt: [] };
  }
  const index = git(projectDir, ["show", `${commit}:${MAP_INDEX}`], run);
  if (index === null) return { ok: false, reason: "candidate architecture map index is missing" };
  const receipt = readMaterializationReceipt(projectDir, commit, run);
  const stale = [];
  const concepts = paths.split("\n").filter((p) => /^architecture\/map\/[^/]+\.md$/u.test(p) && p !== MAP_INDEX);
  if (concepts.length === 0) return { ok: false, reason: "candidate architecture map has no concepts" };
  for (const concept of concepts) {
    const raw = gitShow(projectDir, `${commit}:${concept}`, run);
    const frontmatter = raw?.match(/^---\r?\n([\s\S]*?)\r?\n---/u)?.[1];
    if (!frontmatter) return { ok: false, reason: "candidate architecture concept cannot be parsed" };
    let data;
    try { data = parseYaml(frontmatter); } catch { return { ok: false, reason: "candidate architecture concept cannot be parsed" }; }
    if (!Array.isArray(data?.publicContracts)) return { ok: false, reason: "candidate architecture contract list is invalid" };
    const mapCommit = latest(projectDir, commit, concept, run);
    if (!OID.test(mapCommit ?? "")) return { ok: false, reason: "candidate architecture concept history is unavailable" };
    for (const contract of data.publicContracts) {
      if (typeof contract !== "string" || !contract || contract.includes("..")) return { ok: false, reason: "candidate architecture contract path is invalid" };
      // A directory wildcard is an ownership declaration, not a single
      // versioned public API. Requiring a concept edit for every item file
      // would turn ordinary backlog intake into a stale-map signal.
      if (contract.includes("*") || !(/\.(?:[cm]?js|tsx?)$/u.test(contract) || /(?:^|\/)schemas?\/[^/]+\.json$/u.test(contract) || /\.schema\.json$/u.test(contract))) continue;
      const contractCommit = latest(projectDir, commit, contract, run);
      if (!OID.test(contractCommit ?? "")) return { ok: false, reason: "declared public contract is missing from candidate" };
      const covered = run("git", ["-C", projectDir, "merge-base", "--is-ancestor", contractCommit, mapCommit], { encoding: "utf8", timeout: 10000 });
      if (covered?.status === 1) {
        if (coveredByGreenfieldMaterialization({ projectDir, receipt, concept, rawConcept: raw, mapCommit, contract, contractCommit, run })) continue;
        stale.push({ type: "architecture-map-stale", module: data.id, target: concept, contract, contractCommit, mapCommit, ...(receipt ? { materialized: true } : {}) });
      }
      else if (covered?.status !== 0) return { ok: false, reason: "architecture map ancestry cannot be verified" };
    }
  }
  return { ok: true, applicable: true, commit, tree, stale: stale.length > 0, stalenessDebt: checkpoint ? stale : [], staleContracts: stale };
}
