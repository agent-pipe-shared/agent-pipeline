// SPDX-License-Identifier: SUL-1.0
// Guard module "human-guard-override-c34-2-core" (layer 1), split out of human-guard-override.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readFileSync, readSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { parseGuardCommand } from "./guard-command-grammar-core.mjs";
import { LEGACY_STATE, NEUTRAL_STATE, resolveProjectAuthorityPaths } from "./project-authority.mjs";
import { NATIVE_TARGET_MAX_FILES, fail } from "./human-guard-override-patch-core.mjs";
import { HGO_NATIVE_TARGET_PREIMAGES_SCHEMA, HGO_SIGNATURE_INTENT_POLICY_REVISION, HGO_SIG_POLICY_REV_UNBORN_INTERNAL, HGO_UNBORN_SENTINEL_INTERNAL, HGO_UNBORN_TREE_OID_INTERNAL, NATIVE_FILE_TOOLS, NATIVE_PLAN_SCHEMA, SAFE_ID, SHA256, attemptTimeout, boundPluginProvider, canonical, exactKeys, git, isPipelineSourceRoot, key, localPluginInstallSourceObservation, nativeTargetStat, object, physicalRoot, sha } from "./human-guard-override-c34-1-core.mjs";

export function pluginIdentity(pluginRoot, provider = "codex") {
  if (provider !== "codex" && provider !== "antigravity") {
    fail("HGO-PLUGIN", "loaded plugin provider is invalid");
  }
  const root = physicalRoot(pluginRoot);
  const manifestPath = join(root, ".codex-plugin", "plugin.json");
  const agyManifestPath = join(root, "plugin.json");
  const adapterPath = join(root, "hooks", "codex-pretool-guard.mjs");
  const grammarPath = join(root, "hooks", "guard-command-grammar.mjs");
  // Candidate 33 (L2-grammar): the grammar implementation lives in lib/ and the hook file is its facade, so the identity binds BOTH files.
  const grammarCorePath = join(root, "lib", "guard-command-grammar-core.mjs");
  const policyPath = join(root, "lib", "human-guard-override.mjs");
  // Candidate 33 (HG series): override code moves out of the facade into lib/human-guard-override-<seam>-core.mjs files, so the
  // identity binds the facade AND every such file (sorted by name): a cut never drops bytes out of the identity.
  const policyCorePaths = existsSync(join(root, "lib"))
    ? readdirSync(join(root, "lib")).filter((name) => /^human-guard-override-[a-z0-9]+(?:-[a-z0-9]+)*-core\.mjs$/u.test(name)).sort().map((name) => join(root, "lib", name))
    : [];
  const windowsPrivatePath = join(root, "lib", "windows-private-state.mjs");
  const cliPath = join(root, "scripts", "guard-human-override.mjs");
  for (const path of [
    manifestPath,
    agyManifestPath,
    adapterPath,
    grammarPath,
    grammarCorePath,
    policyPath,
    ...policyCorePaths,
    windowsPrivatePath,
    cliPath,
  ]) {
    if (!existsSync(path)) continue;
    const info = lstatSync(path);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || realpathSync(path) !== path) {
      fail("HGO-PLUGIN", "loaded plugin file identity is unsafe");
    }
  }
  let manifest;
  const activeManifestPath = provider === "antigravity"
    ? (existsSync(agyManifestPath) ? agyManifestPath : null)
    : (existsSync(manifestPath) ? manifestPath : (existsSync(agyManifestPath) ? agyManifestPath : null));
  if (!activeManifestPath) fail("HGO-PLUGIN", "loaded plugin manifest is missing");
  try { manifest = JSON.parse(readFileSync(activeManifestPath, "utf8")); }
  catch { fail("HGO-PLUGIN", "loaded plugin manifest is malformed"); }
  if ((provider === "antigravity" && manifest?.name !== "agent-pipeline-core")
    || (provider === "codex" && manifest?.name !== "pipeline-core" && manifest?.name !== "agent-pipeline-core")
    || (provider === "antigravity" && (typeof manifest.version !== "string" || manifest.version.trim() === ""))
    || (provider === "codex" && typeof manifest.version !== "string" && !existsSync(agyManifestPath))) {
    fail("HGO-PLUGIN", "loaded plugin identity is invalid");
  }
  return {
    ...(provider === "antigravity" ? { provider } : {}),
    root,
    name: manifest.name,
    version: manifest.version || "0.0.0",
    manifestSha256: sha(readFileSync(activeManifestPath)),
    adapterSha256: sha(readFileSync(adapterPath)),
    grammarSha256: sha(Buffer.concat([readFileSync(grammarPath), readFileSync(grammarCorePath)])),
    policySha256: policyCorePaths.length === 0
      ? sha(readFileSync(policyPath))
      : sha(Buffer.concat([readFileSync(policyPath), ...policyCorePaths.map((path) => readFileSync(path))])),
    windowsPrivateSha256: sha(readFileSync(windowsPrivatePath)),
    cliSha256: sha(readFileSync(cliPath)),
  };
}

export function policyIdentity(root, pluginRoot, denials) {
  const hooksRoot = join(pluginRoot, "hooks");
  const guards = [...new Set(denials.map(({ guard }) => String(guard)))].sort().map((guard) => {
    const path = SAFE_ID.test(guard) ? join(hooksRoot, guard) : null;
    if (path === null || !existsSync(path)) return { guard, implementationSha256: null };
    const info = lstatSync(path);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || realpathSync(path) !== path) {
      fail("HGO-PLUGIN", "guard implementation identity is unsafe");
    }
    return { guard, implementationSha256: sha(readFileSync(path)) };
  });
  const project = [
    ".claude/settings.json",
    ".claude/guard-config.json",
    ".claude/pipeline.json",
    "project/guard-config.json",
    "project/pipeline.json",
    ".agents/hooks.json",
    ".claude/pipeline.yaml",
    "project/pipeline.yaml",
  ].map((path) => {
    const absolute = join(root, path);
    if (!existsSync(absolute)) return { path, status: "absent", sha256: null };
    const info = lstatSync(absolute);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || realpathSync(absolute) !== absolute) {
      fail("HGO-POLICY", "project guard policy identity is unsafe");
    }
    return { path, status: "present", sha256: sha(readFileSync(absolute)) };
  });
  return { guards, project };
}

