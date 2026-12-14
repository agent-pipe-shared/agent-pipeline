// SPDX-License-Identifier: SUL-1.0
// Guard module "runner-transcript-recovery-cli-support" (layer 0), split out of runner-transcript-recovery.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { lstatSync, openSync, readFileSync, readdirSync, readSync, realpathSync, closeSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { resolveModelRoleHostSessionIdentity } from "./model-role-host-identity.mjs";
import { repositoryPathIdentityOrSelf, windowsNotationCandidate } from "./repository-path-identity.mjs";
import { spawnSyncClosed } from "./sync-process.mjs";
import { hookDenialCode } from "./usage-ledger-core.mjs";

export const SCHEMA = "pipeline.runner-transcript-recovery.v1";

export const CODEX_RUNNER = "codex";

export const MAX_CANDIDATES = 2_000;

// C29 (C1): bound of the Codex name walk (names only, no file opened) that finds segments and children beyond MAX_CANDIDATES.
export const MAX_NAME_INDEX_FILES = 500_000;

export const MAX_METADATA_LINES = 256;

const MAX_METADATA_BYTES = 512 * 1024;

const MAX_EXCERPT_BYTES = 8 * 1024 * 1024;

const MAX_EXCERPT_ENTRIES = 8;

const MAX_EXCERPT_DETAIL_BYTES = 600;

const PROJECT_PATH_KEYS = new Set(["cwd", "workspace", "workspace_path", "workspacePath", "project_root", "projectRoot"]);

const SESSION_ID_KEYS = new Set(["session_id", "sessionId", "thread_id", "threadId"]);

// An id or label that is safe as a single path component and as an emitted value (no separator, no traversal, bounded).
export const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/u;

export const SAFE_LABEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

const SAFE_AGENT_PATH = /^\/?[A-Za-z0-9._:-]+(?:\/[A-Za-z0-9._:-]+)*$/u;

export function codexAgentPath(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 256
    && SAFE_AGENT_PATH.test(value) && !value.split("/").includes("..") ? value : null;
}

function parseCodexSpawnOutputObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const id = [value.thread_id, value.session_id, value.agent_id]
    .find((candidate) => typeof candidate === "string" && !candidate.startsWith("/") && SAFE_ID.test(candidate)) ?? null;
  const rawPath = typeof value.agent_path === "string"
    ? value.agent_path
    : (typeof value.agent_id === "string" && value.agent_id.startsWith("/") ? value.agent_id : null);
  const agentPath = codexAgentPath(rawPath);
  return id === null && agentPath === null ? null : { id, agentPath };
}

export function parseCodexSpawnOutput(rawOutput) {
  let value = rawOutput;
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { return null; }
  }
  if (Array.isArray(value)) {
    const texts = [];
    for (const item of value) {
      const text = typeof item === "string"
        ? item
        : (item && typeof item === "object" && !Array.isArray(item) && typeof item.text === "string" ? item.text : null);
      if (text === null) continue;
      texts.push(text);
      try {
        const parsed = parseCodexSpawnOutputObject(JSON.parse(text));
        if (parsed !== null) return parsed;
      } catch { /* ignore non-JSON item */ }
    }
    if (texts.length > 1) {
      try { return parseCodexSpawnOutputObject(JSON.parse(texts.join("\n"))); } catch { return null; }
    }
    return null;
  }
  return parseCodexSpawnOutputObject(value);
}

export function unavailable(runner, reason) {
  return { schema: SCHEMA, status: "unavailable", runner, reason };
}

export function pathInside(root, target) {
  const rel = relative(root, target);
  return rel === "" || (rel !== ".." && !rel.startsWith("../") && !rel.startsWith("..\\") && !isAbsolute(rel));
}

export function realDirectory(path) {
  try {
    const real = realpathSync(path);
    return statSync(real).isDirectory() ? real : null;
  } catch {
    return null;
  }
}

export function resolveCodexSessionsDirectory(env, homeDirectory) {
  const configured = env?.CODEX_HOME;
  const codexHome = typeof configured === "string" && isAbsolute(configured)
    ? configured
    : join(homeDirectory(), ".codex");
  return realDirectory(join(codexHome, "sessions"));
}

export function regularJsonlFiles(sessionsDirectory, maxCandidates = MAX_CANDIDATES, state = {}) {
  const files = [];
  const queue = [sessionsDirectory];
  while (queue.length > 0 && files.length < maxCandidates) {
    const directory = queue.pop();
    let entries;
    try { entries = readdirSync(directory, { withFileTypes: true }); } catch { continue; }
    // readdir order is the filesystem's. Names are dated (year/month/day/rollout-<time>), so newest-first makes the bound drop the oldest sessions, not arbitrary ones.
    entries.sort((left, right) => (left.name < right.name ? 1 : left.name > right.name ? -1 : 0));
    const subdirectories = [];
    for (const entry of entries) {
      if (files.length >= maxCandidates) { state.boundReached = true; break; }
      // Never follow a session-storage symlink: it could point at arbitrary host data.
      if (entry.isSymbolicLink()) continue;
      const candidate = join(directory, entry.name);
      if (entry.isDirectory()) {
        subdirectories.push(candidate);
      } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        try {
          const real = realpathSync(candidate);
          if (pathInside(sessionsDirectory, real) && lstatSync(real).isFile()) files.push(real);
        } catch { /* An unreadable candidate is not evidence. */ }
      }
    }
    queue.push(...subdirectories.reverse());
  }
  if (queue.length > 0 && files.length >= maxCandidates) state.boundReached = true;
  return files;
}

export function parseJsonLines(bytes, lineLimit = Infinity) {
  const parsed = [];
  const lines = bytes.toString("utf8").split("\n");
  for (const line of lines) {
    if (parsed.length >= lineLimit) break;
    if (line.trim() === "") continue;
    try { parsed.push(JSON.parse(line)); } catch { /* A damaged line cannot authenticate a candidate. */ }
  }
  return parsed;
}

function sessionMetaRecord(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  if (value.type === "session_meta") return value;
  if (value.payload && typeof value.payload === "object" && value.payload.type === "session_meta") return value.payload;
  return null;
}

