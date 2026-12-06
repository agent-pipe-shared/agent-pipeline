// SPDX-License-Identifier: SUL-1.0
// Guard module "human-guard-override-c34-1-core" (layer 0), split out of human-guard-override.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash, randomBytes } from "node:crypto";
import { chmodSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { assessWindowsPrivatePath, hardenWindowsPrivateDirectory } from "./windows-private-state.mjs";
import { PrivateBoundaryError, ensureAgentPipelineSegmentOf } from "./private-boundary.mjs";
import { HumanGuardOverrideError, fail } from "./human-guard-override-patch-core.mjs";

export const SHA256 = /^[a-f0-9]{64}$/u;

export const SAFE_ID = /^[A-Za-z0-9._-]{1,120}$/u;

export const REQUEST_SCHEMA = "pipeline.human-guard-override-request.v3";

export const PLAN_SCHEMA = "pipeline.human-guard-override-plan.v3";

export const CAPABILITY_SCHEMA = "pipeline.human-guard-override-capability.v3";

// v5 adds `patchInput` (AC-264 point 1): the exact private tool input of an apply_patch denial,
// bound by toolInputSha256, so the patch can be dry-run before a signature is requested.
export const NATIVE_REQUEST_SCHEMA = "pipeline.human-guard-override-request.v5";

const LEGACY_NATIVE_REQUEST_SCHEMA = "pipeline.human-guard-override-request.v4";

export const isNativeRequestSchema = (schema) => schema === NATIVE_REQUEST_SCHEMA || schema === LEGACY_NATIVE_REQUEST_SCHEMA;

export const NATIVE_PLAN_SCHEMA = "pipeline.human-guard-override-plan.v4";

export const NATIVE_CAPABILITY_SCHEMA = "pipeline.human-guard-override-capability.v4";

export const HGO_NATIVE_TARGET_PREIMAGES_SCHEMA = "pipeline.hgo-native-target-preimages.v1";

export const HGO_DISCLOSURE_INDEX_SCHEMA = "pipeline.hgo-disclosure-index.v1";

export const AUDIT_SCHEMA = "pipeline.human-guard-override-audit.v1";

export const AUDIT_HEAD_SCHEMA = "pipeline.human-guard-override-audit-head.v1";

export const AUDIT_STATE_SCHEMA = "pipeline.human-guard-override-audit-state.v1";

export const AUDIT_REPAIR_SCHEMA = "pipeline.human-guard-override-audit-repair.v1";

export const AUDIT_REPAIR_PREIMAGE_SCHEMA = "pipeline.human-guard-override-audit-repair-preimage.v1";

export const AUDIT_LOCK_SCHEMA = "pipeline.human-guard-override-audit-lock.v1";

export const MAX_REASON_BYTES = 500;

export const LIFECYCLE_NOT_READY_CODE = "GUARD-LIFECYCLE-NOT-READY";

// 120 minutes (2 hours), raised from 30 minutes (C78 W5-1 / CLD17-4; originally
// 30 minutes, not 5, PO 2026-08-08). The window is sized for a HUMAN, and the
// human step in the middle of it is: read the plan, recompute or read back the
// intent digest, switch to a second terminal, unlock a key, type a passphrase.
// At 5 or 30 minutes that flow only fits if nobody stops to check anything -- which
// defeats the confirmation the ceremony exists to obtain, and was measured twice
// on 2026-08-08 (two expired requests, one of them expiring while the PO was
// signing it) and again in Claude 070_17 greenfield runs. Lengthening this does
// not widen WHAT is authorized by one byte:
// the request stays bound to `toolInputSha256`, the plugin identity, the policy
// preimage and the repository observation -- head, tree AND `statusSha256` -- so
// any edit to the working tree, including the agent's own, still invalidates it
// immediately. The only thing that grows is how long a human may take to answer.
export const DEFAULT_TTL_MS = 120 * 60_000;

// ---------------------------------------------------------------------------------
// Signed admission path (ADR-0059). A genuine, verified Ed25519 proof arms the
// identical v2 capability the chat-mode `activate: true` path already produces --
// there is no in-session "activate" step here, by the same principle ADR-0058
// (Guard Maintenance Window) already established: presence of a valid, correctly
// bound signature IS the authorization. The "reason" ceremony
// (`prepareHumanGuardOverrideAuthorization`) is reused byte-for-byte unchanged, with
// a FIXED, documented reason text standing in for a human-typed one -- the proof is
// what authorizes, the reason is only an audit label, and keeping it fixed makes the
// resulting `selectionSha256` (what actually gets bound into the signed intent)
// derivable by the PO from `requestSha256`/`planSha256` alone, without guessing this
// module's internals.
// ---------------------------------------------------------------------------------
export const HGO_SIGNATURE_REASON = "authorized via a detached PO Ed25519 signature (ADR-0059)";

export const HGO_SIG_INTENT_KIND_INTERNAL = "guard-override";

export const HGO_SIGNATURE_INTENT_FEATURE_ID = "human-guard-override";

export const HGO_SIGNATURE_INTENT_POLICY_REVISION = "human-guard-override-signature-v1";

export const HGO_SIG_POLICY_REV_UNBORN_INTERNAL = "human-guard-override-signature-v1-unborn";

export const HGO_UNBORN_SENTINEL_INTERNAL = "0".repeat(40);

export const HGO_SIGNATURE_INTENT_DECISION = "authorize";

export function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (object(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function sha(value) {
  return createHash("sha256").update(typeof value === "string" || Buffer.isBuffer(value)
    ? value
    : canonical(value)).digest("hex");
}

// Bash description is runner presentation only. Every other own input remains bound.
// Non-Bash tools retain their complete original input identity. Stored proofs are not migrated.
export function toolInputIdentitySha256(toolName, toolInput) {
  const effective = toolName === "Bash" && object(toolInput) && Object.getPrototypeOf(toolInput) === Object.prototype
    ? Object.fromEntries(Object.entries(toolInput).filter(([name]) => name !== "description"))
    : toolInput;
  return sha(effective);
}

// `createPoApprovalIntent` requires a `planSha256`/`specSha256` pair (feature-plan
// authority, per lib/critical-action-approval-request.mjs and GMW's own CLI defaults).
// HGO's signed path is a general, project-wide mechanism, not scoped to one sprint's
// plan/spec documents the way GMW deliberately is -- so these are fixed, public,
// content-independent sentinel digests (of their own descriptive labels) rather than
// a hash of a specific file. They add no security value of their own: the real,
// unique binding is `subjectSha256` (== the request/plan/reason `selectionSha256`
// already computed by the byte-for-byte-unchanged `prepareHumanGuardOverrideAuthorization`)
// together with the live repository `candidate` below. Fixed values keep the intent
// fully reproducible offline by an external signer, with no repository file I/O.
export const HGO_SIGNATURE_INTENT_PLAN_SHA256 = sha("pipeline.human-guard-override-signature-plan.v1");

export const HGO_SIGNATURE_INTENT_SPEC_SHA256 = sha("pipeline.human-guard-override-signature-spec.v1");

export function exactKeys(value, keys) {
  if (!object(value)) return false;
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

// L16: one planning makes several git calls inside a hook that carries a 10 s limit, so a
// timeout retry is bounded by ONE deadline per planning (started at the planning's first git
// call), never per call. The default stays below the hook limit; a retry runs only while at
// least GIT_RETRY_MIN_MS of the budget is left and is capped to what is left.
const GIT_TIMEOUT_MS = 5000;

const PLANNING_DEADLINE_MS = 9000;

const GIT_RETRY_MIN_MS = 2000;

// A call that finds the budget already spent still gets this much, so a fast git call is never starved and the timeout stays a positive number
// (spawnSync reads 0 as "no limit"). The overrun is bounded by this floor per remaining call, not by the full 5 s.
const GIT_MIN_ATTEMPT_MS = 500;

function planningDeadline(budgetMs = PLANNING_DEADLINE_MS) {
  return { startMs: Date.now(), budgetMs };
}

// `deadline` is optional: a caller that carries none keeps the single, unretried attempt at the full timeout.
// With a deadline EVERY attempt (the first of each call as well as the retry) is capped by what is left of it (C31c, cloud review of candidate 31),
// so a retry that used the budget cannot be followed by a next call that runs another full 5 s past the hook limit.
// The timeout of one attempt: the full per-call timeout without a deadline, else what is left of it (never below the floor).
export function attemptTimeout(deadline) {
  if (!deadline) return GIT_TIMEOUT_MS;
  return Math.min(GIT_TIMEOUT_MS, Math.max(deadline.budgetMs - (Date.now() - deadline.startMs), GIT_MIN_ATTEMPT_MS));
}

export function git(root, args, spawn = spawnSync, deadline = null) {
  const run = (timeout) => spawn("git", args, { cwd: root, encoding: "utf8", shell: false, timeout });
  const remaining = () => deadline.budgetMs - (Date.now() - deadline.startMs);
  let result = run(attemptTimeout(deadline));
  if (deadline && result?.error?.code === "ETIMEDOUT") {
    // ETIMEDOUT only (never a non-zero exit or another error); the calls it serves are read-only
    // or idempotent, so the identical call may run once more.
    const remainingMs = remaining();
    if (remainingMs >= GIT_RETRY_MIN_MS) result = run(Math.min(GIT_TIMEOUT_MS, remainingMs));
  }
  if (result?.status !== 0 || result?.error) {
    // The operation label is deliberately argv-only: it is enough to repair a
    // broken adapter/spawn boundary without disclosing repository data.
    const operation = args.map((value) => String(value).replace(/[^A-Za-z0-9._=-]/gu, "_")).join("-").slice(0, 120);
    const outcome = result?.error?.code ?? result?.error?.name
      ?? result?.signal ?? `exit-${String(result?.status)}`;
    fail("HGO-GIT", `repository identity is unavailable (operation=${operation}, outcome=${outcome})`);
  }
  return String(result.stdout ?? "").trim();
}

import { normalizeWin32DriveLetter } from "./path-spelling.mjs";

export function physicalRoot(root) {
  const physical = normalizeWin32DriveLetter(realpathSync(resolve(root)));
  const info = lstatSync(physical);
  if (!info.isDirectory() || info.isSymbolicLink()) fail("HGO-ROOT", "repository root is not physical");
  return physical;
}

export function topology(root, spawn = spawnSync, deadlineMs = PLANNING_DEADLINE_MS) {
  const physical = physicalRoot(root);
  const deadline = planningDeadline(deadlineMs);
  const top = normalizeWin32DriveLetter(realpathSync(git(physical, ["rev-parse", "--show-toplevel"], spawn, deadline)));
  if (top !== physical) fail("HGO-ROOT", "override root must be the physical repository top");
  const rawCommon = git(physical, ["rev-parse", "--path-format=absolute", "--git-common-dir"], spawn, deadline);
  const common = normalizeWin32DriveLetter(realpathSync(isAbsolute(rawCommon) ? rawCommon : resolve(physical, rawCommon)));
  const info = lstatSync(common);
  if (!info.isDirectory() || info.isSymbolicLink()) fail("HGO-COMMON-DIR", "Git common directory is unsafe");
  // C32 (cloud review of candidate 31, second half): the planning's deadline travels with the topology so the observation that follows in the same hook is bounded by the SAME budget.
  // Non-enumerable on purpose: the result is compared, spread and serialised elsewhere, and none of that may see it.
  const result = { root: physical, common };
  Object.defineProperty(result, "planningDeadline", { value: deadline, enumerable: false });
  return result;
}

/**
 * Read Git's already-created control layout without spawning Git.  This is
 * deliberately narrower than topology(): it exists only so a Codex PreTool
 * adapter which cannot spawn host Git can consume a capability for the one
 * global action that does not mutate the repository.  Normal HGO requests
 * continue to require Git's live HEAD/tree/status observation.
 */
export function controlPathTopology(root) {
  const physical = physicalRoot(root);
  const control = join(physical, ".git");
  if (!existsSync(control)) fail("HGO-CONTROL", "Git control path is missing");
  const info = lstatSync(control);
  let gitDir;
  if (info.isDirectory() && !info.isSymbolicLink()) {
    gitDir = realpathSync(control);
  } else if (info.isFile() && !info.isSymbolicLink() && info.nlink === 1) {
    const match = readFileSync(control, "utf8").match(/^gitdir:\s*(.+?)\s*$/mu);
    if (!match || match[1].includes("\0")) fail("HGO-CONTROL", "Git control file is malformed");
    const candidate = resolve(physical, match[1]);
    const candidateInfo = lstatSync(candidate);
    if (!candidateInfo.isDirectory() || candidateInfo.isSymbolicLink()) {
      fail("HGO-CONTROL", "Git worktree control directory is unsafe");
    }
    gitDir = realpathSync(candidate);
  } else {
    fail("HGO-CONTROL", "Git control path is unsafe");
  }
  const commonFile = join(gitDir, "commondir");
  let common = gitDir;
  if (existsSync(commonFile)) {
    const commonInfo = lstatSync(commonFile);
    if (!commonInfo.isFile() || commonInfo.isSymbolicLink() || commonInfo.nlink !== 1) {
      fail("HGO-CONTROL", "Git common-dir declaration is unsafe");
    }
    const raw = readFileSync(commonFile, "utf8").trim();
    if (raw === "" || raw.includes("\0")) fail("HGO-CONTROL", "Git common-dir declaration is malformed");
    const candidate = resolve(gitDir, raw);
    const candidateInfo = lstatSync(candidate);
    if (!candidateInfo.isDirectory() || candidateInfo.isSymbolicLink()) {
      fail("HGO-CONTROL", "Git common directory is unsafe");
    }
    common = realpathSync(candidate);
  }
  return { root: physical, common };
}

// Reachability note (Critic finding F1, dispatch CRITIC-REMEDY-09; corrected
// by dispatch NVA-MKTHASH-2 -- see below, the claim this comment originally
// made is no longer true for one case and is restated accurately here): the
// separate local marketplace root ADR-0052 prescribes for local development
// carries, at ITS OWN `plugins/pipeline-core` entry, EITHER a symlink/junction
// pointing back at a checkout's real source directory (the original ADR-0052
// shape), OR, since dispatch NVA-MKTHASH-1, a real, non-symlinked directory
// COPY of that same source tree. Neither of those is `sourceRoot` below:
// `sourceRoot` is always `<repo.root>/plugins/pipeline-core` where
// `repo.root` is the checkout's own physical top-level (`physicalRoot()`
// above always resolves and rejects a symlinked result), and
// `localPluginInstallSourceObservation()` already requires that exact
// directory itself to be a real, non-symlinked entry before calling THIS
// function for the INTERNAL checkout's own attestation. The external
// local-marketplace root can never become `repo.root` either:
// `isPipelineSourceRoot()` also requires `harness/scripts/verify.mjs` to
// exist alongside it, which the local-marketplace root (containing only
// `.claude-plugin/marketplace.json` and its one `pipeline-core` entry) never
// has. So THIS function itself never walks the external root directly; the
// hard-fail on an internal symlink stays exactly as strict as before for the
// internal checkout's own tree -- it still fail-closes if a checkout's own
// source tree is tampered with to contain one. The external root is observed
// SEPARATELY, by `externalLocalMarketplaceObservation()` below (NVA-BL-20 /
// NVA-MKTHASH-1 / NVA-MKTHASH-2), and its reachability now differs by shape:
// for a symlink/junction entry it follows exactly that one link to verify
// where it points and never walks the tree behind it (unchanged since
// CRITIC-REMEDY-09); for a real, non-symlinked directory-copy entry it DOES
// walk that external tree -- exactly once, through the bounded
// `externalPluginSourceTreeSha256()` variant of this same walker defined
// below -- to compute its content hash for comparison against this
// checkout's own. So the external tree is walked in exactly one of the two
// accepted shapes, and this function's own unbounded call is still reached
// only from the internal checkout's own attestation.
// NVA-MKTHASH-2 (F3): `maxEntries`/`maxBytes` default to Infinity, which never
// trips -- so the ONE pre-existing caller (the internal checkout's own
// attestation above) is byte-for-byte unaffected: same visit order, same
// checks, same messages, same unbounded walk it always ran. Only a caller
// that supplies a finite bound (the external call site below,
// `externalPluginSourceTreeSha256()`) can ever observe the new
// "exceeds the bounded walk" failure.
export function pluginSourceTreeSha256(sourceRoot, { maxEntries = Infinity, maxBytes = Infinity } = {}) {
  const entries = [];
  let entryCount = 0;
  let byteTotal = 0;
  const visit = (directory, prefix = "") => {
    const children = readdirSync(directory, { withFileTypes: true })
      .sort((left, right) => left.name.localeCompare(right.name));
    for (const child of children) {
      entryCount += 1;
      if (entryCount > maxEntries) fail("HGO-PLUGIN-SOURCE", "local plugin source exceeds the bounded walk");
      const relativePath = prefix === "" ? child.name : `${prefix}/${child.name}`;
      const absolutePath = join(directory, child.name);
      const info = lstatSync(absolutePath);
      if (info.isSymbolicLink()) fail("HGO-PLUGIN-SOURCE", "local plugin source contains a symbolic link");
      if (info.isDirectory()) {
        visit(absolutePath, relativePath);
        continue;
      }
      if (!info.isFile() || info.nlink !== 1 || realpathSync(absolutePath) !== absolutePath) {
        fail("HGO-PLUGIN-SOURCE", "local plugin source contains an unsafe entry");
      }
      byteTotal += info.size;
      if (byteTotal > maxBytes) fail("HGO-PLUGIN-SOURCE", "local plugin source exceeds the bounded walk");
      entries.push({ path: relativePath, sha256: sha(readFileSync(absolutePath)) });
    }
  };
  visit(sourceRoot);
  return sha(entries);
}

// NVA-MKTHASH-2 (F3/F4): the ONLY caller of `pluginSourceTreeSha256()` that
// walks a tree outside this checkout (`externalLocalMarketplaceObservation()`'s
// real-directory-copy branch, NVA-MKTHASH-1). The registry read that can lead
// here is already bounded (`EXTERNAL_REGISTRY_TIMEOUT_MS`/
// `EXTERNAL_REGISTRY_MAX_BYTES` below); this applies the same bounded-external-
// input posture to the recursive walk that answer can trigger, and re-fails any
// `HGO-PLUGIN-SOURCE` this walker raises (bound exceeded, a planted symlink, or
// an unsafe entry) as a distinct `HGO-EXTERNAL-MARKETPLACE` failure that names
// the external tree instead of reusing the internal-checkout wording -- an
// operator reading a fail-closed refusal on the override path should not have
// to guess whether it was their own checkout or the external marketplace root
// that failed. `pluginSourceTreeSha256()` itself, and its one internal caller,
// are otherwise unchanged (see the comment on the function above).
function externalPluginSourceTreeSha256(entryTarget) {
  try {
    return pluginSourceTreeSha256(entryTarget, {
      maxEntries: EXTERNAL_MARKETPLACE_WALK_MAX_ENTRIES,
      maxBytes: EXTERNAL_MARKETPLACE_WALK_MAX_BYTES,
    });
  } catch (error) {
    if (!(error instanceof HumanGuardOverrideError) || error.code !== "HGO-PLUGIN-SOURCE") throw error;
    if (error.message === "local plugin source exceeds the bounded walk") {
      fail("HGO-EXTERNAL-MARKETPLACE", "external local marketplace plugin entry exceeds the bounded walk");
    }
    if (error.message === "local plugin source contains a symbolic link") {
      fail("HGO-EXTERNAL-MARKETPLACE", "external local marketplace plugin entry contains a symbolic link");
    }
    fail("HGO-EXTERNAL-MARKETPLACE", "external local marketplace plugin entry contains an unsafe entry");
  }
}

// ---------------------------------------------------------------------------------
// NVA-BL-20: the one admitted command of this class, `codex plugin add
// pipeline-core@agent-pipeline-local`, does not install from this checkout
// directly. Per ADR-0052 it resolves through a SEPARATE marketplace root that
// lives outside every checkout and carries a symlink (native Windows: a
// directory junction) at its own `plugins/pipeline-core` pointing back at a
// checkout's real source tree. Hashing only this checkout (above) therefore
// attested the wrong thing for this command class: an external root that is
// repointed or mutated between attestation and use was entirely outside what
// was observed.
//
// The locator is Codex's own marketplace registry, read through the host CLI in
// the same shape `lib/codex-host-plugin-list.mjs` reads the plugin registry:
// `codex plugin marketplace list --json` answers `{ "marketplaces": [ { "name":
// ..., "root": ..., "marketplaceSource": { "sourceType": ..., "source": ... } }
// ] }`. Registry entries carry no fixed key set -- a curated built-in entry
// records no `marketplaceSource` at all -- so only the fields relied on here are
// validated and unknown fields are ignored.
//
// `marketplaceSource.source`, NOT `root`, is the located directory: for a
// git-sourced marketplace `root` is a Codex-managed cache copy, whereas the
// in-place local topology is the one this repository's own preflight already
// asserts, `resolve(marketplaceSource.source, "plugins", "pipeline-core")` ===
// the installed plugin source path (scripts/pipeline-start-preflight.mjs).
//
// The registry answer is a LOCATOR ONLY and is never itself evidence: the proof
// is the filesystem verification below. A wrong or hostile answer can therefore
// only fail this observation closed, or hide a root -- and a hidden root is
// recorded as the typed `unobserved` state, which is folded into `statusSha256`
// like any other, so a later transition to `verified` (or to a different root)
// invalidates the request, the plan and any armed capability through the
// existing HGO-DRIFT comparison rather than passing unnoticed.
// ---------------------------------------------------------------------------------
const EXTERNAL_LOCAL_MARKETPLACE_NAME = "agent-pipeline-local";

const EXTERNAL_REGISTRY_TIMEOUT_MS = 5_000;

const EXTERNAL_REGISTRY_MAX_BYTES = 64 * 1024;

// NVA-MKTHASH-2 (F3): the registry read above is bounded (timeout + max
// bytes); the recursive walk a registry answer naming a real directory-copy
// entry can trigger (`externalPluginSourceTreeSha256()`, over `entryTarget`)
// was not, unlike the registry read itself. Sized against this checkout's own
// plugin-source tree (856 files / ~12.3 MiB, measured 2026-08-17) with
// roughly 5x/10x headroom for ordinary growth, so an honest deployment never
// trips them while a hostile or runaway external root still fails closed
// instead of reading indefinitely.
const EXTERNAL_MARKETPLACE_WALK_MAX_ENTRIES = 5_000;

const EXTERNAL_MARKETPLACE_WALK_MAX_BYTES = 128 * 1024 * 1024;

function codexMarketplaceRegistry(spawn) {
  let result;
  try {
    result = spawn("codex", ["plugin", "marketplace", "list", "--json"], {
      encoding: "utf8",
      // A closed environment, exactly like codex-host-plugin-list.mjs. PATH is
      // the one inherited value: the executable is looked up by name, the same
      // way this module already spawns `git`.
      env: {
        GIT_TERMINAL_PROMPT: "0",
        LANG: "C",
        LC_ALL: "C",
        NO_COLOR: "1",
        PATH: typeof process.env.PATH === "string" ? process.env.PATH : "",
      },
      maxBuffer: 2 * EXTERNAL_REGISTRY_MAX_BYTES,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: EXTERNAL_REGISTRY_TIMEOUT_MS,
    });
  } catch { return null; }
  if (!object(result)
    || result.status !== 0
    || (result.error !== undefined && result.error !== null)
    || (result.signal !== undefined && result.signal !== null)
    || typeof result.stdout !== "string") return null;
  const bytes = Buffer.byteLength(result.stdout, "utf8");
  if (bytes === 0 || bytes > EXTERNAL_REGISTRY_MAX_BYTES) return null;
  try { return JSON.parse(result.stdout); } catch { return null; }
}

function localAbsolutePath(value) {
  return typeof value === "string"
    && value.length > 0
    && !value.includes("\0")
    && isAbsolute(value)
    && resolve(value) === value;
}

function externalStat(path, message) {
  try { return lstatSync(path); }
  catch { return fail("HGO-EXTERNAL-MARKETPLACE", message); }
}

function externalRealpath(path, message) {
  try { return realpathSync(path); }
  catch { return fail("HGO-EXTERNAL-MARKETPLACE", message); }
}

/** Locate the registered external root, or null when the registry names none. */
function externalLocalMarketplaceLocation(registry) {
  if (!object(registry) || !Array.isArray(registry.marketplaces)) return null;
  const named = registry.marketplaces.filter((entry) =>
    object(entry) && entry.name === EXTERNAL_LOCAL_MARKETPLACE_NAME);
  if (named.length === 0) return null;
  // Two registrations under the reserved name are an ambiguous authority, never
  // a preference for either -- the same posture codex-host-plugin-list.mjs takes
  // for a doubly enabled plugin identity.
  if (named.length > 1) {
    fail("HGO-EXTERNAL-MARKETPLACE", "external local marketplace registration is ambiguous");
  }
  const source = named[0].marketplaceSource;
  // An entry that records no source locates nothing. That is an ABSENT
  // observation, not a mismatch: nothing has been contradicted yet.
  if (!object(source)) return null;
  // ADR-0052 reserves this name for the local development root. Serving it from
  // anywhere else means the admitted install does not resolve into any local
  // checkout, which is a contradiction, not an absence.
  if (source.sourceType !== "local") {
    fail("HGO-EXTERNAL-MARKETPLACE", "external local marketplace is not registered from a local source");
  }
  if (!localAbsolutePath(source.source)) {
    fail("HGO-EXTERNAL-MARKETPLACE", "external local marketplace source path is unsafe");
  }
  return source.source;
}

export function externalLocalMarketplaceObservation(repo, {
  registryReader = codexMarketplaceRegistry,
  spawn = spawnSync,
  // NVA-MKTHASH-1: this checkout's OWN pluginSourceTreeSha256(sourceRoot),
  // threaded in by the one caller (localPluginInstallSourceObservation, which
  // already computes it for statusSha256's own preimage) rather than
  // recomputed here from a second code path. A direct caller that omits it
  // (e.g. every existing link-shaped test in this suite) gets `null`, which
  // can never equal a real hash -- so the new real-directory acceptance path
  // below fails closed by default instead of silently trusting an unverified
  // comparison value.
  checkoutTreeSha256 = null,
} = {}) {
  const registry = registryReader(spawn);
  // A registry that is unreadable, or that does not answer in the documented
  // shape, observes nothing. It is never treated as "no local marketplace".
  if (!object(registry) || !Array.isArray(registry.marketplaces)) {
    return { state: "unobserved", reason: "registry-unavailable" };
  }
  const located = externalLocalMarketplaceLocation(registry);
  if (located === null) return { state: "unobserved", reason: "not-registered" };
  const rootInfo = externalStat(located, "external local marketplace root is unavailable");
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()
    || externalRealpath(located, "external local marketplace root is unavailable") !== located) {
    fail("HGO-EXTERNAL-MARKETPLACE", "external local marketplace root is unsafe");
  }
  const manifestPath = join(located, ".claude-plugin", "marketplace.json");
  const manifestInfo = externalStat(manifestPath, "external local marketplace declaration is unavailable");
  if (!manifestInfo.isFile() || manifestInfo.isSymbolicLink() || manifestInfo.nlink !== 1
    || externalRealpath(manifestPath, "external local marketplace declaration is unavailable") !== manifestPath) {
    fail("HGO-EXTERNAL-MARKETPLACE", "external local marketplace declaration is unsafe");
  }
  let manifest;
  try { manifest = JSON.parse(readFileSync(manifestPath, "utf8")); }
  catch { fail("HGO-EXTERNAL-MARKETPLACE", "external local marketplace declaration is malformed"); }
  const binds = manifest?.name === EXTERNAL_LOCAL_MARKETPLACE_NAME
    && Array.isArray(manifest?.plugins)
    && manifest.plugins.some((entry) => entry?.name === "pipeline-core" && entry?.source === "./plugins/pipeline-core");
  if (!binds) fail("HGO-EXTERNAL-MARKETPLACE", "external local marketplace does not bind pipeline-core");
  const pluginsDirectory = join(located, "plugins");
  const pluginsInfo = externalStat(pluginsDirectory, "external local marketplace plugins directory is unavailable");
  if (!pluginsInfo.isDirectory() || pluginsInfo.isSymbolicLink()
    || externalRealpath(pluginsDirectory, "external local marketplace plugins directory is unavailable") !== pluginsDirectory) {
    fail("HGO-EXTERNAL-MARKETPLACE", "external local marketplace plugins directory is unsafe");
  }
  // This entry is legitimately EITHER a symlink/directory junction (followed
  // instead of refused; pluginSourceTreeSha256 above still hard-fails on any
  // symlink inside the tree it walks) OR, since NVA-MKTHASH-1, a real,
  // non-symlinked directory copy. For the symlink/junction case, where this
  // entry points IS the question, so it is resolved and required to be
  // exactly this checkout's own plugin source root -- already content-hashed
  // above by `pluginTreeSha256`, so THAT case never walks the external tree at
  // all (corrected per Critic finding F1, dispatch NVA-MKTHASH-2 -- this
  // comment previously claimed that of both cases, which stopped being true
  // once the real-directory-copy branch below started walking the external
  // tree via the bounded `externalPluginSourceTreeSha256()`).
  const entryPath = join(pluginsDirectory, "pipeline-core");
  const entryInfo = externalStat(entryPath, "external local marketplace plugin entry is unavailable");
  const entryTarget = externalRealpath(entryPath, "external local marketplace plugin entry does not resolve");
  if (entryTarget === join(repo.root, "plugins", "pipeline-core")) {
    const targetInfo = externalStat(entryTarget, "external local marketplace plugin entry is unavailable");
    if (!targetInfo.isDirectory()) {
      fail("HGO-EXTERNAL-MARKETPLACE", "external local marketplace plugin entry is not a directory");
    }
    return {
      state: "verified",
      rootSha256: sha(located),
      manifestSha256: sha(readFileSync(manifestPath)),
      entryKind: entryInfo.isSymbolicLink() ? "link" : "directory",
    };
  }
  // NVA-MKTHASH-1: a real, non-symlinked directory here can never resolve to
  // this checkout's own path above (a different filesystem location) -- that
  // is exactly the deliberate, PO-confirmed rsync-copy deployment shape the
  // symlink-only check above fails closed on today. Accept it ONLY when its
  // full content hash, computed by the SAME walker used for this checkout's
  // own attestation (pluginSourceTreeSha256, applied here through the bounded
  // `externalPluginSourceTreeSha256()` variant added by NVA-MKTHASH-2 -- so
  // an internal symlink planted inside the copy still hard-fails exactly as
  // it would for the internal checkout, now surfaced as a distinct
  // HGO-EXTERNAL-MARKETPLACE failure naming the external tree, and a
  // pathologically large or hostile copy fails closed on the walk bound
  // instead of reading indefinitely), is EXACTLY equal to the checkout's own
  // hash. Any divergence -- stale, tampered, unrelated, or partially synced --
  // falls through to the same fail-closed posture as a non-resolving symlink,
  // just with a message that names the actual failure mode (content mismatch,
  // not resolution failure) instead of reusing the symlink-resolution message
  // for an unrelated cause.
  if (!entryInfo.isSymbolicLink() && entryInfo.isDirectory()) {
    const copyTreeSha256 = externalPluginSourceTreeSha256(entryTarget);
    if (checkoutTreeSha256 !== null && copyTreeSha256 === checkoutTreeSha256) {
      return {
        state: "verified",
        rootSha256: sha(located),
        manifestSha256: sha(readFileSync(manifestPath)),
        entryKind: "directory-copy",
      };
    }
    fail("HGO-EXTERNAL-MARKETPLACE", "external local marketplace plugin entry content does not match this checkout");
  }
  fail("HGO-EXTERNAL-MARKETPLACE", "external local marketplace does not resolve to this checkout");
}

// NVA-BL-20 F5: `options` is forwarded verbatim to
// `externalLocalMarketplaceObservation()`, whose `spawn` option runs the `codex` CLI --
// NOT the `git` binary. The three exported entry points therefore carry a second,
// separately named `codexSpawn` parameter for it and pass it as `{ spawn: codexSpawn }`
// here. Their existing `spawn` parameter is the host-Git topology adapter and stays
// bound to `topology()`/`repositoryObservation()`: the suite's global-plugin-install
// fixtures deliberately stub git-unavailable at some stages while relying on the real
// `spawnSync` at others, so one parameter serving both roles cannot express them.
export function localPluginInstallSourceObservation(repo, options = {}) {
  if (!isPipelineSourceRoot(repo.root)) fail("HGO-PLUGIN-SOURCE", "repository is not a Pipeline plugin source checkout");
  const marketplace = join(repo.root, ".claude-plugin", "marketplace.json");
  const sourceRoot = join(repo.root, "plugins", "pipeline-core");
  const manifest = join(sourceRoot, ".codex-plugin", "plugin.json");
  const sourceInfo = lstatSync(sourceRoot);
  if (!sourceInfo.isDirectory() || sourceInfo.isSymbolicLink() || realpathSync(sourceRoot) !== sourceRoot) {
    fail("HGO-PLUGIN-SOURCE", "local plugin source directory is unsafe");
  }
  for (const path of [marketplace, manifest]) {
    const info = lstatSync(path);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || realpathSync(path) !== path) {
      fail("HGO-PLUGIN-SOURCE", "local plugin source file is unsafe");
    }
  }
  let marketplaceValue;
  try { marketplaceValue = JSON.parse(readFileSync(marketplace, "utf8")); }
  catch { fail("HGO-PLUGIN-SOURCE", "local marketplace declaration is malformed"); }
  // ADR-0052: this checkout's OWN `.claude-plugin/marketplace.json` self-names
  // the published identity `agent-pipeline`, never `agent-pipeline-local` --
  // that name is reserved for the separate, external local-marketplace root
  // the ADR mandates, which is deliberately not a committed path this
  // function can discover or inspect. This check therefore attests that the
  // checkout's own manifest is intact and still declares the exact
  // `pipeline-core` -> `./plugins/pipeline-core` binding, not that it IS the
  // local marketplace consulted by `codex plugin add
  // pipeline-core@agent-pipeline-local` (the tree hash below is the actual
  // content attestation; this is the checkout-identity attestation).
  const registered = marketplaceValue?.name === "agent-pipeline"
    && Array.isArray(marketplaceValue?.plugins)
    && marketplaceValue.plugins.some((entry) => entry?.name === "pipeline-core" && entry?.source === "./plugins/pipeline-core");
  if (!registered) fail("HGO-PLUGIN-SOURCE", "local marketplace does not bind pipeline-core");
  // NVA-MKTHASH-1: computed HERE, once, so it can be threaded into
  // externalLocalMarketplaceObservation() below as the exact comparison value
  // for a real, non-symlinked directory-copy entry -- the SAME hash
  // statusSha256's own preimage folds in a few lines down, never a second,
  // independently recomputed value from a different code path.
  const pluginTreeSha256 = pluginSourceTreeSha256(sourceRoot);
  // NVA-BL-20: the external root the admitted command actually resolves
  // through, folded into the SAME attestation hash -- so a repointed or mutated
  // external root, and equally a transition into or out of the typed
  // `unobserved` state, invalidates the request/plan/capability chain that
  // `statusSha256` binds.
  const externalMarketplace = externalLocalMarketplaceObservation(repo, { ...options, checkoutTreeSha256: pluginTreeSha256 });
  return {
    fingerprintSha256: sha({ physicalRoot: repo.root, physicalCommon: repo.common }),
    head: null,
    tree: null,
    // The observation itself, not only its hash. `statusSha256` below folds this
    // exact object in, but a caller or operator reading the attestation could
    // not tell WHICH branch applied -- verified, or which typed `unobserved`
    // reason -- without recomputing the hash against every candidate. Exposing
    // it costs nothing (it is the same value, hashes and typed tokens only, no
    // filesystem path) and is what makes a `not-registered` observation legible
    // in a request/plan/capability record instead of an opaque digest change.
    // Adding this key changes `canonical(repository)`, so any capability armed
    // before this change now fails the existing HGO-DRIFT comparison and is
    // replanned -- fail-closed, and the intended one-time transition.
    externalMarketplace,
    statusSha256: sha({
      kind: "local-plugin-install-source.v2",
      marketplaceSha256: sha(readFileSync(marketplace)),
      manifestSha256: sha(readFileSync(manifest)),
      pluginTreeSha256,
      externalMarketplace,
    }),
  };
}

export function isPipelineSourceRoot(root) {
  return existsSync(join(root, "plugins", "pipeline-core", ".codex-plugin", "plugin.json"))
    && existsSync(join(root, "harness", "scripts", "verify.mjs"));
}

export function secureDirectory(path, {
  platform = process.platform,
  assessWindowsPrivatePathFn = assessWindowsPrivatePath,
  hardenWindowsPrivateDirectoryFn = hardenWindowsPrivateDirectory,
} = {}) {
  // WIN-AP-S6 (Ruling 162): the repository-private `agent-pipeline` segment of `path` is created, repaired in
  // place or refused by the one hardened entry point BEFORE anything below it is touched, so the walk below
  // only ever sees a segment that already ended private. The injected platform and Windows probes are passed
  // through; the entry point's typed refusals are mapped onto this function's own closed error vocabulary.
  try {
    ensureAgentPipelineSegmentOf(path, {
      platform,
      assess: assessWindowsPrivatePathFn,
      harden: hardenWindowsPrivateDirectoryFn,
    });
  } catch (error) {
    if (!(error instanceof PrivateBoundaryError)) throw error;
    if (error.code === "PB-WINDOWS-ASSURANCE") fail("HGO-DACL", "override directory DACL is not owner-private");
    if (error.code === "PB-ROOT-INSECURE") fail("HGO-PERMISSIONS", "override directory is not owner-private");
    fail("HGO-STORAGE", "override directory is unsafe");
  }
  // `mkdirSync(path, { recursive: true })` can silently create several missing
  // intermediate components in one call (e.g. a shared `.../agent-pipeline/`
  // parent AND its child in one shot). Walking and hardening only the final
  // `path` therefore left a newly-created SHARED intermediate with the
  // default inherited Windows ACL -- live-reproduced, NVA-PAWINACL-2. Record
  // BEFORE creating anything which components are missing, from `path`
  // upward to the nearest existing ancestor, so every one of them gets the
  // same harden/assess treatment the original code only gave the leaf --
  // mirroring the walk `ensurePhysicalPrivateDirectory()`
  // (po-gate-profile-publisher.mjs) already does for the identical problem,
  // adapted to this function's own dependency-injection signature.
  const missing = [];
  let cursor = path;
  while (!existsSync(cursor)) {
    missing.unshift(cursor);
    const parent = dirname(cursor);
    if (parent === cursor) break; // filesystem root guard, defensive only
    cursor = parent;
  }

  mkdirSync(path, { recursive: true, mode: 0o700 });

  // Every component in `missing` was, by construction, absent before the
  // mkdirSync above and is therefore newly created by it. If nothing was
  // missing, `path` itself already existed -- the original single-path
  // behavior for that case.
  const walk = missing.length > 0
    ? missing.map((component) => ({ component, created: true }))
    : [{ component: path, created: false }];

  for (const { component, created } of walk) {
    const info = lstatSync(component);
    if (!info.isDirectory() || info.isSymbolicLink()) {
      fail("HGO-STORAGE", "override directory is unsafe");
    }
    if (platform === "win32") {
      const assurance = created
        ? hardenWindowsPrivateDirectoryFn(component)
        : assessWindowsPrivatePathFn(component);
      if (assurance.status !== "secure") fail("HGO-DACL", "override directory DACL is not owner-private");
    } else if ((info.mode & 0o077) !== 0) {
      try { chmodSync(component, 0o700); } catch {}
      if ((lstatSync(component).mode & 0o077) !== 0) fail("HGO-PERMISSIONS", "override directory is not owner-private");
    }
  }
  return path;
}

export function storage(common) {
  const base = secureDirectory(join(common, "agent-pipeline", "human-guard-overrides"));
  return {
    base,
    requests: secureDirectory(join(base, "requests")),
    // Part A (design doc §1.4 step 1): the persisted plan snapshot, one file per
    // (requestSha256, authorSourceRoot) pair, written with the identical
    // writeExclusive/writeAtomic discipline `requests`/`capabilities` already use.
    plans: secureDirectory(join(base, "plans")),
    capabilities: secureDirectory(join(base, "capabilities")),
    briefedAuthorizations: secureDirectory(join(base, "briefed-authorizations")),
    locks: secureDirectory(join(base, "locks")),
    key: join(base, "audit.key"),
    audit: join(base, "audit.jsonl"),
    auditHead: join(base, "audit.head.json"),
    auditLock: join(base, "audit.lock"),
    auditLockRecovery: join(base, "audit.lock.recover"),
    // R-AC-08: the command-offer journal is a SEPARATE file in the same private
    // directory, never a member of the HMAC-chained override ledger above.
    commandOffers: join(base, "command-offers.jsonl"),
  };
}

export function safePrivateFile(path, {
  absent = false,
  platform = process.platform,
  assessWindowsPrivatePathFn = assessWindowsPrivatePath,
} = {}) {
  if (!existsSync(path)) {
    if (absent) return null;
    fail("HGO-STORAGE", "required override file is missing");
  }
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) fail("HGO-STORAGE", "override file is unsafe");
  if (platform === "win32") {
    if (assessWindowsPrivatePathFn(path).status !== "secure") {
      fail("HGO-DACL", "override file DACL is not owner-private");
    }
  } else if ((info.mode & 0o077) !== 0) fail("HGO-PERMISSIONS", "override file is not owner-private");
  return info;
}

export function writeExclusive(path, bytes) {
  const fd = openSync(path, "wx", 0o600);
  try { writeFileSync(fd, bytes); }
  finally { closeSync(fd); }
  safePrivateFile(path);
}

export function writeAtomic(path, bytes) {
  const tmp = `${path}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
  try {
    writeExclusive(tmp, bytes);
    renameSync(tmp, path);
    safePrivateFile(path);
  } finally {
    try { unlinkSync(tmp); } catch {}
  }
}

export function readJson(path) {
  safePrivateFile(path);
  let value;
  try { value = JSON.parse(readFileSync(path, "utf8")); }
  catch { fail("HGO-STORAGE", "override file is malformed"); }
  return value;
}

export function boundPluginProvider(plugin) {
  if (plugin?.provider === undefined) return "codex";
  if (plugin.provider === "antigravity") return "antigravity";
  fail("HGO-PLUGIN", "bound plugin provider is invalid");
}

export const HGO_UNBORN_TREE_OID_INTERNAL = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

export function nativeTargetStat(info) {
  return { dev: String(info.dev), ino: String(info.ino), mode: info.mode & 0o777,
    uid: typeof info.uid === "number" ? info.uid : null };
}

export const NATIVE_FILE_TOOLS = new Set(["Edit", "Write", "apply_patch"]);

export function key(paths, { create = false } = {}) {
  if (!existsSync(paths.key)) {
    if (!create) fail("HGO-AUDIT-KEY", "audit key is missing");
    try { writeExclusive(paths.key, randomBytes(32)); }
    catch (error) {
      // Two first appends may race before an audit lock exists. The exclusive
      // key publication has one winner; every loser authenticates the winner's
      // exact private key below rather than replacing it.
      if (error?.code !== "EEXIST") throw error;
    }
  }
  safePrivateFile(paths.key);
  const bytes = readFileSync(paths.key);
  if (bytes.length !== 32) fail("HGO-AUDIT", "audit key is invalid");
  return bytes;
}
