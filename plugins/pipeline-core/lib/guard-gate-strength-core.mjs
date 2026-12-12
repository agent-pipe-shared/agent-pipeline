// SPDX-License-Identifier: SUL-1.0
/**
 * The gate-strength table and its pure helpers: the closed set of paths whose contents decide how strong a gate is
 * (GATE_STRENGTH_PATHS), the field-scoped allowlist (GATE_STRENGTH_FIELD_EXEMPTIONS) and the dotted-path diff
 * (changedGateStrengthDottedPaths).
 *
 * Moved byte-identically out of hooks/guard-gate-strength.mjs (candidate 33, layering slice C33-L2GS1) so that lib files read the
 * table without importing a hook. The hook stays the PreToolUse entry: it imports these names from here and re-exports them, so
 * every existing importer of the hook keeps working. Nothing here reads the live plugin root: that logic stays in the hook.
 */
import { existsSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { CALIBRATION_PATHS } from "./project-authority-read.mjs";
import { isPhysicalScratchTarget } from "./physical-scratch-boundary.mjs";

const [NEUTRAL_CALIBRATION_FILE, LEGACY_CALIBRATION_FILE] = CALIBRATION_PATHS;
const CALIBRATION_VERIFY_ROUTE = "To set the project verify command use the sanctioned route node <plugin-root>/scripts/pipeline-state.mjs configure-verify --verify-command <project verify command>; to replace a configured one during implementation add --replace (it runs the new command once, then one PO signature covers both mirrors and the Pipeline writes them, ADR-0100) -- never two overrides for a verify-command change. ";
const calibrationMirrorRule = (mirrorPath, mirrorRuleId) => `For any other key: its byte-equal mirror ${mirrorPath} (${mirrorRuleId}) is a separate protected file: a change to one needs the same change in the other, each with its own PO-approved override, otherwise PCI-CALIBRATION-DRIFT turns Verify red. Every override binds to the exact HEAD, so commit this file first, only then touch the mirror and plan its override; run Verify after both commits.`;

export const GATE_STRENGTH_PATHS = Object.freeze([
  Object.freeze({
    id: "GS-1",
    path: "pipeline.user.yaml",
    reason: "pipeline.user.yaml carries gates.push_approval — it decides whether a human clears the push gate with a detached signature or in-session (ADR-0056).",
  }),
  Object.freeze({
    id: "GS-2",
    path: "project/critical-human-proof.json",
    reason: "critical-human-proof.json decides which actions demand a detached Ed25519 proof, and carries the reasoned waivers that stand it down (ADR-0055).",
  }),
  Object.freeze({
    id: "GS-3",
    path: "project/pipeline.yaml",
    reason: "the project manifest carries gates.push.approval — it decides whether the push gate blocks at all.",
  }),
  Object.freeze({
    id: "GS-4",
    path: "project/guard-config.json",
    reason: "guard-config.json carries the protected-path lists every other guard reads, including this one's siblings.",
  }),
  Object.freeze({
    id: "GS-5",
    path: ".claude/pipeline.yaml",
    reason: "the legacy-tier manifest carries gates.push.approval for projects that never migrated (ADR-0054).",
  }),
  // GS-7 (not GS-6: that id is the live-plugin rule below and renumbering would break every
  // reference to it). GS-3 got its legacy sibling as GS-5 but GS-4 never got one, so on a
  // legacy-tier project an Edit to .claude/guard-config.json was not a gate-strength path at
  // all -- while the shell lane, which matches on basename, refused the very same file. The
  // write lane was the weaker of the two, which is the wrong way round. Found by the T1
  // Critic on 511d7d7 (F5).
  Object.freeze({
    id: "GS-7",
    path: ".claude/guard-config.json",
    reason: "the legacy-tier guard config carries the same protected-path lists as GS-4 for projects that never migrated (ADR-0054).",
  }),
  // GS-8: the first entry in this table protecting product source rather than
  // project configuration -- deliberately, because this is a fixed,
  // review-gated 2-URL allowlist the bootstrap readiness gate trusts, not
  // ordinary product source under active development. See design
  // bootstrap-origin-allowlist-and-codex-wsl-freshness.md §A.3 item 3.
  Object.freeze({
    id: "GS-8",
    path: "plugins/pipeline-core/lib/public-core-origin-allowlist.mjs",
    reason: "public-core-origin-allowlist.mjs is the two reviewed Public-Core origins the bootstrap self-application check compares its own origin against -- widening it widens what the readiness gate accepts as attested.",
  }),
  Object.freeze({
    id: "GS-9",
    path: "plugins/pipeline-core/lib/self-application-attestation-gate.mjs",
    reason: "self-application-attestation-gate.mjs decides whether the bootstrap origin/content attestation runs at all and whether its result fails -- disabling it disables the GS-8 allowlist comparison with it.",
  }),
  // GS-10..GS-15: merged in from the Nova line (feat/sprint-nova-codex-v046), renumbered
  // up from their pre-merge GS-8..GS-13 to avoid colliding with the Phoenix-side GS-8/GS-9
  // above -- GS-8/GS-9 are already referenced by id throughout the tree
  // (project/guard-config.json, guard-lifecycle-ready.mjs,
  // guard-gate-strength-origin-attestation.test.mjs), so those keep their numbers and the
  // Nova entries are appended after them.
  // GS-10/GS-11 name each other as the mirror: both names come from the one shared calibration list (neutral first), and the sentence that says
  // so is written once (CALIBRATION_MIRROR_RULE) instead of twice.
  Object.freeze({
    id: "GS-10",
    path: NEUTRAL_CALIBRATION_FILE,
    reason: `the project authority configuration declares verify and core settings and must not be edited directly. ${CALIBRATION_VERIFY_ROUTE}${calibrationMirrorRule(LEGACY_CALIBRATION_FILE, "GS-11")}`,
  }),
  Object.freeze({
    id: "GS-11",
    path: LEGACY_CALIBRATION_FILE,
    reason: `the legacy-tier project authority configuration declares verify and core settings. ${CALIBRATION_VERIFY_ROUTE}${calibrationMirrorRule(NEUTRAL_CALIBRATION_FILE, "GS-10")}`,
  }),
  Object.freeze({
    id: "GS-12",
    path: "pipeline.json",
    reason: "the root pipeline manifest configuration declares verify and core settings.",
  }),
  Object.freeze({
    id: "GS-13",
    path: ".claude/policy-lock.yaml",
    reason: "the policy lock configuration enforces central governance mandate and must not be altered by agents.",
  }),
  Object.freeze({
    id: "GS-14",
    path: ".claude/policy-lock.json",
    reason: "the policy lock configuration enforces central governance mandate and must not be altered by agents.",
  }),
  Object.freeze({
    id: "GS-15",
    path: "project/.onboarding-staging/*",
    reason: "onboarding staging artifacts are coordinator-managed and must not be modified directly during implementation.",
  }),
  // GS-16/GS-17 (ADR-0096, D248, Claude test run 3 finding L4): the architecture gate definitions. A stage-0 commit changed them
  // without a proof and neither the Critic nor the PO saw it. First creation stays free (first appearance in history).
  Object.freeze({
    id: "GS-16",
    path: "architecture/boundary-policy.json",
    reason: "the boundary policy decides which module dependencies the architecture boundary check accepts; only its first creation by architecture-boundary-check.mjs --write-policy is free, every later change weakens or tightens that gate and needs a human-guard override (ADR-0096).",
  }),
  Object.freeze({
    id: "GS-17",
    path: "architecture/fitness-model.json",
    reason: "the fitness model decides which architecture fitness checks run; its only writer is pipeline-state.mjs materialize-architecture from the PO-approved design, which arms its own commit (ADR-0096). In already-adopted repositories adding a new module, declare the additive pipeline-architecture-design block in the PRD (starter via architecture-adoption.mjs propose --json) and run pipeline-state.mjs materialize-architecture after PO approval — zero guard overrides needed.",
  }),
]);

/** Dotted-path allowlist per GATE_STRENGTH_PATHS `path`. Only GS-1 has an entry today;
 * every other rule keeps its unqualified, file-level protection, unchanged. */
export const GATE_STRENGTH_FIELD_EXEMPTIONS = Object.freeze({
  "pipeline.user.yaml": Object.freeze(["language.human_facing"]),
});

/** Flattens a parsed yaml-lite value into `{ "a.b.c": leafValue }`, treating arrays and
 * `null` as opaque leaves (never descended into) -- this only needs to tell "this leaf
 * changed" from "this leaf did not", never to diff array contents element-by-element. */
function flattenGateStrengthYaml(value, prefix, out) {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    for (const key of Object.keys(value)) {
      flattenGateStrengthYaml(value[key], prefix === "" ? key : `${prefix}.${key}`, out);
    }
    return;
  }
  out.set(prefix, value);
}

