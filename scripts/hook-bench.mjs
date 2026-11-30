#!/usr/bin/env node
// hook-bench.mjs -- time every PreToolUse hook of the plugin's hooks.json for sample tool calls.
//
// Purpose: a slow tool call on a host (above all on Windows) is the sum of its PreToolUse hooks. This tool feeds each matching
// hook the same JSON a host sends on stdin and measures its wall time per run, so the hook that costs the time is named, and
// it reports the native Windows DACL observations (PowerShell starts) the hook made, read from the existing opt-in authority
// trace (PIPELINE_AUTHORITY_TRACE=1 plus scripts/authority-trace-preload.mjs of the plugin).
//
// Usage (run with the node of the host under test, e.g. the Windows node): node scripts/hook-bench.mjs <plugin-root> <project-dir> [runs]
//   <plugin-root>  the plugin directory whose hooks/hooks.json is measured
//   <project-dir>  the enrolled project the hooks run in; the sample calls name its README.md and a probe file under scratch/
//   [runs]         runs per hook (default 5); the table shows the median and the maximum
// Output: the start cost of node, git and (Windows) PowerShell and icacls, then one table row per tool and hook, with a serial sum
// per tool. The sample tool calls only name files; a hook that refuses (exit 2) is timed the same way.
// Writes only under <project-dir>/scratch/hook-bench/: the trace lines, and on Windows one probe file whose ACL it changes with
// icacls to see whether an ACL change moves the file's ctime (the key question for a cross-process cache).
//
// --dispatch (ADR-0127 Decision 2, slice S1; for the later Windows run, never run on Windows by the slice): after the table above, time one Edit, one Write and one Read
//   through the dispatcher (hooks/pretool-dispatch.mjs, one process) against the SEPARATE processes of the same tool (the serial sum of
//   today's hooks), `runs` runs each, with the median and the maximum of both and the aggregated exit code of both. The dispatcher is not
//   wired in hooks.json by that slice, so this mode starts it directly. The serial sum is an upper bound: whether the host runs a
//   matcher's hooks concurrently is unmeasured, which is why the wall time of the dispatcher is compared with it, not assumed better.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSyncClosed } from "../plugins/pipeline-core/lib/sync-process.mjs";

const dispatchMode = process.argv.includes("--dispatch");
const [pluginArg, projectArg, runsArg] = process.argv.slice(2).filter((arg) => arg !== "--dispatch");
if (!pluginArg || !projectArg) { console.error("usage: node scripts/hook-bench.mjs <plugin-root> <project-dir> [runs] [--dispatch]"); process.exit(2); }
const pluginRoot = resolve(pluginArg); const projectDir = resolve(projectArg);
const runs = Number(runsArg ?? 5);
const work = join(projectDir, "scratch", "hook-bench");
mkdirSync(work, { recursive: true });
const hooks = JSON.parse(readFileSync(join(pluginRoot, "hooks", "hooks.json"), "utf8")).hooks.PreToolUse;
const samples = {
  Read: { file_path: join(projectDir, "README.md") },
  Grep: { pattern: "Pipeline", path: projectDir },
  Edit: { file_path: join(projectDir, "scratch", "hook-bench-probe.md"), old_string: "a", new_string: "b" },
  Write: { file_path: join(projectDir, "scratch", "hook-bench-probe.md"), content: "probe\n" },
  Bash: { command: "git status --short", description: "probe" },
};
const preload = pathToFileURL(join(pluginRoot, "scripts", "authority-trace-preload.mjs")).href;
const baseEnv = { ...process.env, CLAUDE_PLUGIN_ROOT: pluginRoot, CLAUDE_PROJECT_DIR: projectDir };
function time(fn) { const s = process.hrtime.bigint(); const r = fn(); return { ms: Number(process.hrtime.bigint() - s) / 1e6, r }; }
const median = (v) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];

const medianOf = (fn) => { const t = []; for (let i = 0; i < runs; i += 1) t.push(time(fn).ms); return median(t); };
console.log(`platform ${process.platform}; node ${process.version}; runs ${runs}`);
console.log(`node start median ${medianOf(() => spawnSync(process.execPath, ["-e", ""], { env: baseEnv })).toFixed(0)} ms`);
console.log(`git status median ${medianOf(() => spawnSync("git", ["-C", projectDir, "status", "--short"], { env: baseEnv })).toFixed(0)} ms`);
if (process.platform === "win32") {
  if (!process.env.SystemRoot) { console.error("hook-bench: SystemRoot is not set; the Windows probes need it"); process.exit(2); }
  const ps = join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  console.log(`powershell start (-NoProfile, exit) median ${medianOf(() => spawnSync(ps, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "exit 0"], { windowsHide: true })).toFixed(0)} ms`);
  console.log(`powershell Get-Acl one file median ${medianOf(() => spawnSync(ps, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", `(Get-Acl -LiteralPath '${join(projectDir, "README.md")}').Owner | Out-Null`], { windowsHide: true })).toFixed(0)} ms`);
  console.log(`icacls one file median ${medianOf(() => spawnSync("icacls", [join(projectDir, "README.md")], { windowsHide: true })).toFixed(0)} ms`);
  // Does an ACL change move ctime (NTFS ChangeTime)? A cache keyed by (path, file id, ctime) then sees every DACL change at once.
  const probe = join(work, "ctime-probe.txt");
  writeFileSync(probe, "probe\n");
  const before = statSync(probe, { bigint: true });
  spawnSyncClosed("icacls", [probe, "/grant", "*S-1-5-32-545:(R)"], { windowsHide: true });
  const after = statSync(probe, { bigint: true });
  spawnSyncClosed("icacls", [probe, "/remove:g", "*S-1-5-32-545"], { windowsHide: true });
  const reverted = statSync(probe, { bigint: true });
  console.log(`ctime probe: ACL grant moved ctime: ${after.ctimeNs !== before.ctimeNs}; ACL removal moved ctime: ${reverted.ctimeNs !== after.ctimeNs}; mtime unchanged: ${reverted.mtimeNs === before.mtimeNs}; ino stable: ${reverted.ino === before.ino}`);
  rmSync(probe, { force: true });
}

