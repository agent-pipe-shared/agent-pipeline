#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

/** Extract apply_patch paths and run the existing write-path guards per path. */
import { spawn } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { observeGovernanceScope } from "../lib/governance-scope.mjs";
import { isDirectInvocation as isGovernanceHookEntry } from "../lib/entrypoint.mjs";
// Repository admission precedes hook input hardening and all governed effects.
if (isGovernanceHookEntry(import.meta.url) && !observeGovernanceScope({ rootDir: process.env.CLAUDE_PROJECT_DIR ?? process.cwd() }).requiresEnforcement) process.exit(0);


const GUARDS = [
  { path: fileURLToPath(new URL("./guard-testpath.mjs", import.meta.url)), args: [], lane: "parallel" },
  { path: fileURLToPath(new URL("./guard-devplan.mjs", import.meta.url)), args: [], lane: "parallel" },
  { path: fileURLToPath(new URL("./guard-gate-strength.mjs", import.meta.url)), args: [], lane: "parallel" },
  { path: fileURLToPath(new URL("./guard-el01-tripwire.mjs", import.meta.url)), args: [], lane: "parallel" },
  // Authoritative, not inferred (ADR-0051): guard-lifecycle-ready.mjs is
  // reachable only through this script, which is itself spawned only from
  // codex-pretool-guard.mjs (a Codex-only hook target, registered in no hook
  // config of either runner). A stray CLAUDECODE=1 inherited via the
  // propagated environment below must not silently reassign the runner this
  // per-file admission decision is made for.
  // The lifecycle guard runs a disposable repository capability probe. Multiple instances
  // against one checkout would race while rolling back the same private directories.
  { path: fileURLToPath(new URL("./guard-lifecycle-ready.mjs", import.meta.url)), args: ["--runner", "codex"], lane: "repository-serial" },
];
const MAX_PARALLEL_GUARDS = 12;
// C20 w252 (greenfield G20-2): the lifecycle guard alone takes about 3 to 5 s on an ordinary Linux machine (measured 3.1 to 4.9 s),
// so a 4 s cap refused ordinary design writes as "timed out" whenever the machine was busy. Each child now gets up to 12 s; the whole
// script stays bounded by the cap codex-pretool-guard.mjs gives it (no extra shared deadline: the lifecycle children run one per path,
// in order, and a patch over many files legitimately needs the sum).
const CHILD_TIMEOUT_MS = 12_000;
const childTimeoutMs = () => CHILD_TIMEOUT_MS;

function killGuardProcess(child) {
  if (child.pid === undefined) return;
  if (process.platform !== "win32") {
    try { process.kill(-child.pid, "SIGKILL"); return; } catch {}
  }
  try { child.kill("SIGKILL"); } catch {}
}

function runGuard({ path, args, input, extraEnv }) {
  return new Promise((resolve) => {
    let settled = false;
    let stderr = "";
    const child = spawn(process.execPath, [path, ...args], {
      cwd: process.cwd(),
      env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
      stdio: ["pipe", "ignore", "pipe"],
      detached: process.platform !== "win32",
    });
    const timer = setTimeout(() => {
      child.stdin.destroy();
      child.stderr.destroy();
      killGuardProcess(child);
      finish({ status: null, signal: "SIGKILL", timedOut: true });
    }, childTimeoutMs());
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ...result, stderr });
    };
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("error", (error) => finish({ status: null, error }));
    child.on("close", (status, signal) => finish({ status, signal }));
    child.stdin.end(input);
  });
}

async function runGuardsInParallel(jobs) {
  const results = new Array(jobs.length);
  let next = 0;
  async function worker() {
    while (next < jobs.length) {
      const index = next++;
      const job = jobs[index];
      results[index] = { job, result: await runGuard(job) };
    }
  }
  await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL_GUARDS, jobs.length) }, worker));
  return results;
}

async function runGuardJobs(jobs) {
  const indexedJobs = jobs.map((job, inputIndex) => ({ ...job, inputIndex }));
  const parallelJobs = indexedJobs.filter((job) => job.lane === "parallel");
  const serialJobs = indexedJobs.filter((job) => job.lane === "repository-serial");
  const results = new Array(jobs.length);
  for (const entry of await runGuardsInParallel(parallelJobs)) results[entry.job.inputIndex] = entry;
  for (const job of serialJobs) results[job.inputIndex] = { job, result: await runGuard(job) };
  return results;
}

function block(reason) {
  process.stderr.write(`BLOCKED (guard-apply-patch, plugin pipeline-core): ${reason}\n`);
  process.exit(2);
}
let input;
try { input = JSON.parse(readFileSync(0, "utf8")); }
catch { block("apply_patch input is not valid JSON."); }
const toolName = String(input?.tool_name ?? "");
const command = typeof input?.tool_input?.command === "string" ? input.tool_input.command : "";
if (toolName !== "apply_patch") process.exit(0);
if (command === "") block("apply_patch command is missing or malformed.");

