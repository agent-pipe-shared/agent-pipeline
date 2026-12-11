// SPDX-License-Identifier: SUL-1.0
// Guard module "po-human-approval-part-2" (layer 1), split out of po-human-approval.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash, generateKeyPairSync } from "node:crypto";
import { spawnSyncClosed } from "../lib/sync-process.mjs";
import { chmodSync, closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, posix, resolve } from "node:path";
import { isatty as nodeIsatty } from "node:tty";
import { CRITIC_ACKNOWLEDGEMENT_KIND } from "../lib/critic-acknowledgement.mjs";
import { SPEC_ADDENDUM_KIND } from "../lib/spec-addendum.mjs";
import { GATE_CHANGE_ACKNOWLEDGEMENT_KIND, MAINTENANCE_RED_ACKNOWLEDGEMENT_KIND, VERIFY_REPLACEMENT_KIND } from "../lib/critical-action-approval-request.mjs";
import { readCriticalHumanProofPolicy } from "../lib/critical-human-proof-policy.mjs";
import { MACHINE_PLANE_SCHEMA } from "../lib/machine-plane.mjs";
import { PO_APPROVAL_DIRECTORY_ENV, text, resolvePoKeyDirectory } from "../lib/po-human-approval-read.mjs";
import { fail, assertUnlinkedRegularFileOrAbsent } from "../lib/po-human-approval-core.mjs";
import { FORK_DISPOSITION_COMMANDS, SCRIPT, SHA, USAGE, criticalScratchArtifactPaths, setDirectorySource } from "./po-human-approval-part-1.mjs";

export function mirrorCriticalArtifacts(repository, gitCommonDir, kind, request, signed, paths, io) {
  const artifacts = criticalScratchArtifactPaths(repository, gitCommonDir, kind);
  const scratch = dirname(artifacts.request);
  mkdirSync(scratch, { recursive: true, mode: 0o700 });
  const scratchMetadata = lstatSync(scratch);
  if (!scratchMetadata.isDirectory() || scratchMetadata.isSymbolicLink()) {
    fail(`critical ${kind} scratch artifacts require a real scratch directory inside the repository`);
  }
  const writeMirror = (path, data) => {
    assertUnlinkedRegularFileOrAbsent(path, `critical ${kind} scratch artifacts must be unlinked regular files inside this repository's own scratch/ directory`);
    io.write(path, data, { mode: 0o600 });
  };
  writeMirror(artifacts.request, `${JSON.stringify(request, null, 2)}\n`);
  writeMirror(artifacts.proof, `${JSON.stringify(signed.proof, null, 2)}\n`);
  writeMirror(artifacts.authority, io.read(paths.authority, "utf8"));
  writeMirror(artifacts.signer, `${JSON.stringify(signed.signer, null, 2)}\n`);
  return artifacts;
}

// NVA-CLI-FEEDBACK-1 (backlog/items/2026-08-09-critical-push-signing-
// ceremony-gives-no-path-feedback.md): the fixed set of recognised
// subcommands, named once and reused both for validation (below) and for the
// "did you mean" suggestion on an unrecognised one -- a single list, never
// two that could drift apart. Includes the fork-disposition trio (ADR-0072)
// so an unrecognised fork-disposition subcommand also gets a suggestion.
const KNOWN_COMMANDS = ["setup", "rotate-trust-anchor", "prepare", "prepare-all", "approve", "approve-all", "verify", "verify-all", "prepare-critical", "approve-critical", "verify-critical", "authorize-critical", "sign-intent", ...FORK_DISPOSITION_COMMANDS];

// NVA-CLI-FEEDBACK-1: standard O(len(a)*len(b)) Levenshtein edit distance
// (insert/delete/substitute, each cost 1) between two subcommand strings.
// Used only to power the unknown-subcommand suggestion below -- it never
// gates or widens what counts as a valid subcommand.
function levenshteinDistance(a, b) {
  const rows = a.length + 1; const cols = b.length + 1;
  const distances = Array.from({ length: rows }, (_, row) => {
    const line = new Array(cols).fill(0);
    line[0] = row;
    return line;
  });
  for (let col = 1; col < cols; col += 1) distances[0][col] = col;
  for (let row = 1; row < rows; row += 1) {
    for (let col = 1; col < cols; col += 1) {
      const cost = a[row - 1] === b[col - 1] ? 0 : 1;
      distances[row][col] = Math.min(
        distances[row - 1][col] + 1,
        distances[row][col - 1] + 1,
        distances[row - 1][col - 1] + cost,
      );
    }
  }
  return distances[rows - 1][cols - 1];
}

// NVA-CLI-FEEDBACK-1: names the single closest known subcommand to an
// unrecognised one typed by an agent or human, so a plausible-but-wrong guess
// (e.g. "aprove-critical") gets a concrete "did you mean" hint instead of
// only the generic usage dump -- closing the gap the backlog item above
// documents ("a single guess costs the entire CLI-driven path rather than
// one retry"). Returns `null` for an empty/non-string input, or when even the
// closest candidate is farther than SUBCOMMAND_SUGGESTION_MAX_DISTANCE --
// a wild guess must never manufacture a misleading suggestion.
const SUBCOMMAND_SUGGESTION_MAX_DISTANCE = 4;

function suggestSubcommand(input, candidates) {
  if (typeof input !== "string" || input.length === 0) return null;
  let best = null; let bestDistance = Infinity;
  for (const candidate of candidates) {
    const distance = levenshteinDistance(input, candidate);
    if (distance < bestDistance) { bestDistance = distance; best = candidate; }
  }
  return best !== null && bestDistance <= SUBCOMMAND_SUGGESTION_MAX_DISTANCE ? best : null;
}

/**
 * The `--kind` values `prepare-critical`/`approve-critical`/`verify-critical`
 * accept — deliberately a fixed literal list, spelled out here rather than
 * taken from `CRITICAL_ACTION_KINDS`.
 *
 * That import is what admitted `governance-fork-disposition` the moment the
 * family grew a fourth member (ADR-0072), and every branch behind it is wrong
 * for that kind: `prepare-critical` binds the git candidate and real repository
 * plan/spec bytes, none of which the disposition's verifier accepts, and it
 * writes the request to `request-critical-governance-fork-disposition.json` --
 * the very file `prepare-fork-disposition` owns, so the broken request silently
 * replaced a valid one. Refusing the kind at the parser closes that route, the
 * artifact-name collision and the direct `approve-critical` signing bypass with
 * a single check, at the exact point every other invalid `--kind` is refused.
 *
 * A literal, not a filter over the shared family: a fifth kind must be an
 * explicit decision here too, not an automatic membership.
 *
 * `"feature-package-reconcile"` was added 2026-08-18 (PHX-WP-POHUMAN-SIGNING-ERGO):
 * it is a first-class `CRITICAL_ACTION_KINDS` member with no security concern
 * analogous to `governance-fork-disposition`'s — it binds a real git candidate
 * and repository plan/spec bytes exactly like `push`/`deploy`/`publication` do,
 * so admitting it here closes the manual-copy workaround without reopening the
 * hole this comment describes.
 *
 * `"release-preflight"` (GF-105/ADR-0064 Decision 4) is the same: it binds a
 * real git candidate and repository plan/spec bytes, with its own additional
 * `--subject`-derived digest (see `resolveSubjectPreimage`) and its own
 * disclosure lines (see `releasePreflightConfirmationLines`) -- no
 * governance-fork-disposition-style verification bypass concern either.
 */
export const RESIDUAL_ACCEPTANCE_KIND = "accept-residual-critic-findings";

const CRITICAL_COMMAND_KINDS = Object.freeze(["push", "deploy", "publication", "feature-package-reconcile", "release-preflight", "interruption-promotion", RESIDUAL_ACCEPTANCE_KIND, "acknowledge-caller-authored-critic", SPEC_ADDENDUM_KIND, GATE_CHANGE_ACKNOWLEDGEMENT_KIND, MAINTENANCE_RED_ACKNOWLEDGEMENT_KIND, VERIFY_REPLACEMENT_KIND]);

const SEQUENCE = /^[1-9][0-9]{0,14}$/u;

