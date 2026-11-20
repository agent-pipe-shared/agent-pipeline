#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
//
// backlog/items/2026-08-08-the-harness-classifier-blocks-the-onboarding-action-the-pipeline-just-authorized.md
// Directions 2 (granularity) and 3 (entry ownership).
//
// GRANULARITY (Direction 2, "the narrowest entry the settings syntax supports, not the
// most convenient one"): each candidate's `pattern` is scoped to exactly the surface
// Direction 1's own regression suites proved is guard-verified closed, and no wider.
//   - `project-onboarding-v3.mjs`: EVERY subcommand's entire argv is refused outside a
//     closed grammar by the CLI's own parser (see
//     project-onboarding-v3-argv-closure.test.mjs), so the whole-script prefix is safe.
//   - `pipeline-state.mjs`: only its `approve-push` subcommand's entire argv surface is
//     validated by the closed `parseExactFlags` parser (see
//     pipeline-state-approve-push-argv-closure.test.mjs); the CLI's other subcommands are
//     NOT verified closed, so the entry is scoped to the subcommand, not the whole script.
// A settings-layer Bash prefix match always admits any trailing argv on its own; safety
// comes only from the fact that the named CLI's own parser refuses anything outside its
// closed grammar regardless of what the settings layer would let through. Widening either
// pattern beyond what is written here re-opens exactly the gap Direction 1 closed.
//
// OWNERSHIP (Direction 3, "shipped with the plugin, written by onboarding, or left to the
// operator"): this module and its candidate registry are SHIPPED WITH THE PLUGIN -- the
// data and the merge mechanism are plugin-owned and version-controlled here, not invented
// ad hoc per project. The original `plan`/`apply` candidate set remains an explicit
// operator-reviewed repair: onboarding never selects it. The narrower
// `plan-runner-permissions`/`apply-runner-permissions` set contains only the exact entries
// emitted for every fresh consumer. Lifecycle inspection may return its digest-bound
// apply command as the typed repair for an already-ready consumer whose project-owned
// settings contain only part of that fixed set. A later PO-approved exception
// permits automatic replacement of one complete historical four-entry family
// only after this installed Claude plugin's version, manifest and executable
// files have been read back and bound into the plan digest. It never applies
// to the original operator-reviewed candidate set, a checkout, an incomplete
// family, or a foreign permission entry. In either mode this CLI never writes
// without `--activate`, and apply recomputes the plan against the current preimage before
// accepting its digest. That split also addresses this item's history: an earlier dispatch
// against this same item edited
// this repository's `.claude/settings.json` directly (and, when an `Edit` was refused,
// routed around the refusal with a `Write`) with no human review of that specific change;
// the item's own follow-up records that this "needs explicit human review before any
// settings-file edit is attempted again, and must not route around a classifier refusal by
// switching tools if one occurs." The typed lifecycle action is visible before execution,
// preserves unrelated settings and existing allow entries, and is authenticated by the
// exact proposed postimage. `apply` without `--activate` never writes (status
// "activation-required"), and a stale or mismatched `--plan-sha256` never writes either
// (status "invalid-plan").
//
// This dispatch (NVA-W1-6, 2026-08-18) implements and tests `plan` and `apply` against
// fixture directories only. It never invokes `apply --activate` against this repository's
// own real `.claude/settings.json`; see the backlog item's own dated implementation note
// for the read-only `plan` output this mechanism proposes for this repo, left for explicit
// PO review rather than committed. The version-carryforward exception does not
// retroactively authorize that historical project-settings edit.

