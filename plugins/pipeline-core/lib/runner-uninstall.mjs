// SPDX-License-Identifier: SUL-1.0
import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import readline from "node:readline/promises";
import { rewriteAntigravityJsonBytes } from "./antigravity-json-spans.mjs";
import { canonicalizeJson, parseStrictJson } from "./governance-event.mjs";

export const RUNNER_UNINSTALL_PLAN_SCHEMA = "pipeline.runner-uninstall-plan.v1";
export const RUNNER_UNINSTALL_RESULT_SCHEMA = "pipeline.runner-uninstall-result.v1";
export const RUNNER_UNINSTALL_ERROR_SCHEMA = "pipeline.runner-uninstall-error.v1";
export const SUPPORTED_RUNNERS = Object.freeze(["antigravity", "claude", "codex", "all"]);
export const SUPPORTED_SCOPES = Object.freeze(["user", "project"]);

const PIPELINE_PLUGIN_NAMES = new Set(["agent-pipeline-core", "pipeline-core"]);
const PIPELINE_HOOK_SCRIPTS = new Set([
  "antigravity-pretool-guard.mjs", "antigravity-start-hint.mjs", "antigravity-stop-hook.mjs",
  "antigravity-slicing-hint.mjs", "publication-readback-stop.mjs",
]);
const CLI_TIMEOUT_MS = 30_000;
const fail = (code, message) => Object.assign(new Error(message ? `${code}: ${message}` : code), { code });
const sha256Hex = (bytesOrText) => createHash("sha256").update(bytesOrText).digest("hex");

function resolveHomeDir(homeDir) {
  const candidate = homeDir ?? (process.env.HOME || process.env.USERPROFILE || homedir());
  if (typeof candidate !== "string" || candidate.trim() === "" || candidate.includes("\0")) {
    throw fail("RU-HOME-UNAVAILABLE", "home directory is unavailable");
  }
  return resolve(candidate);
}

function assertNoSymlinkUnder(baseDir, relSegments) {
  let cursor = baseDir;
  for (const seg of relSegments) {
    cursor = join(cursor, seg);
    let st;
    try {
      st = lstatSync(cursor);
    } catch (err) {
      if (err?.code === "ENOENT") return;
      throw fail("RU-PATH-UNAVAILABLE", cursor);
    }
    if (st.isSymbolicLink()) throw fail("RU-SYMLINK-REFUSED", cursor);
  }
}

function readStrictOptionalJson(baseDir, relSegments) {
  assertNoSymlinkUnder(baseDir, relSegments);
  const filePath = join(baseDir, ...relSegments);
  let st;
  try { st = lstatSync(filePath); } catch (err) {
    if (err?.code === "ENOENT") return { status: "absent", path: filePath };
    throw fail("RU-PATH-UNAVAILABLE", filePath);
  }
  if (st.isSymbolicLink()) throw fail("RU-SYMLINK-REFUSED", filePath);
  if (!st.isFile() || st.nlink !== 1 || st.size > 262144) throw fail("RU-UNSAFE-FILE", filePath);
  const bytes = readFileSync(filePath);
  let value;
  try { value = parseStrictJson(bytes); } catch { throw fail("RU-MALFORMED-JSON", filePath); }
  return { status: "observed", path: filePath, bytes, sha256: sha256Hex(bytes), value };
}

