#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

/**
 * capture-evidence.mjs -- the easy path for capturing a command's stdout/stderr into a tracked
 * evidence artifact, with this machine's absolute repository path (and home directory) replaced
 * by a stable placeholder BEFORE the bytes reach disk.
 *
 * WHY. `backlog/items/2026-09-02-red-evidence-captured-from-node-test-embeds-the-absolute-repository-path.md`
 * (NVA-B-REDCAPTURE-1): reproduce-first RED evidence is
 * required by briefings and ADR-0063, and a failing `node --test` run embeds Node's own assertion
 * stack traces, which carry the repository's absolute path in `file://` URL form. A GREEN capture
 * never does, because a passing run prints no stack traces -- so the trap fires only on the
 * artifact that must be captured first, and history cannot be rewritten once the bytes are
 * committed (guard union forbids it). The remedy that has failed twice in one day is "remember to
 * redact, then check" -- a post-write sanitising pass is not a remedy, because a rewritten
 * commit's earlier ancestor already carries the bytes. This script makes redaction the thing that
 * happens BEFORE the write, not after.
 *
 * REPOSITORY ROOT. Determined via `git rev-parse --show-toplevel` from the invoking process's
 * cwd -- never guessed from this script's own on-disk location, which would silently differ
 * between a source checkout and a plugin-symlinked install. A cwd outside any Git working tree is
 * a hard stop (thrown), not a guess: redacting against a wrong root would produce artifacts
 * redacted on one machine and not on another, which is worse than no tool (briefing stop
 * condition).
 *
 * ARTIFACT SHAPE. Matches the de facto convention already in `backlog/evidence/`
 * (`command:` / `label:` / `exitCode:` / `--- stdout ---` / `--- stderr ---`).
 * Consumer authors should give functional checks and visual captures distinct schema-specific
 * paths. Keep per-run records immutable, bind source hash and viewport when relevant, and treat
 * any `latest` file as a replaceable pointer to a retained run, never as the sole result.
 * `publish-evidence-run.mjs` is the explicit companion route for a consumer that has already
 * produced a schema-bearing functional or visual artifact: pass its source file, artifact file,
 * schema, kind, run ID and output root; visual runs also pass viewport and device scale factor.
 * The companion copies the artifact to `runs/<run-id>/<kind>.*`, writes an immutable run record,
 * then advances only `<kind>.latest.json` after validating its previous owned pointer. Keep
 * different run IDs for new attempts and read the retained payload to determine success/failure.
 * A latest pointer's payload schema is fixed for that output root and kind; choose a separate
 * output namespace for another schema rather than replacing a functional pointer with a visual
 * result. The preimage is rechecked immediately before the pointer replacement.
 * This writer protects its own output path; it cannot intercept arbitrary consumer file writes.
 *
 * CLI: `node plugins/pipeline-core/scripts/capture-evidence.mjs --out <path> --label <label> [--format text|json] --
 *   <command> [args...]`
 * Exit code: the WRAPPED command's own exit code, always -- capturing a RED run must not look
 * green. A failure inside this script itself (cannot determine repo root, cannot write the
 * artifact, the wrapped command never ran to completion) exits 1 and never silently reports a
 * wrapped exit code it never observed.
 *
 * SPAWN FAILURE AND OVERFLOW. A non-zero exit and a spawn failure are different things and must
 * never collapse into the same reported outcome. `spawnSync` reports both an ordinary ENOENT
 * (command not found) AND a `maxBuffer` overflow (output larger than the buffer) the same way:
 * `result.error` set, `status: null`, `stdout`/`stderr` truncated or absent. Both cases throw
 * here and write NO artifact at all -- never a truncated-but-plausible-looking capture, never a
 * fabricated exit code. `maxBuffer` defaults to 64 MiB and is caller-overridable.
 */
import { spawn } from "node:child_process";
import { homedir } from "node:os";

import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { findRepoRoot, redactText, findResidualHostPath, captureEvidence } from "../lib/capture-evidence-core.mjs";
export {
  REPO_ROOT_PLACEHOLDER,
  HOME_PLACEHOLDER,
  HOST_PATH_PLACEHOLDER,
  findRepoRoot,
  redactText,
  findResidualHostPath,
  redactResidualHostPaths,
  readHeadIdentity,
  formatArtifact,
  cleanCandidateIdentity,
  formatJsonArtifact,
  planEvidenceCommandLaunch,
  spawnEvidenceCommand,
  captureEvidence
} from "../lib/capture-evidence-core.mjs";

