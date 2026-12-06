// SPDX-License-Identifier: SUL-1.0

/**
 * Native Windows private-state assurance.
 *
 * Node exposes POSIX-looking mode bits on Windows but cannot attest a DACL.
 * This narrow adapter therefore uses only fixed system PowerShell locations;
 * it never resolves a shell through PATH, user configuration, or a wrapper.
 */
import { spawnSync } from "node:child_process";
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { isSuccessfulSpawn } from "./successful-spawn.mjs";
import { captureIdentities, lookup, purge, record } from "./verdict-receipt.mjs";

// C71 V / C71 DA (ADR-0127 Decision 3, design 5.3): receipt-backed DACL observations of objects inside `<.git>/agent-pipeline`, bound to path, file id
// and ctime, reused for at most four hours. ON because of a measurement: the PO ran scripts/receipt-ctime-bench.mjs on native Windows on 2026-11-29
// (Node 26, elevated shell): 10 measured, 0 UNCHANGED, 0 NOT-RUN. For a file and for a directory each, an ACL grant (Everyone, read) MOVED ctimeNs,
// an ACL removal (Everyone) MOVED it, an owner change (Administrators) MOVED it, an inherited ACE added at the parent MOVED it and an inherited ACE
// removed at the parent MOVED it. Premise of the fail-closed argument: every ACL, owner or inherited-ACE change moves the bound ctime, so an entry
// recorded before such a change is a miss in EVERY process, whichever one made the change (see hardenWindowsPrivateDirectory). No option,
// environment variable or caller can change this; the call sites below pass this constant literally.
export const DACL_RECEIPT_ENABLED = true;

/** A reusable, still-matching DACL observation of `path` from the receipt, or null (always null unless `enabled === true`). */
export function receiptObservation(path, enabled, now = Date.now()) {
  const treeRoot = enabled === true ? privateTreeRoot(path) : null;
  const hit = treeRoot === null ? null : lookup("dacl", [path], undefined, { treeRoot, now });
  return hit === null ? null : structuredClone(hit.result.observation);
}

/** Record a SECURE observation, with the identity `before` captured before the native read. Insecure or unusable observations are never recorded. */
export function rememberSecureObservation(path, before, observation, enabled, now = Date.now()) {
  const treeRoot = enabled === true && Array.isArray(before) ? privateTreeRoot(path) : null;
  if (treeRoot === null || /[\\/]verdict-receipt(?:[\\/]|$)/u.test(path) || evaluateWindowsPrivateState(observation).status !== "secure") return false;
  return record("dacl", [path], before, { treeRoot, result: { status: "secure", observation }, now });
}

export const WINDOWS_POWERSHELL_PATHS = Object.freeze([
  "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
  "D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
]);
export const WINDOWS_POWERSHELL_TIMEOUT_MS = 20_000;

function unavailable(reason) { return { status: "unavailable", reason }; }
function insecure(reason) { return { status: "insecure", reason }; }
function normalized(value) { return typeof value === "string" ? value.trim().toLocaleLowerCase("en-US") : ""; }
function fixedPowerShell(lstat = lstatSync, paths = WINDOWS_POWERSHELL_PATHS) {
  for (const path of paths) {
    try {
      const info = lstat(path);
      if (info.isFile() && !info.isSymbolicLink()) return path;
    } catch { /* try the next fixed system location */ }
  }
  return null;
}

function parseObservation(stdout) {
  try {
    const value = JSON.parse(String(stdout).trim());
    if (!value || typeof value !== "object" || Array.isArray(value)
      || typeof value.currentOwner !== "string" || typeof value.owner !== "string"
      || typeof value.reparsePoint !== "boolean" || !Array.isArray(value.principals)
      || value.principals.some((entry) => typeof entry !== "string" || entry.length === 0)) return null;
    // Optional per-ACE inherited flags, parallel to `principals`. A present but malformed flag list is malformed; an
    // absent one (an old observation) is read as "not inherited" by every consumer.
    if (Object.hasOwn(value, "inheritedFlags")
      && (!Array.isArray(value.inheritedFlags) || value.inheritedFlags.length !== value.principals.length
        || value.inheritedFlags.some((flag) => typeof flag !== "boolean"))) return null;
    if (Object.hasOwn(value, "isElevated") && typeof value.isElevated !== "boolean") return null;
    if (Object.hasOwn(value, "ownerIsElevatedAdminBuiltin") && typeof value.ownerIsElevatedAdminBuiltin !== "boolean") return null;
    return value;
  } catch { return null; }
}

function inheritedAt(observation, index) {
  return Array.isArray(observation.inheritedFlags) && observation.inheritedFlags[index] === true;
}

function isOwnerAdmitted(observation, current, owner) {
  return owner === current || (observation.isElevated === true && observation.ownerIsElevatedAdminBuiltin === true);
}

/**
 * Policy for a file that sits below a private-state root already judged secure: the file's DACL is not given a verdict
 * of its own, because every ACE it inherited came from that root. Only an explicit (non-inherited) foreign ACE on the file
 * itself makes it insecure; owner, reparse-point and emptiness checks are the strict ones. An observation without
 * inherited flags counts every ACE as explicit (fail closed).
 */
