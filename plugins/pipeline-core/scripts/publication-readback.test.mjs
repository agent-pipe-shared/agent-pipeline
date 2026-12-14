// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { inspectPublicationReadback, recordPublicationReadback } from "./publication-readback.mjs";
import * as pushPrepareCore from "../lib/push-prepare-core.mjs";

const SCRIPT = fileURLToPath(new URL("./publication-readback.mjs", import.meta.url));
const DESTINATION = "refs/heads/main";

function fixture(run) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "publication-readback-")));
  const root = join(base, "work"), bare = join(base, "remote.git");
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
  try {
    execFileSync("git", ["init", "-q", "--bare", bare]);
    execFileSync("git", ["init", "-q", root]);
    git("config", "user.name", "Fixture"); git("config", "user.email", "fixture@example.invalid");
    const commit = (name) => { writeFileSync(join(root, name), `${name}\n`); git("add", name); git("commit", "-qm", name); return git("rev-parse", "HEAD"); };
    const head = commit("one.txt");
    git("remote", "add", "publish", bare);
    git("push", "-q", "publish", `HEAD:${DESTINATION}`);
    run({ root, git, commit, head, records: join(root, ".git", "agent-pipeline", "publication-readback", "records.jsonl") });
  } finally { rmSync(base, { recursive: true, force: true }); }
}
const record = (context, deps) => recordPublicationReadback({ root: context.root, remote: "publish", destination: DESTINATION }, deps);

test("records what the remote really holds, privately, with the working tree untouched and no URL written", () => fixture((context) => {
  assert.equal(inspectPublicationReadback(context).result.status, "no-record");
  const { exitCode, result } = record(context);
  assert.equal(exitCode, 0);
  assert.equal(result.status, "confirmed");
  assert.equal(result.record.remoteCommit, context.head);
  assert.match(result.handoverLine, /refs\/heads\/main on remote publish holds/u);
  assert.equal(context.git("status", "--porcelain"), "", "a pushed project needs no commit to say so");
  assert.doesNotMatch(readFileSync(context.records, "utf8"), /remote\.git/u, "the URL can carry a credential");
  assert.equal(inspectPublicationReadback(context).result.latest.status, "confirmed");
}));

test("an identical repeat appends nothing; a later local commit is told apart and chained", () => fixture((context) => {
  record(context);
  assert.equal(record(context).result.unchanged, true);
  assert.equal(readFileSync(context.records, "utf8").trim().split("\n").length, 1);
  context.commit("two.txt");
  const ahead = record(context);
  assert.equal(ahead.exitCode, 0);
  assert.equal(ahead.result.status, "local-ahead");
  assert.equal(inspectPublicationReadback(context).result.count, 2);
  assert.notEqual(ahead.result.record.previousSha256, null);
}));

test("a remote holding something else is a typed differs with a non-zero exit", () => fixture((context) => {
  context.git("checkout", "-q", "--orphan", "other");
  const other = context.commit("other.txt");
  const result = record(context);
  assert.equal(result.exitCode, 1);
  assert.equal(result.result.status, "differs");
  assert.notEqual(result.result.record.remoteCommit, other);
}));

test("a changed or removed line is detected and nothing more is written", () => fixture((context) => {
  record(context);
  context.commit("two.txt");
  record(context);
  const lines = readFileSync(context.records, "utf8").trim().split("\n");
  writeFileSync(context.records, `${lines[1]}\n`);
  const damaged = record(context);
  assert.equal(damaged.exitCode, 1);
  assert.equal(damaged.result.code, "PRB-RECORDS-DAMAGED");
  assert.equal(readFileSync(context.records, "utf8").trim().split("\n").length, 1, "append-only, also when refusing");
  assert.equal(inspectPublicationReadback(context).result.code, "PRB-RECORDS-DAMAGED");
}));

test("an unknown remote or an unreadable answer refuses and writes nothing", () => fixture((context) => {
  assert.equal(recordPublicationReadback({ root: context.root, remote: "nope", destination: DESTINATION }).result.code, "PRB-REMOTE-UNKNOWN");
  assert.equal(recordPublicationReadback({ root: context.root, remote: "publish", destination: "refs/heads/absent" }).result.code, "PRB-REMOTE-UNREADABLE");
  assert.equal(inspectPublicationReadback(context).result.status, "no-record");
}));

