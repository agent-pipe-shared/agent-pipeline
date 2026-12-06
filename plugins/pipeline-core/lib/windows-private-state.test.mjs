#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, devNull } from "node:os";
import { join } from "node:path";
import {
  assessWindowsPrivatePath,
  assessWindowsPrivatePaths,
  evaluateWindowsPrivatePathBatch,
  evaluateWindowsPrivateState,
  hardenWindowsPrivateDirectory,
  observeWindowsPrivatePath,
  sanitizeChildEnvironment,
  WINDOWS_POWERSHELL_PATHS,
} from "./windows-private-state.mjs";
import * as windowsPrivateState from "./windows-private-state.mjs";
import { hasExpectedSpawnStatus, isSuccessfulSpawn } from "./successful-spawn.mjs";
import { PrivateBoundaryError, assertPrivateRegularFile, assureWindowsPrivateDirectories } from "./private-boundary.mjs";
import { registerTestCaseCompletion } from "./test-case-completion.mjs";
import { openSync as openCompletionDescriptor } from "node:fs";
import { acquireContinuityLock, atomicWriteContinuityState, statePath } from "../scripts/pipeline-state.mjs";

const completionCases = [];
function check(name, run) {
  const entry = { id: "WPS" + String(completionCases.length + 1).padStart(3, "0"), name, run };
  if (name.startsWith("invoke()") && process.platform !== "win32") entry.mode = "skip";
  completionCases.push(entry);
}
const secure = () => ({ currentOwner: "DESKTOP\\agent", owner: "DESKTOP\\agent", reparsePoint: false, principals: ["DESKTOP\\agent"] });
check("accepts only the concrete owner with no reparse point", () => assert.equal(evaluateWindowsPrivateState(secure()).status, "secure"));
check("rejects SYSTEM and Administrators as implicit exceptions", () => { for (const principal of ["SYSTEM", "BUILTIN\\Administrators", "Everyone", "DESKTOP\\other"]) { const value = secure(); value.principals.push(principal); assert.equal(evaluateWindowsPrivateState(value).status, "insecure"); } });
check("rejects owner drift and reparse points", () => { const owner = secure(); owner.owner = "SYSTEM"; assert.equal(evaluateWindowsPrivateState(owner).status, "insecure"); const link = secure(); link.reparsePoint = true; assert.equal(evaluateWindowsPrivateState(link).status, "insecure"); });
check("keeps malformed observations unavailable", () => { assert.equal(evaluateWindowsPrivateState(null).status, "unavailable"); assert.equal(evaluateWindowsPrivateState({}).status, "unavailable"); });
check("batched Windows observations preserve exact per-path owner and ACL policy", () => {
  const paths = ["C:/fixture/one", "C:/fixture/two"];
  const observations = [
    { path: paths[0], ...secure() },
    { path: paths[1], ...secure(), principals: ["DESKTOP\\agent", "BUILTIN\\Users"] },
  ];
  assert.deepEqual(evaluateWindowsPrivatePathBatch(paths, observations).map((row) => row.status), ["secure", "insecure"]);
});
check("batched Windows observations fail closed on reordered, missing, and malformed rows", () => {
  const paths = ["C:/fixture/one", "C:/fixture/two"];
  const first = { path: paths[0], ...secure() };
  const second = { path: paths[1], ...secure() };
  assert.deepEqual(evaluateWindowsPrivatePathBatch(paths, [second, first]).map((row) => row.status), ["unavailable", "unavailable"]);
  assert.deepEqual(evaluateWindowsPrivatePathBatch(paths, [first]).map((row) => row.status), ["unavailable", "unavailable"]);
  assert.deepEqual(evaluateWindowsPrivatePathBatch(paths, [first, { path: paths[1], error: true }]).map((row) => row.status), ["secure", "unavailable"]);
});
check("rejects malformed or oversized path batches before starting PowerShell", () => {
  assert.equal(assessWindowsPrivatePaths(["", "valid"]).every((row) => row.status === "unavailable"), true);
  assert.equal(assessWindowsPrivatePaths(Array(4097).fill("C:/fixture/path")).length, 4097);
});
check("accepts only the documented completed WSL EPERM shape", () => {
  const eperm = Object.assign(new Error("spawnSync git EPERM"), { code: "EPERM" });
  assert.equal(isSuccessfulSpawn({ status: 0, error: eperm, stdout: "ready\n" }), true);
  assert.equal(isSuccessfulSpawn({ status: 0, error: Object.assign(new Error("denied"), { code: "EACCES" }) }), false);
  assert.equal(isSuccessfulSpawn({ status: 1, error: eperm }), false);
  assert.equal(isSuccessfulSpawn({ status: null, error: eperm }), false);
  assert.equal(isSuccessfulSpawn({ status: 0, error: new Error("unknown") }), false);
});
check("requires callers to enumerate typed nonzero completion statuses", () => {
  const eperm = Object.assign(new Error("spawnSync session-power EPERM"), { code: "EPERM" });
  assert.equal(hasExpectedSpawnStatus({ status: 3, error: eperm }, [0, 3]), true);
  assert.equal(hasExpectedSpawnStatus({ status: 3, error: eperm }, [0]), false);
  assert.equal(hasExpectedSpawnStatus({ status: 3, error: Object.assign(new Error("denied"), { code: "EACCES" }) }, [0, 3]), false);
  assert.equal(hasExpectedSpawnStatus({ status: 5, error: eperm }, [0, 5]), true);
  assert.equal(hasExpectedSpawnStatus({ status: 5, error: Object.assign(new Error("denied"), { code: "EACCES" }) }, [0, 5]), false);
});
check("hardens every newly-created component of a recursive private directory", () => {
  const hardened = [];
  assureWindowsPrivateDirectories([
    { directory: "one", created: true },
    { directory: "one/two", created: true },
    { directory: "one/two/three", created: true },
  ], {
    harden: (directory) => { hardened.push(directory); return { status: "secure" }; },
    assess: () => { throw new Error("a newly-created directory must be hardened, not merely assessed"); },
  });
  assert.deepEqual(hardened, ["one", "one/two", "one/two/three"]);
});
check("assesses raced-in components and fails closed without DACL proof", () => {
  const assessed = [];
  assert.throws(() => assureWindowsPrivateDirectories([{ directory: "raced", created: false }], {
    harden: () => { throw new Error("a raced-in directory must not be hardened as owned"); },
    assess: (directory) => { assessed.push(directory); return { status: "unavailable" }; },
  }), (error) => error instanceof PrivateBoundaryError && error.code === "PB-WINDOWS-ASSURANCE");
  assert.deepEqual(assessed, ["raced"]);
});
check("C76 CI-G9: PB-WINDOWS-ASSURANCE on a directory names the non-secure status and its reason", () => {
  const reason = "private path owner is not the concrete current principal";
  assert.throws(() => assureWindowsPrivateDirectories([{ directory: "raced", created: false }], {
    assess: () => ({ status: "insecure", reason }),
  }), (error) => error instanceof PrivateBoundaryError && error.code === "PB-WINDOWS-ASSURANCE"
    && error.message.includes("insecure") && error.message.includes(reason));
});
check("C76 CI-G9: the reason in a PB-WINDOWS-ASSURANCE message never carries a host path", () => {
  assert.throws(() => assureWindowsPrivateDirectories([{ directory: "raced", created: false }], {
    assess: () => ({ status: "insecure", reason: "private-state root C:\\Users\\someone\\AppData\\Local\\Temp\\x is not secure: owner" }),
  }), (error) => error.code === "PB-WINDOWS-ASSURANCE" && !error.message.includes("someone") && !error.message.includes("AppData") && error.message.includes("not secure"));
});
check("C76 CI-G9: PB-WINDOWS-ASSURANCE on a private file names which of file and parent was not secure, with its reason", () => {
  const dir = mkdtempSync(join(tmpdir(), "pb-file-reason-"));
  const file = join(dir, "f.json");
  writeFileSync(file, "{}", { mode: 0o600 });
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: "win32" });
  try {
    const reason = "private path carries an explicit DACL entry for a non-owner principal";
    assert.throws(() => assertPrivateRegularFile(file, "label", {
      assess: (path) => (path === file ? { status: "insecure", reason } : { status: "secure", reason: "ok" }),
    }), (error) => error.code === "PB-WINDOWS-ASSURANCE" && error.message.includes("file insecure") && error.message.includes(reason));
  } finally {
    Object.defineProperty(process, "platform", platform);
    rmSync(dir, { recursive: true, force: true });
  }
});
check("sanitizeChildEnvironment strips PSModulePath in any casing and preserves everything else", () => {
  const input = {
    PSModulePath: "C:\\ps7-poisoned\\Modules",
    PSMODULEPATH: "C:\\also-poisoned\\Modules",
    psmodulepath: "C:\\poisoned-too\\Modules",
    PATH: "C:\\Windows",
    PIPELINE_PRIVATE_STATE_PATH: "should-survive",
  };
  const sanitized = sanitizeChildEnvironment(input);
  assert.equal(Object.keys(sanitized).some((key) => key.toLocaleLowerCase("en-US") === "psmodulepath"), false);
  assert.equal(sanitized.PATH, "C:\\Windows");
  assert.equal(sanitized.PIPELINE_PRIVATE_STATE_PATH, "should-survive");
});
check("invoke() stays independent of an inherited PS7-polluted PSModulePath (WIN-PSM-1 regression)", () => {
  if (process.platform !== "win32") return;
  const probeRoot = mkdtempSync(join(tmpdir(), "wps-psmodulepath-"));
  const brokenModuleParent = mkdtempSync(join(tmpdir(), "wps-poison-"));
  try {
    const target = join(probeRoot, "private");
    mkdirSync(target);
    const hardened = hardenWindowsPrivateDirectory(target);
    assert.equal(hardened.status, "secure", `fixture could not harden ${target}: ${JSON.stringify(hardened)}`);
    // The batch needs two paths that are both genuinely private. probeRoot itself sits in an unhardened TEMP directory
    // whose inherited DACL grants non-owner principals, which the module documents as insecure, so it cannot be a
    // "secure" row; harden a second sibling instead.
    const secondTarget = join(probeRoot, "private-second");
    mkdirSync(secondTarget);
    const secondHardened = hardenWindowsPrivateDirectory(secondTarget);
    assert.equal(secondHardened.status, "secure", `fixture could not harden the second directory: ${JSON.stringify(secondHardened)}`);

    // A synthetic module directory that reproduces the real PS7-ancestry defect
    // hermetically: it advertises Get-Acl/Set-Acl via manifest metadata (so the
    // legacy engine's autoloader matches it first) but throws on actual import,
    // exactly like a real .NET-Core-only Microsoft.PowerShell.Security module
    // loaded into legacy Windows PowerShell.
    const moduleDir = join(brokenModuleParent, "Microsoft.PowerShell.Security");
    mkdirSync(moduleDir);
    writeFileSync(join(moduleDir, "Microsoft.PowerShell.Security.psd1"), [
      "@{",
      "    ModuleVersion = '99.0'",
      "    GUID = '11111111-2222-3333-4444-555555555555'",
      "    RootModule = 'Microsoft.PowerShell.Security.psm1'",
      "    FunctionsToExport = @('Get-Acl','Set-Acl')",
      "    CmdletsToExport = @()",
      "}",
      "",
    ].join("\n"));
    writeFileSync(
      join(moduleDir, "Microsoft.PowerShell.Security.psm1"),
      "throw 'synthetic PS7-style module incompatibility for WIN-PSM-1 regression test'\n",
    );

    const legacySystemModules = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules";
    const pollutedEnvironment = { ...process.env, PSModulePath: `${brokenModuleParent};${legacySystemModules}` };

    const assessed = assessWindowsPrivatePath(target, { environment: pollutedEnvironment });
    assert.equal(
      assessed.status,
      "secure",
      "assessWindowsPrivatePath must not depend on the calling shell's own PSModulePath: " + JSON.stringify(assessed),
    );
    const batch = assessWindowsPrivatePaths([target, secondTarget], { environment: pollutedEnvironment });
    assert.deepEqual(batch.map((row) => row.status), ["secure", "secure"]);
  } finally {
    rmSync(probeRoot, { recursive: true, force: true });
    rmSync(brokenModuleParent, { recursive: true, force: true });
  }
});