export function evaluateWindowsPrivateFileUnderRoot(observation, rootVerdict) {
  if (!rootVerdict || rootVerdict.status === "unavailable" || rootVerdict.status === undefined) {
    return unavailable(rootVerdict?.reason ?? "private-state root verdict is unavailable");
  }
  if (rootVerdict.status !== "secure") {
    return { status: "insecure", reason: rootVerdict.reason, rootPath: rootVerdict.rootPath };
  }
  if (!observation || typeof observation !== "object") return unavailable("DACL observation is unavailable");
  const current = normalized(observation.currentOwner);
  const owner = normalized(observation.owner);
  if (!current || !owner) return unavailable("Windows owner observation is incomplete");
  if (observation.reparsePoint !== false) return insecure("private path is a reparse point or its state is unknown");
  if (!isOwnerAdmitted(observation, current, owner)) return insecure("private path owner is not the concrete current principal");
  if (!Array.isArray(observation.principals) || observation.principals.length === 0) return insecure("private path DACL is empty or unavailable");
  if (Object.hasOwn(observation, "inheritedFlags")
    && (!Array.isArray(observation.inheritedFlags) || observation.inheritedFlags.length !== observation.principals.length
      || observation.inheritedFlags.some((flag) => typeof flag !== "boolean"))) return unavailable("DACL inherited flags are malformed");
  for (let index = 0; index < observation.principals.length; index += 1) {
    if (!inheritedAt(observation, index) && normalized(observation.principals[index]) !== current) {
      return insecure("private path carries an explicit DACL entry for a non-owner principal");
    }
  }
  return { status: "secure", reason: "Windows owner, explicit DACL, and reparse-point checks are private; rights are inherited from a secure private-state root", rootPath: rootVerdict.rootPath };
}

/** Pure DACL policy: only the concrete current principal may hold an ACE. */
export function evaluateWindowsPrivateState(observation) {
  if (!observation || typeof observation !== "object") return unavailable("DACL observation is unavailable");
  const current = normalized(observation.currentOwner);
  const owner = normalized(observation.owner);
  if (!current || !owner) return unavailable("Windows owner observation is incomplete");
  if (observation.reparsePoint !== false) return insecure("private path is a reparse point or its state is unknown");
  if (!isOwnerAdmitted(observation, current, owner)) return insecure("private path owner is not the concrete current principal");
  if (!Array.isArray(observation.principals) || observation.principals.length === 0) return insecure("private path DACL is empty or unavailable");
  if (observation.principals.map(normalized).some((principal) => principal !== current)) {
    return insecure("private path DACL grants a non-owner principal");
  }
  return { status: "secure", reason: "Windows owner, DACL, and reparse-point checks are private" };
}

const OBSERVE_SCRIPT = [
  "$ErrorActionPreference='Stop'",
  "$p=$env:PIPELINE_PRIVATE_STATE_PATH",
  "$i=Get-Item -LiteralPath $p -Force",
  "$a=Get-Acl -LiteralPath $p",
  "$id=[System.Security.Principal.WindowsIdentity]::GetCurrent()",
  "$me=$id.Name",
  "$elevated=[bool]([Security.Principal.WindowsPrincipal]::new($id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator))",
  "$ownerBuiltin=($a.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -eq 'S-1-5-32-544')",
  "$principals=@($a.Access | ForEach-Object { $_.IdentityReference.Value })",
  "$inherited=@($a.Access | ForEach-Object { [bool]$_.IsInherited })",
  "[pscustomobject]@{currentOwner=$me;owner=$a.Owner;reparsePoint=[bool]($i.Attributes -band [IO.FileAttributes]::ReparsePoint);principals=$principals;inheritedFlags=$inherited;isElevated=$elevated;ownerIsElevatedAdminBuiltin=[bool]$ownerBuiltin}|ConvertTo-Json -Compress",
].join(";");

// Fixed marker the hardener script writes to stderr when it fails. Only an exception TYPE name follows it, so a reason
// built from it can never carry a path or a localized message.
const CHILD_ERROR_TYPE_MARKER = "PIPELINE-ERROR-TYPE:";

