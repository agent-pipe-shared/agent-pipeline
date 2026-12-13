// SPDX-License-Identifier: SUL-1.0
// C19-Q5 (AC-108): static scan of a repository-local node script for the Pipeline control-plane directory.
// The shell guard cannot see what a script does; it can read the script text. Another interpreter, or a path
// built at run time, is NOT covered -- the real boundary for those is host sandboxing.
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { verdict } from "./verdict.mjs";

export const CONTROLPLANE_SCRIPT_DENIAL_CODE = "GUARD-CONTROLPLANE-SCRIPT";
export const CONTROLPLANE_SHELL_WRITE_DENIAL_CODE = "GUARD-CONTROLPLANE-WRITE";
export const MAX_SCANNED_SCRIPT_BYTES = 256 * 1024;
const SCRIPT_EXTENSION = /\.(?:mjs|cjs|js)$/u;
const EXEMPT_PREFIX = "plugins/pipeline-core/";
// Exact tracked paths outside the plugin that legitimately own control-plane housekeeping. Known loophole: an
// agent that edits an exempt script can use the exemption, so edits to these paths belong under normal review.
const EXEMPT_PATHS = new Set(["scripts/housekeeping.mjs"]);
const SPELLINGS = [
  /\.git[\\/]+agent-pipeline/u,
  /['"`]\.git['"`]\s*,\s*['"`]agent-pipeline['"`]/u,
];
const GIT_DIR_EXPRESSION = /git-common-dir|gitCommonDir|gitDir|git_dir/u;
const AGENT_PIPELINE_LITERAL = /['"`][\\/]?agent-pipeline(?:[\\/]|['"`])/u;

function matchedSpelling(text) {
  for (const pattern of SPELLINGS) {
    const hit = pattern.exec(text);
    if (hit) return hit[0];
  }
  if (GIT_DIR_EXPRESSION.test(text)) {
    const hit = AGENT_PIPELINE_LITERAL.exec(text);
    if (hit) return `${GIT_DIR_EXPRESSION.exec(text)[0]} with ${hit[0]}`;
  }
  return null;
}

function words(segment) {
  return [...segment.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/gu)].map((m) => m[1] ?? m[2] ?? m[3]);
}

function scriptCandidates(command) {
  const candidates = [];
  for (const segment of command.split(/[;&|\n]+/u)) {
    const [executable, ...args] = words(segment);
    if (executable === undefined || !/^node(?:\.exe)?$/iu.test(basename(executable.replaceAll("\\", "/")))) continue;
    for (const arg of args) if (!arg.startsWith("-") && SCRIPT_EXTENSION.test(arg)) candidates.push(arg);
  }
  return candidates;
}

/**
 * The ONE bounded read of a repository-local script, shared by the control-plane scan and the product-write scan of an admitted scratch script
 * (scratch-script-write-scan.mjs), so both apply the same bounds: a regular file inside the root, no symlink, at most MAX_SCANNED_SCRIPT_BYTES.
 * Returns { status: "ok", rel, text } | { status: "exempt" } | { status: "missing" } | { status: "unreadable", reason }.
 * The control-plane scan skips everything but "ok"; the product-write scan refuses "unreadable" (fail-closed) and admits "missing" (nothing can run).
 */
export function readScriptForScan(arg, root) {
  try {
    const file = resolve(root, arg);
    const rel = relative(root, file);
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return { status: "unreadable", reason: "outside the project root" };
    const posixRel = rel.split(sep).join("/");
    if (posixRel.startsWith(EXEMPT_PREFIX) || EXEMPT_PATHS.has(posixRel)) return { status: "exempt" };
    let stat;
    try { stat = lstatSync(file); } catch (error) { if (error?.code === "ENOENT") return { status: "missing" }; throw error; }
    if (stat.isSymbolicLink()) return { status: "unreadable", reason: "a symbolic link" };
    if (!stat.isFile()) return { status: "unreadable", reason: "not a regular file" };
    if (stat.size > MAX_SCANNED_SCRIPT_BYTES) return { status: "unreadable", reason: `larger than ${MAX_SCANNED_SCRIPT_BYTES} bytes` };
    if (realpathSync(file) !== join(realpathSync(root), rel)) return { status: "unreadable", reason: "its real path leaves the project" };
    return { status: "ok", rel: posixRel, text: readFileSync(file, "utf8") };
  } catch {
    return { status: "unreadable", reason: "it could not be read" };
  }
}

function readableScript(arg, root) {
  const script = readScriptForScan(arg, root);
  return script.status === "ok" ? script : null;
}

