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

const SCAFFOLD_PATHS = Object.freeze([
  ONBOARDING_SOURCE_PATH, ONBOARDING_VERIFY_ADAPTER_PATH, ONBOARDING_PROOF_POLICY_PATH, ONBOARDING_IGNORE_PATH, ONBOARDING_ATTRIBUTES_PATH,
  ONBOARDING_VERSION_PATH, ONBOARDING_LICENSES_PATH, ONBOARDING_README_PATH, ONBOARDING_BACKLOG_README_PATH,
]);

/** The fixed scaffold path set (frozen, repository-relative, no file-system access). */
export function onboardingScaffoldPaths() { return SCAFFOLD_PATHS; }