// The DACL is persisted through the .NET security API restricted to the Access and Owner sections, not through the
// Set-Acl cmdlet: once a directory's DACL is protected, Set-Acl fails with PrivilegeNotHeldException
// (SeSecurityPrivilege) even for an unmodified ACL object or one holding only those two sections, so a second
// hardening of the same directory was refused (WIN-HARDEN-F, Ruling 148). Directory.SetAccessControl stayed
// repeatable for an ordinary token in the mechanism probe. The batch observer below reads the same two sections.
// C71b: the private DACL is BUILT, never edited. Editing the read DACL (SetAccessRuleProtection, ResetAccessRule on the
// object GetAccessControl returned) throws InvalidOperationException ("not in canonical form") whenever the directory
// inherited a non-canonical DACL, which a real Windows greenfield hit under an ordinary drive folder (inherited and
// explicit entries out of order). A fresh DirectorySecurity holds exactly one explicit ACE (the current user, full
// control, inherited by children) with inheritance cut, and persists only the sections it changed: the DACL, plus the
// owner when it is not already the current user. Only the Owner section is read, so a non-canonical DACL is never parsed.
const HARDEN_DIRECTORY_SCRIPT = [
  "$ErrorActionPreference='Stop'",
  "$p=$env:PIPELINE_PRIVATE_STATE_PATH",
  "try{" + [
    "$me=[System.Security.Principal.WindowsIdentity]::GetCurrent().User",
    "$ownerSid=[System.IO.Directory]::GetAccessControl($p,[System.Security.AccessControl.AccessControlSections]::Owner).GetOwner([System.Security.Principal.SecurityIdentifier]).Value",
    "$a=[System.Security.AccessControl.DirectorySecurity]::new()",
    "$a.SetAccessRuleProtection($true,$false)",
    "if($ownerSid -ne $me.Value){$a.SetOwner($me)}",
    "$a.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($me,[System.Security.AccessControl.FileSystemRights]::FullControl,[System.Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit',[System.Security.AccessControl.PropagationFlags]::None,[System.Security.AccessControl.AccessControlType]::Allow))",
    "[System.IO.Directory]::SetAccessControl($p,$a)",
  ].join(";") + "}catch{$e=$_.Exception;while($e.InnerException){$e=$e.InnerException};[Console]::Error.WriteLine('" + CHILD_ERROR_TYPE_MARKER + "'+$e.GetType().Name);exit 1}",
].join(";");

// C72 W2-AW (C59): the same BUILT private DACL for one FILE (the state file project/pipeline-state.json lives in a tracked folder it cannot rely on):
// a fresh FileSecurity with inheritance cut and one explicit current-user entry, persisted through File.SetAccessControl.
export const HARDEN_FILE_SCRIPT = HARDEN_DIRECTORY_SCRIPT
  .replaceAll("[System.IO.Directory]", "[System.IO.File]")
  .replace("DirectorySecurity", "FileSecurity")
  .replace("[System.Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'", "[System.Security.AccessControl.InheritanceFlags]::None");

const OBSERVE_BATCH_SCRIPT = [
  "$ErrorActionPreference='Stop'",
  "$utf8=[Text.UTF8Encoding]::new($false);[Console]::OutputEncoding=$utf8;$OutputEncoding=$utf8",
  "$payload=[Console]::In.ReadToEnd().Trim()",
  "$json=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload))",
  "$paths=ConvertFrom-Json -InputObject $json",
  "$rows=[System.Collections.Generic.List[object]]::new()",
  // One process observes every path with the .NET security API: the exact owner / DACL / reparse facts the per-path
  // cmdlets reported (same row shape, same policy evaluator), without the per-path cmdlet and provider overhead that
  // made 64 paths cost seconds. SIDs are translated once per distinct SID; an untranslatable SID keeps its raw value,
  // which can never equal the current principal, so it fails closed as a foreign ACE.
  "$id=[System.Security.Principal.WindowsIdentity]::GetCurrent()",
  "$me=$id.Name",
  "$elevated=[bool]([Security.Principal.WindowsPrincipal]::new($id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator))",
  "$names=@{}",
  "function N($s){$v=$s.Value;if(-not $names.ContainsKey($v)){try{$names[$v]=$s.Translate([System.Security.Principal.NTAccount]).Value}catch{$names[$v]=$v}};return $names[$v]}",
  "$sections=[System.Security.AccessControl.AccessControlSections]'Access,Owner'",
  "$sidType=[System.Security.Principal.SecurityIdentifier]",
  "foreach($p in @($paths)){try{$at=[IO.File]::GetAttributes($p);$sec=if($at -band [IO.FileAttributes]::Directory){[IO.Directory]::GetAccessControl($p,$sections)}else{[IO.File]::GetAccessControl($p,$sections)};$rules=@($sec.GetAccessRules($true,$true,$sidType));$principals=@(foreach($r in $rules){N $r.IdentityReference});$inherited=@(foreach($r in $rules){[bool]$r.IsInherited});$ownerSid=$sec.GetOwner($sidType);$rows.Add([pscustomobject]@{path=[string]$p;currentOwner=$me;owner=(N $ownerSid);reparsePoint=[bool]($at -band [IO.FileAttributes]::ReparsePoint);principals=$principals;inheritedFlags=$inherited;isElevated=$elevated;ownerIsElevatedAdminBuiltin=[bool]($ownerSid.Value -eq 'S-1-5-32-544')})}catch{$rows.Add([pscustomobject]@{path=[string]$p;error=$true})}}",
  "ConvertTo-Json -InputObject @($rows.ToArray()) -Compress -Depth 5",
].join(";");