function stateObservation(root) {
  let authority = null;
  try { authority = resolveProjectAuthorityPaths({ rootDir: root }); } catch {}
  const stateRelPath = authority?.status === "ready"
    ? authority.state
    : (existsSync(join(root, NEUTRAL_STATE)) ? NEUTRAL_STATE : LEGACY_STATE);
  const path = join(root, stateRelPath);
  if (!existsSync(path)) {
    return { status: "absent", path: stateRelPath, sha256: null, continuityRevision: null };
  }
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || realpathSync(path) !== path) {
    fail("HGO-STATE", "Pipeline State identity is unsafe");
  }
  const bytes = readFileSync(path);
  let value;
  try { value = JSON.parse(bytes); } catch {
    return { status: "malformed", path: stateRelPath, sha256: sha(bytes), continuityRevision: null };
  }
  const revision = value?.continuity?.revision ?? null;
  if (revision !== null && (!Number.isSafeInteger(revision) || revision < 0)) {
    return { status: "invalid", path: stateRelPath, sha256: sha(bytes), continuityRevision: null };
  }
  return { status: "present", path: stateRelPath, sha256: sha(bytes), continuityRevision: revision };
}

// `git symbolic-ref -q HEAD` succeeding (HEAD is attached to a branch ref) together
// with `git rev-parse --verify -q HEAD` failing (that branch resolves to no object
// yet) is git's own, locale-independent, exit-code-only signal for "unborn branch" --
// deliberately not a match against `git rev-parse HEAD`'s human-readable stderr text,
// which is fragile across git versions/locales and has no precedent anywhere else in
// this file (every other branch here reads `result.status`/`result.error`, never
// stderr content). A detached HEAD, or a genuinely missing/corrupt HEAD, both fail
// `symbolic-ref -q HEAD` too and so still fall through to the original crash path
// below, unchanged.
function isUnbornBranch(root, spawn, deadline = null) {
  const symbolic = spawn("git", ["symbolic-ref", "-q", "HEAD"], { cwd: root, encoding: "utf8", shell: false, timeout: attemptTimeout(deadline) });
  if (symbolic?.status !== 0 || symbolic?.error) return false;
  const verify = spawn("git", ["rev-parse", "--verify", "-q", "HEAD"], { cwd: root, encoding: "utf8", shell: false, timeout: attemptTimeout(deadline) });
  // C32: a probe that did not RUN (timed out at the planning floor, or could not start) says nothing about the branch; reading it as "unborn" would bind head null and the empty tree of a repository that has commits.
  // It is the same typed refusal every other git call of the observation gives; only a git that ran and exited non-zero means unborn.
  if (verify?.error) {
    const outcome = verify.error.code ?? verify.error.name ?? "error";
    fail("HGO-GIT", `repository identity is unavailable (operation=rev-parse---verify--q-HEAD, outcome=${outcome})`);
  }
  return verify?.status !== 0;
}

// PHX merge: governance/events/** writes must not count as working-tree drift for the
// override's statusSha256 binding (see repositoryObservation() below) -- kept alongside
// isUnbornBranch() above, an orthogonal Nova-side fix; both apply to the same observation.
export function filterGovernanceEventsStatus(statusOutput) {
  if (typeof statusOutput !== "string") return "";
  return statusOutput
    .split("\n")
    .filter((line) => {
      if (line.length < 4) return false;
      const rawPath = line.slice(3).trim();
      const normalizedPath = rawPath.split("\\").join("/");
      return !normalizedPath.startsWith("governance/events/") && normalizedPath !== "governance/events";
    })
    .join("\n");
}

// `deadline` (optional, from topology().planningDeadline) bounds every git call of the observation by the budget of the planning that already ran; without it the observation is exactly as before.
export function repositoryObservation(root, spawn = spawnSync, deadline = null) {
  const common = git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"], spawn, deadline);
  const physicalCommon = realpathSync(isAbsolute(common) ? common : resolve(root, common));
  const unborn = isUnbornBranch(root, spawn, deadline);
  const rawStatus = git(root, ["status", "--porcelain=v1", "--untracked-files=all"], spawn, deadline);
  return {
    fingerprintSha256: sha({ physicalRoot: realpathSync(root), physicalCommon }),
    head: unborn ? null : git(root, ["rev-parse", "HEAD"], spawn, deadline),
    tree: unborn ? HGO_UNBORN_TREE_OID_INTERNAL : git(root, ["rev-parse", "HEAD^{tree}"], spawn, deadline),
    statusSha256: sha(filterGovernanceEventsStatus(rawStatus)),
    state: stateObservation(root),
  };
}

// AC-258 (unborn HEAD): createPoApprovalIntent() demands a 40-64 hex commit id, so the unborn
// observation (`head: null` with tree === HGO_UNBORN_TREE_OID_INTERNAL, see repositoryObservation()) is
// bound into the signed intent as an explicit, typed candidate -- never skipped, never an
// opaque rejection: the commit is git's all-zero null object id (no real commit can carry
// it) and the policy revision carries an `-unborn` suffix. A born observation maps to the
// unchanged historical candidate and revision, so every born digest is byte-identical.
// A null head WITHOUT the unborn tree (the global-plugin-install observation) is deliberately
// not mapped and keeps failing intent construction exactly as before.
function isUnbornObservation(repository) {
  return repository?.head === null && repository?.tree === HGO_UNBORN_TREE_OID_INTERNAL;
}

export function signatureIntentCandidate(repository) {
  return { commit: isUnbornObservation(repository) ? HGO_UNBORN_SENTINEL_INTERNAL : repository.head, tree: repository.tree };
}

export function signatureIntentPolicyRevision(repository) {
  return isUnbornObservation(repository) ? HGO_SIG_POLICY_REV_UNBORN_INTERNAL : HGO_SIGNATURE_INTENT_POLICY_REVISION;
}