// C75 M2 (R-20; AC-264 closest, Spec unchanged): the push step checks the TARGET and the READBACK in the same step. The readback compares the remote's ref with the pushed candidate (HEAD when none is
// named), and a failure is a typed result with its repair and a non-zero exit, never a silent success. The target is the push destination identity (the digest `resolveSecurityRemoteIdentity` derives from the
// effective push URL; the URL itself is never written or printed).
test("R-20: the candidate and the target are checked in the one record step; every failure is typed with its repair", () => fixture((context) => {
  const targetOf = (remote) => createHash("sha256").update(context.git("remote", "get-url", "--push", remote)).digest("hex");
  const candidate = context.head;
  context.commit("two.txt"); // HEAD moves on after the push: the pushed candidate is still what the remote must hold
  const ok = recordPublicationReadback({ root: context.root, remote: "publish", destination: DESTINATION, candidate, targetSha256: targetOf("publish") });
  assert.equal(ok.exitCode, 0, JSON.stringify(ok.result));
  assert.equal(ok.result.status, "confirmed");
  assert.equal(ok.result.record.remoteCommit, candidate);
  assert.deepEqual(ok.result.target, { remote: "publish", destination: DESTINATION, identity: "matches-approved" });
  assert.equal(JSON.stringify(ok.result).includes("remote.git"), false, "the URL is never printed");
  // The remote holds an ancestor of the named candidate: the push did not land. Typed, non-zero, with its repair.
  const newer = context.git("rev-parse", "HEAD");
  const behind = recordPublicationReadback({ root: context.root, remote: "publish", destination: DESTINATION, candidate: newer });
  assert.equal(behind.exitCode, 1);
  assert.equal(behind.result.status, "local-ahead");
  assert.equal(behind.result.code, "PRB-CANDIDATE-NOT-ON-REMOTE");
  assert.match(behind.result.repair, /push/u);
  assert.equal(behind.result.target.identity, "not-checked");
  // A target that is not the approved identity, or a candidate that is no commit here, refuses before anything is written.
  const before = readFileSync(context.records, "utf8");
  const wrongTarget = recordPublicationReadback({ root: context.root, remote: "publish", destination: DESTINATION, candidate, targetSha256: "0".repeat(64) });
  assert.equal(wrongTarget.exitCode, 1);
  assert.equal(wrongTarget.result.code, "PRB-TARGET-MISMATCH");
  assert.match(wrongTarget.result.repair, /remote/u);
  const unknown = recordPublicationReadback({ root: context.root, remote: "publish", destination: DESTINATION, candidate: "f".repeat(40) });
  assert.equal(unknown.result.code, "PRB-CANDIDATE-UNKNOWN");
  assert.equal(readFileSync(context.records, "utf8"), before, "a refused check writes nothing");
  // Without a candidate nothing changed: HEAD is compared, and a remote holding something else is typed with a repair too.
  assert.equal(record(context).result.status, "local-ahead");
  context.git("checkout", "-q", "--orphan", "other");
  context.commit("other.txt");
  const differs = record(context);
  assert.equal(differs.exitCode, 1);
  assert.equal(differs.result.code, "PRB-REMOTE-DIFFERS");
  assert.match(differs.result.repair, /remote/u);
}));

test("R-20: the command line takes --candidate and --target-sha256 as exact hex values and refuses anything else as usage", () => fixture((context) => {
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
  const base = ["record", "--root", context.root, "--remote", "publish", "--destination", DESTINATION];
  const target = createHash("sha256").update(context.git("remote", "get-url", "--push", "publish")).digest("hex");
  const done = run(...base, "--candidate", context.head, "--target-sha256", target);
  assert.equal(done.status, 0, done.stdout);
  assert.equal(JSON.parse(done.stdout).target.identity, "matches-approved");
  for (const bad of [["--candidate", "HEAD"], ["--candidate", "abc"], ["--target-sha256", "xyz"], ["--candidate", context.head, "--candidate", context.head]]) {
    assert.equal(run(...base, ...bad).status, 2, bad.join(" "));
  }
  assert.equal(run("inspect", "--root", context.root, "--candidate", context.head).status, 2, "inspect takes no candidate");
}));

test("the command line: one JSON line, usage is typed, --help is free", () => fixture((context) => {
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
  const done = run("record", "--root", context.root, "--remote", "publish", "--destination", DESTINATION);
  assert.equal(done.status, 0, done.stdout);
  assert.equal(JSON.parse(done.stdout).status, "confirmed");
  assert.equal(JSON.parse(run("inspect", "--root", context.root).stdout).status, "read");
  assert.equal(run("record", "--root", context.root, "--remote", "publish", "--destination", "main").status, 2, "a bare branch name is no destination");
  assert.equal(run("record", "--root", context.root, "--root", context.root, "--remote", "publish", "--destination", DESTINATION).status, 2);
  const help = run("--help");
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^usage: /u);
}));

