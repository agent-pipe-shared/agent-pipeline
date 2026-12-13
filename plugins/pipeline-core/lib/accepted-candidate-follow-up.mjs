// SPDX-License-Identifier: SUL-1.0
/**
 * C70 N (T1 S1; AC-264, PRD and Spec unchanged): are the commits that follow an ACCEPTED candidate only the close's own follow-ups?
 *
 * ADR-0056, candidate-70 addendum "The follow-up rule (closed)": one signature taken at the acceptance stop over the candidate A may also carry the
 * close's own delivery push. This module is the PURE predicate of that rule and nothing else: nothing calls it yet (enforcement and ceremony are the
 * later slices on the protected route), it writes nothing, it reads only Git objects (never the work tree) and it imports no writer.
 *
 *   authorizeAcceptedCandidateFollowUp({ root, featureId, acceptedCommit, deliveryTip, remoteTip, git }) ->
 *     { ok: true, rule: "close-own-paths.v1", commits: [{ commit, paths }], pendingChecks: ["final-verification", "secret-scan"] }
 *     { ok: false, code: "ACCEPTED-FOLLOWUP-<CONDITION>", reason, offending: [path] }
 *
 * H (the pushed commit) is admitted only when: A is an ancestor of H; A..H is linear with single parents and 1 to 3 commits; H equals the recorded
 * delivery tip; the remote tip is absent or an ancestor of A (or A itself); and, for EACH commit against its own parent (so an add-then-delete in a
 * middle commit cannot vanish from the check), every change is an add or a modify (`--no-renames`: a rename is a delete plus an add, so it is refused
 * as a deletion) of a regular file with mode 100644 on both sides, at most 1 MiB, with no `PRIVATE KEY` text, whose path lies in the close-own set of
 * feature F fixed at A (every member is read from A's tree, never from the work tree):
 *   - the state file (the two paths of AUTHORITY_ARTIFACTS.state that exist at A);
 *   - `specs/<F>/lifecycle.json`, `specs/<F>/result.md` and `specs/<F>/evidence/**` (the "feature-package-generated" and "feature-evidence" classes of
 *     administration-documentation-paths.mjs bound to exactly F; its vetoes stay in force);
 *   - Critic exports `specs/<F>/evidence/critic/<packet>/{index,receipt}.json|report.md`, ADDED only and only through the existing receipt check
 *     (criticExportDirectoriesBound of critic-export-receipt-read.mjs, the check the close commit already uses), never next to a lineage file;
 *   - `audit-bundles/<F>/<A>/**` whose manifest names bundle F and candidate A;
 *   - `backlog/items/*-open-minor-*.md`;
 *   - the `.gitleaksignore` evidence APPEND of critic-evidence-carry.mjs (isGitleaksIgnoreAppend over isEvidenceIgnorePath, bound to F);
 *   - the calibrated handover (project/pipeline.json `handover`, resolved as finish-feature.mjs resolves it, read at A; a Markdown administration
 *     document only, see closeOwnContext; a handover outside docs/ is refused until the PO answers design open question 2).
 * Refused: the spec, PRD and plan, any other document, an external Result, the threat model, the calibration, the root evidence folder, another
 * feature, any source file, and every other path.
 *
 * NOT checked here (the enforcement slice owns them): the green final verification naming a commit in A..H and the secret scan of A..H, returned
 * as `pendingChecks`; and the signature, the signed intent and the remote/destination, which this predicate never sees.
 *
 * THE ACCEPTANCE RECORD (C70 U): `specs/<F>/acceptance.md`, the evidence file `human-acceptance.md` and the path the lifecycle at A registers as the acceptance artifact
 * (inside `specs/<F>/` only) are read through the read-only close-acceptance-record-read.mjs. A record is admitted only when the file in its commit is byte-identical
 * to the file at H and is what the close wrote (its managed section is line for line the writer's rendering, the text around it is the text of the file at A), parses,
 * names A (and the signed intent names A and the tree of A) and names the signed intent (the `- Basis: signature (..., intent <16 hex>, ...)` line equals the first 16
 * hex characters of the signed intent digest). Each condition has its own code (ACCEPTANCE-RECORD-UNPARSEABLE, -OTHER-CANDIDATE, -OTHER-TREE, -INTENT-MISSING,
 * -INTENT-MISMATCH, -CHANGED). Not checked: that the record's answer, open checks and disposition equal the signed subject (the record is self-consistent only).
 *
 * Inputs beyond the briefed five (all optional): `pushedCommit` is H, the commit being pushed (default: `deliveryTip`, which makes the tip rule a
 * no-op; a push reader passes the real pushed commit); `signedIntent` is `{ sha256, candidate: { commit, tree } }`, the digest and the candidate of the
 * verified signature (default null: every acceptance record is then refused with ACCEPTANCE-RECORD-INTENT-MISSING); `readReceipt` is the receipt reader of
 * the Critic-export check (default: the real one). `git` is `(args) => { status, stdout }` and serves this module's own reads; the reused export check
 * (critic-export-receipt-read.mjs) reads Git through `root` itself.
 */