function stringsAtKnownKeys(value, keys, found = [], depth = 0) {
  if (depth > 6 || value === null || typeof value !== "object") return found;
  if (Array.isArray(value)) {
    for (const child of value) stringsAtKnownKeys(child, keys, found, depth + 1);
    return found;
  }
  for (const [key, child] of Object.entries(value)) {
    if (keys.has(key) && typeof child === "string" && child.trim() !== "") found.push(child);
    if (child && typeof child === "object") stringsAtKnownKeys(child, keys, found, depth + 1);
  }
  return found;
}

export function metadataIdentity(path) {
  if (typeof path !== "string" || path.trim() === "" || path.includes("\0")) return null;
  if (windowsNotationCandidate(path) !== null) return repositoryPathIdentityOrSelf(path);
  if (!isAbsolute(path)) return null;
  try { return repositoryPathIdentityOrSelf(realpathSync(path)); } catch { return null; }
}

function gitOutputInDir(directory, args) {
  const res = spawnSyncClosed("git", ["-C", directory, ...args], {
    encoding: "utf8",
    env: { LANG: "C", LC_ALL: "C", PATH: process.env.PATH ?? "" },
    timeout: 5_000,
  });
  return res.error || res.signal || res.status !== 0 ? null : String(res.stdout).trim();
}

function realGitCommonDir(directory) {
  const common = gitOutputInDir(directory, ["rev-parse", "--git-common-dir"]);
  if (!common) return null;
  try { return realpathSync(resolve(directory, common)); } catch { return null; }
}

/**
 * Cached matcher admitting `root`, verified subdirectories of `root` (when not nested foreign git repos),
 * and verified sibling Git worktrees sharing the exact same physical `git-common-dir` as `root`.
 */
export function createRepositoryCwdMatcher(root) {
  const rootIdentity = repositoryPathIdentityOrSelf(root);
  let rootCommonDir = null;
  let worktreeRoots = [root];
  const toplevel = gitOutputInDir(root, ["rev-parse", "--show-toplevel"]);
  if (toplevel) {
    try {
      if (realpathSync(toplevel) === root) {
        rootCommonDir = realGitCommonDir(root);
        if (rootCommonDir !== null) {
          const listed = gitOutputInDir(root, ["worktree", "list", "--porcelain"]);
          const roots = new Set([root]);
          if (listed) {
            for (const line of listed.split(/\r?\n/u)) {
              if (!line.startsWith("worktree ")) continue;
              try {
                const wtReal = realpathSync(line.slice("worktree ".length));
                if (statSync(wtReal).isDirectory()) roots.add(wtReal);
              } catch { /* A vanished worktree is not a match. */ }
            }
          }
          worktreeRoots = [...roots];
        }
      }
    } catch { /* Not a git worktree toplevel. */ }
  }
  const cache = new Map();
  return (cwd) => {
    if (typeof cwd !== "string" || cwd.trim() === "" || cwd.includes("\0")) return false;
    if (cache.has(cwd)) return cache.get(cwd);
    let matched = false;
    if (metadataIdentity(cwd) === rootIdentity) {
      matched = true;
    } else if (isAbsolute(cwd)) {
      let real = null;
      try {
        real = realpathSync(cwd);
        if (!statSync(real).isDirectory()) real = null;
      } catch { real = null; }
      if (real !== null && worktreeRoots.some((wt) => pathInside(wt, real))) {
        if (rootCommonDir !== null) {
          matched = realGitCommonDir(real) === rootCommonDir;
        } else {
          const nestedTop = gitOutputInDir(real, ["rev-parse", "--show-toplevel"]);
          if (!nestedTop) matched = true;
          else {
            try {
              const nestedReal = realpathSync(nestedTop);
              matched = !pathInside(root, nestedReal) || nestedReal === root;
            } catch { matched = false; }
          }
        }
      }
    }
    cache.set(cwd, matched);
    return matched;
  };
}

function readTranscriptPrefix(filePath, maximumBytes) {
  let size;
  try {
    size = statSync(filePath).size;
    if (!Number.isSafeInteger(size) || size < 0) return null;
  } catch {
    return null;
  }
  const prefix = Buffer.alloc(Math.min(size, maximumBytes));
  let descriptor;
  try {
    descriptor = openSync(filePath, "r");
    const bytesRead = readSync(descriptor, prefix, 0, prefix.length, 0);
    return prefix.subarray(0, bytesRead);
  } catch {
    return null;
  } finally {
    if (descriptor !== undefined) {
      try { closeSync(descriptor); } catch { /* Best-effort close after a failed read. */ }
    }
  }
}

export function readTranscriptMetadataBytes(filePath) {
  return readTranscriptPrefix(filePath, MAX_METADATA_BYTES);
}

export function readTranscriptBytes(filePath) {
  try {
    const size = statSync(filePath).size;
    if (!Number.isSafeInteger(size) || size < 0) return null;
    return readFileSync(filePath);
  } catch {
    return null;
  }
}

function isSubagentSessionMeta(meta) {
  for (const obj of [meta, meta?.payload]) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) continue;
    if (obj.source?.subagent !== null && typeof obj.source?.subagent === "object" && !Array.isArray(obj.source.subagent)) return true;
    if (obj.thread_source === "subagent") return true;
    if (typeof obj.parent_thread_id === "string" && obj.parent_thread_id.trim() !== "") return true;
  }
  return false;
}

function directSessionIds(meta) {
  const ids = [];
  const subagent = isSubagentSessionMeta(meta);
  for (const obj of [meta, meta.payload]) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) continue;
    const hasId = typeof obj.id === "string" && obj.id.trim() !== "";
    if (hasId) ids.push(obj.id);
    for (const key of SESSION_ID_KEYS) {
      // In Codex 0.177.4, subagent rollouts record their own UUID in `id` and the root/parent session UUID in `session_id`.
      if (subagent && hasId && (key === "session_id" || key === "sessionId")) continue;
      if (typeof obj[key] === "string" && obj[key].trim() !== "") ids.push(obj[key]);
    }
  }
  return ids;
}