/** Returns { script, spelling } for the first script that names the control plane, else null. */
export function controlPlaneScriptHit(command, root) {
  if (typeof command !== "string") return null;
  for (const arg of scriptCandidates(command)) {
    const script = readableScript(arg, root);
    if (script === null) continue;
    const spelling = matchedSpelling(script.text);
    if (spelling !== null) return { script: script.rel, spelling };
  }
  return null;
}

// D247 follow-up (live probe 2026-11-13: cp, mv and rm into .git/agent-pipeline/ were all admitted). A shell segment that names
// the control-plane directory -- literally, or through a path whose real location lies in it -- is refused unless its command
// only reads and the segment carries no redirect. The plugin's own scripts write there with the file system and never name it.
const READ_ONLY_COMMANDS = new Set(["rg", "grep", "cat", "head", "tail", "wc", "stat", "file", "ls", "git", "sha256sum", "shasum", "cksum", "md5sum", "sha1sum", "sha512sum", "b2sum"]);
const REDIRECT = />/u;
const DISCARD_REDIRECT = /\d?>{1,2}\s*\/dev\/null/gu;
const CONTROL_PLANE = /(?:^|[^A-Za-z0-9_.-])\.git[\\/]+(?:agent-pipeline|hooks)(?:[\\/]|$|['"`])/u;
const CONTROL_PLANE_HOOKS = /(?:^|[^A-Za-z0-9_.-])\.git[\\/]+hooks(?:[\\/]|$|['"`])/u;
const CONTROL_PLANE_PIPELINE = /(?:^|[^A-Za-z0-9_.-])\.git[\\/]+agent-pipeline(?:[\\/]|$|['"`])/u;
function matchControlPlaneArea(text) {
  if (CONTROL_PLANE_HOOKS.test(text)) return ".git/hooks/";
  if (CONTROL_PLANE_PIPELINE.test(text)) return ".git/agent-pipeline/";
  return null;
}

function targetInsideGitProtectedDir(targetPath, root) {
  if (typeof targetPath !== "string" || targetPath === "" || targetPath.includes("\0")) return null;
  const resolved = resolve(root, targetPath);
  const rel = relative(root, resolved).split(sep).join("/");
  if (rel === ".git/hooks" || rel.startsWith(".git/hooks/")) return ".git/hooks/";
  if (rel === ".git/agent-pipeline" || rel.startsWith(".git/agent-pipeline/")) return ".git/agent-pipeline/";
  try {
    let probe = resolved;
    const rest = [];
    while (true) {
      try { lstatSync(probe); break; } catch { /* keep walking up */ }
      const parent = resolve(probe, "..");
      if (parent === probe) return null;
      rest.unshift(basename(probe));
      probe = parent;
    }
    const physical = join(realpathSync(probe), ...rest).split(sep).join("/");
    if (/(?:^|\/)\.git\/hooks(?:\/|$)/u.test(physical)) return ".git/hooks/";
    if (/(?:^|\/)\.git\/agent-pipeline(?:\/|$)/u.test(physical)) return ".git/agent-pipeline/";
  } catch { /* fall through */ }
  return null;
}

/**
 * C48 (T5 security gap): block direct Edit/Write/NotebookEdit writes into `.git/hooks/` or
 * `.git/agent-pipeline/`. Only sanctioned hook installers and Pipeline writers may touch them.
 */
export function gitHooksOrControlPlaneWriteRefusal(targetPath, root) {
  const protectedDir = targetInsideGitProtectedDir(targetPath, root);
  if (protectedDir === null) return null;
  return verdict(
    2,
    "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): "
      + `${CONTROLPLANE_SHELL_WRITE_DENIAL_CODE}: direct file writes into ${protectedDir} are forbidden. `
      + "Only the plugin's sanctioned hook installers and control-plane writers may modify Git hooks or Pipeline control-plane state.\n"
      + "Use scratch/ for temporary files and the sanctioned Pipeline commands (e.g. refresh-mandatory-hooks.mjs) for hook management.\n",
  );
}

function controlPlaneArea(word, root) {
  if (typeof word !== "string" || word === "") return null;
  const direct = matchControlPlaneArea(word);
  if (direct !== null) return direct;
  if (word.startsWith("-")) return null;
  const plain = word.replace(/^[^=]*=(?=[./\\])/u, "").replace(/^\d?>{1,2}/u, "");
  if (plain === "") return null;
  try {
    let probe = resolve(root, plain);
    const rest = [];
    while (true) {
      try { lstatSync(probe); break; } catch { /* keep walking up */ }
      const parent = resolve(probe, "..");
      if (parent === probe) return null;
      rest.unshift(basename(probe));
      probe = parent;
    }
    return matchControlPlaneArea(join(realpathSync(probe), ...rest));
  } catch { return null; }
}
const namesControlPlane = (word, root) => controlPlaneArea(word, root) !== null;

// C32 (Codex greenfield report): `cp <control-plane file> scratch/x` only reads the control plane and was refused as a write. A copy reads it when the
// destination (the last operand) is not in it. Options that can write there or aim a later write at it keep the refusal: a target directory, a
// backup suffix, and hard or symbolic links (a link in scratch/ would let a later write change the control-plane file itself).
const COPY_WRITING_OPTION = /^-[A-Za-z]*[tSls]|^--(?:target-directory|link|symbolic-link|suffix)(?:=|$)/u;
function copyOnlyReadsControlPlane(parts, root) {
  const rest = parts.slice(1);
  const end = rest.indexOf("--");
  const before = end === -1 ? rest : rest.slice(0, end);
  if (before.some((word) => word.startsWith("-") && COPY_WRITING_OPTION.test(word))) return false;
  const operands = [...before.filter((word) => !word.startsWith("-")), ...(end === -1 ? [] : rest.slice(end + 1))];
  return operands.length >= 2 && !namesControlPlane(operands.at(-1), root);
}

// C68 D2 (R7): cut a command at `;`, `&`, `|` and newline only OUTSIDE quotes, so a quoted search pattern such as 'x|.git/agent-pipeline' stays one
// word of its read-only command. A backslash outside single quotes escapes the next character. An unbalanced quote runs to the end of the command.
function splitSegments(command) {
  const segments = [];
  let current = "";
  let quote = null;
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    if (quote === null && /[;&|\n]/u.test(char)) {
      segments.push(current);
      current = "";
      continue;
    }
    if (char === "\\" && quote !== "'" && index + 1 < command.length) {
      current += char + command[index + 1];
      index += 1;
      continue;
    }
    if (quote === null && (char === "'" || char === '"')) quote = char;
    else if (quote === char) quote = null;
    current += char;
  }
  segments.push(current);
  return segments;
}
const QUOTED_SPAN = /"(?:\\.|[^"\\])*"|'[^']*'/gu;

/** Returns { segment, area } for the first shell segment that would write the control-plane directory, else null. */
export function controlPlaneShellWriteHit(command, root) {
  if (typeof command !== "string") return null;
  for (const segment of splitSegments(command)) {
    const parts = words(segment);
    if (parts.length === 0) continue;
    let area = null;
    for (const word of parts) { area = controlPlaneArea(word, root); if (area !== null) break; }
    if (area === null) continue;
    const executable = basename(String(parts[0]).replaceAll("\\", "/")).toLowerCase().replace(/\.exe$/u, "");
    const sedInPlace = executable === "sed" && parts.some((word) => /^-[a-zA-Z]*i/u.test(word) || word.startsWith("--in-place"));
    const findMutates = executable === "find" && parts.some((word) => ["-delete", "-exec", "-execdir", "-ok", "-okdir", "-fprint", "-fprintf", "-fls"].includes(word));
    const readOnly = (READ_ONLY_COMMANDS.has(executable) || (executable === "sed" && !sedInPlace) || (executable === "find" && !findMutates)
      || (executable === "cp" && copyOnlyReadsControlPlane(parts, root)))
      && !REDIRECT.test(segment.replace(QUOTED_SPAN, '""').replace(DISCARD_REDIRECT, ""));
    if (!readOnly) return { segment: segment.trim().slice(0, 200), area };
  }
  return null;
}

export function controlPlaneShellWriteBlocked(hit) {
  const area = hit.area ?? (/\.git[\\/]+hooks/u.test(hit.segment) ? ".git/hooks/" : ".git/agent-pipeline/");
  return verdict(
    2,
    "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): "
      + `${CONTROLPLANE_SHELL_WRITE_DENIAL_CODE}: this command would change the protected Git/Pipeline directory ${area} (${hit.segment}). `
      + "Only the plugin's hooks and sanctioned scripts write there; a record or hook an agent could write would prove nothing.\n"
      + "Use scratch/ for notes and evidence, and the sanctioned Pipeline command for anything the pipeline records. Reading that directory stays admitted.\n",
  );
}

export function controlPlaneScriptBlocked(hit) {
  return verdict(
    2,
    "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): "
      + `${CONTROLPLANE_SCRIPT_DENIAL_CODE}: the script "${hit.script}" names the Pipeline control-plane directory (matched: ${hit.spelling}); `
      + "a script run through node is not allowed to read or write that state.\n"
      + "Use the sanctioned Pipeline commands for that state. A script that only READS evidence should take the path from a command-line argument instead of naming the directory itself.\n",
  );
}
