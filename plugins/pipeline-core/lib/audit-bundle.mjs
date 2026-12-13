// SPDX-License-Identifier: SUL-1.0
/** Candidate-bound, offline-verifiable audit bundle service. */
import { createHash, verify as cryptoVerify } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { copyFile, lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { denyPrivateAbsolutePaths, projectRedactedDispatchRecord, validateDispatchRecord } from "./dispatch-record.mjs";
import { canonicalSha256, canonicalizeJson, parseStrictJson } from "./governance-event.mjs";
import { validateFeaturePackage } from "./feature-package-topology.mjs";
import { resolveEffectiveOrganizationPolicy } from "./organization-policy.mjs";
import { verifyEvidenceSatisfiesBoundary } from "./verify-selection.mjs";import { SBOM_CLOSE_CODES, SBOM_DOCUMENT_FORMATS, sbomCloseRecordShape } from "./sbom-close.mjs";
import { validateSbomPayload } from "./sbom-manifest.mjs";
import { verifySbomOverrideEvidence } from "./sbom-override-authority.mjs";

const SHA = /^[a-f0-9]{64}$/u; const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u; const BUNDLE_ID = /^[a-z][a-z0-9-]{2,63}$/u;
const KEY_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u; const SIGNATURE = /^[A-Za-z0-9_-]{16,16384}$/u;
function fail(code, message = "Audit bundle operation is invalid.") { const error = new Error(message); error.code = code; throw error; }
function exact(value, keys) { return value !== null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key)); }
function digest(bytes) { return createHash("sha256").update(bytes).digest("hex"); }
function evidenceSection(manifest) {
  if (!Object.hasOwn(manifest, "evidence")) return "";
  const line = (entry) => `- ${entry.item}: ${entry.status}${entry.code ? ` (${entry.code})` : ""}${entry.bundlePath ? ` at \`${entry.bundlePath}\`` : ""}`;
  // C22 (CGR-12): the Critic round reports are their own section; a round without a report names what is missing instead of being left out.
  const approval = manifest.evidence.items.filter((entry) => !entry.item.startsWith("critic-report:") && !entry.item.startsWith("critic-addendum:") && entry.item !== "critic-released-rounds" && entry.item !== "dispatch-projection" && !entry.item.startsWith("sbom") && !entry.item.startsWith("security-record") && entry.item !== "gate-changes"); const reports = manifest.evidence.items.filter((entry) => entry.item.startsWith("critic-report:") || entry.item.startsWith("critic-addendum:") || entry.item === "critic-released-rounds");
  // C28: the dispatch projection is its own section, printed after the reports.
  const projections = manifest.evidence.items.filter((entry) => entry.item === "dispatch-projection");
  const projectionText = projections.length === 0 ? "" : `\n## Dispatch projection\n\nThe tracked, redacted projection of the feature's dispatches: each briefing's digest and each completed dispatch record. \`redacted\` means an absolute host path was masked (the digest of the original bytes is kept next to the digest of the text carried); a \`gap\` names why a text is not carried (a typed gap with the original digest, never an omission). In the local checkout, the git-ignored \`local-raw/\` subdirectory carries the raw \`evidence/dispatch-record-*.json\` and \`evidence/*-red-evidence.txt\` files so \`audit-bundle.mjs verify\` checks the redacted projection against them; only the redacted projection is pushed, so no host path or private key reaches the remote.\n\n${projections.map(line).join("\n")}\n`;
  // C28c: the software bill of materials is its own section: the close's record, then the two documents it names.
  const sboms = manifest.evidence.items.filter((entry) => entry.item.startsWith("sbom"));
  const sbomText = sboms.length === 0 ? "" : `\n## Software bill of materials\n\nThe close reads the lockfiles pinned in the repository (JavaScript, Python, Go, Rust, JVM, .NET, Ruby, PHP, Dart, Swift, Elixir, C/C++ and committed CycloneDX files) and records the components in CycloneDX 1.6 and SPDX 2.3; the component list carries no dependency edges. \`SBOM-NOT-APPLICABLE\` means no component was found, with the reason in the record. \`SBOM-OVERRIDDEN\` means the PO signed an override of a blocked state; the record names every finding it covered and the signing key, and the signed request and proof travel in the bundle (\`AB-SBOM-OVERRIDE\` is the verifier's finding when the signature or its binding does not hold; whether the key is the project's is decided at the close, so compare the key reference with the project's policy): the SBOM is then incomplete by that decision, not by accident.\n\n${sboms.map(line).join("\n")}\n`;
  const acceptanceProofs = (manifest.proofs ?? []).filter((entry) => entry.kind === "acceptance-approval");
  const miniRecords = (manifest.artifacts ?? []).filter((entry) => /(?:^|\/)mini-plan-approval-[a-f0-9]{64}\.json$/u.test(entry.sourcePath ?? ""));
  const traceVerdict = manifest.evidence.traceStatus ?? (acceptanceProofs.length > 0 || miniRecords.length > 0 ? "carried" : "not carried");
  const acceptanceLines = manifest.evidence.traceStatus === null ? acceptanceProofs.map((entry) => `- approval-proofs:${entry.kind}: carried at \`${entry.path}\``) : [];
  const miniLines = miniRecords.map((entry) => `- mini-plan-approval: recorded at \`${entry.path}\` (\`${entry.sourcePath}\`)`);
  const approvalLines = [...approval.map(line), ...acceptanceLines, ...miniLines];
  const approvalText = approvalLines.length === 0 ? "" : `\n## Human approval evidence\n\nTrace verdict: \`${traceVerdict}\` (\`traced\`, \`attribution-only\` or \`untraceable\`; a chat approval is an attribution record, never proof). A gap is a typed absence, not a pass.\n\n${approvalLines.join("\n")}\n`;
  const reportText = reports.length === 0 ? "" : `\n## Critic round reports\n\nOne entry per Critic round of the feature. \`REPORT-NOT-EXPORTED\` means the round's report was never exported into the repository's tracked evidence (it lived outside the tracked tree), and \`UNREADABLE\` that the named file was missing or empty at the close: the report is NOT part of this bundle.\n\n${reports.map(line).join("\n")}\n`;
  // ADR-0096: the gate-definition changes of the feature range, each with the proof that admitted it.
  const gates = manifest.evidence.items.filter((entry) => entry.item === "gate-changes");
  const gateText = gates.length === 0 ? "" : `\n## Gate-definition changes\n\nEvery change of a file that decides how strong a gate is (verify command, calibration, manifest, guard and boundary policy, fitness model, push-approval mode, trust anchors) in this feature's range, with the proof that admitted it. \`GATE-CHANGE-LABELLED\` means at least one proof is not a signature: \`recorded via configure-verify, not signed (human prompt not verified)\` (configure-verify) or \`acknowledged after the fact\` (the PO's acknowledgement). The record lists each one; the Critic reviews the content of each change.\n\n${gates.map(line).join("\n")}\n`;
  // C71 A (W5): the Verify security record of the candidate (the policy-complete v2 envelope and its verdict), carried by digest like the other evidence.
  const securities = manifest.evidence.items.filter((entry) => entry.item.startsWith("security-record"));
  const securityText = securities.length === 0 ? "" : `\n## Security record\n\nThe security scan record the candidate Verify left: the policy-complete v2 envelope, bound to this candidate by its own commit and tree, and the verdict beside it. \`OTHER-CANDIDATE\` means the record on disk named another candidate and \`UNREADABLE\` that it was missing or malformed at the close: it is then NOT part of this bundle. The record states what the scan covered; it is no triage and no approval.\n\n${securities.map(line).join("\n")}\n`;
  return `${approvalText}${reportText}${projectionText}${sbomText}${securityText}${gateText}`;
}
// C22B (CGR-13): printed prose only, from a build input that is NOT a manifest field (the manifest and its keys are hashed by the verifier and the bindings).
// The README digest is recorded in the manifest at build time, so the extra text is bound like the rest of the README.
// C71 A (W16): every commit of the range whose message carries none of the evidence the installed commit-msg hook requires (the `AI-Assisted: true` marker and one `Dispatch:` entry in the final trailer block).
// Listed by short sha and subject, never refused, and never a manifest field: a caller that passes no list (an older close) gets the README it always got.
function unhookedSection(split) {
  const list = Array.isArray(split.unhooked) ? split.unhooked.filter((entry) => entry !== null && typeof entry === "object" && typeof entry.commit === "string" && typeof entry.subject === "string") : [];
  if (list.length === 0) return "";
  const count = Number.isSafeInteger(split.unhookedCount) && split.unhookedCount >= list.length ? split.unhookedCount : list.length;
  const rest = count > list.length ? `\n${count - list.length} more commit(s) are not listed here.\n` : "";
  return `\n## Commits without commit-msg hook evidence\n\n${count} commit(s) of the feature range carry no evidence of the commit-msg hook: the message lacks the \`AI-Assisted: true\` marker or the \`Dispatch:\` entry in its final trailer block, which the installed hook requires. A commit made with \`--no-verify\`, or while the hook was not installed or was off, shows here. Nothing is refused; this is a finding for the reader, oldest first:\n\n${list.map((entry) => `- \`${entry.commit}\` ${entry.subject}`).join("\n")}\n${rest}`;
}
function commitSplitSection(split) {
  if (split === undefined || split === null || typeof split !== "object") return "";
  if (split.status === "counted" && Number.isSafeInteger(split.product) && Number.isSafeInteger(split.evidence) && Number.isSafeInteger(split.total)) {
    return `${unhookedSection(split)}\n## Commits of the feature range\n\nThe feature range holds ${split.product} product commit(s) and ${split.evidence} evidence commit(s) (${split.total} in total). A commit is an evidence commit when every path it touches is an administration or documentation path, a path under the feature's evidence directory or under audit-bundles, or a root evidence record; any other path (source, tests, configuration, an ADR, the spec text) makes it a product commit. The range starts at the first commit that touched the feature's directory (\`${split.rangeSource}\`). The commits themselves are unchanged; this count is printed here only and is not part of the manifest.\n`;
  }
  return "\n## Commits of the feature range\n\nThe commits of the feature range could not be counted at the time this bundle was built; no count is stated.\n";
}
// C71 L (W-T9, closest accepted criterion AC-264): the readable Index. One row per evidence item and proof of the manifest: what it is and who produced it come from the item KIND (a fixed table, never from the record),
// the result and the time from named fields of the copied record (a closed token or a UTC timestamp, never free text), the fingerprint of a proof from its public key. A field that is absent shows `not recorded`.
// Printed prose only (built from the bundle's own copied bytes, bound by the README digest); no manifest field.
const INDEX_NOT_RECORDED = "not recorded"; const INDEX_PHASES = ["design", "implementation", "Verify", "Critic", "acceptance", "push"];
const INDEX_TIME = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,9})?Z$/u; const INDEX_TOKEN = /^[A-Za-z][A-Za-z0-9._-]{0,31}$/u;
const INDEX_KINDS = Object.freeze({
  "approval-trace": ["Human approval trace", "Close (trace of the human approvals)", "acceptance"], "approval-proofs": ["Approval proofs of the trace", "PO (signer)", "acceptance"], "verify-record": ["Verify record", "Verify gate", "Verify"],
  "security-scan": ["Security scan", "Security scan", "Verify"], "security-record": ["Security record", "Security scan", "Verify"], "critic-report": ["Critic round report", "Critic", "Critic"], "critic-released-rounds": ["Released Critic rounds", "Critic", "Critic"],
  "dispatch-projection": ["Dispatch projection", "Close (dispatch records)", "implementation"], sbom: ["Software bill of materials record", "Close (SBOM)", "implementation"], "sbom-document": ["Software bill of materials document", "Close (SBOM)", "implementation"],
  "sbom-override": ["Software bill of materials override", "PO (signer)", "implementation"], "gate-changes": ["Gate-definition changes", "Close (gate changes)", "implementation"],
  "critic-addendum": ["Critic disposition addendum", "Close (Critic addenda)", "Critic"], "verify-latest": ["Push-side Verify result", "Verify gate", "push"], "approval-record": ["Mirrored approval reference", "PO (signer)", "push"],
  "approval-request": ["Raw approval request", "PO (signer)", "acceptance"],
});
const proofPhase = (kind) => (kind === "plan-approval" || kind === "mini-plan-approval" ? "design" : kind === "push" || kind === "release" ? "push" : "acceptance");
const proofFingerprint = (proof) => (exact(proof, PROOF_FIELDS) && typeof proof.publicKey === "string" ? digest(Buffer.from(proof.publicKey, "utf8")).slice(0, 16) : null);
const INDEX_TIME_KEYS = ["finishedAt", "generatedAt", "createdAt", "approvedAt", "startedAt", "recordedAt", "evaluatedAt", "reviewedAt", "signedAt", "writtenAt", "issuedAt", "updatedAt", "verifiedAt", "completedAt", "submittedAt", "timestamp", "at"];
function extractIndexTime(record) {
  if (record === null || typeof record !== "object" || Array.isArray(record)) return INDEX_NOT_RECORDED;
  for (const pool of [record, record.metadata, record.approval, record.submission, record.action]) {
    if (pool !== null && typeof pool === "object" && !Array.isArray(pool)) { const hit = INDEX_TIME_KEYS.map((key) => pool[key]).find((value) => typeof value === "string" && INDEX_TIME.test(value)); if (hit !== undefined) return hit; }
  }
  if (Array.isArray(record.capabilities)) {
    const times = record.capabilities.flatMap((c) => [c?.coverage?.dataAge?.snapshotAt, c?.generatedAt, c?.finishedAt, c?.timestamp]).filter((v) => typeof v === "string" && INDEX_TIME.test(v));
    if (times.length > 0) return times.sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  }
  return INDEX_NOT_RECORDED;
}
function securityV2Result(caps) {
  let pass = 0, fail = 0, findings = 0; for (const c of caps) { const s = typeof c?.status === "string" ? c.status.toUpperCase() : ""; if (s === "PASS") pass += 1; else if (s === "FAIL" || s === "ERROR") fail += 1; if (Array.isArray(c?.findings)) findings += c.findings.length; }
  return fail > 0 ? `fail (${findings} finding(s), ${pass}/${caps.length} pass)` : pass > 0 ? `pass (${pass}/${caps.length} pass, ${findings} finding(s))` : `${caps.length} capability(ies), ${findings} finding(s)`;
}
function indexRecordFacts(base, record) {
  if (record === null || typeof record !== "object" || Array.isArray(record)) return { result: INDEX_NOT_RECORDED, time: INDEX_NOT_RECORDED };
  const token = (value) => (typeof value === "string" && INDEX_TOKEN.test(value) ? value : null);
  const result = Number.isSafeInteger(record.exitCode) ? `exit ${record.exitCode}${base === "security-scan" && Array.isArray(record.findings) ? `, ${record.findings.length} finding(s)` : ""}`
    : typeof record.verdict?.blocking === "boolean" ? (record.verdict.blocking ? "blocking" : "not blocking")
    : token(record.status) ?? token(record.verdict) ?? token(record.outcome) ?? token(record.overall)
    ?? (typeof record.pass === "boolean" ? (record.pass ? "pass" : "fail") : null)
    ?? token(record.decision) ?? token(record.result) ?? token(record.disposition)
    ?? (record.schema === "pipeline.security-evidence.v2" && Array.isArray(record.capabilities) ? securityV2Result(record.capabilities) : null)
    ?? (Array.isArray(record.dispatches) ? `${record.dispatches.length} dispatch(es)` : null)
    ?? (Array.isArray(record.changes) ? `${record.changes.length} change(s)` : null)
    ?? (Array.isArray(record.components) ? `${record.components.length} component(s)` : null)
    ?? (Array.isArray(record.approvals) ? `${record.approvals.length} approval(s)` : null)
    ?? (base === "critic-addendum" && typeof record.criticPacketId === "string" ? "bound" : null) ?? INDEX_NOT_RECORDED;
  return { result, time: extractIndexTime(record) };
}
const CRITIC_MD_VERDICT = /^(?:[-*]\s*)?(?:\*\*)?(?:overall\s+)?verdict(?:\s*[:=]\s*\*\*|\*\*\s*[:=]|[:=])\s*[`*]*(?:([A-Za-z][A-Za-z0-9._-]{0,31}))[`*]*(?:\s*$|\s*[|(—–])/imu;
const CRITIC_MD_TIME = /([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,9})?Z)/u;
function criticReportFacts(output, bundlePath) {
  try {
    const full = join(output, bundlePath); const stat = lstatSync(full);
    if (!stat.isFile() || stat.isSymbolicLink()) return { result: INDEX_NOT_RECORDED, time: INDEX_NOT_RECORDED };
    const text = readFileSync(full, "utf8").slice(0, 65536);
    const verdict = CRITIC_MD_VERDICT.exec(text)?.[1]?.toLowerCase() ?? null; const time = CRITIC_MD_TIME.exec(text)?.[1] ?? null;
    return { result: verdict !== null && INDEX_TOKEN.test(verdict) ? verdict : INDEX_NOT_RECORDED, time: time !== null && INDEX_TIME.test(time) ? time : INDEX_NOT_RECORDED };
  } catch { return { result: INDEX_NOT_RECORDED, time: INDEX_NOT_RECORDED }; }
}
export function readableIndexSection(manifest, output) {
  if (typeof output !== "string") return "";
  const carriedJson = (path) => { try { return parseStrictJson(readFileSync(join(output, path))); } catch { return null; } };
  const rows = [];
  for (const entry of manifest.evidence?.items ?? []) {
    const base = entry.item.split(":")[0]; const suffix = entry.item.includes(":") ? entry.item.slice(entry.item.indexOf(":") + 1) : null; const kind = INDEX_KINDS[base]; if (kind === undefined) continue;
    const suffixed = base === "approval-proofs" && suffix !== null ? `Signed approval proof (${suffix})` : suffix === "verdict" ? "Security verdict" : kind[0];
    const phase = base === "approval-proofs" && suffix !== null ? proofPhase(suffix) : kind[2];
    if (entry.status === "gap") { rows.push({ phase, what: suffixed, who: INDEX_NOT_RECORDED, result: `gap (${entry.code})`, time: INDEX_NOT_RECORDED, fingerprint: INDEX_NOT_RECORDED, item: entry.item }); continue; }
    const record = carriedJson(entry.bundlePath); const facts = base === "critic-report" && record === null ? criticReportFacts(output, entry.bundlePath) : indexRecordFacts(base, record); const fingerprint = proofFingerprint(record);
    rows.push({ phase, what: suffixed, who: kind[1], result: `${facts.result}${entry.code ? ` (${entry.code})` : ""}`, time: facts.time, fingerprint: base === "approval-proofs" && suffix !== null ? fingerprint ?? INDEX_NOT_RECORDED : "-", item: entry.item });
  }
  for (const entry of manifest.proofs ?? []) {
    const proof = carriedJson(entry.path);
    rows.push({ phase: proofPhase(entry.kind), what: `Signed approval proof (${entry.kind})`, who: "PO (signer)", result: proof === null ? INDEX_NOT_RECORDED : proofSignatureHolds(proof) ? "signature holds" : "signature does not hold", time: extractIndexTime(proof), fingerprint: proofFingerprint(proof) ?? INDEX_NOT_RECORDED, item: entry.path });
  }
  for (const entry of manifest.artifacts ?? []) {
    if (!/(?:^|\/)mini-plan-approval-[a-f0-9]{64}\.json$/u.test(entry.sourcePath ?? "")) continue;
    const rec = carriedJson(entry.path); if (rec?.schema !== "pipeline.mini-plan-approval-record.v1") continue;
    const by = typeof rec.approval?.approvedBy === "string" ? rec.approval.approvedBy : "";
    rows.push({ phase: "design", what: "Mini plan approval record", who: by.startsWith("verified:") ? "PO (signer)" : "PO", result: by.startsWith("verified:") ? "verified" : rec.approval?.approvedAt ? "approved" : INDEX_NOT_RECORDED, time: extractIndexTime(rec), fingerprint: "-", item: entry.sourcePath });
  }
  if (rows.length === 0) return "";
  const timeKey = (row) => (INDEX_TIME.test(row.time) ? row.time : "￿");
  const sorted = rows.map((row, order) => ({ row, order })).sort((a, b) => INDEX_PHASES.indexOf(a.row.phase) - INDEX_PHASES.indexOf(b.row.phase) || (timeKey(a.row) < timeKey(b.row) ? -1 : timeKey(a.row) > timeKey(b.row) ? 1 : 0) || a.order - b.order).map(({ row }) => row);
  return `\n## Index\n\nOne row per evidence item and signed proof of this bundle, in phase order (design, implementation, Verify, Critic, acceptance, push), then by time. What an item is and who produced it follow from its kind; the result and the time are read from the carried record, never from free text, and a field the record lacks shows \`${INDEX_NOT_RECORDED}\`. The key fingerprint is the first 16 hex characters of the SHA-256 of the proof's public key. A gap row names the typed code of the absence. This index is a reading aid; the manifest and the digests above are what is verified.\n\n| What it is | Produced by | Result | Time | Key fingerprint | Item |\n| --- | --- | --- | --- | --- | --- |\n${sorted.map((row) => `| ${row.what} | ${row.who} | ${row.result} | ${row.time} | ${row.fingerprint} | \`${row.item}\` |`).join("\n")}\n`;
}
// C75 AD (Claude 070_15 V3, closest accepted criterion AC-264): the Test-first table, one row per dispatch of the carried dispatch projection: RED evidence yes or no, the digest the projection carries for the RED file and, for `no`, the reason
// the dispatch record gives. The reason is read from the raw record the build staged in the git-ignored local-raw/ (the projection keeps no notes) and is a CLOSED token, never the note's text: a declared `no-RED reason: <words>` (cut to letters, digits and a few
// separators, refused when it holds a host path) or the record's own `testFirstBriefed: no`. A `no` without either says `no RED and no reason recorded` and is a named open item (a report-only finding on the build receipt and in the README, never a gate).
// Printed prose only, built from bytes the bundle already holds; no manifest field. A bundle without a projection, or with no dispatch in it, gets no section.
const TEST_FIRST_NO_REASON = "no RED and no reason recorded"; const NO_RED_REASON = /\bno[- ]RED(?: reason)?\s*:\s*([^\n]{1,200})/u; const TASK_ID = /^[A-Za-z0-9._-]+$/u;
function testFirstReason(output, taskId) {
  let record; try { record = parseStrictJson(readFileSync(join(output, "local-raw", `dispatch-record-${taskId}.json`))); } catch { return null; }
  const texts = [...(Array.isArray(record?.log) ? record.log.map((entry) => entry?.note) : []), record?.report?.text].filter((text) => typeof text === "string");
  for (const text of texts) {
    const declared = NO_RED_REASON.exec(text)?.[1]; if (declared === undefined) continue;
    try { denyPrivateAbsolutePaths({ reason: declared }, "reason"); } catch { continue; }
    const token = declared.split(/\.(?:\s|$)/u)[0].replace(/[^A-Za-z0-9 ,;_()-]/gu, " ").replace(/\s+/gu, " ").trim().slice(0, 80);
    if (token !== "") return token;
  }
  return texts.some((text) => /\btestFirstBriefed: no\b/u.test(text)) ? "not briefed test-first" : null;
}
function testFirstRowsOf(manifest, output) {
  if (typeof output !== "string") return null;
  const item = manifest.evidence?.items?.find((entry) => entry.item === "dispatch-projection" && entry.status === "carried" && typeof entry.bundlePath === "string"); if (item === undefined) return null;
  let projection; try { projection = parseStrictJson(readFileSync(join(output, item.bundlePath))); } catch { return null; }
  const rows = (Array.isArray(projection?.dispatches) ? projection.dispatches : []).filter((entry) => typeof entry?.taskId === "string" && TASK_ID.test(entry.taskId)).map((entry) => {
    const red = entry.redEvidenceSource; if (red !== null && red !== undefined && sourceRefShape(red)) return { taskId: entry.taskId, red: true, digest: red.sha256, reason: "-", open: false };
    const reason = testFirstReason(output, entry.taskId); return { taskId: entry.taskId, red: false, digest: "-", reason: reason ?? TEST_FIRST_NO_REASON, open: reason === null };
  });
  return rows.length === 0 ? null : rows;
}
const testFirstOpenIds = (rows) => (rows ?? []).filter((row) => row.open).map((row) => row.taskId);
function testFirstSection(manifest, output) {
  const rows = testFirstRowsOf(manifest, output); if (rows === null) return "";
  const open = testFirstOpenIds(rows);
  return `\n## Test-first\n\nOne row per dispatch of the dispatch projection: whether a RED evidence file was recorded for it (test-first), the digest the projection carries for that file, and for a dispatch without one the reason its record gives. The RED files themselves are in the git-ignored \`local-raw/\` of the local checkout. A dispatch without RED and without a recorded reason is an open item (a finding for the reader, nothing is refused).\n\n| Dispatch | RED evidence | RED digest | Reason |\n| --- | --- | --- | --- |\n${rows.map((row) => `| ${row.taskId} | ${row.red ? "yes" : "no"} | ${row.digest} | ${row.reason} |`).join("\n")}\n${open.length === 0 ? "" : `\nOpen item TEST-FIRST-NO-REASON: ${open.join(", ")}\n`}`;
}
/** The open items the build receipt names (report-only): one line when a dispatch has no RED and no recorded reason. */
const testFirstOpenItems = (manifest, output) => { const ids = testFirstOpenIds(testFirstRowsOf(manifest, output)); return ids.length === 0 ? [] : [`TEST-FIRST-NO-REASON ${ids.join(", ")}: ${TEST_FIRST_NO_REASON} (report-only, never a gate); repair: record a no-RED reason in the dispatch record, or attach its RED evidence`]; };
function auditorSummarySection(manifest, commitSplit) {
  if (!Object.hasOwn(manifest, "evidence") && !Object.hasOwn(manifest, "proofs") && !Object.hasOwn(manifest, "evidenceIndex")) return "";
  const items = Array.isArray(manifest.evidence?.items) ? manifest.evidence.items : [];
  const carried = items.filter((i) => i.status === "carried").map((i) => i.item);
  const gaps = items.filter((i) => i.status !== "carried").map((i) => `${i.item} (${i.status})`);
  const proofs = Array.isArray(manifest.proofs) ? manifest.proofs.map((e) => e.kind) : [];
  const hasMiniRecord = (manifest.artifacts ?? []).some((e) => /(?:^|\/)mini-plan-approval-[a-f0-9]{64}\.json$/u.test(e.sourcePath ?? ""));
  const idx = Object.hasOwn(manifest, "evidenceIndex") && Array.isArray(manifest.evidenceIndex?.entries)
    ? INDEX_GROUPS.map((g) => `${g}: ${manifest.evidenceIndex.entries.filter((e) => e.group === g).length}`).join(", ") : "none";
  const prodCount = Number.isSafeInteger(commitSplit?.product) ? commitSplit.product : Number.isInteger(commitSplit?.productCount) ? commitSplit.productCount : null;
  const evCount = Number.isSafeInteger(commitSplit?.evidence) ? commitSplit.evidence : Number.isInteger(commitSplit?.pipelineCount) ? commitSplit.pipelineCount : null;
  const split = prodCount !== null && evCount !== null ? `${prodCount} product commit(s), ${evCount} pipeline/evidence commit(s)`
    : commitSplit?.status === "unavailable" ? "unavailable" : "not attached";
  const proofSummary = proofs.length > 0 ? proofs.join(", ") : hasMiniRecord ? "mini-plan-approval record carried (check proofs/follow-up.json)" : "none in base bundle (check proofs/follow-up.json)";
  return `\n## Auditor executive summary\n\n- **Bundle ID:** \`${manifest.bundleId}\`\n- **Candidate commit:** \`${manifest.candidate.commit}\`\n- **Copied artifacts:** ${manifest.artifacts.length} file(s)\n- **Carried evidence items:** ${carried.length > 0 ? carried.join(", ") : "none"}\n- **Open evidence gaps:** ${gaps.length > 0 ? gaps.join(", ") : "none"}\n- **Signed approval proofs:** ${proofSummary}\n- **Tracked evidence index:** ${idx}\n- **Commit split:** ${split}\n`;
}
function auditorReadme(manifest, commitSplit, outputPath = `audit-bundles/${manifest.bundleId}`, output, extraReadmeSection = "") {
  // C66-CM F18: the real stamped path the bundle was built at, not only the bundle id.
  const where = String(outputPath).replace(/\/+$/u, "");
  const artifactLines = manifest.artifacts.map((artifact) => `- \`${artifact.path}\` (source: \`${artifact.sourcePath}\`, SHA-256: \`${artifact.sha256}\`)`).join("\n");
  return `# Audit bundle: ${manifest.bundleId}

This directory is a candidate-bound audit bundle. It contains the copied artifacts listed below and a manifest binding them to the candidate identifiers.

## Candidate

- Commit: \`${manifest.candidate.commit}\`
- Tree: \`${manifest.candidate.tree}\`
- Bundle directory: \`${where}/\`
${auditorSummarySection(manifest, commitSplit)}
## Artifacts

${artifactLines}
${evidenceSection(manifest)}${proofsSection(manifest)}${readableIndexSection(manifest, output)}${testFirstSection(manifest, output)}${evidenceIndexSection(manifest)}${commitSplitSection(commitSplit)}${typeof extraReadmeSection === "string" ? extraReadmeSection : ""}
## Offline verification

Prerequisites: Node.js and a copy of the repository containing \`plugins/pipeline-core/scripts/audit-bundle.mjs\`; no network, provider, key, or deployment access is required.

From that repository checkout, with this bundle copied to \`${where}\`:

\`node plugins/pipeline-core/scripts/audit-bundle.mjs verify --bundle ./${where}\`

The command exits 0 only for \`verified\` and nonzero for \`invalid\` or a command error. A verified result means the manifest shape, listed artifact bytes, and this README's recorded digest were internally consistent at verification time. An invalid result includes findings naming the failed check.

## Assurance limits

This bundle is not a claim that requirements are satisfied, that a review or PO approval occurred, that deployment or a push happened, or that the candidate is suitable for release. The unsigned manifest and its hashes are not independently trusted: an actor who can replace both an artifact and the manifest can preserve internal consistency. A separate optional signature, when present and independently verified through its provider, adds cryptographic binding only; signatures are not implied by this bundle. Supporting reports and state files are evidence supplied by the producer, not intrinsically tamper-proof proof.

\`verified\` means consistent, not complete. The verifier checks only what its manifest names, so an approval or gate that the manifest does not list is not shown to be absent, out of scope or skipped. Push approvals, release approvals and the final Verify and Security records reach a bundle only through the follow-up lists under \`proofs/\`, which are written after the bundle: the close adds the final Verify and Security records at its end, and a push or release approval adds its proofs. A close that no push or release approval follows carries no such approval. A signed human-guard override that kept its verified public proof is carried under \`proofs/\` like a plan or push approval. When the close that built this bundle found a chat-mode plan approval or a human-guard override without such a proof, it names each as a typed gap item (\`CHAT-ATTRIBUTION-ONLY\`, or \`PROOF-NOT-RETAINED-IN-CAPABILITY\` for an override capability that keeps no proof); only the name of the absence is carried, never the private record. A bundle built another way names none of them, so the lack of such an item does not show that no such approval or override exists. A model exception and the onboarding consent are neither carried nor named.

The bundle states no independence of its own for any Critic round. Whether a round ran in a fresh context, without inherited history, is what the \`receipt.json\` exported beside that round's report records (\`freshContext\`, \`historyInherited\`, \`independence\`): a round recorded as \`caller-authored-fallback\` (freshContext false, historyInherited true) was authored by the calling agent and is not an independent review, and the report next to it must be read that way.
`;
}
function rootPath(root, path, code) { if (typeof path !== "string" || path.length === 0 || isAbsolute(path) || path.includes("\\")) fail(code); const target = resolve(root, path); const check = relative(root, target); if (check === "" || check === ".." || check.startsWith(`..${sep}`) || isAbsolute(check)) fail(code); return target; }
const ACK_CLASSES = new Set(["none", "partial", "accepted"]); const TERMINAL_DISPOSITIONS = new Set(["pending", "delivered", "retryable-failure", "quarantined"]);
const RECEIPT_KEYS = ["destinationProfile", "policyRevision", "projectionDigest", "batchId", "eventCount", "attempt", "acknowledgementClass", "terminalDisposition", "cursor", "lag"];
const EXPORT_METADATA_VARIANTS = [["profileDigest"], ["receipt"], ["profileDigest", "receipt"]];
function hasExportMetadata(value) { return value !== null && typeof value === "object" && !Array.isArray(value) && Object.hasOwn(value, "exportMetadata"); }
// E-AC-20: export metadata is informational only -- a profile digest plus the delivery receipt's
// own already-public-safe fields (never `mappings`/`outbox`/`acknowledgement`, which carry live or
// authority-adjacent content) -- and is never consulted by the signature/digest-chain/verification
// logic below, so a bundle with wrong/mismatched export metadata still builds and verifies.
function receiptShape(receipt) { return exact(receipt, RECEIPT_KEYS) && KEY_ID.test(receipt.destinationProfile) && SHA.test(receipt.policyRevision) && SHA.test(receipt.projectionDigest) && KEY_ID.test(receipt.batchId) && Number.isSafeInteger(receipt.eventCount) && receipt.eventCount >= 0 && Number.isSafeInteger(receipt.attempt) && receipt.attempt >= 1 && ACK_CLASSES.has(receipt.acknowledgementClass) && TERMINAL_DISPOSITIONS.has(receipt.terminalDisposition) && Number.isSafeInteger(receipt.cursor) && receipt.cursor >= 0 && Number.isSafeInteger(receipt.lag) && receipt.lag >= 0; }
function exportMetadataShape(value) { return EXPORT_METADATA_VARIANTS.some((keys) => exact(value, keys)) && (!Object.hasOwn(value, "profileDigest") || SHA.test(value.profileDigest)) && (!Object.hasOwn(value, "receipt") || receiptShape(value.receipt)); }
function sanitizeExportEvidence(exportEvidence) {
  if (exportEvidence === undefined) return undefined;
  if (exportEvidence === null || typeof exportEvidence !== "object" || Array.isArray(exportEvidence)) fail("AB-EXPORT-METADATA");
  const hasProfile = Object.hasOwn(exportEvidence, "profile"); const hasReceipt = Object.hasOwn(exportEvidence, "receipt");
  const keys = [...(hasProfile ? ["profile"] : []), ...(hasReceipt ? ["receipt"] : [])];
  if (keys.length === 0 || !exact(exportEvidence, keys)) fail("AB-EXPORT-METADATA");
  if (hasProfile && (exportEvidence.profile === null || typeof exportEvidence.profile !== "object" || Array.isArray(exportEvidence.profile))) fail("AB-EXPORT-METADATA");
  if (hasReceipt && !receiptShape(exportEvidence.receipt)) fail("AB-EXPORT-RECEIPT");
  return Object.freeze({ ...(hasProfile ? { profileDigest: canonicalSha256(exportEvidence.profile) } : {}), ...(hasReceipt ? { receipt: Object.freeze({ ...exportEvidence.receipt }) } : {}) });
}
// Q3: the optional top-level keys a plan or manifest may carry, each validated when present. The absent case keeps the
// exact key list it always had, so old bundles and plans stay byte-identical and verifiable.
const OPTIONAL_KEYS = ["exportMetadata", "evidence", "proofs", "evidenceIndex"];
// C21E: the index an auditor needs lived in private storage or in a hand-written scratch file, so it never reached the push. The bundle now lists the feature's
// tracked evidence from the candidate's own Git tree: path and Git blob only, nothing that the same commit does not already publish.
const EVIDENCE_INDEX_SCHEMA = "pipeline.audit-bundle-evidence-index.v1"; const EVIDENCE_INDEX_MAX = 2048;
const INDEX_PATH = /^[A-Za-z0-9._@+-]+(?:\/[A-Za-z0-9._@+-]+)*$/u; const INDEX_LINE = /^[0-9]{6} blob ([a-f0-9]{40}|[a-f0-9]{64})\t(.+)$/u;
const INDEX_GROUPS = ["critic-reviews", "dispatch-records", "verify-records", "other"];
const indexGroup = (path) => (/(?:^|\/)(?:critic|design-review)/u.test(path) ? "critic-reviews" : /dispatch/u.test(path) ? "dispatch-records" : /verify/u.test(path) ? "verify-records" : "other");
/** The index of one `git ls-tree -r` output, or null when it lists nothing. A path Git had to quote is counted as omitted, never guessed. */
export function evidenceIndexFromLsTree(text) {
  const entries = []; let omitted = 0;
  for (const line of String(text ?? "").split("\n").filter((value) => value !== "")) {
    const match = INDEX_LINE.exec(line);
    if (match === null || !INDEX_PATH.test(match[2]) || entries.length >= EVIDENCE_INDEX_MAX) { omitted += 1; continue; }
    entries.push({ path: match[2], blob: match[1], group: indexGroup(match[2]) });
  }
  return entries.length === 0 && omitted === 0 ? null : { schema: EVIDENCE_INDEX_SCHEMA, source: "git-ls-tree", entries, omitted };
}
function evidenceIndexShape(value) {
  return exact(value, ["schema", "source", "entries", "omitted"]) && value.schema === EVIDENCE_INDEX_SCHEMA && value.source === "git-ls-tree" && Number.isSafeInteger(value.omitted) && value.omitted >= 0
    && Array.isArray(value.entries) && value.entries.length <= EVIDENCE_INDEX_MAX && value.entries.every((entry) => exact(entry, ["path", "blob", "group"]) && INDEX_PATH.test(entry.path) && OID.test(entry.blob) && INDEX_GROUPS.includes(entry.group));
}
function evidenceIndexSection(manifest) {
  if (!Object.hasOwn(manifest, "evidenceIndex")) return "";
  const { entries, omitted } = manifest.evidenceIndex;
  const groups = INDEX_GROUPS.map((group) => [group, entries.filter((entry) => entry.group === group)]).filter(([, listed]) => listed.length > 0)
    .map(([group, listed]) => `### ${group}\n\n${listed.map((entry) => `- \`${entry.path}\` (Git blob: \`${entry.blob}\`)`).join("\n")}\n`).join("\n");
  return `\n## Evidence index\n\nGit-tracked files only under \`specs/<feature>/\` (including \`specs/<feature>/evidence/\`) from the candidate tree; carried Close-Verify, Security, and Critic evidence is listed in the bundle's \`## Index\` above (e.g. \`evidence/verify-record.json\`). Each listed file stays in the repository and is bound by its Git blob, so \`git cat-file -p <blob>\` in a clone shows the exact bytes.${omitted > 0 ? ` ${omitted} tracked path(s) could not be listed and were omitted.` : ""}\n\n${groups}`;
}
// P3 (C20D-P3-ONE-SHOT-CLOSE): the signed approval proof envelopes that authorized the feature live in the private approval store, outside the
// repository. The bundle copies the PUBLIC proof objects (schema, signed digest, key reference, public key, signature; never a private key) into
// proofs/ and binds each by file digest and by the signed intent digest; the offline verifier re-checks the bytes, the intent and the Ed25519 signature.
const PROOF_FIELDS = ["schema", "intentSha256", "keyReference", "publicKey", "signatureBase64"]; const PROOF_KIND = /^[a-z-]{1,40}$/u; const PROOF_PATH = /^proofs\/[0-9]{3}-[a-z-]{1,40}\.json$/u;
function proofSignatureHolds(proof) {
  try { return cryptoVerify(null, Buffer.from(proof.intentSha256, "utf8"), proof.publicKey, Buffer.from(proof.signatureBase64, "base64")) === true; } catch { return false; }
}
function proofObjectValid(proof) {
  return exact(proof, PROOF_FIELDS) && proof.schema === PROOF_SCHEMA && SHA.test(proof.intentSha256) && typeof proof.keyReference === "string" && proof.keyReference.length > 0 && proof.keyReference.length <= 128
    && typeof proof.publicKey === "string" && proof.publicKey.includes("PUBLIC KEY") && !/PRIVATE KEY/u.test(JSON.stringify(proof)) && typeof proof.signatureBase64 === "string" && /^[A-Za-z0-9+/=]{16,4096}$/u.test(proof.signatureBase64) && proofSignatureHolds(proof);
}
/** True when `proof` is a public proof object whose Ed25519 signature verifies over its own signed intent digest (what the bundle can carry). */
export function isCarriableProof(proof) { return proofObjectValid(proof); }
const proofBytes = (proof) => Buffer.from(`${canonicalizeJson(proof)}\n`, "utf8");
function planProofs(proofs) {
  if (!Array.isArray(proofs) || proofs.length === 0 || proofs.length > 16) fail("AB-PROOF-INVALID", "Proofs must be one to sixteen { kind, proof } entries.");
  return proofs.map((entry, index) => {
    if (!exact(entry, ["kind", "proof"]) || !PROOF_KIND.test(entry.kind) || !proofObjectValid(entry.proof)) fail("AB-PROOF-INVALID", "A signed proof envelope is not a verifiable public proof object.");
    return Object.freeze({ kind: entry.kind, bundlePath: `proofs/${String(index + 1).padStart(3, "0")}-${entry.kind}.json`, sha256: digest(proofBytes(entry.proof)), intentSha256: entry.proof.intentSha256, proof: Object.freeze({ ...entry.proof }) });
  });
}
function proofsPlanShape(proofs) { return Array.isArray(proofs) && proofs.length > 0 && proofs.length <= 16 && proofs.every((entry) => exact(entry, ["kind", "bundlePath", "sha256", "intentSha256", "proof"]) && PROOF_KIND.test(entry.kind) && PROOF_PATH.test(entry.bundlePath) && SHA.test(entry.sha256) && proofObjectValid(entry.proof) && entry.proof.intentSha256 === entry.intentSha256 && digest(proofBytes(entry.proof)) === entry.sha256); }
const proofsManifest = (proofs) => proofs.map((entry) => ({ kind: entry.kind, path: entry.bundlePath, sha256: entry.sha256, intentSha256: entry.intentSha256 }));
function proofsManifestShape(proofs) { return Array.isArray(proofs) && proofs.length > 0 && proofs.length <= 16 && proofs.every((entry) => exact(entry, ["kind", "path", "sha256", "intentSha256"]) && PROOF_KIND.test(entry.kind) && PROOF_PATH.test(entry.path) && SHA.test(entry.sha256) && SHA.test(entry.intentSha256)); }
function proofsSection(manifest) {
  if (!Object.hasOwn(manifest, "proofs")) return "";
  return `\n## Signed approval proofs\n\nThe detached, public proof objects of the human approvals that authorized this candidate (no private key is ever copied). Each is bound by file digest and by the signed intent digest, and the offline verification re-checks both and the Ed25519 signature:\n\n${manifest.proofs.map((entry) => `- ${entry.kind}: \`${entry.path}\` (SHA-256: \`${entry.sha256}\`, signed intent: \`${entry.intentSha256}\`)`).join("\n")}\n`;
}
function proofFindings(root, entries) {
  const findings = [];
  for (const entry of entries) {
    let bytes; try { bytes = readFileSync(join(root, entry.path)); } catch { findings.push(`AB-MISSING ${entry.path}`); continue; }
    if (digest(bytes) !== entry.sha256) { findings.push(`AB-DIGEST ${entry.path}`); continue; }
    const proof = jsonOrNull(bytes);
    if (!exact(proof, PROOF_FIELDS) || proof.schema !== PROOF_SCHEMA || !SHA.test(proof.intentSha256 ?? "")) { findings.push(`AB-PROOF-INVALID ${entry.path}`); continue; }
    if (proof.intentSha256 !== entry.intentSha256) findings.push(`AB-PROOF-INTENT ${entry.path}`);
    if (!proofSignatureHolds(proof)) findings.push(`AB-PROOF-SIGNATURE ${entry.path}`);
  }
  return findings;
}
// C20E-AP (AC-108): the push approval signs the commit that CARRIES the bundle and the release approval comes later still, so their public proofs reach
// the bundle in ONE follow-up: new files under proofs/ plus this list. manifest.json and README.md are never rewritten (the bundle is create-only), so the
// manifest-level verification above is unchanged; the list binds the follow-up to the bundle's candidate and to the approved commit, and the verifier
// re-checks every listed file by bytes, signed intent and Ed25519 signature. A chat-mode approval is an attribution record (kind, mode, time), never a proof.
export const AUDIT_BUNDLE_FOLLOWUP_PATH = "proofs/follow-up.json"; export const AUDIT_BUNDLE_FOLLOWUP_SCHEMA = "pipeline.audit-bundle-followup.v1";
export const auditBundleProofBytes = (proof) => proofBytes(proof);
const FOLLOWUP_KEYS = ["schema", "candidate", "approvedCommit", "proofs", "attributions"]; const ATTRIBUTION_MODE = /^[a-z-]{1,64}$/u;
export const followUpAttributionShape = (entry) => exact(entry, ["kind", "mode", "approvedAt"]) && PROOF_KIND.test(entry.kind) && ATTRIBUTION_MODE.test(entry.mode) && (entry.approvedAt === null || (typeof entry.approvedAt === "string" && entry.approvedAt.length <= 40));
// PO tile 2026-11-10: a bundle can have one list per approved commit (`follow-up.json`, then `follow-up-NNN.json`), and a list can carry the final Verify and Security records.
export const AUDIT_BUNDLE_FOLLOWUP_NUMBERED = /^follow-up-[0-9]{3}\.json$/u;
function followUpListNames(root) {
  let names; try { names = readdirSync(join(root, "proofs")); } catch { return ["follow-up.json"]; }
  return ["follow-up.json", ...names.filter((name) => AUDIT_BUNDLE_FOLLOWUP_NUMBERED.test(name)).sort()];
}
function followUpFindings(root, manifest) {
  const findings = []; const taken = new Set((manifest.proofs ?? []).map((entry) => entry?.path));
  for (const name of followUpListNames(root)) {
    let bytes; try { bytes = readFileSync(join(root, "proofs", name)); } catch (error) { if (error?.code !== "ENOENT") findings.push("AB-FOLLOWUP"); continue; }
    const list = jsonOrNull(bytes);
    const fresh = (path) => { if (taken.has(path)) return false; taken.add(path); return true; };
    const proofsOk = Array.isArray(list?.proofs) && list.proofs.length <= 16 && list.proofs.every((entry) => exact(entry, ["kind", "path", "sha256", "intentSha256"]) && PROOF_KIND.test(entry.kind) && PROOF_PATH.test(entry.path) && SHA.test(entry.sha256) && SHA.test(entry.intentSha256) && fresh(entry.path));
    const attributionsOk = Array.isArray(list?.attributions) && list.attributions.length <= 8 && list.attributions.every(followUpAttributionShape);
    const evidence = Object.hasOwn(list ?? {}, "evidence") ? list.evidence : [];
    const evidenceOk = Array.isArray(evidence) && evidence.length <= 8 && evidence.every((entry) => exact(entry, ["kind", "path", "sha256"]) && PROOF_KIND.test(entry.kind) && PROOF_PATH.test(entry.path) && SHA.test(entry.sha256) && fresh(entry.path));
    if (!exact(list, Object.hasOwn(list ?? {}, "evidence") ? [...FOLLOWUP_KEYS, "evidence"] : FOLLOWUP_KEYS) || list.schema !== AUDIT_BUNDLE_FOLLOWUP_SCHEMA || !sameCandidate(list.candidate, manifest.candidate ?? {}) || !OID.test(list.approvedCommit) || !proofsOk || !attributionsOk || !evidenceOk || list.proofs.length + list.attributions.length + evidence.length === 0) { findings.push("AB-FOLLOWUP"); continue; }
    findings.push(...proofFindings(root, list.proofs));
    for (const entry of evidence) {
      let record; try { record = readFileSync(join(root, entry.path)); } catch { findings.push(`AB-MISSING ${entry.path}`); continue; }
      if (digest(record) !== entry.sha256) findings.push(`AB-DIGEST ${entry.path}`);
    }
  }
  return findings;
}
function optionalKeys(value) { return value !== null && typeof value === "object" && !Array.isArray(value) ? OPTIONAL_KEYS.filter((key) => Object.hasOwn(value, key)) : []; }
const EVIDENCE_ITEMS = new Set(["approval-trace", "approval-proofs", "verify-record", "security-scan", "security-record", "critic-report", "dispatch-projection", "sbom", "sbom-document", "sbom-override", "gate-changes", "critic-released-rounds", "critic-addendum", "verify-latest", "approval-record", "approval-request"]);
const EVIDENCE_CLASSES = Object.freeze({ trace: "approval-trace", proof: "approval-proof", verify: "verify-record", security: "security-scan", securityRecord: "security-record", securityVerdict: "security-verdict", critic: "critic-report", dispatch: "dispatch-projection", sbom: "sbom-record", sbomDocument: "sbom-document", sbomOverride: "sbom-override", gateChanges: "gate-changes", releasedRounds: "critic-released-rounds", addendum: "critic-addendum", verifyLatest: "verify-latest", approvalRecord: "approval-record", approvalRequest: "approval-request" });
// C72b C1 (B28): the raw requests the PO signed: the design approval request and the push request, each at its one fixed scratch name.
const APPROVAL_REQUEST_PATHS = Object.freeze({ design: /^scratch\/(?:design-approval-request|mini-plan-approval-request)-[a-f0-9]{64}\.json$/u, push: /^scratch\/critical-push-request-[a-f0-9]{8,64}\.json$/u });
// ADR-0096: the close's list of every gate-definition change of the feature range with the proof that admitted it (lib/gate-definition-changes.mjs).
const GATE_CHANGES_SCHEMA = "pipeline.gate-definition-changes.v1";
const GATE_PROOF_KINDS = new Set(["first-appearance", "trust-anchor-bootstrap", "materialization", "design-approval", "configure-verify", "verify-replacement", "human-guard-override", "po-acknowledgement"]);
function gateChangesRecordHolds(record) {
  return record !== null && typeof record === "object" && record.schema === GATE_CHANGES_SCHEMA && record.status === "proven" && Array.isArray(record.changes) && Array.isArray(record.unproven) && record.unproven.length === 0
    && record.changes.every((change) => change !== null && typeof change === "object" && OID.test(change.commit ?? "") && typeof change.path === "string" && /^[AMD]$/u.test(change.change ?? "")
      && change.proof !== null && typeof change.proof === "object" && GATE_PROOF_KINDS.has(change.proof.kind));
}
/** The item code of a carried gate-change list: null when every proof is a signature or a structural fact, GATE-CHANGE-LABELLED when one carries a label. */
const gateChangesCode = (record) => (record.changes.some((change) => typeof change.proof.label === "string" && change.proof.label !== "") ? "GATE-CHANGE-LABELLED" : null);
// C28: the projection the close writes (lib/durable-evidence.mjs `projectCloseDispatches`). The verifier re-checks it offline: every carried text hashes to the digest it names, nothing is a gap with a text,
// and no absolute host path or private key is anywhere in the file, so a producer that skipped the redaction is found even when the artifact digest is consistent with the manifest.
// C28e (Codex test run, PO 2026-11-13): a close now writes `digest-only` (no text, the source digest only); bundles with carried or redacted texts still verify.
const DISPATCH_PROJECTION_SCHEMA = "pipeline.close-dispatch-projection.v1"; const BRIEFING_STATUSES = new Set(["carried", "redacted", "gap", "digest-only"]);
export const LOCAL_RAW_DISPATCH_SCHEMA = "pipeline.audit-bundle-local-raw.v1";
const LOCAL_RAW_DIR = "local-raw";
function sourceRefShape(ref) {
  return ref === null || (exact(ref, ["path", "sha256"]) && typeof ref.path === "string" && !isAbsolute(ref.path) && !ref.path.includes("\\") && SHA.test(ref.sha256));
}
function dispatchProjectionHolds(bytes) {
  const value = jsonOrNull(bytes);
  if (value === null || typeof value !== "object" || value.schema !== DISPATCH_PROJECTION_SCHEMA || !Array.isArray(value.dispatches) || !Array.isArray(value.gaps)) return false;
  try { denyPrivateAbsolutePaths(value, "projection"); } catch { return false; }
  if (/PRIVATE KEY/u.test(bytes.toString("utf8"))) return false;
  return value.dispatches.every((entry) => entry !== null && typeof entry === "object" && typeof entry.taskId === "string" && entry.record !== null && typeof entry.record === "object" && entry.briefing !== null && typeof entry.briefing === "object"
    && (entry.recordSource === undefined || sourceRefShape(entry.recordSource))
    && (entry.redEvidenceSource === undefined || sourceRefShape(entry.redEvidenceSource))
    && BRIEFING_STATUSES.has(entry.briefing.status) && (entry.briefing.status === "gap" ? entry.briefing.text === null && entry.briefing.textSha256 === null
      : entry.briefing.status === "digest-only" ? entry.briefing.text === null && entry.briefing.textSha256 === null && /^[a-f0-9]{64}$/u.test(entry.briefing.sourceSha256 ?? "")
        : typeof entry.briefing.text === "string" && entry.briefing.textSha256 === digest(Buffer.from(entry.briefing.text, "utf8"))));
}

async function copyLocalRawDispatchEvidence(root, output, plan) {
  const projItem = plan.evidence?.items?.find((entry) => entry.item === "dispatch-projection" && entry.status === "carried");
  const projArtifact = projItem ? plan.artifacts.find((entry) => entry.bundlePath === projItem.bundlePath) : null;
  if (!projArtifact) return;
  const projection = jsonOrNull(await readFile(rootPath(root, projArtifact.sourcePath, "AB-SOURCE")));
  if (!projection || !Array.isArray(projection.dispatches)) return;
  const staged = [];
  for (const entry of projection.dispatches) {
    if (!/^[A-Za-z0-9._-]+$/u.test(entry.taskId ?? "")) continue;
    for (const [kind, ref, localName] of [
      ["dispatch-record", entry.recordSource ?? null, `dispatch-record-${entry.taskId}.json`],
      ["red-evidence", entry.redEvidenceSource ?? null, `${entry.taskId}-red-evidence.txt`],
    ]) {
      if (!ref || !sourceRefShape(ref)) continue;
      let source; try { source = rootPath(root, ref.path, "AB-SOURCE"); } catch { continue; }
      let bytes;
      try {
        const info = lstatSync(source);
        if (!info.isFile() || info.isSymbolicLink()) continue;
        bytes = await readFile(source);
      } catch (error) { if (error?.code === "ENOENT") continue; throw error; }
      if (digest(bytes) !== ref.sha256) fail("AB-SOURCE-DIGEST", `Raw ${kind} at ${ref.path} drifted from dispatch-projection digest.`);
      staged.push({ taskId: entry.taskId, kind, sourcePath: ref.path, path: `${LOCAL_RAW_DIR}/${localName}`, sha256: ref.sha256, bytes });
    }
  }
  if (staged.length === 0) return;
  const rawDir = join(output, LOCAL_RAW_DIR);
  await mkdir(rawDir, { recursive: false });
  await writeFile(join(rawDir, ".gitignore"), "*\n", { encoding: "utf8", flag: "wx", mode: 0o644 });
  for (const item of staged) await writeFile(join(output, item.path), item.bytes, { flag: "wx", mode: 0o600 });
  const index = { schema: LOCAL_RAW_DISPATCH_SCHEMA, candidate: plan.candidate, files: staged.map(({ taskId, kind, sourcePath, path, sha256 }) => ({ taskId, kind, sourcePath, path, sha256 })) };
  await writeFile(join(rawDir, "index.json"), `${canonicalizeJson(index)}\n`, { encoding: "utf8", flag: "wx", mode: 0o600 });
}

function localRawDispatchFindings(root, manifest, projectionBytes) {
  const rawDir = join(root, LOCAL_RAW_DIR);
  try { const info = lstatSync(rawDir); if (!info.isDirectory() || info.isSymbolicLink()) return ["AB-RAW-DISPATCH-INDEX"]; }
  catch (error) { return error?.code === "ENOENT" ? [] : ["AB-RAW-DISPATCH-INDEX"]; }
  let index; try { index = parseStrictJson(readFileSync(join(rawDir, "index.json"))); } catch { return ["AB-RAW-DISPATCH-INDEX"]; }
  if (!exact(index, ["schema", "candidate", "files"]) || index.schema !== LOCAL_RAW_DISPATCH_SCHEMA
    || !sameCandidate(index.candidate, manifest.candidate ?? {}) || !Array.isArray(index.files)
    || !index.files.every((f) => exact(f, ["taskId", "kind", "sourcePath", "path", "sha256"]) && /^[A-Za-z0-9._-]+$/u.test(f.taskId)
      && (f.kind === "dispatch-record" || f.kind === "red-evidence") && typeof f.sourcePath === "string"
      && /^local-raw\/[A-Za-z0-9._-]+\.(?:json|txt)$/u.test(f.path) && SHA.test(f.sha256))) return ["AB-RAW-DISPATCH-INDEX"];
  const findings = []; const expectedNames = new Set([".gitignore", "index.json", ...index.files.map((f) => f.path.slice(`${LOCAL_RAW_DIR}/`.length))]);
  let actualNames = []; try { actualNames = readdirSync(rawDir); } catch { return ["AB-RAW-DISPATCH-INDEX"]; }
  if (actualNames.some((name) => !expectedNames.has(name))) findings.push("AB-RAW-DISPATCH-INDEX");
  const rawByKey = new Map();
  for (const file of index.files) {
    const key = `${file.kind}:${file.taskId}`; if (rawByKey.has(key)) { findings.push("AB-RAW-DISPATCH-INDEX"); continue; }
    let bytes;
    try { const target = join(root, file.path); const info = lstatSync(target); if (!info.isFile() || info.isSymbolicLink()) { findings.push(`AB-RAW-DISPATCH-MISSING ${file.path}`); continue; } bytes = readFileSync(target); }
    catch { findings.push(`AB-RAW-DISPATCH-MISSING ${file.path}`); continue; }
    if (digest(bytes) !== file.sha256) { findings.push(`AB-RAW-DISPATCH-DIGEST ${file.path}`); continue; }
    rawByKey.set(key, { ...file, bytes });
  }
  const projection = jsonOrNull(projectionBytes); if (!projection || !Array.isArray(projection.dispatches)) return findings;
  for (const dispatch of projection.dispatches) {
    if (dispatch.recordSource !== null && dispatch.recordSource !== undefined) {
      const raw = rawByKey.get(`dispatch-record:${dispatch.taskId}`);
      if (!raw) findings.push(`AB-RAW-DISPATCH-MISSING local-raw/dispatch-record-${dispatch.taskId}.json`);
      else if (raw.sourcePath !== dispatch.recordSource.path || raw.sha256 !== dispatch.recordSource.sha256) findings.push(`AB-RAW-DISPATCH-DIGEST ${raw.path}`);
      else {
        let reprojected = null; try { reprojected = projectRedactedDispatchRecord(validateDispatchRecord(parseStrictJson(raw.bytes))); } catch { reprojected = null; }
        if (reprojected === null || canonicalizeJson(reprojected) !== canonicalizeJson(dispatch.record)) findings.push(`AB-RAW-DISPATCH-PROJECTION-MISMATCH ${dispatch.taskId}`);
      }
    }
    if (dispatch.redEvidenceSource !== null && dispatch.redEvidenceSource !== undefined) {
      const rawRed = rawByKey.get(`red-evidence:${dispatch.taskId}`);
      if (!rawRed || rawRed.sourcePath !== dispatch.redEvidenceSource.path || rawRed.sha256 !== dispatch.redEvidenceSource.sha256) findings.push(`AB-RAW-RED-EVIDENCE ${dispatch.taskId}`);
    }
  }
  return findings;
}
const TRACE_SCHEMA = "pipeline.human-approval-trace.v1"; const TRACE_STATUSES = new Set(["traced", "attribution-only", "untraceable"]);
const PROOF_SCHEMA = "pipeline.po-approval-proof.v1";
function evidenceShape(value) {
  return exact(value, ["schema", "candidateBound", "traceStatus", "items"]) && value.schema === "pipeline.audit-bundle-evidence.v1" && value.candidateBound === true
    && (value.traceStatus === null || TRACE_STATUSES.has(value.traceStatus)) && Array.isArray(value.items) && value.items.length <= 160
    && value.items.every((entry) => exact(entry, ["item", "status", "code", "bundlePath"]) && /^[a-z-]+(?::[a-z0-9-]{1,40})?$/u.test(entry.item) && EVIDENCE_ITEMS.has(entry.item.split(":")[0])
      && (entry.status === "carried" || entry.status === "gap") && (entry.code === null || /^[A-Z0-9-]{3,48}$/u.test(entry.code))
      && (entry.bundlePath === null || /^artifacts\/[0-9]{3}-[a-z-]+$/u.test(entry.bundlePath)) && (entry.status === "gap" ? entry.code !== null && entry.bundlePath === null : entry.bundlePath !== null));
}
function planShape(plan) { return exact(plan, ["schema", "status", "bundleId", "candidate", "effectivePolicy", "effectivePolicySha256", "artifacts", ...optionalKeys(plan)])
  && plan.schema === "pipeline.audit-bundle-plan.v1" && plan.status === "preview" && BUNDLE_ID.test(plan.bundleId) && exact(plan.candidate, ["commit", "tree"]) && OID.test(plan.candidate.commit) && OID.test(plan.candidate.tree) && SHA.test(plan.effectivePolicySha256) && canonicalSha256(plan.effectivePolicy) === plan.effectivePolicySha256 && Array.isArray(plan.artifacts) && plan.artifacts.length > 0 && plan.artifacts.every((entry) => exact(entry, ["sourcePath", "bundlePath", "sha256"]) && typeof entry.sourcePath === "string" && /^artifacts\/[0-9]{3}-[a-z-]+$/u.test(entry.bundlePath) && SHA.test(entry.sha256)) && (!hasExportMetadata(plan) || exportMetadataShape(plan.exportMetadata)) && (!Object.hasOwn(plan, "evidence") || evidenceShape(plan.evidence)) && (!Object.hasOwn(plan, "proofs") || proofsPlanShape(plan.proofs)) && (!Object.hasOwn(plan, "evidenceIndex") || evidenceIndexShape(plan.evidenceIndex)); }

function readEvidenceFile(root, path) {
  let source; try { source = rootPath(root, path, "AB-EVIDENCE-PATH"); } catch { return null; }
  try { const bytes = readFileSync(source); return { bytes, sha256: digest(bytes) }; } catch { return null; }
}
function jsonOrNull(bytes) { try { return parseStrictJson(bytes); } catch { return null; } }
const sameCandidate = (value, candidate) => value !== null && typeof value === "object" && value.commit === candidate.commit && value.tree === candidate.tree;
/**
 * Q3: carry, by path and digest, the evidence an auditor needs to follow every human approval back to the human: the
 * human-approval trace report (which embeds each detached proof), any explicitly referenced detached proof files, the
 * release-mode Verify record and the security scan, each bound to the audited candidate. An item that is missing or
 * bound to another candidate is a typed gap in the manifest, never silently skipped. Nothing here signs or approves.
 */
function collectEvidence(root, candidate, evidence, firstIndex, featureId = null) {
  if (evidence === null || typeof evidence !== "object" || Array.isArray(evidence)) fail("AB-EVIDENCE-INPUT");
  const known = new Set(["traceReportPath", "proofPaths", "verifyRecordPath", "securityScanPath", "criticReports", "dispatchProjectionPath", "sbomRecordPath", "gateChangesRecordPath", "releasedRoundsPath", "securityRecordPath", "approvalGaps", "criticAddendumPaths", "verifyLatestPath", "approvalRecordPaths", "approvalRequestPaths"]);
  // C72b C1 (B28): at most 4 `{ kind: "design" | "push", path }`, each path the one fixed scratch name of its kind.
  const approvalRequests = evidence.approvalRequestPaths;
  if (approvalRequests !== undefined && (!Array.isArray(approvalRequests) || approvalRequests.length > 4 || !approvalRequests.every((entry) => exact(entry, ["kind", "path"]) && Object.hasOwn(APPROVAL_REQUEST_PATHS, entry.kind) && typeof entry.path === "string" && APPROVAL_REQUEST_PATHS[entry.kind].test(entry.path)) || new Set(approvalRequests.map((entry) => entry.path)).size !== approvalRequests.length)) fail("AB-EVIDENCE-INPUT");
  // C72 W1-F1 (B28): the records that bind the acceptance. Three NAMED keys, each closed in its own shape (a bounded list of fixed-pattern paths, one fixed path, a bounded list of { kind, audit path }); an unknown key still refuses.
  const addenda = evidence.criticAddendumPaths; const approvalRecords = evidence.approvalRecordPaths;
  if (addenda !== undefined && (!Array.isArray(addenda) || addenda.length > 64 || !addenda.every((path) => typeof path === "string" && /^evidence\/dispatch-critic-addendum-[A-Za-z0-9._-]+\.json$/u.test(path)) || new Set(addenda).size !== addenda.length)) fail("AB-EVIDENCE-INPUT");
  if (evidence.verifyLatestPath !== undefined && evidence.verifyLatestPath !== "evidence/verify-latest.json") fail("AB-EVIDENCE-INPUT");
  if (approvalRecords !== undefined && (!Array.isArray(approvalRecords) || approvalRecords.length > 16 || !approvalRecords.every((entry) => exact(entry, ["kind", "path"]) && /^[a-z-]{1,30}$/u.test(entry.kind) && typeof entry.path === "string" && /^audit\/[A-Za-z0-9._-]+\.json$/u.test(entry.path)) || new Set(approvalRecords.map((entry) => entry.path)).size !== approvalRecords.length)) fail("AB-EVIDENCE-INPUT");
  if (Object.keys(evidence).some((key) => !known.has(key)) || (evidence.proofPaths !== undefined && (!Array.isArray(evidence.proofPaths) || evidence.proofPaths.length > 16))) fail("AB-EVIDENCE-INPUT");
  // C30K-K15: the approval gaps a close already computed (lib/audit-proof-collection.mjs `auditApprovalGaps`): at most 16 `{ kind, code }`, each an absence NAMED under an admitted item name, never a record.
  const approvalGaps = evidence.approvalGaps;
  if (approvalGaps !== undefined && (!Array.isArray(approvalGaps) || approvalGaps.length > 16 || !approvalGaps.every((entry) => exact(entry, ["kind", "code"]) && PROOF_KIND.test(entry.kind) && /^[A-Z0-9-]{3,48}$/u.test(entry.code)))) fail("AB-EVIDENCE-INPUT");
  // C22 (CGR-12): one entry per Critic round of the feature; a null path is a round whose report was never exported.
  const reports = evidence.criticReports;
  if (reports !== undefined && (!Array.isArray(reports) || reports.length > 40 || !reports.every((entry) => exact(entry, ["packetId", "path"]) && /^[a-f0-9]{32}$/u.test(entry.packetId) && (entry.path === null || typeof entry.path === "string")) || new Set(reports.map((entry) => entry.packetId)).size !== reports.length)) fail("AB-EVIDENCE-INPUT");
  const approvalNamed = ["traceReportPath", "proofPaths", "verifyRecordPath", "securityScanPath"].some((key) => evidence[key] !== undefined);
  const artifacts = []; const items = []; let traceStatus = null; let traceHasProof = false;
  const carry = (cls, sourcePath, sha256) => { const bundlePath = `artifacts/${String(firstIndex + artifacts.length + 1).padStart(3, "0")}-${cls}`; artifacts.push({ sourcePath, bundlePath, sha256 }); return bundlePath; };
  const gap = (item, code) => items.push({ item, status: "gap", code, bundlePath: null });
  let traceBundlePath = null;
  // Only reports named (the close's own request): no approval item is invented, so a gap there is not a claim this request made.
  // C28: a request that names only the dispatch projection (the close's own) invents no approval item either.
  if (evidence.dispatchProjectionPath !== undefined && typeof evidence.dispatchProjectionPath !== "string") fail("AB-EVIDENCE-INPUT");
  // C28c: the same for the SBOM record the close names.
  if (evidence.sbomRecordPath !== undefined && typeof evidence.sbomRecordPath !== "string") fail("AB-EVIDENCE-INPUT");
  if (evidence.gateChangesRecordPath !== undefined && typeof evidence.gateChangesRecordPath !== "string") fail("AB-EVIDENCE-INPUT");
  // C67-TD T22: the released Critic rounds the close writes; a request naming only this invents no approval item either.
  if (evidence.releasedRoundsPath !== undefined && typeof evidence.releasedRoundsPath !== "string") fail("AB-EVIDENCE-INPUT");
  // C71 A (W5): the Verify security record the close names; a request naming only this invents no approval item either.
  if (evidence.securityRecordPath !== undefined && typeof evidence.securityRecordPath !== "string") fail("AB-EVIDENCE-INPUT");
  if (approvalNamed || (reports === undefined && evidence.dispatchProjectionPath === undefined && evidence.sbomRecordPath === undefined && evidence.gateChangesRecordPath === undefined && evidence.releasedRoundsPath === undefined && evidence.securityRecordPath === undefined && approvalGaps === undefined && addenda === undefined && evidence.verifyLatestPath === undefined && approvalRecords === undefined && approvalRequests === undefined)) {
  if (evidence.traceReportPath === undefined) gap("approval-trace", "NOT-REFERENCED");
  else {
    const file = readEvidenceFile(root, evidence.traceReportPath); const report = file && jsonOrNull(file.bytes);
    if (!report || report.schema !== TRACE_SCHEMA || !TRACE_STATUSES.has(report.status) || !Array.isArray(report.rows)) gap("approval-trace", "UNREADABLE");
    else if (!sameCandidate(report.candidate, candidate)) gap("approval-trace", "OTHER-CANDIDATE");
    else {
      traceStatus = report.status; traceHasProof = report.rows.some((row) => row?.proof !== null && typeof row?.proof === "object");
      traceBundlePath = carry(EVIDENCE_CLASSES.trace, evidence.traceReportPath, file.sha256);
      items.push({ item: "approval-trace", status: "carried", code: report.status === "traced" ? null : report.status === "attribution-only" ? "TRACE-ATTRIBUTION-ONLY" : "TRACE-UNTRACEABLE", bundlePath: traceBundlePath });
    }
  }
  const proofs = evidence.proofPaths ?? [];
  if (proofs.length === 0) { if (traceBundlePath !== null && traceHasProof) items.push({ item: "approval-proofs", status: "carried", code: null, bundlePath: traceBundlePath }); else gap("approval-proofs", "NOT-REFERENCED"); }
  for (const entry of proofs) {
    if (!exact(entry, ["kind", "path"]) || !/^[a-z-]{1,40}$/u.test(entry.kind)) fail("AB-EVIDENCE-INPUT");
    const file = readEvidenceFile(root, entry.path); const proof = file && jsonOrNull(file.bytes);
    if (!exact(proof, ["schema", "intentSha256", "keyReference", "publicKey", "signatureBase64"]) || proof.schema !== PROOF_SCHEMA || !SHA.test(proof.intentSha256)) { gap(`approval-proofs:${entry.kind}`, "UNREADABLE"); continue; }
    items.push({ item: `approval-proofs:${entry.kind}`, status: "carried", code: null, bundlePath: carry(EVIDENCE_CLASSES.proof, entry.path, file.sha256) });
  }
  if (evidence.verifyRecordPath === undefined) gap("verify-record", "NOT-REFERENCED");
  else {
    const file = readEvidenceFile(root, evidence.verifyRecordPath); const record = file && jsonOrNull(file.bytes);
    if (!record || record.schema !== "pipeline.verify-evidence.v0") gap("verify-record", "UNREADABLE");
    else if (record.commit !== candidate.commit || record.tree !== candidate.tree || !sameCandidate(record.candidate, candidate)) gap("verify-record", "OTHER-CANDIDATE");
    else if (verifyEvidenceSatisfiesBoundary(record, "release") !== true) gap("verify-record", "NOT-RELEASE-VERIFY");
    else items.push({ item: "verify-record", status: "carried", code: null, bundlePath: carry(EVIDENCE_CLASSES.verify, evidence.verifyRecordPath, file.sha256) });
  }
  if (evidence.securityScanPath === undefined) gap("security-scan", "NOT-REFERENCED");
  else {
    const file = readEvidenceFile(root, evidence.securityScanPath); const record = file && jsonOrNull(file.bytes);
    if (!record || record.schema !== "pipeline.security-evidence.v0" || !Array.isArray(record.findings)) gap("security-scan", "UNREADABLE");
    else if (!sameCandidate(record.candidate, candidate)) gap("security-scan", "OTHER-CANDIDATE");
    else if (record.exitCode !== 0 || record.findings.length > 0) gap("security-scan", "NOT-PASSING");
    else items.push({ item: "security-scan", status: "carried", code: null, bundlePath: carry(EVIDENCE_CLASSES.security, evidence.securityScanPath, file.sha256) });
  }
  }
  // C30K-K15: one gap item per kind under the admitted `approval-proofs:<kind>` name; an item of that name already present (a carried proof, an earlier gap) is never doubled.
  for (const entry of approvalGaps ?? []) if (!items.some((item) => item.item === `approval-proofs:${entry.kind}`)) gap(`approval-proofs:${entry.kind}`, entry.code);
  for (const entry of reports ?? []) {
    const item = `critic-report:${entry.packetId}`;
    if (entry.path === null) { gap(item, "REPORT-NOT-EXPORTED"); continue; }
    const file = readEvidenceFile(root, entry.path);
    if (file === null || file.bytes.length === 0) gap(item, "UNREADABLE");
    else items.push({ item, status: "carried", code: null, bundlePath: carry(EVIDENCE_CLASSES.critic, entry.path, file.sha256) });
  }
  if (evidence.releasedRoundsPath !== undefined) {
    const file = readEvidenceFile(root, evidence.releasedRoundsPath);
    if (file === null || file.bytes.length === 0) gap("critic-released-rounds", "UNREADABLE");
    else items.push({ item: "critic-released-rounds", status: "carried", code: null, bundlePath: carry(EVIDENCE_CLASSES.releasedRounds, evidence.releasedRoundsPath, file.sha256) });
  }
  if (evidence.dispatchProjectionPath !== undefined) {
    const file = readEvidenceFile(root, evidence.dispatchProjectionPath);
    if (file === null || file.bytes.length === 0) gap("dispatch-projection", "UNREADABLE");
    else items.push({ item: "dispatch-projection", status: "carried", code: null, bundlePath: carry(EVIDENCE_CLASSES.dispatch, evidence.dispatchProjectionPath, file.sha256) });
  }
  if (evidence.sbomRecordPath !== undefined) {
    const file = readEvidenceFile(root, evidence.sbomRecordPath); const record = file && jsonOrNull(file.bytes);
    if (file === null || !sbomCloseRecordShape(record)) gap("sbom", "UNREADABLE");
    else {
      items.push({ item: "sbom", status: "carried", code: record.status === "complete" ? null : record.code, bundlePath: carry(EVIDENCE_CLASSES.sbom, evidence.sbomRecordPath, file.sha256) });
      const directory = evidence.sbomRecordPath.slice(0, evidence.sbomRecordPath.lastIndexOf("/") + 1);
      for (const document of record.documents) {
        const item = `sbom-document:${document.format}`;
        const documentFile = document.path.startsWith(directory) && !document.path.slice(directory.length).includes("/") ? readEvidenceFile(root, document.path) : null;
        if (documentFile === null || documentFile.sha256 !== document.sha256) gap(item, "UNREADABLE");
        else items.push({ item, status: "carried", code: null, bundlePath: carry(EVIDENCE_CLASSES.sbomDocument, document.path, documentFile.sha256) });
      }
      // A signed override carries the request the PO signed and the proof next to the record, so a reader can check the signature offline.
      if (record.status === "overridden") for (const part of ["request", "proof"]) {
        const item = `sbom-override:${part}`; const file = readEvidenceFile(root, `${directory}override-${part}.json`);
        if (file === null || file.bytes.length === 0) gap(item, "UNREADABLE");
        else items.push({ item, status: "carried", code: null, bundlePath: carry(EVIDENCE_CLASSES.sbomOverride, `${directory}override-${part}.json`, file.sha256) });
      }
    }
  }
  // C71 A (W5): the v2 envelope the security completeness gate reads (bound to the candidate by its own input) and the verdict beside it. A record of another candidate or an unreadable one is a typed gap, never carried.
  if (evidence.securityRecordPath !== undefined) {
    const file = readEvidenceFile(root, evidence.securityRecordPath); const record = file && jsonOrNull(file.bytes);
    if (file === null || record === null || typeof record !== "object" || Array.isArray(record)) gap("security-record", "UNREADABLE");
    else if (!sameCandidate(record.input, candidate)) gap("security-record", "OTHER-CANDIDATE");
    else {
      items.push({ item: "security-record", status: "carried", code: null, bundlePath: carry(EVIDENCE_CLASSES.securityRecord, evidence.securityRecordPath, file.sha256) });
      const verdictPath = evidence.securityRecordPath.replace(/\.json$/u, ".verdict.json"); const verdictFile = readEvidenceFile(root, verdictPath); const verdict = verdictFile && jsonOrNull(verdictFile.bytes);
      if (verdictPath === evidence.securityRecordPath || verdict === null || verdict?.schema !== "pipeline.security-verdict.v2") gap("security-record:verdict", "UNREADABLE");
      else items.push({ item: "security-record:verdict", status: "carried", code: null, bundlePath: carry(EVIDENCE_CLASSES.securityVerdict, verdictPath, verdictFile.sha256) });
    }
  }
  if (evidence.gateChangesRecordPath !== undefined) {
    const file = readEvidenceFile(root, evidence.gateChangesRecordPath); const record = file && jsonOrNull(file.bytes);
    if (file === null || !gateChangesRecordHolds(record)) gap("gate-changes", "UNREADABLE");
    else if (record.head !== candidate.commit) gap("gate-changes", "OTHER-CANDIDATE");
    else items.push({ item: "gate-changes", status: "carried", code: gateChangesCode(record), bundlePath: carry(EVIDENCE_CLASSES.gateChanges, evidence.gateChangesRecordPath, file.sha256) });
  }
  // C72 W1-F1 (B28): the Critic addenda, the push-side Verify result and the mirrored approval references. A missing or unreadable one is a typed gap; the Verify result of a later commit than the close candidate (the push-side
  // Verify runs after the close) is carried and labelled, so the reader sees that it is not bound to this candidate. Nothing here signs or approves, and no approval item is invented for a request naming only these.
  for (const [index, path] of (addenda ?? []).entries()) {
    const item = `critic-addendum:${index + 1}`; const file = readEvidenceFile(root, path); const record = file && jsonOrNull(file.bytes);
    if (file === null || record === null || typeof record !== "object" || Array.isArray(record)) gap(item, "UNREADABLE");
    else items.push({ item, status: "carried", code: null, bundlePath: carry(EVIDENCE_CLASSES.addendum, path, file.sha256) });
  }
  if (evidence.verifyLatestPath !== undefined) {
    const file = readEvidenceFile(root, evidence.verifyLatestPath); const record = file && jsonOrNull(file.bytes);
    if (file === null || record?.schema !== "pipeline.verify-evidence.v0") gap("verify-latest", "UNREADABLE");
    else items.push({ item: "verify-latest", status: "carried", code: sameCandidate(record.candidate, candidate) && record.commit === candidate.commit && record.tree === candidate.tree ? null : "NOT-CANDIDATE-BOUND", bundlePath: carry(EVIDENCE_CLASSES.verifyLatest, evidence.verifyLatestPath, file.sha256) });
  }
  for (const [index, entry] of (approvalRecords ?? []).entries()) {
    const item = `approval-record:${entry.kind}-${index + 1}`; const file = readEvidenceFile(root, entry.path); const record = file && jsonOrNull(file.bytes);
    if (file === null || record?.schema !== "pipeline.durable-approval-reference.v1") gap(item, "UNREADABLE");
    else items.push({ item, status: "carried", code: null, bundlePath: carry(EVIDENCE_CLASSES.approvalRecord, entry.path, file.sha256) });
  }
  // C72b C1 (B28): the raw request the PO signed, carried by path and digest; push requests for another feature are skipped.
  let keptReq = 0;
  for (const entry of approvalRequests ?? []) {
    const file = readEvidenceFile(root, entry.path); const record = file && jsonOrNull(file.bytes);
    const reqFeat = record !== null && typeof record === "object" && !Array.isArray(record) ? (record.featureId ?? record.action?.featureId ?? record.subject?.featureId ?? null) : null;
    if (entry.kind === "push" && typeof featureId === "string" && featureId !== "" && typeof reqFeat === "string" && reqFeat !== "" && reqFeat !== featureId) continue;
    keptReq += 1; const item = `approval-request:${entry.kind}-${keptReq}`;
    if (file === null || record === null || typeof record !== "object" || Array.isArray(record) || typeof record.schema !== "string" || /PRIVATE KEY/u.test(file.bytes.toString("utf8"))) gap(item, "UNREADABLE");
    else items.push({ item, status: "carried", code: null, bundlePath: carry(EVIDENCE_CLASSES.approvalRequest, entry.path, file.sha256) });
  }
  return { artifacts, evidence: Object.freeze({ schema: "pipeline.audit-bundle-evidence.v1", candidateBound: true, traceStatus, items: Object.freeze(items.map((entry) => Object.freeze(entry))) }) };
}

function noSymlinkPath(root, relativePath, code) {
  const target = rootPath(root, relativePath, code); let cursor = root;
  for (const part of relativePath.split("/")) {
    cursor = join(cursor, part);
    try { if (lstatSync(cursor).isSymbolicLink()) fail(code); } catch (error) { if (error?.code === code) throw error; fail(code); }
  }
  return target;
}
function resolveAuthoritativeResultOverride(root, manifest, authoritativeResult) {
  if (authoritativeResult === undefined || authoritativeResult === null) return null;
  if (!exact(authoritativeResult, ["path", "sha256"]) || !SHA.test(authoritativeResult.sha256)) fail("AB-RESULT-AUTHORITY", "Authoritative Result override must be { path, sha256 }.");
  const featureId = manifest?.feature?.id; const results = Array.isArray(manifest?.artifacts) ? manifest.artifacts.filter((entry) => entry?.class === "result") : [];
  if (typeof featureId !== "string" || results.length !== 1 || results[0].authority !== false || results[0].mutability !== "immutable" || results[0].path !== `specs/${featureId}/result.md`) fail("AB-RESULT-AUTHORITY", "Authoritative Result override applies only when the package holds a generated non-authoritative Result stub.");
  const prd = manifest.artifacts.find((entry) => entry?.class === "prd" && entry?.authority === true);
  const prdDir = typeof prd?.path === "string" && prd.path.includes("/") ? prd.path.slice(0, prd.path.lastIndexOf("/")) : null;
  if (prdDir === null || prdDir === `specs/${featureId}` || authoritativeResult.path !== `${prdDir}/result.md`) fail("AB-RESULT-AUTHORITY", "Authoritative Result override must live beside the approved PRD in its dated spec directory.");
  try { lstatSync(rootPath(root, `${prdDir}/lifecycle.json`, "AB-RESULT-AUTHORITY")); fail("AB-RESULT-AUTHORITY", "Dated spec directory must not be another feature package."); }
  catch (error) { if (error?.code === "AB-RESULT-AUTHORITY") throw error; if (error?.code !== "ENOENT") fail("AB-RESULT-AUTHORITY"); }
  const target = noSymlinkPath(root, authoritativeResult.path, "AB-RESULT-AUTHORITY"); let bytes;
  try { if (!lstatSync(target).isFile()) fail("AB-RESULT-AUTHORITY"); bytes = readFileSync(target); } catch { fail("AB-RESULT-AUTHORITY"); }
  if (bytes.length === 0 || digest(bytes) !== authoritativeResult.sha256) fail("AB-RESULT-AUTHORITY", "Authoritative dated-folder Result bytes do not match its digest.");
  return { stubPath: results[0].path, path: authoritativeResult.path, sha256: authoritativeResult.sha256 };
}

/**
 * `candidate` (optional) is the commit and tree the caller is auditing: when given it must equal the feature package's
 * candidate exactly, so a bundle is never labelled with the parent of the commit it was asked to audit (Q3).
 * `evidence` (optional) carries the approval trace, detached proofs, release Verify record and security scan; see `collectEvidence`.
 */
export function planAuditBundle({ repositoryRoot, manifestPath, bundleId, coreVersion, packs, exportEvidence, candidate, evidence, proofs, evidenceIndex, authoritativeResult } = {}) {
  const root = resolve(repositoryRoot ?? ""); if (!BUNDLE_ID.test(bundleId ?? "")) fail("AB-BUNDLE-ID");
  if (evidenceIndex !== undefined && !evidenceIndexShape(evidenceIndex)) fail("AB-EVIDENCE-INDEX", "The evidence index is not a list of tracked paths and Git blobs.");
  const packageCheck = validateFeaturePackage(root, manifestPath); if (!packageCheck.ok || !packageCheck.receipt?.candidate) fail("AB-PACKAGE");
  if (candidate !== undefined && !(exact(candidate, ["commit", "tree"]) && OID.test(candidate.commit) && OID.test(candidate.tree) && candidate.commit === packageCheck.receipt.candidate.commit && candidate.tree === packageCheck.receipt.candidate.tree)) fail("AB-CANDIDATE-MISMATCH", "The audited candidate is not the feature package candidate.");
  const policy = resolveEffectiveOrganizationPolicy({ coreVersion, packs });
  const manifest = JSON.parse(readFileSync(join(root, packageCheck.receipt.manifest), "utf8"));
  const resultOverride = resolveAuthoritativeResultOverride(root, manifest, authoritativeResult);
  const artifacts = manifest.artifacts.map((entry, index) => {
    const useOverride = resultOverride !== null && entry.class === "result" && entry.path === resultOverride.stubPath;
    return { sourcePath: useOverride ? resultOverride.path : entry.path, bundlePath: `artifacts/${String(index + 1).padStart(3, "0")}-${entry.class}`, sha256: useOverride ? resultOverride.sha256 : entry.sha256 };
  });
  const exportMetadata = sanitizeExportEvidence(exportEvidence);
  const featureId = typeof manifest?.feature?.id === "string" ? manifest.feature.id : bundleId;
  const carried = evidence === undefined ? null : collectEvidence(root, packageCheck.receipt.candidate, evidence, artifacts.length, featureId);
  if (carried !== null) artifacts.push(...carried.artifacts);
  let resolvedProofs = proofs;
  const tryCollectProof = (kind, relPath) => {
    try {
      noSymlinkPath(root, relPath, "AB-EVIDENCE-PATH");
      const file = readEvidenceFile(root, relPath); const parsed = file && jsonOrNull(file.bytes); if (!proofObjectValid(parsed)) return;
      const base = resolvedProofs === undefined ? [] : [...resolvedProofs];
      if (!base.some((entry) => entry?.kind === kind || entry?.proof?.intentSha256 === parsed.intentSha256) && base.length < 16) resolvedProofs = [...base, { kind, proof: parsed }];
    } catch { /* absent or symlinked proof is not auto-carried */ }
  };
  if (/^[a-z][a-z0-9-]{2,63}$/u.test(featureId ?? "") && (resolvedProofs === undefined || Array.isArray(resolvedProofs))) {
    tryCollectProof("acceptance-approval", `specs/${featureId}/evidence/acceptance-signature-proof.json`);
    try { for (const n of readdirSync(join(root, "specs", featureId, "evidence")).filter((f) => /^mini-plan-approval-.*\.json$/u.test(f)).sort()) tryCollectProof("plan-approval", `specs/${featureId}/evidence/${n}`); } catch {}
    try {
      for (const n of readdirSync(join(root, "scratch")).sort()) {
        const m = /^mini-plan-approval-proof-([a-f0-9]{64})\.json$/u.exec(n); if (!m) continue;
        try { noSymlinkPath(root, `scratch/mini-plan-approval-request-${m[1]}.json`, "AB-EVIDENCE-PATH"); } catch { continue; }
        const req = jsonOrNull(readEvidenceFile(root, `scratch/mini-plan-approval-request-${m[1]}.json`)?.bytes);
        if ((req?.action?.featureId ?? req?.featureId) === featureId) tryCollectProof("plan-approval", `scratch/${n}`);
      }
    } catch {}
  }
  const carriedProofs = resolvedProofs === undefined ? undefined : Object.freeze(planProofs(resolvedProofs));
  return Object.freeze({ schema: "pipeline.audit-bundle-plan.v1", status: "preview", bundleId, candidate: Object.freeze({ ...packageCheck.receipt.candidate }), effectivePolicy: policy, effectivePolicySha256: canonicalSha256(policy), artifacts: Object.freeze(artifacts.map((entry) => Object.freeze(entry))), ...(exportMetadata !== undefined ? { exportMetadata } : {}), ...(carried !== null ? { evidence: carried.evidence } : {}), ...(carriedProofs !== undefined ? { proofs: carriedProofs } : {}), ...(evidenceIndex !== undefined ? { evidenceIndex } : {}) });
}

/** `commitSplit` (optional, C22B) is printed in the README only, never in the manifest: see commitSplitSection. */
export async function buildAuditBundle({ repositoryRoot, outputPath, plan, commitSplit, runFacts, extraReadmeSection } = {}) {
  const root = resolve(repositoryRoot ?? ""); if (!planShape(plan)) fail("AB-PLAN"); const output = rootPath(root, outputPath, "AB-OUTPUT");
  try { await lstat(output); fail("AB-OUTPUT-EXISTS"); } catch (error) { if (error?.code !== "ENOENT") throw error; }
  await mkdir(output, { recursive: false }); await mkdir(join(output, "artifacts"));
  for (const artifact of plan.artifacts) { const source = rootPath(root, artifact.sourcePath, "AB-SOURCE"); const bytes = await readFile(source); if (digest(bytes) !== artifact.sha256) fail("AB-SOURCE-DIGEST"); await copyFile(source, join(output, artifact.bundlePath)); }
  const baseManifest = { schema: "pipeline.audit-bundle-manifest.v1", bundleId: plan.bundleId, candidate: plan.candidate, effectivePolicySha256: plan.effectivePolicySha256, artifacts: plan.artifacts.map((entry) => ({ path: entry.bundlePath, sourcePath: entry.sourcePath, sha256: entry.sha256 })), ...(hasExportMetadata(plan) ? { exportMetadata: plan.exportMetadata } : {}), ...(Object.hasOwn(plan, "evidence") ? { evidence: plan.evidence } : {}), ...(Object.hasOwn(plan, "proofs") ? { proofs: proofsManifest(plan.proofs) } : {}), ...(Object.hasOwn(plan, "evidenceIndex") ? { evidenceIndex: plan.evidenceIndex } : {}) };
  if (Object.hasOwn(plan, "proofs")) { await mkdir(join(output, "proofs")); for (const entry of plan.proofs) await writeFile(join(output, entry.bundlePath), proofBytes(entry.proof), { flag: "wx", mode: 0o644 }); }
  await copyLocalRawDispatchEvidence(root, output, plan);
  const readmeBytes = Buffer.from(auditorReadme(baseManifest, commitSplit, outputPath, output, extraReadmeSection), "utf8");
  const manifest = { ...baseManifest, readmeSha256: digest(readmeBytes) };
  const bytes = `${canonicalizeJson(manifest)}\n`; await writeFile(join(output, "manifest.json"), bytes, { encoding: "utf8", flag: "wx", mode: 0o644 }); await writeFile(join(output, "README.md"), readmeBytes, { flag: "wx", mode: 0o644 });
  // C75 W: the run audit manifest (the end of this file) is a file beside manifest.json, never a key of it, so the bundle manifest, the README and the receipt of the close keep their bytes.
  await writeFile(join(output, RUN_AUDIT_MANIFEST_FILE), runAuditManifestForBuild({ plan, output, runFacts }), { flag: "wx", mode: 0o644 });
  const openItems = testFirstOpenItems(baseManifest, output); // C75 AD: report-only open items of the README's tables; the key is absent when there are none, so the receipt keeps its shape
  return Object.freeze({ schema: "pipeline.audit-bundle-build-receipt.v1", status: "built", bundleId: plan.bundleId, outputPath, manifestSha256: digest(bytes), candidate: plan.candidate, effectivePolicySha256: plan.effectivePolicySha256, ...(openItems.length === 0 ? {} : { openItems }) });
}

export function verifyAuditBundleSync({ bundleRoot } = {}) {
  const root = resolve(bundleRoot ?? ""); let manifest;
  try { manifest = parseStrictJson(readFileSync(join(root, "manifest.json"))); } catch { return Object.freeze({ schema: "pipeline.audit-bundle-verification.v1", status: "invalid", findings: Object.freeze(["AB-MANIFEST"]) }); }
  const findings = []; const hasExport = hasExportMetadata(manifest); const hasReadme = Object.hasOwn(manifest, "readmeSha256"); const hasEvidence = Object.hasOwn(manifest, "evidence");
  if (!exact(manifest, manifestKeys(manifest, hasReadme)) || (hasEvidence && !evidenceShape(manifest.evidence)) || manifest.schema !== "pipeline.audit-bundle-manifest.v1" || !BUNDLE_ID.test(manifest.bundleId) || !exact(manifest.candidate, ["commit", "tree"]) || !OID.test(manifest.candidate.commit) || !OID.test(manifest.candidate.tree) || !SHA.test(manifest.effectivePolicySha256) || !Array.isArray(manifest.artifacts) || (hasExport && !exportMetadataShape(manifest.exportMetadata)) || (hasReadme && !SHA.test(manifest.readmeSha256))) findings.push("AB-MANIFEST");
  if (hasReadme) { try { if (digest(readFileSync(join(root, "README.md"))) !== manifest.readmeSha256) findings.push("AB-README-DIGEST"); } catch { findings.push("AB-README"); } }
  for (const artifact of manifest.artifacts ?? []) { if (!exact(artifact, ["path", "sourcePath", "sha256"]) || typeof artifact.sourcePath !== "string" || !/^artifacts\/[0-9]{3}-[a-z-]+$/u.test(artifact.path) || !SHA.test(artifact.sha256)) { findings.push("AB-ARTIFACT"); continue; } try { if (digest(readFileSync(join(root, artifact.path))) !== artifact.sha256) findings.push(`AB-DIGEST ${artifact.path}`); } catch { findings.push(`AB-MISSING ${artifact.path}`); } }
  if (hasEvidence && evidenceShape(manifest.evidence)) findings.push(...evidenceFindings(root, manifest));
  if (Object.hasOwn(manifest, "proofs")) { if (proofsManifestShape(manifest.proofs)) findings.push(...proofFindings(root, manifest.proofs)); else findings.push("AB-PROOFS"); }
  if (Object.hasOwn(manifest, "evidenceIndex") && !evidenceIndexShape(manifest.evidenceIndex)) findings.push("AB-EVIDENCE-INDEX");
  findings.push(...followUpFindings(root, manifest));
  if (!findings.includes("AB-MANIFEST")) findings.push(...runAuditManifestFindings(root, manifest));
  return Object.freeze({ schema: "pipeline.audit-bundle-verification.v1", status: findings.length ? "invalid" : "verified", candidate: manifest.candidate ?? null, findings: Object.freeze(findings) });
}
function manifestKeys(manifest, hasReadme) { return ["schema", "bundleId", "candidate", "effectivePolicySha256", "artifacts", ...optionalKeys(manifest), ...(hasReadme ? ["readmeSha256"] : [])]; }
// Q3: every carried evidence item must name an artifact the manifest lists, and the carried trace report must be bound to
// the manifest's own candidate -- a bundle cannot present another commit's trace as its evidence.
function evidenceFindings(root, manifest) {
  const findings = []; const listed = new Set(Array.isArray(manifest.artifacts) ? manifest.artifacts.filter((entry) => entry !== null && typeof entry === "object").map((entry) => entry.path) : []);
  for (const item of manifest.evidence.items) {
    if (item.bundlePath !== null && !listed.has(item.bundlePath)) { findings.push(`AB-EVIDENCE-ITEM ${item.item}`); continue; }
    if (item.item === "dispatch-projection" && item.bundlePath !== null) {
      let bytes = null; try { bytes = readFileSync(join(root, item.bundlePath)); } catch { bytes = null; }
      if (bytes === null || !dispatchProjectionHolds(bytes)) findings.push("AB-DISPATCH-PROJECTION");
      else findings.push(...localRawDispatchFindings(root, manifest, bytes));
    }
    // C28c: the SBOM record must be a valid close record whose carried documents are exactly those it names, by digest; each document must hold its profile.
    if (item.item === "sbom" && item.bundlePath !== null) {
      let record = null; try { record = parseStrictJson(readFileSync(join(root, item.bundlePath))); } catch { record = null; }
      const artifactDigest = (path) => (Array.isArray(manifest.artifacts) ? manifest.artifacts.find((entry) => entry?.path === path)?.sha256 : undefined);
      if (!sbomCloseRecordShape(record) || item.code !== (record.status === "complete" ? null : record.code) || !Object.values(SBOM_CLOSE_CODES).includes(record.code)) findings.push("AB-SBOM");
      else for (const document of record.documents) {
        const named = manifest.evidence.items.find((entry) => entry.item === `sbom-document:${document.format}`);
        if (named === undefined || named.bundlePath === null || artifactDigest(named.bundlePath) !== document.sha256) findings.push(`AB-SBOM-DOCUMENT ${document.format}`);
      }
      // A signed override: the carried request and proof must verify offline and bind exactly the findings and the key the record names.
      if (sbomCloseRecordShape(record) && record.status === "overridden") {
        const carried = (part) => { const entry = manifest.evidence.items.find((candidateItem) => candidateItem.item === `sbom-override:${part}`); try { return entry?.bundlePath ? parseStrictJson(readFileSync(join(root, entry.bundlePath))) : null; } catch { return null; } };
        if (verifySbomOverrideEvidence({ record, request: carried("request"), proof: carried("proof") }) !== true) findings.push("AB-SBOM-OVERRIDE");
      }
    }
    if (item.item.startsWith("sbom-document:") && item.bundlePath !== null) {
      const format = item.item.slice("sbom-document:".length); let payload = null; try { payload = parseStrictJson(readFileSync(join(root, item.bundlePath))); } catch { payload = null; }
      if (!SBOM_DOCUMENT_FORMATS.includes(format) || payload === null || validateSbomPayload(format, payload).valid !== true) findings.push(`AB-SBOM-DOCUMENT ${format}`);
    }
    if (item.item === "approval-trace" && item.bundlePath !== null) {
      let report = null; try { report = parseStrictJson(readFileSync(join(root, item.bundlePath))); } catch { report = null; }
      if (report?.schema !== TRACE_SCHEMA || !sameCandidate(report.candidate, manifest.candidate ?? {}) || report.status !== manifest.evidence.traceStatus) findings.push("AB-EVIDENCE-TRACE-CANDIDATE");
    }
  }
  return findings;
}

export async function verifyAuditBundle(options = {}) { return verifyAuditBundleSync(options); }

async function signatureRequest(bundleRoot) {
  const root = resolve(bundleRoot ?? ""); let bytes; let manifest;
  try { bytes = await readFile(join(root, "manifest.json")); manifest = parseStrictJson(bytes); } catch { fail("AB-SIGNATURE-MANIFEST"); }
  const hasExport = hasExportMetadata(manifest);
  const hasReadme = Object.hasOwn(manifest, "readmeSha256");
  if (!exact(manifest, manifestKeys(manifest, hasReadme)) || (Object.hasOwn(manifest, "evidence") && !evidenceShape(manifest.evidence)) || manifest.schema !== "pipeline.audit-bundle-manifest.v1" || !BUNDLE_ID.test(manifest.bundleId) || !exact(manifest.candidate, ["commit", "tree"]) || !OID.test(manifest.candidate.commit) || !OID.test(manifest.candidate.tree) || !SHA.test(manifest.effectivePolicySha256) || (hasReadme && !SHA.test(manifest.readmeSha256)) || (hasExport && !exportMetadataShape(manifest.exportMetadata))) fail("AB-SIGNATURE-MANIFEST");
  return Object.freeze({ schema: "pipeline.audit-bundle-signature-request.v1", bundleId: manifest.bundleId, manifestSha256: digest(bytes), candidate: Object.freeze({ ...manifest.candidate }), effectivePolicySha256: manifest.effectivePolicySha256 });
}

/** Return a provider-neutral signing request; no key or key location enters the bundle. */
export async function planAuditBundleSignature({ bundleRoot, algorithm, signerKeyId } = {}) {
  if (!KEY_ID.test(algorithm ?? "") || !KEY_ID.test(signerKeyId ?? "")) fail("AB-SIGNATURE-REQUEST");
  return Object.freeze({ ...(await signatureRequest(bundleRoot)), algorithm, signerKeyId });
}

/** Attach one create-only provider signature to an unchanged bundle manifest. */
export async function signAuditBundle({ bundleRoot, request, sign } = {}) {
  if (!exact(request, ["schema", "bundleId", "manifestSha256", "candidate", "effectivePolicySha256", "algorithm", "signerKeyId"]) || request.schema !== "pipeline.audit-bundle-signature-request.v1" || !SHA.test(request.manifestSha256) || !KEY_ID.test(request.algorithm) || !KEY_ID.test(request.signerKeyId) || typeof sign !== "function") fail("AB-SIGNATURE-REQUEST");
  const root = resolve(bundleRoot ?? ""); const current = await signatureRequest(root);
  if (canonicalizeJson({ ...current, algorithm: request.algorithm, signerKeyId: request.signerKeyId }) !== canonicalizeJson(request)) fail("AB-SIGNATURE-PREIMAGE");
  const response = await sign(Object.freeze({ ...request }));
  if (!exact(response, ["signature", "algorithm", "signerKeyId"]) || !SIGNATURE.test(response.signature) || response.algorithm !== request.algorithm || response.signerKeyId !== request.signerKeyId) fail("AB-SIGNATURE-PROVIDER");
  const record = { schema: "pipeline.audit-bundle-signature.v1", bundleId: request.bundleId, manifestSha256: request.manifestSha256, candidate: request.candidate, effectivePolicySha256: request.effectivePolicySha256, algorithm: request.algorithm, signerKeyId: request.signerKeyId, signature: response.signature, assurance: "cryptographic-binding-only" };
  const target = join(root, "signature.json"); try { await lstat(target); fail("AB-SIGNATURE-EXISTS"); } catch (error) { if (error?.code !== "ENOENT") throw error; }
  await writeFile(target, `${canonicalizeJson(record)}\n`, { encoding: "utf8", flag: "wx", mode: 0o644 });
  return Object.freeze({ schema: "pipeline.audit-bundle-signature-receipt.v1", status: "signed", manifestSha256: request.manifestSha256, signerKeyId: request.signerKeyId, assurance: "cryptographic-binding-only" });
}

/** Verify a signature through a supplied provider without turning it into identity or authority. */
export async function verifyAuditBundleSignature({ bundleRoot, verify } = {}) {
  if (typeof verify !== "function") fail("AB-SIGNATURE-VERIFY-REQUEST"); const root = resolve(bundleRoot ?? ""); let record;
  try { record = parseStrictJson(await readFile(join(root, "signature.json"))); } catch { return Object.freeze({ schema: "pipeline.audit-bundle-signature-verification.v1", status: "unavailable", assurance: "none" }); }
  if (!exact(record, ["schema", "bundleId", "manifestSha256", "candidate", "effectivePolicySha256", "algorithm", "signerKeyId", "signature", "assurance"]) || record.schema !== "pipeline.audit-bundle-signature.v1" || !SHA.test(record.manifestSha256) || !KEY_ID.test(record.algorithm) || !KEY_ID.test(record.signerKeyId) || !SIGNATURE.test(record.signature) || record.assurance !== "cryptographic-binding-only") return Object.freeze({ schema: "pipeline.audit-bundle-signature-verification.v1", status: "invalid", assurance: "none" });
  let request; try { request = await signatureRequest(root); } catch { return Object.freeze({ schema: "pipeline.audit-bundle-signature-verification.v1", status: "invalid", assurance: "none" }); }
  if (record.manifestSha256 !== request.manifestSha256 || record.bundleId !== request.bundleId || canonicalizeJson(record.candidate) !== canonicalizeJson(request.candidate) || record.effectivePolicySha256 !== request.effectivePolicySha256) return Object.freeze({ schema: "pipeline.audit-bundle-signature-verification.v1", status: "invalid", assurance: "none" });
  const provider = await verify(Object.freeze({ ...record }));
  if (!exact(provider, ["verified"]) || typeof provider.verified !== "boolean") fail("AB-SIGNATURE-VERIFY-PROVIDER");
  return Object.freeze({ schema: "pipeline.audit-bundle-signature-verification.v1", status: provider.verified ? "verified" : "invalid", assurance: provider.verified ? "cryptographic-binding-only" : "none", manifestSha256: record.manifestSha256, signerKeyId: record.signerKeyId });
}

// ---- C75 W (closest accepted criterion AC-264; Codex greenfield report P1): the versioned, data-minimised audit manifest of one feature run. --------------------------------------------------------------------
// It lives here, not in a sibling module: this file is a guard-maintenance-window kernel path and the kernel's import closure may only grow by kernel paths. The export to an evidence store and the readback are in
// lib/run-audit-manifest.mjs, which re-exports this API. The manifest is a pure function of explicit inputs (no clock, no host path, no user name, no transcript or prompt text): the bundle plan and the optional run facts
// a caller read from the usage ledger (`runSummaryOfAudit(...).run`, never a second transcript reader). Every accepted fact is closed by a pattern below, so nothing free-form can enter. A figure nobody supplied is `null` with a typed reason.
export const RUN_AUDIT_MANIFEST_SCHEMA = "pipeline.run-audit-manifest.v1"; export const RUN_AUDIT_MANIFEST_FILE = "run-audit-manifest.json";
export const RUN_AUDIT_PHASES = Object.freeze(["Setup", "Design/Plan", "Implementation", "Verify", "Review", "Close"]);
const RAM_KINDS = ["plan-approval", "verify", "security", "critic", "acceptance", "push"]; const RAM_ROLES = ["elephant", "goldfish", "critic", "readiness", "browser-verifier", "unclassified"]; const RAM_TOKENS = ["input", "cacheRead", "cacheWrite", "output"];
const RAM_TIME = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,9})?Z$/u; const RAM_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u; const RAM_REASON = /^[A-Za-z][A-Za-z0-9:._-]{0,95}$/u;
const RAM_RUNNER = /^[a-z][a-z-]{0,31}$/u; const RAM_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/+-]{0,127}$/u; const RAM_PATH = /^(?:artifacts\/[0-9]{3}-[a-z-]+|proofs\/[0-9]{3}-[a-z-]+\.json)$/u;
const ramObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const ramCount = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);
// The ledger names the counters input / output / cacheWrite / cacheRead; the manifest orders them in / cache read / cache write / out. All four null reads as no counters.
function ramTokens(value) { if (!ramObject(value)) return null; const tokens = Object.fromEntries(RAM_TOKENS.map((key) => [key, ramCount(value[key])])); return RAM_TOKENS.some((key) => tokens[key] !== null) ? tokens : null; }
// The role of an agent type by face value, the rule of usage-ledger-core's roleOfAgentType (copied: the kernel must not load the ledger module for three regular expressions).
function ramAgentRole(value) { const name = typeof value === "string" ? value.replace(/^pipeline-core:/u, "") : ""; return /^goldfish-[a-z0-9-]+$/u.test(name) ? "goldfish" : name === "critic" || name === "critic-high-risk" ? "critic" : name === "readiness-reviewer" ? "readiness" : name === "browser-verifier" ? "browser-verifier" : "unclassified"; }
function ramPluginVersion(runner = null) {
  const paths = runner === "codex" ? ["../.codex-plugin/plugin.json", "../.claude-plugin/plugin.json"]
    : runner === "antigravity" ? ["../plugin.json", "../.claude-plugin/plugin.json"]
    : ["../.claude-plugin/plugin.json"];
  for (const rel of paths) {
    try {
      const version = JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8")).version;
      if (typeof version === "string" && /^[0-9A-Za-z.+_-]{1,64}$/u.test(version)) return version;
    } catch { /* fall back to claude manifest */ }
  }
  return null;
}
function ramPhase(name, supplied) {
  const entry = ramObject(supplied) ? supplied : {}; const time = (value) => (typeof value === "string" && RAM_TIME.test(value) ? value : null);
  const start = time(entry.start); const end = time(entry.end); const netAgentMs = ramCount(entry.netAgentMs);
  return { phase: name, start, end, netAgentMs, reason: netAgentMs !== null ? null : start === null && end === null ? "phase-timing-not-supplied" : "net-agent-time-not-observed" };
}
function ramAssemble({ featureId, candidate, receipts, dispatches, criticRounds, pluginVersion }, facts, refused) {
  const given = ramObject(facts) ? facts : {}; const ledger = ramObject(given.ledger) && Array.isArray(given.ledger.roles) ? given.ledger : null;
  const totals = (ledger?.roles ?? []).filter((entry) => ramObject(entry) && RAM_ROLES.includes(entry.role === "main" ? "elephant" : entry.role)).map((entry) => {
    const sessions = ramCount(entry.sessions) ?? 0; const tokens = ramTokens(entry.tokens);
    return { role: entry.role === "main" ? "elephant" : entry.role, sessions, tokens, reason: tokens !== null ? null : sessions === 0 ? "no-session-of-this-role" : "tokens-not-in-audit-digest" };
  }).sort((a, b) => RAM_ROLES.indexOf(a.role) - RAM_ROLES.indexOf(b.role));
  const fixed = (role, id) => { const total = totals.find((entry) => entry.role === role); return { role, id, model: null, tokens: total?.tokens ?? null, unobserved: total?.tokens ? null : ledger === null ? (refused ? "run-facts-refused" : "ledger-not-supplied") : total?.reason ?? "tokens-not-in-audit-digest" }; };
  const roles = [fixed("elephant", "main-session"), fixed("readiness", "readiness-reviewer")];
  for (const dispatch of dispatches) if (ramObject(dispatch) && typeof dispatch.taskId === "string" && RAM_ID.test(dispatch.taskId)) roles.push({ role: ramAgentRole(dispatch.agentType), id: dispatch.taskId, model: { declared: typeof dispatch.model === "string" && RAM_MODEL.test(dispatch.model) ? dispatch.model : null, observed: null }, tokens: null, unobserved: "no-token-counters-in-dispatch-record" });
  for (const round of criticRounds) if (typeof round === "string" && RAM_ID.test(round)) roles.push({ role: "critic", id: round, model: null, tokens: null, unobserved: "critic-round-model-and-counters-not-in-bundle" });
  roles.sort((a, b) => RAM_ROLES.indexOf(a.role) - RAM_ROLES.indexOf(b.role) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const runner = typeof given.runner === "string" && RAM_RUNNER.test(given.runner) ? given.runner : null;
  const phases = RUN_AUDIT_PHASES.map((name) => ramPhase(name, ramObject(given.phases) ? given.phases[name] : undefined));
  const extraReasons = [
    ...(roles.some((entry) => entry.role !== "elephant" && entry.unobserved !== null) ? ["child-tokens-unobserved"] : []),
    ...(phases.some((entry) => entry.netAgentMs === null) ? ["phase-timings-unobserved"] : []),
    ...(roles.some((entry) => entry.role === "readiness" && entry.model === null) ? ["readiness-model-unobserved"] : []),
  ];
  const mergedReasons = ledger === null ? [] : [...new Set([
    ...(Array.isArray(ledger.incompleteReasons) ? ledger.incompleteReasons.filter((reason) => typeof reason === "string" && RAM_REASON.test(reason)) : []),
    ...extraReasons,
  ])].sort();
  return {
    schema: RUN_AUDIT_MANIFEST_SCHEMA, featureId, candidate: { commit: candidate?.commit, tree: candidate?.tree }, runner, runnerReason: runner !== null ? null : refused ? "run-facts-refused" : given.runner === undefined || given.runner === null ? "runner-not-supplied" : "runner-refused",
    pluginVersion: typeof pluginVersion === "string" ? pluginVersion : null, phases, roles,
    ledger: ledger === null ? null : { completeness: mergedReasons.length === 0 && ledger.completeness === "complete" ? "complete" : "partial", incompleteReasons: mergedReasons, sessionTotals: totals },
    receipts: receipts.filter((entry) => ramObject(entry) && RAM_KINDS.includes(entry.kind) && RAM_PATH.test(entry.path) && SHA.test(entry.sha256)).map(({ kind, path, sha256 }) => ({ kind, path, sha256 })).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
  };
}
const ramWithDigest = (value) => ({ ...value, manifestSha256: canonicalSha256(value) });
const RAM_BASE_KEYS = ["schema", "featureId", "candidate", "runner", "runnerReason", "pluginVersion", "phases", "roles", "ledger", "receipts", "manifestSha256"];
const ramKeys = (value) => (ramObject(value) ? [...RAM_BASE_KEYS, ...["revision", "publication"].filter((key) => Object.hasOwn(value, key))] : RAM_BASE_KEYS);
const ramPublicationOk = (value) => exact(value, ["commit", "status", "recordedAt"]) && OID.test(value.commit ?? "") && value.status === "confirmed" && typeof value.recordedAt === "string" && RAM_TIME.test(value.recordedAt);
const ramReceiptOk = (entry) => ramObject(entry) && RAM_KINDS.includes(entry.kind) && typeof entry.path === "string" && RAM_PATH.test(entry.path) && typeof entry.sha256 === "string" && SHA.test(entry.sha256);
/**
 * C75 AD (PO tile 2026-12-03, A8): the next revision of a run manifest after the push. The first build's facts stay; `receipts` are added by path (a path the manifest already lists is replaced), `publication` is the push fact
 * `{ commit, status: "confirmed", recordedAt }` (dropped when it does not hold), `revision` the counter from 2, and the self-digest is recomputed. Null when the result would not validate: it never returns what its own verifier rejects.
 */
export function reviseRunAuditManifest(manifest, { revision, receipts = [], publication = null } = {}) {
  if (!ramObject(manifest) || !Number.isSafeInteger(revision) || revision < 2) return null;
  const { manifestSha256: _digest, revision: _revision, publication: _publication, receipts: listed, ...rest } = manifest;
  const merged = new Map(); for (const entry of [...(Array.isArray(listed) ? listed : []), ...(Array.isArray(receipts) ? receipts : [])]) if (ramReceiptOk(entry)) merged.set(entry.path, { kind: entry.kind, path: entry.path, sha256: entry.sha256 });
  const value = ramWithDigest({ ...rest, revision, ...(ramPublicationOk(publication) ? { publication: { commit: publication.commit, status: publication.status, recordedAt: publication.recordedAt } } : {}), receipts: [...merged.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) });
  return validateRunAuditManifest(value).ok ? value : null;
}
/**
 * The manifest of one run. `receipts`: [{ kind, path, sha256 }]; `dispatches`: [{ taskId, agentType, model }]; `criticRounds`: [packet id]; `runFacts`: { runner, phases: { <phase>: { start, end, netAgentMs } }, ledger: <usage-ledger run> }.
 * It never returns a manifest its own verifier rejects: when the one built from the facts does not validate, the facts are dropped and the reasons say so (`run-facts-refused`).
 */
export function buildRunAuditManifest({ featureId, candidate, receipts = [], dispatches = [], criticRounds = [], runFacts = null, pluginVersion = null } = {}) {
  const input = { featureId, candidate, receipts, dispatches, criticRounds, pluginVersion }; const full = ramWithDigest(ramAssemble(input, runFacts, false));
  return runFacts === null || validateRunAuditManifest(full).ok ? full : ramWithDigest(ramAssemble(input, null, true));
}
export const runAuditManifestBytes = (manifest) => Buffer.from(`${canonicalizeJson(manifest)}\n`, "utf8");
/** { ok, findings } for a parsed manifest: exact shape, the own digest, and no private absolute path. Machine-independent (nothing here depends on who runs it). */
export function validateRunAuditManifest(value) {
  const tokensOk = (tokens) => exact(tokens, RAM_TOKENS) && RAM_TOKENS.every((key) => tokens[key] === null || ramCount(tokens[key]) !== null);
  const roleOk = (role) => exact(role, ["role", "id", "model", "tokens", "unobserved"]) && RAM_ROLES.includes(role.role) && typeof role.id === "string" && RAM_ID.test(role.id)
    && (role.model === null || (exact(role.model, ["declared", "observed"]) && [role.model.declared, role.model.observed].every((name) => name === null || (typeof name === "string" && RAM_MODEL.test(name)))))
    && (role.tokens === null || tokensOk(role.tokens)) && (role.unobserved === null ? role.tokens !== null : typeof role.unobserved === "string" && RAM_REASON.test(role.unobserved));
  const ledgerOk = (ledger) => ledger === null || (exact(ledger, ["completeness", "incompleteReasons", "sessionTotals"]) && ["complete", "partial"].includes(ledger.completeness) && Array.isArray(ledger.incompleteReasons) && ledger.incompleteReasons.every((reason) => RAM_REASON.test(reason))
    && Array.isArray(ledger.sessionTotals) && ledger.sessionTotals.every((entry) => exact(entry, ["role", "sessions", "tokens", "reason"]) && RAM_ROLES.includes(entry.role) && ramCount(entry.sessions) !== null && (entry.tokens === null || tokensOk(entry.tokens)) && (entry.reason === null || RAM_REASON.test(entry.reason))));
  const phasesOk = (phases) => Array.isArray(phases) && phases.length === RUN_AUDIT_PHASES.length && phases.every((entry, index) => exact(entry, ["phase", "start", "end", "netAgentMs", "reason"]) && entry.phase === RUN_AUDIT_PHASES[index]
    && [entry.start, entry.end].every((time) => time === null || (typeof time === "string" && RAM_TIME.test(time))) && (entry.netAgentMs === null || ramCount(entry.netAgentMs) !== null) && (entry.reason === null ? entry.netAgentMs !== null : RAM_REASON.test(entry.reason)));
  const findings = [];
  // C75 AD (A8): `revision` (an integer from 2; the first build carries no key) and `publication` (the push fact of a revision) are optional keys, so every existing manifest keeps its shape and bytes.
  const revisionOk = !ramObject(value) || !Object.hasOwn(value, "revision") || (Number.isSafeInteger(value.revision) && value.revision >= 2);
  const publicationOk = !ramObject(value) || !Object.hasOwn(value, "publication") || (Object.hasOwn(value, "revision") && ramPublicationOk(value.publication));
  if (!exact(value, ramKeys(value)) || !revisionOk || !publicationOk || value.schema !== RUN_AUDIT_MANIFEST_SCHEMA || typeof value.featureId !== "string" || !BUNDLE_ID.test(value.featureId)
    || !exact(value.candidate, ["commit", "tree"]) || !OID.test(value.candidate.commit ?? "") || !OID.test(value.candidate.tree ?? "") || (value.runner !== null && !RAM_RUNNER.test(value.runner ?? "")) || (value.runner === null) !== (value.runnerReason !== null) || (value.runnerReason !== null && !RAM_REASON.test(value.runnerReason))
    || !phasesOk(value.phases) || !Array.isArray(value.roles) || !value.roles.every(roleOk) || !ledgerOk(value.ledger) || !Array.isArray(value.receipts)
    || !value.receipts.every((entry) => exact(entry, ["kind", "path", "sha256"]) && RAM_KINDS.includes(entry.kind) && RAM_PATH.test(entry.path) && SHA.test(entry.sha256))) findings.push("shape");
  else {
    const { manifestSha256, ...rest } = value;
    try { if (manifestSha256 !== canonicalSha256(rest)) findings.push("digest"); denyPrivateAbsolutePaths(value, "manifest"); } catch (error) { findings.push(error?.code === "record-private-path" ? "private-path" : "digest"); }
  }
  return { ok: findings.length === 0, findings };
}
/** The parsed manifest of exactly these bytes (canonical form, valid, own digest holds), or null. */
export function parseRunAuditManifest(bytes) { try { const value = parseStrictJson(bytes); return validateRunAuditManifest(value).ok && Buffer.compare(runAuditManifestBytes(value), Buffer.from(bytes)) === 0 ? value : null; } catch { return null; } }
// The receipts a bundle plan carried, by their path IN the bundle and their digest (never the repository source path: evidence/verify-latest.json and scratch/ requests change or vanish later).
const RAM_ITEM_KIND = { "verify-record": "verify", "verify-latest": "verify", "security-scan": "security", "security-record": "security", "critic-report": "critic", "critic-addendum": "critic", "critic-released-rounds": "critic", "approval-trace": "acceptance", "approval-record": "acceptance", "approval-request": "acceptance" };
const ramProofKind = (kind) => (kind === "plan-approval" || kind === "mini-plan-approval" ? "plan-approval" : kind === "push" || kind === "release" ? "push" : "acceptance");
export function receiptsOfBundlePlan(plan) {
  const byPath = new Map(); const digests = new Map((plan.artifacts ?? []).map((entry) => [entry.bundlePath, entry.sha256]));
  for (const item of plan.evidence?.items ?? []) {
    const [base, suffix] = item.item.split(":"); const kind = base === "approval-proofs" ? ramProofKind(suffix) : RAM_ITEM_KIND[base];
    if (item.status === "carried" && kind !== undefined && digests.has(item.bundlePath)) byPath.set(item.bundlePath, { kind, path: item.bundlePath, sha256: digests.get(item.bundlePath) });
  }
  for (const entry of plan.proofs ?? []) byPath.set(entry.bundlePath, { kind: ramProofKind(entry.kind), path: entry.bundlePath, sha256: entry.sha256 });
  return [...byPath.values()];
}
// The bytes the bundle step writes. Total, so a fault here never leaves a half-built bundle behind (the directory is create-only): the bundle's copied dispatch projection gives the dispatch ids and declared models.
function runAuditManifestForBuild({ plan, output, runFacts }) {
  const base = { featureId: plan.bundleId, candidate: plan.candidate, pluginVersion: ramPluginVersion(runFacts?.runner ?? null), runFacts };
  try {
    const projection = plan.evidence?.items?.find((item) => item.item === "dispatch-projection" && item.status === "carried"); let dispatches = [];
    try { dispatches = parseStrictJson(readFileSync(join(output, projection.bundlePath))).dispatches.map((entry) => ({ taskId: entry.taskId, agentType: entry.record?.agentType, model: entry.record?.model })); } catch { dispatches = []; }
    return runAuditManifestBytes(buildRunAuditManifest({ ...base, receipts: receiptsOfBundlePlan(plan), dispatches, criticRounds: (plan.evidence?.items ?? []).filter((item) => item.item.startsWith("critic-report:")).map((item) => item.item.slice("critic-report:".length)) }));
  } catch { return runAuditManifestBytes(buildRunAuditManifest({ ...base, runFacts: null })); }
}
/** Findings for the verifier: none when the bundle carries no run manifest (older bundles); otherwise the manifest must hold, belong to this bundle and list the bytes the bundle holds. */
function runAuditManifestFindings(bundleRoot, bundleManifest) {
  let bytes; try { bytes = readFileSync(join(bundleRoot, RUN_AUDIT_MANIFEST_FILE)); } catch (error) { return error?.code === "ENOENT" ? [] : ["AB-RUN-MANIFEST"]; }
  const manifest = parseRunAuditManifest(bytes);
  if (manifest === null || manifest.featureId !== bundleManifest.bundleId || manifest.candidate.commit !== bundleManifest.candidate?.commit || manifest.candidate.tree !== bundleManifest.candidate?.tree) return ["AB-RUN-MANIFEST"];
  return manifest.receipts.filter((receipt) => { try { return digest(readFileSync(join(bundleRoot, receipt.path))) !== receipt.sha256; } catch { return true; } }).map((receipt) => `AB-RUN-MANIFEST-RECEIPT ${receipt.path}`);
}
/** GF17-7: compact, deterministic machine-readable feature audit index derived from a run-audit-manifest.v1 object. */
export function buildFeatureAuditIndex(manifest) {
  if (!ramObject(manifest) || manifest.schema !== RUN_AUDIT_MANIFEST_SCHEMA) return null;
  const receiptsByKind = {};
  for (const receipt of [...(manifest.receipts ?? [])].sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    if (ramObject(receipt) && typeof receipt.kind === "string") (receiptsByKind[receipt.kind] ??= []).push({ path: receipt.path, sha256: receipt.sha256 });
  }
  const rolesSummary = {};
  for (const role of RAM_ROLES) {
    const entries = (manifest.roles ?? []).filter((entry) => entry?.role === role);
    if (entries.length === 0) continue;
    const total = (manifest.ledger?.sessionTotals ?? []).find((entry) => entry?.role === role);
    rolesSummary[role] = { entries: entries.length, sessions: total?.sessions ?? null, tokens: total?.tokens ?? entries.find((entry) => entry.tokens !== null)?.tokens ?? null, unobservedCount: entries.filter((entry) => entry.unobserved !== null).length };
  }
  return {
    schema: "pipeline.feature-audit-index.v1", featureId: manifest.featureId ?? null,
    candidate: manifest.candidate ? { commit: manifest.candidate.commit ?? null, tree: manifest.candidate.tree ?? null } : null,
    runner: manifest.runner ?? null, pluginVersion: manifest.pluginVersion ?? null, manifestSha256: manifest.manifestSha256 ?? null,
    completeness: manifest.ledger?.completeness ?? "partial",
    incompleteReasons: Array.isArray(manifest.ledger?.incompleteReasons) ? [...manifest.ledger.incompleteReasons].sort() : ["ledger-not-supplied"],
    receiptsByKind, rolesSummary,
    publication: ramObject(manifest.publication) ? { commit: manifest.publication.commit, status: manifest.publication.status, recordedAt: manifest.publication.recordedAt } : null,
  };
}