// C75 AD (PO tile 2026-12-03 on assumption A8; closest accepted criterion AC-264): the record step is the push's completion step. A confirmed readback rebuilds the run audit manifest of every bundle (a new revision with the
// publication fact), exports it to the evidence store named by --audit-store and reads it back. It is additive: the exit code and the record are the readback's, a failure is a named open item and never undoes the push.
async function withBundle(context) {
  const { buildAuditBundle, planAuditBundle } = await import("../lib/audit-bundle.mjs"); const feature = "bundle-fixture"; const sha = (bytes) => createHash("sha256").update(bytes).digest("hex"); const base = join(context.root, "specs", feature); mkdirSync(base, { recursive: true });
  const files = [["prd.md", "prd"], ["spec.md", "spec"], ["acceptance.md", "acceptance"], ["result.md", "result"], ["candidate.json", "candidate"]]; for (const [path, bytes] of files) writeFileSync(join(base, path), bytes);
  const artifacts = files.map(([path, bytes], index) => ({ class: ["prd", "spec", "acceptance", "result", "candidate-evidence"][index], path: `specs/${feature}/${path}`, sha256: sha(bytes), authority: index < 2, mutability: index === 4 ? "immutable" : "mutable", retention: "active" }));
  writeFileSync(join(base, "lifecycle.json"), JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: feature, rigor: 1 }, state: "completed", artifacts, candidate: { commit: "a".repeat(40), tree: "b".repeat(40) }, supersedes: null }));
  const pack = { schema: "pipeline.organization-policy-pack.v1", packId: "security-baseline", revision: "a".repeat(64), compatibility: { minimumCoreVersion: "0.4.0", maximumCoreVersion: "0.5.0" }, governanceFloors: { requireHumanDecisionLedger: true, allowExternalAuthority: false }, documentClasses: [{ class: "security", mode: "controlled-publication", approvalRequired: true }] };
  const plan = planAuditBundle({ repositoryRoot: context.root, manifestPath: `specs/${feature}/lifecycle.json`, bundleId: feature, coreVersion: "0.4.7", packs: [pack] });
  mkdirSync(join(context.root, "audit-bundles", feature), { recursive: true }); await buildAuditBundle({ repositoryRoot: context.root, outputPath: `audit-bundles/${feature}/${"a".repeat(40)}`, plan });
  return { feature, dir: join(context.root, "audit-bundles", feature, "a".repeat(40)) };
}
async function fixtureAsync(run) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "publication-readback-"))); const root = join(base, "work"), bare = join(base, "remote.git");
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
  try {
    execFileSync("git", ["init", "-q", "--bare", bare]); execFileSync("git", ["init", "-q", root]); git("config", "user.name", "Fixture"); git("config", "user.email", "fixture@example.invalid");
    writeFileSync(join(root, "one.txt"), "one.txt\n"); git("add", "one.txt"); git("commit", "-qm", "one.txt"); const head = git("rev-parse", "HEAD");
    git("remote", "add", "publish", bare); git("push", "-q", "publish", `HEAD:${DESTINATION}`);
    await run({ root, git, head });
  } finally { rmSync(base, { recursive: true, force: true }); }
}
test("C75 AD7: a confirmed record rebuilds the run manifest as a new revision, exports it to --audit-store and reads it back; a failed export is an open item and the exit code stays the readback's", () => fixtureAsync(async (context) => {
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" }); const base = ["record", "--root", context.root, "--remote", "publish", "--destination", DESTINATION];
  const plain = run(...base); assert.equal(plain.status, 0); assert.equal(JSON.parse(plain.stdout).runAuditManifest, undefined, "a project with no run manifest gets the result it always got");
  const { feature, dir } = await withBundle(context); const before = context.git("status", "--porcelain", "--untracked-files=all");
  const store = join(mkdtempSync(join(tmpdir(), "publication-readback-store-")), "store");
  const done = run(...base, "--audit-store", store); assert.equal(done.status, 0, done.stdout); const result = JSON.parse(done.stdout);
  assert.equal(result.status, "confirmed"); assert.equal(result.runAuditManifest.status, "rebuilt"); assert.equal(result.runAuditManifest.runs[0].revision, 2); assert.equal(result.runAuditManifest.export.status, "exported"); assert.equal(result.runAuditManifest.readback.verdict, "match");
  assert.equal(Object.hasOwn(result, "openItems"), false); assert.equal(readFileSync(join(store, "runs", feature, "a".repeat(40), "run-audit-manifest-002.json"), "utf8").includes('"revision":2'), true);
  assert.equal(context.git("status", "--porcelain", "--untracked-files=all"), before, "no commit is needed and the working tree gains nothing");
  assert.equal(readFileSync(join(dir, "run-audit-manifest.json"), "utf8").includes("revision"), false, "the committed first revision is untouched");
  const emptyHome = mkdtempSync(join(tmpdir(), "prb-ad7-empty-"));
  const idle = spawnSync(process.execPath, [SCRIPT, ...base], { encoding: "utf8", env: { ...process.env, HOME: emptyHome, USERPROFILE: emptyHome, PIPELINE_AUDIT_STORE: "" } });
  rmSync(emptyHome, { recursive: true, force: true });
  assert.equal(idle.status, 0);
  const idleOut = JSON.parse(idle.stdout);
  assert.equal(Object.hasOwn(idleOut, "openItems"), false);
  assert.equal(idleOut.runAuditManifest?.export?.code, "AUDIT-MANIFEST-EXPORT-NOT-CONFIGURED");
  const inside = run(...base, "--audit-store", join(context.root, "store")); assert.equal(inside.status, 0, "a refused store never undoes the push or changes the exit code"); assert.equal(JSON.parse(inside.stdout).status, "confirmed"); assert.match(JSON.parse(inside.stdout).openItems[0], /^AUDIT-MANIFEST-EXPORT-REFUSED RAM-STORE-INSIDE-REPO/u);
  for (const bad of [["--audit-store", "relative/store"], ["--audit-store", store, "--audit-store", store]]) { const refused = run(...base, ...bad); assert.equal(refused.status === 2 || JSON.parse(refused.stdout).openItems?.[0]?.startsWith("AUDIT-MANIFEST-EXPORT-REFUSED"), true, bad.join(" ")); }
  assert.equal(run("inspect", "--root", context.root, "--audit-store", store).status, 2, "inspect takes no store");
}));

