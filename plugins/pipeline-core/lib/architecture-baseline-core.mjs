// SPDX-License-Identifier: SUL-1.0
/**
 * Architecture baseline assessment of scripts/architecture-baseline.mjs (candidate 33, layering slice C33-L3AR2): the schema and status
 * constants, the five significance axes, the evaluator, the decision summary compiler and the decision validator, moved here
 * byte-identically so that lib files no longer import the script. The script imports from this file, re-exports every name it exported
 * before and keeps the CLI (parseArgs, printHelp, main).
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { validateAgainstSchema } from "./schema-lite.mjs";
import { fileURLToPath } from "node:url";
import { inspectEffectiveArchitectureDecisions, validateArchitectureDecisionSidecar } from "./architecture-effective-decisions.mjs";

export const SCHEMA_BASELINE_RESULT = "pipeline.architecture-baseline-result.v1";
export const SCHEMA_DECISION = "pipeline.architecture-decision.v1";
export const SCHEMA_DECISION_V2 = "pipeline.architecture-decision.v2";
export const SCHEMA_DECISION_SUMMARY = "pipeline.architecture-decisions-summary.v1";

export const STATUS_INITIAL_ADR_REQUIRED = "initial-adr-required";
export const STATUS_BASELINE_SUFFICIENT = "architecture-baseline-sufficient";
export const STATUS_NO_MATERIAL_DECISION = "no-material-architecture-decision";

/**
 * 5 Deterministic Significance Axes from Issue #99 & Spec §7.1.
 */
export const SIGNIFICANCE_AXES = Object.freeze([
  {
    id: "system-structure-or-boundaries",
    name: "System structure or component boundaries",
    description: "Changes to component layout, exported module boundaries, inter-module dependency graph, public APIs, or architecture profiles."
  },
  {
    id: "runtime-framework-dependency-storage-integration",
    name: "Runtime, framework, dependency, storage, or integration strategy",
    description: "Changes to language runtimes, package dependencies, storage persistence, database schemas/migrations, or integration adapters."
  },
  {
    id: "deployment-and-execution-environment",
    name: "Deployment and execution environment",
    description: "Changes to execution runners, host requirements, external adapters, container specifications, or CI/CD pipelines."
  },
  {
    id: "quality-attributes",
    name: "Quality attributes",
    description: "Changes impacting security, privacy, reliability, portability, or performance policies and infrastructure."
  },
  {
    id: "costly-risky-or-hard-to-reverse",
    name: "Choices that are costly, risky, or hard to reverse",
    description: "Changes involving public contract freezes, wire protocols, breaking schema migrations, licenses, or irreversible architectural commitments."
  }
]);

export function normalizePath(filePath) {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}

export function isNonMaterialPath(filePath) {
  const normalized = normalizePath(filePath);
  // Tests, scratch, evidence, markdown docs outside ADRs/architecture
  if (
    normalized.startsWith("scratch/") ||
    normalized.startsWith("evidence/") ||
    normalized.startsWith("backlog/evidence/") ||
    /^(?:specs\/[^/]+\/evidence\/)/.test(normalized) ||
    normalized.endsWith(".test.mjs") ||
    normalized.endsWith(".test.js") ||
    normalized.endsWith(".test.ts") ||
    normalized.endsWith(".spec.mjs") ||
    normalized.endsWith(".spec.js") ||
    normalized.endsWith(".spec.ts") ||
    normalized.includes("/fixtures/") ||
    normalized.startsWith("fixtures/")
  ) {
    return true;
  }
  // Markdown docs outside adr/architecture
  if (
    normalized.endsWith(".md") &&
    !normalized.startsWith("docs/adr/") &&
    !normalized.includes("architecture") &&
    !normalized.includes("contract") &&
    !normalized.includes("guardrail") &&
    !normalized.includes("policy")
  ) {
    return true;
  }
  return false;
}

/**
 * Evaluates which of the 5 significance axes match a given set of file paths.
 * @param {string[]} files
 * @param {object} [options]
 * @returns {{ axesEvaluated: Array, matches: Array }}
 */