const isoTimestamp = (value) => text(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

const FLAG_ALIASES = Object.freeze({
  "--proof-request": Object.freeze({ name: "request" }),
  "--feature": Object.freeze({ name: "featureId", pointer: "--feature is read as --feature-id (the name this script prints); use --feature-id next time." }),
});

export function parseHumanArgs(argv, dependencies = {}) {
  const [rawCommand, ...tokens] = argv;
  // C92-E2 (TabletApp_claude P3 #8): short `sign` alias for `sign-intent` supporting compact 1-line `--request <path>` invocation without `eval`.
  const command = rawCommand === "sign" ? "sign-intent" : rawCommand;
  const values = { command, keyReference: "local-po-key" }; const supplied = new Set();
  const BOOLEAN_FLAGS = new Set(["--lost-current-key", "--confirm-recovery"]);
  for (let index = 0; index < tokens.length; index += 1) {
    const key = tokens[index];
    if (command === "rotate-trust-anchor" && BOOLEAN_FLAGS.has(key)) {
      const normalized = key.slice(2).replace(/-([a-z])/gu, (_, letter) => letter.toUpperCase());
      if (supplied.has(normalized)) return { error: USAGE };
      supplied.add(normalized); values[normalized] = true;
      continue;
    }
    const value = tokens[index + 1];
    if (!key?.startsWith("--") || typeof value !== "string" || value.startsWith("--")) return { error: USAGE };
    // C72 W5-A (C57): one concept, one name. `--proof-request` is the request file under the name every approve command prints (`--request`, what the sign-intent printers print, stays accepted);
    // `--feature` is prepare-dispatch's spelling of `--feature-id`, read as it with one pointer line.
    const alias = FLAG_ALIASES[key];
    if (alias?.pointer !== undefined) console.error(alias.pointer);
    const normalized = alias?.name ?? key.slice(2).replace(/-([a-z])/gu, (_, letter) => letter.toUpperCase());
    if (!new Set(["directory", "repoRoot", "keyReference", "humanName", "featureId", "plan", "spec", "model", "kind", "subject", "subjectSha256", "criticPacket", "addendum", "reasonClass", "expiresAt", "intentSha256", "request", "repositoryFingerprint", "streamId", "sequence", "existingKey", "newDirectory", "newPublicKey", "newKeyReference", "reason"]).has(normalized) || supplied.has(normalized)) return { error: USAGE };
    supplied.add(normalized); values[normalized] = value; index += 1;
  }
  const ROTATE_ONLY_KEYS = ["newDirectory", "newPublicKey", "newKeyReference", "reason", "lostCurrentKey", "confirmRecovery"];
  if (command !== "rotate-trust-anchor" && ROTATE_ONLY_KEYS.some((k) => supplied.has(k))) return { error: USAGE };
  // GF-104: keyReference always carries a default ("local-po-key") even when the
  // caller never passed --key-reference, so `setup`'s own mismatch check (below,
  // in po-human-approval.mjs) cannot tell "explicitly asked for this key-reference"
  // from "never mentioned it" by reading values.keyReference alone. Recorded
  // non-enumerable for the same reason as directorySource (FIXTURE-2 note above
  // setDirectorySource): pre-existing deepStrictEqual shape assertions elsewhere
  // must not see a new own-enumerable field on this object.
  Object.defineProperty(values, "keyReferenceSupplied", { value: supplied.has("keyReference"), enumerable: false, configurable: true });
  if (!new Set(KNOWN_COMMANDS).has(command)) {
    const suggestion = suggestSubcommand(command, [...KNOWN_COMMANDS, "set-po-key-directory", "set-operator-label"]);
    return { error: suggestion ? `${USAGE}\nUnknown subcommand "${command}". Did you mean "${suggestion}"?` : USAGE };
  }
  // R7-6-F3 (PO decision AC, Spec 22.6 delta, supersedes the earlier PO-KEYDIR-01(A)/SETUP-2b/AC-11/
  // R7-6-F orders): ONE resolver, resolvePoKeyDirectory() above, shared with toolchain-preflight.mjs
  // and push-prepare.mjs. The order is: an explicit --directory (used exactly as given, never
  // consulting any tier below); the PIPELINE_PO_APPROVAL_DIRECTORY environment variable (the
  // per-terminal selection of a non-default key); the machine-wide poKeyDirectory (one per OS
  // user, outside every repository and `.git`); the legacy per-repository private-state value
  // (read-only fallback, reported as `legacy: true`); else absent (SIGN-KEY-DIRECTORY-UNSET). The
  // result names the resolving tier (directorySource). Whichever tier resolves a value, that value
  // then runs through the identical isAbsolute check below and, downstream, the identical
  // externalDirectory() safety checks (AC-14) -- there is no separate, weaker path for any tier.
  // Choosing a key by directory never grants trust: the committed anchor set decides (probe step (c)).
  if (supplied.has("directory")) {
    setDirectorySource(values, "flag");
  } else {
    const resolution = resolvePoKeyDirectory({ repoRoot: values.repoRoot, dependencies });
    // AC-12: an invalid consulted store is a reported failure, never silently treated as absent.
    if (resolution.status === "invalid") return { error: resolution.error };
    if (resolution.status === "resolved") {
      values.directory = resolution.directory;
      setDirectorySource(values, resolution.source);
      // Non-enumerable, like directorySource: exact-shape assertions elsewhere must not see it.
      if (resolution.legacy) Object.defineProperty(values, "legacy", { value: true, enumerable: false, configurable: true });
    }
  }
  const skipDirectoryCheck = command === "rotate-trust-anchor" && values.lostCurrentKey === true;
  if (!skipDirectoryCheck && (!text(values.directory) || !isAbsolute(values.directory))) {
    const required = `${USAGE}\napproval directory is required and must be an absolute path: pass --directory <path>, configure poKeyDirectory in the machine-scoped configuration plane (one value per OS user), let this repository's legacy remembered value stand (persisted by an earlier 'setup --directory'), or set $${PO_APPROVAL_DIRECTORY_ENV} to an absolute path to choose a non-default key for one terminal (an explicit --directory always overrides the environment variable, which overrides the machine-scoped plane, which overrides the repository's legacy remembered value).`;
    // Absent, as opposed to present but relative: the typed SIGN-KEY-DIRECTORY-UNSET result with its setup action.
    if (!text(values.directory)) {
      return { error: `${required}\nSIGN-KEY-DIRECTORY-UNSET: key-directory-unset; repair: set-po-key-directory (agent-executable, no signature) with the absolute key directory the PO states.`, code: "SIGN-KEY-DIRECTORY-UNSET", finding: keyDirectoryUnsetFinding() };
    }
    return { error: required };
  }
  if (command === "rotate-trust-anchor") {
    if (values.lostCurrentKey === true && values.confirmRecovery !== true) {
      return { error: `${USAGE}\nrotate-trust-anchor with --lost-current-key requires --confirm-recovery` };
    }
    if (values.confirmRecovery === true && values.lostCurrentKey !== true) {
      return { error: `${USAGE}\n--confirm-recovery is only valid together with --lost-current-key` };
    }
    const hasNewDir = text(values.newDirectory);
    const hasNewPub = text(values.newPublicKey);
    if (hasNewDir === hasNewPub) return { error: `${USAGE}\nrotate-trust-anchor requires exactly one of --new-directory <abs-dir> or --new-public-key <abs-pem-path> --new-key-reference <id>` };
    if (hasNewDir && !isAbsolute(values.newDirectory)) return { error: `${USAGE}\n--new-directory must be an absolute path` };
    if (hasNewPub && (!isAbsolute(values.newPublicKey) || !text(values.newKeyReference))) return { error: `${USAGE}\n--new-public-key requires an absolute path and --new-key-reference <id>` };
    if (!text(values.reason) || values.reason.trim().length < 3 || values.reason.length > 500) return { error: `${USAGE}\nrotate-trust-anchor requires --reason <3..500 characters>` };
  }
  if (command === "sign-intent" && supplied.has("request") && !supplied.has("repoRoot") && text(values.request)) {
    const reqNorm = values.request.replaceAll("\\", "/");
    if (isAbsolute(values.request) && basename(dirname(resolve(values.request))) === "scratch") {
      values.repoRoot = dirname(dirname(resolve(values.request)));
      values.request = `scratch/${basename(resolve(values.request))}`;
    } else if (reqNorm.startsWith("scratch/")) {
      values.repoRoot = resolve(dependencies.cwd ?? process.cwd());
    }
  }
  if (!text(values.repoRoot) || !isAbsolute(values.repoRoot)) {
    return { error: `${USAGE}\nrepository root is required and must be an absolute path: pass --repo-root <path> naming the repository this ceremony operates on (a relative path such as "." is not accepted).` };
  }
  // The fork-locating parameters exist only for the new commands; every
  // pre-existing command rejects them exactly as it rejected any unknown flag
  // before, so widening the accepted-key set above changes nothing for them.
  if (!FORK_DISPOSITION_COMMANDS.has(command) && (values.repositoryFingerprint || values.streamId || values.sequence)) return { error: USAGE };
  if (FORK_DISPOSITION_COMMANDS.has(command)) {
    // No `--subject-sha256` here, ever: accepting a bare digest is precisely
    // the self-minting route ADR-0072 closes. Nor plan/spec/feature paths --
    // GOVERNANCE_FORK_DISPOSITION_APPROVAL fixes all three.
    if (values.kind || values.subjectSha256 || values.featureId || values.plan || values.spec || values.model) return { error: USAGE };
    if (!SHA.test(values.repositoryFingerprint ?? "") || !text(values.streamId) || !SEQUENCE.test(values.sequence ?? "")) return { error: USAGE };
    if (command === "prepare-fork-disposition" ? !isoTimestamp(values.expiresAt) : values.expiresAt !== undefined) return { error: USAGE };
  }
  // FIXTURE-2: --human-name is validated where the authority directory's state is known
  // (inside the "setup" branch of runHumanApproval), never here. The parser cannot see
  // whether an authority record already exists on disk, and a `setup` that recovers or
  // re-reads an existing record must not be forced to repeat a name it already has.
  if (command.endsWith("-all") && (values.featureId || values.plan || values.spec || values.model)) return { error: USAGE };
  if (command.endsWith("-critical") && !CRITICAL_COMMAND_KINDS.includes(values.kind)) return { error: USAGE };
  // D190: the residual acceptance subject is computed from the consumed Critic packet and from nothing else.
  if (values.criticPacket !== undefined && !(command.endsWith("-critical") && [RESIDUAL_ACCEPTANCE_KIND, CRITIC_ACKNOWLEDGEMENT_KIND].includes(values.kind))) return { error: `${USAGE}\n--critic-packet is only valid for --kind ${RESIDUAL_ACCEPTANCE_KIND} or ${CRITIC_ACKNOWLEDGEMENT_KIND} with prepare-critical or authorize-critical.` };
  // C21B: the acknowledgement names its packet the same way; without it the request would bind HEAD, which has moved past the reviewed commit by the time of the close.
  if (values.criticPacket !== undefined && values.kind === CRITIC_ACKNOWLEDGEMENT_KIND) {
    if (values.subject !== undefined) return { error: `${USAGE}\n${CRITIC_ACKNOWLEDGEMENT_KIND} with --critic-packet takes no --subject: the subject is computed from the consumed Critic packet.` };
    if (!/^[a-f0-9]{32}$/u.test(values.criticPacket)) return { error: `${USAGE}\n${CRITIC_ACKNOWLEDGEMENT_KIND} requires --critic-packet <32 lowercase hexadecimal characters>.` };
  }
  // ADR-0095: the Spec addendum names its file; the subject is derived from HEAD, the package and the consumed packet, never typed.
  if (values.addendum !== undefined && !(command.endsWith("-critical") && values.kind === SPEC_ADDENDUM_KIND)) return { error: `${USAGE}\n--addendum is only valid for --kind ${SPEC_ADDENDUM_KIND} with prepare-critical or authorize-critical.` };
  if (values.kind === SPEC_ADDENDUM_KIND && (command === "prepare-critical" || command === "authorize-critical")) {
    if (values.subject !== undefined) return { error: `${USAGE}\n${SPEC_ADDENDUM_KIND} takes no --subject: the subject is derived from the addendum named by --addendum.` };
    if (!/^specs\/[a-z0-9][a-z0-9._-]{0,62}\/spec-addendum-(0[1-9]|[1-9][0-9])\.md$/u.test(values.addendum ?? "")) return { error: `${USAGE}\n${SPEC_ADDENDUM_KIND} requires --addendum specs/<feature>/spec-addendum-<NN>.md.` };
  }
  // ADR-0096: the gate-change acknowledgement's subject is derived from the feature range at HEAD, never typed.
  if (values.kind === GATE_CHANGE_ACKNOWLEDGEMENT_KIND && (command === "prepare-critical" || command === "authorize-critical") && values.subject !== undefined) {
    return { error: `${USAGE}\n${GATE_CHANGE_ACKNOWLEDGEMENT_KIND} takes no --subject: the list is derived from the feature range at the clean HEAD.` };
  }
  // ADR-0097: the maintenance acknowledgement's subject is derived from the red observations at HEAD, never typed.
  if (values.kind === MAINTENANCE_RED_ACKNOWLEDGEMENT_KIND && (command === "prepare-critical" || command === "authorize-critical") && values.subject !== undefined) {
    return { error: `${USAGE}\n${MAINTENANCE_RED_ACKNOWLEDGEMENT_KIND} takes no --subject: the list is derived from the red maintenance observations at the clean HEAD.` };
  }
  if (values.kind === VERIFY_REPLACEMENT_KIND && (command === "prepare-critical" || command === "authorize-critical") && values.subject !== undefined) {
    return { error: `${USAGE}\n${VERIFY_REPLACEMENT_KIND} takes no --subject: the subject is derived from the passing test run of the new command at the clean HEAD.` };
  }
  // D227: the optional reason class of a residual acceptance of a MAJOR finding; it rides in the signed subject.
  if (values.reasonClass !== undefined && !(command.endsWith("-critical") && values.kind === RESIDUAL_ACCEPTANCE_KIND)) return { error: `${USAGE}\n--reason-class is only valid for --kind ${RESIDUAL_ACCEPTANCE_KIND} with prepare-critical or authorize-critical.` };
  if (values.kind === RESIDUAL_ACCEPTANCE_KIND && (command === "prepare-critical" || command === "authorize-critical")) {
    if (values.subject !== undefined) return { error: `${USAGE}\n${RESIDUAL_ACCEPTANCE_KIND} takes no --subject: the subject is computed from the consumed Critic packet named by --critic-packet.` };
    if (!/^[a-f0-9]{32}$/u.test(values.criticPacket ?? "")) return { error: `${USAGE}\n${RESIDUAL_ACCEPTANCE_KIND} requires --critic-packet <32 lowercase hexadecimal characters>.` };
  }
  // NVA-SWEEP-F2 (backlog/items/2026-08-16-gmw-reconcile-still-needs-a-manual-copy-after-
  // the-po-signs.md, Triage confirmation 2026-08-18, direction b): `--request` is an
  // ALTERNATIVE source for the digest, never a second one accepted alongside
  // `--intent-sha256` -- exactly one of the two must be supplied.
  // NVA-SWEEP-F2f-REWORK (Critic finding 3): mutual exclusion is decided on PRESENCE of
  // `--intent-sha256` (`hasIntentSha = text(...)`), never on whether it happens to be a
  // well-formed digest -- a malformed digest supplied TOGETHER with `--request` must be
  // rejected here as "both flags together", not silently treated as absent because
  // `SHA.test()` made it look that way. The pre-existing standalone-malformed-digest
  // rejection (no `--request` supplied) is preserved by the explicit format check right
  // below, which only runs once the presence-based mutual-exclusion check has already
  // passed (i.e. exactly one of the two was supplied).
  if (command === "sign-intent") {
    const hasIntentSha = text(values.intentSha256);
    const hasRequest = text(values.request);
    if (hasIntentSha === hasRequest) return { error: USAGE };
    if (hasIntentSha && !SHA.test(values.intentSha256)) return { error: USAGE };
  }
  return values;
}

/* ------------------------------------------------------------------ *
 * R7-6-F (Spec 22.6, PO decisions #18-#21): signing readiness.
 *
 * The Pipeline chooses no signing executable. Exactly one function below starts
 * OpenSSL (`spawnOpenssl`); its executable is the constant bare name and it has no
 * executable parameter, so no code path can hand it another one. The name is
 * resolved by the lookup of the PATH of the PO's own attended signing terminal.
 * Neither the signing spawn nor the probe can start a program from the working
 * directory or from any repository: both run from an explicit working directory
 * outside every repository (the PO key directory for the signing spawn, the OS
 * user's home directory for the probe), and on win32 the child environment carries
 * NoDefaultCurrentDirectoryInExePath. Neither measure selects an executable.
 * ------------------------------------------------------------------ */
const OPENSSL = "openssl";

const WINDOWS_EXECUTABLE_SUFFIX = ".exe";

const PROBE_TIMEOUT_MS = 15_000;

const PROBE_STDERR_HEAD_CHARS = 160;

const PROBE_PAYLOAD = "pipeline signing-readiness probe payload";

const UNREADABLE_CODES = new Set(["EACCES", "EPERM"]);

const NOT_STARTED_CODES = new Set(["ENOENT", "EACCES", "EPERM", "ENOTDIR"]);

// Candidate directory NAMES inside a Git installation: data, not code.
const GIT_NATIVE_BIN_DIRECTORIES = Object.freeze(["mingw64/bin", "ucrt64/bin", "usr/bin", "bin"]);

// An absolute path can hold spaces (a Windows profile directory, a macOS home), so the generic pattern
// cannot stop at the first space. A QUOTED absolute path is taken up to its closing quote (a quote that
// is followed by a word character is part of the name). An UNQUOTED one continues through a space only
// while a path separator still follows within one path component (255 characters), so the fragments of
// a spaced directory cannot survive. redactPaths first replaces the KNOWN absolute paths by exact
// string, which also bounds a space inside a final component that no separator follows.
const PATH_START = String.raw`(?:[A-Za-z]:[\\/]|(?<![\w.:-])[\\/](?=[\w.~-]))`;

const PATH_REDACTION = new RegExp(
  String.raw`(?<quote>["'])${PATH_START}[^\r\n]*?\k<quote>(?!\w)|${PATH_START}(?:[^\s"'\x60<>|;,)]| (?=[^\\/"'\x60<>|;,)\r\n]{0,255}[\\/]))*`,
  "gu",
);

const PATH_PLACEHOLDER = "<path>";

const KNOWN_PATH_MIN_LENGTH = 4;

const REDACTION_WINDOW_CHARS = 4096;

// Known install locations searched after the PATH entries (data, not code). Windows: relative to the
// program-files style environment roots; POSIX: absolute system directories.
const WINDOWS_ENVIRONMENT_ROOTS = Object.freeze(["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)", "LOCALAPPDATA"]);

const WINDOWS_OPENSSL_LOCATIONS = Object.freeze(["Git/mingw64/bin", "Git/ucrt64/bin", "Git/usr/bin", "Git/bin", "Programs/Git/mingw64/bin", "Programs/Git/ucrt64/bin", "Programs/Git/usr/bin", "OpenSSL-Win64/bin", "OpenSSL/bin"]);

const POSIX_OPENSSL_DIRECTORIES = Object.freeze([
  "/opt/homebrew/opt/openssl@3/bin",
  "/usr/local/opt/openssl@3/bin",
  "/usr/bin",
  "/usr/local/bin",
  "/opt/homebrew/bin",
]);

const HOMEBREW_OPENSSL_DIR = /^\/(?:opt\/homebrew|usr\/local)\/(?:opt|Cellar)\/openssl[^/]*(?:\/|$)/u;
const HOMEBREW_GIT_PREFIXES = new Set(["/opt/homebrew", "/usr/local/Homebrew"]);

function gitAncestors(directory, { exists = existsSync, realpath = realpathSync } = {}) {
  try {
    let current = realpath(directory);
    const found = [];
    for (;;) {
      if (exists(posix.join(current, ".git"))) found.push(current);
      const parent = posix.dirname(current);
      if (parent === current) return found;
      current = parent;
    }
  } catch {
    return null;
  }
}

function isDarwinHomebrewOpensslDirectory(directory, { platform, exists = existsSync, realpath = realpathSync } = {}) {
  if (platform !== "darwin") return false;
  if (typeof directory !== "string" || directory.split("/").includes("..")) return false;
  const resolved = posix.resolve(directory);
  if (!HOMEBREW_OPENSSL_DIR.test(resolved)) return false;
  let realDir;
  try {
    realDir = realpath(resolved);
  } catch {
    return false;
  }
  if (!HOMEBREW_OPENSSL_DIR.test(realDir)) return false;
  const ancestors = gitAncestors(realDir, { exists, realpath });
  if (ancestors === null || ancestors.length !== 1 || !HOMEBREW_GIT_PREFIXES.has(ancestors[0])) return false;
  const logicalAncestors = gitAncestors(resolved, { exists, realpath: (p) => p });
  if (logicalAncestors === null || logicalAncestors.some((ancestor) => !HOMEBREW_GIT_PREFIXES.has(ancestor))) return false;
  return true;
}

/** Resolve the OpenSSL executable to an ABSOLUTE path outside every repository (ALF-C-N1-04). Never searches
 * the working directory: relative or empty PATH entries are skipped. Candidates, in order: the PATH entries
 * of the signing terminal, then the known install locations. A candidate must be an existing file whose
 * directory lies outside every Git repository (or on darwin is a canonical Homebrew OpenSSL directory whose
 * only .git ancestor is the Homebrew prefix). Returns null when none qualifies. Reads `dependencies.env`
 * and `dependencies.platform` (plus optional fs seams in tests); the production caller injects none. */
export function resolveOpensslExecutable(dependencies = {}) {
  const platform = dependencies.platform ?? process.platform;
  const env = dependencies.env ?? process.env;
  const stat = dependencies.statSync ?? statSync;
  const exists = dependencies.existsSync ?? existsSync;
  const realpath = dependencies.realpathSync ?? realpathSync;
  const read = (name) => { const key = Object.keys(env).find((entry) => entry.toUpperCase() === name.toUpperCase()); return key === undefined ? "" : String(env[key] ?? ""); };
  const suffix = platform === "win32" ? WINDOWS_EXECUTABLE_SUFFIX : "";
  const directories = read("PATH").split(platform === "win32" ? ";" : ":").map((entry) => entry.trim().replace(/^"(.*)"$/u, "$1"));
  if (platform === "win32") {
    for (const name of WINDOWS_ENVIRONMENT_ROOTS) {
      const base = read(name);
      if (base !== "") for (const relative of WINDOWS_OPENSSL_LOCATIONS) directories.push(join(base, ...relative.split("/")));
    }
  } else directories.push(...POSIX_OPENSSL_DIRECTORIES);
  const isFile = (path) => { try { return stat(path).isFile(); } catch { return false; } };
  const isOutsideRepos = (directory) => (exists === existsSync && realpath === realpathSync
    ? outsideEveryRepository(directory)
    : gitAncestors(directory, { exists, realpath })?.length === 0);
  for (const directory of directories) {
    if (directory === "" || !isAbsolute(directory)) continue;
    const candidate = join(directory, `${OPENSSL}${suffix}`);
    if (!isFile(candidate)) continue;
    const dir = dirname(candidate);
    if (isOutsideRepos(dir) || isDarwinHomebrewOpensslDirectory(dir, { platform, exists, realpath })) return candidate;
  }
  return null;
}

export function spawnOpenssl(args, options, dependencies) {
  const platform = dependencies.platform ?? process.platform;
  const env = { ...process.env };
  if (platform === "win32") env.NoDefaultCurrentDirectoryInExePath = "1";
  // An injected spawn is a test seam and keeps the constant name; the real spawn only ever starts a
  // resolved absolute path, so the child's working directory can never supply the program.
  if (dependencies.spawn) return dependencies.spawn(OPENSSL, args, { ...options, env, shell: false });
  const resolved = resolveOpensslExecutable({ platform });
  if (resolved === null) return { status: null, error: Object.assign(new Error("openssl was not found outside every repository"), { code: "ENOENT" }) };
  // C70-Q2: with no stdio named the child gets a closed stdin (a default stdin pipe reports EPERM under the Codex `:workspace`
  // sandbox and the probe said "openssl not on PATH"); an explicit stdio (the signing spawn's "inherit") is passed through as is.
  return spawnSyncClosed(resolved, args, { ...options, env, shell: false });
}

/** The signing/setup spawn: inherits the terminal (the passphrase prompt) and runs from `cwd`,
 * the PO key directory. It reports its exit code only -- it has no stderr to read. */
export function runOpenssl(args, cwd, dependencies) {
  const result = spawnOpenssl(args, { cwd, stdio: "inherit" }, dependencies);
  if (result?.status !== 0) {
    const error = new Error(`openssl failed with exit code ${result?.status ?? "none (the process did not run to completion)"}; the human terminal must complete the local prompt`);
    // C30I-S6: only a process that ran and exited non-zero can be a refused passphrase; the signing retry below reads this.
    error.opensslExitCode = Number.isSafeInteger(result?.status) ? result.status : null;
    throw error;
  }
}

/** C30I-S6: the passphrase a human types for a protected key may be retyped up to three times inside one run. Every attempt is the SAME spawn over the
 * same already confirmed intent file: nothing is written or confirmed again between attempts, and after the last refusal the run ends with one line. */
const PASSPHRASE_ATTEMPTS = 3;

export function runSigningOpenssl(args, cwd, dependencies, passphraseKey) {
  for (let attempt = 1; ; attempt += 1) {
    try { return runOpenssl(args, cwd, dependencies); }
    catch (error) {
      if (!passphraseKey || error?.opensslExitCode == null) throw error;
      if (attempt >= PASSPHRASE_ATTEMPTS) fail(`openssl failed with exit code ${error.opensslExitCode} after ${PASSPHRASE_ATTEMPTS} passphrase attempts; nothing was signed or recorded: run the same command again to retype the passphrase`);
      process.stderr.write(`The passphrase was not accepted (attempt ${attempt} of ${PASSPHRASE_ATTEMPTS}); type it again.\n`);
    }
  }
}

/** C30I-S6: the one printed failure line of a ceremony, plus the repair a refusal carries (a registry or ceremony refusal sets `repair`; before, it was dropped). */
export function formatHumanApprovalFailure(error) {
  // The PO ceremony owner refusals (lib/po-human-approval-ceremony-core.mjs) are typed refusals: the code, the cause and the repair. The wording repeats stateAuthorityOwnerRefusalCauseAndRepair (scripts/pipeline-state.mjs); the layers do not import each other.
  if (error?.name === "PoCeremonyOwnerError" && /^PO-CEREMONY-EXECUTOR-(?:UNREGISTERED|INVALID|CONFLICT)$/u.test(String(error.code))) {
    return `PO-HUMAN-APPROVAL-FAILED: ${error.code}: ${error.message}, so this plugin installation or runtime loaded the PO ceremony in an unsupported way (a second copy, a custom loader or preload) and no ceremony runs.\nRepair: refresh the plugin installation with \`claude plugin update pipeline-core@agent-pipeline-local --scope user\` (the Claude local-marketplace install; other installs and the steps: docs/claude-local-plugin-development.md, "Update an existing local build"), restart the session, and run the same command again. Nothing was signed or written.\n`;
  }
  return `PO-HUMAN-APPROVAL-FAILED: ${error.message}\n${typeof error?.repair === "string" && error.repair !== "" ? `Repair: ${error.repair}\n` : ""}`;
}

/** The absolute directories this process itself works in: the OS user's home and temporary directories
 * and the working directory, each as given and as resolved. Read from the OS, never from a child. */
function knownHostPaths() {
  const found = [];
  for (const read of [homedir, tmpdir, () => process.cwd()]) {
    try {
      const value = read();
      if (typeof value !== "string") continue;
      found.push(value);
      try { found.push(realpathSync(value)); } catch { /* the plain value is still known */ }
    } catch { /* a directory that cannot be read is not known */ }
  }
  return found.filter((value) => value.length >= KNOWN_PATH_MIN_LENGTH);
}

/** Exact-string replacement of each known absolute path in both separator forms, longest first, so a
 * space inside a known path cannot leave a fragment. The boundary guards keep a known path from eating
 * the front of a longer, different one. */
function redactKnownPaths(value) {
  const forms = new Set(knownHostPaths().flatMap((path) => [path, path.replaceAll("\\", "/"), path.replaceAll("/", "\\")]));
  let result = String(value);
  for (const form of [...forms].sort((left, right) => right.length - left.length)) {
    const escaped = form.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    result = result.replace(new RegExp(String.raw`(?<![\w.~-])${escaped}(?![\w.~-])`, "gu"), PATH_PLACEHOLDER);
  }
  return result.replace(/(?:<path>){2,}/gu, PATH_PLACEHOLDER);
}

const redactPaths = (value) => redactKnownPaths(value).replace(PATH_REDACTION, (...args) => {
  const quote = args.at(-1)?.quote;
  return quote ? `${quote}${PATH_PLACEHOLDER}${quote}` : PATH_PLACEHOLDER;
});

function boundedHead(value) {
  const first = String(value ?? "").split(/\r?\n/u).map((line) => line.trim()).find((line) => line !== "") ?? "";
  const clean = redactPaths(first.slice(0, REDACTION_WINDOW_CHARS)).replace(/[^\x20-\x7e]/gu, "?");
  return clean.length > PROBE_STDERR_HEAD_CHARS ? `${clean.slice(0, PROBE_STDERR_HEAD_CHARS)}...` : clean;
}

function exitDetail(result) {
  if (result?.error) return `could not run to completion (${result.error.code ?? "error"})`;
  const head = boundedHead(result?.stderr);
  return `exit code ${result?.status ?? "none"}${head === "" ? "" : ` (${head})`}`;
}

const readinessFinding = (findingId, status, cause, repair) => ({ findingId, status, cause, repair });

const okFinding = (findingId, cause = "ok") => readinessFinding(findingId, "ok", cause, null);

// The typed setup action takes the value the PO states in chat. It is agent-runnable through this
// script's own `set-po-key-directory --directory <dir>` command (R7-6-T11, ruling 10); it grants no
// trust and accepts no signing-executable value.
const keyDirectorySetAction = () => ({
  kind: "set-po-key-directory", executable: "node", argv: [SCRIPT, "set-po-key-directory", "--directory", "<absolute-key-directory>"], mutation: true, requiresConfirmation: false,
  setting: "poKeyDirectory", takes: "the absolute key directory the PO states in chat", expected: { schema: MACHINE_PLANE_SCHEMA },
});

const attendedRepair = (prerequisite, summary) => ({ kind: "attended-prerequisite", prerequisite, summary });

export const keyDirectoryUnsetFinding = () => readinessFinding("po-key-directory", "repairable",
  "key-directory-unset: no explicit argument, machine-wide value or legacy per-repository value names a PO key directory", keyDirectorySetAction());

export function readinessFailure(findings) {
  const failing = findings.find((entry) => entry.status !== "ok");
  const repair = failing.repair?.summary ?? failing.repair?.kind ?? "none";
  const error = new Error(`SIGN-READINESS-FAILED: ${failing.cause}; repair: ${repair}`);
  error.code = "SIGN-READINESS-FAILED"; error.finding = failing; error.findings = findings;
  return error;
}

/** A directory name inside the Git installation that holds an OpenSSL file, derived at run time from the
 * git executable the PATH finds -- by stat only, never a spawn. A suggestion, returned relative and
 * redacted; the re-run probe in the PO's own terminal is its only test. */
function gitNativeBinCandidate(dependencies) {
  const platform = dependencies.platform ?? process.platform;
  const pathKey = Object.keys(process.env).find((name) => name.toUpperCase() === "PATH");
  const entries = String(pathKey ? process.env[pathKey] : "").split(platform === "win32" ? ";" : ":").filter((entry) => entry !== "" && isAbsolute(entry));
  const suffix = platform === "win32" ? WINDOWS_EXECUTABLE_SUFFIX : "";
  const isFile = (path) => { try { return statSync(path).isFile(); } catch { return false; } };
  const gitDirectory = entries.find((entry) => isFile(join(entry, `git${suffix}`)));
  if (gitDirectory === undefined) return null;
  for (const root of [dirname(gitDirectory), dirname(dirname(gitDirectory))]) {
    for (const relative of GIT_NATIVE_BIN_DIRECTORIES) {
      if (isFile(join(root, ...relative.split("/"), `${OPENSSL}${suffix}`))) return relative;
    }
  }
  return null;
}

function toolchainRepair(prerequisite, instruction, dependencies) {
  const candidate = gitNativeBinCandidate(dependencies);
  return attendedRepair(prerequisite, candidate === null ? instruction
    : `${instruction} A candidate to add is the ${candidate} directory inside your Git installation (a suggestion only: re-running the check in that terminal is its test).`);
}

function outsideEveryRepository(path) {
  try {
    let current = realpathSync(path);
    for (;;) {
      if (existsSync(join(current, ".git"))) return false;
      const parent = dirname(current);
      if (parent === current) return true;
      current = parent;
    }
  } catch { return false; }
}

/** Steps (a) and (b): resolve `openssl` through the shared spawn helper, then an Ed25519 sign and verify round
 * trip with a throwaway key in a fresh directory outside every repository, removed after a pass and after every
 * failure. Touches no PO key: the throwaway key shows capability, not trust. */
function probeSigningToolchain(dependencies) {
  const noEd25519 = (detail) => readinessFinding("signing-toolchain", "attended", `openssl-no-ed25519: ${detail}`,
    toolchainRepair("openssl-with-ed25519", "put an OpenSSL build with Ed25519 support earlier on the PATH of the terminal that signs, in that terminal's own shell, and re-run the readiness check there.", dependencies));
  // R7-6-F3 (PO decision AE): the closed class for a probe that cannot run its round trip because of its
  // OWN working environment -- no admissible working directory outside every repository, or a local I/O
  // failure while preparing the throwaway material. The OpenSSL on the PATH is not at fault in either
  // case, so it is never reported as openssl-no-ed25519 and never carries the replace-OpenSSL repair.
  const environmentUnavailable = (detail) => readinessFinding("signing-toolchain", "attended", `probe-environment-unavailable: ${detail}`,
    attendedRepair("probe-environment", "check that your home directory exists, is a directory outside every Git repository and can be read by your own OS user, and that the system temporary directory exists and is writable by you, then re-run the readiness check in that terminal. The working environment of the check itself is the problem, not your OpenSSL."));
  // The probe child runs from the OS user's home directory and never falls back to the temporary
  // directory (a world-writable location a planted file could occupy).
  let cwd = null;
  try { const value = realpathSync((dependencies.homedirFn ?? homedir)()); if (statSync(value).isDirectory() && outsideEveryRepository(value)) cwd = value; } catch { /* no admissible working directory */ }
  if (cwd === null) return [environmentUnavailable("no working directory outside every repository was available for the probe")];
  const options = { cwd, encoding: "utf8", timeout: PROBE_TIMEOUT_MS, maxBuffer: 65_536 };
  const resolved = spawnOpenssl(["version"], options, dependencies);
  if (!resolved || (resolved.error && NOT_STARTED_CODES.has(resolved.error.code))) {
    return [readinessFinding("signing-toolchain", "attended", "openssl-not-on-path: the name openssl is not found on the PATH of this terminal",
      toolchainRepair("openssl-on-path", "add a directory holding an OpenSSL with Ed25519 support to the PATH of the terminal that signs, in that terminal's own shell, and re-run the readiness check there.", dependencies))];
  }
  if (resolved.error || resolved.status !== 0) return [noEd25519(`the openssl found on the PATH failed its version call: ${exitDetail(resolved)}`)];
  const findings = [okFinding("signing-toolchain")];
  let directory = null; let parent = null; let parentIdentity = null; let directoryIdentity = null;
  const directorySnapshot = (value) => {
    try {
      const info=lstatSync(value);
      if(!info.isDirectory() || info.isSymbolicLink() || realpathSync(value)!==value) return null;
      return {dev:info.dev,ino:info.ino,mode:info.mode,uid:info.uid,gid:info.gid};
    } catch { return null; }
  };
  const sameDirectory = (value, expected) => expected!==null && JSON.stringify(directorySnapshot(value))===JSON.stringify(expected);
  // Parent membership timestamps may change when this operation creates its own child.
  // Device/inode/mode/owner stay bound; every repository check remains live.
  const workspaceCurrent = () => sameDirectory(parent,parentIdentity) && sameDirectory(directory,directoryIdentity)
    && outsideEveryRepository(parent) && outsideEveryRepository(directory);
  try {
    let files;
    // R7-6-F3 (PO decision AE): a LOCAL I/O failure while preparing the throwaway material (the directory
    // for it, the key generation, the file writes) is the probe's own environment failing, not the
    // OpenSSL on the PATH. Only this inner block maps to probe-environment-unavailable; every spawn
    // below stays outside it, so a spawn that fails or throws is still the ed25519 class.
    try {
      const preferred = (dependencies.tmpdirFn ?? tmpdir)();
      // Bounded fallback: only the already validated real home, never an arbitrary new root.
      // This chooses the base before material I/O; a later I/O/toolchain failure is not retried.
      const base = outsideEveryRepository(preferred) ? realpathSync(preferred) : cwd;
      if (!outsideEveryRepository(base)) return [environmentUnavailable("no throwaway directory outside every repository was available for the round trip")];
      parent=base; parentIdentity=directorySnapshot(parent);
      if(parentIdentity===null) throw Object.assign(new Error("probe base is not a directory"),{code:"ENOTDIR"});
      directory = mkdtempSync(join(base, "pipeline-sign-probe-"));
      directoryIdentity=directorySnapshot(directory);
      if(directoryIdentity===null) throw Object.assign(new Error("probe directory unavailable"),{code:"PROBE-CUSTODY"});
      chmodSync(directory,0o700);
      const hardened=directorySnapshot(directory);
      if(hardened===null || hardened.dev!==directoryIdentity.dev || hardened.ino!==directoryIdentity.ino
        || hardened.uid!==directoryIdentity.uid || hardened.gid!==directoryIdentity.gid
        || (process.platform!=="win32" && (hardened.mode&0o777)!==0o700)) throw Object.assign(new Error("probe directory custody changed"),{code:"PROBE-CUSTODY"});
      directoryIdentity=hardened;
      if(!workspaceCurrent()) return [environmentUnavailable("probe directory custody changed before material creation")];
      const { privateKey, publicKey } = generateKeyPairSync("ed25519", { privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
      files = { privateKey: join(directory, "probe-private.pem"), publicKey: join(directory, "probe-public.pem"), payload: join(directory, "probe-payload.txt"), signature: join(directory, "probe-signature.bin") };
      if(!workspaceCurrent()) return [environmentUnavailable("probe directory custody changed before material writes")];
      writeFileSync(files.privateKey, privateKey, { mode: 0o600 });
      writeFileSync(files.publicKey, publicKey);
      writeFileSync(files.payload, PROBE_PAYLOAD);
    } catch (error) {
      return [environmentUnavailable(`the throwaway material for the round trip could not be prepared (${error?.code ?? "error"})`)];
    }
    if(!workspaceCurrent()) return [environmentUnavailable("probe directory custody changed before the sign step")];
    const signed = spawnOpenssl(["pkeyutl", "-sign", "-rawin", "-inkey", files.privateKey, "-in", files.payload, "-out", files.signature], options, dependencies);
    if (signed?.error || signed?.status !== 0) return [noEd25519(`the Ed25519 round trip failed at the sign step: ${exitDetail(signed)}`)];
    if(!workspaceCurrent()) return [environmentUnavailable("probe directory custody changed before the verify step")];
    const verified = spawnOpenssl(["pkeyutl", "-verify", "-rawin", "-pubin", "-inkey", files.publicKey, "-in", files.payload, "-sigfile", files.signature], options, dependencies);
    if (verified?.error || verified?.status !== 0) return [noEd25519(`the Ed25519 round trip failed at the verify step: ${exitDetail(verified)}`)];
  } catch (error) {
    return [noEd25519(`the Ed25519 round trip could not be prepared (${error?.code ?? "error"})`)];
  } finally {
    if (directory !== null) {
      if(!sameDirectory(directory,directoryIdentity) || !sameDirectory(parent,parentIdentity)) return [environmentUnavailable("probe workspace identity changed; foreign entry preserved")];
      rmSync(directory, { recursive: true, force: true });
    }
  }
  return [...findings, okFinding("signing-toolchain")];
}

/** Existence and readability of the key directory, then its PUBLIC key. Never opens the private key. */
export function inspectKeyDirectory(directory, dependencies) {
  const state = (error, otherwise) => (UNREADABLE_CODES.has(error?.code) ? "unreadable" : otherwise);
  let info;
  try { info = statSync(directory); } catch (error) { return { state: state(error, "missing"), publicKey: null }; }
  if (!info.isDirectory()) return { state: "missing", publicKey: null };
  try { readdirSync(directory); } catch (error) { return { state: state(error, "missing"), publicKey: null }; }
  let publicKey;
  try { publicKey = String((dependencies.readFile ?? readFileSync)(join(directory, "po-public.pem"), "utf8")); }
  catch (error) { return { state: state(error, "readable"), publicKey: null, keyReference: null }; }
  return { state: "readable", publicKey, keyReference: declaredKeyReference(directory, publicKey, dependencies) };
}

/** R7-6-F3 (PO decision AD): the key reference the directory's own public trust-policy.json declares for the
 * public key found there. It counts only if that record names THIS key: a publicKeySha256, when the record
 * carries one, must equal the digest of po-public.pem, so a record describing another key can never lend its
 * reference to this one. Public data only; null when the record is missing, unreadable or does not apply. */
function declaredKeyReference(directory, publicKey, dependencies) {
  try {
    const record = JSON.parse(String((dependencies.readFile ?? readFileSync)(join(directory, "trust-policy.json"), "utf8")));
    if (record === null || typeof record !== "object" || !text(record.keyReference)) return null;
    if (record.publicKeySha256 !== undefined && record.publicKeySha256 !== createHash("sha256").update(publicKey).digest("hex")) return null;
    return record.keyReference;
  } catch { return null; }
}

/** Step (c): the directory resolves to an existing readable directory, and the key found there -- its key
 * reference AND the digest of its public key, as ONE pair -- equals one committed trust anchor (decision AD:
 * any-of on the pair, never a digest matched here and a reference matched there). Reads the public key, the
 * directory's public trust-policy.json and the anchor set only; the private key is never opened. */
export function probeKeyDirectory({ repository, inspection, legacy, dependencies }) {
  if (inspection.state === "missing") {
    return { anchorCount: 0, findings: [readinessFinding("po-key-directory", "repairable", "key-directory-missing: the stored PO key directory value names no directory", keyDirectorySetAction())] };
  }
  if (inspection.state === "unreadable") {
    return { anchorCount: 0, findings: [readinessFinding("po-key-directory", "attended", "key-directory-unreadable: the PO key directory cannot be read by this OS user",
      attendedRepair("po-key-directory-readable", "make the PO key directory readable to your own OS user, then re-run the readiness check."))] };
  }
  let anchors = [];
  try {
    const policy = readCriticalHumanProofPolicy(repository);
    if (policy?.ok) anchors = Array.isArray(policy.trustAnchors) && policy.trustAnchors.length > 0 ? policy.trustAnchors : (policy.trustAnchor ? [policy.trustAnchor] : []);
  } catch { anchors = []; }
  const findings = [okFinding("po-key-directory", legacy ? "ok (resolved from the legacy per-repository value)" : "ok")];
  const digest = inspection.publicKey === null ? null : createHash("sha256").update(inspection.publicKey).digest("hex");
  const keyReference = inspection.keyReference ?? null;
  if (digest !== null && keyReference !== null && anchors.some((anchor) => anchor?.keyReference === keyReference && anchor?.publicKeySha256 === digest)) {
    findings.push(okFinding("trust-anchor-match"));
  } else {
    const detail = digest === null ? "no public key was found in the PO key directory"
      : anchors.length === 0 ? "no trust anchor is committed for this repository"
        : keyReference === null ? "the PO key directory declares no key reference for the public key found there, so it cannot match a committed trust anchor as a pair"
          : `the key reference and public key found there match none of the ${anchors.length} committed trust anchors as one pair`;
    findings.push(readinessFinding("trust-anchor-match", "attended", `key-anchor-mismatch: ${detail}`,
      attendedRepair("po-key-anchored", "point poKeyDirectory at the directory that holds the anchored key, or perform the one-time key setup (setup) in your own terminal.")));
  }
  return { anchorCount: anchors.length, findings };
}

/** The whole probe, steps (a) to (c), without throwing: for a read-only readiness-check command. */
export function probeSigningReadiness({ repository, directory, legacy = false, dependencies = {} } = {}) {
  const keyDirectory = probeKeyDirectory({ repository, inspection: inspectKeyDirectory(directory, dependencies), legacy, dependencies });
  const findings = [...probeSigningToolchain(dependencies), ...keyDirectory.findings];
  return { ok: findings.every((entry) => entry.status === "ok"), mutation: false, findings };
}

/** `sign-intent`'s own defence-in-depth run, before the first prompt and before any process receives a key
 * path. A declared anchor that the key does not match ends it at once, without reading anything private. With
 * no committed anchor at all (R7-6g(i), F5) step (c) cannot pass either, so the toolchain probe's findings
 * and step (c)'s are reported together, still before the terminal precondition: the private key is never
 * read -- not even its armor -- without a committed anchor to hold it against. */
export function assertSigningReadyBeforePrompt({ repository, inspection, legacy, keys, dependencies }) {
  const keyDirectory = probeKeyDirectory({ repository, inspection, legacy, dependencies });
  const keyDirectoryReady = keyDirectory.findings.every((entry) => entry.status === "ok");
  if (!keyDirectoryReady && keyDirectory.anchorCount > 0) throw readinessFailure(keyDirectory.findings);
  if (!keyDirectoryReady) throw readinessFailure([...probeSigningToolchain(dependencies), ...keyDirectory.findings]);
  // TR-S1 (Ruling 78): the encrypted-key gate. Placed after the anchor check above (the private key is
  // never opened without a committed anchor to hold it against) and before the attended-terminal
  // check and the first toolchain spawn (no process of any kind runs for an unprotected key).
  assertPoPrivateKeyProtected(keys.privateKey, dependencies);
  assertAttendedTerminalWhenPassphraseKey(keys, dependencies);
  const findings = [...probeSigningToolchain(dependencies), ...keyDirectory.findings];
  if (findings.some((entry) => entry.status !== "ok")) throw readinessFailure(findings);
}

export function assertAttendedTerminalWhenPassphraseKey(keys, dependencies) {
  if (isPrivateKeyPassphraseProtected(keys.privateKey, dependencies) && !isAttendedTerminal(dependencies)) {
    fail(
      "sign-intent needs an attended terminal to complete: this process could not open a controlling " +
      `terminal (${controllingTtyPath(dependencies)}) for OpenSSL's own interactive prompt to run on ` +
      "(pipeline.signing-requires-attended-terminal). Run the identical command in a terminal window " +
      "you can type into directly.",
    );
  }
}

export function failParse(args) {
  const error = new Error(args.error);
  if (args.finding) { error.code = args.code; error.finding = args.finding; error.findings = [args.finding]; }
  throw error;
}

/**
 * NVA-BL-74 (backlog/items/2026-08-07-human-authorization-prompts-ignore-the-
 * configured-language-profile.md): the token a human types is deliberately NOT
 * translated. It stays this one stable English constant in every language --
 * greppable, documentable (docs/po-human-approval.md), and impossible to drift
 * between prompt and documentation. A localised token would be a SECOND accepted
 * input on a signing gate for no security benefit; the localised prompt text
 * below therefore quotes this exact word verbatim rather than translating it.
 */
export const CONFIRMATION_TOKEN = "approve";

/**
 * The FRAME of the confirmation prompt -- header, consequence sentence and typed-
 * token instruction -- per human-facing language. Only these three lines are
 * translated: the summary lines between them are caller-supplied DATA (digests,
 * candidate identifiers, and, for `sign-intent`, lines read verbatim out of a
 * recorded request by describeGuardMaintenanceWindowRequest), never prose this
 * function owns.
 *
 * This table's OWN keys are the recognised-language set. That is the point: a
 * value that is absent, unreadable, or simply has no entry here resolves to
 * `DEFAULT_HUMAN_FACING_LANGUAGE` through one branch, so a locale lookup can
 * never fail open into "no prompt at all". `de`/`en` are exactly the values the
 * continuity contract admits (lib/continuity-state.mjs HUMAN_FACING_LANGUAGES,
 * scripts/continuity-state.schema.json's runtime.humanFacingLanguage enum);
 * adding a language here is the only change a further translation needs.
 */
export const DEFAULT_HUMAN_FACING_LANGUAGE = "en";

/**
 * NVA-SIGNONCE-1: whether the private key at `pemPath` needs a passphrase,
 * decided by reading the key's own PEM armor -- never a flag, a config value, an
 * environment variable, or a question to the human. `setup`'s only key-generation
 * path (`openssl genpkey -algorithm ED25519 -aes-256-cbc`, this file's `setup`
 * branch) always emits PKCS#8 "ENCRYPTED PRIVATE KEY" armor for a
 * passphrase-protected key and plain "PRIVATE KEY" armor otherwise; no other PEM
 * shape reaches this command. A key that cannot be read returns `false`, which
 * routes the caller to the stricter, confirmation-required path -- unreadable
 * key material never widens what gets skipped.
 */
export function isPrivateKeyPassphraseProtected(pemPath, dependencies) {
  const read = dependencies.readFile ?? readFileSync;
  let pem;
  try { pem = read(pemPath, "utf8"); } catch { return false; }
  return classifyPoPrivateKeyArmor(pem) === "encrypted";
}

/**
 * TR-S1 (Rulings 75, 78, 83, 91): the armor class of a PO private key, decided by its own PEM
 * header and nothing else. Only the PKCS#8 armors are classified: "BEGIN PRIVATE KEY" is
 * "unencrypted" (checked FIRST, so a file that carries both armors is refused), "BEGIN ENCRYPTED
 * PRIVATE KEY" is "encrypted", and anything else is "other" -- passed through untouched, so a
 * non-PEM or traditional-armor file keeps the outcome it had before this gate existed (Ruling 113
 * keeps those armors out of scope).
 */
function classifyPoPrivateKeyArmor(content) {
  const pem = String(content);
  if (pem.includes(`${"-".repeat(5)}BEGIN PRIVATE KEY${"-".repeat(5)}`)) return "unencrypted";
  if (pem.includes(`${"-".repeat(5)}BEGIN ENCRYPTED PRIVATE KEY${"-".repeat(5)}`)) return "encrypted";
  return "other";
}

/** The typed refusal of the encrypted-key gate. Shaped like readinessFailure: `code: cause; repair: ...`,
 * with error.code, one attended finding and its repair. The cause never carries key bytes or a path. */
function poKeyGateFailure(code, cause) {
  const repair = code === "PO-KEY-UNENCRYPTED"
    ? "in your own terminal, re-encrypt the same key in place: run openssl pkcs8 -topk8 -v2 aes-256-cbc -in \"<key>\" -out \"<key>.encrypted\" (it asks you for the new passphrase), replace the original with the .encrypted file (mv on POSIX, move /Y on Windows), then re-run; the keypair is unchanged, so po-public.pem, trust-policy.json and the committed trust anchors stay valid."
    : "make the key a regular file this operating-system user can read, then re-run.";
  const finding = readinessFinding("po-key-passphrase-protected", "attended", cause, attendedRepair("po-key-passphrase-protected", repair));
  const error = new Error(`${code}: ${cause}; repair: ${repair}`);
  error.code = code; error.finding = finding; error.findings = [finding];
  return error;
}

/** One read of the PO private key through the injected seam; any failure is PO-KEY-UNREADABLE (errno only). */
export function readPoPrivateKeyOrRefuse(read, pemPath, ...encoding) {
  try { return read(pemPath, ...encoding); } catch (caught) {
    throw poKeyGateFailure("PO-KEY-UNREADABLE", `the PO private key could not be read (${typeof caught?.code === "string" ? caught.code : "read-failed"})`);
  }
}

export function refuseUnencryptedPoPrivateKey(content) {
  if (classifyPoPrivateKeyArmor(content) === "unencrypted") {
    throw poKeyGateFailure("PO-KEY-UNENCRYPTED", "the PO private key is not passphrase-protected (unencrypted PKCS#8 armor), so signing with it would need no passphrase");
  }
}

/** The gate for a key already registered at `pemPath`: unreadable or unencrypted ends the verb before any prompt or spawn. */
export function assertPoPrivateKeyProtected(pemPath, dependencies) {
  refuseUnencryptedPoPrivateKey(readPoPrivateKeyOrRefuse(dependencies.readFile ?? readFileSync, pemPath, "utf8"));
}

/**
 * NVA-W5-TTYSIGN (backlog/items/2026-08-29-signing-fails-without-a-tty-and-the-
 * error-reads-as-a-wrong-passphrase.md): OpenSSL needs a controlling terminal to
 * run its own interactive prompt during signing. Without one it fails with noise
 * that a human reads as a rejected key rather than as "no terminal was attached" --
 * a real ceremony failure observed live.
 *
 * NVA-CF-MINORPUSH-RETRY: `process.stdin.isTTY` answers a DIFFERENT question --
 * whether THIS process's stdin descriptor is a terminal -- and is `false` for a
 * redirected/piped stdin even while a real controlling terminal is attached and
 * usable. OpenSSL's own interactive prompt does not read this process's stdin at
 * all; it opens the controlling terminal directly (`/dev/tty` on POSIX), so that
 * is the condition this function has to probe. `dependencies.isTTY` remains the
 * injectable seam for tests (a boolean or a zero-arg function) and, when supplied,
 * is honoured exactly as before -- unchanged for every existing caller. With
 * neither supplied, this opens the controlling terminal itself
 * (`dependencies.openControllingTty`, default: `openSync("/dev/tty", "r+")` on
 * POSIX, `openSync("\\\\.\\CONIN$", "r+")` on native Windows -- backlog:
 * 2026-08-30-signing-ceremony-tty-check-has-no-windows-fallback.md;
 * `dependencies.platform` overrides `process.platform` for tests) and asks
 * `dependencies.isatty` (default: `node:tty`'s `isatty`) whether the
 * resulting descriptor is a real terminal, closing it again immediately either
 * way. Failing to open it (ENXIO/ENOENT/ENODEV -- no controlling terminal at
 * all, e.g. a daemon, CI runner, or fully detached session) means false, not a
 * thrown error.
 */
function controllingTtyPath(dependencies = {}) {
  const platform = dependencies.platform ?? process.platform;
  return platform === "win32" ? "\\\\.\\CONIN$" : "/dev/tty";
}

function isAttendedTerminal(dependencies = {}) {
  if (typeof dependencies.isTTY === "function") return Boolean(dependencies.isTTY());
  if (typeof dependencies.isTTY === "boolean") return dependencies.isTTY;
  const openControllingTty = dependencies.openControllingTty ?? (() => openSync(controllingTtyPath(dependencies), "r+"));
  const checkIsatty = dependencies.isatty ?? nodeIsatty;
  let fd = null;
  try {
    fd = openControllingTty();
    return Boolean(checkIsatty(fd));
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try { closeSync(fd); } catch { /* already gone; nothing left to release */ }
    }
  }
}
