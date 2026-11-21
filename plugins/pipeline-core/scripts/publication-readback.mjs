#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * publication-readback.mjs -- the machine record of what a remote really holds after a push. Codex greenfield report (P2): after the push the tracked handover
 * still said "Push: not done", and the run built its own forensic readback by hand.
 *
 * Usage: node <plugin-root>/scripts/publication-readback.mjs record --root <project-root> --remote <name> --destination refs/heads/<branch>
 *        node <plugin-root>/scripts/publication-readback.mjs inspect --root <project-root>
 *
 * `record` asks the remote itself (`git ls-remote`, the same reader push-prepare uses), compares its answer with HEAD and appends one line to
 * <git common dir>/agent-pipeline/publication-readback/records.jsonl. The file is private and outside the working tree on purpose: a pushed project must not need
 * a commit to say that it was pushed, and a commit after the freeze is exactly what the close forbids. Every line carries the digest of the line before it, so a
 * changed or removed line is detected. The remote's URL is never written, it can carry a credential. An identical repeat of the last line appends nothing.
 *
 * Status: `confirmed` (the remote holds HEAD), `local-ahead` (the remote holds an ancestor of HEAD), `differs` (anything else).
 * Output: ONE JSON line. Exit 0 confirmed, local-ahead or a readable inspect; 1 refused or differs; 2 usage. It never pushes, fetches or changes a ref.
 */
import { realpathSync, statSync } from "node:fs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { PUBLICATION_READBACK_RECORD_SCHEMA, RESULT_SCHEMA, inspectPublicationReadback, recordPublicationReadback } from "../lib/publication-readback-core.mjs";

export { PUBLICATION_READBACK_RECORD_SCHEMA, inspectPublicationReadback, recordPublicationReadback };
const DESTINATION = /^refs\/heads\/[A-Za-z0-9._/-]{1,200}$/u;
const USAGE = "usage: publication-readback.mjs record --root <project-root> --remote <name> --destination refs/heads/<branch> | publication-readback.mjs inspect --root <project-root>";

function parse(argv) {
  const [verb, ...rest] = argv;
  if (verb !== "record" && verb !== "inspect") return null;
  const value = {};
  for (let index = 0; index < rest.length; index += 2) {
    const flag = rest[index], next = rest[index + 1];
    if (!["--root", ...(verb === "record" ? ["--remote", "--destination"] : [])].includes(flag) || next === undefined || next === "" || Object.hasOwn(value, flag)) return null;
    value[flag] = next;
  }
  if (value["--root"] === undefined || (verb === "record" && (value["--remote"] === undefined || !DESTINATION.test(value["--destination"] ?? "")))) return null;
  let root;
  try { root = realpathSync(value["--root"]); if (!statSync(root).isDirectory()) return null; } catch { return null; }
  return { verb, root, remote: value["--remote"], destination: value["--destination"] };
}

if (isDirectInvocation(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) { process.stdout.write(`${USAGE}\n`); process.exit(0); }
  const input = parse(argv);
  if (input === null) { process.stdout.write(`${JSON.stringify({ schema: RESULT_SCHEMA, status: "usage", code: "PRB-USAGE", message: USAGE })}\n`); process.exit(2); }
  const { exitCode, result } = input.verb === "record" ? recordPublicationReadback(input) : inspectPublicationReadback(input);
  process.stdout.write(`${JSON.stringify(result)}\n`);
  process.exit(exitCode);
}