export function evaluateSignificanceAxes(files, options = {}) {
  const matches = [];
  const triggeredAxisIds = new Set();

  for (const rawPath of files) {
    const p = normalizePath(rawPath);

    // Skip non-material paths
    if (isNonMaterialPath(p)) {
      continue;
    }

    // Axis 1: System structure or component boundaries
    if (
      p.startsWith("contracts/") ||
      p.startsWith("api/") ||
      p.startsWith("interfaces/") ||
      p.startsWith("schemas/") ||
      p.startsWith("project/architecture-") ||
      p.includes("architecture-profile") ||
      p.includes("module-inventory") ||
      p === "docs/adr/0063-repository-directory-contract.md" ||
      /(?:^|\/)index\.(?:mjs|js|ts|jsx|tsx)$/.test(p) ||
      (p === "package.json" && options.packageJsonBoundaryChange)
    ) {
      triggeredAxisIds.add("system-structure-or-boundaries");
      matches.push({
        axis: "system-structure-or-boundaries",
        path: p,
        reason: "Component boundary, public interface, module export, or architecture layout changed"
      });
    }

    // Axis 2: Runtime, framework, dependency, storage, or integration strategy
    if (
      p === "package.json" ||
      p === "package-lock.json" ||
      p === "pnpm-lock.yaml" ||
      p === "yarn.lock" ||
      p === "bun.lockb" ||
      p === "Cargo.toml" ||
      p === "Cargo.lock" ||
      p === "go.mod" ||
      p === "go.sum" ||
      p === "requirements.txt" ||
      p === "pyproject.toml" ||
      p === "Gemfile" ||
      p === "pom.xml" ||
      p === "build.gradle" ||
      p === ".nvmrc" ||
      p === ".node-version" ||
      p.startsWith("prisma/") ||
      p.startsWith("migrations/") ||
      p.startsWith("sql/") ||
      p.startsWith("db/") ||
      p.startsWith("orm/") ||
      p.endsWith(".sql") ||
      p.includes("/adapters/") ||
      p.startsWith("adapters/") ||
      p.startsWith("integrations/")
    ) {
      triggeredAxisIds.add("runtime-framework-dependency-storage-integration");
      matches.push({
        axis: "runtime-framework-dependency-storage-integration",
        path: p,
        reason: "Dependency manifest, storage persistence, runtime version, or integration adapter changed"
      });
    }

    // Axis 3: Deployment and execution environment
    if (
      p.startsWith(".github/") ||
      p === ".gitlab-ci.yml" ||
      p.startsWith(".circleci/") ||
      p === "Jenkinsfile" ||
      p.startsWith("Dockerfile") ||
      p.startsWith("Containerfile") ||
      p.startsWith("docker-compose") ||
      p.startsWith("k8s/") ||
      p.startsWith("helm/") ||
      p.startsWith("terraform/") ||
      p === "guard-config.json" ||
      p.startsWith("project/guard-config") ||
      p.startsWith(".agents/") ||
      p.startsWith(".claude/") ||
      p.startsWith("runners/") ||
      p === "hooks.json" ||
      p.endsWith("hooks.json")
    ) {
      triggeredAxisIds.add("deployment-and-execution-environment");
      matches.push({
        axis: "deployment-and-execution-environment",
        path: p,
        reason: "Deployment pipeline, container definition, runner configuration, or execution boundary changed"
      });
    }

    // Axis 4: Quality attributes
    if (
      p.startsWith("guardrails/") ||
      p.startsWith("policies/") ||
      p.startsWith("security/") ||
      p.startsWith("auth/") ||
      p.startsWith("crypto/") ||
      p.startsWith("telemetry/") ||
      p.startsWith("metrics/") ||
      p.startsWith("monitoring/")
    ) {
      triggeredAxisIds.add("quality-attributes");
      matches.push({
        axis: "quality-attributes",
        path: p,
        reason: "Security policy, guardrail, privacy control, crypto configuration, or telemetry metric changed"
      });
    }

    // Axis 5: Choices that are costly, risky, or hard to reverse
    if (
      p.startsWith("LICENSE") ||
      p.startsWith("COPYING") ||
      p.includes("contract-freeze") ||
      p.startsWith("freeze/") ||
      p.endsWith(".proto") ||
      p.endsWith(".thrift") ||
      p.endsWith(".avro") ||
      p.startsWith("idl/") ||
      p.includes("deprecation")
    ) {
      triggeredAxisIds.add("costly-risky-or-hard-to-reverse");
      matches.push({
        axis: "costly-risky-or-hard-to-reverse",
        path: p,
        reason: "License, public contract freeze, wire protocol IDL, or irreversible commitment changed"
      });
    }
  }

  const axesEvaluated = SIGNIFICANCE_AXES.map((axis) => ({
    id: axis.id,
    name: axis.name,
    triggered: triggeredAxisIds.has(axis.id)
  }));

  return { axesEvaluated, matches };
}

/**
 * Checks whether baseline ADRs exist in the repository covering architectural decisions.
 * @param {string} root
 * @returns {{ hasBaseline: boolean, count: number, acceptedCount: number, adrs: Array }}
 */