// NVA-HGOFIX-1 (sibling fix ba562481 for po-human-approval.mjs's outside()): rewriting
// backslashes to forward slashes is a WIN32-ONLY concern -- there, node:path returns
// backslash-separated output. On POSIX a backslash is an ORDINARY filename character,
// never a path separator, so applying the rewrite unconditionally turned a legal
// single-component name like `..\keys` into `../keys` and made an in-root path read as an
// escape from root -- in both directions that matter: safePath() then REFUSED a legitimate
// in-root path (fail-closed), and crossBoundaryTarget(), whose escape test is the only gate
// into the cross-repository-target class, ACCEPTED the same in-root path as an out-of-root
// target (fail-open), skipping the in-root symlink-safety walk and the relative-path
// hardBoundaryPath() refusal that class deliberately never runs.
// NVA-HGOFIX-2: platform is injected (default process.platform), mirroring the file's own
// secureDirectory()/safePrivateFile() idiom, so the win32 branch of this security-relevant
// normalization is provable from a POSIX host instead of only reachable on a real win32 one.
export const separatorNormalized = (value, { platform = process.platform } = {}) => (platform === "win32" ? value.split("\\").join("/") : value);

/**
 * Part A step 3 (design doc §1.4): the ONLY repository-adjacent re-check left at
 * arm time, deliberately narrowed to what genuinely cannot wait for the persisted
 * plan to be trusted as-is -- the calling repository's physical fingerprint (3a),
 * the project's guard/policy configuration (3b), and, restored per Critic round 1
 * Finding 2 / ADR-0058's "recursive-verifier hole" concern, the override
 * machinery's OWN code identity (3c, HGO-PLUGIN-DRIFT -- deliberately not the
 * reused HGO-DRIFT, so an audit reader can tell a machinery-tamper refusal apart
 * from a repository-freshness refusal). Returns the one fresh repository
 * observation taken for 3a so the caller can bind `capabilityCore.repository` to
 * what was actually live at arm time, not the plan-frozen snapshot -- exactly
 * GMW's own precedent for `openingTreeSha256` (guard-maintenance-window.mjs
 * :530-532).
 */
export function armTimeFreshnessCheck({ repo, pluginRoot, planned, spawn }) {
  const isLocalPluginInstall = planned.mode === "global-plugin-install";
  const repository = isLocalPluginInstall
    ? localPluginInstallSourceObservation(repo)
    : repositoryObservation(repo.root, spawn);
  if (repository.fingerprintSha256 !== planned.repository.fingerprintSha256) {
    fail("HGO-DRIFT", "override repository fingerprint drifted before arming");
  }
  const policy = policyIdentity(repo.root, pluginRoot, planned.denials);
  if (canonical(policy) !== canonical(planned.policy)) {
    fail("HGO-DRIFT", "override policy identity drifted before arming");
  }
  const plugin = pluginIdentity(pluginRoot, boundPluginProvider(planned.plugin));
  if (canonical(plugin) !== canonical(planned.plugin)) {
    fail("HGO-PLUGIN-DRIFT", "override machinery plugin identity drifted before arming");
  }
  if (planned.schema === NATIVE_PLAN_SCHEMA) {
    assertNativeTargets(repo.root, planned);
    if (repository.head !== planned.repository.head || repository.tree !== planned.repository.tree
      || canonical(repository.state) !== canonical(planned.repository.state)) {
      fail("HGO-CANDIDATE-DRIFT", "native signed candidate or lifecycle state changed before arming");
    }
  }
  return repository;
}

/**
 * NVA-CF-HGOCANDIDATEDRIFT: a best-effort, ADVISORY-ONLY signal for the `plan` CLI step
 * (scripts/guard-human-override.mjs), surfaced on stderr only -- it is never folded into
 * the plan/request/capability JSON shape or hash preimage (PLAN_KEYS/CAPABILITY_KEYS/
 * REQUEST_SCHEMA are untouched by this function) and never gates or refuses anything.
 * `git worktree list` is one cheap, read-only subprocess call and catches ONE class of
 * concurrent-commit risk for the HGO-CANDIDATE-DRIFT refusal above: another dispatch or
 * session working in an isolated worktree that could land a commit and move HEAD before
 * this ceremony's signature is consumed. It deliberately does NOT attempt to detect the
 * other, arguably more common class in this repository's own history -- a concurrent
 * commit landing directly into THIS shared checkout, with no separate worktree at all --
 * because there is no cheap, reliable signal for that case (see
 * docs/push-release-flow.md). Never throws: a `plan` call must never fail because this
 * advisory could not be computed (unusual git version, detached-common-dir edge case,
 * etc.) -- `checked: false` is the honest "could not determine" answer, not an error.
 */
export function concurrentWorktreeAdvisory(root, spawn = spawnSync) {
  try {
    const result = spawn("git", ["worktree", "list", "--porcelain"], { cwd: root, encoding: "utf8", shell: false, timeout: 5000 });
    if (result?.status !== 0 || result?.error || typeof result.stdout !== "string") return { checked: false, otherWorktrees: 0 };
    const count = result.stdout.split("\n").filter((line) => line.startsWith("worktree ")).length;
    return { checked: true, otherWorktrees: Math.max(0, count - 1) };
  } catch {
    return { checked: false, otherWorktrees: 0 };
  }
}

export function safePath(root, candidate, { platform = process.platform } = {}) {
  if (typeof candidate !== "string" || candidate.trim() === "" || candidate.includes("\0")) return null;
  const absolute = resolve(root, candidate);
  const rel = separatorNormalized(relative(root, absolute), { platform });
  if (rel === "" || rel === "." || rel === ".." || rel.startsWith("../") || isAbsolute(rel)) return null;
  let cursor = root;
  const components = rel.split("/");
  for (let index = 0; index < components.length; index += 1) {
    cursor = join(cursor, components[index]);
    if (!existsSync(cursor)) break;
    const info = lstatSync(cursor);
    if (info.isSymbolicLink()
      || realpathSync(cursor) !== cursor
      || (index < components.length - 1 && !info.isDirectory())
      || (index === components.length - 1 && info.isFile() && info.nlink !== 1)) {
      return null;
    }
  }
  return { absolute, relative: rel };
}