export function candidateMetadata(filePath, projectIdentity, matchesCwd = null) {
  const metadataBytes = readTranscriptMetadataBytes(filePath);
  if (metadataBytes === null) return null;
  const records = parseJsonLines(metadataBytes, MAX_METADATA_LINES);
  const metas = records.map(sessionMetaRecord).filter((value) => value !== null);
  if (metas.length === 0) return null;
  // Only the first session_meta record names this rollout's own id; nested source.subagent ids are never selectors.
  const firstIds = [...new Set(directSessionIds(metas[0]))];
  if (firstIds.length !== 1) return null;
  const sessionId = firstIds[0];
  // Ignore inherited parent session_meta lines that carry a different id, while still checking any record for this id.
  const ownMetas = metas.filter((meta, index) => {
    if (index === 0) return true;
    const ids = [...new Set(directSessionIds(meta))];
    return ids.length === 0 || (ids.length === 1 && ids[0] === sessionId);
  });
  const projectPaths = ownMetas.flatMap((meta) => stringsAtKnownKeys(meta, PROJECT_PATH_KEYS));
  if (projectPaths.length === 0) return null;
  if (typeof matchesCwd === "function") {
    if (!projectPaths.every((path) => matchesCwd(path))) return null;
  } else {
    const identities = projectPaths.map(metadataIdentity);
    if (identities.some((identity) => identity === null) || !identities.every((identity) => identity === projectIdentity)) return null;
  }
  try { return { filePath, sessionId, mtimeMs: statSync(filePath).mtimeMs, spawn: spawnProvenance(ownMetas) }; } catch { return null; }
}

/**
 * The parent a Codex session was SPAWNED from, as its own session_meta records it (`source.subagent.thread_spawn` or `source.subagent`).
 * A fork (`forked_from_id`) copies history and is not a child. Null unless exactly one valid parent is declared.
 */
function spawnProvenance(metas) {
  const found = metas.map((meta) => {
    const body = meta.payload !== null && typeof meta.payload === "object" ? meta.payload : meta;
    const subagent = body?.source?.subagent;
    const spawn = subagent?.thread_spawn && typeof subagent.thread_spawn === "object" ? subagent.thread_spawn : subagent;
    const parentId = spawn?.parent_thread_id ?? subagent?.parent_thread_id ?? body?.source?.thread_spawn?.parent_thread_id ?? body?.parent_thread_id;
    if (typeof parentId !== "string" || !SAFE_ID.test(parentId)) return null;
    const role = [body.agent_role, spawn?.agent_role, subagent?.agent_role].find((value) => typeof value === "string" && SAFE_LABEL.test(value));
    const depth = [spawn?.depth, subagent?.depth].find((value) => Number.isSafeInteger(value) && value >= 0);
    const agentPath = codexAgentPath(spawn?.agent_path ?? subagent?.agent_path ?? body?.source?.thread_spawn?.agent_path ?? body?.agent_path);
    return { parentId, depth: depth ?? null, role: role ?? null, agentPath };
  }).filter((entry) => entry !== null);
  return found.length > 0 && found.every((entry) => entry.parentId === found[0].parentId) ? found[0] : null;
}

/**
 * A claimed current session (`--exclude-session`) is only a claim. When the host resolves its own
 * identity for this runner and it disagrees (or the host's own sources conflict), refuse with the
 * typed identity code instead of reading a transcript on the strength of a wrong claim. An identity the
 * host cannot supply is not a conflict: nothing is compared. `hostHookSessionId` is the identity the
 * Antigravity hook supplied (no environment variable carries it).
 */
export function claimedSessionConflict({ runner, excludeSession, env = process.env, hostHookSessionId = null } = {}) {
  if (typeof excludeSession !== "string" || excludeSession.trim() === "") return null;
  const host = resolveModelRoleHostSessionIdentity({ runner, env, hostHookSessionId });
  if (host.code === "MODEL-ROLE-SESSION-IDENTITY-CONFLICT"
    || (host.ok && host.sessionId !== excludeSession)) {
    return unavailable(runner ?? "unknown", "MODEL-ROLE-SESSION-IDENTITY-CONFLICT");
  }
  return null;
}

// `includeCurrent` (C73 S7) is set by the audit route alone: that route claims no session, so nothing is excluded and the current session is listed too. Its default keeps every other caller
// on the claimed-session proof; no argv of export, list or read can set it.
export function priorProjectMatchingCandidates({ rootDir, runner, excludeSession, env = process.env, homedirFn = homedir, limits, allowEmpty = false, includeCurrent = false } = {}) {
  if (runner !== CODEX_RUNNER) return { unavailable: unavailable(runner ?? "unknown", "runner-transcript-source-unavailable") };
  if (!includeCurrent && (typeof excludeSession !== "string" || excludeSession.trim() === "")) {
    return { unavailable: unavailable(runner, "current-session-identity-unavailable") };
  }
  const root = realDirectory(rootDir);
  if (root === null) return { unavailable: unavailable(runner, "project-root-unavailable") };
  const projectIdentity = repositoryPathIdentityOrSelf(root);
  const cwdMatcher = createRepositoryCwdMatcher(root);
  const sessionsDirectory = resolveCodexSessionsDirectory(env, homedirFn);
  if (sessionsDirectory === null) return { unavailable: unavailable(runner, "runner-session-storage-unavailable") };
  const enumeration = {};
  const candidates = regularJsonlFiles(sessionsDirectory, limits?.maxCandidates ?? MAX_CANDIDATES, enumeration)
    .map((filePath) => candidateMetadata(filePath, projectIdentity, cwdMatcher))
    .filter((candidate) => candidate !== null && (includeCurrent || candidate.sessionId !== excludeSession))
    // Recency, then session id and path: a total order, so a pagination cursor stays stable across equal mtimes.
    .sort((left, right) => right.mtimeMs - left.mtimeMs
      || (left.sessionId < right.sessionId ? -1 : left.sessionId > right.sessionId ? 1 : 0)
      || (left.filePath < right.filePath ? -1 : left.filePath > right.filePath ? 1 : 0));
  // allowEmpty (C29 C1, export only): the name index may still find the session beyond the bound; the caller types the empty case.
  if (candidates.length === 0 && !allowEmpty) {
    return { unavailable: unavailable(runner, "no-prior-project-matching-transcript") };
  }
  return { candidates, boundReached: enumeration.boundReached === true, cwdMatcher };
}

function boundedDetail(value) {
  if (typeof value !== "string") return null;
  const normalized = value.replaceAll("\n", " ").replaceAll("\r", " ").trim();
  return normalized === "" ? null : Buffer.from(normalized).subarray(0, MAX_EXCERPT_DETAIL_BYTES).toString("utf8");
}

