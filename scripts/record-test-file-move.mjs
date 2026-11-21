#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
// Purpose: write the ONE recorded test-file-move exception (candidate 33, PO decision 2026-11-21) into
//          harness/verify-suite-history-recovery.json AFTER the chain is applied, bound to the final hashes of the commit that moved the
//          read-command-diagnosis-tests row: commit, first parent and the SHA-256 of harness/verify-suites.json at both. The append-only
//          check (harness/scripts/check-verify-suite-append.mjs, key testFileMoves) admits exactly this shape and nothing broader.
// Usage:   node scripts/record-test-file-move.mjs <repo-dir>            prints the entry it would write (no write)
//          node scripts/record-test-file-move.mjs <repo-dir> --write    writes it into the recovery file (not staged, not committed)
//          then commit the file and run: node harness/scripts/check-verify-suite-append.mjs (expect ok:true)
// Data:    reads the repository with `git -C`; writes only <repo-dir>/harness/verify-suite-history-recovery.json, and only with --write.
//          Refuses when the move commit is not found exactly once, or when a different testFileMoves entry is already recorded.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const [repoArg, flag] = process.argv.slice(2);
if (!repoArg || (flag !== undefined && flag !== "--write")) {
  console.error("usage: node scripts/record-test-file-move.mjs <repo-dir> [--write]");
  process.exit(2);
}
const repo = resolve(repoArg);
const SUBJECT = "refactor(pipeline-core): no non-test lib file imports lib/guard; the grammar denials become a lib core and read-command-diagnosis moves into lib/guard";
const REGISTRY = "harness/verify-suites.json";
const RECOVERY = "harness/verify-suite-history-recovery.json";
const git = (args, encoding = "utf8") => execFileSync("git", ["-C", repo, ...args], { encoding, maxBuffer: 512 * 1024 * 1024 });

const hits = git(["log", "--format=%H %P%x09%s"]).split("\n").filter((line) => line.split("\t")[1] === SUBJECT);
if (hits.length !== 1) {
  console.error(`refusing: the move commit must appear exactly once in the history of HEAD, found ${hits.length} (subject: ${SUBJECT})`);
  process.exit(1);
}
const [commit, parent] = hits[0].split("\t")[0].split(" ");
const sha = (rev) => createHash("sha256").update(git(["show", `${rev}:${REGISTRY}`], "buffer")).digest("hex");
const entry = {
  schema: "pipeline.verify-suite-test-file-move-entry.v1",
  commit,
  parent,
  preimageSha256: sha(parent),
  postimageSha256: sha(commit),
  name: "read-command-diagnosis-tests",
  oldFile: "plugins/pipeline-core/lib/read-command-diagnosis.test.mjs",
  newFile: "plugins/pipeline-core/lib/guard/read-command-diagnosis.test.mjs",
  owner: "Elephant",
  signed: false,
  reason: "Historical, unsigned exception recorded by the Elephant (PO decision 2026-11-21): this one commit moved one test file with its code and changed only the file of the existing read-command-diagnosis-tests row. Narrow and not extendable: bound to this commit, its parent and their registry bytes.",
};

const path = join(repo, RECOVERY);
const recovery = JSON.parse(readFileSync(path, "utf8"));
if (Object.hasOwn(recovery, "testFileMoves")) {
  if (JSON.stringify(recovery.testFileMoves) === JSON.stringify([entry])) {
    console.log(JSON.stringify({ ok: true, code: "already-recorded", commit }));
    process.exit(0);
  }
  console.error("refusing: a different testFileMoves entry is already recorded; resolve it by hand, this script never replaces one");
  process.exit(1);
}
if (flag !== "--write") {
  console.log(JSON.stringify({ ok: true, code: "dry-run", entry }, null, 2));
  process.exit(0);
}
recovery.testFileMoves = [entry];
writeFileSync(path, JSON.stringify(recovery, null, 2) + "\n");
console.log(JSON.stringify({ ok: true, code: "written", path: RECOVERY, commit, next: `commit ${RECOVERY}, then run node harness/scripts/check-verify-suite-append.mjs` }));