export function protectedPath(path) {
  const normalized = path.toLowerCase();
  return normalized === ".claude/pipeline-state.json"
    || normalized.startsWith(".claude/pipeline-state.json.")
    || normalized === ".claude/pipeline.yaml"
    || normalized === ".claude/pipeline.json"
    || normalized === ".claude/settings.json"
    || normalized === ".claude/settings.local.json"
    || normalized === ".claude/guard-config.json"
    || normalized === ".claude/guard-override.log.jsonl"
    || normalized === "project/pipeline-state.json"
    || normalized.startsWith("project/pipeline-state.json.")
    || normalized === "project/pipeline.yaml"
    || normalized === "project/pipeline.json"
    || normalized === "project/guard-config.json"
    || normalized === "project/guard-override.log.jsonl"
    || normalized === "pipeline.user.yaml"
    || normalized === ".agent-pipeline" || normalized.startsWith(".agent-pipeline/")
    || normalized === ".git" || normalized.startsWith(".git/")
    || normalized === ".codex" || normalized.startsWith(".codex/")
    || normalized === ".agents" || normalized.startsWith(".agents/")
    || /(^|\/)(?:secrets?|credentials?|tokens?|id_rsa|id_ed25519)(?:[./_-]|$)/u.test(normalized);
}

export function hardBoundaryPath(path) {
  const normalized = path.toLowerCase();
  return normalized === ".git" || normalized.startsWith(".git/")
    || normalized === ".codex" || normalized.startsWith(".codex/")
    || normalized === ".agents" || normalized.startsWith(".agents/")
    || normalized === ".agent-pipeline" || normalized.startsWith(".agent-pipeline/")
    || /(^|\/)(?:secrets?|credentials?|tokens?|id_rsa|id_ed25519)(?:[./_-]|$)/u.test(normalized);
}

// PO decision 2026-10-23 (row 29, supersedes the 2026-10-17 AC-258 up-front refusal): every
// deadlock must stay repairable by signature in the user repo. pipeline.user.yaml is therefore
// an ordinary protected path again: an agent edit is refused by the gate-strength guard and
// answered with the signed-override route, bound to the exact tool input like every other
// route. A widening edit is admitted only by a capability the human armed by signature
// (ADR-0059: no per-file exception); a narrowing edit needs nothing.

export function pipelineSourcePath(path) {
  const normalized = path.toLowerCase();
  return normalized === "plugins/pipeline-core" || normalized.startsWith("plugins/pipeline-core/");
}

// ---------------------------------------------------------------------------------
// ADR-0059 Decision 6: a target outside `root` is a distinct, honestly-scoped eligible
// class ("cross-repository-target"), never a broadening of the in-root symlink-safety
// contract safePath() enforces. safePath() returns null for FOUR different reasons -- a
// malformed candidate, a candidate that resolves to root itself, a candidate that
// genuinely ESCAPES root, or an IN-ROOT candidate that fails its own symlink-safety walk
// (an attack, not a cross-repository target: this repository's own "pipeline author
// repair binds..." test depends on exactly that fourth case staying refused, via a
// symlink planted INSIDE the repo). crossBoundaryTarget() therefore re-derives ONLY the
// "genuinely escapes root" test safePath() itself uses -- never the symlink walk, which
// has no meaning for a location outside root -- so a null from this function can only
// mean "not an escape" or "a sensitive target", never "treat the existing refusal as
// avoidable".
//
// What this function says yes to, and what it deliberately never checks, is the class's
// own honesty (carried into decisionPreview()'s scopeAttestation below rather than left
// implicit): a well-formed, non-empty, non-null-byte path that genuinely escapes `root`
// and does not match the SAME sensitive-pattern refusal every in-root path is already
// held to (hardBoundaryPath()'s secrets/credentials/tokens/private-key regex -- its exact
// `.git`/`.codex`/`.agent-pipeline` match is inert here by construction, since those
// anchor on the ENTIRE normalized string, which an absolute out-of-root path is never
// equal to or prefixed by). It is never asked whether the target exists, is a git
// repository, or is safe from a symlink swap between authorization and consumption --
// HGO's physical-identity model (topology(), physicalRoot()) never extends there.
export function crossBoundaryTarget(root, candidate, { platform = process.platform } = {}) {
  if (typeof candidate !== "string" || candidate.trim() === "" || candidate.includes("\0")) return null;
  const absolute = resolve(root, candidate);
  const rel = separatorNormalized(relative(root, absolute), { platform });
  const escapes = rel === ".." || rel.startsWith("../") || isAbsolute(rel);
  if (!escapes) return null;
  // NVA-HGOFIX-2: this check stays deliberately unnormalized on POSIX (the default platform
  // here) -- a final component merely SHAPED like `..\secrets` is not refused there, because
  // no capability is gained: any other non-matching name reaches the same admission, and the
  // cross-repository-target class this feeds never runs a symlink walk regardless of the name
  // that got it there.
  if (hardBoundaryPath(separatorNormalized(absolute, { platform }))) return null;
  return absolute;
}

/**
 * Try the existing in-root, symlink-safety-checked safePath() first; only when that
 * fails AND the candidate is a genuine, non-sensitive escape from `root` does this
 * classify into the new eligible class. Every other safePath() failure (malformed
 * candidate, root itself, or an in-root symlink/hardlink attack) is reported back as
 * "refused" unchanged -- callers keep denying it exactly as before this ADR.
 */
export function classifyPath(root, candidate) {
  const path = safePath(root, candidate);
  if (path) return { kind: "in-root", path };
  const target = crossBoundaryTarget(root, candidate);
  return target === null ? { kind: "refused" } : { kind: "cross-boundary", target };
}

/** Builds the eligible() result for a genuine out-of-root escape, one target added to
 * whatever in-root paths were already accumulated by the same command's earlier tokens.
 * NVA-CROSSREPOLEDGER-1: `crossBoundaryTarget` carries the exact, single, absolute
 * escape candidate separately from `paths` (which mixes it with any earlier in-root,
 * root-RELATIVE entries from the same command) -- record/consume-time ledger binding
 * needs the raw target on its own, not re-derived by picking "the one absolute entry"
 * back out of `paths`. This is an ADDITIVE field on the in-memory eligibility() result
 * only; it is never itself persisted (the request/plan/capability schemas still carry
 * only `eligiblePaths`, i.e. `paths`, unchanged) and so needs no schema/version bump. */
