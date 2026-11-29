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
 *     (criticExportDirectoriesBound of critic-course-admission-support.mjs, the check the close commit already uses), never next to a lineage file;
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
 * KNOWN GAP (briefed stop condition for one path class, reported not guessed): the acceptance record (`specs/<F>/acceptance.md`, the evidence file
 * `human-acceptance.md`, or the path the lifecycle at A registers as the acceptance artifact) is admitted only when it names A, but its only reader
 * (parseAcceptanceRecord) lives in close-acceptance-record.mjs, which also exports a writer and so may not be imported here. Until that parser is
 * split into a read-only module, every acceptance-record path is refused with ACCEPTED-FOLLOWUP-ACCEPTANCE-RECORD-NOT-ADMITTED.
 *
 * Inputs beyond the briefed five (both optional): `pushedCommit` is H, the commit being pushed (default: `deliveryTip`, which makes the tip rule a
 * no-op; a push reader passes the real pushed commit); `readReceipt` is the receipt reader of the Critic-export check (default: the real one).
 * `git` is `(args) => { status, stdout }` and serves this module's own reads; the reused export check reads Git through `root` itself.
 */
import { spawnSync } from "node:child_process";
import { GIT_NULL_DEVICE } from "./git-null-device.mjs";
import { ADMINISTRATION_DOCUMENTATION_CLASSES, administrationDocumentationClassOf } from "./administration-documentation-paths.mjs";
import { GITLEAKS_IGNORE_PATH, isEvidenceIgnorePath, isGitleaksIgnoreAppend } from "./critic-evidence-carry.mjs";
// The support module and critic-course-admission.mjs import each other; loaded first, the support module hits an uninitialised binding, so the admission module goes first (as in every other importer).
import "./critic-course-admission.mjs";
import { CRITIC_EXPORT_FILES, FEATURE_ID, OID, criticExportDirectoriesBound } from "./critic-course-admission-support.mjs";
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
  const acceptancePaths = new Set([`specs/${featureId}/acceptance.md`, `specs/${featureId}/evidence/human-acceptance.md`, ...(typeof registered === "string" ? [registered] : [])]);
  return { statePaths, handover, acceptancePaths };
}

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

export function authorizeAcceptedCandidateFollowUp({ root, featureId, acceptedCommit, deliveryTip, remoteTip = null, pushedCommit = deliveryTip, git = null, readReceipt = readConsumedCandidateReceipt } = {}) {
  try {
    if (typeof root !== "string" || root === "" || !FEATURE_ID.test(featureId ?? "") || ![acceptedCommit, deliveryTip, pushedCommit].every((oid) => OID.test(oid ?? ""))
      || !(remoteTip === null || OID.test(remoteTip ?? ""))) return refusal("INPUT-INVALID", "the follow-up needs a root, a feature id, the accepted commit, the delivery tip and a remote tip that is absent or a commit id");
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
        } else if (own.acceptancePaths.has(path)) {
          return refusal("ACCEPTANCE-RECORD-NOT-ADMITTED", "no read-only reader of the acceptance record exists yet, so no acceptance-record path is admitted", [path]);
        } else if (own.statePaths.has(path) || path === own.handover || OPEN_MINOR_ITEM.test(path)) {
          // admitted by name
        } else if (exportMatch !== null) {
          if (status !== "A" || !CRITIC_EXPORT_FILES.includes(exportMatch[2])) return refusal("CRITIC-EXPORT-UNBOUND", "a Critic export is only added, as exactly its three files", [path]);
          const dir = path.slice(0, path.lastIndexOf("/"));
          if (!exports.has(dir)) exports.set(dir, { packetId: exportMatch[1], files: [] });
          exports.get(dir).files.push(exportMatch[2]);
        } else if (bundle !== null) {
          if (bundle[1] !== featureId) return outside();
          if (bundle[2] !== acceptedCommit || !manifestHolds) return refusal("BUNDLE-NOT-ACCEPTED-CANDIDATE", "the audit bundle is not one whose manifest names this feature and the accepted candidate", [path]);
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