/** Structural equality over yaml-lite's own value shapes (string/number/boolean/null/
 * array/plain object) -- deliberately not JSON.stringify, whose key-order sensitivity
 * would misclassify a semantically-unchanged object as a changed leaf. */
function gateStrengthValuesEqual(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((entry, index) => gateStrengthValuesEqual(entry, b[index]));
  }
  if (a !== null && b !== null && typeof a === "object" && typeof b === "object") {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length) return false;
    return aKeys.every((key) => Object.hasOwn(b, key) && gateStrengthValuesEqual(a[key], b[key]));
  }
  return false;
}

/** The set of dotted leaf paths that differ between two parsed yaml-lite documents --
 * added, removed, or changed value alike. Exported for direct unit coverage. */
export function changedGateStrengthDottedPaths(before, after) {
  const beforeMap = new Map();
  const afterMap = new Map();
  flattenGateStrengthYaml(before, "", beforeMap);
  flattenGateStrengthYaml(after, "", afterMap);
  const paths = new Set([...beforeMap.keys(), ...afterMap.keys()]);
  const changed = [];
  for (const path of paths) {
    if (!beforeMap.has(path) || !afterMap.has(path) || !gateStrengthValuesEqual(beforeMap.get(path), afterMap.get(path))) {
      changed.push(path);
    }
  }
  return changed;
}

