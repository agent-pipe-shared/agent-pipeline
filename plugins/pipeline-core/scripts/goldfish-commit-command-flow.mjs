#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/** Read-only CLI for the legacy Goldfish exact-path Git command preview. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { createGoldfishCommitCommandFlow } from "../lib/goldfish-commit-command-flow.mjs";
import { finishedCommitMessageFindings } from "../lib/commit-message-policy.mjs";
import { normalizeDispatchRecordPath } from "../lib/dispatch-record.mjs";

/** C68 D5 (X8): the file the commit will read (-F) is checked here, read-only, before the commit command is handed out. */
function checkMessageFile(result, file, root) {
  const refuse = (code, extra = {}) => ({ ok: false, code, steps: [], ...extra });
  if (file !== result.messagePath) return refuse("GF-COMMAND-MESSAGE-FILE-PATH", { hint: `--message-file must be exactly ${result.messagePath}, the file the commit step reads` });
  let text;
  try { text = readFileSync(resolve(root, file), "utf8"); } catch { return refuse("GF-COMMAND-MESSAGE-FILE-UNREADABLE", { hint: `write the printed message to ${file} with the Write tool, then run this command again with --message-file ${file}` }); }
  const findings = finishedCommitMessageFindings(text, { requireMarker: true, requireDispatch: true }).findings;
  if (findings.length > 0) return refuse("GF-COMMAND-MESSAGE-FILE-POLICY", { findings, hint: `${file} would be refused at the commit; replace its content with the printed message` });
  if (text !== result.message) return refuse("GF-COMMAND-MESSAGE-FILE-DRIFT", { hint: `${file} passes the policy but differs from the printed message; replace its content with the printed message exactly` });
  return { ...result, messageFile: { path: file, verified: true } };
}

export function runGoldfishCommitCommandFlow(argv = process.argv.slice(2), { root = process.cwd() } = {}) {
  const single = new Set(["--task-id", "--type", "--scope", "--summary", "--message-file"]);
  const repeated = new Set(["--body", "--path"]);
  const values = { bodyParagraphs: [], paths: [] };
  let messageFile;
  const seen = new Set();
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (typeof value !== "string" || (!single.has(flag) && !repeated.has(flag))
      || (single.has(flag) && seen.has(flag))) return { ok: false, code: "GF-COMMAND-CLI-ARGUMENTS", steps: [] };
    seen.add(flag);
    if (flag === "--body") values.bodyParagraphs.push(value);
    else if (flag === "--path") values.paths.push(value);
    else if (flag === "--task-id") values.taskId = value;
    else if (flag === "--type") values.type = value;
    else if (flag === "--scope") values.scope = value;
    else if (flag === "--message-file") messageFile = value;
    else values.summary = value;
  }
  // PRODSORT: the canonical order is fixed, so normalize it here instead of refusing.
  // Duplicates are kept (the library still refuses them); invalid paths stay raw so the library refuses them too.
  values.paths = values.paths.map((path) => {
    try { return normalizeDispatchRecordPath(path, "commit path"); } catch { return path; }
  }).sort();
  const result = createGoldfishCommitCommandFlow(values);
  if (result.ok && messageFile !== undefined) return checkMessageFile(result, messageFile, root);
  return !result.ok && result.code === "GF-COMMAND-INPUT" ? { ...result, hint: INPUT_HINT } : result;
}

/** A refusal costs a counted tool use, so the refusal itself names the repair (backlog item commit-producer-path-order). */
const INPUT_HINT = "Repair: pass --task-id, --type, --scope, --summary (one line, at most 120 bytes) and at least one --body (one line each, at most 4) plus one --path per file; --summary and --body are mandatory, and a value containing a newline is refused.";

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = runGoldfishCommitCommandFlow();
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (!result.ok) process.exitCode = 2;
}
