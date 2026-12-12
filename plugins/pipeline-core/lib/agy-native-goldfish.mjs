// SPDX-License-Identifier: SUL-1.0
// Native Antigravity Goldfish dispatch (candidate 20, G20-8 B): an Antigravity-hosted Elephant dispatches goldfish-implementor,
// goldfish-mechanic and goldfish-deep through the host's own `invoke_subagent`, admitted like a Claude Agent call (generated briefing,
// selected model, write-capable carrier -- all judged by hooks/guard-dispatch.mjs) with NO per-dispatch PO consent. What the Claude route
// gets from the runner, this module gets from what the host WRITES (specs/sprint-alfred-epic/evidence/held-patches/
// w252-agy-native-subagent-measurement.md; every fact below is measured there):
//
//   * the hook payload has exactly eight keys, a child has its own conversationId and NO parent field;
//   * the host writes <brain root>/<parentId>/.system_generated/subagents/<childId>.json = { conversationId, subagentDescriptor {typeName,
//     role}, state, spawnStepIndex, workspaceUris }; the brain root is the parent directory of the payload's artifactDirectoryPath. A child
//     is BOUND when exactly one parent directory holds a descriptor named after its id;
//   * the alias (Model) is only in the parent's call; every child call carries the RESOLVED modelName. MEASURED (M4c/M10, 2026-11-07): the
//     alias does NOT select a model -- `flash` AND `pro` both resolved to `gemini-3.8-flash-tiered`, and a child launched WITHOUT a Model
//     inherits the main session's model (`gemini-4-argon-medium`). The child's modelName is therefore only COMPARED with the registry's
//     Antigravity cell for its duty and RECORDED (G20-43, PO 2026-11-07; C34 Gemini 4 update: record instead of refuse); a mismatch is never a
//     denial. The routing is: goldfish-implementor gemini-4-hydrogen-high, goldfish-deep gemini-4-neon-high, goldfish-mechanic
//     gemini-4-hydrogen-low (all Model `flash`), the Critic inherits (no Model);
//   * invoke_subagent args are FLAT (TypeName, Role, Prompt, Model, Workspace) and may be JSON-string-encoded ("\"flash\"").
//
// Measured by the M4b run (scratch/agy-m4b-findings.md, specs/sprint-alfred-epic/evidence/held-patches/w258-c20-agy-native-isolation.notes.md):
//
//   * `Workspace: "branch"` in a git workspace creates a REAL git worktree of the parent repository below
//     <home>/.gemini/antigravity-cli/worktrees/<parentId>/subagent-<...> on a new branch, cut from the parent's COMMITTED HEAD (uncommitted
//     parent changes are not in it); two code writers run in parallel with no conflict; the child's commit lands in the shared object database
//     and nothing is merged back (scripts/agy-native-integrate.mjs is the Elephant's take-over);
//   * the child's hook payload names its worktree FIRST in workspacePaths and the parent repository second; the worktree is outside the project
//     and carries no governance marker, so it is resolved to its repository here (resolveNativeChildGovernance) and governed like the parent;
//   * a finished child's descriptor STAYS SUBAGENT_STATE_ALIVE, so no rule may count ALIVE children.
//
// NOT measured, so not assumed: the exact spelling of modelName beyond the two values above, the descriptor state of a killed or
// failed child, descriptor timing, a hook at a child's end.

import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";

import { briefedReportPathFromPrompt, readTranscriptPrefixRows } from "./guard-dispatch-budget-part-1.mjs";
import { registeredFunctionalTaskRoutes } from "./model-role-route-source.mjs";

const DUTY_OF = Object.freeze({ "goldfish-implementor": "implement", "goldfish-mechanic": "mechanic", "goldfish-deep": "deep" });
const CRITIC_DUTY_OF = Object.freeze({ critic: "critic_normal" });
const SAFE_ID = /^[A-Za-z0-9._-]{1,128}$/u;

export const bareNativeType = (value) => (typeof value === "string" && value.startsWith("pipeline-core:") ? value.slice("pipeline-core:".length) : value);
export const isNativeCodeWriterType = (value) => Object.hasOwn(DUTY_OF, bareNativeType(value) ?? "");
const normalizeModel = (value) => String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9.]+/gu, "-").replace(/^-+|-+$/gu, "");
const tierOfModel = (value) => {
  const name = normalizeModel(value);
  return /flash.?lite/u.test(name) ? "flash-lite" : /(?:flash|neon|hydrogen)/u.test(name) ? "flash" : /(?:^|-)(?:pro|carbon|argon)(?:-|$)/u.test(name) ? "pro" : null;
};

/** One level of JSON string encoding, as the greenfield transcript shows it (Model as the string `"flash"` with its quotes). */
export function decodeNativeInvokeArgs(args) {
  if (args === null || typeof args !== "object" || Array.isArray(args)) return args;
  const decoded = {};
  for (const [key, value] of Object.entries(args)) {
    let next = value;
    if (typeof value === "string" && value.length >= 2 && value.startsWith("\"")) {
      try { const parsed = JSON.parse(value); if (typeof parsed === "string") next = parsed; } catch { /* keep the raw string */ }
    }
    decoded[key] = next;
  }
  return decoded;
}

function brainContext(input) {
  const conversationId = input?.conversationId;
  const artifact = input?.artifactDirectoryPath;
  if (typeof conversationId !== "string" || !SAFE_ID.test(conversationId) || typeof artifact !== "string" || artifact.trim() === "") return null;
  return { conversationId, brainRoot: dirname(artifact) };
}

const subagentDirectory = (brainRoot, parentId) => join(brainRoot, parentId, ".system_generated", "subagents");

function readDescriptor(path, childId) {
  try {
    const record = JSON.parse(readFileSync(path, "utf8"));
    const typeName = record?.subagentDescriptor?.typeName;
    if (record?.conversationId !== childId || typeof typeName !== "string" || typeName === "") return null;
    return { typeName: bareNativeType(typeName), role: record.subagentDescriptor.role, state: record.state, spawnStepIndex: record.spawnStepIndex };
  } catch { return null; }
}