const lines = command.replace(/\r\n/g, "\n").split("\n");
const first = lines.findIndex((line) => line !== "");
let last = lines.length - 1;
while (last >= 0 && lines[last] === "") last--;
if (first < 0 || lines[first] !== "*** Begin Patch" || lines[last] !== "*** End Patch") block("apply_patch envelope is missing or ambiguous.");

const paths = [];
let operation = null;
let updateOperation = false;
let updateHunkStarted = false;
let updateHunkContent = false;
let updateEndOfFile = false;
let beginCount = 0;
let endCount = 0;
for (let index = 0; index < lines.length; index++) {
  const line = lines[index];
  if (line === "*** Begin Patch") { beginCount++; if (index !== first || beginCount > 1) block(`ambiguous Begin Patch header at line ${index + 1}.`); continue; }
  if (line === "*** End Patch") { endCount++; if (index !== last || endCount > 1) block(`ambiguous End Patch header at line ${index + 1}.`); continue; }
  if (line === "*** End of File") {
    if (!updateOperation || !updateHunkStarted || !updateHunkContent || updateEndOfFile) block(`orphan, misplaced, or duplicate End of File marker at line ${index + 1}.`);
    updateEndOfFile = true;
    continue;
  }
  const header = line.match(/^\*\*\* (Add File|Update File|Delete File|Move to):(.*)$/);
  if (header) {
    const kind = header[1];
    if (updateEndOfFile && kind === "Move to") block(`nonterminal End of File marker before Move to at line ${index + 1}.`);
    const suffix = header[2];
    if (!suffix.startsWith(" ") || suffix.startsWith("  ")) block(`ambiguous ${kind} path at line ${index + 1}.`);
    const filePath = suffix.slice(1);
    const normalized = filePath.replace(/\\/g, "/");
    const segments = normalized.split("/");
    if (filePath === "" || filePath !== filePath.trim() || filePath.includes("\0") || normalized.endsWith("/") || normalized.includes("//") || segments.some((segment) => [".", ".."].includes(segment))) block(`empty, traversal, or ambiguous ${kind} path at line ${index + 1}.`);
    if (kind === "Move to" && operation !== "Update File") block(`Move to header without a preceding Update File at line ${index + 1}.`);
    operation = kind;
    if (kind !== "Move to") {
      updateOperation = kind === "Update File";
      updateHunkStarted = false;
      updateHunkContent = false;
      updateEndOfFile = false;
    }
    paths.push({ filePath, patchContainsAcknowledgementMarker: false });
    continue;
  }
  if (line.startsWith("*** ")) block(`unknown or ambiguous patch header at line ${index + 1}: ${line}`);
  if (index > first && index < last && updateEndOfFile) block(`nonterminal End of File marker at line ${index + 1}.`);
  if (updateOperation && (line === "@@" || line.startsWith("@@ "))) {
    updateHunkStarted = true;
    updateHunkContent = false;
  } else if (updateOperation && updateHunkStarted && /^[ +\-]/u.test(line)) {
    updateHunkContent = true;
  }
  if (index > first && index < last && operation === null) {
    block(`patch content appears before the first file operation at line ${index + 1}.`);
  }
}
if (beginCount !== 1 || endCount !== 1 || paths.length === 0) block("non-empty apply_patch payload contains no unambiguous file paths.");

// Preserve the one security-relevant content fact that the lifecycle guard
// needs while keeping the existing path-only translation boundary intact.
// An apply_patch can author ordinary staging prose, but it must not smuggle
// the PO acknowledgement marker past the attended chat/signature writer.
let activePaths = [];
for (const line of lines) {
  const header = line.match(/^\*\*\* (?:Add File|Update File):(.*)$/);
  if (header) {
    const raw = header[1];
    activePaths = raw.startsWith(" ") ? [raw.slice(1)] : [];
    continue;
  }
  const move = line.match(/^\*\*\* Move to:(.*)$/);
  if (move) {
    const destination = move[1].startsWith(" ") ? move[1].slice(1) : null;
    if (destination !== null && activePaths.length > 0) {
      const containsMarker = activePaths.some((filePath) => paths.find((candidate) => candidate.filePath === filePath)?.patchContainsAcknowledgementMarker);
      activePaths.push(destination);
      const entry = paths.find((candidate) => candidate.filePath === destination);
      if (entry && containsMarker) entry.patchContainsAcknowledgementMarker = true;
    }
    continue;
  }
  if (line.startsWith("*** ")) { activePaths = []; continue; }
  if (activePaths.length > 0 && line.startsWith("+")
    && line.includes("<!-- po-plan-acknowledged: content-sound-and-spec-consistent -->")) {
    for (const filePath of activePaths) {
      const entry = paths.find((candidate) => candidate.filePath === filePath);
      if (entry) entry.patchContainsAcknowledgementMarker = true;
    }
  }
}

