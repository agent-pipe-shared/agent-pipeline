// SPDX-License-Identifier: SUL-1.0
/**
 * Explicit destination classification for the two Push-Gate lanes.
 *
 * This module deliberately has no permissive default.  A caller receives
 * `protected-publication` unless the manifest policy, parsed refspec, and
 * exact branch namespace are all independently well formed.  Keeping this
 * decision separate from guard-push makes the narrow exception auditable and
 * prevents a future push parser change from accidentally widening it.
 */

export const PUSH_DESTINATION_POLICY_SCHEMA = "pipeline.push-destination-policy.v1";
export const CHECKPOINT_LANE = "feature-checkpoint";
export const PROTECTED_LANE = "protected-publication";

const SAFE_REMOTE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
const SAFE_BRANCH_RE = /^refs\/heads\/(?:[A-Za-z0-9][A-Za-z0-9._-]*\/)*[A-Za-z0-9][A-Za-z0-9._-]*$/u;
const FEATURE_NAMESPACE_RE = /^refs\/heads\/feat\/(?:[A-Za-z0-9][A-Za-z0-9._-]*\/)*$/u;

export function isSafePushRemote(value) {
  return typeof value === "string" && SAFE_REMOTE_RE.test(value);
}

export function isSafeBranchRef(value) {
  return typeof value === "string"
    && SAFE_BRANCH_RE.test(value)
    && !value.includes("..")
    && !value.includes("@{");
}

function invalid(reason) {
  return { ok: false, reason, namespace: null };
}

/**
 * Validates the deliberately tiny configuration surface.  No default namespace
 * exists: consumers must opt in explicitly and malformed configuration is never
 * interpreted as a feature-checkpoint policy.
 */
export function parsePushDestinationPolicy(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid("policy is missing or not an object");
  const keys = Object.keys(value).sort();
  if (keys.length !== 2 || keys[0] !== "checkpointNamespace" || keys[1] !== "schema") {
    return invalid("policy has unknown, missing, or conflicting fields");
  }
  if (value.schema !== PUSH_DESTINATION_POLICY_SCHEMA) return invalid("policy schema is unsupported");
  if (typeof value.checkpointNamespace !== "string" || !FEATURE_NAMESPACE_RE.test(value.checkpointNamespace)) {
    return invalid("checkpoint namespace is not a safe feature-branch namespace");
  }
  // A namespace ending in a slash is required.  It forbids declaring an entire
  // branch such as refs/heads/main as a checkpoint destination by configuration.
  if (!value.checkpointNamespace.endsWith("/")) return invalid("checkpoint namespace must end in a slash");
  return { ok: true, reason: null, namespace: value.checkpointNamespace };
}

/**
 * Classifies the already parsed push binding.  `manifestStatus` is part of the
 * input because an invalid manifest must never make its partially parsed policy
 * usable.  The guard passes the loader's exact status rather than inferring it.
 */
export function classifyPushDestination({ manifestStatus, policy, binding } = {}) {
  const parsed = parsePushDestinationPolicy(policy);
  if (manifestStatus !== "ok") return { lane: PROTECTED_LANE, reason: "manifest is not valid", policy: parsed };
  if (!parsed.ok) return { lane: PROTECTED_LANE, reason: parsed.reason, policy: parsed };
  if (!binding || binding.ok !== true) return { lane: PROTECTED_LANE, reason: "push binding is not exact", policy: parsed };
  if (!isSafePushRemote(binding.remote)) return { lane: PROTECTED_LANE, reason: "remote is not a safe explicit name", policy: parsed };
  if (!isSafeBranchRef(binding.sourceRef)) {
    return { lane: PROTECTED_LANE, reason: "source is not an explicit branch ref", policy: parsed };
  }
  if (!isSafeBranchRef(binding.destination)) {
    return { lane: PROTECTED_LANE, reason: "destination is not an explicit branch ref", policy: parsed };
  }
  if (!binding.destination.startsWith(parsed.namespace)) {
    return { lane: PROTECTED_LANE, reason: "destination is outside checkpoint namespace", policy: parsed };
  }
  if (binding.sourceRef !== binding.destination) {
    return { lane: PROTECTED_LANE, reason: "checkpoint source and destination differ", policy: parsed };
  }
  return { lane: CHECKPOINT_LANE, reason: null, policy: parsed };
}

/**
 * The committed trailer is the lightweight human-intent record for a checkpoint.
 * It is deliberately restrictive so it cannot smuggle multiline command material
 * into the audit stream.
 */
export function validCheckpointIntent(value) {
  return typeof value === "string"
    && value.trim() === value
    && value.length >= 3
    && value.length <= 280
    && /^[\x20-\x7e]+$/u.test(value);
}

/**
 * C74 W4b (F:127): the configured push target and the exact push-chain command, read from the repository's own git configuration only (the current branch, its configured upstream remote and merge ref, else the one remote
 * there is). A Codex close used to probe the target (push-init --help, a repository view, ls-remote) before the push chain; this answers it with local reads. `rawGit` answers a trimmed string or null, as the close's own reader does.
 * Answers `{ status: "configured", remote, destination, command, probes }` or `{ status: "unconfigured", reason, remotes }`; never throws.
 * It lives in this import-free module because push-init.mjs is a never-liftable kernel file (guard-maintenance-window-kernel-closure GMWKC01): the close messages re-export it.
 */
export function readPushTargetFacts({ root, rawGit, by = null, fallbackTarget = null }) {
  try {
    const remotes = String(rawGit(["remote"]) ?? "").split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
    const branch = rawGit(["symbolic-ref", "--short", "-q", "HEAD"]);
    if (typeof branch !== "string" || branch === "") return { status: "unconfigured", reason: "HEAD is not on a branch, so no push destination is configured", remotes };
    const upstream = rawGit(["config", "--get", `branch.${branch}.remote`]);
    const hasFallback = fallbackTarget !== null && typeof fallbackTarget === "object"
      && isSafePushRemote(fallbackTarget.remote) && remotes.includes(fallbackTarget.remote)
      && isSafeBranchRef(fallbackTarget.destination);
    const remote = typeof upstream === "string" && remotes.includes(upstream)
      ? upstream
      : hasFallback ? fallbackTarget.remote : remotes.length === 1 ? remotes[0] : null;
    if (remote === null) return { status: "unconfigured", reason: remotes.length === 0 ? "no remote is configured" : "several remotes and no upstream configured for the branch: name the remote", remotes };
    const merge = rawGit(["config", "--get", `branch.${branch}.merge`]);
    const destination = typeof merge === "string" && merge.startsWith("refs/heads/") && remote === upstream
      ? merge
      : hasFallback && remote === fallbackTarget.remote ? fallbackTarget.destination : `refs/heads/${branch}`;
    return { status: "configured", remote, destination, command: `node <plugin-root>/scripts/push-init.mjs --root ${root} --by ${by ?? "<name>"} --remote ${remote} --destination ${destination}`, probes: "none: read from the repository's own git configuration" };
  } catch { return { status: "unconfigured", reason: "the git configuration could not be read", remotes: [] }; }
}