/** Resolve a hook payload to "a child of session P of type T" from the descriptor the host wrote, or say it is not a child. */
export function bindNativeChild(input) {
  const context = brainContext(input);
  if (context === null) return { status: "not-a-child" };
  let parents;
  try { parents = readdirSync(context.brainRoot, { withFileTypes: true }).filter((entry) => entry.isDirectory() && SAFE_ID.test(entry.name)); }
  catch { return { status: "not-a-child" }; }
  const matches = [];
  for (const parent of parents) {
    const path = join(subagentDirectory(context.brainRoot, parent.name), `${context.conversationId}.json`);
    if (existsSync(path)) matches.push({ parentConversationId: parent.name, path });
  }
  if (matches.length === 0) return { status: "not-a-child" };
  if (matches.length > 1) return { status: "ambiguous", parents: matches.map((match) => match.parentConversationId) };
  const descriptor = readDescriptor(matches[0].path, context.conversationId);
  if (descriptor === null) return { status: "invalid", parentConversationId: matches[0].parentConversationId };
  return { status: "child", childConversationId: context.conversationId, parentConversationId: matches[0].parentConversationId, ...descriptor };
}

/** The model the dispatch selection resolved for a role: the registry's Antigravity cell for its duty. Null = no opinion (route source unreadable). */
export function expectedNativeModel(type, routeSource = registeredFunctionalTaskRoutes()) {
  const bare = bareNativeType(type);
  const duty = DUTY_OF[bare] ?? CRITIC_DUTY_OF[bare];
  if (!duty || !routeSource?.ok || !Array.isArray(routeSource.taskRoutes)) return null;
  const route = routeSource.taskRoutes.find((entry) => entry.runner === "antigravity" && entry.taskRoute === `duty.${duty}`);
  const value = route?.selector?.value ?? route?.cell?.selector?.value;
  return typeof value === "string" && value !== "" ? { duty, value } : null;
}

const deny = (code, reason) => ({ ok: false, code, reason: `${code}: ${reason}` });

/**
 * C72 W2-AW (C54): the recorded comparison of the model a native Goldfish child resolved to against the registry cell. A host that exposes no
 * modelName leaves the model `declared-unobserved` (the declared route, never a wrong default and never a mismatch notice); an exposed one is carried.
 * C23 / C34 (Antigravity greenfield F4a): the host names the configured family with its own alias (e.g. gemini-4-hydrogen-tiered-high for
 * gemini-4-hydrogen-high); neon/hydrogen map to the flash worker tier and carbon/argon to the pro frontier tier.
 */
export function nativeModelCheck(modelName, expected) {
  if (typeof modelName !== "string" || modelName.trim() === "") return { status: "declared-unobserved", resolved: null, expected };
  const status = normalizeModel(modelName) === normalizeModel(expected.value) ? "match"
    : tierOfModel(modelName) !== null && tierOfModel(modelName) === tierOfModel(expected.value) ? "tier-match" : "mismatch";
  return { status, resolved: modelName, expected };
}

/**
 * A hook call from a native child: attribute it to its parent, enforce review-tier parity on a Critic child (`AGY-CRITIC-TIER-DOWNGRADE`
 * when a Critic child runs on Flash/Hydrogen while the review route selects Pro/Carbon/Argon), and RECORD the model a Goldfish child
 * actually resolved to next to the registry cell (G20-43: a Goldfish model mismatch is reported in `modelCheck` and one `notice` line).
 */
export function evaluateNativeChildCall(input, { routeSource } = {}) {
  const bound = bindNativeChild(input);
  if (bound.status === "not-a-child") return { ok: true, attributed: null };
  if (bound.status === "ambiguous") {
    return deny("AGY-NATIVE-CHILD-BINDING-AMBIGUOUS", `more than one session directory (${bound.parents.join(", ")}) holds a descriptor for this conversation, so it cannot be bound to one parent. Repair: stop this child with manage_subagents (kill) and dispatch it again from the parent.`);
  }
  if (bound.status === "invalid") {
    return deny("AGY-NATIVE-CHILD-DESCRIPTOR-INVALID", `the host descriptor for this conversation under parent ${bound.parentConversationId} is unreadable or names another conversation. Repair: stop this child with manage_subagents (kill) and dispatch it again from the parent.`);
  }
  const attributed = {
    parentConversationId: bound.parentConversationId, childConversationId: bound.childConversationId,
    typeName: bound.typeName, role: bound.role, spawnStepIndex: bound.spawnStepIndex,
  };
  if (bound.typeName === "critic") {
    const expected = expectedNativeModel("critic", routeSource);
    const resolved = input?.modelName ?? null;
    const resolvedTier = resolved === null ? null : tierOfModel(resolved);
    if (expected !== null && tierOfModel(expected.value) === "pro" && (resolvedTier === "flash" || resolvedTier === "flash-lite")) {
      return deny("AGY-CRITIC-TIER-DOWNGRADE", `child critic (parent ${bound.parentConversationId}) resolved to model ${JSON.stringify(resolved)} (${resolvedTier} tier) while duty.${expected.duty} selects ${JSON.stringify(expected.value)} (pro review tier). A Flash-tier Critic under-audits multi-module candidates. Repair: refresh the global Antigravity runner view with node <plugin-root>/install-agy.mjs --refresh --yes, restart Antigravity so agents/critic.md loads model: pro in its sandbox, and dispatch critic with NO Model field on invoke_subagent.`);
    }
    return { ok: true, attributed, ...(expected === null ? {} : { modelCheck: { status: resolvedTier === tierOfModel(expected.value) ? "tier-match" : "unobserved", resolved, expected } }) };
  }
  if (!isNativeCodeWriterType(bound.typeName)) return { ok: true, attributed };
  const expected = expectedNativeModel(bound.typeName, routeSource);
  if (expected === null) return { ok: true, attributed, modelCheck: "no-opinion" };
  // G20-43: the resolved model is RECORDED next to the expected registry cell and never refused. The host's Model alias does not select a
  // model (measured), so a refusal here only blocked every happy-path child with a repair nobody could run.
  const modelCheck = nativeModelCheck(input?.modelName, expected);
  const { status, resolved } = modelCheck;
  if (status !== "mismatch") return { ok: true, attributed, modelCheck };
  return {
    ok: true, attributed, modelCheck,
    notice: `AGY-NATIVE-CHILD-MODEL-NOTICE: child ${bound.typeName} (parent ${bound.parentConversationId}) resolved to model ${JSON.stringify(resolved)}, the expected cell for duty.${expected.duty} is ${JSON.stringify(expected.value)}; admitted and recorded (the host's Model alias does not select a model). If the parent call passed inherit or no Model, re-issue it with Model: "flash" (the dispatch guard requires it for this role); if it passed flash, the host resolved the alias to the session model: nothing to repair, the observation is recorded in the verdict modelCheck.`,
  };
}