export function checkBaselineAdrs(root) {
  const adrDir = path.join(root, "docs", "adr");
  if (!fs.existsSync(adrDir)) {
    return { hasBaseline: false, count: 0, acceptedCount: 0, adrs: [] };
  }

  let entries = [];
  try {
    entries = fs.readdirSync(adrDir);
  } catch {
    return { hasBaseline: false, count: 0, acceptedCount: 0, adrs: [] };
  }

  const adrs = [];
  for (const entry of entries) {
    if (entry.endsWith(".md") || entry.endsWith(".json")) {
      const fullPath = path.join(adrDir, entry);
      try {
        const content = fs.readFileSync(fullPath, "utf8");
        let status = "unknown";
        let id = entry.replace(/\.(?:md|json)$/, "");

        if (entry.endsWith(".json")) {
          try {
            const parsed = JSON.parse(content);
            if (parsed.status) status = parsed.status;
            if (parsed.id) id = parsed.id;
          } catch {
            // ignore malformed json
          }
        } else {
          const statusMatch = /\b(?:status|Status)\b[\s:*]+["']?([a-z]+)["']?/i.exec(content);
          if (statusMatch) {
            status = statusMatch[1].toLowerCase();
          }
        }

        adrs.push({ id, file: entry, status });
      } catch {
        // ignore unreadable file
      }
    }
  }

  const acceptedCount = adrs.filter((a) => a.status === "accepted").length;
  const hasBaseline = acceptedCount > 0;

  return {
    hasBaseline,
    count: adrs.length,
    acceptedCount,
    adrs
  };
}

/**
 * Retrieves changed files using git diff inside root.
 */
export function getChangedFilesFromGit(root, options = {}) {
  const { diff, from, through } = options;
  const execOptions = { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] };

  try {
    if (from && through) {
      const out = execFileSync("git", ["diff", "--name-only", from + ".." + through], execOptions);
      return out.split("\n").map((s) => s.trim()).filter(Boolean);
    }
    if (diff) {
      const out = execFileSync("git", ["diff", "--name-only", diff], execOptions);
      return out.split("\n").map((s) => s.trim()).filter(Boolean);
    }

    const diffHead = execFileSync("git", ["diff", "--name-only", "HEAD"], execOptions);
    const untracked = execFileSync("git", ["status", "--porcelain"], execOptions);
    const files = new Set(diffHead.split("\n").map((s) => s.trim()).filter(Boolean));

    for (const line of untracked.split("\n")) {
      const trimmed = line.trim();
      if (trimmed) {
        const p = trimmed.slice(3).trim();
        if (p) files.add(p);
      }
    }

    return Array.from(files);
  } catch {
    return [];
  }
}

/**
 * Evaluates architecture baseline assessment against a repo root and changed files.
 * @param {object} options
 * @param {string} [options.root]
 * @param {string} [options.diff]
 * @param {string} [options.from]
 * @param {string} [options.through]
 * @param {string[]} [options.files]
 * @returns {object} pipeline.architecture-baseline-result.v1
 */
export function evaluateArchitectureBaseline(options = {}) {
  const root = options.root ? path.resolve(options.root) : process.cwd();
  const files = options.files ?? getChangedFilesFromGit(root, options);

  const { axesEvaluated, matches } = evaluateSignificanceAxes(files, options);

  let status = STATUS_NO_MATERIAL_DECISION;
  let recommendation = STATUS_NO_MATERIAL_DECISION;

  if (matches.length > 0) {
    const baselineInfo = checkBaselineAdrs(root);
    if (baselineInfo.hasBaseline) {
      status = STATUS_BASELINE_SUFFICIENT;
      recommendation = STATUS_BASELINE_SUFFICIENT;
    } else {
      status = STATUS_INITIAL_ADR_REQUIRED;
      recommendation = STATUS_INITIAL_ADR_REQUIRED;
    }
  }

  return {
    schema: SCHEMA_BASELINE_RESULT,
    status,
    axesEvaluated,
    matches,
    recommendation
  };
}

/**
 * Compiles a living decision summary from docs/adr/ into project/architecture-decisions.compiled.json.
 * @param {string} root
 * @param {object} [options]
 * @returns {object} compiled summary payload
 */
