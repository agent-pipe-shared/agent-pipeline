#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * publication-readback.mjs -- the machine record of what a remote really holds after a push. Codex greenfield report (P2): after the push the tracked handover
 * still said "Push: not done", and the run built its own forensic readback by hand.
 *
 * Usage: node <plugin-root>/scripts/publication-readback.mjs record --root <project-root> --remote <name> --destination refs/heads/<branch> [--candidate <full commit id>] [--target-sha256 <hex>] [--audit-store <absolute directory outside the repository>]
 *        node <plugin-root>/scripts/publication-readback.mjs inspect --root <project-root>
 *
 * `record` asks the remote itself (`git ls-remote`, the same reader push-prepare uses), compares its answer with HEAD and appends one line to
 * <git common dir>/agent-pipeline/publication-readback/records.jsonl. The file is private and outside the working tree on purpose: a pushed project must not need
 * a commit to say that it was pushed, and a commit after the freeze is exactly what the close forbids. Every line carries the digest of the line before it, so a
 * changed or removed line is detected. The remote's URL is never written, it can carry a credential. An identical repeat of the last line appends nothing.
 *
 * Status: `confirmed` (the remote holds HEAD), `local-ahead` (the remote holds an ancestor of HEAD), `differs` (anything else).
 * C75 M2 (R-20): `--candidate` names the commit the push was meant to publish (HEAD when absent): the remote must hold exactly it, anything else exits 1 with code PRB-CANDIDATE-NOT-ON-REMOTE and its repair.
 * `--target-sha256` is the push-destination identity digest push-init printed; a push URL that no longer resolves to it is refused (PRB-TARGET-MISMATCH) before the remote is asked. The result's `target` says which check ran.
 * Output: ONE JSON line. Exit 0 confirmed, local-ahead (no candidate named) or a readable inspect; 1 refused, differs or a named candidate not on the remote; 2 usage. It never pushes, fetches or changes a ref.
 */
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { PUBLICATION_READBACK_RECORD_SCHEMA, RESULT_SCHEMA, inspectPublicationReadback, recordPublicationReadback as recordPublicationReadbackCore } from "../lib/publication-readback-core.mjs";
import { nonInteractiveLsRemoteEnv } from "../lib/push-prepare-core.mjs";

const STALE_PUSH_HANDOVER_RE = /\*{0,2}Push:\*{0,2}\s*not done\b/iu;

function readHandoverRefreshHint(root) {
  try {
    const statePath = join(root, "docs", "state.md");
    if (!existsSync(statePath)) return null;
    const text = readFileSync(statePath, "utf8");
    if (!STALE_PUSH_HANDOVER_RE.test(text)) return null;
    const pipelineState = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url));
    return {
      stale: true,
      path: "docs/state.md",
      command: [process.execPath, pipelineState, "update-public-handover"],
      nextStep: "docs/state.md still says `Push: not done`; the private publication readback is already authoritative for this push (do NOT create an extra unpushed commit just to edit docs/state.md, which would make local HEAD ahead of the remote). Refresh docs/state.md via `pipeline-state.mjs update-public-handover` at the start of the next feature or follow-up handover commit.",
    };
  } catch {
    return null;
  }
}

function readActiveFeatureCloseHint(root) {
  for (const rel of ["project/pipeline-state.json", ".claude/pipeline-state.json"]) {
    try {
      const statePath = join(root, ...rel.split("/"));
      if (!existsSync(statePath)) continue;
      const state = JSON.parse(readFileSync(statePath, "utf8"));
      const id = state?.activeFeature?.id;
      if (typeof id === "string" && id.trim() !== "") {
        const featureId = id.trim();
        const phase = typeof state.activeFeature?.phase === "string" && state.activeFeature.phase.trim() !== ""
          ? state.activeFeature.phase.trim()
          : null;
        return {
          active: true,
          featureId,
          phase,
          nextStep: `Active feature "${featureId}" is still open in Pipeline State after remote publication readback; close it with finish-feature.mjs --one-shot before starting a new feature or mini plan (otherwise prepare-mini-plan/set-feature refuses with MINI-PLAN-ACTIVE-FEATURE-CONFLICT).`,
        };
      }
      return null;
    } catch { /* fail-open, try fallback */ }
  }
  return null;
}

export function recordPublicationReadback(input, deps = {}) {
  const recorded = recordPublicationReadbackCore(input, deps);
  if (recorded.exitCode !== 0 || recorded.result?.status !== "confirmed") return recorded;
  const handoverRefresh = readHandoverRefreshHint(input.root);
  const activeFeatureCloseHint = readActiveFeatureCloseHint(input.root);
  if (handoverRefresh === null && activeFeatureCloseHint === null) return recorded;
  return {
    ...recorded,
    result: {
      ...recorded.result,
      ...(handoverRefresh === null ? {} : { handoverRefresh }),
      ...(activeFeatureCloseHint === null ? {} : { activeFeatureCloseHint }),
    },
  };
}