// GF16-6: recordPublicationReadback / remoteCommit must pass -c core.sshCommand=... from recorded SSH pushTransport.
test("GF16-6: recordPublicationReadback passes recorded ssh-key core.sshCommand to git ls-remote and omits it without custom SSH transport", () => fixture((context) => {
  const calls = [];
  const lsRemoteSpawn = (cmd, args) => { calls.push([cmd, args]); return { status: 0, stdout: `${context.head}\t${DESTINATION}\n`, stderr: "" }; };
  const fakeHome = mkdtempSync(join(tmpdir(), "gf16-6-home-"));
  try {
    mkdirSync(join(fakeHome, ".agent-pipeline"), { recursive: true });
    const keyPath = join(fakeHome, ".ssh", "id_gf16_6");
    writeFileSync(join(fakeHome, ".agent-pipeline", "machine.json"), JSON.stringify({
      schema: "pipeline.machine-plane.v1", poKeyDirectory: null, pushApprovalDefault: "signature", routing: null, language: null, session: null, usage: null, updatedAt: "2026-12-05T00:00:00.000Z",
      pushTransport: { publish: { kind: "ssh-key", reference: keyPath } },
    }));
    const withSsh = recordPublicationReadback({ root: context.root, remote: "publish", destination: DESTINATION }, { lsRemoteSpawn, homedirFn: () => fakeHome });
    assert.equal(withSsh.exitCode, 0);
    assert.equal(calls.length, 1);
    const sshArgIndex = calls[0][1].indexOf("-c");
    assert.ok(sshArgIndex >= 0, `expected -c core.sshCommand in ${JSON.stringify(calls[0][1])}`);
    assert.equal(calls[0][1][sshArgIndex + 1], `core.sshCommand=ssh -i ${keyPath} -o IdentitiesOnly=yes`);
    const otherHome = mkdtempSync(join(tmpdir(), "gf16-6-none-"));
    try {
      const noSsh = recordPublicationReadback({ root: context.root, remote: "publish", destination: DESTINATION }, { lsRemoteSpawn, homedirFn: () => otherHome });
      assert.equal(noSsh.exitCode, 0);
      assert.deepEqual(calls[1][1], ["-C", context.root, "ls-remote", "--", "publish", DESTINATION]);
    } finally { rmSync(otherHome, { recursive: true, force: true }); }
  } finally { rmSync(fakeHome, { recursive: true, force: true }); }
}));

