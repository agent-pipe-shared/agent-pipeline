#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * pre-commit-hook-install — installs/removes a git-level `.git/hooks/pre-commit` backstop
 * enforcing the same protected-path rules `guard-testpath.mjs`/`guard-gate-strength.mjs`
 * already know about (NVA-W11-PRECOMMITGUARD, Layer 2 of backlog/items/
 * 2026-08-29-a-node-script-defeats-every-file-protection-guard.md).
 *
 * WHY THIS FILE EXISTS
 *   Every PreToolUse guard in this repository inspects a Bash/Edit/Write/NotebookEdit TOOL
 *   CALL. None of them can see a syscall issued by a process the guard already approved the
 *   launch of — a spawned `node <script>.mjs` calling `fs.writeFileSync` (or a shelled-out
 *   redirect, or a non-Node interpreter) directly against a protected path lands unobserved,
 *   regression-free, and unlogged (backlog item, above). Layer 1
 *   (`scripts/check-protected-path-integrity.mjs`) detects this after the fact; this file is
 *   Layer 2 — the git-level block at the one boundary a spawned process cannot walk around:
 *   the commit itself. The backlog item names the precedent directly: "the `pre-push` hook in
 *   this repository blocks a push whose verify evidence is red or mis-bound, and no agent has
 *   ever been able to reason its way past it."
 *
 * MODELED ON `plugins/pipeline-core/scripts/pre-push-hook-install.mjs` — same shim/impl/marker
 * installation pattern (a tiny POSIX `/bin/sh` shim `exec`-ing a real `.mjs` file, for the same
 * Node-module-type-detection reason that file's own header explains), same fail-closed-on-fault
 * doctrine, same onboarding-wiring convention (`lib/project-onboarding-v3.mjs`,
 * NVA-R9-PREPUSHHOOK precedent).
 *
 * PROTECTED-PATH SOURCE OF TRUTH (never a second hand-maintained list, per the backlog item's
 * own acceptance bar)
 *   - gate-strength: `gateStrengthRuleFor()`, imported directly from `../hooks/
 *     guard-gate-strength.mjs` — the SAME function the write-lane guard itself calls. GS-6
 *     (`LIVE_PLUGIN_RULE`, "the plugin root currently enforcing") is not in `GATE_STRENGTH_PATHS`
 *     and is therefore never matched here either — the identical disclosed scope narrowing
 *     Layer 1 (`check-protected-path-integrity.mjs`) already applied, for the identical reason:
 *     it names a live source tree under active development, not a discrete committed file.
 *   - test-path: `loadProtectedTestPathRules()` + `protectedTestPathRuleFor()`, imported from
 *     `../lib/protected-test-paths.mjs` — the SAME parser `guard-testpath.mjs` and the shell
 *     lane in `guard-lifecycle-ready.mjs` already share.
 *   - consumed-capability lookup: `defaultHasConsumedCapabilityForPath()`, imported from Layer
 *     1's own `check-protected-path-integrity.mjs` — the same storage read Layer 1 already
 *     implemented, reused rather than a third copy.
 *
 * DISCLOSED DEVIATIONS FROM THE WRITE-LANE GUARDS (never silent — QG-05)
 *   - No "governed repository" marker check (`guard-gate-strength.mjs`'s own convenience for a
 *     LIVE session in an unconfigured project): this hook is only ever installed by onboarding,
 *     and onboarding only runs on a project the Pipeline is actively governing, so the marker
 *     check would be a no-op in the cases that matter and a silent pass in the cases that do
 *     not.
 *   - No GS-15 (`project/.onboarding-staging/*`) staging-authoring carve-out: that is a
 *     session-time UX convenience for one specific live bootstrap-bind-apply write, not a
 *     committed-content concern — a git-level backstop stays simpler and fail-closed toward
 *     refusing rather than toward replicating every session-time nuance.
 *   - No durable per-commit log the way `pre-push-hook-install.mjs` keeps one (that log exists
 *     specifically so a `--no-verify` PUSH can later be reconciled against the remote's actual
 *     tip — a push is rare and its log is the seed for a not-yet-built detection step). A commit
 *     is frequent and already fully reconstructible from `git log`/`git show`; adding a second,
 *     redundant durable log here was judged out of this dispatch's scope.
 *
 * WHAT THIS INSTALLS
 *   Two files, both generated, both attributed to this script's own version:
 *     - `<git-common-dir>/hooks/pre-commit` (or wherever `core.hooksPath` points): the same
 *       tiny POSIX `/bin/sh` shim shape `pre-push-hook-install.mjs` already uses.
 *     - `<git-common-dir>/agent-pipeline/pre-commit-hook/impl.mjs`: the actual ESM evaluation
 *       logic, dynamically importing the pipeline's OWN already-exported guard helpers (never a
 *       copy) from absolute paths fixed at this exact install.
 *   Plus an install marker at `<git-common-dir>/agent-pipeline/pre-commit-hook/
 *   install-marker.json`, and a decline marker at `.../decline-marker.json` — the identical
 *   shape `pre-push-hook-install.mjs` already uses for both.
 *
 * SCOPE: protected-path predicates remain unchanged. Repositories carrying the
 * observation-document policy additionally classify their exact staged docs inventory.
 * Other repositories and unrelated paths keep the existing admission behavior —
 * proven by a test, not by inspection (see this file's own test suite).
 *
 * FIRST-APPEARANCE EXEMPTION (PO decision, 2026-08-29, candidate (b) of the backlog item's
 * three candidates): a protected path's VERY FIRST appearance anywhere in this repository's
 * git history is exempt from the block below, even with no consumed capability — see
 * `pathAlreadyTrackedInHistory()` in the generated `renderImpl()` output for the exact
 * mechanism and its fail-closed default. This is what makes wiring this installer into
 * onboarding-by-default safe: onboarding's own scaffold-authoring step writes
 * gate-strength-protected files directly to disk via trusted, privileged code, and without
 * this exemption the first real commit capturing that scaffold would be indistinguishable
 * from an untrusted bypass. A LATER re-write of already-tracked content at that same path
 * stays exactly as blocked as before — this is the property the item's own reported repro
 * (an already-committed `project/pipeline.json` being bypass-written) depends on.
 *
 * TRUST-ANCHOR BOOTSTRAP EXEMPTION (PO decision, 2026-08-30, Option A, backlog/items/
 * 2026-08-29-trust-anchor-bootstrap-confirmed-still-circular-live.md): a second, much narrower
 * exemption, layered on top of the first-appearance one above, for the one circularity a
 * genuinely fresh signature-mode project still hits — see `isTrustAnchorBootstrapUpgrade()` in
 * the generated `renderImpl()` output for the exact narrow-shape contract and its fail-closed
 * default. It fires ONLY for `project/critical-human-proof.json`, ONLY for a trust-anchor-only
 * v1/v2/v3(no-anchor) → v3(exactly-one-anchor) transition with `requiredKinds`/`waivedKinds`
 * otherwise unchanged in substance. Every other already-tracked-path rewrite this hook blocks —
 * including a second/different/replaced trust anchor, or any other field bundled alongside the
 * anchor addition — stays exactly as blocked as before.
 *
 * FAIL-CLOSED, DELIBERATELY UNLIKE THE PLUGIN GUARD FAMILY'S FAIL-OPEN CONVENTION (mirrors
 * pre-push-hook-install.mjs's own doctrine exactly): an unresolved repository root, an
 * un-enumerable staged diff, or any other unexpected exception all BLOCK the commit — this hook
 * exists precisely for the moment PreToolUse supervision is gone, so "cannot tell" must not mean
 * "allow".
 *
 * THE HUMAN ESCAPE, AND ITS OWN LIMIT
 *   `git commit --no-verify` skips this hook — git's own documented behaviour, and the accepted
 *   operator escape so a human is never stuck. An agent MUST NOT use it (the printed refusal
 *   says so, matching `pre-push-hook-install.mjs`'s own wording exactly).
 *
 * HANDOVER-SIZE COMPANION CHECK (NVA-B-HANDOVERPATH, 2026-09-01, backlog/items/
 * 2026-09-01-the-handover-size-guard-only-sees-one-of-two-write-paths.md) — a SECOND,
 * independent check bolted onto this same commit-boundary hook, closing the identical
 * write-path gap this file's own header already explains above, but for the handover file's
 * SIZE CAP instead of protected-path identity: `guard-handover-size.mjs` (a PreToolUse hook)
 * only ever sees an Edit/Write/NotebookEdit tool call, never a Bash-spawned Node script
 * writing the handover file (`docs/state.md` by default, or whatever `handover.path`/
 * `handover.maxBytes` a project's calibration names — resolved via the SAME
 * `resolveHandoverConfig()` that guard already uses, never a second hand-maintained cap or
 * path). Mirrors that guard's own admission rule exactly, computed at the commit boundary
 * instead of the PreToolUse boundary: a commit whose staged handover-file content is a net
 * size DECREASE relative to the last-committed (HEAD) content is always admitted, regardless
 * of the absolute resulting size — an over-cap file must always stay repairable by shrinking
 * it, from either write lane. A commit that is NOT a decrease and would leave the file at or
 * over the cap is refused. Fails CLOSED (blocks the commit) whenever either the committed or
 * the staged size cannot be established with confidence — see `handoverSizeFinding()` and
 * `gitObjectBytes()` in the generated `renderImpl()` output; never a silent allow on "cannot
 * measure", matching this hook's own overriding fail-closed doctrine below.
 *
 * COMMIT-SCOPED OVERRIDE COURSE (AC-258, ALF-C-P19-12E, PO decision 2026-10-16) — a protected
 * commit used to end in manual operator work: the refusal seeded no override request. After
 * the protected-path findings loop the generated hook now (1) pre-screens every protected path
 * with the HGO `eligibility()` (any non-eligible path -> PB-COMMIT-OVERRIDE-NONOVERRIDABLE,
 * nothing seeded); (2) tries `consumeHumanGuardOverride()` for the exact scope {head, staged
 * index tree via `git write-tree`, sorted protected paths} (consumed -> the commit is admitted,
 * once); otherwise (3) walks a small state machine over a hook-owned index record under
 * `.git/agent-pipeline/pre-commit-hook/commit-scope/<scopeSha256>.json`: SEEDED (first
 * refusal: one request recorded, `prepare-for-signature` run, the PowerShell and Bash signing
 * blocks printed), PENDING (identical refusal: prepare re-run and re-printed, no second
 * request), SCOPE-DRIFT / ALREADY-CONSUMED / EXPIRED (a fresh seed), DRIFT (a signed
 * capability exists but the repository moved after signing: no re-seed while it is live) and
 * UNAVAILABLE (any fault: fail closed, the original findings are still printed). The HGO module
 * and CLI load from the SOURCE plugin root (`SOURCE_PLUGIN_LIB_DIR/..`, fallback
 * `PLUGIN_LIB_DIR/..`) because the runtime snapshot carries no plugin manifest. The commit
 * message is deliberately NOT bound. DISCLOSED (each gap: owner Coordinator, due 2026-10-31):
 * (1) consumption happens in pre-commit, so a later
 * commit-msg failure burns the capability (the next attempt reports ALREADY-CONSUMED and
 * seeds fresh); (2) the chat approval mode is not special-cased; (3) a first commit (unborn HEAD) has
 * no override path; and (4) Layer 1 `check-protected-path-integrity` still flags a commit-scoped
 * capability (its `eligiblePaths` is []) until that baseline is re-recorded.
 *
 * NOT installed into this repository's own `.git/hooks/pre-commit` by this dispatch — that is
 * a separate, machine-local deployment decision (onboarding's own `applyInstall` call, or an
 * operator running `--install` directly), out of scope for a change to the generator itself;
 * see this file's own test suite for the fixture-repo demonstrations of the new check.
 *
 * NOT installed anywhere as a side effect of running this script directly — callers decide when
 * to `applyInstall`.
 */
import { existsSync, readFileSync, writeFileSync, unlinkSync, rmdirSync } from "node:fs";
import { join } from "node:path";

import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { ensureHardenedPrivateDirectory } from "../lib/hardened-private-directory.mjs";
import { DECLINE_MARKER_SCHEMA, sha256, resolveGitPaths, markerPath, implPath, declineMarkerPath, readMarker, planInstall, applyInstall } from "../lib/pre-commit-hook-install-core.mjs";
export { INSTALLER_VERSION, MARKER_SCHEMA, DECLINE_MARKER_SCHEMA, renderShim, renderImpl, planInstall, applyInstall } from "../lib/pre-commit-hook-install-core.mjs";

/** Read-only: whether a decline can be recorded (mirrors `planInstall`'s fail-closed root
 * resolution; declining never inspects hook content). */
export function planDecline({ rootDir } = {}) {
  const paths = resolveGitPaths(rootDir);
  if (!paths) return { status: "repository-unresolved" };
  return { status: "ready", commonDir: paths.commonDir };
}

/** Writes the decline marker only -- never touches the hook, its impl file, or the install
 * marker. Declining is always reversible: a later `applyInstall` call is governed entirely by
 * `planInstall`'s hook-presence checks above, which run before the decline check and are
 * therefore never blocked by a decline record. */
export function applyDecline({ rootDir } = {}) {
  const plan = planDecline({ rootDir });
  if (plan.status !== "ready") return plan;
  const { commonDir } = plan;
  const marker = {
    schema: DECLINE_MARKER_SCHEMA,
    declinedAt: new Date().toISOString(),
  };
  ensureHardenedPrivateDirectory(commonDir, join(commonDir, "agent-pipeline", "pre-commit-hook"));
  writeFileSync(declineMarkerPath(commonDir), `${JSON.stringify(marker, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  return { status: "declined", declinedAt: marker.declinedAt };
}

/** Read-only: whether removal can safely proceed. */
export function planRemoval({ rootDir } = {}) {
  const paths = resolveGitPaths(rootDir);
  if (!paths) return { status: "repository-unresolved" };
  const { commonDir, hookPath } = paths;
  const marker = readMarker(commonDir);
  if (!marker) return { status: "nothing-to-remove", hookPath };
  if (!existsSync(hookPath)) return { status: "already-absent", hookPath };
  let current;
  try {
    current = readFileSync(hookPath, "utf8");
  } catch {
    return { status: "unreadable-hook", hookPath };
  }
  if (sha256(current) !== marker.hookSha256) {
    return { status: "refused-modified-hook", hookPath, detail: "the installed hook was modified since installation; removal refused" };
  }
  return { status: "ready", hookPath, commonDir, marker };
}

/** Deletes exactly what THIS installer wrote (hook, impl, marker) -- never a foreign or
 * human-modified hook. See `planRemoval` above for the exact refusal conditions. */
export function applyRemoval({ rootDir } = {}) {
  const plan = planRemoval({ rootDir });
  if (plan.status !== "ready") return plan;
  const { commonDir, hookPath } = plan;
  unlinkSync(hookPath);
  try { unlinkSync(implPath(commonDir)); } catch { /* already absent -- fine */ }
  try { unlinkSync(markerPath(commonDir)); } catch { /* already absent -- fine */ }
  try { rmdirSync(join(commonDir, "agent-pipeline", "pre-commit-hook")); } catch { /* not empty or absent -- fine, never forced */ }
  return { status: "removed", hookPath };
}

// ---- CLI -----------------------------------------------------------------------------
if (isDirectInvocation(import.meta.url)) {
  const [verb] = process.argv.slice(2);
  const rootDir = process.cwd();
  if (verb === "--install") {
    let result;
    try {
      result = applyInstall({ rootDir, onProgress: ({ phase, completed, total }) => {
        console.error(`[pipeline-core] hook snapshot ${phase} ${completed}/${total}`);
      } });
    } catch (error) {
      // Keep the thrown error's OWN typed refusal code (PB-WINDOWS-ASSURANCE, ...): a typed code is a
      // hyphenated upper-case identifier, which cannot carry a path or message text. Only an error with
      // no typed code (a plain Error, or a bare errno such as EACCES) falls back. Mirrors pre-push.
      const code = typeof error?.code === "string" && error.code.length <= 64 && /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$/.test(error.code)
        ? error.code : "PRECOMMIT-INSTALL-UNAVAILABLE";
      console.log(JSON.stringify({ status: "refused", code }));
      process.exit(1);
    }
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.status === "installed" ? 0 : 1);
  } else if (verb === "--remove") {
    const result = applyRemoval({ rootDir });
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.status === "removed" ? 0 : 1);
  } else if (verb === "--plan-install") {
    console.log(JSON.stringify(planInstall({ rootDir }), null, 2));
  } else if (verb === "--plan-remove") {
    console.log(JSON.stringify(planRemoval({ rootDir }), null, 2));
  } else if (verb === "--decline") {
    const result = applyDecline({ rootDir });
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.status === "declined" ? 0 : 1);
  } else {
    console.error("usage: pre-commit-hook-install.mjs --plan-install|--install|--plan-remove|--remove|--decline");
    process.exit(2);
  }
}