export { PUBLICATION_READBACK_RECORD_SCHEMA, inspectPublicationReadback, nonInteractiveLsRemoteEnv };
const DESTINATION = /^refs\/heads\/[A-Za-z0-9._/-]{1,200}$/u;
const USAGE = "usage: publication-readback.mjs record --root <project-root> --remote <name> --destination refs/heads/<branch> [--candidate <full commit id>] [--target-sha256 <hex>] [--audit-store <absolute directory outside the repository>] | publication-readback.mjs inspect --root <project-root>";

function parse(argv) {
  const [verb, ...rest] = argv;
  if (verb !== "record" && verb !== "inspect") return null;
  const value = {};
  for (let index = 0; index < rest.length; index += 2) {
    const flag = rest[index], next = rest[index + 1];
    if (!["--root", ...(verb === "record" ? ["--remote", "--destination", "--candidate", "--target-sha256", "--audit-store"] : [])].includes(flag) || next === undefined || next === "" || Object.hasOwn(value, flag)) return null;
    value[flag] = next;
  }
  if (value["--root"] === undefined || (verb === "record" && (value["--remote"] === undefined || !DESTINATION.test(value["--destination"] ?? "")))) return null;
  // C75 M2 (R-20): the pushed candidate (a full commit id) and the target identity digest are exact hex values, never a ref name.
  if (value["--candidate"] !== undefined && !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(value["--candidate"])) return null;
  if (value["--target-sha256"] !== undefined && !/^[0-9a-f]{64}$/u.test(value["--target-sha256"])) return null;
  let root;
  try { root = realpathSync(value["--root"]); if (!statSync(root).isDirectory()) return null; } catch { return null; }
  return { verb, root, remote: value["--remote"], destination: value["--destination"], candidate: value["--candidate"], targetSha256: value["--target-sha256"], auditStore: value["--audit-store"] };
}

/**
 * C75 AD (PO tile 2026-12-03, A8): this record is the completion step of a push. When the remote holds the pushed commit, the run audit manifest of every bundle is rebuilt as a new revision (the late receipts and the push fact), exported again to the
 * independent store named by --audit-store and read back (lib/run-audit-manifest.mjs `rebuildRunAuditManifestsAfterPush`). Additive: the exit code and every field of the readback are unchanged; the result gains `runAuditManifest` and, when something did not work,
 * `openItems` (each with its repair). Nothing is committed (the rebuilt revision is kept in the private git directory and the store), so no signed push approval is voided, and a failure never undoes the push. A project without a run manifest gets the result it always got.
 */
async function withRunAuditManifest(result, input) {
  try {
    const { rebuildRunAuditManifestsAfterPush, resolveAuditStore } = await import("../lib/run-audit-manifest.mjs");
    const resolved = resolveAuditStore({ flag: input.auditStore }); // C75 AK2: the flag, else the machine-plane store, else PIPELINE_AUDIT_STORE
    const storeConfigured = resolved.source !== "none" || resolved.openItem !== undefined;
    const rebuilt = rebuildRunAuditManifestsAfterPush({ root: input.root, publication: { commit: result.record.head, status: "confirmed", recordedAt: result.record.recordedAt }, store: resolved.store, storeConfigured });
    if (rebuilt.status === "no-run-manifest") return result;
    const { openItems, ...summary } = rebuilt; const items = [...(resolved.openItem === undefined ? [] : [resolved.openItem]), ...openItems];
    return { ...result, runAuditManifest: summary, ...(items.length === 0 ? {} : { openItems: items }) };
  } catch (error) {
    return { ...result, openItems: [`AUDIT-MANIFEST-REBUILD-REFUSED ${error?.code ?? "RAM-FAILED"}: ${String(error?.message ?? error).replace(/\s+/gu, " ").slice(0, 300)}`] };
  }
}

if (isDirectInvocation(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) { process.stdout.write(`${USAGE}\n`); process.exit(0); }
  const input = parse(argv);
  if (input === null) { process.stdout.write(`${JSON.stringify({ schema: RESULT_SCHEMA, status: "usage", code: "PRB-USAGE", message: USAGE })}\n`); process.exit(2); }
  const { exitCode, result: readback } = input.verb === "record" ? recordPublicationReadback(input) : inspectPublicationReadback(input);
  const result = input.verb === "record" && exitCode === 0 && readback.status === "confirmed" ? await withRunAuditManifest(readback, input) : readback;
  process.stdout.write(`${JSON.stringify(result)}\n`);
  process.exit(exitCode);
}