import { spawnSync } from "node:child_process";
import { GIT_NULL_DEVICE } from "./git-null-device.mjs";
import { ADMINISTRATION_DOCUMENTATION_CLASSES, administrationDocumentationClassOf } from "./administration-documentation-paths.mjs";
import { GITLEAKS_IGNORE_PATH, isEvidenceIgnorePath, isGitleaksIgnoreAppend } from "./critic-evidence-carry.mjs";
import { CRITIC_EXPORT_FILES, FEATURE_ID, OID, criticExportDirectoriesBound } from "./critic-export-receipt-read.mjs";
import { acceptanceTextOutsideSection, isCloseWrittenAcceptanceSection, parseAcceptanceRecord } from "./close-acceptance-record-read.mjs";
import { readConsumedCandidateReceipt } from "./critic-packet-preflight-read.mjs";
import { AUTHORITY_ARTIFACTS, CALIBRATION_PATHS } from "./project-authority-read.mjs";

export const ACCEPTED_FOLLOW_UP_RULE = "close-own-paths.v1";
const CODE_PREFIX = "ACCEPTED-FOLLOWUP-";
const MAX_COMMITS = 3;
const MAX_BYTES = 1024 * 1024;
const PENDING_CHECKS = Object.freeze(["final-verification", "secret-scan"]);
const GIT_ENV = { PATH: process.env.PATH ?? "", LANG: "C", LC_ALL: "C", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_SYSTEM: GIT_NULL_DEVICE,
  GIT_CONFIG_GLOBAL: GIT_NULL_DEVICE, GIT_CONFIG_COUNT: "0", GIT_TERMINAL_PROMPT: "0" };
const PACKAGE_CLASSES = new Set(["feature-package-generated", "feature-evidence"]);
const OPEN_MINOR_ITEM = /^backlog\/items\/[^/]*-open-minor-[^/]+\.md$/u;
const LINEAGE_FILE = /^specs\/[^/]+\/evidence\/critic-lineage-[^/]+$/u;
const HANDOVER_PATH = /^[A-Za-z0-9._][A-Za-z0-9._/-]*$/u;
const TELEMETRY_COSTS_PATH = "telemetry/costs.md";
const MINI_CRITIC_DISPOSITIONS = new Set(["skipped-mini-low-risk", "waived-by-po-mini"]);

function defaultGit(root) {
  return (args) => {
    const result = spawnSync("git", ["-C", root, ...args], { shell: false, encoding: "buffer", timeout: 15000, maxBuffer: 8 * 1024 * 1024, env: GIT_ENV });
    return { status: result.error || result.signal ? null : result.status, stdout: result.stdout ?? Buffer.alloc(0) };
  };
}

const refusal = (code, reason, offending = []) => Object.freeze({ ok: false, code: `${CODE_PREFIX}${code}`, reason, offending: Object.freeze([...offending]) });
const wellFormed = (path) => path.length <= 1024 && !path.includes("\\") && path.split("/").every((part) => part !== "" && part !== "." && part !== "..");