import { existsSync, lstatSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";

import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { sha256, planSettingsAllowlistMerge, applySettingsAllowlistMerge } from "../lib/settings-allowlist-merge-core.mjs";
export { SETTINGS_ALLOWLIST_MERGE_PLAN_SCHEMA, SETTINGS_ALLOWLIST_MERGE_APPLY_SCHEMA, PROJECT_SETTINGS_TARGET_RELATIVE, RUNNER_PERMISSIONS_TARGET_RELATIVE, pipelineScriptsRunnerAllowlistEntries, classifyRunnerPermissionCacheFamilies, canonicalizeRunnerPermissionAllowlist, RUNNER_PERMISSION_SETTINGS_ALLOWLIST_CANDIDATES, PIPELINE_CLI_SETTINGS_ALLOWLIST_CANDIDATES, planSettingsAllowlistMerge, applySettingsAllowlistMerge } from "../lib/settings-allowlist-merge-core.mjs";

function defaultDeps() {
  return { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync, renameSync, unlinkSync };
}

function usage() {
  return [
    "Usage: settings-allowlist-merge.mjs plan --root <dir>",
    "       settings-allowlist-merge.mjs apply --root <dir> --plan-sha256 <sha256> --activate",
    "       settings-allowlist-merge.mjs plan-runner-permissions --root <dir>",
    "       settings-allowlist-merge.mjs apply-runner-permissions --root <dir> --plan-sha256 <sha256> --activate",
    "",
    "Read-only `plan` proposes the plugin-owned Pipeline-CLI allowlist entries",
    "(backlog/items/2026-08-08-the-harness-classifier-blocks-the-onboarding-action-the-pipeline-just-authorized.md)",
    "for the candidate set's settings target without writing anything. Legacy project policy uses",
    "<dir>/.claude/settings.json; runner permissions use ignored <dir>/.claude/settings.local.json.",
    "`apply` writes only when",
    "given the exact --plan-sha256 a fresh plan produces AND --activate; both are required.",
  ].join("\n");
}

function parse(args) {
  const output = { command: null, root: undefined, planSha256: undefined, activate: false, help: false };
  if (args.length === 0) return { error: "one command is required" };
  if (args[0] === "--help" || args[0] === "-h") return { help: true };
  if (!["plan", "apply", "plan-runner-permissions", "apply-runner-permissions"].includes(args[0])) return { error: `unknown argument: ${args[0]}` };
  output.command = args[0];
  for (let index = 1; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--root") {
      const root = args[index + 1];
      if (!root || root.startsWith("--")) return { error: "--root requires a project directory" };
      output.root = root; index += 1;
    } else if (arg === "--plan-sha256") {
      const digest = args[index + 1];
      if (!/^[a-f0-9]{64}$/u.test(digest ?? "")) return { error: "--plan-sha256 requires a lowercase SHA-256 digest" };
      output.planSha256 = digest; index += 1;
    } else if (arg === "--activate") {
      output.activate = true;
    } else if (arg === "--help" || arg === "-h") {
      output.help = true;
    } else {
      return { error: `unknown argument: ${arg}` };
    }
  }
  if (!output.help && !output.root) return { error: "--root is required" };
  if (output.command.startsWith("apply") && !output.help && !output.planSha256) return { error: "apply requires --plan-sha256" };
  return output;
}

export function main(args = process.argv.slice(2), {
  write = process.stdout.write.bind(process.stdout),
  writeError = process.stderr.write.bind(process.stderr),
  deps = {},
} = {}) {
  const options = parse(args);
  if (options.help) { write(`${usage()}\n`); return 0; }
  if (options.error) { write(`${usage()}\n${options.error}\n`); return 2; }

  let output;
  try {
    const candidateSet = options.command.endsWith("runner-permissions") ? "runner-permissions" : "legacy";
    if (options.command.startsWith("plan")) output = planSettingsAllowlistMerge({ rootDir: options.root, candidateSet, deps });
    else output = applySettingsAllowlistMerge({ rootDir: options.root, candidateSet, planSha256: options.planSha256, activate: options.activate, deps });
  } catch (error) {
    writeError(`SETTINGS-ALLOWLIST-MERGE-ERROR: ${String(error?.message ?? "command failed")}\n`);
    return 2;
  }

  write(`${JSON.stringify(output, null, 2)}\n`);
  return ["ready", "no-op"].includes(output.status) ? 0 : (output.status === "activation-required" ? 0 : 1);
}

if (isDirectInvocation(import.meta.url)) process.exit(main());
