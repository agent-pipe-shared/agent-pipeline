#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

/** Translate provider-neutral stop suggestions into Antigravity Stop decisions. */
import { spawnSyncClosed } from "../lib/sync-process.mjs";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { observeGovernanceScope } from "../lib/governance-scope.mjs";
import { isDirectInvocation as isGovernanceHookEntry } from "../lib/entrypoint.mjs";
// Repository admission precedes hook input hardening and all governed effects.



const STOP_SUGGEST = fileURLToPath(new URL("./stop-suggest.mjs", import.meta.url));
const PROOF_WAIT_STOP_CHECK = fileURLToPath(new URL("./proof-wait-stop-check.mjs", import.meta.url));

let rawInput = "";
try {
  const chunks = [];
  process.stdin.on("data", (chunk) => chunks.push(chunk));
  await new Promise((resolveEnd) => process.stdin.on("end", resolveEnd));
  rawInput = Buffer.concat(chunks).toString("utf8");
} catch {
  // Fail-open: empty input is allowed
}

let input = {};
try {
  if (rawInput.trim() !== "") input = JSON.parse(rawInput);
} catch {
  // Fail-open on non-JSON
}

import { normalizeWin32DriveLetter } from "../lib/path-spelling.mjs";
let projectRoot;
try {
  const rawCwd = (Array.isArray(input?.workspacePaths) && input.workspacePaths.length > 0)
    ? input.workspacePaths[0]
    : (typeof input?.cwd === "string" && input.cwd.trim() !== "" ? input.cwd : process.cwd());
  projectRoot = normalizeWin32DriveLetter(realpathSync(resolve(rawCwd)));
} catch {
  projectRoot = process.cwd();
}

if (!observeGovernanceScope({ rootDir: projectRoot }).requiresEnforcement) { process.stdout.write("{}\n"); process.exit(0); }

try {
  const result = spawnSyncClosed(process.execPath, [STOP_SUGGEST], {
    outputThroughFiles: true,

    cwd: projectRoot,
    // C66 WP-4: stop-suggest reads the fan-out ledger of THIS runner; its one continuation (an unwaited Goldfish dispatch) reaches the agent
    // below as stderr text, because whether the Antigravity Stop event can hold a turn is not established (no probe could be run for WP-4):
    // stdout stays `{}`, the one output every runner reads as "no decision". The once-per-dispatch marker is spent on that notice.
    env: { ...process.env, CLAUDE_PROJECT_DIR: projectRoot, PIPELINE_STOP_RUNNER: "antigravity" },
    encoding: "utf8",
    input: rawInput,
    timeout: 8_000,
  });

  const output = String(result.stdout ?? "").trim();
  if (output !== "") {
    process.stderr.write(`[pipeline-stop-suggest]\n${output}\n`);
  }
} catch {
  // Fail-open
}

// C72 W2-E (B10): the same stop check the Claude and Codex Stop events run (hooks/proof-wait-stop-check.mjs): a signing command shown to the PO and no wait started after it. Whether this Stop event can hold a turn is not
// established, so the instruction reaches the agent as stderr text, once per pending proof, and stdout stays `{}`.
try {
  const check = spawnSyncClosed(process.execPath, [PROOF_WAIT_STOP_CHECK, "--runner", "antigravity"], {
    outputThroughFiles: true,
    cwd: projectRoot,
    env: { ...process.env, CLAUDE_PROJECT_DIR: projectRoot },
    encoding: "utf8",
    input: rawInput,
    timeout: 8_000,
  });
  const decided = JSON.parse(String(check.stdout ?? "").trim() || "{}");
  if (decided?.decision === "block" && typeof decided.reason === "string") process.stderr.write(`[pipeline-proof-wait]\n${decided.reason}\n`);
} catch {
  // Fail-open
}

// In Antigravity, Stop hook outputs {} to allow regular termination
process.stdout.write(JSON.stringify({}) + "\n");
process.exit(0);
