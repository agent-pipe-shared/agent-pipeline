// SPDX-License-Identifier: SUL-1.0

/**
 * Author-identity and first-answers-receipt readers of the V3 onboarding library,
 * extracted out of project-onboarding-v3.mjs (which sits on its architecture line
 * bound) so the pending-ask computation has room to change. Behaviour of every
 * extracted function is unchanged except unresolvedAuthorIdentityKeys(), which now also
 * treats a Git author held by the typed intake record as answered (D98). This module imports nothing from
 * project-onboarding-v3.mjs (no import cycle).
 */
import { isSuccessfulSpawn } from "./successful-spawn.mjs";
import { readOnboardingIntakeCheckpoint } from "./onboarding-continuity.mjs";
import { resolveInitialAnswersState } from "./onboarding-initial-answers-state.mjs";

export const PROJECT_ONBOARDING_INITIAL_ANSWERS_RECEIPT_SCHEMA = "pipeline.onboarding-initial-answers.v1";
// A generous single-line bound for a real name or email address -- the same
// role KICKOFF_GOAL_MAX_BYTES plays for the kickoff goal, kept local here
// rather than imported so this stays independent of onboarding-continuity.mjs.
export const AUTHOR_IDENTITY_FIELD_MAX_BYTES = 320;

function validAuthorValue(value) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= AUTHOR_IDENTITY_FIELD_MAX_BYTES && !/[\r\n\0]/u.test(value);
}

const PLACEHOLDER_AUTHOR_VALUES = new Set([
  "your name", "your full name", "full name", "name",
  "your email", "email", "you@example.com", "your.email@example.com",
  "your@email.com", "user@example.com", "name@example.com", "email@example.com",
  "placeholder@example.com", "example@example.com", "someone@example.com",
  "placeholder", "tbd", "todo", "changeme", "none", "null", "undefined", "unknown", "author",
]);

function isPlaceholderAuthorValue(value) {
  if (!validAuthorValue(value)) return true;
  const trimmed = value.trim();
  if (/^<[^>]+>$/u.test(trimmed)) return true;
  return PLACEHOLDER_AUTHOR_VALUES.has(trimmed.toLowerCase());
}

function isValidConfiguredAuthor(key, value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!validAuthorValue(trimmed) || isPlaceholderAuthorValue(trimmed)) return false;
  if (key === "user.email") return trimmed === "configured" || /^[^\s@]+@[^\s@]+$/u.test(trimmed);
  return true;
}

/**
 * GF17-9: One-pass preflight checking effective `git config` (`--local`, then `--global`, then effective `--get`),
 * excluding empty, placeholder, and invalid email values.
 */
export function authorIdentityPreflight(root, fs = {}) {
  const spawn = fs.spawnSync;
  if (typeof spawn !== "function") return { status: "unavailable", source: null, name: null, email: null, missingKeys: [] };
  const probeKey = (key) => {
    const readScope = (args) => {
      try {
        const probe = spawn("git", args, { cwd: root, encoding: "utf8" });
        const raw = isSuccessfulSpawn(probe) ? String(probe.stdout ?? "").trim() : "";
        return { ok: isSuccessfulSpawn(probe), raw, error: false };
      } catch {
        return { ok: false, raw: "", error: true };
      }
    };
    const local = readScope(["config", "--get", "--local", key]);
    if (local.error) return { unprobeable: true };
    if (local.ok && local.raw.length > 0) {
      return isValidConfiguredAuthor(key, local.raw)
        ? { valid: true, value: local.raw, source: "local" }
        : { valid: false, value: null, source: null };
    }
    const global = readScope(["config", "--get", "--global", key]);
    if (global.error) return { unprobeable: true };
    if (global.ok && global.raw.length > 0) {
      return isValidConfiguredAuthor(key, global.raw)
        ? { valid: true, value: global.raw, source: "global" }
        : { valid: false, value: null, source: null };
    }
    const effective = readScope(["config", "--get", key]);
    if (effective.error) return { unprobeable: true };
    if (effective.ok && effective.raw.length > 0) {
      return isValidConfiguredAuthor(key, effective.raw)
        ? { valid: true, value: effective.raw, source: "global" }
        : { valid: false, value: null, source: null };
    }
    return { valid: false, value: null, source: null };
  };
  const nameRes = probeKey("user.name");
  const emailRes = probeKey("user.email");
  if (nameRes.unprobeable || emailRes.unprobeable) {
    return { status: "unavailable", source: null, name: null, email: null, missingKeys: [] };
  }
  if (nameRes.valid && emailRes.valid) {
    const source = nameRes.source === "local" && emailRes.source === "local" ? "local" : "global";
    return { status: "configured", source, name: nameRes.value, email: emailRes.value, missingKeys: [] };
  }
  const missingKeys = [];
  if (!nameRes.valid) missingKeys.push("user.name");
  if (!emailRes.valid) missingKeys.push("user.email");
  return { status: "missing", source: null, name: nameRes.value, email: emailRes.value, missingKeys };
}

/**
 * The Git author a read intake checkpoint holds, as `{ name, email }`, or null when the record is
 * absent, not present, or does not hold BOTH a valid name and a valid email. Never invents a value.
 */
export function intakeGitAuthor(checkpoint) {
  const author = checkpoint?.status === "present" ? checkpoint.value?.values?.gitAuthor : null;
  return validAuthorValue(author?.name) && validAuthorValue(author?.email)
    ? { name: author.name, email: author.email } : null;
}

function intakeRecordHoldsGitAuthor(root, fs) {
  try {
    return intakeGitAuthor((fs.readOnboardingIntakeCheckpoint ?? readOnboardingIntakeCheckpoint)({
      rootDir: root, repositoryCapability: "local", spawn: fs.spawnSync,
    })) !== null;
  } catch {
    return false;
  }
}