// GF16-38: when no external audit store is configured, report AUDIT-MANIFEST-EXPORT-NOT-CONFIGURED (informational) without an open failure/gap.
test("GF16-38: publication-readback record emits AUDIT-MANIFEST-EXPORT-NOT-CONFIGURED (no openItems) when no audit store is configured", () => fixtureAsync(async (context) => {
  const emptyHome = mkdtempSync(join(tmpdir(), "gf16-38-home-"));
  try {
    await withBundle(context);
    const env = { ...process.env, HOME: emptyHome, USERPROFILE: emptyHome };
    delete env.PIPELINE_AUDIT_STORE;
    const done = spawnSync(process.execPath, [SCRIPT, "record", "--root", context.root, "--remote", "publish", "--destination", DESTINATION], { encoding: "utf8", env });
    assert.equal(done.status, 0, done.stdout);
    const parsed = JSON.parse(done.stdout);
    assert.equal(Object.hasOwn(parsed, "openItems"), false, `unconfigured store should not emit openItems: ${JSON.stringify(parsed.openItems)}`);
    assert.equal(parsed.runAuditManifest?.export?.code, "AUDIT-MANIFEST-EXPORT-NOT-CONFIGURED");
  } finally { rmSync(emptyHome, { recursive: true, force: true }); }
}));

test("C91-3b: ls-remote uses non-interactive BatchMode=yes/GIT_TERMINAL_PROMPT=0 env helper and verified readback flags stale Push: not done in docs/state.md", async () => {
  const mod = await import("./publication-readback.mjs");
  assert.equal(typeof mod.nonInteractiveLsRemoteEnv, "function", "publication-readback.mjs must export nonInteractiveLsRemoteEnv");

  const defaultEnv = mod.nonInteractiveLsRemoteEnv({ PATH: "/usr/bin" });
  assert.equal(defaultEnv.GIT_TERMINAL_PROMPT, "0");
  assert.equal(defaultEnv.GIT_SSH_COMMAND, "ssh -o BatchMode=yes");

  const preservedEnv = mod.nonInteractiveLsRemoteEnv({ PATH: "/usr/bin", GIT_SSH_COMMAND: "ssh -i /custom" });
  assert.equal(preservedEnv.GIT_TERMINAL_PROMPT, "0");
  assert.equal(preservedEnv.GIT_SSH_COMMAND, "ssh -i /custom");

  const withSshOption = mod.nonInteractiveLsRemoteEnv({ PATH: "/usr/bin" }, { hasSshOption: true });
  assert.equal(withSshOption.GIT_TERMINAL_PROMPT, "0");
  assert.equal(withSshOption.GIT_SSH_COMMAND, undefined);

  const savedGitSsh = process.env.GIT_SSH_COMMAND;
  delete process.env.GIT_SSH_COMMAND;
  try {
    fixture((context) => {
      const seenEnvs = [];
      const fakeHome = mkdtempSync(join(tmpdir(), "c91-3b-home-"));
      try {
        const lsRemoteSpawn = (_cmd, _args, opts) => {
          seenEnvs.push(opts?.env);
          return { status: 0, stdout: `${context.head}\t${DESTINATION}\n`, stderr: "" };
        };
        const noDoc = recordPublicationReadback({ root: context.root, remote: "publish", destination: DESTINATION }, { lsRemoteSpawn, homedirFn: () => fakeHome, configuredSshCommand: null });
        assert.equal(noDoc.exitCode, 0);
        assert.equal(seenEnvs[0]?.GIT_TERMINAL_PROMPT, "0");
        assert.equal(seenEnvs[0]?.GIT_SSH_COMMAND, "ssh -o BatchMode=yes");
        assert.equal(Object.hasOwn(noDoc.result, "handoverRefresh"), false);

        const statePath = join(context.root, "docs", "state.md");
        mkdirSync(join(context.root, "docs"), { recursive: true });
        const staleContent = "# State\n\n**Push:** not done by the close. Publication and push are separate human-gated steps.\n";
        writeFileSync(statePath, staleContent);
        const staleReadback = record(context);
        assert.equal(staleReadback.exitCode, 0);
        assert.equal(staleReadback.result.status, "confirmed");
        assert.equal(staleReadback.result.handoverRefresh?.path, "docs/state.md");
        assert.match(staleReadback.result.handoverRefresh?.nextStep ?? "", /pipeline-state\.mjs update-public-handover/u);
        assert.equal(readFileSync(statePath, "utf8"), staleContent, "readback must never mutate docs/state.md");

        writeFileSync(statePath, "# State\n\n**Push:** confirmed.\n");
        const freshReadback = record(context);
        assert.equal(freshReadback.exitCode, 0);
        assert.equal(Object.hasOwn(freshReadback.result, "handoverRefresh"), false);

        writeFileSync(statePath, staleContent);
        context.commit("ahead.txt");
        const aheadReadback = record(context);
        assert.equal(aheadReadback.exitCode, 0);
        assert.equal(aheadReadback.result.status, "local-ahead");
        assert.equal(Object.hasOwn(aheadReadback.result, "handoverRefresh"), false);
      } finally { rmSync(fakeHome, { recursive: true, force: true }); }
    });
  } finally {
    if (savedGitSsh === undefined) delete process.env.GIT_SSH_COMMAND;
    else process.env.GIT_SSH_COMMAND = savedGitSsh;
  }
});