/**
 * Strip `PSModulePath` (any casing -- Windows env vars are case-insensitive,
 * plain JS objects are not) from a copy of `environment` so the spawned fixed
 * legacy `powershell.exe` computes its own untouched default module path
 * instead of inheriting whatever the calling process's own shell ancestry
 * set it to. A calling process descended from PowerShell 7 (pwsh) prefixes
 * PS7-specific module directories; the legacy engine's module autoloader can
 * then find an incompatible `Microsoft.PowerShell.Security` there first and
 * fail to load it, making `Get-Acl`/`Set-Acl` unavailable -- a false
 * negative in observation, not a real DACL/security finding.
 */
export function sanitizeChildEnvironment(environment) {
  const sanitized = { ...environment };
  for (const key of Object.keys(sanitized)) {
    if (key.toLocaleLowerCase("en-US") === "psmodulepath") delete sanitized[key];
  }
  return sanitized;
}

/**
 * Build the `reason` for a child that did not complete: the operation, the child's exit status, the spawn error code
 * or signal when there is one and, when the hardener script caught an exception, its TYPE name. Every part is a
 * number, a closed token or an identifier-shaped name, so the reason can never carry a path or a localized message.
 */
function childFailureReason(operation, result) {
  const parts = nativeFailureCodeParts(result);
  return `native Windows DACL ${operation} failed${parts.length > 0 ? ` (${parts.join(", ")})` : ""}`;
}
function nativeFailureCodeParts(result) {
  const parts = [];
  if (Number.isInteger(result?.status)) parts.push(`exit ${result.status}`);
  const code = result?.error?.code;
  if (typeof code === "string" && /^[A-Z0-9_]{1,32}$/u.test(code)) parts.push(code);
  const signal = result?.signal;
  if (typeof signal === "string" && /^SIG[A-Z0-9]{1,16}$/u.test(signal)) parts.push(signal);
  const typed = new RegExp(`^${CHILD_ERROR_TYPE_MARKER}([A-Za-z0-9_]{1,64})\\r?$`, "mu").exec(String(result?.stderr ?? ""));
  if (typed) parts.push(typed[1]);
  return parts;
}
/** Bounded error code of a failed native child (exit status, spawn error code, signal, thrown type name): numbers and closed tokens only, never a path or message. */
export function nativeFailureCode(result) { const parts = nativeFailureCodeParts(result); return parts.length > 0 ? parts.join(", ").slice(0, 96) : "unknown"; }

// Opt-in authority trace: the call site is file:line of the two nearest callers outside the native modules -- no path, no input.
const NATIVE_SITE_SKIP = /windows-owned-authority-backend\.mjs|windows-private-state\.mjs|windows-authority-readiness\.mjs/u;
export function nativeCallSites() {
  const limit = Error.stackTraceLimit; Error.stackTraceLimit = 40;
  let stack = "";
  try { stack = String(new Error().stack ?? ""); } finally { Error.stackTraceLimit = limit; }
  const sites = [];
  for (const line of stack.split("\n").slice(1)) {
    const match = /([A-Za-z0-9_.-]+\.(?:mjs|js|cjs)):(\d+):\d+\)?\s*$/u.exec(line);
    if (match === null || NATIVE_SITE_SKIP.test(line)) continue;
    sites.push(`${match[1]}:${match[2]}`); if (sites.length === 2) break;
  }
  return sites.join("<");
}
const NATIVE_FAILURE_LIMIT = 20;
const nativeFailures = [];
/** Remember why one native observation failed (diagnostics only; kept only while the opt-in trace writer exists, at most 20). */
export function recordNativeFailure(operation, code) {
  if (typeof globalThis[Symbol.for("pipeline.authority-trace-progress")] !== "function") return;
  if (nativeFailures.length >= NATIVE_FAILURE_LIMIT) return;
  nativeFailures.push({ operation: String(operation).replace(/[^A-Za-z0-9_.:-]/gu, "?").slice(0, 64), site: nativeCallSites(), code: String(code).slice(0, 96) });
}
export function nativeFailureList() { return nativeFailures.map((entry) => ({ ...entry })); }

// Opt-in authority trace (diagnostics only): plain module-level counters of every native PowerShell spawn made here.
const nativeObservationCounters = { count: 0, ms: 0, maxMs: 0, failed: 0 };
export function nativeObservationStats() { return { ...nativeObservationCounters, failures: nativeFailureList() }; }
function recordNativeObservation(startedAt, succeeded) {
  const elapsed = Date.now() - startedAt;
  nativeObservationCounters.count += 1;
  nativeObservationCounters.ms += elapsed;
  if (elapsed > nativeObservationCounters.maxMs) nativeObservationCounters.maxMs = elapsed;
  if (!succeeded) nativeObservationCounters.failed += 1;
}