// C75-C (R-3, AC-264 closest accepted criterion): the discovery the audit route / `usage-ledger --run` needs for Antigravity. The brain of the per-user home is
// `<home>/.gemini/antigravity/brain/<conversation id>/.system_generated/logs/transcript.jsonl` (the layout lib/current-session-artifact-export.mjs validates); a conversation
// belongs to a project when its transcript names the project root, and a child belongs to it when a kept conversation's own subagent descriptor names it (the role is the
// descriptor's typeName). The binding by root text is a measured-by-fixture reading, not a host-recorded workspace field: the brain records none (not measured on a live store).
const BRAIN_CONVERSATION_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;
const BRAIN_EXAMINED_CAP = 400;
const BRAIN_TRANSCRIPT_MAX_BYTES = 64 * 1024 * 1024;
const antigravityBrainCandidates = (home) => [
  join(home, ".gemini", "antigravity-cli", "brain"),
  join(home, ".gemini", "antigravity", "brain"),
];

export function antigravityBrainRoot(home, deps = {}) {
  const exists = deps.existsSync ?? existsSync;
  const candidates = antigravityBrainCandidates(home);
  return candidates.find((candidate) => exists(candidate)) ?? candidates[0];
}

export function antigravityBrainRoots(home, deps = {}) {
  const exists = deps.existsSync ?? existsSync;
  const candidates = antigravityBrainCandidates(home);
  const existing = candidates.filter((candidate) => exists(candidate));
  return existing.length > 0 ? existing : [candidates[0]];
}