function isWithinDir(parentDir, targetPath) {
  const rel = relative(resolve(parentDir), resolve(targetPath));
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function readPluginManifestName(dirPath) {
  const manifestPath = join(dirPath, "plugin.json");
  try {
    const st = lstatSync(manifestPath);
    if (!st.isFile() || st.isSymbolicLink() || st.size > 262144) return null;
    const parsed = parseStrictJson(readFileSync(manifestPath));
    return typeof parsed?.name === "string" ? parsed.name : null;
  } catch {
    return null;
  }
}

function isPipelinePluginPath(rawPath, home) {
  if (typeof rawPath !== "string" || rawPath.trim() === "") return false;
  const viewBase = join(home, ".agent-pipeline", "agy-runner-view");
  const managedPaths = [
    join(home, ".gemini", "config", "plugins", "agent-pipeline-core"),
    join(home, ".gemini", "config", "plugins", "pipeline-core"),
  ];
  if (isAbsolute(rawPath)) {
    const resolved = resolve(rawPath);
    if (isWithinDir(viewBase, resolved) || resolved.startsWith(`${viewBase}${sep}`)) return true;
    if (managedPaths.some((p) => resolved === p)) return true;
    const manifestName = readPluginManifestName(resolved);
    if (manifestName !== null) return PIPELINE_PLUGIN_NAMES.has(manifestName);
  }
  return /(?:^|[/\\])agy-runner-view[/\\]view-[a-f0-9]{64}(?:$|[/\\])/.test(rawPath)
    || /(?:^|[/\\])\.gemini[/\\]config[/\\]plugins[/\\](?:agent-)?pipeline-core$/.test(rawPath);
}

function extractNodeScriptPath(commandStr) {
  if (typeof commandStr !== "string") return null;
  const m = /^node\s+(?:"([^"\r\n$`]+)"|'([^'\r\n$`]+)'|([^\s"';&|<>$`]+))(?:\s+(?:observe|deliver))?$/.exec(commandStr.trim());
  return m ? (m[1] ?? m[2] ?? m[3]) : null;
}

function isPipelineHookCommand(commandStr, home) {
  const scriptPath = extractNodeScriptPath(commandStr);
  if (!scriptPath) return false;
  if (isWithinDir(join(home, ".agent-pipeline", "agy-runner-view"), scriptPath)) return true;
  if (isWithinDir(join(home, ".gemini", "config", "plugins", "agent-pipeline-core"), scriptPath)) return true;
  if (isWithinDir(join(home, ".gemini", "config", "plugins", "pipeline-core"), scriptPath)) return true;
  const normalized = scriptPath.replaceAll("\\", "/");
  if (/\/(?:agent-)?pipeline-core\/hooks\/[a-z0-9-]+\.mjs$/.test(normalized)) return true;
  if (PIPELINE_HOOK_SCRIPTS.has(basename(normalized)) && normalized.includes("/hooks/")) {
    const parentPlugin = dirname(dirname(scriptPath));
    const manifestName = readPluginManifestName(parentPlugin);
    if (manifestName === null || PIPELINE_PLUGIN_NAMES.has(manifestName)) return true;
  }
  return false;
}

function collectHookDeletions(value, home) {
  const deletions = [];
  let visits = 0;
  function walk(node, location = []) {
    if (++visits > 4096 || location.length > 32 || node === null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach((elem, index) => {
        if (!elem || typeof elem !== "object") return;
        const elemLoc = [...location, index];
        if (Object.hasOwn(elem, "command") && isPipelineHookCommand(elem.command, home)) {
          deletions.push(elemLoc);
          return;
        }
        if (Object.hasOwn(elem, "hooks") && Array.isArray(elem.hooks)) {
          if (elem.hooks.length > 0 && elem.hooks.every((h) => h && typeof h === "object" && isPipelineHookCommand(h.command, home))) {
            deletions.push(elemLoc);
            return;
          }
          walk(elem.hooks, [...elemLoc, "hooks"]);
          return;
        }
        walk(elem, elemLoc);
      });
      return;
    }
    for (const [k, v] of Object.entries(node)) walk(v, [...location, k]);
  }
  walk(value);
  return deletions;
}

function inspectAntigravity(home) {
  const targets = [];
  const directories = [];

  const pluginsFile = readStrictOptionalJson(home, [".gemini", "config", "plugins.json"]);
  if (pluginsFile.status === "observed") {
    const val = pluginsFile.value;
    if (!val || typeof val !== "object" || Array.isArray(val) || ("entries" in val && !Array.isArray(val.entries))) {
      throw fail("RU-MALFORMED-JSON", pluginsFile.path);
    }
    const ownedIndexes = [];
    for (const [i, entry] of (val.entries ?? []).entries()) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry) || typeof entry.path !== "string") {
        throw fail("RU-MALFORMED-JSON", pluginsFile.path);
      }
      if (isPipelinePluginPath(entry.path, home)) ownedIndexes.push(i);
    }
    if (ownedIndexes.length > 0) {
      const deletions = ownedIndexes.map((i) => ["entries", i]);
      const nextBytes = rewriteAntigravityJsonBytes(pluginsFile.bytes, { deletions });
      targets.push({ kind: "registry", path: pluginsFile.path, sha256: pluginsFile.sha256, removeCount: ownedIndexes.length, deletions, nextBytes });
    }
  }

  for (const name of ["hooks.json", "external-hooks.json"]) {
    const hookFile = readStrictOptionalJson(home, [".gemini", "config", name]);
    if (hookFile.status !== "observed") continue;
    if (!hookFile.value || typeof hookFile.value !== "object" || Array.isArray(hookFile.value)) {
      throw fail("RU-MALFORMED-JSON", hookFile.path);
    }
    const deletions = collectHookDeletions(hookFile.value, home);
    if (deletions.length > 0) {
      const nextBytes = rewriteAntigravityJsonBytes(hookFile.bytes, { deletions });
      targets.push({ kind: "hooks", path: hookFile.path, sha256: hookFile.sha256, removeCount: deletions.length, deletions, nextBytes });
    }
  }

  const importFile = readStrictOptionalJson(home, [".gemini", "config", "import_manifest.json"]);
  if (importFile.status === "observed") {
    const val = importFile.value;
    if (!val || typeof val !== "object" || Array.isArray(val) || (val.imports !== null && val.imports !== undefined && !Array.isArray(val.imports))) {
      throw fail("RU-MALFORMED-JSON", importFile.path);
    }
    const deletions = [];
    if (Array.isArray(val.imports)) {
      val.imports.forEach((entry, i) => {
        if (PIPELINE_PLUGIN_NAMES.has(entry?.name)) deletions.push(["imports", i]);
      });
    }
    if (deletions.length > 0) {
      const nextBytes = rewriteAntigravityJsonBytes(importFile.bytes, { deletions });
      targets.push({ kind: "import-manifest", path: importFile.path, sha256: importFile.sha256, removeCount: deletions.length, deletions, nextBytes });
    }
  }

  assertNoSymlinkUnder(home, [".agent-pipeline", "agy-runner-view"]);
  const viewBase = join(home, ".agent-pipeline", "agy-runner-view");
  try {
    const viewSt = lstatSync(viewBase);
    if (viewSt.isDirectory()) {
      for (const name of readdirSync(viewBase).sort()) {
        if (!name.startsWith("view-")) continue;
        const candidate = join(viewBase, name);
        const st = lstatSync(candidate);
        if (st.isSymbolicLink()) throw fail("RU-SYMLINK-REFUSED", candidate);
        if (st.isDirectory()) directories.push(candidate);
      }
    }
  } catch (err) {
    if (err?.code !== "ENOENT") {
      if (err?.code?.startsWith("RU-")) throw err;
      throw fail("RU-PATH-UNAVAILABLE", viewBase);
    }
  }

  for (const managedName of ["agent-pipeline-core", "pipeline-core"]) {
    assertNoSymlinkUnder(home, [".gemini", "config", "plugins", managedName]);
    const managedDir = join(home, ".gemini", "config", "plugins", managedName);
    try {
      const st = lstatSync(managedDir);
      if (st.isSymbolicLink()) throw fail("RU-SYMLINK-REFUSED", managedDir);
      if (st.isDirectory()) {
        const manifestName = readPluginManifestName(managedDir);
        if (manifestName === null || PIPELINE_PLUGIN_NAMES.has(manifestName)) directories.push(managedDir);
      }
    } catch (err) {
      if (err?.code !== "ENOENT") {
        if (err?.code?.startsWith("RU-")) throw err;
        throw fail("RU-PATH-UNAVAILABLE", managedDir);
      }
    }
  }

  return {
    targets: targets.map(({ nextBytes: _nb, deletions: _del, ...pub }) => pub),
    directories: [...directories].sort(),
    _internal: { targets, directories: [...directories].sort() },
  };
}

function buildNativeRunnerPlan(runnerName, { scope, includeMarketplace }) {
  if (runnerName === "claude") {
    const commands = [{ cmd: "claude", args: ["plugin", "uninstall", "pipeline-core@agent-pipeline", "--scope", scope] }];
    if (includeMarketplace) commands.push({ cmd: "claude", args: ["plugin", "marketplace", "remove", "agent-pipeline"] });
    return {
      commands,
      readbackCommand: { cmd: "claude", args: ["plugin", "list", "--json"] },
      note: "Uses native Claude CLI only; never hand-edits Claude cache or config files.",
    };
  }
  const commands = [{ cmd: "codex", args: ["plugin", "remove", "pipeline-core@agent-pipeline"] }];
  if (includeMarketplace) commands.push({ cmd: "codex", args: ["plugin", "marketplace", "remove", "agent-pipeline"] });
  return {
    commands,
    readbackCommand: { cmd: "codex", args: ["plugin", "list", "--json"] },
    note: "Uses native Codex CLI only; never hand-edits Codex cache or config files.",
  };
}

function validateCommonOptions({ runner, scope = "user", includeMarketplace = false, homeDir }) {
  if (!SUPPORTED_RUNNERS.includes(runner)) throw fail("RU-CLI", `unsupported --runner ${String(runner)}`);
  if (!SUPPORTED_SCOPES.includes(scope)) throw fail("RU-CLI", `unsupported --scope ${String(scope)}`);
  if (typeof includeMarketplace !== "boolean") throw fail("RU-CLI", "includeMarketplace must be boolean");
  return { runner, scope, includeMarketplace, homeDir: resolveHomeDir(homeDir) };
}

function buildPlanInternal(opts) {
  const { runner, scope, includeMarketplace, homeDir } = validateCommonOptions(opts);
  const selected = runner === "all" ? ["antigravity", "claude", "codex"] : [runner];
  const runners = {};
  let agyInternal = null;

  for (const name of selected) {
    if (name === "antigravity") {
      const agy = inspectAntigravity(homeDir);
      agyInternal = agy._internal;
      runners.antigravity = { targets: agy.targets, directories: agy.directories };
    } else {
      runners[name] = buildNativeRunnerPlan(name, { scope, includeMarketplace });
    }
  }

  const reminders = [
    "Fully restart the affected runner host(s) (Antigravity, Claude Code, Codex) after uninstall.",
    "For individual opted-in repositories, also run: node \"<plugin-root>/scripts/project-uninstall.mjs\" plan --root \"<project-root>\"",
  ];
  const payload = {
    schema: RUNNER_UNINSTALL_PLAN_SCHEMA,
    runner,
    scope,
    includeMarketplace,
    homeDir,
    runners,
    reminders,
  };
  const planSha256 = sha256Hex(canonicalizeJson(payload));
  return { publicPlan: Object.freeze({ ...payload, planSha256 }), agyInternal };
}

export function planRunnerUninstall(options = {}) {
  return buildPlanInternal(options).publicPlan;
}

function atomicWriteCheckedJson(targetPath, nextBytes, expectedSha256) {
  if (sha256Hex(readFileSync(targetPath)) !== expectedSha256) throw fail("RU-PREIMAGE-DRIFT", targetPath);
  const parent = dirname(targetPath);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const tempPath = join(parent, `.${basename(targetPath)}.ru-${randomUUID()}.tmp`);
  let fd;
  try {
    fd = openSync(tempPath, "wx", 0o600);
    writeFileSync(fd, nextBytes);
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameSync(tempPath, targetPath);
  } finally {
    if (fd !== undefined) closeSync(fd);
    rmSync(tempPath, { force: true });
  }
}

function executeNativeRunner(planEntry, spawnImpl) {
  const executed = [];
  for (const { cmd, args } of planEntry.commands) {
    const res = spawnImpl(cmd, args, { encoding: "utf8", shell: false, timeout: CLI_TIMEOUT_MS, maxBuffer: 262144 });
    if (res?.error?.code === "ENOENT") {
      return { status: "cli-unavailable", cliAvailable: false, executed, readback: null, commands: planEntry.commands };
    }
    const ok = !res?.error && !res?.signal && res?.status === 0;
    executed.push({
      cmd, args, status: ok ? "ok" : "failed", exitStatus: res?.status ?? null,
      stdout: (res?.stdout ?? "").trim(), stderr: (res?.stderr ?? "").trim(),
    });
    if (!ok) return { status: "failed", cliAvailable: true, executed, readback: null };
  }
  const rb = planEntry.readbackCommand;
  const rbRes = spawnImpl(rb.cmd, rb.args, { encoding: "utf8", shell: false, timeout: CLI_TIMEOUT_MS, maxBuffer: 262144 });
  let parsed = null;
  if (!rbRes?.error && rbRes?.status === 0) {
    try { parsed = JSON.parse((rbRes.stdout ?? "").trim() || "null"); } catch { parsed = null; }
  }
  return {
    status: "uninstalled",
    cliAvailable: true,
    executed,
    readback: {
      cmd: rb.cmd, args: rb.args, exitStatus: rbRes?.status ?? null,
      stdout: (rbRes?.stdout ?? "").trim(), stderr: (rbRes?.stderr ?? "").trim(), parsed,
    },
  };
}

async function promptTerminalConfirmation() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try { return await rl.question("Type 'uninstall' to confirm global runner plugin removal: "); }
  finally { rl.close(); }
}

export async function applyRunnerUninstall(options = {}, deps = {}) {
  const { planSha256, activate = false } = options;
  if (activate !== true) throw fail("RU-ACTIVATE-REQUIRED", "--activate is required for apply");
  if (typeof planSha256 !== "string" || !/^[a-f0-9]{64}$/.test(planSha256)) {
    throw fail("RU-CLI", "valid --plan-sha256 <64-hex> is required");
  }

  const stdinIsTTY = deps.stdinIsTTY ?? Boolean(process.stdin?.isTTY);
  const stdoutIsTTY = deps.stdoutIsTTY ?? Boolean(process.stdout?.isTTY);
  if (!stdinIsTTY || !stdoutIsTTY) {
    throw fail("RU-TTY-REQUIRED", "apply requires an attended interactive PO terminal (TTY); agents may not run apply");
  }

  const initial = buildPlanInternal(options);
  if (initial.publicPlan.planSha256 !== planSha256) {
    throw fail("RU-PLAN-DRIFT", `expected ${planSha256}, observed ${initial.publicPlan.planSha256}`);
  }

  const confirmFn = deps.confirm ?? promptTerminalConfirmation;
  const answer = await confirmFn("Type 'uninstall' to confirm global runner plugin removal: ");
  if (typeof answer !== "string" || answer.trim() !== "uninstall") {
    throw fail("RU-CONFIRMATION-DECLINED", "confirmation word 'uninstall' was not entered; nothing was changed");
  }

  const verified = buildPlanInternal(options);
  if (verified.publicPlan.planSha256 !== planSha256) {
    throw fail("RU-PLAN-DRIFT", "state changed during confirmation; nothing was changed");
  }

  const spawnImpl = deps.spawn ?? spawnSync;
  const results = {};
  let anyFailed = false;

  if (verified.publicPlan.runners.antigravity && verified.agyInternal) {
    const modifiedFiles = [];
    const removedDirectories = [];
    for (const target of verified.agyInternal.targets) {
      atomicWriteCheckedJson(target.path, target.nextBytes, target.sha256);
      modifiedFiles.push({ path: target.path, kind: target.kind, removedEntries: target.removeCount });
    }
    for (const dir of verified.agyInternal.directories) {
      const st = lstatSync(dir);
      if (st.isSymbolicLink()) throw fail("RU-SYMLINK-REFUSED", dir);
      rmSync(dir, { recursive: true, force: true });
      removedDirectories.push(dir);
    }
    results.antigravity = { status: "uninstalled", modifiedFiles, removedDirectories };
  }

  for (const name of ["claude", "codex"]) {
    if (!verified.publicPlan.runners[name]) continue;
    const outcome = executeNativeRunner(verified.publicPlan.runners[name], spawnImpl);
    if (outcome.status === "failed") anyFailed = true;
    results[name] = outcome;
  }

  return Object.freeze({
    schema: RUNNER_UNINSTALL_RESULT_SCHEMA,
    status: anyFailed ? "failed" : "uninstalled",
    runner: verified.publicPlan.runner,
    scope: verified.publicPlan.scope,
    includeMarketplace: verified.publicPlan.includeMarketplace,
    planSha256,
    runners: results,
    reminders: verified.publicPlan.reminders,
  });
}