export function compileDecisionSummary(root, options = {}) {
  const adrDir = path.join(root, "docs", "adr");
  const summaryFile = options.outputPath || path.join(root, "project", "architecture-decisions.compiled.json");

  const decisions = [];

  if (fs.existsSync(adrDir)) {
    const entries = fs.readdirSync(adrDir).sort();
    for (const entry of entries) {
      if (entry.endsWith(".json")) {
        try {
          const raw = JSON.parse(fs.readFileSync(path.join(adrDir, entry), "utf8"));
          if (raw.schema === SCHEMA_DECISION || raw.id) {
            decisions.push({
              id: raw.id,
              title: raw.title || entry,
              status: raw.status || "accepted",
              scope: raw.scope || "project",
              digest: raw.digest || null,
              supersedes: raw.supersedes || null,
              exception: raw.exception || null,
              ...(raw.schema === "pipeline.architecture-decision.v2" ? { moduleIds: raw.moduleIds } : {})
            });
            // A self-declared `waived` sidecar is not a human-authorized active
            // exception. Effective status is resolved separately below.
          }
        } catch {
          // ignore malformed
        }
      } else if (entry.endsWith(".md")) {
        const id = entry.replace(/\.md$/, "");
        const content = fs.readFileSync(path.join(adrDir, entry), "utf8");
        const statusMatch = /\b(?:status|Status)\b[\s:*]+["']?([a-z]+)["']?/i.exec(content);
        const status = statusMatch ? statusMatch[1].toLowerCase() : "accepted";
        const titleMatch = /^#\s+(.+)$/m.exec(content);
        const title = titleMatch ? titleMatch[1].trim() : id;

        const sidecarPath = path.join(adrDir, entry.replace(/\.md$/, ".json"));
        if (!fs.existsSync(sidecarPath)) {
          decisions.push({
            id,
            title,
            status,
            scope: "project",
            digest: createHash("sha256").update(content, "utf8").digest("hex"),
            supersedes: null,
            exception: null
          });
        }
      }
    }
  }

  const effective = inspectEffectiveArchitectureDecisions({
    rootDir: root,
    area: "project",
    now: options.now ?? new Date().toISOString(),
  });
  const payload = {
    schema: SCHEMA_DECISION_SUMMARY,
    compiledAt: new Date().toISOString(),
    authorityStatus: effective.status === "ready" ? "source-validated" : "inventory-only",
    effectiveProjection: {
      status: effective.status,
      code: effective.code,
      projectionSha256: effective.projectionSha256,
      // Only the byte-validated reader may populate this applicable set.
      // `decisions` below is a historical inventory, not an authority list.
      decisions: effective.decisions,
      decisionIds: effective.decisions.map(({ id }) => id),
      findings: effective.findings,
    },
    count: decisions.length,
    decisions,
    activeExceptions: effective.activeExceptions,
  };

  if (options.write !== false) {
    const dir = path.dirname(summaryFile);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(summaryFile, JSON.stringify(payload, null, 2) + "\n", "utf8");
  }

  return payload;
}

/**
 * Validates a decision record object against schema pipeline.architecture-decision.v1.
 * @param {object} record
 * @param {object} [schema]
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateArchitectureDecision(record, schema) {
  let activeSchema = schema;
  if (!activeSchema) {
    // C20 G20-26: both sidecar schemas ship in the plugin (schemas/, byte-pinned to the repository copies), so a consumer
    // validates against the same closed shape as this repository. The path comes from fileURLToPath: the earlier
    // string surgery on the file URL was wrong on Windows and only reached the repository root's schemas/.
    const version = record?.schema === SCHEMA_DECISION_V2 ? "v2" : "v1";
    try {
      activeSchema = JSON.parse(fs.readFileSync(
        fileURLToPath(new URL(`../schemas/pipeline.architecture-decision.${version}.json`, import.meta.url)), "utf8"));
    } catch {
      // fallback: the structural checks below still apply
    }
  }

  const baseResult = activeSchema
    ? validateAgainstSchema(record, activeSchema)
    : { valid: true, errors: [] };
  const errors = [...baseResult.errors];

  if (!record || typeof record !== "object") {
    if (errors.length === 0) errors.push("Decision record must be an object");
    return { valid: false, errors };
  }

  if (record.schema && record.schema !== SCHEMA_DECISION && record.schema !== SCHEMA_DECISION_V2) {
    errors.push("schema must be " + SCHEMA_DECISION + " or " + SCHEMA_DECISION_V2);
  }
  if (record.digest !== undefined && (typeof record.digest !== "string" || !/^[a-f0-9]{64}$/u.test(record.digest))) {
    errors.push("$.digest: digest must be a 64-character lowercase SHA-256 hex string");
  }
  if (record.id !== undefined && (typeof record.id !== "string" || !/^[A-Za-z0-9._-]+$/u.test(record.id))) {
    errors.push("$.id: id must match pattern ^[A-Za-z0-9._-]+$");
  }
  // schema-lite does not evaluate const / pattern / minItems / uniqueItems / format, so the closed shape that submit-plan and the
  // effective-decision reader enforce is applied here too: a record that passes `--validate` also passes the structural ADR check.
  if (errors.length === 0 && !validateArchitectureDecisionSidecar(record)) {
    errors.push("$: record fails the structural sidecar check (date YYYY-MM-DD, scope/schema agreement, sorted unique moduleIds for v2, closed keys)");
  }

  return { valid: errors.length === 0, errors };
}