function expandRootVariants(root) {
  const isWindowsDrive = /^[A-Za-z]:[\\/]/u.test(root);
  const variants = [root];
  if (isWindowsDrive) {
    const rest = root.slice(2);
    const slashes = [rest.replace(/\//gu, "\\"), rest.replace(/\\/gu, "/")];
    const fwd = slashes[1];
    const encodedFwd = encodeURI(fwd);
    const drives = [root[0].toUpperCase(), root[0].toLowerCase()];
    for (const drive of drives) {
      for (const tail of slashes) variants.push(`${drive}:${tail}`);
      variants.push(`${drive}%3A${fwd}`, `${drive}%3a${fwd}`);
      if (encodedFwd !== fwd) variants.push(`${drive}:${encodedFwd}`, `${drive}%3A${encodedFwd}`, `${drive}%3a${encodedFwd}`);
    }
  }
  return {
    caseInsensitive: isWindowsDrive,
    needles: variants.flatMap((variant) => [variant, JSON.stringify(variant).slice(1, -1)]),
  };
}

const SKIP_DECLARED_KEYS = new Set(["tool_calls", "tool_results", "tool_output", "tool_result", "function_call", "function_call_output", "args", "arguments"]);

function normalizeWorkspacePath(raw) {
  if (typeof raw !== "string") return null;
  let value = raw.trim();
  if (value === "") return null;
  if (value.startsWith("file://")) {
    let rest = value.slice("file://".length);
    try { rest = decodeURIComponent(rest); } catch { /* keep raw rest */ }
    if (/^\/[A-Za-z]:/u.test(rest)) rest = rest.slice(1);
    value = rest;
  }
  if (/^[A-Za-z]:[\\/]/u.test(value)) {
    value = value.replace(/\\/gu, "/").toLowerCase();
    return value.length > 3 ? value.replace(/\/+$/u, "") : value;
  }
  return value.startsWith("/") && value.length > 1 ? value.replace(/\/+$/u, "") : value.replace(/\/+$/u, "");
}

const workspaceMatchesRoot = (declaredNorm, rootNorm) => declaredNorm !== null && rootNorm !== null
  && (declaredNorm === rootNorm || (rootNorm.endsWith("/") ? declaredNorm.startsWith(rootNorm) : declaredNorm.startsWith(`${rootNorm}/`)));

function extractDeclaredWorkspacesFromText(str, out) {
  if (!str.includes("Active Workspaces:") && !str.includes("Command Working Directory:")) return;
  const lines = str.split(/\r?\n/u);
  for (let i = 0; i < lines.length; i += 1) {
    const cwdMatch = /^Command Working Directory:\s*(.+)$/u.exec(lines[i]);
    if (cwdMatch) {
      const val = cwdMatch[1].trim();
      if (val !== "") out.push(val);
      continue;
    }
    if (/^Active Workspaces:\s*$/u.test(lines[i])) {
      for (let j = i + 1; j < lines.length; j += 1) {
        const item = /^\s*-\s+(.+)$/u.exec(lines[j]);
        if (!item) break;
        const val = item[1].trim();
        if (val !== "") out.push(val);
        i = j;
      }
    }
  }
}

function extractDeclaredWorkspacesFromValue(value, out, seen) {
  if (typeof value === "string") { extractDeclaredWorkspacesFromText(value, out); return; }
  if (value === null || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) extractDeclaredWorkspacesFromValue(item, out, seen);
    return;
  }
  if (typeof value.cwd === "string" && value.cwd.trim() !== "") out.push(value.cwd);
  for (const field of [value.workspacePaths, value.workspaceUris]) {
    if (typeof field === "string" && field.trim() !== "") out.push(field);
    else if (Array.isArray(field)) {
      for (const item of field) if (typeof item === "string" && item.trim() !== "") out.push(item);
    }
  }
  for (const [key, child] of Object.entries(value)) {
    if (!SKIP_DECLARED_KEYS.has(key)) extractDeclaredWorkspacesFromValue(child, out, seen);
  }
}

function extractDeclaredWorkspacesFromTranscript(text) {
  const out = [];
  for (const line of text.split(/\r?\n/u)) {
    if (line.trim() === "") continue;
    try { extractDeclaredWorkspacesFromValue(JSON.parse(line), out, new Set()); }
    catch { extractDeclaredWorkspacesFromText(line, out); }
  }
  return out;
}

function collectDescriptorWorkspaceUris(examined) {
  const ownUris = new Map();
  const childUris = new Map();
  const append = (map, key, uris) => {
    if (uris.length === 0) return;
    const list = map.get(key) ?? [];
    list.push(...uris);
    map.set(key, list);
  };
  for (const entry of examined) {
    const dir = subagentDirectory(entry.brainRoot, entry.conversationId);
    let files = [];
    try { files = readdirSync(dir); } catch { continue; }
    for (const name of files) {
      if (!name.endsWith(".json")) continue;
      try {
        const record = JSON.parse(readFileSync(join(dir, name), "utf8"));
        const uris = Array.isArray(record?.workspaceUris) ? record.workspaceUris.filter((u) => typeof u === "string" && u.trim() !== "") : [];
        if (uris.length === 0) continue;
        append(ownUris, `${entry.brainRoot}\0${entry.conversationId}`, uris);
        const childId = name.slice(0, -".json".length);
        if (BRAIN_CONVERSATION_ID.test(childId) && record?.conversationId === childId) append(childUris, `${entry.brainRoot}\0${childId}`, uris);
      } catch { /* ignore unreadable descriptor */ }
    }
  }
  return { ownUris, childUris };
}

/** `{ status: "unavailable", reason }` (no brain directory can be listed) or `{ status: "available", conversations: [{ conversationId, filePath, mtimeMs, role: { child, agentType } }], boundReached }`, newest first. Reads, never writes. */
export function listAntigravityBrain({ brainRoot, brainRoots, projectRoots }) {
  const rawRoots = [
    ...(Array.isArray(brainRoots) ? brainRoots : []),
    ...(typeof brainRoot === "string" && brainRoot !== "" ? [brainRoot] : []),
  ];
  const roots = [...new Set(rawRoots.filter((entry) => typeof entry === "string" && entry !== ""))];
  let listableRoots = 0;
  const physical = [];
  for (const root of roots) {
    let names;
    try {
      names = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory() && BRAIN_CONVERSATION_ID.test(entry.name)).map((entry) => entry.name);
      listableRoots += 1;
    } catch { continue; }
    for (const id of names) {
      const filePath = join(root, id, ".system_generated", "logs", "transcript.jsonl");
      try {
        const stat = lstatSync(filePath);
        if (stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.size <= BRAIN_TRANSCRIPT_MAX_BYTES) {
          physical.push({ conversationId: id, filePath, mtimeMs: stat.mtimeMs, brainRoot: root });
        }
      } catch { /* no transcript for this conversation */ }
    }
  }
  if (listableRoots === 0) return { status: "unavailable", reason: "antigravity-brain-not-listable" };
  physical.sort((left, right) => right.mtimeMs - left.mtimeMs || (left.conversationId < right.conversationId ? -1 : 1));
  const examined = physical.slice(0, BRAIN_EXAMINED_CAP);
  const exactNeedles = new Set();
  const lowerNeedles = new Set();
  const normalizedProjectRoots = [];
  for (const root of projectRoots) {
    if (typeof root !== "string" || root === "") continue;
    const norm = normalizeWorkspacePath(root);
    if (norm !== null) normalizedProjectRoots.push(norm);
    const expanded = expandRootVariants(root);
    const target = expanded.caseInsensitive ? lowerNeedles : exactNeedles;
    for (const needle of expanded.needles) target.add(expanded.caseInsensitive ? needle.toLowerCase() : needle);
  }
  const exactList = [...exactNeedles];
  const lowerList = [...lowerNeedles];
  const { ownUris, childUris } = collectDescriptorWorkspaceUris(examined);
  const mine = new Map();
  for (const entry of examined) {
    if (mine.has(entry.conversationId)) continue;
    let text;
    try { text = readFileSync(entry.filePath, "utf8"); } catch { continue; }
    const key = `${entry.brainRoot}\0${entry.conversationId}`;
    const declaredNorms = [...extractDeclaredWorkspacesFromTranscript(text), ...(ownUris.get(key) ?? []), ...(childUris.get(key) ?? [])]
      .map(normalizeWorkspacePath).filter((norm) => norm !== null);
    const matched = declaredNorms.length > 0
      ? declaredNorms.some((declared) => normalizedProjectRoots.some((root) => workspaceMatchesRoot(declared, root)))
      : exactList.some((needle) => text.includes(needle))
        || (lowerList.length > 0 && (() => { const lower = text.toLowerCase(); return lowerList.some((needle) => lower.includes(needle)); })());
    if (matched) mine.set(entry.conversationId, { ...entry, role: { child: false, agentType: null } });
  }
  for (const [parentId, parentEntry] of [...mine.entries()]) {
    const directory = subagentDirectory(parentEntry.brainRoot, parentId);
    let files = [];
    try { files = readdirSync(directory); } catch { /* no subagent descriptors */ }
    for (const name of files) {
      const childId = name.endsWith(".json") ? name.slice(0, -".json".length) : "";
      const entry = BRAIN_CONVERSATION_ID.test(childId)
        ? examined.find((candidate) => candidate.conversationId === childId && candidate.brainRoot === parentEntry.brainRoot)
          ?? examined.find((candidate) => candidate.conversationId === childId)
        : undefined;
      const descriptor = entry === undefined ? null : readDescriptor(join(directory, name), childId);
      if (descriptor !== null) mine.set(childId, { ...entry, role: { child: true, agentType: descriptor.typeName } });
    }
  }
  return {
    status: "available",
    conversations: [...mine.values()].map(({ brainRoot: _brainRoot, ...conversation }) => conversation),
    boundReached: physical.length > examined.length,
  };
}

/** Tracked files with uncommitted changes (staged or not) in a git working tree; [] when git cannot say, since this is a hygiene check. */
function uncommittedTrackedPaths(root) {
  const res = spawnSync("git", ["status", "--porcelain", "--untracked-files=no"], { cwd: root, encoding: "utf8", shell: false, timeout: 15_000 });
  if (res.error || res.status !== 0) return [];
  return String(res.stdout).split("\n").filter((line) => line.length > 3).map((line) => line.slice(3));
}

/**
 * C11 (PO decision): the push-approval record is the one Pipeline-owned path a branch start ignores. push-prepare folds it into a commit by itself and
 * commit-pipeline-owned refuses (CPO-FOREIGN-CHANGES) to commit it by hand, so demanding a commit of it here contradicted that route. Exact path only.
 */
const PIPELINE_OWNED_STATE_FILE = "project/pipeline-state.json";