// C102-W4-SSH-READBACK: respect configured core.sshCommand and GIT_SSH in nonInteractiveLsRemoteEnv and remoteCommit.
test("C102-W4: nonInteractiveLsRemoteEnv respects OpenSSH core.sshCommand, quoted paths, existing BatchMode, non-OpenSSH wrappers, metacharacters, and GIT_SSH", () => {
  const { nonInteractiveLsRemoteEnv } = pushPrepareCore;

  const winOpenSsh = nonInteractiveLsRemoteEnv({ PATH: "/usr/bin" }, { configuredSshCommand: "C:/Windows/System32/OpenSSH/ssh.exe" });
  assert.equal(winOpenSsh.GIT_TERMINAL_PROMPT, "0");
  assert.equal(winOpenSsh.GIT_SSH_COMMAND, "C:/Windows/System32/OpenSSH/ssh.exe -o BatchMode=yes");

  const winBackslash = nonInteractiveLsRemoteEnv({ PATH: "/usr/bin" }, { configuredSshCommand: "C:\\Windows\\System32\\OpenSSH\\ssh.exe" });
  assert.equal(winBackslash.GIT_SSH_COMMAND, "C:\\Windows\\System32\\OpenSSH\\ssh.exe -o BatchMode=yes");

  const quotedSpaces = nonInteractiveLsRemoteEnv({ PATH: "/usr/bin" }, { configuredSshCommand: "\"C:/Program Files/OpenSSH/ssh.exe\"" });
  assert.equal(quotedSpaces.GIT_SSH_COMMAND, "\"C:/Program Files/OpenSSH/ssh.exe\" -o BatchMode=yes");

  const sshWithFlags = nonInteractiveLsRemoteEnv({ PATH: "/usr/bin" }, { configuredSshCommand: "ssh -i ~/.ssh/id_ed25519" });
  assert.equal(sshWithFlags.GIT_SSH_COMMAND, "ssh -i ~/.ssh/id_ed25519 -o BatchMode=yes");

  const withBatchMode = nonInteractiveLsRemoteEnv({ PATH: "/usr/bin" }, { configuredSshCommand: "C:/Windows/System32/OpenSSH/ssh.exe -o BatchMode=yes" });
  assert.equal(withBatchMode.GIT_SSH_COMMAND, undefined);

  const withBatchModeLower = nonInteractiveLsRemoteEnv({ PATH: "/usr/bin" }, { configuredSshCommand: "ssh -o batchmode=no" });
  assert.equal(withBatchModeLower.GIT_SSH_COMMAND, undefined);

  const nonOpenSsh = nonInteractiveLsRemoteEnv({ PATH: "/usr/bin" }, { configuredSshCommand: "plink.exe" });
  assert.equal(nonOpenSsh.GIT_SSH_COMMAND, undefined);

  const nonOpenSshQuoted = nonInteractiveLsRemoteEnv({ PATH: "/usr/bin" }, { configuredSshCommand: "\"C:/Program Files/PuTTY/plink.exe\" -batch" });
  assert.equal(nonOpenSshQuoted.GIT_SSH_COMMAND, undefined);

  const withMeta = nonInteractiveLsRemoteEnv({ PATH: "/usr/bin" }, { configuredSshCommand: "ssh -v; echo hi" });
  assert.equal(withMeta.GIT_SSH_COMMAND, undefined);

  const withEndOfOpts = nonInteractiveLsRemoteEnv({ PATH: "/usr/bin" }, { configuredSshCommand: "ssh -v --" });
  assert.equal(withEndOfOpts.GIT_SSH_COMMAND, undefined);

  const withGitSsh = nonInteractiveLsRemoteEnv({ PATH: "/usr/bin", GIT_SSH: "/usr/local/bin/my-ssh" });
  assert.equal(withGitSsh.GIT_TERMINAL_PROMPT, "0");
  assert.equal(withGitSsh.GIT_SSH, "/usr/local/bin/my-ssh");
  assert.equal(withGitSsh.GIT_SSH_COMMAND, undefined);

  const withGitSshAndConfigured = nonInteractiveLsRemoteEnv({ PATH: "/usr/bin", GIT_SSH: "/usr/local/bin/my-ssh" }, { configuredSshCommand: "ssh" });
  assert.equal(withGitSshAndConfigured.GIT_SSH_COMMAND, undefined);

  const withExistingCmd = nonInteractiveLsRemoteEnv({ PATH: "/usr/bin", GIT_SSH_COMMAND: "ssh -i /custom" }, { configuredSshCommand: "C:/Windows/System32/OpenSSH/ssh.exe" });
  assert.equal(withExistingCmd.GIT_SSH_COMMAND, "ssh -i /custom");
});