function invoke(path, script, options = {}, operation = "observation") {
  const { run = spawnSync, environment = process.env, lstat = lstatSync, retryOnTimeout = true } = options ?? {};
  const executable = fixedPowerShell(lstat);
  if (executable === null) return unavailable("fixed Windows PowerShell is unavailable");
  const args = ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script];
  const spawnOptions = {
    encoding: "utf8",
    timeout: WINDOWS_POWERSHELL_TIMEOUT_MS,
    shell: false,
    windowsHide: true,
    env: { ...sanitizeChildEnvironment(environment), PIPELINE_PRIVATE_STATE_PATH: path },
  };
  let startedAt = Date.now();
  let result = run(executable, args, spawnOptions);
  recordNativeObservation(startedAt, isSuccessfulSpawn(result));
  if (!isSuccessfulSpawn(result) && result?.error?.code === "ETIMEDOUT" && retryOnTimeout !== false) {
    recordNativeFailure(operation, nativeFailureCode(result));
    startedAt = Date.now();
    result = run(executable, args, spawnOptions);
    recordNativeObservation(startedAt, isSuccessfulSpawn(result));
  }
  if (!isSuccessfulSpawn(result)) {
    recordNativeFailure(operation, nativeFailureCode(result));
    return unavailable(childFailureReason(operation, result));
  }
  return result;
}

/**
 * Observe the raw native owner/DACL/reparse facts for one physical Windows path,
 * without applying policy. Returns `{ status: null, observation }` on a successful
 * native read, or `{ status: "unavailable"|..., observation: null }` otherwise --
 * lets a caller that needs the raw facts (e.g. a different policy evaluator) reuse
 * the one fixed native probe instead of re-implementing it.
 */
export function observeWindowsPrivatePath(path, options = {}) {
  if (typeof path !== "string" || path.length === 0) return { ...unavailable("private path is unavailable"), observation: null };
  // Process-local memo of SUCCESSFUL native observations only. Test seams (injected run/environment) bypass it. So does `fresh: true`, for a
  // caller that judges a path RIGHT NOW (a guard's security decision): the memo key is the object identity, so it cannot see an in-process DACL
  // change of an object it already observed as private. A fresh observation also drops the stale entry so later memoized readers agree with it.
  const fresh = options.fresh === true;
  const memoable = options.run === undefined && options.environment === undefined && options.lstat === undefined && !fresh;
  if (fresh) OBSERVATION_MEMO.delete(path);
  const identity = memoable ? lstatIdentity(path) : null;
  if (identity !== null) {
    const hit = OBSERVATION_MEMO.get(path);
    if (hit && hit.identity === identity) return { status: null, reason: null, observation: structuredClone(hit.observation) };
    if (hit) OBSERVATION_MEMO.delete(path);
    const receipted = receiptObservation(path, DACL_RECEIPT_ENABLED);
    if (receipted !== null) { memoStore(path, identity, receipted); return { status: null, reason: null, observation: receipted }; }
    const root = privateTreeRoot(path);
    if (root !== null) {
      const prefetched = prefetchPrivateTree(path, identity, root);
      if (prefetched !== null) return { status: null, reason: null, observation: prefetched };
    }
  }
  const before = memoable && DACL_RECEIPT_ENABLED ? captureIdentities([path]) : null;
  const result = invoke(path, OBSERVE_SCRIPT, options);
  if (result?.status) return { ...result, observation: null };
  const observation = parseObservation(result.stdout);
  if (observation === null) return { ...unavailable("native Windows DACL output is malformed"), observation: null };
  // Store only when the object identity did not move while the native read ran.
  if (identity !== null && lstatIdentity(path) === identity) { memoStore(path, identity, observation); rememberSecureObservation(path, before, observation, DACL_RECEIPT_ENABLED); }
  return { status: null, reason: null, observation };
}

const OBSERVATION_MEMO = new Map();
const OBSERVATION_MEMO_LIMIT = 1024;
const PREFETCH_MAX_DEPTH = 3;
const PREFETCH_MAX_PATHS = 128;
// A tree wider than the first window (PREFETCH_MAX_PATHS entries, PREFETCH_MAX_DEPTH levels) is observed ONCE per
// process in a wider pass, in bounded native chunks, instead of one native start per object outside the window.
const PREFETCH_WIDE_DEPTH = 6;
const PREFETCH_WIDE_PATHS = 512;
const PREFETCH_CHUNK_PATHS = 256;
const PREFETCH_TREE_LIMIT = 64;
// Per private-tree root: the root's identity when the record was made, whether the first window left entries out, and
// whether the wide pass already ran. Dropped when the root's identity changes and around this module's own DACL write.
const PREFETCH_TREES = new Map();

function memoStore(path, identity, observation) {
  if (OBSERVATION_MEMO.size >= OBSERVATION_MEMO_LIMIT && !OBSERVATION_MEMO.has(path)) OBSERVATION_MEMO.delete(OBSERVATION_MEMO.keys().next().value);
  OBSERVATION_MEMO.set(path, { identity, observation: structuredClone(observation) });
}

// The memo key is the stable object identity (exact path, dev, ino, object type), re-validated by a fresh lstat on
// every lookup. An object whose observed DACL and owner pass the private-state policy cannot have its DACL or owner
// changed by a foreign principal, and a replaced object (new ino) or a type change yields another key and therefore a
// fresh native observation. Size and timestamps are deliberately not part of it: writing an entry into a directory
// moves its mtime/ctime without touching its DACL.
function lstatIdentity(path) {
  try {
    const s = lstatSync(path, { bigint: true });
    if (s.ino === 0n) return null;
    const type = s.isSymbolicLink() ? "link" : s.isDirectory() ? "dir" : s.isFile() ? "file" : "other";
    return `${s.dev}:${s.ino}:${type}`;
  } catch {
    return null;
  }
}