/**
 * The parent's invoke_subagent call that names a code-writing Goldfish (M4b): every code writer runs in its own branch worktree, in parallel.
 * `Workspace: "branch"` is required (absent, "inherit" and "share" would give the child the shared tree), and the worktree starts at the
 * committed HEAD, so uncommitted tracked changes of the parent are refused before dispatch. Finished children stay ALIVE (M4b item 6), so
 * nothing here counts children.
 */
export function evaluateNativeGoldfishParentCall(input, nativeSubagents) {
  const writers = (Array.isArray(nativeSubagents) ? nativeSubagents : []).filter((entry) => isNativeCodeWriterType(entry?.TypeName));
  if (writers.length === 0) return { ok: true, codeWriter: false };
  for (const writer of writers) {
    if (writer.Workspace !== "branch") {
      return deny("AGY-NATIVE-WORKSPACE-NOT-ISOLATED", `${bareNativeType(writer.TypeName)} is dispatched with Workspace ${JSON.stringify(writer.Workspace ?? null)}, which gives it the shared working tree. A code-writing child runs in its own git worktree on its own branch (measured, M4b). Repair: pass Workspace: "branch" for every code-writing child; several may run in parallel.`);
    }
  }
  const root = Array.isArray(input?.workspacePaths) && typeof input.workspacePaths[0] === "string" ? input.workspacePaths[0] : null;
  const dirty = root === null ? [] : uncommittedTrackedPaths(root).filter((path) => path !== PIPELINE_OWNED_STATE_FILE);
  if (dirty.length > 0) {
    return deny("AGY-NATIVE-WORKTREE-UNCOMMITTED", `a branch worktree starts at the committed HEAD, so the uncommitted changes of this working tree (${dirty.slice(0, 5).join(", ")}${dirty.length > 5 ? `, and ${dirty.length - 5} more` : ""}) would not be visible to the child. Repair: commit first (the ordinary commit route), then dispatch again; files that are only untracked are not part of this check, but a child sees none of them either. ${PIPELINE_OWNED_STATE_FILE} (the push-approval record) never blocks this start and is not committed by hand: commit-pipeline-owned.mjs refuses it as CPO-FOREIGN-CHANGES while other files are uncommitted, and push-prepare folds it into a commit by itself.`);
  }
  return { ok: true, codeWriter: true, parentConversationId: brainContext(input)?.conversationId ?? null };
}

const inside = (root, path) => {
  const rel = relative(root, path);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};
const realOrNull = (path) => { try { return realpathSync(resolve(path)); } catch { return null; } };
/** The physical spelling of a path that may not exist yet: the real path of its deepest existing ancestor plus the remainder. */
function physicalPath(path) {
  let head = resolve(path);
  const tail = [];
  for (;;) {
    try { return join(realpathSync(head), ...tail.reverse()); } catch {
      const parent = dirname(head);
      if (parent === head) return resolve(path);
      tail.push(basename(head));
      head = parent;
    }
  }
}
const normalizeSlashes = (value) => String(value).replace(/\\/gu, "/").replace(/\/+$/u, "");
const samePath = (left, right) => {
  const l = normalizeSlashes(left);
  const r = normalizeSlashes(right);
  return process.platform === "win32" || /^[A-Za-z]:\//u.test(l) || /^[A-Za-z]:\//u.test(r)
    ? l.toLowerCase() === r.toLowerCase()
    : l === r;
};

/**
 * M4b item 5: a native child's payload names its worktree FIRST and the parent repository second. The worktree is outside the project and
 * carries no governance marker, so without this the child would be ungoverned. Resolved to `governed` only when the first workspace is a
 * REGISTERED worktree of exactly one repository: its `.git` file points into <repo>/.git/worktrees/<name>, that admin directory points back
 * at this very worktree (what `git worktree list` reads), and a second workspacePaths entry, when present, is that same repository.
 * `unregistered` = worktree-shaped but not registered there (never borrows the repository's authority); `not-worktree` = anything else.
 */
export function resolveNativeChildGovernance(input) {
  const paths = (Array.isArray(input?.workspacePaths) ? input.workspacePaths : []).filter((value) => typeof value === "string" && value.trim() !== "");
  const worktreeRoot = paths.length > 0 ? realOrNull(paths[0]) : null;
  if (worktreeRoot === null) return { status: "not-worktree" };
  let pointer;
  try {
    if (!lstatSync(join(worktreeRoot, ".git")).isFile()) return { status: "not-worktree" };
    pointer = /^gitdir:\s*(.+?)\s*$/mu.exec(readFileSync(join(worktreeRoot, ".git"), "utf8"));
  } catch { return { status: "not-worktree" }; }
  if (pointer === null) return { status: "not-worktree" };
  const claimedAdmin = resolve(worktreeRoot, pointer[1]);
  if (basename(dirname(claimedAdmin)) !== "worktrees") return { status: "not-worktree" }; // a submodule or another .git file
  const unregistered = (reason) => ({ status: "unregistered", worktreeRoot, reason });
  const adminDir = realOrNull(claimedAdmin);
  if (adminDir === null) return unregistered("its .git file points at an administrative directory that does not exist");
  const commonDir = dirname(dirname(adminDir));
  if (basename(commonDir) !== ".git") return unregistered("its repository has no standard .git directory");
  const repoRoot = realOrNull(dirname(commonDir));
  let backLink = null;
  try { backLink = realOrNull(dirname(resolve(adminDir, readFileSync(join(adminDir, "gitdir"), "utf8").trim()))); } catch { backLink = null; }
  if (repoRoot === null || backLink === null || !samePath(backLink, worktreeRoot)) return unregistered("the repository's worktree registry does not list it");
  if (paths.length > 1) {
    const second = realOrNull(paths[1]);
    if (second === null || !samePath(second, repoRoot)) return unregistered("the second workspace is not the repository it is registered with");
  }
  return { status: "governed", repoRoot, worktreeRoot, adminDir };
}

/**
 * C68 D15: the rule of `childBindingExcludes` in agy-host-observed-store.mjs, restated here because this pre-filter must stay import-free (the store pulls in the dispatch owner).
 * Pinned equal to it by agy-host-observed-store.test.mjs D15-S4. "keep" | "exclude" | "unreadable"; `recorded` undefined = the row carries no facts.
 */
