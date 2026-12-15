// SPDX-License-Identifier: SUL-1.0
/**
 * C37-ENFORCE-DESIGN-AND-READER-DELTA: Generator-stamped readiness-reviewer briefings
 * (`DBG-DESIGN-REVIEW-NOT-GENERATED`) and deterministic diff-only delta artifacts
 * (`scratch/design-review/delta-r<N>.diff`) across Claude Code, Codex, and Antigravity.
 *
 * Top-level module evaluation performs zero filesystem or process I/O.
 */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSyncClosed } from "./sync-process.mjs";
import { inspectAdrDraftBindings } from "./architecture-effective-decisions.mjs";
import { antigravityNativeTierForTaskRoute } from "./dispatch-model-enforcement.mjs";
import { projectFunctionalTaskRoutes } from "./model-role-route-source.mjs";
import { DESIGN_REVIEW_POLICY_ROUNDS, parseDesignReviewReceipt } from "./design-review-receipt.mjs";
import {
  DESIGN_REVIEW_BRIEFING_MARKER,
  claimsDeltaDesignReview,
  stampDesignReviewBriefing,
  verifyDesignReviewBriefing,
} from "./design-review-briefing-verify.mjs";

export {
  DESIGN_REVIEW_BRIEFING_MARKER,
  claimsDeltaDesignReview,
  stampDesignReviewBriefing,
  verifyDesignReviewBriefing,
};

const SAFE_REL_PATH = /^(?![/\\])(?!.*\.\.)(?!.*\/\/)[\x21-\x7e]{1,240}$/u;
const FEATURE_ID = /^[a-z][a-z0-9-]{0,63}$/u;
const HEX_SHA = /^[a-f0-9]{7,40}$/iu;
const PATH_HYGIENE_LINE = "PATH HYGIENE: Cite files using repository-relative paths only (never absolute host paths or file:// URIs) so exported reports pass pre-commit privacy checks.";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

/**
 * Inspect `<root>` for an existing design-review receipt of the active feature (or any feature when `.claude/pipeline-state.json` names it).
 * Returns the repo-relative receipt path when found, else `null`.
 */
export function hasPriorDesignReviewReceipt(root) {
  if (typeof root !== "string" || root === "") return null;
  try {
    const stateFile = join(root, ".claude", "pipeline-state.json");
    let activeFeature = null;
    if (existsSync(stateFile)) {
      const state = JSON.parse(readFileSync(stateFile, "utf8"));
      if (typeof state?.activeFeature === "string" && FEATURE_ID.test(state.activeFeature)) activeFeature = state.activeFeature;
      else if (typeof state?.activeFeature?.id === "string" && FEATURE_ID.test(state.activeFeature.id)) activeFeature = state.activeFeature.id;
    }
    const candidates = activeFeature !== null ? [activeFeature] : [];
    for (const feat of candidates) {
      const reviewDir = join(root, "specs", feat, "review");
      if (!existsSync(reviewDir)) continue;
      const receipts = readdirSync(reviewDir).filter((name) => name.endsWith(".receipt.json")).sort();
      if (receipts.length > 0) return `specs/${feat}/review/${receipts[receipts.length - 1]}`;
    }
  } catch { /* ignore unreadable state */ }
  return null;
}