console.log("\n| tool | hook | median ms | max ms | exit | DACL probes per call | DACL probe ms per call |\n|---|---|---|---|---|---|---|");
for (const [tool, input] of Object.entries(samples)) {
  let total = 0; let totalProbeMs = 0;
  for (const group of hooks) {
    if (!new RegExp(`^(${group.matcher})$`, "u").test(tool)) continue;
    for (const hook of group.hooks) {
      const match = /node\s+"\$\{CLAUDE_PLUGIN_ROOT\}\/([^"]+)"(.*)$/u.exec(hook.command);
      if (!match) continue;
      const args = match[2].trim() === "" ? [] : match[2].trim().split(/\s+/u);
      const payload = JSON.stringify({ session_id: "hook-bench", transcript_path: "", cwd: projectDir, hook_event_name: "PreToolUse", tool_name: tool, tool_input: input });
      const times = []; const probes = []; const probeMs = []; let exit = null;
      for (let i = 0; i < runs; i += 1) {
        const traceFile = join(work, `trace-${tool}-${i}.jsonl`);
        rmSync(traceFile, { force: true });
        const env = { ...baseEnv, PIPELINE_AUTHORITY_TRACE: "1", PIPELINE_AUTHORITY_TRACE_FILE: traceFile, NODE_OPTIONS: `--import ${preload}` };
        const { ms, r } = time(() => spawnSyncClosed(process.execPath, [join(pluginRoot, match[1]), ...args], { input: payload, outputThroughFiles: true, env, cwd: projectDir, encoding: "utf8" }));
        times.push(ms); exit = r.status;
        const last = existsSync(traceFile) ? readFileSync(traceFile, "utf8").split("\n").filter((l) => l.includes("hook-authority-trace.v1")).at(-1) : undefined;
        const trace = last ? JSON.parse(last) : null;
        probes.push(trace?.nativeObservations?.count ?? NaN); probeMs.push(trace?.nativeObservations?.ms ?? NaN);
      }
      total += median(times); totalProbeMs += Number.isNaN(median(probeMs)) ? 0 : median(probeMs);
      console.log(`| ${tool} | ${match[1].replace("hooks/", "")} ${args.join(" ")} | ${median(times).toFixed(0)} | ${Math.max(...times).toFixed(0)} | ${exit} | ${median(probes)} | ${Number.isNaN(median(probeMs)) ? "-" : median(probeMs).toFixed(0)} |`);
    }
  }
  console.log(`| ${tool} | **sum (serial)** | ${total.toFixed(0)} | | | | ${totalProbeMs.toFixed(0)} |`);
}

if (dispatchMode) {
  const dispatcher = join(pluginRoot, "hooks", "pretool-dispatch.mjs");
  if (!existsSync(dispatcher)) { console.error(`hook-bench: ${dispatcher} does not exist; --dispatch needs the dispatcher slice`); process.exit(2); }
  const aggregate = (codes) => (codes.includes(2) ? 2 : codes.includes(1) ? 1 : 0);
  console.log("\n| tool | separate processes | separate median ms (serial sum) | separate max ms | dispatcher median ms | dispatcher max ms | exit separate / dispatcher |\n|---|---|---|---|---|---|---|");
  for (const tool of ["Edit", "Write", "Read"]) {
    const payload = JSON.stringify({ session_id: "hook-bench", transcript_path: "", cwd: projectDir, hook_event_name: "PreToolUse", tool_name: tool, tool_input: samples[tool] });
    const commands = hooks.filter((group) => new RegExp(`^(${group.matcher})$`, "u").test(tool)).flatMap((group) => group.hooks)
      .map((hook) => /node\s+"\$\{CLAUDE_PLUGIN_ROOT\}\/([^"]+)"(.*)$/u.exec(hook.command)).filter(Boolean)
      .map((match) => [join(pluginRoot, match[1]), ...(match[2].trim() === "" ? [] : match[2].trim().split(/\s+/u))]);
    const run = (args) => time(() => spawnSyncClosed(process.execPath, args, { input: payload, outputThroughFiles: true, env: baseEnv, cwd: projectDir, encoding: "utf8" }));
    const separate = []; const together = []; let separateExit = null; let dispatcherExit = null;
    for (let i = 0; i < runs; i += 1) {
      const each = commands.map((args) => run(args));
      separate.push(each.reduce((sum, one) => sum + one.ms, 0)); separateExit = aggregate(each.map((one) => one.r.status));
      const one = run([dispatcher, "--runner", "claude"]); together.push(one.ms); dispatcherExit = one.r.status;
    }
    console.log(`| ${tool} | ${commands.length} | ${median(separate).toFixed(0)} | ${Math.max(...separate).toFixed(0)} | ${median(together).toFixed(0)} | ${Math.max(...together).toFixed(0)} | ${separateExit} / ${dispatcherExit} |`);
  }
}
