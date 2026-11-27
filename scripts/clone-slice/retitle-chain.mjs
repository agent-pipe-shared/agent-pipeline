// SPDX-License-Identifier: SUL-1.0
// Tracked source of the clone-slice route tool retitle-chain.mjs (docs/operating-tools.md, section "Clone-slice route").
// Purpose: chain-apply.mjs commits every held patch as "chain: <name>", which is no Conventional Commit subject. Before
//          export-held-chain.mjs turns a build clone into the PO's apply chain, this tool rebuilds the clone's chain in a NEW
//          clone, one commit per source commit (cherry-pick, nothing squashed, no history rewritten), and gives each
//          "chain: <name>" commit a Conventional Commit message taken from the held patch's own notes title:
//            feat(c66): <NAME> <notes title>        (subject, at most 100 characters)
//            Held patch: <held-patches>/<name>.patch; what was built, not built and not proven: <name>.notes.md.
//          Every other commit keeps its message byte for byte. Export the NEW clone afterwards.
// Usage:   node scripts/clone-slice/retitle-chain.mjs <source-clone> <base-commit> <new-clone> [<scope>]
//          e.g. node scripts/clone-slice/retitle-chain.mjs scratch/agent-out/c66-x 1de2dc0d7 scratch/agent-out/c66-xm c66
// Data:    reads the source clone and specs/sprint-alfred-epic/evidence/held-patches/<name>.notes.md of this repository; writes only
//          the new clone (removed first if it exists, under scratch/ only) and scratch/agent-out/retitle-msg/.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "../..");
const H = "specs/sprint-alfred-epic/evidence/held-patches";
const [srcArg, base, newArg, scope = "c66"] = process.argv.slice(2);
if (!srcArg || !base || !newArg) { console.error("usage: node scripts/clone-slice/retitle-chain.mjs <source-clone> <base-commit> <new-clone> [<scope>]"); process.exit(2); }
const src = resolve(srcArg), dst = resolve(newArg);
if (relative(resolve(repo, "scratch"), dst).startsWith("..")) { console.error("the new clone must lie under scratch/"); process.exit(2); }
const env = { ...process.env, GIT_AUTHOR_NAME: "Chain", GIT_AUTHOR_EMAIL: "chain@example.invalid", GIT_COMMITTER_NAME: "Chain", GIT_COMMITTER_EMAIL: "chain@example.invalid" };
const git = (cwd, args) => { const r = spawnSync("git", args, { cwd, encoding: "utf8", env, maxBuffer: 1 << 28 }); if (r.status !== 0) { console.error(`git ${args.join(" ")} in ${cwd}: ${r.stderr}`); process.exit(1); } return r.stdout; };

function subjectFor(name) {
  const notes = resolve(repo, H, `${name}.notes.md`);
  const id = name.replace(new RegExp(`^${scope}-`, "u"), "").split("-")[0].toUpperCase();
  let title = name;
  if (existsSync(notes)) {
    const first = readFileSync(notes, "utf8").split("\n").find((line) => line.startsWith("# ")) ?? "";
    title = first.replace(/^#\s*/u, "").replace(new RegExp(`^${scope}[\\s-]+[A-Za-z0-9-]+\\s*[—:-]+\\s*`, "iu"), "").replace(/\s*\([^)]*\)\s*$/u, "").trim() || name;
  }
  let subject = `feat(${scope}): ${id} ${title}`;
  if (subject.length > 100) subject = `${subject.slice(0, 97).replace(/\s+\S*$/u, "")}...`;
  return subject;
}

rmSync(dst, { recursive: true, force: true });
git(repo, ["clone", "--shared", "--no-checkout", "-q", src, dst]);
git(dst, ["checkout", "-q", "--detach", base]);
const msgDir = resolve(repo, "scratch/agent-out/retitle-msg");
mkdirSync(msgDir, { recursive: true });
const shas = git(src, ["rev-list", "--reverse", `${base}..HEAD`]).split("\n").filter(Boolean);
let renamed = 0;
for (const [index, sha] of shas.entries()) {
  const original = git(src, ["log", "-1", "--format=%B", sha]).trimEnd();
  const match = /^chain: (\S+)/u.exec(original);
  const message = match ? `${subjectFor(match[1])}\n\nHeld patch: ${H}/${match[1]}.patch; what was built, not built and not proven: ${match[1]}.notes.md.\n` : `${original}\n`;
  if (match) renamed += 1;
  const file = resolve(msgDir, `${String(index + 1).padStart(2, "0")}.msg`);
  writeFileSync(file, message);
  git(dst, ["cherry-pick", "--no-commit", "--allow-empty", sha]);
  git(dst, ["commit", "-q", "--allow-empty", "--no-verify", "-F", file]);
}
const srcTree = git(src, ["rev-parse", "HEAD^{tree}"]).trim(), dstTree = git(dst, ["rev-parse", "HEAD^{tree}"]).trim();
console.log(JSON.stringify({ commits: shas.length, renamed, head: git(dst, ["rev-parse", "HEAD"]).trim(), treeIdentical: srcTree === dstTree }));
if (srcTree !== dstTree) process.exit(3);