function firstString(value, keys, depth = 0) {
  if (depth > 5 || value === null || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (const child of value) {
      const found = firstString(child, keys, depth + 1);
      if (found !== null) return found;
    }
    return null;
  }
  for (const [key, child] of Object.entries(value)) {
    if (keys.has(key) && typeof child === "string") return child;
    if (child && typeof child === "object") {
      const found = firstString(child, keys, depth + 1);
      if (found !== null) return found;
    }
  }
  return null;
}

function operationalExcerpt(bytes) {
  const records = parseJsonLines(bytes);
  const entries = [];
  for (const record of records) {
    const kind = firstString(record, new Set(["type", "event_type", "eventType"]));
    const serializedKind = kind ?? "";
    const tool = firstString(record, new Set(["tool_name", "toolName", "name"]));
    const error = firstString(record, new Set(["error", "error_message", "errorMessage"]));
    const message = firstString(record, new Set(["message"]));
    const relevant = /(?:tool|function|error|failure)/iu.test(serializedKind)
      || error !== null || Boolean(record?.is_error);
    if (!relevant) continue;
    const entry = { kind: serializedKind || (error !== null || record?.is_error ? "error" : "tool-event") };
    if (tool !== null) entry.tool = boundedDetail(tool);
    if (record?.is_error === true || error !== null) entry.outcome = "error";
    const detail = boundedDetail(error ?? message ?? "");
    if (detail !== null) entry.detail = detail;
    entries.push(entry);
  }
  return entries.slice(-MAX_EXCERPT_ENTRIES);
}

/**
 * Recover an excerpt for a known runner.  The explicit `excludeSession` is a
 * required safety proof: without the current session id, this script cannot
 * distinguish a prior matching transcript from the file the caller is writing.
 */
export function recoverRunnerTranscript({ rootDir, runner, excludeSession, env = process.env, homedirFn = homedir } = {}) {
  const found = priorProjectMatchingCandidates({ rootDir, runner, excludeSession, env, homedirFn });
  if (found.unavailable) return found.unavailable;
  const selected = found.candidates[0];
  const bytes = readTranscriptPrefix(selected.filePath, MAX_EXCERPT_BYTES);
  const excerpt = bytes === null ? [] : operationalExcerpt(bytes);
  if (excerpt.length === 0) return unavailable(runner, "prior-project-matching-transcript-has-no-operational-excerpt");
  return {
    schema: SCHEMA,
    status: "available",
    runner,
    selectedSessionId: selected.sessionId,
    excerpt,
  };
}

/**
 * List every metadata-authenticated prior session.  This deliberately exposes
 * neither storage paths nor transcript bodies; an empty excerpt is meaningful
 * and does not make an otherwise authenticated session disappear.
 */
export function listRunnerTranscripts(options = {}) {
  const conflict = claimedSessionConflict(options);
  if (conflict !== null) return conflict;
  const { pageSize, cursor } = options;
  const paged = pageSize !== undefined;
  if (paged && !(Number.isSafeInteger(pageSize) && pageSize >= 1 && pageSize <= MAX_PAGE_SIZE)) {
    return unavailable(CODEX_RUNNER, "invalid-page-size");
  }
  const after = cursor === undefined ? null : decodeListCursor(cursor);
  if (cursor !== undefined && (after === null || !paged)) return unavailable(CODEX_RUNNER, "invalid-cursor");
  const found = priorProjectMatchingCandidates(options);
  if (found.unavailable) return found.unavailable;
  // The position of each candidate in the total order: (mtime desc, session id, duplicate ordinal of equal segments).
  const seen = new Map();
  const keyed = found.candidates.map((candidate) => {
    const base = `${candidate.mtimeMs}|${candidate.sessionId}`;
    const ordinal = seen.get(base) ?? 0;
    seen.set(base, ordinal + 1);
    return { candidate, key: [candidate.mtimeMs, candidate.sessionId, ordinal] };
  });
  const remaining = after === null ? keyed : keyed.filter((entry) => listKeyOrder(entry.key, after) > 0);
  const slice = paged ? remaining.slice(0, pageSize) : remaining;
  const more = slice.length < remaining.length;
  const nextCursor = more ? encodeListCursor(slice[slice.length - 1].key) : null;
  return {
    schema: SCHEMA,
    status: "available",
    runner: CODEX_RUNNER,
    // The candidate enumeration is capped; metadata is complete only when that cap did not truncate it.
    metadataComplete: found.boundReached !== true,
    page: {
      pageSize: paged ? pageSize : null,
      returned: slice.length,
      total: keyed.length,
      more,
      nextCursor,
      nextCall: more ? { operation: "list", pageSize, cursor: nextCursor } : null,
      candidateBoundReached: found.boundReached === true,
    },
    sessions: slice.map(({ candidate }) => ({
      sessionId: candidate.sessionId,
      excerpt: operationalExcerpt(readTranscriptPrefix(candidate.filePath, MAX_EXCERPT_BYTES) ?? Buffer.alloc(0)),
    })),
  };
}

const MAX_PAGE_SIZE = 500;

const MAX_WINDOW_BYTES = 8 * 1024 * 1024;

function encodeListCursor(key) { return Buffer.from(JSON.stringify(key)).toString("base64url"); }

function decodeListCursor(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,1024}$/u.test(value)) return null;
  try {
    const key = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    return Array.isArray(key) && key.length === 3 && typeof key[0] === "number" && Number.isFinite(key[0])
      && typeof key[1] === "string" && Number.isSafeInteger(key[2]) && key[2] >= 0 ? key : null;
  } catch { return null; }
}

/** Order of two list keys in the list's own order: mtime descending, then session id, then duplicate ordinal. */
function listKeyOrder(left, right) {
  if (left[0] !== right[0]) return right[0] - left[0];
  if (left[1] !== right[1]) return left[1] < right[1] ? -1 : 1;
  return left[2] - right[2];
}

/**
 * Read one bounded window of one session's merged raw events, resumable by cursor. The window holds whole lines only (a
 * single line longer than the window is returned whole). `eventsComplete` is true only for the window that reaches the end;
 * `metadataComplete` says the session's segments were authenticated and read as a snapshot. The cursor binds the byte offset
 * to the session digest, so a session that changed between windows is `cursor-stale`, never a silently shifted read.
 */