function computeDeltaDiffText(root, previousCommit, changedPaths) {
  if (changedPaths.length === 0) return "# No bound source document changed; withdrawal-only delta check.\n";
  if (typeof previousCommit === "string" && HEX_SHA.test(previousCommit)) {
    const res = spawnSyncClosed("git", ["-C", root, "diff", "--unified=3", previousCommit, "--", ...changedPaths], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
    if (res.status === 0 && res.stdout.trim() !== "") return res.stdout;
  }
  const fallback = spawnSyncClosed("git", ["-C", root, "diff", "--unified=3", "HEAD~1", "--", ...changedPaths], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
  if (fallback.status === 0 && fallback.stdout.trim() !== "") return fallback.stdout;
  return changedPaths.map((rel) => {
    const content = readFileSync(resolve(root, rel), "utf8");
    return `--- a/${rel}\n+++ b/${rel}\n@@ changed source (${Buffer.byteLength(content, "utf8")} bytes) @@\n${content}`;
  }).join("\n");
}

export function buildDesignReviewBriefing({
  root,
  featureId,
  prdPath,
  specPath,
  companionPaths = [],
  previousPath = null,
  previousCommit = null,
  rulesetSha = "00000000",
  modelId = "<FILL_MODEL>",
  effort = "high",
  outPath = null,
  runner = null,
} = {}) {
  if (!FEATURE_ID.test(String(featureId ?? ""))) return { ok: false, code: "DRB-FEATURE-INVALID", message: `--feature ${JSON.stringify(featureId)} must match ^[a-z][a-z0-9-]{0,63}$` };
  const allPaths = [prdPath, specPath, ...companionPaths];
  if (allPaths.some((p) => typeof p !== "string" || !SAFE_REL_PATH.test(p) || !existsSync(resolve(root, p)))) {
    return { ok: false, code: "DRB-SOURCE-MISSING", message: "every --prd, --spec, and --companion path must be a safe existing repository-relative file" };
  }
  const sourceDigests = new Map(allPaths.map((p) => [p, sha256(readFileSync(resolve(root, p)))]));

  let kind = "initial";
  let round = 1;
  let previousReceiptSha256 = null;
  let bodyLines;
  let deltaDiffPath = null;
  const codexReadOnlyLines = runner === "codex"
    ? ["CODEX READ-ONLY ACCESS: Codex subagents have no separate native Read/Grep/Glob tool; use read-only shell commands (cat, sed -n, rg, head) solely to inspect the bound files above. Do not write, edit, commit, or delegate."]
    : [];

  if (previousPath !== null) {
    if (typeof previousPath !== "string" || !SAFE_REL_PATH.test(previousPath) || !existsSync(resolve(root, previousPath))) {
      return { ok: false, code: "DRB-PREVIOUS-MISSING", message: `--previous ${JSON.stringify(previousPath)} does not exist` };
    }
    const parsed = parseDesignReviewReceipt(readFileSync(resolve(root, previousPath)));
    if (!parsed.ok) return { ok: false, code: parsed.code, message: `previous receipt invalid (${parsed.code})` };
    const earlier = parsed.receipt;
    if (earlier.round >= DESIGN_REVIEW_POLICY_ROUNDS) {
      return { ok: false, code: "DRR-ROUND-CAP", message: `previous receipt is already round ${earlier.round} (max ${DESIGN_REVIEW_POLICY_ROUNDS})` };
    }
    // C66-DR (PO 2026-11-25): a pass over these very documents completes the course; no briefing for another round is made.
    const sameDocuments = allPaths.length === 2 + earlier.sources.companions.length
      && allPaths.every((p) => [earlier.sources.prd, earlier.sources.spec, ...earlier.sources.companions].some((ref) => ref.path === p && ref.sha256 === sourceDigests.get(p)));
    if (earlier.verdict === "pass" && sameDocuments) {
      return { ok: false, code: "DRR-COURSE-COMPLETE", message: "the previous receipt is a pass over unchanged PRD, Spec and companions: the design review course is complete. Next: submit-plan, then present-plan with every receipt so far (initial first). A round after a pass needs a changed document." };
    }
    kind = "delta";
    round = earlier.round + 1;
    previousReceiptSha256 = parsed.sha256;
    const prevMap = new Map([
      [earlier.sources.prd.path, earlier.sources.prd.sha256],
      [earlier.sources.spec.path, earlier.sources.spec.sha256],
      ...earlier.sources.companions.map((c) => [c.path, c.sha256]),
    ]);
    const changedPaths = allPaths.filter((p) => prevMap.get(p) !== sourceDigests.get(p));
    const unchangedPaths = allPaths.filter((p) => prevMap.get(p) === sourceDigests.get(p));
    deltaDiffPath = `scratch/design-review/delta-r${round}.diff`;
    const diffText = computeDeltaDiffText(root, previousCommit, changedPaths);
    mkdirSync(dirname(resolve(root, deltaDiffPath)), { recursive: true });
    writeFileSync(resolve(root, deltaDiffPath), diffText, "utf8");

    bodyLines = [
      `Independent readiness delta check (round ${round} of ${DESIGN_REVIEW_POLICY_ROUNDS}). Construct findings strictly from the prior open IDs and delta diff below.`,
      "",
      `FEATURE: ${featureId}`,
      `PREVIOUS RECEIPT: ${previousPath} (sha256=${previousReceiptSha256})`,
      `PRIOR OPEN BLOCKING FINDINGS: ${earlier.openFindingIds.length > 0 ? earlier.openFindingIds.join(", ") : "none"}`,
      `CHANGED SOURCES: ${changedPaths.length > 0 ? changedPaths.join(" ") : "none"}`,
      `UNCHANGED SOURCES (DO NOT MINT NEW BLOCKING FINDINGS): ${unchangedPaths.length > 0 ? unchangedPaths.join(" ") : "none"}`,
      `DELTA DIFF: ${deltaDiffPath}`,
      "",
      ...codexReadOnlyLines,
      PATH_HYGIENE_LINE,
      `TASK FRAME: project design-readiness; round ${round}; mode delta;`,
      `Ruleset-SHA: ${rulesetSha}; Model: ${modelId}; effort ${effort}.`,
      "- **Tool budget (hard cap, first-class field):** ≤20 tool uses.",
    ];
  } else {
    bodyLines = [
      "Independent readiness full check (round 1). Construct findings strictly from the bound design references below.",
      "",
      `FEATURE: ${featureId}`,
      `PRD: ${prdPath}`,
      `SPEC: ${specPath}`,
      ...(companionPaths.length > 0 ? [`COMPANIONS: ${companionPaths.join(" ")}`] : []),
      "",
      ...codexReadOnlyLines,
      PATH_HYGIENE_LINE,
      "TASK FRAME: project design-readiness; round 1; mode initial;",
      `Ruleset-SHA: ${rulesetSha}; Model: ${modelId}; effort ${effort}.`,
      "- **Tool budget (hard cap, first-class field):** ≤24 tool uses.",
    ];
  }

  const briefingText = stampDesignReviewBriefing(bodyLines.join("\n"), { kind, round, featureId, previousReceiptSha256 });
  const targetRel = outPath ?? `scratch/design-review/readiness-r${round}.briefing.md`;
  if (!SAFE_REL_PATH.test(targetRel) || !targetRel.startsWith("scratch/")) {
    return { ok: false, code: "DRB-OUT-INVALID", message: "--out must be a safe scratch/*.md path" };
  }
  mkdirSync(dirname(resolve(root, targetRel)), { recursive: true });
  writeFileSync(resolve(root, targetRel), briefingText, "utf8");
  return {
    ok: true,
    kind,
    round,
    briefingPath: targetRel,
    deltaDiffPath,
    briefingSha256: sha256(briefingText),
    text: briefingText,
  };
}

const MAX_BOUND_COMPANIONS = 64;
const isInsideRoot = (rootReal, candidate) => candidate === rootReal || candidate.startsWith(rootReal.endsWith(sep) ? rootReal : `${rootReal}${sep}`);

function isBoundRepoEntry(rootReal, relPath, kind) {
  if (typeof relPath !== "string" || !SAFE_REL_PATH.test(relPath)) return false;
  const segments = relPath.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) return false;
  const absolute = join(rootReal, ...segments);
  try {
    const stat = lstatSync(absolute);
    if (stat.isSymbolicLink() || !(kind === "dir" ? stat.isDirectory() : stat.isFile())) return false;
    return isInsideRoot(rootReal, realpathSync(absolute));
  } catch {
    return false;
  }
}

export function discoverBoundDesignCompanions(root, prdPath, specPath) {
  let rootReal;
  try { rootReal = realpathSync(resolve(root)); } catch { return []; }
  const match = /^specs\/([^/]+)\//u.exec(specPath ?? "");
  if (!match) return [];
  const featureDir = `specs/${match[1]}`;
  const found = [];
  for (const dir of [`${featureDir}/design`, featureDir]) {
    const manifest = `${dir}/prospective-architecture.json`;
    if (!isBoundRepoEntry(rootReal, manifest, "file")) continue;
    found.push(manifest);
    const designDoc = `${dir}/design.md`;
    if (isBoundRepoEntry(rootReal, designDoc, "file")) found.push(designDoc);
    const draftsDir = `${dir}/architecture-drafts`;
    if (isBoundRepoEntry(rootReal, draftsDir, "dir")) {
      let entries = [];
      try { entries = readdirSync(join(rootReal, ...draftsDir.split("/"))); } catch { entries = []; }
      for (const name of entries) {
        if (!name.endsWith(".md")) continue;
        const rel = `${draftsDir}/${name}`;
        if (isBoundRepoEntry(rootReal, rel, "file")) found.push(rel);
      }
    }
    try {
      const parsed = JSON.parse(readFileSync(join(rootReal, ...manifest.split("/")), "utf8"));
      if (parsed?.schema === "pipeline.architecture-prospective-materialization.v1" && Array.isArray(parsed.decisions)) {
        for (const row of parsed.decisions) {
          for (const candidate of [row?.proposedMarkdown?.path, row?.proposedSidecar?.path, row?.chatSelection?.path, row?.predecessor?.markdown?.path]) {
            if (isBoundRepoEntry(rootReal, candidate, "file")) found.push(candidate);
          }
          if (isBoundRepoEntry(rootReal, row?.chatSelection?.path, "file")) {
            try {
              const choice = JSON.parse(readFileSync(join(rootReal, ...row.chatSelection.path.split("/")), "utf8"));
              if (isBoundRepoEntry(rootReal, choice?.origin?.path, "file")) found.push(choice.origin.path);
            } catch { /* ignore malformed chatSelection */ }
          }
        }
      }
    } catch { /* ignore malformed prospective manifest */ }
  }
  const excluded = new Set([prdPath, specPath].filter(Boolean));
  return [...new Set(found.filter((path) => !excluded.has(path)))]
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, MAX_BOUND_COMPANIONS);
}

