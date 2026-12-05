// SPDX-License-Identifier: SUL-1.0
/**
 * C75 W (closest accepted criterion AC-264; Codex greenfield report P1): the export of the run audit manifest to an evidence store OUTSIDE the repository working tree and the readback the release shows.
 * The manifest itself (schema `pipeline.run-audit-manifest.v1`, its builder, validator and the bundle step that writes it) is in lib/audit-bundle.mjs, a kernel path, and is re-exported here.
 * The store is content-addressed (`objects/<sha256>` for each receipt, `runs/<feature>/<commit>/run-audit-manifest.json` for the manifest); a different byte sequence under an existing name is refused, never overwritten.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { RUN_AUDIT_MANIFEST_FILE, parseRunAuditManifest, reviseRunAuditManifest, runAuditManifestBytes } from "./audit-bundle.mjs";
import { canonicalSha256, parseStrictJson } from "./governance-event.mjs";
import { ensurePrivateDirectory } from "./private-boundary.mjs";

export { RUN_AUDIT_MANIFEST_FILE, RUN_AUDIT_MANIFEST_SCHEMA, RUN_AUDIT_PHASES, buildRunAuditManifest, parseRunAuditManifest, receiptsOfBundlePlan, reviseRunAuditManifest, runAuditManifestBytes, validateRunAuditManifest } from "./audit-bundle.mjs";
export const RUN_AUDIT_READBACK_SCHEMA = "pipeline.run-audit-readback.v1"; export const RUN_AUDIT_REBUILD_SCHEMA = "pipeline.run-audit-rebuild.v1";
const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u; const FEATURE = /^[a-z][a-z0-9-]{2,63}$/u;
const SCRIPT = fileURLToPath(new URL("../scripts/audit-bundle.mjs", import.meta.url));
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

function refuse(code, message, repair) { const error = new Error(`${message}; repair: ${repair}`); error.code = code; error.repair = repair; throw error; }
const inside = (parent, child) => { const path = relative(parent, child); return path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path)); };
// The store directory, physically resolved (a symlink into the repository is the repository): absolute, never the repository or inside it. It need not exist yet.
function checkedStore(repo, to) {
  const flag = "the store directory";
  if (typeof to !== "string" || to === "" || !isAbsolute(to) || /[\u0000-\u001f\u007f]/u.test(to)) refuse("RAM-STORE-NOT-ABSOLUTE", `${flag} must be an absolute path`, "pass an absolute directory of an evidence store outside the repository, for example a directory on another volume or a shared evidence location");
  let probe = resolve(to); const tail = [];
  for (;;) { try { probe = realpathSync(probe); break; } catch { const parent = resolve(probe, ".."); if (parent === probe) break; tail.unshift(basename(probe)); probe = parent; } }
  const physical = join(probe, ...tail);
  if (inside(repo, physical)) refuse("RAM-STORE-INSIDE-REPO", `${flag} resolves inside the repository working tree, so it is no independent evidence store`, "choose an absolute directory outside the repository (a sibling or another volume) and run the same command again");
  try { if (!statSync(physical).isDirectory()) refuse("RAM-STORE-NOT-DIRECTORY", `${flag} names a file, not a directory`, "pass a directory (it is created when it does not exist) and run the same command again"); } catch (error) { if (error?.code === "RAM-STORE-NOT-DIRECTORY") throw error; }
  return physical;
}
// C75 AK2: the audit store resolver lives in lib/audit-store-resolve.mjs (a kernel-safe module push-init can import); re-exported here so every caller is unchanged.
export { resolveAuditStore } from "./audit-store-resolve.mjs";
const regular = (path) => { try { const info = lstatSync(path); return info.isFile() && !info.isSymbolicLink(); } catch { return false; } };
function bundlesOf(repo) {
  const found = []; const dirs = (path) => { try { return readdirSync(path, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort(); } catch { return []; } };
  for (const feature of dirs(join(repo, "audit-bundles"))) for (const commit of dirs(join(repo, "audit-bundles", feature))) {
    const dir = join(repo, "audit-bundles", feature, commit);
    if (FEATURE.test(feature) && OID.test(commit) && regular(join(dir, RUN_AUDIT_MANIFEST_FILE))) found.push({ feature, commit, dir });
  }
  return found;
}
const runPath = (run) => join("runs", run.feature, run.commit, RUN_AUDIT_MANIFEST_FILE);
const objectPath = (sha) => join("objects", sha);
const verifyRepair = (run) => `node ${SCRIPT} verify --bundle audit-bundles/${run.feature}/${run.commit}`;

// C75 AD (PO tile 2026-12-03, A8): the revisions after the first (a rebuild after the push adds the late receipts) are kept in the repository's PRIVATE git directory, `<git common dir>/agent-pipeline/run-audit-manifests/<feature>/<commit>/run-audit-manifest-NNN.json`,
// never in the working tree: the committed first revision stays byte for byte, no commit follows the push and no signed approval is touched. In the store a revision sits beside the first one under its own name and is content-addressed like it.
const REVISION_FILE = /^run-audit-manifest-([0-9]{3})\.json$/u; const revisionName = (revision) => `run-audit-manifest-${String(revision).padStart(3, "0")}.json`;
function gitCommonDir(repo) { const run = spawnSync("git", ["-C", repo, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8", shell: false, timeout: 15_000, stdio: ["ignore", "pipe", "pipe"] }); const text = run.status === 0 ? String(run.stdout).trim() : ""; return text === "" ? null : text; }
const localRevisionDir = (common, run) => join(common, "agent-pipeline", "run-audit-manifests", run.feature, run.commit);
function localRevisions(common, run) {
  if (common === null) return [];
  const dir = localRevisionDir(common, run); let names = []; try { names = readdirSync(dir); } catch { names = []; }
  return names.map((name) => REVISION_FILE.exec(name)).filter((match) => match !== null && regular(join(dir, match[0]))).map((match) => ({ revision: Number(match[1]), name: match[0], bytes: readFileSync(join(dir, match[0])) })).sort((a, b) => a.revision - b.revision);
}

// Everything one run would write, checked before any byte of it is written: its manifests (the first and every local revision) must hold, every receipt must still have the listed digest, and no existing store entry may differ.
function stageRun(run, store, revisions = []) {
  const bytes = readFileSync(join(run.dir, RUN_AUDIT_MANIFEST_FILE));
  const manifests = [{ path: runPath(run), bytes, label: "" }, ...revisions.map((entry) => ({ path: join("runs", run.feature, run.commit, entry.name), bytes: entry.bytes, label: ` (${entry.name})`, revision: entry.revision }))];
  const planned = new Map();
  for (const item of manifests) {
    const manifest = parseRunAuditManifest(item.bytes);
    if (manifest === null || (item.revision !== undefined && manifest.revision !== item.revision)) refuse("RAM-MANIFEST-INVALID", `the run audit manifest of ${run.feature}/${run.commit}${item.label} does not hold (shape, digest or host path)`, verifyRepair(run));
    for (const receipt of manifest.receipts) {
      let receiptBytes = null; try { receiptBytes = readFileSync(join(run.dir, receipt.path)); } catch { receiptBytes = null; }
      if (receiptBytes === null || digest(receiptBytes) !== receipt.sha256) refuse("RAM-RECEIPT-DRIFT", `receipt ${receipt.path} of ${run.feature}/${run.commit} no longer has the digest the manifest lists`, verifyRepair(run));
      planned.set(objectPath(receipt.sha256), { path: objectPath(receipt.sha256), bytes: receiptBytes });
    }
  }
  for (const item of manifests) planned.set(item.path, { path: item.path, bytes: item.bytes });
  return [...planned.values()].map((item) => { let existing = null; try { existing = readFileSync(join(store, item.path)); } catch { existing = null; } return { ...item, existing }; }).map((item) => {
    if (item.existing !== null && Buffer.compare(item.existing, item.bytes) !== 0) refuse("RAM-STORE-CONFLICT", `the store already holds different bytes under ${item.path.split(sep).join("/")}`, "the existing entry was kept; export into a new, empty store directory, or inspect the difference with the readback verb");
    return item;
  });
}

/**
 * Copy the run manifest of every bundle under audit-bundles/ and the receipts it lists into the store. Best effort per run: a run that does not hold is listed under `refused` with its code and repair and the
 * others are exported (`status: "partial"`); only when no run is exportable is the first refusal thrown. Each run's manifest lands after its receipts.
 */