export function readRunnerTranscriptWindow({ windowBytes, cursor, ...options } = {}) {
  if (!(Number.isSafeInteger(windowBytes) && windowBytes >= 1 && windowBytes <= MAX_WINDOW_BYTES)) {
    return unavailable(CODEX_RUNNER, "invalid-window-size");
  }
  let offset = 0;
  let digest = null;
  if (cursor !== undefined) {
    const match = typeof cursor === "string" ? /^(\d{1,15})\.([0-9a-f]{16})$/u.exec(cursor) : null;
    if (match === null) return unavailable(CODEX_RUNNER, "invalid-cursor");
    offset = Number(match[1]);
    digest = match[2];
  }
  const whole = readRunnerTranscript(options);
  if (whole.status !== "available") return whole;
  return windowOfTranscript(whole, windowBytes, offset, digest);
}

// C73 S7b (CX15): a raw `read` prints at most this many bytes. A session that fits is printed byte for byte as before; a larger one is printed as its first window (the page).
export const READ_PAGE_BOUND_BYTES = 262_144;

// One raw byte can print as up to 3 bytes of JSON text (an invalid byte becomes U+FFFD; a quote, a backslash or a newline becomes 2), and 4096 bytes carry the rest of the page
// (counters, `nextCall`, `nextCommand`, at most READ_PAGE_MAX_CHILD_IDS child ids of at most 128 characters) is allowed 8192 bytes, so a page of this many raw bytes prints inside the
// bound for any path of ordinary length, apart from one line that is longer than the page.
export const READ_PAGE_WINDOW_BYTES = Math.floor((READ_PAGE_BOUND_BYTES - 8192) / 3);

const READ_PAGE_MAX_CHILD_IDS = 25;

/**
 * The raw `read`: the whole session when it fits the bound (unchanged), otherwise the first page plus the ids of the session's child rollouts (the sessions that name it as their
 * spawning parent in this project, ids only) so that they can be read with the same command. The next pages are the explicit window route (`nextCall`).
 */
export function readRunnerTranscriptBounded(options = {}) {
  const whole = readRunnerTranscript(options);
  if (whole.status !== "available" || whole.bytes.length <= READ_PAGE_BOUND_BYTES) return whole;
  const found = priorProjectMatchingCandidates(options);
  const children = [...new Set((found.candidates ?? []).filter((candidate) => candidate.spawn?.parentId === options.sessionId && candidate.sessionId !== options.sessionId)
    .map((candidate) => candidate.sessionId))].sort();
  return { ...windowOfTranscript(whole, READ_PAGE_WINDOW_BYTES, 0, null), paged: true, childSessionCount: children.length, childSessionIds: children.slice(0, READ_PAGE_MAX_CHILD_IDS) };
}

function windowOfTranscript(whole, windowBytes, offset, digest) {
  const all = whole.bytes;
  const wholeDigest = createHash("sha256").update(all).digest("hex").slice(0, 16);
  if (digest !== null && (digest !== wholeDigest || offset >= all.length)) return unavailable(CODEX_RUNNER, "cursor-stale");
  let end = Math.min(all.length, offset + windowBytes);
  let bytes;
  let oversizedLinesOmitted = 0;
  if (end < all.length && all[end - 1] !== 10) {
    const lastNewline = all.subarray(offset, end).lastIndexOf(10);
    if (lastNewline >= 0) {
      end = offset + lastNewline + 1;
      bytes = all.subarray(offset, end);
    } else {
      const next = all.indexOf(10, end);
      const lineEnd = next < 0 ? all.length : next + 1;
      const rawLine = all.subarray(offset, lineEnd);
      if (rawLine.length <= READ_PAGE_WINDOW_BYTES) {
        end = lineEnd;
        bytes = rawLine;
      } else {
        const startLineNumber = offset === 0 ? 1 : all.subarray(0, offset).reduce((count, byte) => count + (byte === 10 ? 1 : 0), 1);
        const lineSha256 = createHash("sha256").update(rawLine).digest("hex");
        bytes = Buffer.from(
          `${JSON.stringify({
            type: "pipeline_oversized_line_omitted",
            lineNumber: startLineNumber,
            byteLength: rawLine.length,
            sha256: lineSha256,
            reason: "single JSONL record exceeded page windowBytes",
          })}\n`,
          "utf8",
        );
        end = lineEnd;
        oversizedLinesOmitted = 1;
      }
    }
  } else {
    bytes = all.subarray(offset, end);
  }
  const done = end >= all.length;
  const nextCursor = done ? null : `${end}.${wholeDigest}`;
  return {
    schema: SCHEMA, status: "available", runner: CODEX_RUNNER,
    segmentCount: whole.segmentCount, segmentOrder: whole.segmentOrder,
    metadataComplete: true,
    eventsComplete: done,
    startOffset: offset, endOffset: end, totalBytes: all.length,
    lineCount: bytes.toString("utf8").split("\n").filter((line) => line !== "").length,
    ...(oversizedLinesOmitted > 0 ? { oversizedLinesOmitted } : {}),
    nextCursor,
    // C73 S7b: the (1-based) line the next window starts at, null at the end.
    nextFromLine: done ? null : all.subarray(0, end).reduce((count, byte) => count + (byte === 10 ? 1 : 0), 1),
    nextCall: done ? null : { operation: "read", windowBytes, cursor: nextCursor },
    bytes,
  };
}

/**
 * Read every project-authenticated segment selected by one public session id.
 * Storage mtime, then pathname, gives a deterministic storage order, not a claim
 * about event chronology. No unrelated/current session or child session is inferred.
 * This explicit read has no transcript size cap. Raw `bytes` are only emitted by
 * the CLI's requested `read` operation; recovery/list stay bounded excerpts.
 */