export function checkUnboundAdrDraftsBeforeReview({ root, prdPath, specPath, featureId } = {}) {
  if (typeof root !== "string" || root === "") return { ok: true, unbound: [] };
  const rootAbs = resolve(root);
  const dirs = new Set();
  for (const p of [prdPath, specPath]) {
    if (typeof p === "string" && p.includes("/")) dirs.add(dirname(p.replace(/\\/gu, "/")));
  }
  if (FEATURE_ID.test(String(featureId ?? ""))) dirs.add(`specs/${featureId}`);
  const drafts = inspectAdrDraftBindings({ rootDir: rootAbs, featureDirs: [...dirs] });
  const unbound = drafts.filter((entry) => entry.state === "unbound");
  if (unbound.length === 0) return { ok: true, unbound: [] };
  const featureFolder = existsSync(join(rootAbs, `specs/${featureId}/design/design.md`))
    ? `specs/${featureId}/design`
    : existsSync(join(rootAbs, `specs/${featureId}/design.md`))
      ? `specs/${featureId}`
      : (typeof specPath === "string" && specPath.includes("/") ? dirname(specPath.replace(/\\/gu, "/")) : (FEATURE_ID.test(String(featureId ?? "")) ? `specs/${featureId}` : "specs"));
  const bindScript = fileURLToPath(new URL("../scripts/bind-adr-proposals.mjs", import.meta.url));
  const createAdrScript = fileURLToPath(new URL("../scripts/create-adr.mjs", import.meta.url));
  const bindCmd = `node ${bindScript} --root ${rootAbs} --feature ${featureId} --carrier ${featureFolder}/design.md --selection ${featureFolder}/po-selection.json ${unbound.map((entry) => `--draft ${entry.slug}`).join(" ")}`;
  const discardCmds = unbound.map((entry) => `node ${createAdrScript} --root ${rootAbs} --slug ${entry.slug} --discard --reason "<why it is not wanted>"`).join(" ; ");
  return {
    ok: false,
    unbound,
    stop: {
      code: "ADR-DRAFT-UNBOUND",
      reason: `${unbound.length === 1 ? "an unbound ADR proposal exists" : `${unbound.length} unbound ADR proposals exist`} (${unbound.map((entry) => entry.path).join(", ")}): bind or discard every draft before dispatching the readiness reviewer so Round 1 reviews the bound companions and PO design approval does not pass with drafts left unmaterialized`,
      repair: `Bind ${unbound.length === 1 ? "it" : "them"}: ${bindCmd} (write ${featureFolder}/design.md with a title line first if absent, and save the PO's words in ${featureFolder}/po-selection.json), commit, and run design-review again. Or discard an unwanted draft: ${discardCmds}`,
    },
  };
}

