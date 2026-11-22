// SPDX-License-Identifier: SUL-1.0
// Guard module "execution-lane-credential-support" (layer 0), split out of execution-lane-credential.mjs; declarations moved verbatim (s2-guard-split-plan.md).

// SPDX-License-Identifier: SUL-1.0
// TR-S2-F-20261009 / TR-S2-F2b-20261009 -- pure execution-lane credential classifier (TR-S2, BK 2).
//
// Contract: toil-resolution note section 3.4 "TR-S2" (revision a3), Ruling 76(a), and the Critic-round
// rulings 90 (F1-F7, cwd, exemptScripts), 97 and 106 (secretPatterns apply to file operands only); the pins are
// lib/execution-lane-credential.test.mjs (header assumptions 1-15).
//
//   classifyExecutionLaneCredential({ command, tool, targets, readScript })
//     -> null                                   the command is admitted
//     -> { refused: true, code, lane, reason }  the command names a protected credential target
//
// Properties:
//   - PURE and SYNCHRONOUS: no file-system access and no process spawning. The only outside input is the
//     injected, bounded `readScript(path) -> string | null`.
//   - NEVER THROWS: every fault (a throwing reader, malformed targets, a bad input, a stack overflow)
//     becomes a refusal. A fault is never an admission (I7).
//   - EVERY EXECUTABLE: all argv tokens of every segment are matched, not a list of interpreters.
//   - NESTED CARRIERS are scanned again: node -e/-p, python -c, bash/sh/dash/zsh -c (incl. -lc),
//     wsl.exe argv, powershell/pwsh -Command/-c/-File, cmd /c /k. Nesting deeper than MAX_DEPTH refuses.
//     A wsl.exe argv pass-through re-uses tokens and does not count as a level; an inline string or a
//     script's content that is scanned again does. A wrapper (env, sudo, timeout, ...) is looked through by
//     seeking forward to the first token that names a known carrier or search tool (F5).
//   - SCRIPT OPERANDS: the classifier is given no repository root, so it cannot tell an in-root script
//     from any other. It reads the script operands of every carrier through `readScript`: the first operand
//     of a shell, python or PowerShell -File carrier; the first positional .ps1 of a PowerShell carrier (F4);
//     the -r/--require/--import/--loader/--experimental-loader values and EVERY positional of node unless
//     -e/-p supplies the source (F5). An unreadable operand (null, a non-string, or a throw) refuses
//     (Ruling 76(a): an unreadable script cannot be cleared). The path handed to the reader is the absolute
//     native spelling when the operand names one (so the /mnt/<drive>/ spelling of an in-root path becomes
//     <D>:/...), the cwd-resolved path after a `cd` moved the working directory, else the operand.
//   - EXEMPT SCRIPTS (F2): `targets.exemptScripts` is a closed list of repo-relative paths whose CONTENT is
//     not scanned. A listed path matches exactly and case-sensitively on the normalised repo-relative operand,
//     at the point the content would be read, and only while no `cd` has moved the working directory. The
//     command line itself is always scanned.
//   - PowerShell encoded commands refuse outright (F1): a separate first pass over EVERY argv token of the
//     carrier, after positionals and after -Command/-File too, refuses any token that prefix-matches
//     EncodedCommand (minimum -e, plus -ec; the -, / and -- prefixes; an optional :/= value). -ea is the
//     -ErrorAction alias and is NOT part of that pass; it keeps its own-flag handling.
//   - SECRET PATTERNS (F3): `targets.secretPatterns` ({ suffixes, prefixes }, a closed set of kinds) match
//     the case-insensitive basename of a token in a FILE-OPERAND position, bare or directory-qualified.
//     They never apply to a pattern argument of rg, grep, git grep or Select-String (the first positional
//     only while no -e/--regexp/-f/--file/-Pattern supplies the pattern; the -e/--regexp value always), and
//     never to a token a carrier hands to a nested scan (-c text, node -e source, PowerShell command text,
//     the wsl pass-through, the cmd /c tail): those are scanned again as commands of their own.
//   - BASH ESCAPES (F6): under a sh syntax the text is also scanned with `text.replace(/\\([\s\S]?)/g, "$1")`
//     applied outside single quotes; either reading refuses.
//   - PowerShell -Name:value (F7): the value after the first colon is checked like an operand.
//   - WORKING DIRECTORY: `targets.cwd` (absolute) resolves relative tokens for ROOT matching only; the exact
//     secret-basename rule always sees the token as written. A plain `cd <path>` segment updates the cwd
//     after that segment's own scan.
//
// Known residuals (unchanged by this slice; wiring and tranche decide): dynamic constructs (variables,
// command substitution, globs in a directory component), a protected target reached through a script run
// by direct path rather than through a carrier, a carrier hidden inside a string argument of a
// non-carrier executable (path scanning still sees every path-like piece of such a string), scripts
// written in a language whose content is only path-scanned (node and python sources do not recurse into
// further carriers), and every cd form other than a plain `cd <path>` segment (cd -, subshell scoping).