export function crossBoundaryEligible(paths, target) {
  return {
    eligible: true,
    mode: "standard",
    sourceRoot: null,
    paths: [...new Set([...paths, target])].sort(),
    commandClass: "cross-repository-target",
    crossBoundaryTarget: target,
  };
}

// ---------------------------------------------------------------------------------
// NVA-CROSSREPOLEDGER-1 (backlog/items/2026-07-20-cross-repository-override-ledger-
// binding.md): recordHumanGuardDenial()/consumeHumanGuardOverride() are the two entry
// points codex-pretool-guard.mjs calls AUTOMATICALLY, always with `rootDir: projectRoot`
// -- the coordinating session's own root, never the guarded command's actual
// cross-repository target (guard-hook call sites, read-only context for this dispatch).
// Both must independently rebind topology()/storage() to the SAME physical repository a
// "cross-repository-target" command actually operates on, instead of silently keeping
// the coordinator's own ledger, which is the exact defect this backlog item names.
//
// This is a DELIBERATELY NARROWER question than "is this an escape from root" --
// crossBoundaryTarget() itself never requires the escaping candidate to be, or even be
// inside, a git repository at all (its own header: "It is never asked whether the
// target exists, is a git repository..."), and the existing NOVA-HGOELIG-1..4 tests
// exercise exactly that: an ordinary scratch-file Write outside any repository, which
// has no "other repository" to bind to and must keep binding to the coordinator's own
// root exactly as before. So this function answers "does the target resolve to a
// physical git repository, and if so which one" using git's OWN repository-discovery
// algorithm (`git -C <dir-or-its-parent> rev-parse --show-toplevel`) -- the identical
// discovery a `git -C <target>` invocation, or git locating the repository above a
// plain file, already performs -- rather than a second, invented notion of "root".
// `target` may be a directory (a `-C`/`--work-tree`/`--git-dir` argument) or a file/
// nonexistent path (an Edit/Write file_path, an apply_patch path, or a Bash redirect
// target); for the latter its containing directory is exactly where git itself would
// discover from too.
//
// Returns the resolved physical top-level, or null when no git repository is found
// (an ordinary out-of-root, non-repository target: the two call sites below then fall
// through to their EXISTING, unchanged coordinator-rooted topology() attempt -- never a
// fail-closed refusal, since nothing was ever bound to the coordinator incorrectly for
// this case in the first place). When a repository IS found, the caller's own
// topology()/storage() calls on the returned root still enforce every existing physical-
// safety check as a SECOND layer on top of the discovery probe below, and a target
// repository whose ledger storage directory cannot be created or written
// (HGO-STORAGE/HGO-PERMISSIONS/HGO-DACL) still fails the whole call closed -- there is
// no catch-and-fall-back-to-the-coordinator's-ledger anywhere in this path. Never throws.
//
// NVA-CROSSREPOLEDGER-2 (Critic F1, this backlog item): `target` itself may be a
// symlink -- a real `git -C <target>` drives an OS-level chdir, which follows the
// symlink to its REAL destination, never to the symlink's own containing directory.
// The probe below therefore resolves the FULL symlink chain first (realpathSync, same
// idiom physicalRoot() already uses elsewhere in this file) before deciding whether to
// probe the resolved directory itself or its parent -- exactly mirroring the existing
// directory-vs-file rule two paragraphs up, just applied to the REAL location instead
// of the symlink's own. Any resolution failure (a dangling link, a symlink cycle, an
// unreadable path component) fails closed: this function returns null immediately for
// that target rather than falling back to the symlink's own containing directory, which
// is exactly the wrong-but-valid-looking repository a `dirname(target)` substitution
// could silently return -- the misbinding class this whole fix exists to close.
export function crossRepositoryTargetRoot(target, spawn = spawnSync) {
  let probe = target;
  try {
    const info = lstatSync(target);
    if (info.isSymbolicLink()) {
      let resolved;
      try { resolved = realpathSync(target); } catch { return null; }
      let resolvedInfo;
      try { resolvedInfo = lstatSync(resolved); } catch { return null; }
      probe = resolvedInfo.isDirectory() ? resolved : dirname(resolved);
    } else if (!info.isDirectory()) {
      probe = dirname(target);
    }
  } catch { probe = dirname(target); }
  try { return git(probe, ["rev-parse", "--path-format=absolute", "--show-toplevel"], spawn) || null; }
  catch { return null; }
}

export function authorSourceRoot(repoRoot, candidate) {
  if (typeof candidate !== "string" || !isAbsolute(candidate)) return null;
  let physical;
  try { physical = physicalRoot(candidate); } catch { return null; }
  const expected = join(repoRoot, "plugins", "pipeline-core");
  if (physical !== expected || !existsSync(join(physical, ".codex-plugin", "plugin.json"))) return null;
  return physical;
}

export function authorEligiblePaths(root, paths, selectedSourceRoot) {
  const sourceRoot = authorSourceRoot(root, selectedSourceRoot);
  if (sourceRoot === null || paths.length === 0) return null;
  for (const path of paths) {
    if (!pipelineSourcePath(path)) return null;
    const safe = safePath(root, path);
    if (safe === null || safe.relative !== path) return null;
    const rel = relative(sourceRoot, safe.absolute);
    if (rel === "" || rel === ".." || rel.startsWith("../") || isAbsolute(rel)) return null;
  }
  return sourceRoot;
}

export function patchPaths(command) {
  if (typeof command !== "string") return null;
  const normalized = command.replace(/\r\n/gu, "\n").replace(/\n+$/u, "");
  if (!normalized.startsWith("*** Begin Patch\n") || !normalized.endsWith("*** End Patch")) return null;
  const paths = [];
  const moveSources = new Set();
  let lastUpdateFile = null;
  for (const line of normalized.split("\n")) {
    const updateMatch = line.match(/^\*\*\* Update File: (.+)$/u);
    if (updateMatch) {
      lastUpdateFile = updateMatch[1];
      paths.push(lastUpdateFile);
      continue;
    }
    const moveMatch = line.match(/^\*\*\* Move to: (.+)$/u);
    if (moveMatch) {
      if (lastUpdateFile) moveSources.add(lastUpdateFile);
      paths.push(moveMatch[1]);
      lastUpdateFile = null;
      continue;
    }
    const match = line.match(/^\*\*\* (?:Add|Delete) File: (.+)$/u);
    if (match) {
      paths.push(match[1]);
      lastUpdateFile = null;
    }
  }
  return paths.length > 0 ? { paths, moveSources } : null;
}