export function exportRunAuditManifests({ root, to }) {
  const repo = realpathSync(resolve(root)); const store = checkedStore(repo, to); const runs = bundlesOf(repo); const common = gitCommonDir(repo);
  if (runs.length === 0) refuse("RAM-NO-RUN-MANIFEST", "no bundle under audit-bundles/ carries a run audit manifest", `close the feature with \`node ${join(dirname(SCRIPT), "finish-feature.mjs")} --one-shot ...\`, whose bundle step writes ${RUN_AUDIT_MANIFEST_FILE}, then export again`);
  const staged = []; const refused = []; let first = null;
  for (const run of runs) {
    try { staged.push(stageRun(run, store, localRevisions(common, run))); } catch (error) { if (typeof error?.code !== "string" || !error.code.startsWith("RAM-")) throw error; first ??= error; refused.push({ feature: run.feature, commit: run.commit, code: error.code, repair: error.repair }); }
  }
  if (staged.length === 0) throw first;
  let written = 0; let kept = 0;
  for (const writes of staged) for (const item of writes) {
    if (item.existing !== null) { kept += 1; continue; }
    mkdirSync(dirname(join(store, item.path)), { recursive: true }); writeFileSync(join(store, item.path), item.bytes, { flag: "wx", mode: 0o644 }); written += 1;
  }
  return { status: refused.length === 0 ? "exported" : "partial", runs: staged.length, written, kept, ...(refused.length === 0 ? {} : { refused }) };
}

