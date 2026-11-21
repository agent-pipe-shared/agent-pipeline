// SPDX-License-Identifier: SUL-1.0
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";

/**
 * pipeline.identity-attestation-fail-closed-fallback (2026-08-29): the one
 * caller-visible signal that lets an authority-bearing gate built on top of
 * this identity resolver (evaluateBootstrapReceiptGate in
 * guard-lifecycle-ready.mjs, GL-09) tell "genuinely ambiguous -- may still be
 * the orchestrator's own quirky payload" apart from "a transcript_path field
 * IS present and is simply not usable". The audited defect (17 live
 * occurrences in one run, `docs/pipeline-audit-claude-session.md` §3.1) was
 * that both shapes collapsed into the same `kind: "unresolved"` and every
 * caller that fails open on "unresolved" therefore fails open on BOTH,
 * including the second shape, which is never a legitimate orchestrator
 * payload (an orchestrator's transcript sits directly under the session
 * directory; it is never a truthy relative or non-string value).
 *
 * This constant, `agentId` and `agentType` are a fixed sentinel identity,
 * never emitted by any real dispatch (a real subagent's `agentId` always
 * derives from its own `agent-<id>.jsonl` transcript stem). No code in this
 * repository ever writes a bootstrap-preflight receipt or a dispatch-budget
 * counter keyed to this sentinel -- `recordBootstrapPreflightReceipt`
 * (guard-lifecycle-ready.mjs) only writes for `identity.kind === "subagent"`,
 * and this sentinel's `kind` is deliberately NOT `"subagent"` -- so a
 * receipt-gated caller's existing, unmodified "no receipt for this agentId"
 * branch denies it every time, by construction, without that caller's own
 * code needing to change at all.
 */
export const INVALID_TRANSCRIPT_PATH_SENTINEL_AGENT_ID = "pipeline.identity-attestation-fail-closed-fallback";
export const INVALID_TRANSCRIPT_PATH_SENTINEL_AGENT_TYPE = "unattested-invalid-transcript-path";

/**
 * Distinguishes a dispatched subagent's PreToolUse payload from the
 * orchestrating session's own, and resolves as much of its identity as the
 * payload actually supports. See the identity-chain doc block above for
 * what was empirically confirmed. Never throws.
 */
export function subagentIdentity(input, dependencies = {}) {
  const transcriptPath = input?.transcript_path;
  // Genuinely absent (or blank) is ambiguous -- a real orchestrator payload
  // observed on the Windows runner (the audited defect) carried no usable
  // transcript_path at all, so this shape alone stays "unresolved" and
  // every existing caller's fail-open-on-ambiguity behaviour is unchanged.
  // `null` is included here (NVA-CF-NULLTID, 2026-08-29): a JSON-serialized
  // `transcript_path: null` (a host that emits null rather than omitting the
  // key entirely) is a legitimate "absent" encoding, not a malformed one --
  // it must route the same as undefined/blank-string. Before this fix it
  // fell through to the `typeof transcriptPath !== "string"` check below and
  // landed in the fail-CLOSED "invalid-identity" lane with the fixed
  // sentinel agentId, which guard-lifecycle-ready.mjs's bootstrap-receipt
  // gate can never clear (no receipt is ever written for a non-"subagent"
  // kind) -- permanently blocking every Edit/Write/NotebookEdit for that
  // session with no recovery route. Genuinely malformed values (a non-null,
  // non-string, or a non-absolute string) still fall through to the
  // fail-closed "invalid-identity" branch below unchanged.
  if (
    transcriptPath === undefined
    || transcriptPath === null
    || (typeof transcriptPath === "string" && transcriptPath.trim() === "")
  ) {
    return { kind: "unresolved", reason: "transcript-path-missing-or-relative" };
  }
  // PRESENT but not a usable absolute path (wrong type, or a relative
  // string) is never a legitimate orchestrator shape -- see the sentinel
  // doc block above for why this must not share "unresolved"'s fail-open
  // fate on an authority-bearing caller.
  if (typeof transcriptPath !== "string" || !isAbsolute(transcriptPath)) {
    return {
      kind: "invalid-identity",
      reason: "transcript-path-present-but-not-absolute",
      agentId: INVALID_TRANSCRIPT_PATH_SENTINEL_AGENT_ID,
      agentType: INVALID_TRANSCRIPT_PATH_SENTINEL_AGENT_TYPE,
      transcriptPath,
    };
  }
  const dir = dirname(transcriptPath);
  if (basename(dir) !== "subagents") {
    return { kind: "orchestrator" };
  }
  const base = basename(transcriptPath);
  const stemMatch = base.match(/^(agent-.+)\.jsonl$/u);
  if (!stemMatch) {
    return { kind: "unresolved", reason: "unexpected-transcript-filename", transcriptPath };
  }
  const stem = stemMatch[1];
  const agentId = stem.slice("agent-".length);
  const metaPath = join(dir, `${stem}.meta.json`);
  const existsSyncFn = dependencies.existsSyncFn ?? existsSync;
  const readFileSyncFn = dependencies.readFileSyncFn ?? readFileSync;
  if (!existsSyncFn(metaPath)) {
    return { kind: "unresolved", reason: "meta-file-missing", agentId, metaPath };
  }
  let meta;
  try {
    meta = JSON.parse(readFileSyncFn(metaPath, "utf8"));
  } catch {
    return { kind: "unresolved", reason: "meta-file-unparseable", agentId, metaPath };
  }
  if (typeof meta.spawnDepth !== "number" || !Number.isFinite(meta.spawnDepth) || meta.spawnDepth < 1) {
    return { kind: "unresolved", reason: "spawn-depth-not-a-dispatch", agentId, meta };
  }
  if (typeof meta.agentType !== "string" || meta.agentType.trim() === "") {
    return { kind: "unresolved", reason: "agent-type-missing", agentId, meta };
  }
  return { kind: "subagent", agentId, agentType: meta.agentType, meta };
}