export function exactGitSubcommand(parsed) {
  if (parsed.parseStatus !== "accepted" || parsed.segments.length !== 1) return null;
  const segment = parsed.segments[0];
  if (segment.executable.toLowerCase().replace(/\.exe$/u, "") !== "git") return null;
  let index = 0;
  while (index < segment.argv.length) {
    const value = segment.argv[index];
    if (value === "-C" || value === "-c" || value === "--git-dir" || value === "--work-tree") {
      index += 2;
      continue;
    }
    if (value.startsWith("--git-dir=") || value.startsWith("--work-tree=") || value.startsWith("--config-env=")) {
      index += 1;
      continue;
    }
    break;
  }
  return segment.argv[index] ?? null;
}

export function exactLocalPluginInstall(toolName, toolInput, root) {
  if (toolName !== "Bash" || !isPipelineSourceRoot(root)) return false;
  const parsed = parseGuardCommand(String(toolInput?.command ?? ""), root);
  if (parsed.parseStatus !== "accepted" || parsed.segments.length !== 1
    || parsed.operators.length !== 0 || parsed.redirects.length !== 0) return false;
  const segment = parsed.segments[0];
  if (!/codex(?:\.exe)?$/iu.test(basename(segment.executable))) return false;
  return canonical(segment.argv) === canonical([
    "plugin",
    "add",
    "pipeline-core@agent-pipeline-local",
  ]);
}

export function actionPreview(toolName, toolInput, paths, commandClass) {
  if (toolName === "Bash") {
    return {
      toolName,
      command: String(toolInput?.command ?? ""),
      commandClass,
      eligiblePaths: paths,
    };
  }
  return {
    toolName,
    command: null,
    commandClass,
    eligiblePaths: paths,
  };
}

const HUMAN_GUARD_HANDOFF_HEADLINES = Object.freeze([
  "Human override available for this exact ",
  "Pipeline Author Repair is available for this exact ",
  "No human override route is offered for this exact ",
]);

// A Node process warning (`(node:<pid>) ... Warning: ...`) that a guard child printed once to its
// stderr, plus its `--trace-` hint line, is process noise: the replay does not repeat it.
const NODE_PROCESS_WARNING_LINE = /^\(node:\d+\) /u;