function readbackRun(store, run, revisions = []) {
  const repoBytes = readFileSync(join(run.dir, RUN_AUDIT_MANIFEST_FILE)); let storeBytes = null;
  try { storeBytes = readFileSync(join(store, runPath(run))); } catch { storeBytes = null; }
  if (storeBytes === null) return { feature: run.feature, commit: run.commit, verdict: "missing", reason: "store-manifest-absent", entries: [] };
  const entries = [{ path: RUN_AUDIT_MANIFEST_FILE, kind: "manifest", state: Buffer.compare(storeBytes, repoBytes) === 0 ? "match" : "mismatch" }];
  const manifest = parseRunAuditManifest(storeBytes) ?? parseRunAuditManifest(repoBytes); const listed = new Set(); const receiptEntries = [];
  if (manifest === null) entries[0] = { ...entries[0], state: "mismatch" };
  const receiptsOf = (value) => { for (const receipt of value?.receipts ?? []) {
    if (listed.has(receipt.path)) continue; listed.add(receipt.path);
    const read = (path) => { try { return digest(readFileSync(path)); } catch { return null; } };
    const inStore = read(join(store, objectPath(receipt.sha256))); const inRepo = read(join(run.dir, receipt.path));
    const differs = [...(inStore !== null && inStore !== receipt.sha256 ? ["store"] : []), ...(inRepo !== null && inRepo !== receipt.sha256 ? ["repository"] : [])];
    receiptEntries.push({ path: receipt.path, kind: receipt.kind, state: differs.length > 0 ? "mismatch" : inStore === null ? "missing-in-store" : inRepo === null ? "missing-in-repository" : "match", ...(differs.length > 0 ? { differs } : {}) });
  } };
  receiptsOf(manifest);
  // C75 AD: every local revision is read back too: its bytes in the store against the local copy, then the receipts it adds.
  for (const entry of revisions) {
    let held = null; try { held = readFileSync(join(store, "runs", run.feature, run.commit, entry.name)); } catch { held = null; }
    entries.push({ path: entry.name, kind: "manifest", state: held === null ? "missing-in-store" : Buffer.compare(held, entry.bytes) === 0 ? "match" : "mismatch" });
    receiptsOf(parseRunAuditManifest(held ?? entry.bytes) ?? parseRunAuditManifest(entry.bytes));
  }
  entries.push(...receiptEntries);
  return { feature: run.feature, commit: run.commit, verdict: entries.some((entry) => entry.state === "mismatch") ? "mismatch" : entries.some((entry) => entry.state !== "match") ? "missing" : "match", entries };
}