// ARCHITECTURAL INVARIANT, permanent (backlog:
// raw-apply_patch-is-unconditionally-admitted-by-the-outer-lifecycle-gate,
// PO decision: option A). guard-lifecycle-ready.mjs's own outer tool-name
// gate -- `if (![...SHELL_TOOLS, ...WRITE_TOOLS].includes(toolName)) return
// verdict(0);` in evaluateLifecycleReadyGuard() -- does NOT recognize
// "apply_patch". A raw apply_patch tool call that reached
// evaluateLifecycleReadyGuard() directly would be admitted unconditionally,
// before any lifecycle-readiness, write-target, or governance check ever
// ran. This loop is deliberately the SOLE enforcement boundary that closes
// that gap: it never forwards the original apply_patch tool call as-is --
// for every touched path it synthesizes a `{tool_name: "Edit", tool_input:
// {file_path}}` shape THAT DOES pass through guard-lifecycle-ready.mjs's
// gate correctly, and it is spawned with an explicit `--runner codex`
// (ADR-0051) so that shape reaches the guard on every invocation, restart-
// required or not. If this file's wiring ever stops translating -- a
// refactor of this loop, a different call site, or a change to Codex's own
// hook configuration (codex-hooks.json / codex-pretool-guard.mjs) that lets
// an apply_patch call reach guard-lifecycle-ready.mjs some other way --
// lifecycle enforcement for Codex writes would silently stop applying: no
// error, no warning, just an admitted write. Widening
// evaluateLifecycleReadyGuard's own outer gate to also recognize
// apply_patch directly (defense in depth) is a separate, deliberately
// deferred decision (option B) -- out of scope here and NOT a substitute
// for this comment holding. Regression coverage in
// guard-apply-patch.test.mjs pins both halves: the literal synthesized
// shape below is never a raw pass-through of the original tool_name, and
// evaluateLifecycleReadyGuard's outer gate still does not recognize
// apply_patch on its own -- either fact changing should make that suite
// fail, forcing a reader to reconsider this comment rather than silently
// drift past it.
const jobs = paths.flatMap(({ filePath, patchContainsAcknowledgementMarker }) => GUARDS.map((guard) => ({
  ...guard,
  filePath,
      input: JSON.stringify({
        tool_name: "Edit",
        session_id: input.session_id ?? input.sessionId,
      tool_input: { file_path: filePath, patchContainsAcknowledgementMarker },
      }),
})));
const patchChangedLines = lines.reduce((n, l) => ((l.startsWith("+") || l.startsWith("-")) && !l.startsWith("+++") && !l.startsWith("---") ? n + 1 : n), 0);
const patchExtraEnv = { PIPELINE_APPLY_PATCH_PATHS: JSON.stringify(paths.map((p) => p.filePath)), PIPELINE_APPLY_PATCH_LINES: String(patchChangedLines) };
for (const job of jobs) job.extraEnv = patchExtraEnv;
let exitCode = 0;
const stderr = [];
const results = await runGuardJobs(jobs);
for (const { job, result } of results) {
  if (result.stderr) stderr.push(result.stderr.trimEnd());
  if (result.timedOut) {
    exitCode = 2;
    stderr.push(`[guard-apply-patch] Guard timed out for ${job.filePath} (${basename(job.path)}, cap ${CHILD_TIMEOUT_MS / 1000} s per guard). Retry the same patch once the machine is less busy, or split it into fewer files per patch.`);
  } else if (result.status === 2) exitCode = 2;
  else if (result.status === 1 && exitCode === 0) exitCode = 1;
  else if (![0, 1, 2].includes(result.status)) {
    exitCode = 2;
    stderr.push(`[guard-apply-patch] Guard failed for ${job.filePath}.`);
  }
}
// C73 G7e: a refused patch that spelled an in-root file with an absolute path names the relative spelling to use (prose only: nothing is admitted or rewritten, and a path outside the root gets no hint).
if (exitCode === 2) {
  const base = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
  const roots = [resolve(base)];
  try { roots.push(realpathSync(base)); } catch { /* the unresolved spelling is enough */ }
  for (const { filePath } of paths) {
    if (!isAbsolute(filePath)) continue;
    const rel = roots.map((root) => relative(root, filePath)).find((value) => value !== "" && value !== ".." && !value.startsWith(`..${sep}`) && !isAbsolute(value));
    if (rel !== undefined) stderr.push(`[guard-apply-patch] The patch names an in-root file with an absolute path; use the relative path ${rel.split(sep).join("/")} in the patch header.`);
  }
}
if (stderr.length > 0) process.stderr.write(`${stderr.filter(Boolean).join("\n")}\n`);
process.exit(exitCode);