/** The CLI bound when --timeout is absent. The core (lib/capture-evidence-core.mjs) has no default. */
export const DEFAULT_CAPTURE_TIMEOUT_MS = 600_000;
const MAX_TIMEOUT_SECONDS = 14_400;

export function resolveCliTimeoutMs(parsed) {
  return parsed.timeoutMs ?? DEFAULT_CAPTURE_TIMEOUT_MS;
}

export function parseArgs(argv) {
  const sepIndex = argv.indexOf("--");
  if (sepIndex < 0) {
    throw new Error("usage: capture-evidence.mjs --out <path> --label <label> [--format text|json] [--timeout <seconds>] -- <command> [args...]");
  }
  const flags = argv.slice(0, sepIndex);
  const command = argv.slice(sepIndex + 1);
  if (command.length === 0) {
    throw new Error("usage: capture-evidence.mjs --out <path> --label <label> [--format text|json] [--timeout <seconds>] -- <command> [args...]");
  }
  let out;
  let label;
  let format = "text";
  let timeoutMs;
  for (let i = 0; i < flags.length; i += 1) {
    if (flags[i] === "--out") {
      out = flags[i + 1];
      i += 1;
    } else if (flags[i] === "--label") {
      label = flags[i + 1];
      i += 1;
    } else if (flags[i] === "--format") {
      format = flags[i + 1];
      i += 1;
    } else if (flags[i] === "--timeout") {
      const raw = flags[i + 1];
      const seconds = typeof raw === "string" && /^\d+$/u.test(raw) ? Number.parseInt(raw, 10) : NaN;
      if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > MAX_TIMEOUT_SECONDS) {
        throw new Error(`usage: capture-evidence.mjs --timeout must be an integer number of seconds between 1 and ${MAX_TIMEOUT_SECONDS}`);
      }
      timeoutMs = seconds * 1000;
      i += 1;
    } else {
      throw new Error(`usage: capture-evidence.mjs --out <path> --label <label> [--format text|json] [--timeout <seconds>] -- <command> [args...] (unrecognized flag ${flags[i]})`);
    }
  }
  if (!out) throw new Error("usage: capture-evidence.mjs requires --out <path>");
  if (!label) throw new Error("usage: capture-evidence.mjs requires --label <label>");
  if (!["text", "json"].includes(format)) throw new Error("usage: capture-evidence.mjs --format must be text or json");
  return { out, label, command, format, ...(timeoutMs === undefined ? {} : { timeoutMs }) };
}

/**
 * Redact `text` against `repoRoot`/`homeDir`, then run the fail-closed backstop
 * (`findResidualHostPath`) on the REDACTED result before it is allowed to reach a CLI output
 * channel (F-B, NVA-B-REDFIX-2). `captureEvidence`'s backstop above only ever covered the
 * artifact BODY written to disk -- every message this CLI prints on its own (three error paths,
 * one success line) bypassed it entirely, so an `--out` resolving outside both `repoRoot` and
 * `homeDir` (a second checkout under another account, a `homedir()` that differs from the one
 * that produced a stray path, a symlink-resolved temp root) rendered a raw absolute host path on
 * stdout/stderr with nothing to catch it -- `redactText` is a prefix-exact string replace (see
 * its own header) and is silently incomplete on anything outside those two prefixes.
 *
 * Returns the redacted text when clean, or `null` when a residual host-path shape survives.
 * `null`, never the offending text, mirrors `findResidualHostPath`'s own AC-4 contract: a caller
 * building a fallback message names what happened, never repeats the leaking substring one layer
 * up in its own fallback string.
 */
function redactedOrNull(text, repoRoot, homeDir) {
  const redacted = redactText(text, repoRoot, homeDir);
  return findResidualHostPath(redacted) ? null : redacted;
}