export function readRunnerTranscript({ sessionId, ...options } = {}) {
  const conflict = claimedSessionConflict(options);
  if (conflict !== null) return conflict;
  const found = priorProjectMatchingCandidates(options);
  if (found.unavailable) return found.unavailable;
  if (typeof sessionId !== "string" || sessionId.trim() === "") {
    return unavailable(CODEX_RUNNER, "requested-session-unavailable");
  }
  const matches = found.candidates.filter((candidate) => candidate.sessionId === sessionId);
  if (matches.length === 0) return unavailable(CODEX_RUNNER, "requested-session-unavailable");
  const currentRoot = realDirectory(options.rootDir);
  if (currentRoot === null) return unavailable(CODEX_RUNNER, "requested-session-unavailable");
  const projectIdentity = repositoryPathIdentityOrSelf(currentRoot);
  const cwdMatcher = found.cwdMatcher ?? createRepositoryCwdMatcher(currentRoot);
  const segments = [...matches].sort((left, right) => left.mtimeMs - right.mtimeMs
    || (left.filePath < right.filePath ? -1 : left.filePath > right.filePath ? 1 : 0));
  const snapshots = [];
  try {
    for (const segment of segments) {
      const before = lstatSync(segment.filePath);
      if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1) throw new Error("segment-unsafe");
      const identity = candidateMetadata(segment.filePath, projectIdentity, cwdMatcher);
      if (identity?.sessionId !== sessionId) throw new Error("segment-identity-changed");
      const bytes = readTranscriptBytes(segment.filePath);
      const after = lstatSync(segment.filePath);
      if (bytes === null || before.dev !== after.dev || before.ino !== after.ino
        || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs
        || bytes.length !== after.size || !after.isFile() || after.nlink !== 1) throw new Error("segment-changed");
      snapshots.push({ segment, identity: after, bytes });
    }
    // Conserved membership and all physical snapshots are rechecked before any output.
    const fresh = priorProjectMatchingCandidates(options);
    const selectedPaths = fresh.candidates?.filter((candidate) => candidate.sessionId === sessionId)
      .map((candidate) => candidate.filePath).sort();
    if (JSON.stringify(selectedPaths) !== JSON.stringify(segments.map((segment) => segment.filePath).sort())) throw new Error("segments-changed");
    for (const snapshot of snapshots) {
      const after = lstatSync(snapshot.segment.filePath), before = snapshot.identity;
      if (!after.isFile() || after.nlink !== 1 || before.dev !== after.dev || before.ino !== after.ino
        || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) throw new Error("segment-changed");
    }
  } catch { return unavailable(CODEX_RUNNER, "requested-session-unavailable"); }
  const chunks = [];
  for (const snapshot of snapshots) {
    if (chunks.length > 0 && chunks[chunks.length - 1].at(-1) !== 10) chunks.push(Buffer.from("\n"));
    chunks.push(snapshot.bytes);
  }
  return { schema: SCHEMA, status: "available", runner: CODEX_RUNNER,
    segmentCount: snapshots.length, segmentOrder: "storage-mtime-then-path", bytes: Buffer.concat(chunks) };
}

// ---------------------------------------------------------------------------------------------
// export (ALF-C-N1-02C; item pipeline.forensics-and-audit-evidence-not-reconstructable)
//
// A project-bound, data-minimising export of ONE session: its project-authenticated segments are
// merged and described by counts, per-segment sha256, record counts and first/last timestamps,
// plus the token usage the host recorded. Neither a storage path nor a transcript body is emitted.
//
// Storage adapters (the only runner-specific part):
//   codex        the existing Codex session collection (same candidate authentication as read).
//   claude       <CLAUDE_CONFIG_DIR or ~/.claude>/projects/<project path, every non-alphanumeric
//                character replaced by "-">/<id>.jsonl, direct children only. A file is a segment of
//                session S when its records declare exactly one sessionId, S, and every cwd they
//                declare is this project. Child (sub-agent) sessions live beside it, never as segments:
//                <project directory>/<S>/subagents/agent-<agentId>.jsonl with agent-<agentId>.meta.json
//                ({agentType, toolUseId, spawnDepth}; the layout guard-dispatch-budget.mjs and
//                usage-ledger.mjs already rely on). A child is listed only when its own records declare
//                session S and this project; its turn span in S comes from the meta toolUseId matched to
//                the parent's tool_use / tool_result blocks.
//   codex        a child is a project-authenticated session whose own session_meta declares
//                source.subagent.thread_spawn.parent_thread_id = S (the spelling lib/runner-own-session-audit.mjs
//                assumes; not verified against a live store). Its turn span comes from the parent's
//                spawn_agent call/output and the last parent call or output naming the child.
//   antigravity  the established brain layout (lib/current-session-artifact-export.mjs): the artifact root
//                <...>/brain/<conversationId> and <artifactRoot>/.system_generated/logs/transcript.jsonl,
//                resolved ONLY from the host context the Antigravity pretool hook supplies
//                (`antigravityArtifactHost`, shaped by antigravityArtifactHostContext); no directory is listed or
//                guessed. The CLI receives it from ONE place: the single-use, expiring handoff file the pretool hook
//                writes (mode 0600, under the git common dir) for exactly this admitted argv of its own conversation
//                (AC-175C, `main` -> exportFromCommandLine); no flag, path or environment variable carries it, and a
//                missing or expired handoff is `antigravity-host-context-unavailable`, any other failure `-invalid`.
//                The export is of the CURRENT conversation only. Child sessions are not recorded there.
//
// Turn model (emitted as `turns.model`): claude = one distinct assistant message.id (usage-ledger.mjs convention);
// codex = one event_msg task_started record; antigravity = one turn.started record. A child's startTurnIndex is the
// parent turn that issued it and endTurnIndex the parent turn in progress at the last parent record that names it
// (Claude: its tool_result; Codex: the last call or output naming it); null where the runner does not record it.
// ---------------------------------------------------------------------------------------------
export const CLAUDE_RUNNER = "claude";

export const ANTIGRAVITY_RUNNER = "antigravity";

export const EXPORT_SEGMENT_ORDER = "first-record-timestamp-then-mtime-then-path";

export const CODEX_USAGE_KEYS = ["input_tokens", "cached_input_tokens", "output_tokens", "reasoning_output_tokens", "total_tokens"];

export const CLAUDE_USAGE_KEYS = ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"];

export const ANTIGRAVITY_USAGE_KEYS = ["input_tokens", "cached_input_tokens", "output_tokens", "reasoning_output_tokens"];

export const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T/u;