export function childBindingExcludes(recorded, descriptor) {
  if (recorded === undefined) return "keep";
  if (recorded === null || typeof recorded !== "object" || Array.isArray(recorded) || Object.keys(recorded).sort().join("\0") !== "role\0schema\0typeName"
    || recorded.schema !== "pipeline.agy-child-binding.v1" || typeof recorded.typeName !== "string" || recorded.typeName === "" || !(recorded.role === null || (typeof recorded.role === "string" && recorded.role !== ""))) return "unreadable";
  return recorded.typeName === descriptor?.typeName && (recorded.role === null || recorded.role === descriptor?.role) ? "keep" : "exclude";
}

/**
 * Operation ids of the armed or running `family-dispatch` operations of one parent session that the child's descriptor does not exclude, read raw and import-free as a PRE-FILTER only
 * (the store's strict binding decides). Null: unreadable. A row with unreadable facts is counted as a candidate: the strict binder then answers `none`.
 */
function armedFamilyDispatchIds(commonDir, parentConversationId, descriptor) {
  const directory = join(commonDir, "agent-pipeline", "run", "agy-authority-contexts");
  let names;
  try { names = readdirSync(directory); } catch (error) { return error?.code === "ENOENT" ? [] : null; }
  const rank = { armed: 1, running: 2, "terminal-observed": 3 };
  const latest = new Map();
  for (const name of names) {
    if (!/^op\.[a-f0-9]{32}\.[0-9]+(?:\.[0-9]+)?\.json$/u.test(name)) continue;
    let value;
    try { value = JSON.parse(readFileSync(join(directory, name), "utf8")); } catch { return null; }
    if (typeof value?.operationId !== "string" || rank[value.phase] === undefined) continue;
    const prior = latest.get(value.operationId);
    if (!prior || rank[value.phase] > rank[prior.phase] || (rank[value.phase] === rank[prior.phase] && (value.revision ?? 0) > (prior.revision ?? 0))) latest.set(value.operationId, value);
  }
  return [...latest.values()].filter((value) => ["armed", "running"].includes(value.phase) && value.basis?.purpose === "family-dispatch" && value.basis?.association?.target?.sessionId === parentConversationId
    && childBindingExcludes(value.basis.childBinding, descriptor) !== "exclude").map((value) => value.operationId).sort();
}

/**
 * C68 D13 (F2 a): at a governed code-writing child's call, record its worktree against the ONE armed dispatch of its parent session, then offer the record to the Windows hardening
 * predicate. Refuses nothing. The descriptor names no operation and the journal keeps the packet as a digest, so several armed dispatches cannot be told apart: nothing is written.
 * Never bound by branch name or HEAD. `deps` (tests): `inspectRepository`, `store`, `harden`.
 */
export async function recordNativeChildWorktree({ attributed, governed, platform = process.platform, deps = {}, modelCheck } = {}) {
  if (attributed === null || typeof attributed !== "object" || governed?.status !== "governed" || !isNativeCodeWriterType(attributed.typeName)) return { status: "not-applicable" };
  const commonDir = dirname(dirname(governed.adminDir));
  if (existsSync(join(commonDir, "agent-pipeline", "run", "agy-child-worktrees", `${attributed.childConversationId}.json`))) return { status: "already-recorded" };
  // Every call of the child while it is unbound lands here, so the heavy path (imports, custody checks) starts only when the cheap pre-filter sees exactly one armed dispatch.
  // C68 D15: the child is bound by what the host descriptor holds (type and Role label), compared with the facts each operation recorded when it was armed.
  const descriptor = { typeName: attributed.typeName, role: attributed.role };
  const armed = armedFamilyDispatchIds(commonDir, attributed.parentConversationId, descriptor);
  if (armed !== null && armed.length !== 1) return { status: "not-bound", reason: armed.length === 0 ? "none" : "ambiguous", ...(armed.length > 1 ? { operationIds: armed } : {}) };
  const store = deps.store ?? await import("./agy-host-observed-store.mjs");
  const repository = (deps.inspectRepository ?? (await import("./worktree-lifecycle.mjs")).inspectSignedDescriptorCustodyRepository)(governed.repoRoot);
  const binder = () => store.bindAgyChildToOneArmedDispatch({ repository, parentConversationId: attributed.parentConversationId, descriptor });
  const bound = binder();
  if (bound.status !== "bound") return { status: "not-bound", reason: bound.status, ...(bound.operationIds === undefined ? {} : { operationIds: bound.operationIds }) };
  let branch = null;
  try { branch = /^ref:\s*refs\/heads\/(\S+)\s*$/u.exec(readFileSync(join(governed.adminDir, "HEAD"), "utf8"))?.[1] ?? null; } catch { branch = null; }
  const recordedAt = new Date().toISOString();
  // C72 W6-OM (C54): the model the host exposed for this child, kept only from the host's own nativeModelCheck result (never from an agent-written field); absent unless observed.
  const observedModel = store.childObservedModel(modelCheck, recordedAt);
  const record = {
    schema: store.AGY_CHILD_WORKTREE_SCHEMA, operationId: bound.operationId, operationBindingSha256: bound.bindingSha256,
    parentConversationId: attributed.parentConversationId, childConversationId: attributed.childConversationId, typeName: attributed.typeName,
    role: typeof attributed.role === "string" && attributed.role !== "" ? attributed.role : null,
    spawnStepIndex: Number.isSafeInteger(attributed.spawnStepIndex) ? attributed.spawnStepIndex : null,
    worktreePath: governed.worktreeRoot, branch, adminDir: governed.adminDir, sliceId: bound.sliceId, recordedAt,
    ...(observedModel === null ? {} : { observedModel }),
  };
  store.publishAgyChildWorktreeRecord({ repository, record });
  const harden = deps.harden ?? (await import("./windows-worktree-hardening.mjs")).hardenGoldfishWorktree;
  // The fourth hardening condition is the bound armed operation itself, read again from the journal at the moment of the call: still armed, still the one match.
  const armedOperation = () => { const again = binder(); return again.status === "bound" && again.operationId === bound.operationId && again.bindingSha256 === bound.bindingSha256; };
  return { status: "recorded", record, hardening: harden({ record: { worktreePath: record.worktreePath, sliceId: record.sliceId, operationId: record.operationId }, primaryRoot: governed.repoRoot, platform, armedOperation }) };
}