// WIN-HARDEN-T (Ruling 148): hardenWindowsPrivateDirectory must be idempotent. Today the first call on a directory
// returns secure and every later call returns unavailable: the child PowerShell's Set-Acl throws
// PrivilegeNotHeldException on an already protected DACL and the module collapses that. Call 1 is the control (green
// today); these pins are red at call 2. Messages carry status and reason only, never a path.
const WINDOWS_ONLY_SKIP = "win32-native only: no seam for the fixed powershell.exe lookup";
function assertHardenerStaysSecure(target) {
  for (let call = 1; call <= 3; call += 1) {
    const hardened = hardenWindowsPrivateDirectory(target);
    const role = call === 1 ? "control, directory not yet hardened" : "directory already hardened by an earlier call";
    assert.equal(hardened.status, "secure", `hardenWindowsPrivateDirectory call ${call} of 3 (${role}) returned ${JSON.stringify(hardened)}`);
  }
  const assessed = assessWindowsPrivatePath(target);
  assert.equal(assessed.status, "secure", `assessWindowsPrivatePath after three hardener calls returned ${JSON.stringify(assessed)}`);
}
check(`hardenWindowsPrivateDirectory stays secure when called again on the same directory (${WINDOWS_ONLY_SKIP})`, (context) => {
  if (process.platform !== "win32") { context.skip(WINDOWS_ONLY_SKIP); return; }
  const root = mkdtempSync(join(tmpdir(), "wps-reharden-"));
  try {
    const target = join(root, "private");
    mkdirSync(target);
    assertHardenerStaysSecure(target);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
check(`hardenWindowsPrivateDirectory stays secure on repeat calls with a child file present (${WINDOWS_ONLY_SKIP})`, (context) => {
  if (process.platform !== "win32") { context.skip(WINDOWS_ONLY_SKIP); return; }
  const root = mkdtempSync(join(tmpdir(), "wps-reharden-child-"));
  try {
    const target = join(root, "private");
    mkdirSync(target);
    writeFileSync(join(target, "child.json"), "{}\n");
    assertHardenerStaysSecure(target);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// WIN-HARDEN-T2 (WIN-AP-S5-D slice 1, QG-04 test-only pin; red until WIN-HARDEN-F2): the pins above place their fixtures
// under os.tmpdir(), whose inherited DACL carries an explicit FullControl ACE for the current user. A directory on a
// data volume (this repository's checkout) inherits only a group grant of Modify, which lacks WRITE_OWNER. The shipped
// script persists the Owner section through SetOwner unconditionally, so on that ACL the Owner write is refused with an
// UnauthorizedAccessException (0x80070005; the hardener surfaces the exception TYPE name only, never the HRESULT) and the
// hardener returns unavailable. The premise is built by ACL, not by placement, so it holds on any win32 host: the parent
// is rebuilt with inheritance removed and Authenticated Users (well-known SID, no localized name) granted Modify only,
// and the child created below it inherits exactly that. The premise is confirmed from the child's own observed ACL (the
// current principal is the owner and no ACE names it); the pin never asserts that the hardener FAILS, so it turns green
// when the production fix lands. A premise the host cannot build is a typed skip, never a silent pass.
const INHERITED_MODIFY_ONLY_GRANT = "*S-1-5-11:(OI)(CI)M";
check(`hardenWindowsPrivateDirectory stays secure, twice in a row, under an inherited Modify-only ACL with no per-user ACE (${WINDOWS_ONLY_SKIP})`, (context) => {
  if (process.platform !== "win32") { context.skip(WINDOWS_ONLY_SKIP); return; }
  const systemRoot = process.env.SystemRoot;
  if (typeof systemRoot !== "string" || systemRoot.length === 0) { context.skip("premise unbuildable: SystemRoot is not set, so the fixed icacls cannot be located"); return; }
  const icacls = join(systemRoot, "System32", "icacls.exe");
  const runIcacls = (args) => spawnSync(icacls, args, { encoding: "utf8", shell: false, windowsHide: true, timeout: 20_000 });
  const scratchBase = join(import.meta.dirname, "..", "..", "..", "scratch");
  mkdirSync(scratchBase, { recursive: true });
  const parent = mkdtempSync(join(scratchBase, "wps-harden-t2-"));
  try {
    const rebuilt = runIcacls([parent, "/inheritance:r", "/grant", INHERITED_MODIFY_ONLY_GRANT]);
    if (rebuilt.status !== 0) { context.skip(`premise unbuildable: icacls could not rebuild the fixture parent ACL (exit ${rebuilt.status})`); return; }
    const target = join(parent, "private");
    mkdirSync(target, { mode: 0o700 });
    const observed = observeWindowsPrivatePath(target);
    if (observed.status !== null || observed.observation === null) { context.skip(`premise unobservable: the fixture directory ACL could not be read (${observed.status})`); return; }
    const { currentOwner, owner, principals } = observed.observation;
    if (owner !== currentOwner) { context.skip("premise unbuildable: the fresh fixture directory is not owned by the current principal"); return; }
    if (principals.length === 0 || principals.includes(currentOwner)) { context.skip("premise unbuildable: the fixture directory ACL is empty or names the current principal"); return; }
    for (let call = 1; call <= 2; call += 1) {
      const hardened = hardenWindowsPrivateDirectory(target);
      assert.equal(hardened.status, "secure", `hardenWindowsPrivateDirectory call ${call} of 2 under an inherited Modify-only ACL returned ${JSON.stringify(hardened)}`);
    }
    const assessed = assessWindowsPrivatePath(target);
    assert.equal(assessed.status, "secure", `assessWindowsPrivatePath after two hardener calls under an inherited Modify-only ACL returned ${JSON.stringify(assessed)}`);
  } finally {
    try {
      rmSync(parent, { recursive: true, force: true });
    } catch {
      // A hardened child or a rebuilt parent can refuse deletion; hand the whole tree back to inheritance, then remove it.
      runIcacls([parent, "/reset", "/T", "/C", "/Q"]);
      rmSync(parent, { recursive: true, force: true });
    }
  }
});

// D165-S7A: custody is judged once at the private-state root; ACEs inherited from above it are not counted per file.
const ME = "DESKTOP\\agent";
const ROOT = "C:/repo/.git/agent-pipeline";
const FILE = ROOT + "/plan.json";
const obs = (principals, flags) => ({ currentOwner: ME, owner: ME, reparsePoint: false, principals, ...(flags === undefined ? {} : { inheritedFlags: flags }) });
const hardenedRoot = () => obs([ME], [false]);
function fakeObserver(table, calls = []) {
  return (path) => {
    calls.push(path);
    const value = table[path];
    if (value instanceof Error) throw value;
    if (value === undefined) return { status: "unavailable", reason: "no observation", observation: null };
    return { status: null, reason: null, observation: value };
  };
}
const assessFake = (table, options = {}) => assessWindowsPrivatePath(FILE, { privateRoot: ROOT, observe: fakeObserver(table), identity: () => "id-" + Math.random(), ...options });
check("D165-S7A file with only inherited rights below a hardened root is secure without a per-file DACL verdict", () => {
  const verdict = assessFake({ [ROOT]: hardenedRoot(), [FILE]: obs([ME, "BUILTIN\\Users"], [true, true]) });
  assert.equal(verdict.status, "secure");
});
check("D165-S7A root that inherits Authenticated Users is insecure and every file below names the root", () => {
  const root = obs([ME, "NT AUTHORITY\\Authenticated Users"], [false, true]);
  const rootVerdict = assessWindowsPrivatePath(ROOT, { privateRoot: ROOT, observe: fakeObserver({ [ROOT]: root }), identity: () => "a" });
  assert.equal(rootVerdict.status, "insecure");
  const fileVerdict = assessFake({ [ROOT]: root, [FILE]: obs([ME], [true]) });
  assert.equal(fileVerdict.status, "insecure");
  assert.ok(fileVerdict.reason.includes(ROOT), fileVerdict.reason);
  assert.equal(fileVerdict.rootPath, ROOT);
});
check("D165-S7A explicit foreign ACE on the file below a secure root is insecure", () => {
  assert.equal(assessFake({ [ROOT]: hardenedRoot(), [FILE]: obs([ME, "BUILTIN\\Users"], [true, false]) }).status, "insecure");
});
check("D165-S7A explicit foreign ACE on the root is insecure", () => {
  const root = obs([ME, "BUILTIN\\Users"], [false, false]);
  assert.equal(assessWindowsPrivatePath(ROOT, { privateRoot: ROOT, observe: fakeObserver({ [ROOT]: root }), identity: () => "a" }).status, "insecure");
  assert.equal(assessFake({ [ROOT]: root, [FILE]: obs([ME], [true]) }).status, "insecure");
});
check("D165-S7A observation without the inherited flag fails closed as not-inherited", () => {
  assert.equal(assessFake({ [ROOT]: hardenedRoot(), [FILE]: obs([ME, "BUILTIN\\Users"]) }).status, "insecure");
  assert.equal(assessFake({ [ROOT]: obs([ME, "BUILTIN\\Users"]), [FILE]: obs([ME], [true]) }).status, "insecure");
  assert.equal(assessFake({ [ROOT]: hardenedRoot(), [FILE]: obs([ME, "BUILTIN\\Users"], [true]) }).status === "secure", false);
  assert.equal(assessFake({ [ROOT]: hardenedRoot(), [FILE]: obs([ME, "BUILTIN\\Users"], ["yes", "no"]) }).status === "secure", false);
});
// C72 W2-AW (C59, PO decision): the folder project/ holds tracked project files and no writer gives it an owner-only ACL, so it is not a
// private-state root. The state file project/pipeline-state.json is judged as the file itself, strictly, and its writer hardens it.
const STATE_FILE = "C:/repo/project/pipeline-state.json";
const PROJECT_DIR = "C:/repo/project";
const assessState = (table, calls = []) => assessWindowsPrivatePath(STATE_FILE, { observe: fakeObserver(table, calls), identity: () => "id-" + Math.random() });
check("C59 the state file is judged as the file itself; the project folder that holds tracked files is never assessed", () => {
  const calls = [];
  const verdict = assessState({ [STATE_FILE]: obs([ME], [false]), [PROJECT_DIR]: obs([ME, "BUILTIN\\Users"], [true, true]) }, calls);
  assert.equal(verdict.status, "secure", JSON.stringify(verdict));
  assert.deepEqual(calls, [STATE_FILE]);
});
check("C59 the state file itself still demands an owner-only ACL, inherited foreign entries included", () => {
  for (const flags of [[false, false], [false, true], [true, true]]) assert.equal(assessState({ [STATE_FILE]: obs([ME, "BUILTIN\\Users"], flags) }).status, "insecure", JSON.stringify(flags));
  assert.equal(assessState({ [STATE_FILE]: { ...obs([ME], [false]), owner: "BUILTIN\\Administrators" } }).status, "insecure");
  assert.equal(assessState({}).status, "unavailable", "an unreadable state file fails closed");
});
check("C59 the state writer has a file hardener that builds a protected single-entry FILE DACL", () => {
  assert.equal(typeof windowsPrivateState.hardenWindowsPrivateFile, "function");
  const script = windowsPrivateState.HARDEN_FILE_SCRIPT;
  assert.equal(typeof script, "string");
  for (const part of ["FileSecurity]::new()", "[System.IO.File]::SetAccessControl($p,$a)", "SetAccessRuleProtection($true,$false)", "InheritanceFlags]::None"]) assert.ok(script.includes(part), part);
  assert.ok(!script.includes("Directory"), "no directory API in the file script");
});
check("D165-S7A malformed, missing or throwing observation fails closed", () => {
  for (const table of [
    {},
    { [ROOT]: hardenedRoot() },
    { [FILE]: obs([ME], [true]) },
    { [ROOT]: new Error("boom"), [FILE]: obs([ME], [true]) },
    { [ROOT]: hardenedRoot(), [FILE]: new Error("boom") },
    { [ROOT]: null, [FILE]: obs([ME], [true]) },
    { [ROOT]: { principals: "x" }, [FILE]: obs([ME], [true]) },
    { [ROOT]: hardenedRoot(), [FILE]: { owner: ME } },
  ]) assert.notEqual(assessFake(table).status, "secure");
});
check("D165-S7A owner and reparse-point checks of a file below a secure root are unchanged", () => {
  const owned = obs([ME], [true]); owned.owner = "SYSTEM";
  const link = obs([ME], [true]); link.reparsePoint = true;
  assert.equal(assessFake({ [ROOT]: hardenedRoot(), [FILE]: owned }).status, "insecure");
  assert.equal(assessFake({ [ROOT]: hardenedRoot(), [FILE]: link }).status, "insecure");
});
check("D165-S7A the root is assessed once per process and re-assessed after its observation identity changes", () => {
  const calls = [];
  const table = { [ROOT]: hardenedRoot(), [FILE]: obs([ME], [true]) };
  const uniqueRoot = "C:/memo-repo/.git/agent-pipeline";
  const memoTable = { [uniqueRoot]: hardenedRoot(), [uniqueRoot + "/a.json"]: obs([ME], [true]), [uniqueRoot + "/b.json"]: obs([ME], [true]) };
  const observe = fakeObserver(memoTable, calls);
  let identity = "one";
  const options = { privateRoot: uniqueRoot, observe, identity: () => identity };
  assert.equal(assessWindowsPrivatePath(uniqueRoot + "/a.json", options).status, "secure");
  assert.equal(assessWindowsPrivatePath(uniqueRoot + "/b.json", options).status, "secure");
  assert.equal(calls.filter((path) => path === uniqueRoot).length, 1, "second assessment must hit the memo");
  identity = "two";
  assert.equal(assessWindowsPrivatePath(uniqueRoot + "/a.json", options).status, "secure");
  assert.equal(calls.filter((path) => path === uniqueRoot).length, 2, "changed identity must miss the memo");
  assert.ok(table);
});

check("C71b the directory hardener builds a fresh DACL and reads only the Owner section, so a non-canonical inherited DACL is never edited", () => {
  const source = readFileSync(new URL("./windows-private-state.mjs", import.meta.url), "utf8");
  const start = source.indexOf("const HARDEN_DIRECTORY_SCRIPT = [");
  const script = source.slice(start, source.indexOf("].join(\";\");", start));
  assert.ok(start >= 0 && script.length > 0, "the hardener script is found");
  assert.match(script, /DirectorySecurity\]::new\(\)/u, "a fresh DirectorySecurity is built");
  assert.match(script, /AccessControlSections\]::Owner\)/u, "only the Owner section is read");
  for (const edit of ["ResetAccessRule", "'Access,Owner'", "RemoveAccessRule", "SetAccessRule("]) assert.ok(!script.includes(edit), `the hardener never edits a read ACL (${edit})`);
});
check("invoke() hardening replaces a non-canonical DACL with the private one (C71b Windows greenfield regression)", () => {
  if (process.platform !== "win32") return;
  const probeRoot = mkdtempSync(join(tmpdir(), "wps-noncanonical-"));
  try {
    const target = join(probeRoot, "private");
    mkdirSync(target);
    const powershell = WINDOWS_POWERSHELL_PATHS.find((candidate) => existsSync(candidate));
    assert.ok(powershell, "fixed Windows PowerShell is present");
    // An explicit ALLOW before an explicit DENY is out of canonical order; a protected DACL keeps that order on disk.
    const setup = [
      "$ErrorActionPreference='Stop'",
      "$p=$env:WPS_TARGET",
      "$me=[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value",
      "$d=[System.Security.AccessControl.DirectorySecurity]::new()",
      "$d.SetSecurityDescriptorSddlForm('O:'+$me+'D:P(A;OICI;FA;;;'+$me+')(D;;WD;;;S-1-1-0)','Access,Owner')",
      "[System.IO.Directory]::SetAccessControl($p,$d)",
      "$a=[System.IO.Directory]::GetAccessControl($p,[System.Security.AccessControl.AccessControlSections]'Access,Owner')",
      "try{$a.SetAccessRuleProtection($true,$false);'CANONICAL'}catch{'NONCANONICAL'}",
    ].join(";");
    const prepared = spawnSync(powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", setup], { encoding: "utf8", windowsHide: true, timeout: 20_000, env: { ...process.env, WPS_TARGET: target } });
    assert.equal(prepared.status, 0, prepared.stderr);
    assert.equal(prepared.stdout.trim(), "NONCANONICAL", "precondition: the fixture DACL refuses an in-place edit, as the greenfield folder did");
    const hardened = hardenWindowsPrivateDirectory(target);
    assert.equal(hardened.status, "secure", JSON.stringify(hardened));
    assert.equal(hardenWindowsPrivateDirectory(target).status, "secure", "a second hardening of the same directory stays secure");
  } finally {
    rmSync(probeRoot, { recursive: true, force: true });
  }
});

// C72 W4-E3 (C59, PO decision: the state file only): the State writer hardens project/pipeline-state.json after its atomic rename. Driven through the
// injected platform and the fake observer of this file; the writer's own seams are `statePlatform` and `hardenStateFile`. Appended after the existing cases so their ids stay.
function writeStateWith(deps) {
  const dir = mkdtempSync(join(tmpdir(), "wps-state-writer-"));
  try {
    const lock = acquireContinuityLock(dir, "wps-c59-state-writer");
    assert.equal(lock.ok, true, JSON.stringify(lock));
    const target = statePath(dir);
    const calls = [];
    const seen = { present: [] };
    const written = atomicWriteContinuityState(dir, { schema: "wps-c59-fixture" }, lock, {
      ...deps,
      hardenStateFile: (path) => { calls.push(path); seen.present.push(existsSync(path) && readFileSync(path, "utf8").includes("wps-c59-fixture")); return deps.hardenStateFile(path); },
    });
    return { written, calls, seen, target };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const observedAs = (observation) => (path) => assessWindowsPrivatePath(path, { observe: fakeObserver({ [path]: observation }), identity: () => "id-" + Math.random() });
check("C59 on Windows the State writer hardens exactly the state file after the rename and accepts a secure verdict", () => {
  const run = writeStateWith({ statePlatform: "win32", hardenStateFile: observedAs(obs([ME], [false])) });
  assert.equal(run.written.ok, true, JSON.stringify(run.written));
  assert.deepEqual(run.calls, [run.target]);
  assert.deepEqual(run.seen.present, [true], "the hardener ran after the rename, on the written file");
});
check("C59 on Windows a state file that is not owner-only fails closed after the commit", () => {
  for (const [name, hardener] of [
    ["foreign ACE", observedAs(obs([ME, "BUILTIN\\Users"], [false, false]))],
    ["inherited foreign ACE", observedAs(obs([ME, "BUILTIN\\Users"], [false, true]))],
    ["foreign owner", observedAs({ ...obs([ME], [false]), owner: "BUILTIN\\Administrators" })],
    ["unreadable", (path) => assessWindowsPrivatePath(path, { observe: fakeObserver({}), identity: () => "id-" + Math.random() })],
    ["throwing hardener", () => { throw new Error("boom"); }],
    ["missing verdict", () => undefined],
  ]) {
    const run = writeStateWith({ statePlatform: "win32", hardenStateFile: hardener });
    assert.equal(run.written.ok, false, name);
    assert.equal(run.written.committed, true, `${name}: the rename already happened`);
    assert.equal(run.written.code, "PS-CONTINUITY-COMMITTED-PRIVATE-STATE-NOT-SECURE", name);
    assert.deepEqual(run.calls, [run.target], name);
  }
});
check("C59 off Windows the State writer never calls the hardener and the write is unchanged", () => {
  const run = writeStateWith({ statePlatform: "linux", hardenStateFile: () => { throw new Error("must not run"); } });
  assert.equal(run.written.ok, true, JSON.stringify(run.written));
  assert.deepEqual(run.calls, []);
});

// CI-77-1 (ADR-0128 D1, PO tile E2 Option B): elevated Windows tokens assign BUILTIN\Administrators (S-1-5-32-544) as default NTFS owner.
check("CI-77-1 elevated token with ownerIsElevatedAdminBuiltin true and owner-only DACL is secure", () => {
  const elevatedObs = {
    currentOwner: ME,
    owner: "VORDEFINIERT\\Administratoren",
    reparsePoint: false,
    principals: [ME],
    inheritedFlags: [true],
    isElevated: true,
    ownerIsElevatedAdminBuiltin: true,
  };
  assert.equal(evaluateWindowsPrivateState(elevatedObs).status, "secure");
  assert.equal(
    windowsPrivateState.evaluateWindowsPrivateFileUnderRoot(elevatedObs, { status: "secure", rootPath: ROOT }).status,
    "secure",
  );
  assert.equal(
    evaluateWindowsPrivateState({ ...elevatedObs, owner: "BUILTIN\\Administrators" }).status,
    "secure",
  );
});
check("CI-77-1 non-elevated token with ownerIsElevatedAdminBuiltin true fails closed as insecure", () => {
  const nonElevatedObs = {
    currentOwner: ME,
    owner: "BUILTIN\\Administrators",
    reparsePoint: false,
    principals: [ME],
    inheritedFlags: [true],
    isElevated: false,
    ownerIsElevatedAdminBuiltin: true,
  };
  assert.equal(evaluateWindowsPrivateState(nonElevatedObs).status, "insecure");
  assert.equal(
    windowsPrivateState.evaluateWindowsPrivateFileUnderRoot(nonElevatedObs, { status: "secure", rootPath: ROOT }).status,
    "insecure",
  );
  assert.equal(
    evaluateWindowsPrivateState({ ...nonElevatedObs, isElevated: true, ownerIsElevatedAdminBuiltin: false }).status,
    "insecure",
  );
});
check("CI-77-1 elevated token still rejects foreign ACE in DACL including BUILTIN\\Administrators", () => {
  const foreignAceObs = {
    currentOwner: ME,
    owner: "BUILTIN\\Administrators",
    reparsePoint: false,
    principals: [ME, "BUILTIN\\Administrators"],
    inheritedFlags: [true, false],
    isElevated: true,
    ownerIsElevatedAdminBuiltin: true,
  };
  assert.equal(evaluateWindowsPrivateState(foreignAceObs).status, "insecure");
  assert.equal(
    windowsPrivateState.evaluateWindowsPrivateFileUnderRoot(foreignAceObs, { status: "secure", rootPath: ROOT }).status,
    "insecure",
  );
});
check("CI-77-1 missing or non-boolean elevation fields fail closed to strict owner equality", () => {
  const missingFields = { currentOwner: ME, owner: "BUILTIN\\Administrators", reparsePoint: false, principals: [ME], inheritedFlags: [true] };
  assert.equal(evaluateWindowsPrivateState(missingFields).status, "insecure");
  assert.equal(
    windowsPrivateState.evaluateWindowsPrivateFileUnderRoot(missingFields, { status: "secure", rootPath: ROOT }).status,
    "insecure",
  );
  const malformedFields = { ...missingFields, isElevated: "true", ownerIsElevatedAdminBuiltin: 1 };
  assert.equal(evaluateWindowsPrivateState(malformedFields).status, "insecure");
  assert.equal(
    windowsPrivateState.evaluateWindowsPrivateFileUnderRoot(malformedFields, { status: "secure", rootPath: ROOT }).status,
    "insecure",
  );
});
check("CI-77-1 batchRowShapeOk and parseObservation accept optional elevation booleans and reject non-booleans", () => {
  const path = "C:/fixture/elevated";
  const baseRow = { path, ...secure(), owner: "BUILTIN\\Administrators", isElevated: true, ownerIsElevatedAdminBuiltin: true };
  assert.equal(windowsPrivateState.batchRowShapeOk(baseRow, path), true);
  assert.equal(windowsPrivateState.batchRowShapeOk({ path, ...secure(), isElevated: false }, path), true);
  assert.deepEqual(evaluateWindowsPrivatePathBatch([path], [baseRow]).map((row) => row.status), ["secure"]);
  for (const bad of [
    { ...baseRow, isElevated: "true" },
    { ...baseRow, ownerIsElevatedAdminBuiltin: 1 },
    { ...baseRow, isElevated: null },
    { ...baseRow, ownerIsElevatedAdminBuiltin: "false" },
  ]) {
    assert.equal(windowsPrivateState.batchRowShapeOk(bad, path), false);
    assert.deepEqual(evaluateWindowsPrivatePathBatch([path], [bad]).map((row) => row.status), ["unavailable"]);
  }
});

// C78 W1-1: harden Windows PowerShell cold-start timeout (20s default + 1 bounded ETIMEDOUT retry in invoke()).
const fakePowerShellLstat = () => ({ isFile: () => true, isSymbolicLink: () => false });
const okPowerShellObservation = JSON.stringify(secure());
check("C78 WINDOWS_POWERSHELL_TIMEOUT_MS is 20_000 and observeWindowsPrivatePath/assessWindowsPrivatePaths default to timeout 20_000", () => {
  assert.equal(windowsPrivateState.WINDOWS_POWERSHELL_TIMEOUT_MS, 20_000);
  const singleTimeouts = [];
  const observed = observeWindowsPrivatePath("C:/fixture/c78-timeout-single", {
    lstat: fakePowerShellLstat,
    run: (_exe, _args, opts) => {
      singleTimeouts.push(opts.timeout);
      return { status: 0, signal: null, stdout: okPowerShellObservation, stderr: "" };
    },
  });
  assert.equal(observed.status, null, JSON.stringify(observed));
  assert.deepEqual(singleTimeouts, [20_000]);

  const batchTimeouts = [];
  const batchTarget = "C:/fixture/c78-timeout-batch";
  const batch = assessWindowsPrivatePaths([batchTarget], {
    lstat: fakePowerShellLstat,
    run: (_exe, _args, opts) => {
      batchTimeouts.push(opts.timeout);
      return { status: 0, signal: null, stdout: JSON.stringify([{ path: batchTarget, ...secure() }]), stderr: "" };
    },
  });
  assert.deepEqual(batch.map((row) => row.status), ["secure"]);
  assert.deepEqual(batchTimeouts, [20_000]);

  const overrideTimeouts = [];
  assessWindowsPrivatePaths([batchTarget], {
    lstat: fakePowerShellLstat,
    timeout: 12_345,
    run: (_exe, _args, opts) => {
      overrideTimeouts.push(opts.timeout);
      return { status: 0, signal: null, stdout: JSON.stringify([{ path: batchTarget, ...secure() }]), stderr: "" };
    },
  });
  assert.deepEqual(overrideTimeouts, [12_345]);
});

check("C78 invoke() via observeWindowsPrivatePath retries once on ETIMEDOUT and succeeds if the second call passes", () => {
  let calls = 0;
  const timedOut = { status: null, signal: "SIGTERM", stdout: "", stderr: "", error: Object.assign(new Error("spawnSync powershell ETIMEDOUT"), { code: "ETIMEDOUT" }) };
  const ok = { status: 0, signal: null, stdout: okPowerShellObservation, stderr: "" };
  const observed = observeWindowsPrivatePath("C:/fixture/c78-retry-ok", {
    lstat: fakePowerShellLstat,
    run: () => {
      calls += 1;
      return calls === 1 ? timedOut : ok;
    },
  });
  assert.equal(calls, 2);
  assert.equal(observed.status, null, JSON.stringify(observed));
  assert.equal(observed.observation.owner, "DESKTOP\\agent");

  let noRetryCalls = 0;
  const noRetry = observeWindowsPrivatePath("C:/fixture/c78-no-retry", {
    lstat: fakePowerShellLstat,
    retryOnTimeout: false,
    run: () => {
      noRetryCalls += 1;
      return timedOut;
    },
  });
  assert.equal(noRetryCalls, 1);
  assert.equal(noRetry.status, "unavailable");
  assert.match(noRetry.reason, /ETIMEDOUT/);
});

check("C78 invoke() fails closed as unavailable after a second ETIMEDOUT or on any non-timeout error without retrying", () => {
  let doubleTimeoutCalls = 0;
  const timedOut = { status: null, signal: "SIGTERM", stdout: "", stderr: "", error: Object.assign(new Error("spawnSync powershell ETIMEDOUT"), { code: "ETIMEDOUT" }) };
  const doubleTimeout = observeWindowsPrivatePath("C:/fixture/c78-retry-exhausted", {
    lstat: fakePowerShellLstat,
    run: () => {
      doubleTimeoutCalls += 1;
      return timedOut;
    },
  });
  assert.equal(doubleTimeoutCalls, 2);
  assert.equal(doubleTimeout.status, "unavailable");
  assert.match(doubleTimeout.reason, /ETIMEDOUT/);

  let eaccesCalls = 0;
  const eacces = { status: null, signal: null, stdout: "", stderr: "", error: Object.assign(new Error("spawnSync powershell EACCES"), { code: "EACCES" }) };
  const denied = observeWindowsPrivatePath("C:/fixture/c78-eacces", {
    lstat: fakePowerShellLstat,
    run: () => {
      eaccesCalls += 1;
      return eacces;
    },
  });
  assert.equal(eaccesCalls, 1);
  assert.equal(denied.status, "unavailable");
  assert.match(denied.reason, /EACCES/);

  let exitFailCalls = 0;
  const exitFail = observeWindowsPrivatePath("C:/fixture/c78-exit-1", {
    lstat: fakePowerShellLstat,
    run: () => {
      exitFailCalls += 1;
      return { status: 1, signal: null, stdout: "", stderr: "" };
    },
  });
  assert.equal(exitFailCalls, 1);
  assert.equal(exitFail.status, "unavailable");
  assert.match(exitFail.reason, /exit 1/);
});

if (completionCases.length !== 43) throw new Error("case completion count drift: expected 43, got " + completionCases.length);
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openCompletionDescriptor(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({ cases: completionCases, fd: completionFd, maxBytes: 65536 });