test("C102-W4: readConfiguredSshCommand reads real git config core.sshCommand and honors deps seams", () => fixture((context) => {
  assert.equal(typeof pushPrepareCore.readConfiguredSshCommand, "function");
  const isolatedHome = mkdtempSync(join(tmpdir(), "c102-w4-cfg-"));
  try {
    const emptyGlobal = join(isolatedHome, "empty.gitconfig");
    writeFileSync(emptyGlobal, "");
    const isolatedEnv = { ...process.env, GIT_CONFIG_GLOBAL: emptyGlobal, GIT_CONFIG_NOSYSTEM: "1" };

    assert.equal(pushPrepareCore.readConfiguredSshCommand(context.root, { configuredSshCommand: null }), null);
    assert.equal(pushPrepareCore.readConfiguredSshCommand(context.root, { configuredSshCommand: "  ssh -i /k  " }), "ssh -i /k");
    assert.equal(pushPrepareCore.readConfiguredSshCommand(context.root, { configuredSshCommand: "   " }), null);
    assert.equal(pushPrepareCore.readConfiguredSshCommand(context.root, { configuredSshCommand: "ssh\necho hi" }), null);
    assert.equal(pushPrepareCore.readConfiguredSshCommand(context.root, { gitConfigSpawn: () => ({ status: 1, stdout: "", stderr: "" }) }), null);

    assert.equal(pushPrepareCore.readConfiguredSshCommand(context.root, { env: isolatedEnv }), null);
    context.git("config", "core.sshCommand", "C:/Windows/System32/OpenSSH/ssh.exe");
    assert.equal(pushPrepareCore.readConfiguredSshCommand(context.root, { env: isolatedEnv }), "C:/Windows/System32/OpenSSH/ssh.exe");
  } finally { rmSync(isolatedHome, { recursive: true, force: true }); }
}));

test("C102-W4: remoteCommit and recordPublicationReadback respect real core.sshCommand, GIT_SSH, and ssh-key pushTransport precedence", () => fixture((context) => {
  const fakeHome = mkdtempSync(join(tmpdir(), "c102-w4-home-"));
  try {
    const emptyGlobal = join(fakeHome, "empty.gitconfig");
    writeFileSync(emptyGlobal, "");
    const baseEnv = { ...process.env, GIT_CONFIG_GLOBAL: emptyGlobal, GIT_CONFIG_NOSYSTEM: "1" };
    delete baseEnv.GIT_SSH_COMMAND;
    delete baseEnv.GIT_SSH;

    const calls = [];
    const lsRemoteSpawn = (cmd, args, opts) => {
      calls.push({ cmd, args, env: opts?.env });
      return { status: 0, stdout: `${context.head}\t${DESTINATION}\n`, stderr: "" };
    };

    context.git("config", "core.sshCommand", "\"C:/Program Files/OpenSSH/ssh.exe\"");
    const quotedReadback = recordPublicationReadback(
      { root: context.root, remote: "publish", destination: DESTINATION },
      { lsRemoteSpawn, homedirFn: () => fakeHome, env: baseEnv },
    );
    assert.equal(quotedReadback.exitCode, 0);
    assert.equal(calls[0].env?.GIT_TERMINAL_PROMPT, "0");
    assert.equal(calls[0].env?.GIT_SSH_COMMAND, "\"C:/Program Files/OpenSSH/ssh.exe\" -o BatchMode=yes");

    context.git("config", "core.sshCommand", "plink.exe");
    const plinkReadback = recordPublicationReadback(
      { root: context.root, remote: "publish", destination: DESTINATION },
      { lsRemoteSpawn, homedirFn: () => fakeHome, env: baseEnv },
    );
    assert.equal(plinkReadback.exitCode, 0);
    assert.equal(calls[1].env?.GIT_SSH_COMMAND, undefined);

    let gitConfigCalls = 0;
    const withGitSsh = pushPrepareCore.remoteCommit(context.root, "publish", DESTINATION, {
      lsRemoteSpawn,
      homedirFn: () => fakeHome,
      env: { ...baseEnv, GIT_SSH: "/usr/bin/custom-ssh" },
      gitConfigSpawn: () => { gitConfigCalls += 1; return { status: 0, stdout: "ssh\n" }; },
    });
    assert.equal(withGitSsh, context.head);
    assert.equal(gitConfigCalls, 0);
    assert.equal(calls[2].env?.GIT_SSH_COMMAND, undefined);
    assert.equal(calls[2].env?.GIT_SSH, "/usr/bin/custom-ssh");

    context.git("config", "core.sshCommand", "C:/Windows/System32/OpenSSH/ssh.exe");
    mkdirSync(join(fakeHome, ".agent-pipeline"), { recursive: true });
    const keyPath = join(fakeHome, ".ssh", "id_c102_w4");
    writeFileSync(join(fakeHome, ".agent-pipeline", "machine.json"), JSON.stringify({
      schema: "pipeline.machine-plane.v1", poKeyDirectory: null, pushApprovalDefault: "signature", routing: null, language: null, session: null, usage: null, updatedAt: "2026-12-05T00:00:00.000Z",
      pushTransport: { publish: { kind: "ssh-key", reference: keyPath } },
    }));
    const transportPrecedence = recordPublicationReadback(
      { root: context.root, remote: "publish", destination: DESTINATION },
      { lsRemoteSpawn, homedirFn: () => fakeHome, env: baseEnv, gitConfigSpawn: () => { gitConfigCalls += 1; return { status: 0, stdout: "ssh\n" }; } },
    );
    assert.equal(transportPrecedence.exitCode, 0);
    assert.equal(gitConfigCalls, 0);
    const sshArgIndex = calls[3].args.indexOf("-c");
    assert.ok(sshArgIndex >= 0);
    assert.equal(calls[3].args[sshArgIndex + 1], `core.sshCommand=ssh -i ${keyPath} -o IdentitiesOnly=yes`);
    assert.equal(calls[3].env?.GIT_SSH_COMMAND, undefined);
  } finally { rmSync(fakeHome, { recursive: true, force: true }); }
}));