const OUTSIDE_WORKTREE =(worktreeRoot, what) => `AGY-NATIVE-CHILD-WRITE-OUTSIDE-WORKTREE: ${what} is outside this child's own worktree ${worktreeRoot}. A code-writing child changes only its own branch worktree; the project tree is changed only by the Elephant, who takes the child's branch over after it reported. Repair: write below ${worktreeRoot} (a relative path resolves there), and run commands with it as the working directory.`;

/** M4b item 5: a governed child's file writes and shell working directory stay inside its own worktree. */
export function nativeChildWriteRefusal(governed, { filePath, cwd } = {}) {
  const outside = (value) => !inside(governed.worktreeRoot, physicalPath(isAbsolute(value) ? value : resolve(governed.worktreeRoot, value)));
  if (typeof filePath === "string" && filePath !== "" && outside(filePath)) return OUTSIDE_WORKTREE(governed.worktreeRoot, `the write target ${filePath}`);
  if (typeof cwd === "string" && cwd !== "" && outside(cwd)) return OUTSIDE_WORKTREE(governed.worktreeRoot, `the command working directory ${cwd}`);
  return null;
}

const PROJECTED_PATH_KEYS = ["Cwd", "cwd", "TargetFile", "file_path", "Path"];
/**
 * The input as the PARENT repository sees it: every absolute path below the child's worktree is mapped to the same relative path in the
 * repository and the repository comes first in workspacePaths, so one governance judges both alike (protected paths, plan phase, push gate).
 * Returns a copy; the original payload is not touched. (Reads are projected too: measured, a read of a file that exists only in the worktree
 * is still admitted at the mapped path, so no read special case is needed.)
 */
export function projectNativeChildInput(input, governed) {
  const map = (value) => {
    if (typeof value !== "string" || !isAbsolute(value)) return value;
    const physical = physicalPath(value);
    return inside(governed.worktreeRoot, physical) ? join(governed.repoRoot, relative(governed.worktreeRoot, physical)) : value;
  };
  const mapped = (container) => (container !== null && typeof container === "object" && !Array.isArray(container)
    ? Object.fromEntries(Object.entries(container).map(([key, value]) => [key, PROJECTED_PATH_KEYS.includes(key) ? map(value) : value]))
    : container);
  // C23 (Antigravity greenfield A): the mapping above is for judging policy. A guard that reads a file the command names (git commit -F) needs
  // the directory the command really runs in, so that one stays physical and travels beside the projected input.
  const requested = [input?.toolCall?.args?.Cwd, input?.toolCall?.args?.cwd, input?.tool_input?.cwd].find((value) => typeof value === "string" && value !== "");
  const physicalCwd = requested === undefined ? governed.worktreeRoot : physicalPath(isAbsolute(requested) ? requested : resolve(governed.worktreeRoot, requested));
  const projected = { ...input, workspacePaths: [governed.repoRoot, governed.worktreeRoot], nativeChildCwd: inside(governed.worktreeRoot, physicalCwd) ? physicalCwd : governed.worktreeRoot };
  if (input?.toolCall && typeof input.toolCall === "object") projected.toolCall = { ...input.toolCall, args: mapped(input.toolCall.args) };
  if (input?.tool_input && typeof input.tool_input === "object") projected.tool_input = mapped(input.tool_input);
  return projected;
}

function extractStepText(value) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    const parts = value.map((item) => {
      if (typeof item === "string") return item;
      if (item !== null && typeof item === "object") return extractStepText(item.text ?? item.content ?? item.userInput ?? null);
      return null;
    }).filter((part) => typeof part === "string" && part !== "");
    return parts.length > 0 ? parts.join("\n") : null;
  }
  if (value !== null && typeof value === "object") {
    return extractStepText(value.content ?? value.text ?? value.items ?? value.parts ?? null);
  }
  return null;
}

// C68 D13 (A5, Antigravity): a browser-verifier child writes only the `Report path:` of its Prompt. The descriptor carries no Prompt, so it is read from the child's brain transcript
// (<brain root>/<childId>/.system_generated/logs/transcript.jsonl, first user input or SYSTEM_MESSAGE row carrying `Report path:`). If none can be read, every write is refused.
export function readNativeChildBriefing(input) {
  const context = brainContext(input);
  if (context === null) return null;
  // Only the first MiB is read (the briefing is near the start of the transcript; the report write comes when the transcript is largest).
  const rows = readTranscriptPrefixRows(join(context.brainRoot, context.conversationId, ".system_generated", "logs", "transcript.jsonl"));
  if (rows === null) return null;
  let firstUserText = null;
  for (const line of rows) {
    if (line.trim() === "") continue;
    let row;
    try { row = JSON.parse(line); } catch { return firstUserText; }
    const isUserRow = row?.type === "USER_INPUT" || row?.type === "user"
      || row?.message?.role === "user" || row?.payload?.type === "USER_INPUT" || row?.payload?.role === "user";
    const isSystemRow = row?.type === "SYSTEM_MESSAGE" || row?.type === "system" || row?.source === "SYSTEM"
      || row?.message?.role === "system" || row?.payload?.type === "SYSTEM_MESSAGE" || row?.payload?.role === "system";
    if (!isUserRow && !isSystemRow) continue;
    for (const candidate of [row.content, row.text, row.userInput, row.systemMessage, row.parts, row.message, row.payload]) {
      const text = extractStepText(candidate);
      if (typeof text !== "string" || text === "") continue;
      if (isUserRow && firstUserText === null) firstUserText = text;
      if (briefedReportPathFromPrompt(text) !== null) return text;
    }
  }
  return firstUserText;
}

/**
 * The refusal text for a Write or Edit by a browser-verifier child to anything but its briefed report path, or null (not such a child or call, or the write is the report).
 * `attributed` is evaluateNativeChildCall's attribution; `root` is the workspace the call resolves a relative path against.
 */