/** One verdict over every run of the repository: `match`, `mismatch` (the differing entries are listed) or `missing` (a store manifest or a receipt is absent, or the repository holds no run manifest). */
export function readbackRunAuditManifests({ root, from }) {
  const repo = realpathSync(resolve(root)); const store = checkedStore(repo, from); const common = gitCommonDir(repo); const runs = bundlesOf(repo).map((run) => readbackRun(store, run, localRevisions(common, run)));
  const verdict = runs.length === 0 ? "missing" : runs.some((run) => run.verdict === "mismatch") ? "mismatch" : runs.some((run) => run.verdict === "missing") ? "missing" : "match";
  return { schema: RUN_AUDIT_READBACK_SCHEMA, verdict, ...(runs.length === 0 ? { reason: "no-run-audit-manifest-in-repository" } : {}), runs };
}

const EXPORT_COMMANDS = `node ${SCRIPT} export --root <repository root> --to <absolute directory outside the repository>, then node ${SCRIPT} readback --root <repository root> --from <the same directory>`;
const FOLLOWUP_LIST = /^follow-up(?:-[0-9]{3})?\.json$/u; const FOLLOWUP_PATH = /^proofs\/[0-9]{3}-[a-z-]+\.json$/u;
const followUpKind = (kind) => (kind === "plan-approval" ? "plan-approval" : kind === "final-verify" ? "verify" : kind === "security-verdict" ? "security" : /push|release/u.test(kind) ? "push" : "acceptance");
// The receipts the follow-up lists of the bundle carry (the push proof, the release proof, the final Verify and Security records), each by its path in the bundle and the digest the list names; one that no longer has it is a drift, never listed.
function followUpReceipts(run) {
  let names = []; try { names = readdirSync(join(run.dir, "proofs")); } catch { return []; }
  const found = [];
  for (const name of names.filter((entry) => FOLLOWUP_LIST.test(entry)).sort()) {
    let list; try { list = parseStrictJson(readFileSync(join(run.dir, "proofs", name))); } catch { continue; }
    for (const entry of [...(Array.isArray(list?.proofs) ? list.proofs : []), ...(Array.isArray(list?.evidence) ? list.evidence : [])]) {
      if (typeof entry?.kind !== "string" || typeof entry.path !== "string" || !FOLLOWUP_PATH.test(entry.path)) continue;
      let bytes; try { bytes = readFileSync(join(run.dir, entry.path)); } catch { continue; }
      if (digest(bytes) !== entry.sha256) refuse("RAM-RECEIPT-DRIFT", `receipt ${entry.path} of ${run.feature}/${run.commit} no longer has the digest its follow-up list names`, verifyRepair(run));
      found.push({ kind: followUpKind(entry.kind), path: entry.path, sha256: entry.sha256 });
    }
  }
  return found;
}
// Only a definite "this commit is not an ancestor of the pushed one" (exit 1) skips a bundle: a commit this repository does not know (exit 128) cannot be judged and is not skipped.
const notInPushedHistory = (repo, run, publication) => publication !== null && typeof publication?.commit === "string" && spawnSync("git", ["-C", repo, "merge-base", "--is-ancestor", run.commit, publication.commit], { shell: false, timeout: 15_000, stdio: ["ignore", "pipe", "pipe"] }).status === 1;
function reviseRun({ repo, common, run, publication }) {
  if (notInPushedHistory(repo, run, publication)) return { revision: localRevisions(common, run).at(-1)?.revision ?? 1, state: "skipped" };
  const first = parseRunAuditManifest(readFileSync(join(run.dir, RUN_AUDIT_MANIFEST_FILE)));
  if (first === null) refuse("RAM-MANIFEST-INVALID", `the run audit manifest of ${run.feature}/${run.commit} does not hold (shape, digest or host path)`, verifyRepair(run));
  for (const receipt of first.receipts) { let bytes = null; try { bytes = readFileSync(join(run.dir, receipt.path)); } catch { bytes = null; } if (bytes === null || digest(bytes) !== receipt.sha256) refuse("RAM-RECEIPT-DRIFT", `receipt ${receipt.path} of ${run.feature}/${run.commit} no longer has the digest the manifest lists`, verifyRepair(run)); }
  const last = localRevisions(common, run).at(-1) ?? null; const next = (last?.revision ?? 1) + 1;
  const held = last === null ? first : parseRunAuditManifest(last.bytes);
  // The first publication a manifest records is kept: a later push (the follow-up commit's, or another feature's) must not give every older bundle a new revision naming an unrelated commit, so the revision rises only for new receipts.
  const candidate = reviseRunAuditManifest(first, { revision: next, receipts: followUpReceipts(run), publication: held?.publication ?? publication });
  if (candidate === null) refuse("RAM-MANIFEST-INVALID", `the next revision of the run audit manifest of ${run.feature}/${run.commit} does not hold`, verifyRepair(run));
  const core = (manifest) => { const { manifestSha256: _digest, revision: _revision, ...rest } = manifest; return canonicalSha256(rest); };
  if (held !== null && core(held) === core(candidate)) return { revision: last?.revision ?? 1, state: "unchanged" };
  const dir = localRevisionDir(common, run); ensurePrivateDirectory(dir);
  writeFileSync(join(dir, revisionName(next)), runAuditManifestBytes(candidate), { flag: "wx", mode: 0o600 });
  return { revision: next, state: "revised" };
}
const oneLine = (error) => String(error?.message ?? error).replace(/\s+/gu, " ").slice(0, 400);