/** The close-own facts of feature F fixed at A, read from A's tree only. */
function closeOwnContext(git, featureId, accepted) {
  const blob = (path) => { const result = git(["cat-file", "blob", `${accepted}:${path}`]); return result.status === 0 ? Buffer.from(result.stdout) : null; };
  const json = (path) => { try { return JSON.parse(blob(path)?.toString("utf8") ?? ""); } catch { return null; } };
  const statePaths = new Set(Object.values(AUTHORITY_ARTIFACTS.state).filter((path) => git(["cat-file", "-e", `${accepted}:${path}`]).status === 0));
  let configured = null;
  for (const path of CALIBRATION_PATHS) { const calibration = json(path); if (calibration !== null) { configured = calibration.handover; break; } }
  const resolved = typeof configured === "string" && HANDOVER_PATH.test(configured) && !configured.split("/").includes("..") ? configured : "docs/state.md";
  // The handover is admitted only as a Markdown document the carry rules already call administration (docs/**.md minus ADRs and contracts, the record-only handover, backlog)
  // and never inside a feature or bundle directory, which have their own rules; a handover outside that set (the root, `project/`, `specs/<F>/spec.md`) stays refused.
  const handover = resolved.endsWith(".md") && !resolved.startsWith("specs/") && !resolved.startsWith("audit-bundles/") && administrationDocumentationClassOf(resolved, { featureIds: [featureId] }) !== null ? resolved : null;
  const registered = json(`specs/${featureId}/lifecycle.json`)?.artifacts?.find?.((entry) => entry?.class === "acceptance")?.path;
  // The registered path counts only inside the feature (the rule of `acceptanceTarget` in the writer): a lifecycle that registers a source file as "the acceptance record" admits nothing.
  const insideFeature = typeof registered === "string" && registered.startsWith(`specs/${featureId}/`) && !registered.split("/").includes("..") && !registered.includes("\\");
  const acceptancePaths = new Set([`specs/${featureId}/acceptance.md`, `specs/${featureId}/evidence/human-acceptance.md`, ...(insideFeature ? [registered] : [])]);
  return { statePaths, handover, acceptancePaths };
}

const SHA256_HEX = /^[a-f0-9]{64}$/u;
/** The signed intent the caller read from the verified signature: its digest and the candidate (commit and tree) it binds; null when the caller has none. */
const wellFormedIntent = (value) => value === null || (typeof value === "object" && SHA256_HEX.test(value.sha256 ?? "") && typeof value.candidate === "object" && value.candidate !== null
  && OID.test(value.candidate.commit ?? "") && OID.test(value.candidate.tree ?? ""));

/** The changed entries of one commit against its parent, or null when unreadable. */
function changesOf(git, parent, commit) {
  const diff = git(["diff", "--raw", "-z", "--no-renames", "--no-abbrev", parent, commit, "--"]);
  if (diff.status !== 0) return null;
  const fields = Buffer.from(diff.stdout).toString("utf8").split("\0").filter(Boolean);
  if (fields.length % 2 !== 0) return null;
  const entries = [];
  for (let index = 0; index < fields.length; index += 2) {
    const meta = /^:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) ([A-Z])$/u.exec(fields[index]);
    if (meta === null) return null;
    entries.push({ oldMode: meta[1], newMode: meta[2], newBlob: meta[4], status: meta[5], path: fields[index + 1] });
  }
  return entries;
}