export function nativeBrowserVerifierWriteRefusal(input, attributed, { toolName, filePath, root } = {}) {
  if (attributed?.typeName !== "browser-verifier" || (toolName !== "Write" && toolName !== "Edit")) return null;
  const report = briefedReportPathFromPrompt(readNativeChildBriefing(input));
  const workspaceRoot = [
    root,
    Array.isArray(input?.workspacePaths) ? input.workspacePaths[0] : null,
    input?.cwd,
    input?.toolCall?.args?.Cwd,
    input?.toolCall?.args?.cwd,
    input?.tool_input?.cwd,
  ].find((value) => typeof value === "string" && value.trim() !== "");
  const base = typeof workspaceRoot === "string" ? realOrNull(workspaceRoot) : null;
  if (report !== null && base !== null && typeof filePath === "string" && filePath !== "") {
    const normalizedFile = filePath.replace(/\\/gu, "/");
    const absTarget = isAbsolute(normalizedFile) || /^[A-Za-z]:\//u.test(normalizedFile)
      ? normalizedFile
      : resolve(base, normalizedFile);
    const physical = physicalPath(absTarget);
    const rel = relative(base, physical).split(sep).join("/");
    if (samePath(rel, report) || samePath(physical, resolve(base, report))) return null;
  }
  return `AGY-NATIVE-BROWSER-VERIFIER-WRITE-CONFINED: the child ${attributed.typeName} (conversation ${attributed.childConversationId}) tried to write ${typeof filePath === "string" && filePath !== "" ? filePath : "a file"}, which is not the Report path its briefing names, or its briefing names none the guard can read. A browser-verifier is write-free toward the repository; its one writable file is that report (Write or Edit, that exact path only). Return the report as text if its path is unavailable.`;
}

const BRAIN_REFUSAL =`AGY-NATIVE-BRAIN-WRITE: the Antigravity brain and config directories are written by the host only (subagent descriptors, messages, credentials); a file written there would forge a child's identity or a completion message. Repair: write inside the project workspace (scratch/ for temporary files) or, for a branch child, inside its own worktree; to stop a child use manage_subagents.`;
const ANTIGRAVITY_CLI = /\/\.gemini\/antigravity(?:-cli)?(?=\/|$)(\/worktrees(?=\/|$))?/giu;
const LEDGER_VALUE_FLAGS = new Set([
  "--timeline", "--root", "--runner", "--model",
  "--antigravity-transcript", "--codex-rollout", "--session", "--prices",
]);
const LEDGER_OPTIONAL_VALUE_FLAGS = new Set(["--row", "--latest"]);
const LEDGER_BOOL_FLAGS = new Set(["--run", "--json", "--metering"]);

function splitSimpleCommandTokens(command) {
  const tokens = [];
  let current = "";
  let started = false;
  let quote = null;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
      else current += ch;
      started = true;
      continue;
    }
    if (/\s/u.test(ch)) {
      if (started) { tokens.push(current); current = ""; started = false; }
      continue;
    }
    if (ch === "'" || ch === "\"") { quote = ch; started = true; continue; }
    current += ch;
    started = true;
  }
  if (quote !== null) return null;
  if (started) tokens.push(current);
  return tokens;
}

function isReadOnlyUsageLedgerCommand(ledgerCmd) {
  if (/[<>|;&`$()]/u.test(ledgerCmd)) return false;
  const tokens = splitSimpleCommandTokens(ledgerCmd);
  if (tokens === null || tokens.length < 3) return false;
  const exeBase = posix.basename(tokens[0].replace(/\\/gu, "/")).toLowerCase();
  if (exeBase !== "node" && exeBase !== "node.exe") return false;
  const scriptNorm = tokens[1].replace(/\\/gu, "/");
  if (!scriptNorm.endsWith("/scripts/usage-ledger.mjs") && scriptNorm !== "scripts/usage-ledger.mjs") return false;
  if (tokens.some((token) => /(?:^|[\\/])\.\.(?:[\\/]|$)/u.test(token))) return false;
  const args = tokens.slice(2);
  const seen = new Set();
  let metering = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg.startsWith("-")) {
      if (metering) continue;
      return false;
    }
    if (LEDGER_BOOL_FLAGS.has(arg)) {
      if (seen.has(arg)) return false;
      seen.add(arg);
      if (arg === "--metering") metering = true;
      continue;
    }
    if (LEDGER_VALUE_FLAGS.has(arg)) {
      if (seen.has(arg)) return false;
      const val = args[i + 1];
      if (typeof val !== "string" || val === "" || val.startsWith("--")) return false;
      seen.add(arg);
      i += 1;
      continue;
    }
    if (LEDGER_OPTIONAL_VALUE_FLAGS.has(arg)) {
      if (seen.has(arg)) return false;
      seen.add(arg);
      const next = args[i + 1];
      if (typeof next === "string" && next !== "" && !next.startsWith("-")) i += 1;
      continue;
    }
    return false;
  }
  if (seen.has("--timeline") && (seen.has("--row") || seen.has("--metering") || seen.has("--run"))) return false;
  if (seen.has("--metering") && (seen.has("--row") || seen.has("--run"))) return false;
  return seen.size > 0;
}

/** Host-owned: brain/, config/, .system_generated/, credentials. NOT <home>/.gemini/antigravity[-cli]/worktrees/, where a branch child lives (M4b item 2). */
function touchesHostOwnedPath(text, { isPath }) {
  let normalized = text.replace(/\\/gu, "/");
  if (isPath) normalized = posix.normalize(normalized); // a path that climbs out of worktrees/ is judged where it lands
  if (/\/\.gemini\/config(?:\/|$)/iu.test(normalized) || /\/\.system_generated(?:\/|$)/u.test(normalized)) return true;
  const climbs = !isPath && /(?:^|\/)\.\.(?:\/|$)/u.test(normalized); // free text cannot be normalized: any climb near the host directory is refused
  for (const match of normalized.matchAll(ANTIGRAVITY_CLI)) if (match[1] === undefined || climbs) return true;
  return false;
}

/** The host owns its brain and config directories; an agent write there would forge a child's identity or message. */
export function nativeBrainWriteRefusal({ filePath, command } = {}) {
  if (typeof filePath === "string" && touchesHostOwnedPath(filePath, { isPath: true })) return BRAIN_REFUSAL;
  if (typeof command === "string" && touchesHostOwnedPath(command, { isPath: false })) {
    const readOnly = /^\s*(?:cat|ls|rg|grep|head|tail|wc|stat|file|find|pwd)\b/u.test(command) && !/>|\btee\b|-delete\b|-exec\b/u.test(command);
    // C55: PowerShell invokes quoted binaries with a single leading call operator (`& "node.exe" ...`).
    // Strip at most one leading `& ` before checking that no shell operator remains anywhere in the command.
    const ledgerCmd = command.replace(/^\s*&\s+/u, "");
    const ledgerRead = isReadOnlyUsageLedgerCommand(ledgerCmd);
    if (!readOnly && !ledgerRead) return BRAIN_REFUSAL;
  }
  return null;
}