/**
 * C75 AD (PO tile 2026-12-03, A8): the step after a successful push. Every bundle's run manifest is rebuilt as the next revision, listing the late receipts (the push proof, the release proof, the final Verify and Security records of the bundle's
 * follow-up lists) and the push fact `publication` (`{ commit, status: "confirmed", recordedAt }`); the revision is kept in the private git directory (nothing is written into the working tree, nothing is committed) and the self-digest is recomputed.
 * With a `store` it is then exported again (the earlier revision stays there, beside it) and read back. It never throws and never touches the push: everything that did not work is a named open item (`AUDIT-MANIFEST-REBUILD-REFUSED`,
 * `AUDIT-MANIFEST-EXPORT-NOT-RUN | -REFUSED | -PARTIAL`, `AUDIT-MANIFEST-READBACK-<VERDICT>`), each with its repair. A project whose bundles carry no run manifest has nothing to do (`no-run-manifest`, no open item).
 * @returns {{schema: string, status: "rebuilt"|"unchanged"|"refused"|"no-run-manifest", runs: object[], export: object|null, readback: object|null, openItems: string[]}}
 */
export function rebuildRunAuditManifestsAfterPush({ root, publication = null, store = null, storeConfigured = false } = {}) {
  const result = { schema: RUN_AUDIT_REBUILD_SCHEMA, status: "no-run-manifest", runs: [], export: null, readback: null, openItems: [] };
  let repo; let runs;
  try { repo = realpathSync(resolve(root)); runs = bundlesOf(repo); } catch (error) { return { ...result, status: "refused", openItems: [`AUDIT-MANIFEST-REBUILD-REFUSED ${error?.code ?? "RAM-FAILED"}: ${oneLine(error)}`] }; }
  if (runs.length === 0) return result;
  const common = gitCommonDir(repo);
  if (common === null) return { ...result, status: "refused", openItems: ["AUDIT-MANIFEST-REBUILD-REFUSED RAM-NO-GIT-DIR: the repository's git directory could not be read, so no revision can be kept; repair: run this inside the git repository, then record the readback again"] };
  for (const run of runs) {
    try { result.runs.push({ feature: run.feature, commit: run.commit, ...reviseRun({ repo, common, run, publication }) }); }
    catch (error) { result.runs.push({ feature: run.feature, commit: run.commit, revision: null, state: "refused", code: error?.code ?? "RAM-FAILED" }); result.openItems.push(`AUDIT-MANIFEST-REBUILD-REFUSED ${error?.code ?? "RAM-FAILED"} (${run.feature}/${run.commit}): ${oneLine(error)}`); }
  }
  result.status = result.runs.some((run) => run.state === "revised") ? "rebuilt" : result.runs.some((run) => run.state === "refused") ? "refused" : "unchanged";
  if (store === null || store === undefined) {
    if (storeConfigured === true) {
      result.openItems.push(`AUDIT-MANIFEST-EXPORT-NOT-RUN the rebuilt run audit manifest was not exported to an independent evidence store; repair: ${EXPORT_COMMANDS}, or record the readback again with --audit-store <directory>`);
    } else {
      result.export = { status: "not-configured", code: "AUDIT-MANIFEST-EXPORT-NOT-CONFIGURED", message: "AUDIT-MANIFEST-EXPORT-NOT-CONFIGURED no external audit store is configured in project/machine config (informational; export skipped)" };
    }
    return result;
  }
  try { result.export = exportRunAuditManifests({ root: repo, to: store }); } catch (error) { result.openItems.push(`AUDIT-MANIFEST-EXPORT-REFUSED ${error?.code ?? "RAM-FAILED"}: ${oneLine(error)}`); return result; }
  if (result.export.status !== "exported") result.openItems.push(`AUDIT-MANIFEST-EXPORT-PARTIAL ${(result.export.refused ?? []).map((entry) => `${entry.feature}/${entry.commit} ${entry.code}`).join("; ")}; repair: ${(result.export.refused ?? []).map((entry) => entry.repair).join("; ")}`.slice(0, 600));
  try {
    const back = readbackRunAuditManifests({ root: repo, from: store }); result.readback = { verdict: back.verdict, runs: back.runs.length };
    if (back.verdict !== "match") result.openItems.push(`AUDIT-MANIFEST-READBACK-${back.verdict.toUpperCase()} ${back.runs.flatMap((run) => run.entries.filter((entry) => entry.state !== "match").map((entry) => `${run.feature}/${entry.path}: ${entry.state}`)).slice(0, 20).join("; ")}; repair: re-export with ${EXPORT_COMMANDS}`.slice(0, 600));
  } catch (error) { result.openItems.push(`AUDIT-MANIFEST-READBACK-REFUSED ${error?.code ?? "RAM-FAILED"}: ${oneLine(error)}`); }
  return result;
}