export const LANE = "execution-lane-credential";

export const MAX_DEPTH = 3;

export const MAX_TEXT = 4 * 1024 * 1024;

export const KIND_CODES = Object.freeze({
  keyDirs: "ELC-KEY-DIRECTORY",
  credentialRoots: "ELC-CREDENTIAL-ROOT",
  machinePlaneRoots: "ELC-MACHINE-PLANE",
  secretBasenames: "ELC-SECRET-BASENAME",
});

export class Refusal extends Error {
  constructor(code, reason) {
    super(reason);
    this.code = code;
    this.reason = reason;
  }
}

export const refuse = (code, reason) => new Refusal(code, reason);

// --- path normalisation ----------------------------------------------------------------------------

function resolveSegments(path) {
  const kept = [];
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") kept.pop();
    else kept.push(segment);
  }
  return kept.join("/");
}

// /mnt/<d>/..., /cygdrive/<d>/... and the MSYS /<d>/... spelling all name <D>:/...
function mapMountedPosix(posix) {
  const match = /^\/(?:(?:mnt|cygdrive)\/)?([A-Za-z])(?:\/(.*))?$/.exec(posix);
  return match ? `${match[1].toUpperCase()}:/${match[2] ?? ""}` : posix;
}

// Input uses forward slashes only. Returns every absolute interpretation (possibly none).
export function absoluteForms(slashed) {
  let text = slashed;
  const device = /^\/\/[?.]\/(.*)$/.exec(text);
  if (device) {
    text = device[1];
    const unc = /^UNC\/(.*)$/i.exec(text);
    if (unc) text = `//${unc[1]}`;
  }
  text = text.replace(/^\/([A-Za-z]:\/)/, "$1");
  const drive = /^([A-Za-z]):\/(.*)$/.exec(text);
  if (drive) return [`${drive[1].toUpperCase()}:/${resolveSegments(drive[2])}`];
  const wslUnc = /^\/\/(?:wsl\$|wsl\.localhost)\/[^/]+(?:\/(.*))?$/i.exec(text);
  if (wslUnc) return [mapMountedPosix(`/${resolveSegments(wslUnc[1] ?? "")}`)];
  const forms = [];
  if (text.startsWith("//")) forms.push(`//${resolveSegments(text)}`);
  if (text.startsWith("/")) forms.push(mapMountedPosix(`/${resolveSegments(text)}`));
  return forms;
}

export function isInside(candidate, root) {
  if (candidate === root) return true;
  return candidate.startsWith(root.endsWith("/") ? root : `${root}/`);
}

// A repo-relative spelling for the exemptScripts rule: backslashes are separators, "." and empty segments
// drop, ".." pops; anything absolute, home-relative, variable-bearing or escaping the root is null.
export function normaliseRepoRelative(operand) {
  if (typeof operand !== "string" || operand === "" || /[$%]/.test(operand) || operand.startsWith("~")) return null;
  const slashed = operand.replace(/\\/g, "/");
  if (slashed.startsWith("/") || /^[A-Za-z]:/.test(slashed)) return null;
  const kept = [];
  for (const segment of slashed.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (kept.length === 0) return null;
      kept.pop();
    } else {
      kept.push(segment);
    }
  }
  return kept.join("/");
}

// --- targets ---------------------------------------------------------------------------------------

function stringList(value, label) {
  if (!Array.isArray(value)) throw refuse("ELC-TARGETS-INVALID", `${label} is not an array`);
  const list = [];
  for (const entry of value) {
    if (entry === null || entry === undefined || entry === "") continue;
    if (typeof entry !== "string") throw refuse("ELC-TARGETS-INVALID", `${label} holds a non-string`);
    list.push(entry);
  }
  return list;
}