// Candidate 33 (L2-gate, part 2): the live-plugin-root rule (GS-6) and the path matcher moved byte for byte out of hooks/guard-gate-strength.mjs; lib/ and hooks/ sit at the same depth, so the plugin root computed from import.meta.url is unchanged.
export const LIVE_PLUGIN_RULE = Object.freeze({
  id: "GS-6",
  reason: "this file is inside the installed plugin that is enforcing the guards right now, and a guard script is re-read on every invocation — editing it disarms the gate inside this same session.",
});

/**
 * GS-6, the same hole one level down: the config above decides a gate's strength, but the
 * INSTALLED guard code decides whether the config is read at all. `hooks.json` is loaded once
 * at session start, so rewiring it does not take effect until the next session — but a guard
 * *script* is re-read on every invocation, so writing `process.exit(0)` into the installed
 * `guard-push.mjs` disarms the push gate immediately, inside the same session. Measured: with a
 * ready lifecycle, no guard in the family claimed a write into the installed plugin root.
 *
 * Refused here is the copy that is CURRENTLY ENFORCING — the plugin root this guard is itself
 * running from. That deliberately leaves a source checkout's own `plugins/pipeline-core/`
 * writable, because in a development session the enforcing copy is the installed one and the
 * repository copy is ordinary product source under Verify, Critic and the PO gate.
 */
export function livePluginRoots() {
  const roots = new Set();
  const own = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  roots.add(own);
  const declared = process.env.CLAUDE_PLUGIN_ROOT;
  if (typeof declared === "string" && declared !== "") {
    const candidate = resolve(declared);
    // A declared root is only honoured when it actually looks like this plugin; an empty or
    // over-broad value (`/`, a home directory) must not turn this guard into a blanket refusal.
    if (existsSync(join(candidate, "hooks")) && existsSync(join(candidate, ".claude-plugin", "plugin.json"))) {
      roots.add(candidate);
    }
  }
  return [...roots];
}

/** True when `absolute` lies inside one of the currently-enforcing plugin roots. */
export function insideLivePlugin(absolute, roots = livePluginRoots()) {
  return roots.some((root) => {
    const rel = relative(root, absolute);
    return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
  });
}

/** Repository-relative, forward-slashed, case-insensitive — matching the sibling guards. */
export function gateStrengthRuleFor(filePath, projectDir) {
  if (isPhysicalScratchTarget(filePath, { rootDir: projectDir, liveRoots: livePluginRoots() })) return null;
  if (typeof filePath !== "string" || filePath.length === 0) return null;
  const root = resolve(projectDir);
  const absolute = isAbsolute(filePath) ? resolve(filePath) : resolve(root, filePath);
  const rel = relative(root, absolute);
  if (rel.startsWith(`..${sep}`) || rel === "") return null;
  const normalized = rel.split(sep).join("/").toLowerCase();
  return GATE_STRENGTH_PATHS.find((rule) => {
    const rPath = rule.path.toLowerCase();
    if (rPath.endsWith("/*")) {
      const prefix = rPath.slice(0, -2);
      return normalized === prefix || normalized.startsWith(`${prefix}/`);
    }
    return rPath === normalized;
  }) ?? null;
}