/** What the release shows as a check (release-preflight-cli): never throws, never carries the store path; a check that was not run and a verdict other than `match` are named open items. */
export function releaseReadbackFacts({ root, store }) {
  const commands = EXPORT_COMMANDS;
  if (store === null || store === undefined) {
    return { status: "not-run", verdict: null, openItems: [`AUDIT-MANIFEST-READBACK-NOT-RUN the run audit manifest was not read back from an independent evidence store; repair: ${commands}; give that directory to the release as --audit-store <directory> to show the verdict here`], repair: `${commands}; give that directory to the release as --audit-store <directory> to show the verdict here` };
  }
  try {
    const result = readbackRunAuditManifests({ root, from: store });
    const differing = result.runs.flatMap((run) => run.entries.filter((entry) => entry.state !== "match").map((entry) => `${run.feature}/${entry.path}: ${entry.state}`));
    const absent = result.runs.filter((run) => run.reason !== undefined).map((run) => `${run.feature}: ${run.reason}`);
    const detail = [...differing, ...absent, ...(result.reason ? [result.reason] : [])].slice(0, 20).join("; ");
    return { status: "run", verdict: result.verdict, openItems: result.verdict === "match" ? [] : [`AUDIT-MANIFEST-READBACK-${result.verdict.toUpperCase()} ${detail}; repair: re-export with \`${commands}\` after the bundle verifies (\`audit-bundle.mjs verify\`), or investigate the differing entries; the release is not shown as matched until the verdict is match`], runs: result.runs.length };
  } catch (error) {
    return { status: "refused", verdict: null, openItems: [`AUDIT-MANIFEST-READBACK-REFUSED ${error?.code ?? "RAM-FAILED"}: ${String(error?.message ?? error).slice(0, 300)}`], repair: error?.repair ?? commands };
  }
}