const NODE_TRACE_HINT_LINE = /^\(Use `node --trace-.*to show where the warning was created\)$/u;

function dropNodeProcessWarnings(value) {
  const lines = value.split("\n");
  const kept = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (NODE_PROCESS_WARNING_LINE.test(lines[index])) {
      if (index + 1 < lines.length && NODE_TRACE_HINT_LINE.test(lines[index + 1])) index += 1;
      continue;
    }
    kept.push(lines[index]);
  }
  return kept.join("\n");
}

// C68 D2 (A11): a refusal that itself says no override exists must not be followed by a "Human override available" footer. The two declarations are the
// read refusals (grammar-denials-core.mjs: "A read needs no human override and none is offered") and the non-overridable hook-bypass rules GG-17 to GG-20
// (guard-git.mjs: "No agent-side override exists for GG-<n>"). One declaring denial in the set is enough: no capability could lift the whole set.
const NO_OVERRIDE_DECLARATIONS = Object.freeze([
  /needs no human override and none is offered/u,
  /No agent-side override exists for GG-\d+/u,
]);

export function denialsDeclareNoOverride(denials) {
  return Array.isArray(denials)
    && denials.some((denial) => NO_OVERRIDE_DECLARATIONS.some((pattern) => pattern.test(String(denial?.reason ?? denial ?? ""))));
}

function bindingDenialReason(reason) {
  const value = dropNodeProcessWarnings(String(reason));
  const starts = HUMAN_GUARD_HANDOFF_HEADLINES
    .map((headline) => value.indexOf(`\n${headline}`))
    .filter((index) => index >= 0);
  return (starts.length === 0 ? value : value.slice(0, Math.min(...starts))).trimEnd();
}

export function assertRawDenials(denials) {
  if (!Array.isArray(denials) || denials.length === 0
    || denials.some((denial) => !object(denial)
      || typeof denial.guard !== "string" || denial.guard.trim() === ""
      || typeof denial.reason !== "string" || denial.reason.trim() === "")) {
    fail("HGO-DENIAL", "denial set requires nonempty guard and reason strings");
  }
}

export function persistedDenialsValid(value) {
  if (!Array.isArray(value.denials) || value.denials.length === 0
    || value.denials.some((denial) => !exactKeys(denial, ["guard", "sha256"])
      || typeof denial.guard !== "string" || denial.guard.trim() === ""
      || typeof denial.sha256 !== "string" || !SHA256.test(denial.sha256))
    || !object(value.preview) || !Array.isArray(value.preview.guardRationale)
    || value.preview.guardRationale.length !== value.denials.length) return false;
  return value.preview.guardRationale.every((row, index) =>
    exactKeys(row, ["guard", "denialSha256", "rationale"])
    && row.guard === value.denials[index].guard
    && row.denialSha256 === value.denials[index].sha256
    && typeof row.rationale === "string" && row.rationale.length <= 2_000);
}

export function denialRationale(denials) {
  return denials.map((denial) => ({
    guard: String(denial.guard),
    denialSha256: sha(bindingDenialReason(denial.reason)),
    rationale: bindingDenialReason(denial.reason).slice(0, 2_000),
  })).sort((left, right) => `${left.guard}:${left.denialSha256}`.localeCompare(`${right.guard}:${right.denialSha256}`));
}

export function denialDigests(denials) {
  return denialRationale(denials).map(({ guard, denialSha256 }) => ({ guard, sha256: denialSha256 }));
}

export function denialRetryActions(denials) {
  const actions = [];
  for (const { reason } of denials) {
    for (const line of String(reason).split("\n")) {
      let value;
      try { value = JSON.parse(line); } catch { continue; }
      if (value?.schema !== "pipeline.guard-retry-actions.v1" || !Array.isArray(value.retryActions)) continue;
      for (const action of value.retryActions) {
        if (!object(action) || typeof action.executable !== "string" || !Array.isArray(action.argv)
          || action.mutation !== false || action.requiresConfirmation !== false) continue;
        actions.push(structuredClone(action));
      }
    }
  }
  return actions;
}

// This is a code-level boundary, rather than a guard-filename boundary: the
// lifecycle guard has other denial classes with legitimate recovery routes.
// A matching code in any aggregated denial set makes the whole exact action
// non-liftable, so an unrelated co-denial cannot smuggle it into HGO.
export function lifecycleCoDenialSummary(denials, lifecycleDenial) {
  const summaries = [];
  for (const denial of denials) {
    if (denial === lifecycleDenial || denial?.guard === "guard-lifecycle-ready.mjs") continue;
    const guard = String(denial?.guard ?? "unknown-guard").match(/^[A-Za-z0-9_.-]{1,120}$/u)?.[0] ?? "unknown-guard";
    const code = String(denial?.reason ?? "").match(/\b(?:GUARD|HGO)-[A-Z0-9-]+\b/u)?.[0]?.slice(0, 120) ?? null;
    summaries.push(code === null ? guard : `${guard} (${code})`);
    if (summaries.length === 3) break;
  }
  if (summaries.length === 0) return null;
  const additional = Array.isArray(denials) && denials.filter((denial) => denial !== lifecycleDenial
    && denial?.guard !== "guard-lifecycle-ready.mjs").length - summaries.length;
  return `Additional active guard denials: ${summaries.join(", ")}${additional > 0 ? `; ${additional} more` : ""}.`;
}

export const NATIVE_TARGET_MAX_BYTES = 16 * 1024 * 1024;

export function readHgoBoundedRegularBytes(fd, maxBytes, code) {
  const size = fstatSync(fd).size;
  if (!Number.isSafeInteger(size) || size < 0 || size > maxBytes) fail(code, "record bytes exceed the closed read bound");
  const buffer = Buffer.alloc(size + 1); let used = 0;
  while (used < buffer.length) {
    const count = readSync(fd, buffer, used, buffer.length - used, null);
    if (count === 0) break;
    used += count;
  }
  if (used > size) fail(code, "record grew beyond its frozen read bound");
  return buffer.subarray(0, used);
}

export function nativeTargetsValid(value, paths) {
  if (!Array.isArray(paths) || !exactKeys(value, ["schema", "targets"]) || value.schema !== HGO_NATIVE_TARGET_PREIMAGES_SCHEMA
    || !Array.isArray(value.targets) || value.targets.length < 1 || value.targets.length > NATIVE_TARGET_MAX_FILES
    || canonical(value.targets.map(row => row?.path)) !== canonical(paths)
    || paths.some((path,index) => typeof path !== "string" || path === "" || (index > 0 && paths[index-1] >= path))) return false;
  const stat = row => exactKeys(row,["dev","ino","mode","uid"])
    && typeof row.dev === "string" && /^\d+$/u.test(row.dev) && typeof row.ino === "string" && /^\d+$/u.test(row.ino)
    && Number.isSafeInteger(row.mode) && row.mode >= 0 && row.mode <= 0o777
    && (row.uid === null || Number.isSafeInteger(row.uid));
  return value.targets.every(row => exactKeys(row,["path","ancestors","preimage"])
    && Array.isArray(row.ancestors) && row.ancestors.length > 0
    && row.ancestors.every(parent => exactKeys(parent,["path","status"])
      ? typeof parent.path === "string" && parent.status === "absent"
      : exactKeys(parent,["path","status","identity"]) && typeof parent.path === "string" && parent.status === "directory" && stat(parent.identity))
    && (exactKeys(row.preimage,["status"]) && row.preimage.status === "absent"
      || exactKeys(row.preimage,["status","identity","bytes","mtimeMs","ctimeMs","sha256"])
        && row.preimage.status === "file" && stat(row.preimage.identity)
        && Number.isSafeInteger(row.preimage.bytes) && row.preimage.bytes >= 0
        && Number.isFinite(row.preimage.mtimeMs) && Number.isFinite(row.preimage.ctimeMs) && SHA256.test(row.preimage.sha256)));
}

// E17 (ADR-0059 Decision 6): an out-of-root native target (the "cross-repository-target"
// class) states its eligible path as an ABSOLUTE string, which every validator compares
// against each preimage row's `path`. The preimages are bound to a physical root instead
// -- the target repository's top level when the targets sit inside one, otherwise the
// nearest existing directory of the single target -- and each ancestry is walked
// RELATIVE to that root. The frame is derived from the record's own fields only, so
// recording, planning, arming and consumption re-derive the identical root and relative
// paths. Every in-root class keeps the caller's root and its relative paths unchanged.
// A target that cannot be bound is a typed HGO-NATIVE-TARGET-UNRESOLVED failure.
export function nativeTargetFrame(root, commandClass, paths) {
  if (commandClass !== "cross-repository-target") return { root, relatives: paths };
  const unresolved = (why) => fail("HGO-NATIVE-TARGET-UNRESOLVED", `out-of-root native target cannot be bound to a physical root (${why})`);
  if (!Array.isArray(paths) || paths.length < 1 || paths.length > NATIVE_TARGET_MAX_FILES
    || paths.some((path) => typeof path !== "string" || !isAbsolute(path))) unresolved("path set");
  let base;
  try { base = physicalRoot(root); } catch { unresolved("root"); }
  const inside = paths.map((path) => {
    const rel = separatorNormalized(relative(base, path));
    return rel === "" || rel === ".." || rel.startsWith("../") || isAbsolute(rel) ? null : rel;
  });
  if (inside.every((rel) => rel !== null)) return { root: base, relatives: inside };
  if (paths.length !== 1) unresolved("targets span more than one directory tree");
  const tail = [basename(paths[0])]; let dir = dirname(paths[0]);
  for (;;) {
    try { lstatSync(dir); break; } catch (error) {
      const up = dirname(dir);
      if (error.code !== "ENOENT" || up === dir) unresolved("ancestry cannot be observed");
      tail.unshift(basename(dir)); dir = up;
    }
  }
  try { return { root: physicalRoot(dir), relatives: [separatorNormalized(tail.join("/"))] }; } catch { return unresolved("directory"); }
}

export function captureNativeTargetPreimages(root, paths, relatives = paths) {
  if (!Array.isArray(paths) || paths.length < 1 || paths.length > NATIVE_TARGET_MAX_FILES) fail("HGO-NATIVE-TARGET-BOUND", "native target set exceeds its closed bound");
  if (!Array.isArray(relatives) || relatives.length !== paths.length || new Set(relatives).size !== relatives.length) fail("HGO-NATIVE-TARGET-PATH", "native target set is not canonical");
  const physical = physicalRoot(root); let total = 0;
  const targets = paths.map((path,index) => {
    const rel = relatives[index];
    if (typeof path !== "string" || path === "" || typeof rel !== "string" || (process.platform === "win32" && rel.includes("\\")) || isAbsolute(rel)
      || rel.split("/").some(part => part === "" || part === "." || part === "..")
      || (index > 0 && paths[index-1] >= path)) fail("HGO-NATIVE-TARGET-PATH", "native target set is not canonical");
    const parts = rel.split("/"), ancestors = []; let absent = false;
    for (let depth=0; depth<parts.length; depth+=1) {
      const rel = parts.slice(0,depth).join("/"), absolute = rel === "" ? physical : join(physical,rel);
      if (absent) { ancestors.push({path:rel,status:"absent"}); continue; }
      let info; try { info = lstatSync(absolute); } catch (error) {
        if (error.code !== "ENOENT") fail("HGO-NATIVE-TARGET-UNAVAILABLE", "native target ancestry cannot be observed");
        absent = true; ancestors.push({path:rel,status:"absent"}); continue;
      }
      if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(absolute) !== absolute) fail("HGO-NATIVE-TARGET-UNSAFE", "native target ancestry is unsafe");
      ancestors.push({path:rel,status:"directory",identity:nativeTargetStat(info)});
    }
    const absolute = join(physical,rel);
    if (absent) return {path,ancestors,preimage:{status:"absent"}};
    let info; try { info = lstatSync(absolute); } catch (error) {
      if (error.code === "ENOENT") return {path,ancestors,preimage:{status:"absent"}};
      fail("HGO-NATIVE-TARGET-UNAVAILABLE", "native target cannot be observed");
    }
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || realpathSync(absolute) !== absolute) fail("HGO-NATIVE-TARGET-UNSAFE", "native target must be an exclusive regular file");
    if (!Number.isSafeInteger(info.size) || info.size < 0 || (total += info.size) > NATIVE_TARGET_MAX_BYTES) fail("HGO-NATIVE-TARGET-BOUND", "native target bytes exceed their closed bound");
    let fd;
    try {
      fd = openSync(absolute, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      const before = fstatSync(fd); if (before.dev !== info.dev || before.ino !== info.ino || before.size !== info.size || before.nlink !== 1 || !before.isFile()) fail("HGO-NATIVE-TARGET-DRIFT", "native target changed during observation");
      const bytes = readHgoBoundedRegularBytes(fd, NATIVE_TARGET_MAX_BYTES, "HGO-NATIVE-TARGET-BOUND"); const after = fstatSync(fd), named = lstatSync(absolute);
      for (const key of ["dev","ino","mode","uid","size","mtimeMs","ctimeMs","nlink"]) if (before[key] !== after[key] || before[key] !== named[key]) fail("HGO-NATIVE-TARGET-DRIFT", "native target changed during full observation");
      if (bytes.length !== before.size || bytes.length > NATIVE_TARGET_MAX_BYTES) fail("HGO-NATIVE-TARGET-BOUND", "native target full read exceeds its closed bound");
      return {path,ancestors,preimage:{status:"file",identity:nativeTargetStat(before),bytes:bytes.length,mtimeMs:before.mtimeMs,ctimeMs:before.ctimeMs,sha256:sha(bytes)}};
    } finally { if (fd !== undefined) closeSync(fd); }
  });
  // A later target read must not conceal an ancestor replacement or an absent path appearing.
  for (const [targetIndex, target] of targets.entries()) {
    for (const ancestor of target.ancestors) {
      const absolute = ancestor.path === "" ? physical : join(physical,ancestor.path);
      let info; try { info = lstatSync(absolute); } catch (error) {
        if (error.code === "ENOENT" && ancestor.status === "absent") continue;
        fail("HGO-NATIVE-TARGET-DRIFT", "native target ancestry changed during observation");
      }
      if (ancestor.status !== "directory" || !info.isDirectory() || info.isSymbolicLink()
        || realpathSync(absolute) !== absolute || canonical(nativeTargetStat(info)) !== canonical(ancestor.identity)) fail("HGO-NATIVE-TARGET-DRIFT", "native target ancestry changed during observation");
    }
    if (target.preimage.status === "absent") {
      try { lstatSync(join(physical,relatives[targetIndex])); } catch (error) { if (error.code === "ENOENT") continue; fail("HGO-NATIVE-TARGET-DRIFT", "native absence changed during observation"); }
      fail("HGO-NATIVE-TARGET-DRIFT", "native absent target appeared during observation");
    }
  }
  const result = {schema:HGO_NATIVE_TARGET_PREIMAGES_SCHEMA,targets};
  if (!nativeTargetsValid(result,paths)) fail("HGO-NATIVE-TARGET-SHAPE", "native target observation is not closed");
  return result;
}

export function assertNativeTargets(root, record) {
  if (!nativeTargetsValid(record.nativeTargets,record.eligiblePaths)
    || !NATIVE_FILE_TOOLS.has(record.toolName)) {
    fail("HGO-NATIVE-TARGET-DRIFT", "signed native target preimages changed");
  }
  const frame = nativeTargetFrame(root, record.commandClass, record.eligiblePaths);
  if (canonical(captureNativeTargetPreimages(frame.root, record.eligiblePaths, frame.relatives)) !== canonical(record.nativeTargets)) {
    fail("HGO-NATIVE-TARGET-DRIFT", "signed native target preimages changed");
  }
}
