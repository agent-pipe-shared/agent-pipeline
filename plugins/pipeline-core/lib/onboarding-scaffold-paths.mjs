// SPDX-License-Identifier: SUL-1.0
/**
 * C68 D12 (R1, AC-239, PO tile 2026-11-27): the FIXED repository-relative paths a fresh greenfield onboarding writes at the project root
 * or under `project/` and that are not already exempt through the shared stage-0 rule. One source, two readers: `lib/project-onboarding-v3.mjs`
 * writes its create-only targets under these names, and `lib/stage0-commit-footprint.mjs` does not count exactly these paths at commit time, so the
 * documented scaffold commit under `Dispatch: stage-0 (elephant)` (skills/pipeline-start/references/kickoff-design.md) passes the bound.
 *
 * No file-system access, no import: the commit-msg hook's import closure grows by this one dependency-free file. The three `*_PATH` values that
 * mirror a constant owned elsewhere (`SOURCE`, `CONSUMER_VERIFY_ADAPTER_PATH`, `CRITICAL_HUMAN_PROOF_POLICY_PATH`) are pinned equal to their owners by
 * scripts/commit-msg-hook-install.test.mjs, and a real apply is committed through the hook in lib/project-onboarding-v3.test.mjs.
 */
export const ONBOARDING_SOURCE_PATH = "pipeline.user.yaml";
export const ONBOARDING_VERIFY_ADAPTER_PATH = "project/consumer-verify.mjs";
export const ONBOARDING_PROOF_POLICY_PATH = "project/critical-human-proof.json";
export const ONBOARDING_IGNORE_PATH = ".gitignore";
export const ONBOARDING_ATTRIBUTES_PATH = ".gitattributes";
export const ONBOARDING_VERSION_PATH = "VERSION";
export const ONBOARDING_LICENSES_PATH = "third-party-licenses.json";
export const ONBOARDING_README_PATH = "README.md";
export const ONBOARDING_BACKLOG_README_PATH = "backlog/README.md";
export const ONBOARDING_TELEMETRY_COSTS_PATH = "telemetry/costs.md";

const SCAFFOLD_PATHS = Object.freeze([
  ONBOARDING_SOURCE_PATH, ONBOARDING_VERIFY_ADAPTER_PATH, ONBOARDING_PROOF_POLICY_PATH, ONBOARDING_IGNORE_PATH, ONBOARDING_ATTRIBUTES_PATH,
  ONBOARDING_VERSION_PATH, ONBOARDING_LICENSES_PATH, ONBOARDING_README_PATH, ONBOARDING_BACKLOG_README_PATH, ONBOARDING_TELEMETRY_COSTS_PATH,
]);

/** The fixed scaffold path set (frozen, repository-relative, no file-system access). */
export function onboardingScaffoldPaths() { return SCAFFOLD_PATHS; }

// C68B (AC-239): the runtime initialization of a Codex project writes these files (config/runtime-projection-v3-owned-keys.json `targets`), and they are not
// ignored, so the first scaffold commit carries them. Exact files, not the `.codex/` prefix: a file a developer adds under `.codex/` is not a generated one.
// The `.claude/` targets are already exempt through the shared stage-0 rule and `project/pipeline.{json,yaml}` through its governance list. The set is
// pinned equal to the manifest by scripts/commit-msg-hook-install.test.mjs (the hook cannot read the manifest: this file stays dependency-free).
const RUNTIME_SCAFFOLD_PATHS = Object.freeze([
  ".codex/config.toml", ".codex/agents/implementor.toml", ".codex/agents/critic.toml", ".codex/agents/critic-high-risk.toml",
  ".codex/agents/browser-verifier.toml", ".codex/agents/consult-advisor.toml",
]);

/** The fixed runtime-initialization path set not exempt through another rule (frozen, repository-relative). */
export function onboardingRuntimeScaffoldPaths() { return RUNTIME_SCAFFOLD_PATHS; }

// GF16-26: mark generated evidence trees as linguist-generated=true so GitHub PR diffs fold them cleanly.
export const EVIDENCE_LINGUIST_ATTRIBUTE_LINES = Object.freeze([
  "evidence/** linguist-generated=true",
  "specs/**/evidence/** linguist-generated=true",
]);

/** Idempotently appends missing GF16-26 linguist-generated lines to a .gitattributes string. */
export function appendEvidenceLinguistAttributes(existingText = "") {
  const raw = typeof existingText === "string" ? existingText : String(existingText ?? "");
  const present = new Set(raw.split(/\r?\n/u).map((line) => line.trim()).filter((line) => line.length > 0));
  const missing = EVIDENCE_LINGUIST_ATTRIBUTE_LINES.filter((line) => !present.has(line));
  if (missing.length === 0) return raw;
  const separator = raw === "" || raw.endsWith("\n") ? "" : "\n";
  return `${raw}${separator}${missing.join("\n")}\n`;
}
