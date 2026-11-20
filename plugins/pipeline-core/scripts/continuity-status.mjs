#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

/**
 * Print a non-terminal, read-only continuity status projection as JSON.
 *
 * The command only calls the sanctioned `readState()` reader.  It never calls
 * the pipeline-state writer, acquires a lock, runs a child process or creates a
 * file.  In a host without background wakeups (the default), an active result
 * reports `resume-on-next-turn` rather than claiming that work will continue
 * invisibly after this command exits.
 *
 * Usage: node plugins/pipeline-core/scripts/continuity-status.mjs [--root <project-dir>] [--host-supports-background]
 */

import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { readState, run } from "../lib/continuity-status-core.mjs";
export { projectDir, readState, run } from "../lib/continuity-status-core.mjs";

if (isDirectInvocation(import.meta.url)) {
  process.exitCode = run();
}