export function buildEnvironment(targets) {
  if (targets === null || typeof targets !== "object" || Array.isArray(targets)) {
    throw refuse("ELC-TARGETS-INVALID", "targets is missing or not an object");
  }
  const roots = [];
  for (const kind of ["keyDirs", "credentialRoots", "machinePlaneRoots"]) {
    const list = targets[kind];
    if (!Array.isArray(list)) throw refuse("ELC-TARGETS-INVALID", `targets.${kind} is not an array`);
    for (const entry of list) {
      if (entry === null || entry === undefined || entry === "") continue;
      if (typeof entry !== "string") throw refuse("ELC-TARGETS-INVALID", `targets.${kind} holds a non-string`);
      const forms = absoluteForms(entry.replace(/\\/g, "/"));
      if (forms.length === 0) throw refuse("ELC-TARGETS-INVALID", `targets.${kind} holds a non-absolute path`);
      roots.push({ kind, forms: forms.map((form) => form.toLowerCase()) });
    }
  }
  if (!Array.isArray(targets.secretBasenames)) {
    throw refuse("ELC-TARGETS-INVALID", "targets.secretBasenames is not an array");
  }
  const secrets = new Set();
  for (const entry of targets.secretBasenames) {
    if (entry === null || entry === undefined || entry === "") continue;
    if (typeof entry !== "string") throw refuse("ELC-TARGETS-INVALID", "targets.secretBasenames holds a non-string");
    secrets.add(entry.toLowerCase());
  }
  const homes = targets.homes;
  if (homes === null || typeof homes !== "object" || Array.isArray(homes)) {
    throw refuse("ELC-TARGETS-INVALID", "targets.homes is missing or not an object");
  }
  const homeOf = (value, label) => {
    if (value === null || value === undefined || value === "") return null;
    if (typeof value !== "string") throw refuse("ELC-TARGETS-INVALID", `targets.homes.${label} is not a string`);
    const forms = absoluteForms(value.replace(/\\/g, "/"));
    if (forms.length === 0) throw refuse("ELC-TARGETS-INVALID", `targets.homes.${label} is not absolute`);
    return forms[forms.length - 1].replace(/\/+$/, "");
  };

  // F3: a closed { suffixes, prefixes } set. Absent means none; anything present must be exactly that shape.
  let patterns = null;
  if (targets.secretPatterns !== undefined) {
    const given = targets.secretPatterns;
    if (given === null || typeof given !== "object" || Array.isArray(given)) {
      throw refuse("ELC-TARGETS-INVALID", "targets.secretPatterns is not an object");
    }
    if (Object.keys(given).some((key) => key !== "suffixes" && key !== "prefixes")) {
      throw refuse("ELC-TARGETS-INVALID", "targets.secretPatterns holds an unknown key");
    }
    patterns = {
      suffixes: stringList(given.suffixes, "targets.secretPatterns.suffixes").map((entry) => entry.toLowerCase()),
      prefixes: stringList(given.prefixes, "targets.secretPatterns.prefixes").map((entry) => entry.toLowerCase()),
    };
  }

  // F2: a closed list of repo-relative paths whose content is not scanned.
  const exempt = new Set();
  if (targets.exemptScripts !== undefined) {
    for (const entry of stringList(targets.exemptScripts, "targets.exemptScripts")) {
      const relative = normaliseRepoRelative(entry);
      if (relative === null || relative === "") {
        throw refuse("ELC-TARGETS-INVALID", "targets.exemptScripts holds a path that is not repo-relative");
      }
      exempt.add(relative);
    }
  }

  // cwd: an absolute path, supplied as an input so the module stays pure.
  let cwd = null;
  if (targets.cwd !== undefined) {
    if (typeof targets.cwd !== "string") throw refuse("ELC-TARGETS-INVALID", "targets.cwd is not a string");
    const forms = absoluteForms(targets.cwd.replace(/\\/g, "/"));
    if (forms.length === 0) throw refuse("ELC-TARGETS-INVALID", "targets.cwd is not an absolute path");
    cwd = forms[0];
  }

  return {
    roots,
    secrets,
    patterns,
    exempt,
    cwd,
    homeNative: homeOf(homes.native, "native"),
    homeWsl: homeOf(homes.wsl, "wsl"),
  };
}