// F2 (NVA-B-REDFIX-1) + F-A/F-B (NVA-B-REDFIX-2): captureEvidence() redacts the artifact BODY, but
// this CLI's own stdout/stderr are a separate channel -- exactly the absolute-host-path leak this
// tool exists to prevent, one layer up, on the channel a dispatch pastes verbatim into a report.
// repoRoot/homeDir are now resolved BEFORE parseArgs runs (F-A: parseArgs can itself throw, and
// its message interpolates the raw argv token verbatim -- an unsupported flag spelling such as
// `--out=<path>` puts a whole absolute path into that message, so this channel needs the same
// treatment as the other two, not none at all; repoRoot is not known yet at this point, so this
// path redacts against cwd, same as the findRepoRoot catch below already did). Every one of the
// four write sites below now goes through `redactedOrNull`, applying BOTH `redactText` and the
// `findResidualHostPath` backstop (F-B) -- never just the best-effort string replace alone.
//
// Design decision on a backstop hit: the exit-code contract (this file's header: "always the
// WRAPPED command's own exit code... never masked") is preserved without exception in both
// directions. The three error paths already set exitCode=1 regardless of message content, so a
// hit there only swaps the message text, never the code. The success line is different: by the
// time it runs, captureEvidence() has ALREADY written the artifact to disk, past its own
// redaction-plus-backstop check on the artifact body -- refusing to PRINT this line is not the
// same claim as refusing to TRUST that completed, already-checked write, and forcing exitCode=1
// here would misreport a wrapped command that actually ran to completion as an internal tool
// failure. So the success path keeps reporting the real wrapped exit code even when the artifact's
// own path cannot be safely printed; the operator is told a file WAS written and what it reported,
// just not exactly where, and can still locate it via the (redacted, known-safe) --out argument
// they supplied on the command line.
// C72 W1-B (C39): the wrapped command runs in a blocking spawn, so a timer in this process cannot fire. A tiny sibling process prints
// `still running after N s` on stderr every period (60 s; PIPELINE_CAPTURE_HEARTBEAT_SECONDS shortens it for tests), ends with the capture and when this process is gone.
const HEARTBEAT_SCRIPT = "const [period, parent] = process.argv.slice(1).map(Number); let seconds = 0; setInterval(() => { try { process.kill(parent, 0); } catch { process.exit(0); } seconds += period; process.stderr.write(`capture-evidence: still running after ${seconds} s\\n`); }, period * 1000);";
function startHeartbeat(env = process.env) {
  const given = Number(env.PIPELINE_CAPTURE_HEARTBEAT_SECONDS);
  const period = Number.isSafeInteger(given) && given >= 1 ? given : 60;
  try {
    const child = spawn(process.execPath, ["-e", HEARTBEAT_SCRIPT, String(period), String(process.pid)], { stdio: ["ignore", "ignore", "inherit"] });
    child.on("error", () => {});
    return { stop: () => { try { child.kill(); } catch { /* already gone */ } } };
  } catch { return { stop: () => {} }; }
}

function runCli() {
  const cwd = process.cwd();
  const homeDir = homedir();
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (error) {
    const safe = redactedOrNull(error.message, cwd, homeDir);
    process.stderr.write(
      `${safe ?? "capture-evidence: refused to print the argument error -- it contains an absolute host path outside the redaction boundary. Re-run with a shorter --out value to diagnose."}\n`,
    );
    process.exitCode = 1;
    return;
  }
  let repoRoot;
  try {
    repoRoot = findRepoRoot(cwd);
  } catch (error) {
    // repoRoot is not known yet here -- redact against cwd (the closest stand-in) and homeDir.
    const safe = redactedOrNull(error.message, cwd, homeDir);
    process.stderr.write(
      `capture-evidence: ${safe ?? "refused to print the repository-root error -- it contains an absolute host path outside the redaction boundary."}\n`,
    );
    process.exitCode = 1;
    return;
  }
  const heartbeat = startHeartbeat();
  try {
    const { exitCode, out, timedOut, timeoutMs } = captureEvidence({ ...parsed, timeoutMs: resolveCliTimeoutMs(parsed), cwd, repoRoot, homeDir });
    heartbeat.stop();
    const safeOut = redactedOrNull(out, repoRoot, homeDir);
    if (timedOut) {
      const safeCommand = redactedOrNull(parsed.command.join(" "), repoRoot, homeDir) ?? "<command withheld: contains a host path>";
      process.stderr.write(
        `CAPTURE-TIMEOUT: \`${safeCommand}\` exceeded the ${Math.max(1, Math.round(timeoutMs / 1000))}s bound; process tree ended; partial evidence ${safeOut ?? "written (path withheld)"}\n`,
      );
      process.exitCode = 1;
      return;
    }
    if (safeOut === null) {
      process.stdout.write(
        `capture-evidence: wrote the artifact (wrapped exit code ${exitCode}); its path cannot be safely printed -- it contains an absolute host path outside the redaction boundary.\n`,
      );
    } else {
      process.stdout.write(`capture-evidence: wrote ${safeOut} (wrapped exit code ${exitCode})\n`);
    }
    process.exitCode = exitCode;
  } catch (error) {
    heartbeat.stop();
    const safe = redactedOrNull(error.message, repoRoot, homeDir);
    process.stderr.write(
      `capture-evidence: ${safe ?? "refused to print the error -- it contains an absolute host path outside the redaction boundary."}\n`,
    );
    process.exitCode = 1;
  }
}

if (isDirectInvocation(import.meta.url)) runCli();