export function authorizeAcceptedCandidateFollowUp({ root, featureId, acceptedCommit, deliveryTip, remoteTip = null, pushedCommit = deliveryTip, signedIntent = null, git = null, readReceipt = readConsumedCandidateReceipt } = {}) {
  try {
    if (typeof root !== "string" || root === "" || !FEATURE_ID.test(featureId ?? "") || ![acceptedCommit, deliveryTip, pushedCommit].every((oid) => OID.test(oid ?? ""))
      || !(remoteTip === null || OID.test(remoteTip ?? "")) || !wellFormedIntent(signedIntent)) return refusal("INPUT-INVALID", "the follow-up needs a root, a feature id, the accepted commit, the delivery tip, a remote tip that is absent or a commit id and a signed intent that is absent or well formed");
    const run = git ?? defaultGit(root);
    const text = (result) => Buffer.from(result.stdout).toString("utf8");
    if (pushedCommit !== deliveryTip) return refusal("TIP-MISMATCH", "the pushed commit is not the recorded delivery tip");
    const ancestor = run(["merge-base", "--is-ancestor", acceptedCommit, deliveryTip]);
    if (ancestor.status === 1) return refusal("ACCEPTED-NOT-ANCESTOR", "the accepted commit is not an ancestor of the delivery tip");
    if (ancestor.status !== 0) return refusal("UNREADABLE", "the accepted commit and the delivery tip cannot be compared");
    const listed = run(["rev-list", "--parents", "--topo-order", `--max-count=${MAX_COMMITS + 1}`, `${acceptedCommit}..${deliveryTip}`]);
    if (listed.status !== 0) return refusal("UNREADABLE", "the commits after the accepted commit cannot be listed");
    const rows = text(listed).split("\n").filter(Boolean).map((line) => line.split(" "));
    if (rows.some((row) => row.length !== 2)) return refusal("NOT-LINEAR", "a commit after the accepted commit is a merge or a root commit");
    const parentOf = new Map(rows.map(([commit, parent]) => [commit, parent]));
    const chain = [];
    for (let at = deliveryTip; parentOf.has(at); at = parentOf.get(at)) chain.unshift(at);
    if (rows.length > 0 && (chain.length !== rows.length || parentOf.get(chain[0]) !== acceptedCommit)) return refusal("NOT-LINEAR", "the commits after the accepted commit are not one chain");
    if (rows.length < 1 || rows.length > MAX_COMMITS) return refusal("COMMIT-COUNT", `the follow-up is one to ${MAX_COMMITS} commits after the accepted commit`);
    if (remoteTip !== null && run(["merge-base", "--is-ancestor", remoteTip, acceptedCommit]).status !== 0) return refusal("REMOTE-NOT-ANCESTOR", "the remote tip is not the accepted commit or one of its ancestors");

    const own = closeOwnContext(run, featureId, acceptedCommit);
    const packageClasses = ADMINISTRATION_DOCUMENTATION_CLASSES.filter((entry) => PACKAGE_CLASSES.has(entry.id));
    const exportPrefix = `specs/${featureId}/evidence/critic/`;
    const manifestHolds = (() => {
      try { const manifest = JSON.parse(text(run(["cat-file", "blob", `${deliveryTip}:audit-bundles/${featureId}/${acceptedCommit}/manifest.json`]))); return manifest?.bundleId === featureId && manifest?.candidate?.commit === acceptedCommit; } catch { return false; }
    })();
    const miniReadmePath = `audit-bundles/${featureId}/${acceptedCommit}/README.md`;
    const miniSummaryReadmeHolds = (path, tip) => {
      if (path !== miniReadmePath) return false;
      if (run(["cat-file", "-e", `${tip}:audit-bundles/${featureId}/${acceptedCommit}/manifest.json`]).status === 0) return false;
      const readme = run(["cat-file", "blob", `${tip}:${miniReadmePath}`]);
      if (readme.status !== 0) return false;
      const lines = new Set(text(readme).split(/\r?\n/u));
      if (!lines.has(`# Mini Close Summary: ${featureId}`) || !lines.has(`- Feature ID: \`${featureId}\``)
        || !lines.has("- Profile: `mini`") || !lines.has(`- Candidate commit: \`${acceptedCommit}\``)) return false;
      return [...MINI_CRITIC_DISPOSITIONS].some((disposition) => lines.has(`- Critic disposition: \`${disposition}\``));
    };
    // The acceptance record (C70 U): admitted only when it is the record the close wrote and it binds A and the signed intent; null admits it, a refusal ends the decision.
    const recordRefusal = (path, commit) => {
      const blobAt = (rev) => { const read = run(["cat-file", "blob", `${rev}:${path}`]); return read.status === 0 ? Buffer.from(read.stdout) : null; };
      const here = blobAt(commit); const tip = blobAt(deliveryTip);
      if (here === null || tip === null) return refusal("UNREADABLE", "the acceptance record cannot be read", [path]);
      if (!here.equals(tip)) return refusal("ACCEPTANCE-RECORD-CHANGED", "the acceptance record is not byte-identical at the delivery tip (a later commit changes it)", [path]);
      const body = here.toString("utf8"); const record = parseAcceptanceRecord(body);
      if (record === null) return refusal("ACCEPTANCE-RECORD-UNPARSEABLE", "the acceptance record does not parse as the record the close writes", [path]);
      if (record.candidate !== acceptedCommit || (signedIntent !== null && signedIntent.candidate.commit !== acceptedCommit)) return refusal("ACCEPTANCE-RECORD-OTHER-CANDIDATE", "the acceptance record (or the signed intent) does not name the accepted commit", [path]);
      const tree = run(["rev-parse", `${acceptedCommit}^{tree}`]);
      if (tree.status !== 0) return refusal("UNREADABLE", "the tree of the accepted commit cannot be read", [path]);
      if (signedIntent !== null && signedIntent.candidate.tree !== text(tree).trim()) return refusal("ACCEPTANCE-RECORD-OTHER-TREE", "the signed intent does not name the tree of the accepted commit", [path]);
      if (signedIntent === null || record.basis !== "signature") return refusal("ACCEPTANCE-RECORD-INTENT-MISSING", "the acceptance record names no signed intent (no signed intent was supplied, or the record is not a signed one)", [path]);
      if (record.signature.intent !== signedIntent.sha256.slice(0, 16)) return refusal("ACCEPTANCE-RECORD-INTENT-MISMATCH", "the acceptance record names another intent than the signed one", [path]);
      // What the close wrote: the managed section is the section the writer renders for this record, and the rest of the file is what the accepted commit held (a new file holds only the writer's heading).
      const before = blobAt(acceptedCommit);
      const untouched = acceptanceTextOutsideSection(before === null ? "# Human acceptance" : before.toString("utf8"));
      if (!isCloseWrittenAcceptanceSection(body) || acceptanceTextOutsideSection(body) !== untouched) return refusal("ACCEPTANCE-RECORD-CHANGED", "the acceptance record is not what the close wrote", [path]);
      return null;
    };
    const commits = [];
    for (const commit of chain) {
      const parent = parentOf.get(commit);
      const entries = changesOf(run, parent, commit);
      if (entries === null) return refusal("UNREADABLE", "a commit's changes cannot be read");
      const exports = new Map();
      let lineage = false;
      for (const { oldMode, newMode, newBlob, status, path } of entries) {
        if (status !== "A" && status !== "M") return refusal("CHANGE-KIND", "only added and modified files are admitted (no deletion, rename or type change)", [path]);
        if (newMode !== "100644" || oldMode !== (status === "A" ? "000000" : "100644")) return refusal("FILE-MODE", "only regular non-executable files are admitted (mode 100644 on both sides)", [path]);
        const outside = () => refusal("PATH-NOT-CLOSE-OWN", "the path is not in the close-own set of the accepted feature", [path]);
        const exportMatch = path.startsWith(exportPrefix) ? /^([a-f0-9]{32})\/([^/]+)$/u.exec(path.slice(exportPrefix.length)) : null;
        const bundle = /^audit-bundles\/([^/]+)\/([^/]+)\/.+$/u.exec(path);
        if (!wellFormed(path)) return outside();
        if (path === GITLEAKS_IGNORE_PATH) {
          const before = status === "A" ? Buffer.alloc(0) : Buffer.from(run(["cat-file", "blob", `${parent}:${path}`]).stdout);
          const after = Buffer.from(run(["cat-file", "blob", `${commit}:${path}`]).stdout);
          if (!isGitleaksIgnoreAppend(before, after, (candidate) => isEvidenceIgnorePath(candidate, [featureId]))) return refusal("GITLEAKS-IGNORE-NOT-EVIDENCE", "the .gitleaksignore change is not an append of entries for this feature's evidence", [path]);
        } else if (path === TELEMETRY_COSTS_PATH) {
          if (status === "M") {
            const beforeRes = run(["cat-file", "blob", `${parent}:${path}`]);
            const afterRes = run(["cat-file", "blob", `${commit}:${path}`]);
            if (beforeRes.status !== 0 || afterRes.status !== 0) return refusal("UNREADABLE", "the telemetry/costs.md change cannot be read", [path]);
            const before = Buffer.from(beforeRes.stdout);
            const after = Buffer.from(afterRes.stdout);
            if (after.length < before.length || !after.subarray(0, before.length).equals(before)) {
              return refusal("PATH-NOT-CLOSE-OWN", "the telemetry/costs.md change is not append-only", [path]);
            }
          }
        } else if (own.acceptancePaths.has(path)) {
          const refused = recordRefusal(path, commit);
          if (refused !== null) return refused;
        } else if (own.statePaths.has(path) || path === own.handover || OPEN_MINOR_ITEM.test(path)) {
          // admitted by name
        } else if (exportMatch !== null) {
          if (status !== "A" || !CRITIC_EXPORT_FILES.includes(exportMatch[2])) return refusal("CRITIC-EXPORT-UNBOUND", "a Critic export is only added, as exactly its three files", [path]);
          const dir = path.slice(0, path.lastIndexOf("/"));
          if (!exports.has(dir)) exports.set(dir, { packetId: exportMatch[1], files: [] });
          exports.get(dir).files.push(exportMatch[2]);
        } else if (bundle !== null) {
          if (bundle[1] !== featureId) return outside();
          if (bundle[2] !== acceptedCommit || (!manifestHolds && !miniSummaryReadmeHolds(path, deliveryTip))) {
            return refusal("BUNDLE-NOT-ACCEPTED-CANDIDATE", "the audit bundle is not one whose manifest names this feature and the accepted candidate", [path]);
          }
        } else if (path.startsWith(`specs/${featureId}/`) && administrationDocumentationClassOf(path, { featureIds: [featureId] }) !== null && packageClasses.some((entry) => entry.matches(path))) {
          lineage ||= LINEAGE_FILE.test(path);
        } else return outside();
        const size = Number(text(run(["cat-file", "-s", newBlob])).trim());
        if (!Number.isInteger(size) || size > MAX_BYTES) return refusal("FILE-TOO-LARGE", "a file is larger than 1 MiB", [path]);
        const bytes = run(["cat-file", "blob", newBlob]);
        if (bytes.status !== 0) return refusal("UNREADABLE", "a file cannot be read", [path]);
        if (Buffer.from(bytes.stdout).includes("PRIVATE KEY")) return refusal("PRIVATE-KEY", "a file carries a private-key block", [path]);
      }
      if (exports.size > 0) {
        let bound = false;
        try { bound = !lineage && criticExportDirectoriesBound(root, commit, exports, readReceipt); } catch { bound = false; }
        if (!bound) return refusal("CRITIC-EXPORT-UNBOUND", "a Critic export is not bound to a consumed receipt of this repository (or stands next to a lineage file)", [...exports.keys()]);
      }
      commits.push(Object.freeze({ commit, paths: Object.freeze(entries.map((entry) => entry.path)) }));
    }
    return Object.freeze({ ok: true, rule: ACCEPTED_FOLLOW_UP_RULE, commits: Object.freeze(commits), pendingChecks: PENDING_CHECKS });
  } catch { return refusal("UNREADABLE", "the follow-up cannot be decided"); }
}