/** C109 (B5): writes the Antigravity native readiness-reviewer request JSON next to the generated briefing. */
export function writeAntigravityDesignReviewRequest({ root, featureId, prdPath, specPath, companions = [], built, scriptsDir, runGit, model = null, deps = {} }) {
  const readFileFn = deps.readFile ?? readFileSync;
  const agyHead = runGit(["rev-parse", "--verify", "HEAD"]) || "0".repeat(40);
  const agyTree = agyHead !== "0".repeat(40) ? (runGit(["rev-parse", `${agyHead}^{tree}`]) || "0".repeat(40)) : "0".repeat(40);
  const reqPaths = [...new Set([prdPath, specPath, ...companions].map((p) => String(p).replace(/\\/gu, "/")).filter((p) => p !== ""))].sort();
  const reqSha = Object.fromEntries(reqPaths.map((p) => {
    try { return [p, createHash("sha256").update(readFileFn(resolve(root, p))).digest("hex")]; }
    catch { return [p, "0".repeat(64)]; }
  }));
  const promptText = String(built.prompt ?? readFileFn(resolve(root, built.briefingPath), "utf8"));
  const dispatchId = `readiness-${String(featureId).toLowerCase().replace(/[^a-z0-9._-]/gu, "-")}-r${built.round}`;
  const requestPath = built.briefingPath.replace(/\.briefing\.md$/u, ".agy-request.json");
  const resolvedModel = typeof model === "string" && model !== ""
    ? model
    : (antigravityNativeTierForTaskRoute("duty.readiness", projectFunctionalTaskRoutes(root, { warn: () => {} })) ?? "flash");
  const payload = {
    packets: [{
      schema: "pipeline.role-dispatch-request.v1",
      dispatchId,
      transport: "antigravity",
      role: "readiness-reviewer",
      prompt: promptText,
      candidate: { commit: agyHead, tree: agyTree },
      requiredPaths: reqPaths,
      requiredPathSha256: reqSha,
      resultDestination: { kind: "return" },
    }],
    TypeName: "readiness-reviewer",
    Role: "Design Readiness Review",
    ...(resolvedModel !== "inherit" ? { Model: resolvedModel } : {}),
    Prompt: promptText,
  };
  (deps.mkdir ?? mkdirSync)(dirname(resolve(root, requestPath)), { recursive: true });
  (deps.writeFile ?? writeFileSync)(resolve(root, requestPath), `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  const prepareScript = join(scriptsDir, "antigravity-native-dispatch-prepare.mjs").replace(/\\/gu, "/");
  return { requestPath, prepareCommand: `node ${prepareScript} prepare --root ${root} --request ${requestPath}`, model: resolvedModel };
}