test("C106-S1: publication-readback-core uses spawnSyncClosed and surfaces PRB-REPOSITORY-UNREADABLE with host-route retry note on EPERM/EACCES", async () => {
  const core = await import("../lib/publication-readback-core.mjs");
  const coreSource = readFileSync(new URL("../lib/publication-readback-core.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(coreSource, /import\s*\{\s*spawnSync\s*\}\s*from\s*["']node:child_process["']/u);
  assert.match(coreSource, /spawnSyncClosed/u);

  fixture((context) => {
    for (const code of ["EPERM", "EACCES"]) {
      const epermSpawn = () => ({ status: null, stdout: "", stderr: "", error: Object.assign(new Error(`spawnSync git ${code}`), { code }) });
      const recorded = record(context, { gitSpawn: epermSpawn });
      assert.equal(recorded.exitCode, 1);
      assert.equal(recorded.result.code, "PRB-REPOSITORY-UNREADABLE");
      assert.match(recorded.result.repair, /sandbox|host/iu);
      assert.match(recorded.result.repair, new RegExp(code, "u"));

      const inspected = core.inspectPublicationReadback({ root: context.root }, { gitSpawn: epermSpawn });
      assert.equal(inspected.exitCode, 1);
      assert.equal(inspected.result.code, "PRB-REPOSITORY-UNREADABLE");
      assert.match(inspected.result.repair, /sandbox|host/iu);

      const prMerged = core.recordPrMergeReadback({
        root: context.root,
        remote: "publish",
        headRef: "refs/heads/feat-x",
        baseRef: "refs/heads/main",
        headCommit: context.head,
        mergeCommit: context.head,
        prNumber: 1,
        mergeMethod: "merge",
        remoteBranchDeleted: false,
      }, { gitSpawn: epermSpawn });
      assert.equal(prMerged.exitCode, 1);
      assert.equal(prMerged.result.code, "PRB-REPOSITORY-UNREADABLE");
      assert.match(prMerged.result.repair, /sandbox|host/iu);
    }

    context.commit("two.txt");
    const ancestorFailure = record(context, {
      gitSpawn: (cmd, args, opts) => {
        if (args.includes("merge-base")) {
          return { status: null, stdout: "", stderr: "", error: Object.assign(new Error("spawnSync git EPERM"), { code: "EPERM" }) };
        }
        return spawnSync(cmd, args, { ...opts, stdio: ["ignore", "pipe", "pipe"] });
      },
    });
    assert.equal(ancestorFailure.exitCode, 1);
    assert.equal(ancestorFailure.result.code, "PRB-REPOSITORY-UNREADABLE");
    assert.match(ancestorFailure.result.repair, /sandbox|host/iu);
  });
});