export const noUsage = () => ({ status: "unavailable", reason: "transcript-carries-no-usage" });

export const isCounter = (value) => Number.isSafeInteger(value) && value >= 0;

/** The counters a usage object reports, restricted to `keys`; null unless at least one is present and every present one is valid. */
export function observedCounters(usage, keys) {
  if (usage === null || typeof usage !== "object" || Array.isArray(usage)) return null;
  const counters = {};
  for (const key of keys) {
    if (usage[key] === undefined) continue;
    if (!isCounter(usage[key])) return null;
    counters[key] = usage[key];
  }
  return Object.keys(counters).length === 0 ? null : counters;
}

export function summedUsage(source, observations) {
  if (observations.length === 0) return noUsage();
  const counters = {};
  for (const observation of observations) {
    for (const [key, value] of Object.entries(observation)) counters[key] = (counters[key] ?? 0) + value;
  }
  return Object.values(counters).every(isCounter)
    ? { status: "available", source, observations: observations.length, counters }
    : noUsage();
}

/** Codex: the last COMPLETE token_count total_token_usage; an invalid one never replaces a valid one. */
export function codexUsage(records) {
  let last = null;
  for (const row of records) {
    if (row?.type !== "event_msg" || row.payload?.type !== "token_count") continue;
    const usage = row.payload.info?.total_token_usage;
    if (usage && typeof usage === "object" && CODEX_USAGE_KEYS.every((key) => isCounter(usage[key]))) {
      last = Object.fromEntries(CODEX_USAGE_KEYS.map((key) => [key, usage[key]]));
    }
  }
  return last === null ? noUsage() : { status: "available", source: "codex-token-count-total", observations: 1, counters: last };
}

// ---------------------------------------------------------------------------------------------
// audit (C73 S7): the read-only digest of a project's own session transcripts. Measured first: what the claimed-session check protects. `--exclude-session` is a CLAIM that names the
// live transcript so that recovery, list, read and export treat every OTHER session as prior and never read the file being written; none of those verbs writes or binds state, the claim
// only decides which session is left out. The audit leaves nothing out, so it takes no claim, calls claimedSessionConflict nowhere and has no identity to conflict with; the host's own
// identity is read only to mark `current`. Output is bounded fields only: a record number, kind label, role label, time, tool names and refusal codes.
// ---------------------------------------------------------------------------------------------
export const AUDIT_DEFAULT_LINES = 200;

export const AUDIT_MAX_LINES = 500;

export const AUDIT_LIST_CAP = 100;

const AUDIT_LABEL = /^[a-z][a-z0-9_.-]{0,47}$/u;

const AUDIT_TOOL = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/u;

// The same two exact forms usage-ledger-core counts as a refusal (guard denials via hookDenialCode and a script's typed {"status": refused|blocked|unavailable, "code"|"reason": <CODE>}).
// A code anywhere else in a result (prose, a loaded document, a success note) is never counted, so a code-shaped word of a message cannot reach the digest.
const AUDIT_TYPED_REFUSAL = /\\?"status\\?"\s*:\s*\\?"(?:refused|blocked|unavailable)\\?"[\s\S]{0,400}?\\?"(?:code|reason)\\?"\s*:\s*\\?"([A-Z][A-Z0-9]*(?:-[A-Z][A-Z0-9]*)+)\\?"/u;

const auditIsObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

const auditLabel = (value) => (typeof value === "string" && AUDIT_LABEL.test(value) ? value : "other");

function auditResultText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((block) => (typeof block === "string" ? block : auditIsObject(block) && typeof block.text === "string" ? block.text : "")).join("\n");
  return auditIsObject(content) && typeof content.output === "string" ? content.output : "";
}

function auditRefusalCode(text) {
  const found = hookDenialCode(text) ?? AUDIT_TYPED_REFUSAL.exec(text)?.[1] ?? null;
  return found === null || found.length > 80 ? null : found;
}

function auditTime(row) {
  for (const candidate of [row?.timestamp, row?.payload?.timestamp, row?.created_at]) {
    if (typeof candidate !== "string" || !ISO_TIMESTAMP.test(candidate)) continue;
    const ms = Date.parse(candidate);
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }
  return null;
}

/** One record as bounded fields. `tools` and `refusals` are the full lists (the caller counts them); only labels and codes, never a text. */
function auditRow(runner, row, record) {
  const entry = { record, kind: "other", role: null, at: auditTime(row), tools: [], refusals: [], sidechain: false };
  if (!auditIsObject(row)) return entry;
  if ((runner === ANTIGRAVITY_RUNNER || Number.isInteger(row.step_index)) && typeof row.type === "string") {
    if (row.type === "USER_INPUT") {
      entry.kind = "user_input";
      entry.role = row.source === "USER_EXPLICIT" ? "user" : "system";
    } else if (row.type === "PLANNER_RESPONSE") {
      entry.kind = "planner_response";
      entry.role = "assistant";
      for (const call of Array.isArray(row.tool_calls) ? row.tool_calls : []) {
        if (auditIsObject(call)) entry.tools.push(typeof call.name === "string" && AUDIT_TOOL.test(call.name) ? call.name : "other");
      }
    } else if (row.type === "GENERIC") {
      entry.kind = "tool_result";
      entry.role = "tool";
      const code = auditRefusalCode([row.error, row.content].filter((value) => typeof value === "string").join("\n"));
      if (code !== null) entry.refusals.push(code);
    } else {
      entry.kind = auditLabel(row.type.toLowerCase());
    }
    return entry;
  }
  if (runner === CLAUDE_RUNNER) {
    entry.kind = auditLabel(row.type);
    entry.role = auditIsObject(row.message) && typeof row.message.role === "string" ? auditLabel(row.message.role) : null;
    entry.sidechain = row.isSidechain === true;
    for (const block of auditIsObject(row.message) && Array.isArray(row.message.content) ? row.message.content : []) {
      if (!auditIsObject(block)) continue;
      if (block.type === "tool_use") entry.tools.push(typeof block.name === "string" && AUDIT_TOOL.test(block.name) ? block.name : "other");
      if (block.type === "tool_result" && block.is_error === true) {
        const code = auditRefusalCode(auditResultText(block.content));
        if (code !== null) entry.refusals.push(code);
      }
    }
    return entry;
  }
  const payload = auditIsObject(row.payload) ? row.payload : null;
  entry.kind = auditLabel(payload?.type ?? row.type);
  entry.role = typeof payload?.role === "string" ? auditLabel(payload.role) : null;
  if (payload !== null && (payload.type === "function_call" || payload.type === "custom_tool_call")) entry.tools.push(typeof payload.name === "string" && AUDIT_TOOL.test(payload.name) ? payload.name : "other");
  if (payload !== null && (payload.type === "function_call_output" || payload.type === "custom_tool_call_output")) {
    const code = auditRefusalCode(auditResultText(payload.output));
    if (code !== null) entry.refusals.push(code);
  }
  return entry;
}