/**
 * Ask — never invent — the repository's commit author when it is unresolved.
 *
 * GF17-9: accepts valid configured `user.name` and `user.email` via effective `git config`
 * (local or global, excluding empty/placeholder/invalid values) so onboarding does not prompt
 * unnecessarily when Git author identity is already configured.
 */
export function unresolvedAuthorIdentityKeys(root, hostManaged, fs) {
  if (hostManaged) return [];
  const receipt = initialAnswersReceipt(root, fs);
  if (validAuthorValue(receipt?.gitAuthorName) && validAuthorValue(receipt?.gitAuthorEmail)) return [];
  const preflight = authorIdentityPreflight(root, fs);
  if (preflight.status === "unavailable" || preflight.status === "configured") return [];
  const missing = preflight.missingKeys;
  if (missing.length > 0 && intakeRecordHoldsGitAuthor(root, fs)) return [];
  return missing;
}

// Read-only provenance for the identity a future commit would inherit. Git's
// author environment overrides author.* config, which overrides user.* config.
// A proposed value is never the PO's consent, even when it is repository-local.
export function gitIdentityProvenance(root, fs) {
  const result = {};
  for (const key of ["user.name", "user.email"]) {
    let selected = null;
    let unreadable = false;
    const environmentKey = key === "user.name" ? "GIT_AUTHOR_NAME" : "GIT_AUTHOR_EMAIL";
    const environmentValue = fs.environment?.[environmentKey];
    if (typeof environmentValue === "string" && environmentValue.length > 0) {
      const value = environmentValue.trim();
      selected = value.length > 0 && value.length <= AUTHOR_IDENTITY_FIELD_MAX_BYTES && !/[\r\n\0]/u.test(value)
        ? { value, source: "environment", scope: environmentKey }
        : { value: null, source: "unknown", scope: environmentKey };
    }
    for (const configKey of [key.replace(/^user\./u, "author."), key]) {
      if (selected !== null) break;
      for (const scope of ["local", "global", "system"]) {
        try {
          const probe = fs.spawnSync("git", ["config", `--${scope}`, "--get", configKey], { cwd: root, encoding: "utf8" });
          if (probe?.status === 0 && String(probe.stdout ?? "").trim().length > 0) {
            selected = { value: String(probe.stdout).trim(), source: "git-config", scope, configKey };
            break;
          }
          if (probe?.error) unreadable = true;
        } catch {
          unreadable = true;
        }
      }
    }
    if (selected === null && key === "user.email" && typeof fs.environment?.EMAIL === "string"
      && fs.environment.EMAIL.length > 0) {
      const value = fs.environment.EMAIL.trim();
      selected = value.length > 0 && value.length <= AUTHOR_IDENTITY_FIELD_MAX_BYTES && !/[\r\n\0]/u.test(value)
        ? { value, source: "environment", scope: "EMAIL" }
        : { value: null, source: "unknown", scope: "EMAIL" };
    }
    if (selected === null) {
      selected = { value: null, source: unreadable ? "unknown" : "absent", scope: null };
    }
    result[key] = selected;
  }
  return result;
}

/**
 * C75 R-14: the name and mail `git config` already holds (repository-local first, then global), each with its source, or null.
 * Read-only: nothing is written, and a proposed value is only ever shown to the human to confirm or correct.
 */
export function proposedGitAuthor(root, fs) {
  const find = (key) => {
    for (const scope of ["local", "global"]) {
      try {
        const probe = fs.spawnSync("git", ["config", `--${scope}`, "--get", key], { cwd: root, encoding: "utf8" });
        const value = String(probe?.stdout ?? "").trim();
        if (probe?.status === 0 && validAuthorValue(value)) return { value, source: `git-config-${scope}` };
      } catch { /* an unreadable scope proposes nothing */ }
    }
    return null;
  };
  return { name: find("user.name"), email: find("user.email") };
}

/**
 * The author question (a `collect-input` asking for gitAuthorName/gitAuthorEmail) with the configured values as reviewed defaults
 * that still need the human's confirmation. Any other action, or a config that holds nothing, is returned as it is.
 */
export function withAuthorPrefill(action, root, fs) {
  if (!Array.isArray(action?.inputs) || !action.inputs.some((input) => input?.name === "gitAuthorName")) return action;
  const proposed = proposedGitAuthor(root, fs);
  const defaults = {
    ...(proposed.name === null ? {} : { gitAuthorName: { ...proposed.name, requiresConfirmation: true } }),
    ...(proposed.email === null ? {} : { gitAuthorEmail: { ...proposed.email, requiresConfirmation: true } }),
  };
  if (Object.keys(defaults).length === 0) return action;
  return {
    ...action,
    reviewedDefaults: { ...(action.reviewedDefaults ?? {}), ...defaults },
    guidance: `${action.guidance === undefined ? "" : `${action.guidance}; `}git config already holds ${Object.keys(defaults).join(" and ")} (see reviewedDefaults): show them as proposals and use them only after the human confirms or corrects them`,
  };
}

export function initialAnswersReceipt(root, fs, repositoryCapability = "local") {
  try {
    const path = resolveInitialAnswersState(root, repositoryCapability).receipt;
    if (!fs.existsSync(path)) return null;
    const stat = fs.lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) return null;
    const parsed = JSON.parse(fs.readFileSync(path, "utf8"));
    if (parsed?.schema !== PROJECT_ONBOARDING_INITIAL_ANSWERS_RECEIPT_SCHEMA
      || parsed.root !== root
      || !["signature", "chat"].includes(parsed.pushApprovalPreference)
      || (parsed.language !== undefined && parsed.language !== null && !["de", "en"].includes(parsed.language))) return null;
    return parsed;
  } catch {
    return null;
  }
}