/** The `<...>/.git/agent-pipeline` directory that contains `path` (or is `path`), else null. */
function privateTreeRoot(path) {
  const match = /^(.*?[\\/]\.git[\\/]agent-pipeline)(?:[\\/]|$)/iu.exec(path);
  return match === null ? null : match[1];
}

/**
 * Existing entries of the tree, breadth-first, never following symbolic links or reparse points. `truncated` tells
 * whether the walk stopped at the count or depth bound with entries left, i.e. whether the tree is wider than the window.
 */
function privateTreeEntries(root, limit, maxDepth = PREFETCH_MAX_DEPTH) {
  const found = [];
  let level = [root];
  let depth = 0;
  for (; depth < maxDepth && level.length > 0 && found.length < limit; depth += 1) {
    const next = [];
    for (const directory of level) {
      let entries;
      try { entries = readdirSync(directory, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        if (found.length >= limit) break;
        if (entry.isSymbolicLink()) continue;
        const child = join(directory, entry.name);
        found.push(child);
        if (entry.isDirectory()) next.push(child);
      }
    }
    level = next;
  }
  return { found, truncated: found.length >= limit || level.length > 0 };
}

export function batchRowShapeOk(row, path) {
  const keys = ["currentOwner", "owner", "path", "principals", "reparsePoint"];
  if (!row || typeof row !== "object" || Array.isArray(row) || row.path !== path || row.error === true) return false;
  if (Object.hasOwn(row, "isElevated") && typeof row.isElevated !== "boolean") return false;
  if (Object.hasOwn(row, "ownerIsElevatedAdminBuiltin") && typeof row.ownerIsElevatedAdminBuiltin !== "boolean") return false;
  const optional = (Object.hasOwn(row, "inheritedFlags") ? 1 : 0)
    + (Object.hasOwn(row, "isElevated") ? 1 : 0)
    + (Object.hasOwn(row, "ownerIsElevatedAdminBuiltin") ? 1 : 0);
  return Object.keys(row).length === keys.length + optional && !keys.some((key) => !Object.hasOwn(row, key));
}

function batchRowObservation(row, path) {
  if (!row || typeof row !== "object" || !batchRowShapeOk(row, path)) return null;
  const { path: _path, ...facts } = row;
  return parseObservation(JSON.stringify(facts));
}

/**
 * On a memo miss inside `<.git>/agent-pipeline`, observe the missed path plus the existing, not yet memoized entries
 * of that tree in ONE native batch call and memoize every well-formed row under its own identity. Returns the missed
 * path's observation, or null when the batch failed or that row was unusable (the caller then runs the single-path route).
 */
function prefetchPrivateTree(path, identity, root) {
  // The first miss of a root observes the first window. When that window left entries out of an unchanged root, the
  // NEXT miss of the same root observes the rest of the tree once (a wider pass in bounded chunks) instead of paying
  // one native start per object outside the window. The record is dropped as soon as the root's identity changes.
  const rootIdentity = lstatIdentity(root);
  let record = PREFETCH_TREES.get(root);
  if (record === undefined || record.identity !== rootIdentity) {
    if (PREFETCH_TREES.size >= PREFETCH_TREE_LIMIT) PREFETCH_TREES.delete(PREFETCH_TREES.keys().next().value);
    record = { identity: rootIdentity, truncated: false, widened: false };
    PREFETCH_TREES.set(root, record);
  }
  const wide = record.truncated && !record.widened;
  const cap = wide ? PREFETCH_WIDE_PATHS : PREFETCH_MAX_PATHS;
  const walk = privateTreeEntries(root, cap, wide ? PREFETCH_WIDE_DEPTH : PREFETCH_MAX_DEPTH);
  if (wide) record.widened = true; else record.truncated = walk.truncated;
  const identities = new Map([[path, identity]]);
  for (const candidate of [root, ...walk.found]) {
    if (identities.size >= cap) break;
    if (identities.has(candidate)) continue;
    const candidateIdentity = lstatIdentity(candidate);
    if (candidateIdentity === null) continue;
    const hit = OBSERVATION_MEMO.get(candidate);
    if (hit && hit.identity === candidateIdentity) continue;
    identities.set(candidate, candidateIdentity);
  }
  const paths = [...identities.keys()];
  const executable = fixedPowerShell();
  if (executable === null) return null;
  const before = new Map(DACL_RECEIPT_ENABLED ? paths.map((candidate) => [candidate, captureIdentities([candidate])]) : []);
  let missed = null;
  for (let offset = 0; offset < paths.length; offset += PREFETCH_CHUNK_PATHS) {
    const rows = observePrivateBatch(executable, paths.slice(offset, offset + PREFETCH_CHUNK_PATHS));
    // The first chunk holds the missed path: if it fails the caller takes the single-path route. A later chunk that
    // fails only leaves its objects unmemoized (each is observed on demand, as before).
    if (rows === null) { if (offset === 0) return null; continue; }
    for (const row of rows) {
      const rowPath = row && typeof row === "object" ? row.path : undefined;
      if (typeof rowPath !== "string" || !identities.has(rowPath)) continue;
      const observation = batchRowObservation(row, rowPath);
      if (observation === null) continue;
      if (rowPath === path) missed = observation;
      if (lstatIdentity(rowPath) === identities.get(rowPath)) {
        memoStore(rowPath, identities.get(rowPath), observation);
        rememberSecureObservation(rowPath, before.get(rowPath), observation, DACL_RECEIPT_ENABLED);
      }
    }
  }
  return missed === null ? null : structuredClone(missed);
}

function observePrivateBatch(executable, batch) {
  const batchStartedAt = Date.now();
  const native = spawnSync(executable, [
    "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", OBSERVE_BATCH_SCRIPT,
  ], {
    input: Buffer.from(JSON.stringify(batch), "utf8").toString("base64") + "\n",
    encoding: "utf8",
    timeout: WINDOWS_POWERSHELL_TIMEOUT_MS,
    maxBuffer: 4 * 1024 * 1024,
    shell: false,
    windowsHide: true,
    env: sanitizeChildEnvironment(process.env),
  });
  recordNativeObservation(batchStartedAt, isSuccessfulSpawn(native));
  if (!isSuccessfulSpawn(native)) return null;
  try {
    const rows = JSON.parse(String(native.stdout).trim());
    return Array.isArray(rows) ? rows : [rows];
  } catch { return null; }
}

/** Observe one physical Windows path against the concrete current principal. */
export function assessWindowsPrivatePath(path, options = {}) {
  const root = typeof path === "string" ? (options.privateRoot ?? privateStateRootOf(path)) : null;
  if (typeof root === "string" && root.length > 0 && normalizedPath(root) !== normalizedPath(path)) {
    const rootVerdict = assessWindowsPrivateRoot(root, options);
    if (rootVerdict.status !== "secure") return evaluateWindowsPrivateFileUnderRoot(null, rootVerdict);
    const seen = observeSafely(path, options);
    if (seen.status) return { status: seen.status, reason: seen.reason };
    return evaluateWindowsPrivateFileUnderRoot(seen.observation, rootVerdict);
  }
  const seen = observeSafely(path, options);
  if (seen.status) return { status: seen.status, reason: seen.reason };
  return evaluateWindowsPrivateState(seen.observation);
}

function normalizedPath(path) { return String(path).replace(/[\\/]+$/u, "").replace(/\\/gu, "/").toLocaleLowerCase("en-US"); }

/**
 * The private-state root (`.git/agent-pipeline`) that contains `path`, else null. C72 W2-AW (C59, PO decision): the folder `project/` is NOT a root.
 * It holds tracked project files and no writer gives it an owner-only ACL, so demanding that of the folder refused the state file for a cause the
 * writer cannot repair; `project/pipeline-state.json` is judged as the file itself (strict: every effective ACE) and its writer hardens it.
 */
function privateStateRootOf(path) {
  return privateTreeRoot(path);
}

// A throwing or malformed observer fails closed as unavailable; `options.observe` is the fixture seam of the pure policy.
function observeSafely(path, options) {
  try {
    const seen = (options.observe ?? observeWindowsPrivatePath)(path, options);
    if (!seen || typeof seen !== "object") return { status: "unavailable", reason: "DACL observation is unavailable", observation: null };
    if (seen.status) return { status: seen.status, reason: seen.reason, observation: null };
    if (!seen.observation || typeof seen.observation !== "object") return { status: "unavailable", reason: "DACL observation is unavailable", observation: null };
    return { status: null, reason: null, observation: seen.observation };
  } catch {
    return { status: "unavailable", reason: "DACL observation is unavailable", observation: null };
  }
}

const ROOT_MEMO = new Map();

/**
 * Assess a private-state root ONCE per process under the strict rule: no foreign principal among ALL its effective ACEs
 * (inherited ones included), plus the unchanged owner and reparse-point checks. Memoized by root path and observation
 * identity (`options.identity`, default the lstat identity), so a root that changed is observed again. The verdict carries
 * `rootPath`, and an insecure one names it in the reason.
 */
export function assessWindowsPrivateRoot(root, options = {}) {
  const identity = (options.identity ?? lstatIdentity)(root);
  const key = typeof identity === "string" ? identity : null;
  if (key !== null) {
    const hit = ROOT_MEMO.get(root);
    if (hit && hit.identity === key) return { ...hit.verdict };
    if (hit) ROOT_MEMO.delete(root);
  }
  const seen = observeSafely(root, options);
  const base = seen.status ? { status: seen.status, reason: seen.reason } : evaluateWindowsPrivateState(seen.observation);
  const verdict = base.status === "secure" ? { ...base, rootPath: root }
    : { status: base.status, reason: `private-state root ${root} is not secure: ${base.reason}`, rootPath: root };
  if (key !== null && verdict.status === "secure") ROOT_MEMO.set(root, { identity: key, verdict: { ...verdict } });
  return verdict;
}

/** Evaluate exact per-path observations returned by the bounded native batch reader. */
export function evaluateWindowsPrivatePathBatch(paths, observations) {
  if (!Array.isArray(paths) || !Array.isArray(observations) || paths.length !== observations.length) {
    return (Array.isArray(paths) ? paths : []).map(() => unavailable("native Windows DACL batch is incomplete"));
  }
  return paths.map((path, index) => {
    const row = observations[index];
    if (typeof path !== "string" || !row || typeof row !== "object" || !batchRowShapeOk(row, path)) {
      return unavailable("native Windows DACL batch is malformed");
    }
    const observation = parseObservation(JSON.stringify(row));
    return observation === null ? unavailable("native Windows DACL output is malformed") : evaluateWindowsPrivateState(observation);
  });
}

/**
 * Assess every physical path with one fixed PowerShell process per bounded chunk.
 * Paths travel on stdin as JSON; no caller path is interpolated into a command.
 */
export function assessWindowsPrivatePaths(paths, options = {}) {
  if (!Array.isArray(paths) || paths.length > 4096
    || paths.some((path) => typeof path !== "string" || path.length === 0 || path.length > 32768)) {
    return (Array.isArray(paths) ? paths : []).map(() => unavailable("private path batch is invalid"));
  }
  const batchSize = Number.isInteger(options.batchSize) ? Math.max(1, Math.min(4096, options.batchSize)) : 64;
  const results = [];
  for (let offset = 0; offset < paths.length; offset += batchSize) {
    const batch = paths.slice(offset, offset + batchSize);
    const executable = fixedPowerShell(options.lstat);
    if (executable === null) {
      results.push(...batch.map(() => unavailable("fixed Windows PowerShell is unavailable")));
      continue;
    }
    const run = options.run ?? spawnSync;
    const timeout = options.timeoutForBatch ? options.timeoutForBatch() : options.timeout ?? WINDOWS_POWERSHELL_TIMEOUT_MS;
    if (timeout <= 0) {
      results.push(...batch.map(() => unavailable("native Windows DACL time budget expired")));
      continue;
    }
    const native = run(executable, [
      "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", OBSERVE_BATCH_SCRIPT,
    ], {
      input: Buffer.from(JSON.stringify(batch), "utf8").toString("base64") + "\n",
      encoding: "utf8",
      timeout,
      maxBuffer: 4 * 1024 * 1024,
      shell: false,
      windowsHide: true,
      env: sanitizeChildEnvironment(options.environment ?? process.env),
    });
    if (!isSuccessfulSpawn(native)) {
      results.push(...batch.map(() => unavailable("native Windows DACL batch failed")));
      continue;
    }
    let rows;
    try {
      rows = JSON.parse(String(native.stdout).trim());
      if (!Array.isArray(rows)) rows = [rows];
    } catch {
      rows = [];
    }
    results.push(...evaluateWindowsPrivatePathBatch(batch, rows));
  }
  return results;
}

/**
 * Harden a private directory, then re-observe it. `path` may be freshly
 * created by the caller or a pre-existing directory being auto-remediated
 * (worktree-lifecycle.mjs's `assureWindowsLocalDirectories` does the latter);
 * either way this only ever resets the DACL to the concrete current
 * principal, never loosens access or touches contents. It is repeatable: hardening a directory this function
 * already hardened persists the same Access and Owner sections again and returns the same result.
 */
export function hardenWindowsPrivateDirectory(path, options = {}) {
  OBSERVATION_MEMO.delete(path);
  ROOT_MEMO.clear();
  PREFETCH_TREES.clear();
  // Every earlier DACL receipt of the tree is obsolete around this module's own ACL write: purged before and after it. That purge only deletes
  // in a process that installed a recorder (a hook); in any other process (a script, a test) it removes nothing. It is not the safety argument:
  // this write changes the object's ACL or owner, which moves the ctime every entry is bound to (Windows bench, see DACL_RECEIPT_ENABLED), so an
  // entry left on disk is a miss for every later lookup in every process. The observers stay read-only and never import the write path.
  const treeRoot = privateTreeRoot(path);
  if (treeRoot !== null) purge(treeRoot);
  const result = invoke(path, HARDEN_DIRECTORY_SCRIPT, options, "hardening");
  if (treeRoot !== null) purge(treeRoot);
  if (result?.status) return result;
  return assessWindowsPrivatePath(path, options);
}

/**
 * Harden one private FILE (C59: the State writer calls this after it writes `project/pipeline-state.json`; an atomic rename keeps the temp file's
 * inherited ACL, so the write itself cannot do it), then re-observe it under the strict own-file rule. Only ever resets the DACL to the concrete
 * current principal; never loosens access or touches contents. Repeatable.
 */
export function hardenWindowsPrivateFile(path, options = {}) {
  OBSERVATION_MEMO.delete(path);
  const result = invoke(path, HARDEN_FILE_SCRIPT, options, "hardening");
  if (result?.status) return result;
  return assessWindowsPrivatePath(path, options);
}