const AUDIT_TOP = 50;

const auditCounts = (map) => Object.fromEntries([...map.entries()].sort((left, right) => right[1] - left[1] || (left[0] < right[0] ? -1 : 1)).slice(0, AUDIT_TOP));

/**
 * The digest of merged session records: whole-session counts plus one window of `maxLines` records from record number `fromLine` (1-based).
 * C73 G9a: `childRecordSets` (one record list per child session; anything else is skipped) adds the refusals inside child sessions to `refusalsByCode`
 * and says how many there were (`childSessionCount`, `childRefusalCount`, `childToolCallCount`); `toolCallCount`, `toolsByName` and the window stay the session's own.
 * Without a child session the summary keeps its earlier shape.
 */
export function auditDigest(runner, records, { fromLine = 1, maxLines = AUDIT_DEFAULT_LINES } = {}, childRecordSets = []) {
  const rows = records.map((row, index) => auditRow(runner, row, index + 1));
  const tools = new Map(), refusals = new Map();
  let toolCallCount = 0;
  for (const row of rows) {
    for (const name of row.tools) { tools.set(name, (tools.get(name) ?? 0) + 1); toolCallCount += 1; }
    for (const code of row.refusals) refusals.set(code, (refusals.get(code) ?? 0) + 1);
  }
  const child = { childSessionCount: 0, childRefusalCount: 0, childToolCallCount: 0 };
  for (const childRecords of childRecordSets) {
    if (!Array.isArray(childRecords)) continue;
    child.childSessionCount += 1;
    childRecords.forEach((row, index) => {
      const entry = auditRow(runner, row, index + 1);
      for (const code of entry.refusals) { refusals.set(code, (refusals.get(code) ?? 0) + 1); child.childRefusalCount += 1; }
      child.childToolCallCount += entry.tools.length;
    });
  }
  const slice = rows.slice(fromLine - 1, fromLine - 1 + maxLines);
  const toLine = fromLine - 1 + slice.length;
  return {
    summary: { recordCount: rows.length, toolCallCount, toolsByName: auditCounts(tools), refusalsByCode: auditCounts(refusals), sidechainRecordCount: rows.filter((row) => row.sidechain).length,
      ...(child.childSessionCount > 0 ? child : {}) },
    window: { fromLine, toLine, returned: slice.length, total: rows.length, nextFromLine: toLine < rows.length ? toLine + 1 : null },
    records: slice.map(({ record, kind, role, at, tools: calls, refusals: codes, sidechain }) => ({ record, kind, role, at, ...(calls.length > 0 ? { tools: calls.slice(0, 16) } : {}),
      ...(codes.length > 0 ? { refusals: codes.slice(0, 16) } : {}), ...(sidechain ? { sidechain: true } : {}) })),
  };
}

/** The runner of the current session as the host environment names it: exactly one of Claude and Codex, else null (never guessed). */
export function auditRunnerFromEnvironment(env = process.env) {
  const claude = resolveModelRoleHostSessionIdentity({ runner: CLAUDE_RUNNER, env }).ok, codex = resolveModelRoleHostSessionIdentity({ runner: CODEX_RUNNER, env }).ok;
  return claude === codex ? null : claude ? CLAUDE_RUNNER : CODEX_RUNNER;
}

/** The host's own session id for `runner`, or null when the host does not supply one. Used only to mark `current`; it is never compared with a claim. */
export function auditCurrentSessionId(runner, env = process.env) {
  const host = resolveModelRoleHostSessionIdentity({ runner, env });
  return host.ok ? host.sessionId : null;
}

/** Z.97: when `audit --session <id>` fails for the live session id, point explicitly to `audit-current` without changing `status`/`reason`. */
export function auditLiveSessionUnavailableRepair(result, { runner, sessionId, current, rootDir } = {}) {
  if (!result || result.status !== "unavailable") return result;
  if (typeof sessionId !== "string" || sessionId === "" || current === null || sessionId !== current) return result;
  if (result.reason !== "requested-session-unavailable" && result.reason !== "no-prior-project-matching-transcript" && result.reason !== "no-project-matching-transcript") return result;
  const rootArg = typeof rootDir === "string" && rootDir !== "" ? rootDir : "<repo>";
  return {
    ...result,
    repair: `this session id is your active live session; run audit-current --root ${rootArg} --runner ${runner} --metadata-consent approved instead of audit`,
  };
}

/** Antigravity brain transcripts emit USER_INPUT / PLANNER_RESPONSE steps instead of legacy turn.started / turn.completed. */
export function antigravityTurnMode(records) {
  if (!Array.isArray(records)) return "legacy";
  if (records.some((row) => row?.type === "turn.started" || row?.type === "turn.completed")) return "legacy";
  if (records.some((row) => row?.type === "USER_INPUT" && row?.source !== "SYSTEM")) return "user-input";
  if (records.some((row) => row?.type === "PLANNER_RESPONSE")) return "planner-response";
  return "legacy";
}

export function isAntigravityTurnStart(row, mode) {
  if (mode === "legacy") return row?.type === "turn.started";
  if (mode === "user-input") return row?.type === "USER_INPUT" && row?.source !== "SYSTEM";
  if (mode === "planner-response") return row?.type === "PLANNER_RESPONSE";
  return false;
}

export function isAntigravityTurnEnd(row, mode) {
  return mode === "legacy" ? row?.type === "turn.completed" : row?.type === "PLANNER_RESPONSE";
}

export function antigravityStepToolCallCount(row) {
  return row?.type === "PLANNER_RESPONSE" && Array.isArray(row.tool_calls) ? row.tool_calls.length : 0;
}
