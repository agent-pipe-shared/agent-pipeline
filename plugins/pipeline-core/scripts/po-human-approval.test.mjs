#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * po-human-approval.test.mjs — first test coverage for scripts/po-human-approval.mjs,
 * scoped to the new `sign-intent` subcommand only (NOVA-PO-SIGN-HELPER-1), plus the
 * plain-language pre-signature confirmation gate added on top of it in
 * NOVA-PO-CONFIRM-1. The pre-existing setup/prepare/approve/verify branches and their
 * -critical/-all variants are intentionally left uncovered here: `sign-intent` is
 * request-shape-agnostic (no --feature-id/--kind/request-file dependency at all), so
 * this suite proves only that it signs an already-computed 64-hex-char intent digest
 * with the same OpenSSL/proof-shape discipline the existing `approve` branch already
 * uses, and that neither branch can reach OpenSSL without an explicit, injected
 * confirmation. `approve`/`approve-critical` share the exact same
 * `requireExplicitConfirmation` gate exercised below; their own request-fixture setup
 * is covered elsewhere (plugins/pipeline-core/lib/threat-model-approval-request.test.mjs).
 *
 * ONECMD-1 widened this suite to the critical-action path: the single-invocation
 * `authorize-critical` command (prepare + sign in one transaction, so no request
 * left on disk by an earlier preparation can be the thing that gets signed), the
 * disclosure it prints before the passphrase prompt, and the field-naming
 * validation errors the two-step `prepare-critical` now returns. The two-step flow
 * is characterised here too, because both halves were refactored onto the shared
 * request-construction and signing helpers the new command uses.
 *
 * GF-105 widened it further to `authorizeCriticalPushCommand`, the bounded,
 * copy-safe RENDERING of that same `authorize-critical` command for a push
 * approval -- construction and rendering only, never anything that touches key
 * material or the signing flow itself.
 *
 * WP-K-AC05-REWORK1 adds a second scope to this file: the `*-fork-disposition`
 * commands (ADR-0072). Their central proof is deliberately end-to-end rather
 * than shape-level — a request this CLI builds, signed by a real OpenSSL round
 * trip, must be accepted by the store's OWN verifier (`authorizeForkDisposition`
 * via `recoverPortableGovernanceProjection`), because "the command runs" is
 * exactly what the previous, unusable `prepare-critical --kind
 * governance-fork-disposition` route could also claim. One regression test
 * pins that `push`/`deploy`/`publication` keep composing the same request from
 * the real candidate and real repository file bytes.
 *
 * WP-K-AC05-REWORK2 adds what that round left open: the OLD route
 * (`prepare-critical --kind governance-fork-disposition`) still parsed, still
 * built the unverifiable request, and wrote it over the correct command's own
 * artifact. Its refusal is proven below against a prepared, valid request — the
 * file must survive byte-identical — and the public half of the ceremony is
 * exercised through `po-approval-gate.mjs`, the script the lifecycle guard
 * allowlists as agent-executable, rather than only through the human-terminal
 * entry point.
 */
import assert from "node:assert/strict";
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";

import { authorizeCriticalActionCommand, authorizeCriticalPushCommand, criticalScratchArtifactPaths, describeArchitectureInheritedSourcesRequest, keyDirectoryUnsetFinding, outside, parseHumanArgs as parseHumanArgsUnguarded, persistExplicitDirectoryIntoMachinePlane, poHumanApprovalSetupCommand, readPoHumanApprovalAuthority, resolvePoKeyDirectory, runForkDispositionApproval as runForkDispositionApprovalUnguarded, runHumanApproval as runHumanApprovalUnguarded } from "./po-human-approval.mjs";
import { organizationArchitectureConfigIntentSha256 } from "../lib/organization-architecture-source-store.mjs";
import { resolveOpensslExecutable, spawnOpenssl } from "./po-human-approval-part-2.mjs";
import { run as runApprovalGate } from "./po-approval-gate.mjs";
import { canonical, createPoApprovalIntent, PO_APPROVAL_PROOF_SCHEMA, verifyPoApprovalProof } from "../lib/po-approval-proof.mjs";
import { GIT_NULL_DEVICE } from "../lib/git-null-device.mjs";
import { createSbomOverrideRequest } from "../lib/sbom-override-authority.mjs";
import * as faRecord from "../lib/close-acceptance-record.mjs";

/**
 * ALF-C-W2-03D: where the fixtures of this suite live.
 *
 * On native Windows the OS temporary root's DACL grants other principals mutation rights, which the
 * owned-authority ancestor inspection (createWindowsOwnedAuthorityDirectory, run when a ceremony opens
 * its private state under the fixture repository's .git) correctly refuses as WIN-AUTH-ANCESTOR-MUTATION.
 * Production assurance is untouched; the fixtures move instead. Every fixture directory therefore lives
 * under ONE per-process subdirectory of this repository's own gitignored scratch/ tree
 * (fixtureTemp), created on first use and removed when the file's tests end (after hook, plus an exit
 * hook for an abnormal end). Nothing here is rooted in the OS temporary directory EXCEPT the
 * fixtures production itself demands lie OUTSIDE EVERY repository (outsideRepositoryTemp): the fixture
 * homes (the readiness probe takes its working directory from the home and refuses one with a `.git`
 * ancestor -- outsideEveryRepository, po-human-approval.mjs), the PO key directories handed to
 * set-po-key-directory (it refuses a path inside any repository) and the injected probe temp roots.
 * This repository's scratch/ lives inside its own checkout, so those can never be placed there.
 *
 * Containment: GIT_CEILING_DIRECTORIES is pinned to the per-process root for this whole process, so no
 * git process started from a plain fixture directory can ever ascend to (and discover, read or commit to)
 * this project's own checkout; every fixture that reaches a git-backed verb is additionally a real,
 * contained checkout made by initFixtureGitRepository below.
 */
const FIXTURE_SCRATCH_ROOT = join(fileURLToPath(new URL("../../../scratch/", import.meta.url)), `po-human-approval-fixtures-${process.pid}`);
mkdirSync(FIXTURE_SCRATCH_ROOT, { recursive: true });
process.env.GIT_CEILING_DIRECTORIES = realpathSync(FIXTURE_SCRATCH_ROOT);
function fixtureTemp(prefix) {
  mkdirSync(FIXTURE_SCRATCH_ROOT, { recursive: true });
  return mkdtempSync(join(FIXTURE_SCRATCH_ROOT, prefix));
}
function outsideRepositoryTemp(prefix) {
  return mkdtempSync(join(realpathSync(tmpdir()), prefix));
}
function removeFixtureScratchRoot() {
  try { rmSync(FIXTURE_SCRATCH_ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* best effort: the root is gitignored and per-process */ }
}
after(removeFixtureScratchRoot);
process.on("exit", removeFixtureScratchRoot);

/**
 * R7-6-T9 safety audit (decision AC): `setup --directory` and `set-po-key-directory` WRITE the
 * machine-wide plane at `<home>/.agent-pipeline/machine.json`, so no case in this file may reach the
 * real home. Every `runHumanApproval` / `parseHumanArgs` call below that injects no `homedirFn`
 * (all the `setup --directory` cases that used to run against the host's real home among them)
 * therefore gets a fixture home OUTSIDE every repository (the sign-intent probe needs one), emptied
 * before each call so no plane leaks from one case into another. A case that injects its own
 * `homedirFn` (every multi-step case, to keep its plane between calls) is passed through unchanged.
 */
const DEFAULT_FIXTURE_HOME = outsideRepositoryTemp("po-human-approval-default-home-");
process.on("exit", () => rmSync(DEFAULT_FIXTURE_HOME, { recursive: true, force: true }));
function withFixtureHome(dependencies = {}) {
  if (dependencies.homedirFn !== undefined) return dependencies;
  rmSync(join(DEFAULT_FIXTURE_HOME, ".agent-pipeline"), { recursive: true, force: true });
  return { ...dependencies, homedirFn: () => DEFAULT_FIXTURE_HOME };
}
/**
 * TR-S1-T3 (Ruling 78): the central encrypted-key lever. After TR-S1-F, every verb that reads the
 * registered PO key refuses a key that is not passphrase-protected, so a fixture key is no longer
 * "an unencrypted keyFixture() key". Rather than ~60 per-case edits, this wrapper acts on each call
 * that reads a key. It finds the key directory the way production does (resolvePoKeyDirectory: flag,
 * environment, machine plane, legacy store) and, for setup --existing-key, the source key. Then:
 *  1. an UNENCRYPTED po-private.pem is re-encrypted IN PLACE with LEVER_PASSPHRASE, from the SAME
 *     keypair (po-public.pem, trust-policy.json and the committed trust anchors stay valid);
 *  2. `isTTY: true` is injected unless the case set its own (an encrypted key needs an attended
 *     terminal, po-human-approval.mjs assertAttendedTerminalWhenPassphraseKey);
 *  3. the spawn seam (the case's own, else real spawnSync) gets `-passin pass:<LEVER_PASSPHRASE>`
 *     placed right after the subcommand of every openssl call that names the key (production has no -passin; real OpenSSL would
 *     prompt). Stubs that sign or derive with node:crypto (r76Spy, fakeSetupSpawn) honour `-passin`.
 * Nothing is injected unless a key encrypted under LEVER_PASSPHRASE was found, so keys of other
 * passphrases (encryptedKeyFixture), trap files and absent keys behave exactly as before. A case whose
 * SUBJECT is the unencrypted key opts out with plainKey(dependencies); tr1Spawn spawns carry the same
 * marker (the TR-S1-T pins' own setup helper). The original readFileSync is captured so the R7-6
 * "trap key is never opened" filesystem spy cannot see the lever.
 */
const LEVER_PASSPHRASE = "tr-s1-t3-lever-fixture-passphrase";
const KEEP_KEY_PLAIN = Symbol("tr-s1-t3-keep-key-plain");
const plainKey = (dependencies = {}) => ({ ...dependencies, [KEEP_KEY_PLAIN]: true });
const LEVER_VERBS = new Set(["setup", "sign-intent", "authorize-critical", "approve", "approve-critical", "approve-fork-disposition"]);
const leverReadFile = readFileSync;
function leverKeyPaths(argv, dependencies) {
  if (!LEVER_VERBS.has(argv[0])) return [];
  const flag = (name) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : undefined; };
  const paths = [];
  try {
    const found = resolvePoKeyDirectory({ explicit: flag("--directory"), repoRoot: flag("--repo-root"), dependencies });
    if (found.status === "resolved" && typeof found.directory === "string") paths.push(join(found.directory, "po-private.pem"));
  } catch { /* an unresolvable directory has no key for the lever to touch */ }
  const source = argv[0] === "setup" ? flag("--existing-key") : undefined;
  if (typeof source === "string" && source !== "") paths.push(resolve(source));
  return paths.filter((path) => existsSync(path));
}
function applyKeyLever(argv, dependencies) {
  if (dependencies[KEEP_KEY_PLAIN] === true || dependencies.spawn?.[KEEP_KEY_PLAIN] === true) return dependencies;
  const keyPaths = leverKeyPaths(argv, dependencies);
  let engaged = false;
  for (const keyPath of keyPaths) {
    let pem;
    try { pem = leverReadFile(keyPath, "utf8"); } catch { continue; }
    if (pem.includes("-----BEGIN PRIVATE KEY-----")) {
      writeFileSync(keyPath, createPrivateKey(pem).export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: LEVER_PASSPHRASE }));
      engaged = true;
    } else if (pem.includes("-----BEGIN ENCRYPTED PRIVATE KEY-----")) {
      try { createPrivateKey({ key: pem, format: "pem", passphrase: LEVER_PASSPHRASE }); engaged = true; } catch { /* encrypted under the case's own passphrase: leave it alone */ }
    }
  }
  if (!engaged) return dependencies;
  const base = dependencies.spawn ?? spawnSync;
  const spawn = (executable, args, options) => {
    const list = Array.isArray(args) ? args : [];
    const namesKey = executable === "openssl" && !list.includes("-passin")
      && list.some((entry) => /po-private\.pem$/u.test(String(entry)) || keyPaths.includes(resolve(String(entry))));
    const closedStdin = options?.stdio === "inherit"
      ? ["ignore", "inherit", "inherit"]
      : (Array.isArray(options?.stdio)
        ? ["ignore", options.stdio[1] ?? "pipe", options.stdio[2] ?? "pipe"]
        : ["ignore", "pipe", "pipe"]);
    // C76 CI-G10: `-passin` directly after the subcommand; appended last, the macOS runner's OpenSSL still opened its console prompt.
    // C77 CI-77-3: close stdin ("ignore") while preserving stdout/stderr so OpenSSL 4.1.0 ui_open_session() avoids EOPNOTSUPP=102 on inherited sockets.
    return base(
      executable,
      namesKey ? [list[0], "-passin", `pass:${LEVER_PASSPHRASE}`, ...list.slice(1)] : args,
      namesKey ? { ...options, stdio: closedStdin } : options,
    );
  };
  return { ...dependencies, isTTY: dependencies.isTTY ?? true, spawn, [LEVER_ENGAGED]: true };
}
/**
 * TR-S1-T4 disclosure adapter (Ruling 83). Opt-in per case with disclosureChannel(carrier); acts only when the case
 * is marked AND applyKeyLever re-encrypted its key (LEVER_ENGAGED). The lists of what moved (the five cases whose
 * "subject retired by TR-S1 (Ruling 78)", the 16 whose "channel moved from prompt to stdout disclosure (Ruling 83)",
 * the literal-word measurement) live in the TR-S1-T pin header further down this file, next to amendment A4.
 */
const LEVER_ENGAGED = Symbol("tr-s1-t4-lever-engaged");
const DISCLOSURE_CHANNEL = Symbol("tr-s1-t4-disclosure-channel");
const disclosureChannel = (carrier = {}) => { carrier[DISCLOSURE_CHANNEL] = true; return carrier; };
function callWithLever(argv, dependencies, unguarded) {
  const leveraged = applyKeyLever(argv, dependencies);
  const marked = dependencies?.[DISCLOSURE_CHANNEL] === true || dependencies?.spawn?.[DISCLOSURE_CHANNEL] === true;
  const stub = marked && leveraged[LEVER_ENGAGED] === true ? leveraged.readConfirmation : undefined;
  if (typeof stub !== "function") return unguarded(argv, leveraged);
  const hadOwnWrite = Object.hasOwn(process.stdout, "write");
  const priorWrite = process.stdout.write;
  process.stdout.write = function disclosureCapture(chunk, ...rest) {
    stub(String(chunk));
    const done = rest.find((entry) => typeof entry === "function");
    if (done) done();
    return true;
  };
  const restore = () => {
    if (hadOwnWrite) process.stdout.write = priorWrite; else delete process.stdout.write;
  };
  let result;
  try { result = unguarded(argv, leveraged); } catch (error) { restore(); throw error; }
  // ALF-B5-AC256 (QG-04): a portable Critic export request makes runHumanApproval return a Promise (the
  // provider import finishes first, then the ceremony body writes its disclosure). The capture must stay in
  // place until that Promise settles, or the disclosure the case asserts on would go to the real stdout.
  // Every synchronous result is restored exactly as before.
  if (typeof result?.then === "function") return result.finally(restore);
  restore();
  return result;
}
const runHumanApproval = (argv, dependencies) => callWithLever(argv, withFixtureHome(dependencies), runHumanApprovalUnguarded);
const runForkDispositionApproval = async (argv, dependencies = {}) => callWithLever(argv, dependencies, runForkDispositionApprovalUnguarded);
const parseHumanArgs = (argv, dependencies) => parseHumanArgsUnguarded(argv, withFixtureHome(dependencies));

function nestedDwpSigningRequest() {
  const packageSha256 = "d".repeat(64);
  const approvalIntent = createPoApprovalIntent({ kind: "design-workflow-package", featureId: "signing-fixture",
    planSha256: "1".repeat(64), specSha256: "2".repeat(64), candidate: { commit: "a".repeat(40), tree: "b".repeat(40) },
    policyRevision: "design-workflow-package-v1", subjectSha256: packageSha256, decision: "approve" });
  return { schema: "pipeline.design-workflow-package-approval-request.v1", packagePath: "specs/signing-fixture/evidence/package.json", packageSha256, approvalIntent };
}
test("DWP nested digest transport reaches the unchanged default complete-package validator without a top-level alias", () => {
  const dirs = fixtureDirs();try {
    keyFixture(dirs.directory);mkdirSync(join(dirs.repoRoot,"scratch"));const request=nestedDwpSigningRequest();assert.equal(Object.keys(request).length,4);assert.equal(Object.hasOwn(request,"intentSha256"),false);
    writeFileSync(join(dirs.repoRoot,"scratch","dwp-request-fixture.json"),JSON.stringify(request));let confirmations=0,signs=0,fallbacks=0;
    assert.throws(()=>runHumanApproval(["sign-intent","--repo-root",dirs.repoRoot,"--directory",dirs.directory,"--request","scratch/dwp-request-fixture.json"],{readConfirmation:()=>{confirmations++;return "approve";},spawn:()=>{signs++;throw Error("unexpected signing");},describeIntentRecord:()=>{fallbacks++;throw Error("unexpected generic fallback");}}),/PO-HUMAN-REQUEST-RETIRED/);/* d02409a8a retired the design-workflow request; the refusal is PO-HUMAN-REQUEST-RETIRED */
    assert.equal(confirmations,0);assert.equal(signs,0);assert.equal(fallbacks,0);assert.equal(existsSync(join(dirs.repoRoot,"scratch","dwp-proof-fixture.json")),false);
  }finally{cleanup(dirs);}
});
test("DWP nested digest transport rejects malformed nested hashes even when a generic top-level digest exists", () => {
  const dirs=fixtureDirs();try {
    keyFixture(dirs.directory);mkdirSync(join(dirs.repoRoot,"scratch"));for(const nested of [undefined,"bad","A".repeat(64)]){
      const request=nestedDwpSigningRequest();request.intentSha256="c".repeat(64);request.approvalIntent.sha256=nested;writeFileSync(join(dirs.repoRoot,"scratch","dwp-request-malformed.json"),JSON.stringify(request));let confirmations=0,signs=0;
      assert.throws(()=>runHumanApproval(["sign-intent","--repo-root",dirs.repoRoot,"--directory",dirs.directory,"--request","scratch/dwp-request-malformed.json"],{readConfirmation:()=>{confirmations++;return "approve";},spawn:()=>{signs++;throw Error("unexpected signing");}}),/approvalIntent.sha256/);assert.equal(confirmations,0);assert.equal(signs,0);
    }
  }finally{cleanup(dirs);}
});
test("DWP nested transport cannot bypass closed request or changed intent validation before confirmation/signing",()=>{
  const dirs=fixtureDirs();try {
    keyFixture(dirs.directory);mkdirSync(join(dirs.repoRoot,"scratch"));for(const mutate of [r=>{r.intentSha256=r.approvalIntent.sha256;},r=>{r.approvalIntent.sha256="e".repeat(64);},r=>{r.packageSha256="f".repeat(64);},r=>{r.approvalIntent.value.decision="reject";}]){
      const request=nestedDwpSigningRequest();mutate(request);writeFileSync(join(dirs.repoRoot,"scratch","dwp-request-changed.json"),JSON.stringify(request));let confirmations=0,signs=0;
      assert.throws(()=>runHumanApproval(["sign-intent","--repo-root",dirs.repoRoot,"--directory",dirs.directory,"--request","scratch/dwp-request-changed.json"],{readConfirmation:()=>{confirmations++;return "approve";},spawn:()=>{signs++;throw Error("unexpected signing");}}),/PO-HUMAN-REQUEST-RETIRED/);/* d02409a8a retired the design-workflow request */assert.equal(confirmations,0);assert.equal(signs,0);assert.equal(existsSync(join(dirs.repoRoot,"scratch","dwp-proof-changed.json")),false);
    }
  }finally{cleanup(dirs);}
});

test("AC-19 inherited source signing disclosure binds every source and rejects drift", () => {
  const dirs = fixtureDirs();
  try {
    mkdirSync(join(dirs.repoRoot, "project"), { recursive: true });
    const subject = { schema: "pipeline.organization-architecture-config.v1", expectedPriorSha256: null,
      sources: [{ sourceId: "team-architecture", layer: "team", required: true,
        trustAnchor: { keyReference: "team-adr-key", publicKeySha256: "a".repeat(64) } }] };
    const intentSha256 = organizationArchitectureConfigIntentSha256(subject);
    const request = { schema: "pipeline.organization-architecture-config-request.v1", subject, intentSha256 };
    const disclosure = describeArchitectureInheritedSourcesRequest(request, intentSha256, dirs.repoRoot);
    assert.equal(disclosure.resolved, true);
    assert.match(disclosure.lines.join("\n"), /team-architecture \| team \| mandatory/u);
    assert.match(disclosure.lines.join("\n"), /does not sign the source contents/u);
    assert.equal(describeArchitectureInheritedSourcesRequest({ ...request,
      subject: { ...subject, sources: [{ ...subject.sources[0], required: false }] } }, intentSha256, dirs.repoRoot), null);
    assert.equal(describeArchitectureInheritedSourcesRequest({ ...request, unexplained: true }, intentSha256, dirs.repoRoot), null);
    writeFileSync(join(dirs.repoRoot, "project", "architecture-inherited-sources.json"), "changed\n");
    assert.equal(describeArchitectureInheritedSourcesRequest(request, intentSha256, dirs.repoRoot), null);
  } finally { cleanup(dirs); }
});

test("AC-19 sign-intent presents the exact inherited registry before signing", {
  skip: spawnSync("openssl", ["version"], { stdio: "pipe" }).status !== 0
    ? "requires the production OpenSSL binary" : false,
}, () => {
  const dirs = fixtureDirs();
  try {
    keyFixture(dirs.directory);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    mkdirSync(join(dirs.repoRoot, "scratch"), { recursive: true });
    mkdirSync(join(dirs.repoRoot, "project"), { recursive: true });
    const subject = { schema: "pipeline.organization-architecture-config.v1", expectedPriorSha256: null,
      sources: [{ sourceId: "organization-adrs", layer: "organization", required: true,
        trustAnchor: { keyReference: "org-adr-owner", publicKeySha256: "b".repeat(64) } }] };
    const intentSha256 = organizationArchitectureConfigIntentSha256(subject);
    const path = "scratch/architecture-inherited-sources-request-fixture.json";
    writeFileSync(join(dirs.repoRoot, path), `${JSON.stringify({
      schema: "pipeline.organization-architecture-config-request.v1", subject, intentSha256,
    })}\n`);
    const prompts = [];
    const result = runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot,
      "--directory", dirs.directory, "--request", path], disclosureChannel({
      readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; },
    }));
    assert.equal(result.ok, true);
    assert.equal(result.intentSha256, intentSha256);
    assert.match(prompts[0], /organization-adrs \| organization \| mandatory/u);
    assert.match(prompts[0], /does not sign the source contents/u);
  } finally { cleanup(dirs); }
});
import { PORTABLE_AGY_AUTHORSHIP_SUBJECT_SCHEMA, portableAgyAuthorshipExportPath,
  portableAgyAuthorshipIntent, portableAgyAuthorshipRequest } from "../lib/portable-agy-authorship-export.mjs";
import { PORTABLE_CRITIC_EXPORT_SUBJECT_SCHEMA, portableCriticExportRequest } from "../lib/portable-critic-export.mjs";
import { CRITICAL_ACTION_KINDS, criticalActionSha256, criticalActionSubjectSha256, createCriticalActionApprovalRequest, verifyCriticalActionApprovalRequest } from "../lib/critical-action-approval-request.mjs";
import {
  HGO_SIGNATURE_REASON,
  planHumanGuardOverride,
  prepareHumanGuardOverrideAuthorization,
  prepareHumanGuardOverrideForSignature,
  recordHumanGuardDenial,
} from "../lib/human-guard-override.mjs";
import { CARD_END_LINE } from "../lib/critical-action-approval-card.mjs";
import { MACHINE_PLANE_SCHEMA, readMachinePlane, writeMachinePlane } from "../lib/machine-plane.mjs";
import { derivePoGateRepositoryFingerprint } from "../lib/po-gate-authority.mjs";
// Namespace import ON PURPOSE (same reason as in lib/guard-maintenance-window.test.mjs):
// a not-yet-existing named export must fail the checks that use it, not ESM linking for
// the whole suite.
import * as gmw from "../lib/guard-maintenance-window.mjs";
import { canonicalSha256, canonicalizeJson, sealGovernanceEvent } from "../lib/governance-event.mjs";
import { discoverRepository } from "../lib/worktree-lifecycle.mjs";
import { appendPortableGovernanceEvent, readLocalRepositoryFingerprint, recoverPortableGovernanceProjection } from "../lib/governance-event-store.mjs";

/**
 * The ceremony's PRODUCTION signing path shells out to `openssl pkeyutl -sign`
 * (po-human-approval.mjs:923) on purpose: the operator's private key is handed
 * to openssl and never read into this process. Tests that drive a real signature
 * therefore need the binary, and are gated on it rather than rewritten against
 * node crypto -- reimplementing the signature here would test a different thing
 * than the one that ships.
 *
 * Under CI's runner-free Core Verify the PATH holds only node/git/bash/sh, so
 * those tests report a typed skip naming the missing tool instead of a wall of
 * assertions that read like a broken ceremony (backlog:
 * pipeline.core-verify-cannot-pass-under-the-ci-trimmed-path). Everything that
 * does NOT reach the real signature -- argument parsing, fail-closed paths,
 * confirmation cancellation, disclosure text, symlink refusals -- stays active
 * on every host, and the fixture keypairs no longer need openssl at all.
 */
const opensslProbe = spawnSync("openssl", ["version"], { stdio: "pipe" });
const REQUIRES_OPENSSL = opensslProbe.error != null || opensslProbe.status !== 0
  ? "requires the openssl binary, which is not on PATH (the ceremony's production signing path shells out to it)"
  : false;

/**
 * Fixture keypair generation, in exactly the encodings openssl produces:
 * unencrypted PKCS#8 (`genpkey -algorithm ED25519`) or, with a passphrase,
 * aes-256-cbc-encrypted PKCS#8 carrying the "ENCRYPTED PRIVATE KEY" armor that
 * `isPrivateKeyPassphraseProtected` reads (`genpkey -aes-256-cbc`); the public
 * half is SPKI either way (`pkey -pubout`).
 *
 * Generated through node:crypto rather than by shelling out, because CI's
 * runner-free Core Verify step trims PATH to node/git/bash/sh and an openssl
 * fixture call fails there with a bare assertion (backlog:
 * pipeline.core-verify-cannot-pass-under-the-ci-trimmed-path). This is FIXTURE
 * material only -- what production's `setup` generates and what `sign-intent`
 * accepts is untouched.
 */
function writeEd25519KeyPair(privateKeyPath, publicKeyPath, passphrase = null) {
  const privateKeyEncoding = passphrase === null
    ? { type: "pkcs8", format: "pem" }
    : { type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase };
  const { privateKey, publicKey } = generateKeyPairSync("ed25519", {
    privateKeyEncoding,
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  writeFileSync(privateKeyPath, privateKey);
  writeFileSync(publicKeyPath, publicKey);
}

/**
 * Throwaway, unencrypted, test-only Ed25519 keypair placed directly in the fixture's
 * external directory. This is fine for a test fixture only because a test cannot
 * supply an interactive passphrase; it does not change what the real `setup`
 * command (untouched by this task) generates or accepts.
 */
function keyFixture(directory) {
  const privateKey = join(directory, "po-private.pem");
  const publicKey = join(directory, "po-public.pem");
  writeEd25519KeyPair(privateKey, publicKey);
  const publicKeyPem = readFileSync(publicKey, "utf8");
  // `authority` stays the exact 2-key {keyReference, publicKeySha256} shape every
  // trustPolicy consumer (verifyPoApprovalProof, verifyCriticalActionApprovalRequest)
  // checks with an EXACT key match -- SETUP-1's `humanName` is added only to the LOCAL
  // trust-policy.json this fixture writes to disk (the shape po-human-approval.mjs's own
  // setup/signIntentIntoProof reads and checks), never to the object tests use as a
  // trustPolicy, mirroring the production split between the local authority record and
  // the shared proof-verification contract.
  const authority = { keyReference: "sign-intent-test-key", publicKeySha256: createHash("sha256").update(publicKeyPem).digest("hex") };
  writeFileSync(join(directory, "trust-policy.json"), `${JSON.stringify({ ...authority, humanName: "Test Operator" }, null, 2)}\n`);
  return { publicKeyPem, authority };
}

/**
 * NVA-SIGNONCE-1: a passphrase-protected Ed25519 keypair, generated the same way
 * `setup`'s fresh-key-creation branch generates one in production (`openssl
 * genpkey -algorithm ED25519 -aes-256-cbc`). The only difference from that real
 * command is `-pass pass:<passphrase>` supplying the passphrase non-interactively
 * -- fine for a throwaway test fixture only (per this dispatch's hazard note: the
 * real `sign-intent` command is never invoked against a real key directory from
 * this suite; signing below goes through `fakeSignSpawn`, never real OpenSSL).
 * The resulting PEM carries the "ENCRYPTED PRIVATE KEY" PKCS#8 armor
 * `isPrivateKeyPassphraseProtected` reads.
 */
function encryptedKeyFixture(directory, passphrase) {
  const privateKey = join(directory, "po-private.pem");
  const publicKey = join(directory, "po-public.pem");
  writeEd25519KeyPair(privateKey, publicKey, passphrase);
  const privateKeyPem = readFileSync(privateKey, "utf8");
  const publicKeyPem = readFileSync(publicKey, "utf8");
  const authority = { keyReference: "sign-intent-test-key-encrypted", publicKeySha256: createHash("sha256").update(publicKeyPem).digest("hex") };
  writeFileSync(join(directory, "trust-policy.json"), `${JSON.stringify({ ...authority, humanName: "Test Operator" }, null, 2)}\n`);
  return { privateKeyPem, publicKeyPem, authority };
}

/**
 * NVA-SIGNONCE-1: intercepts exactly the `openssl pkeyutl -sign` call
 * `signIntentIntoProof` shells out to, and signs the digest itself via
 * `node:crypto` using the encrypted fixture key and the passphrase this fixture
 * already knows -- in-process, so the real interactive OpenSSL passphrase prompt
 * is never reached. Every other command this suite might reach (genpkey/pkey
 * during `setup`, not exercised by `sign-intent`) stays real, unmodified
 * `openssl`.
 */
/**
 * R7-6-T3 (D3, Spec 22.6): sign-intent's own pre-prompt probe (R7-6-F) spawns the bare name
 * openssl for a harmless version call and an Ed25519 sign/verify round trip with a throwaway key,
 * before the signing spawn. The spies below answer those probe calls with the healthy node:crypto
 * stub the R7-6 block already defines (r76Spy, exit 0, plausible stdout), so no existing case
 * depends on a real openssl on PATH and none of them changes what it asserts about the signing
 * spawn itself.
 */
function answerOpensslProbe(executable, args) {
  return r76Spy("healthy").spawn(executable, args);
}

function fakeSignSpawn(privateKeyPem, passphrase) {
  return (executable, args) => {
    // R7-6-T3 (D3): only the signing spawn (the one carrying the PO key path) is signed here with the
    // fixture key; every other openssl call -- the pre-prompt probe (version, throwaway Ed25519
    // sign/verify round trip) -- is answered by the healthy stub below, never by a real openssl.
    if (executable === "openssl" && args[0] === "pkeyutl" && args.some((entry) => /po-private\.pem/u.test(String(entry)))) {
      const inIndex = args.indexOf("-in");
      const outIndex = args.indexOf("-out");
      const rawInput = readFileSync(args[inIndex + 1]);
      const keyObject = createPrivateKey({ key: privateKeyPem, format: "pem", passphrase });
      const signature = sign(null, rawInput, keyObject);
      writeFileSync(args[outIndex + 1], signature);
      return { status: 0 };
    }
    if (executable === "openssl") return answerOpensslProbe(executable, args);
    const result = spawnSync(executable, args, { stdio: "pipe" });
    return { status: result.status };
  };
}

/**
 * ALF-C-W2-03C: every signing verb that opens a ceremony (setup, approve, approve-critical,
 * authorize-critical, sign-intent) starts with inspectSignedDescriptorCustodyRepository(repoRoot),
 * which runs discoverRepository: the root must be a REAL, physical, primary Git checkout with a HEAD
 * (WT-GIT-FAILED otherwise). A fixture repoRoot that reaches one of those verbs is therefore a
 * genuine contained repository -- `git init` plus one fixture commit -- and the custody check
 * itself runs unmodified (no fake, no resolver stub bypasses it).
 *
 * Containment: every git call here pins GIT_CEILING_DIRECTORIES to the ABSOLUTE PARENT of the fixture
 * root, so git can never discover (and therefore never init in, commit to or read) an enclosing
 * repository such as this project's own checkout, even for a fixture placed under it. The environment
 * is an allowlist with no inherited GIT_* variable, no global or system configuration, no hooks and
 * a fixed fixture identity; `init` runs in the fixture root only, and the root is proven to be its own
 * top level BEFORE the one commit is made.
 */
const FIXTURE_GIT_IDENTITY = Object.freeze({ name: "Fixture Identity", email: "fixture@example.invalid" });
function fixtureGit(repoRoot, args) {
  const root = realpathSync(repoRoot);
  const env = {
    GIT_CEILING_DIRECTORIES: dirname(root),
    GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: GIT_NULL_DEVICE, GIT_TERMINAL_PROMPT: "0",
    GIT_AUTHOR_NAME: FIXTURE_GIT_IDENTITY.name, GIT_AUTHOR_EMAIL: FIXTURE_GIT_IDENTITY.email,
    GIT_COMMITTER_NAME: FIXTURE_GIT_IDENTITY.name, GIT_COMMITTER_EMAIL: FIXTURE_GIT_IDENTITY.email,
  };
  for (const key of ["PATH", "SystemRoot", "WINDIR", "COMSPEC", "PATHEXT", "TMP", "TEMP", "TMPDIR", "LANG"]) {
    if (typeof process.env[key] === "string") env[key] = process.env[key];
  }
  const result = spawnSync("git", ["-c", `core.hooksPath=${GIT_NULL_DEVICE}`, "-c", "commit.gpgSign=false", "-C", root, ...args],
    { encoding: "utf8", env, shell: false, stdio: ["ignore", "pipe", "pipe"], timeout: 30000 });
  if (result.error || result.status !== 0) {
    throw new Error(`fixture git ${args[0]} failed (${result.status ?? result.error?.code}): ${String(result.stderr ?? "").trim().slice(0, 300)}`);
  }
  return String(result.stdout).trim();
}
function initFixtureGitRepository(repoRoot) {
  const root = realpathSync(repoRoot);
  fixtureGit(root, ["init", "-q"]);
  const fold = (path) => (process.platform === "win32" ? path.toLowerCase() : path);
  if (fold(realpathSync(fixtureGit(root, ["rev-parse", "--show-toplevel"]))) !== fold(root)) throw new Error("fixture git root is not its own top level");
  fixtureGit(root, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "fixture: initial commit"]);
  return repoRoot;
}

function fixtureDirs() {
  return {
    repoRoot: initFixtureGitRepository(fixtureTemp("po-sign-intent-repo-")),
    directory: fixtureTemp("po-sign-intent-external-"),
  };
}

function cleanup({ repoRoot, directory }) {
  rmSync(repoRoot, { recursive: true, force: true });
  rmSync(directory, { recursive: true, force: true });
}

test("terminal-template PO setup producer preserves argv and independently reads authority", () => {
  const dirs = fixtureDirs();
  try {
    const produced = poHumanApprovalSetupCommand({
      repoRoot: dirs.repoRoot, directory: dirs.directory, humanName: "Test Operator",
      keyReference: "sign-intent-test-key", launcher: "/plugin/scripts/po-human-approval.mjs",
    });
    assert.deepEqual(produced.argv, [
      "/plugin/scripts/po-human-approval.mjs", "setup", "--repo-root", dirs.repoRoot,
      "--directory", dirs.directory, "--human-name", "Test Operator",
      "--key-reference", "sign-intent-test-key",
    ]);
    keyFixture(dirs.directory);
    assert.deepEqual(
      Object.fromEntries(Object.entries(readPoHumanApprovalAuthority(dirs)).filter(([key]) => key !== "digest")),
      { status: "verified", schema: "pipeline.po-human-authority-readback.v1", code: "PO-HUMAN-AUTHORITY-READY" },
    );
  } finally { cleanup(dirs); }
});

/* ------------------------------------------------------------------ *
 * ADOPT-SIGN-T: `sign-intent --request` signs an adoption request file.
 * Encrypted PKCS#8 fixture key throughout (Ruling 78); signing goes through
 * fakeSignSpawn exactly as in NVA-SIGNONCE-1 below.
 * ------------------------------------------------------------------ */
import { setupAdoptionFixture as adoptSignSetupFixture } from "./architecture-adoption-test-fixture.mjs";
import { prepareAdoptionAuthority as adoptSignPrepare } from "../lib/architecture-adoption-authority.mjs";

/** A genuine pipeline.adoption-approval-request.v1, prepared in its own throwaway git-backed root. */
function adoptSignRequest() {
  const adoptionRoot = fixtureTemp("po-adopt-sign-root-");
  try {
    adoptSignSetupFixture(adoptionRoot);
    return adoptSignPrepare({ rootDir: adoptionRoot, decision: "approved-scoped", scope: ["src/", "docs/adr/"], rationale: "Adoption signing fixture decision", decidedAt: "2026-01-01T00:00:00.000Z", expiresAt: null, reviewDate: null, decisionRef: "ADOPT-SIGN-FIXTURE-1" });
  } finally { rmSync(adoptionRoot, { recursive: true, force: true }); }
}

test("ADOPT-SIGN-T: sign-intent --request signs an adoption request by its intent.sha256, discloses the adoption and writes the --intent-sha256 proof shape", () => {
  const dirs = fixtureDirs();
  try {
    const passphrase = "adopt-sign-fixture-passphrase";
    const { privateKeyPem, authority } = encryptedKeyFixture(dirs.directory, passphrase);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const request = adoptSignRequest();
    const intentSha256 = request.intent.sha256;
    assert.equal(request.schema, "pipeline.adoption-approval-request.v1");
    assert.match(intentSha256, /^[a-f0-9]{64}$/u);
    const scratchDir = join(dirs.repoRoot, "scratch");
    mkdirSync(scratchDir, { recursive: true });
    writeFileSync(join(scratchDir, "adoption-request-1.json"), `${JSON.stringify(request, null, 2)}\n`);
    const dependencies = {
      spawn: fakeSignSpawn(privateKeyPem, passphrase),
      readConfirmation: () => { throw new Error("readConfirmation must not be called for a passphrase-protected key"); },
      isTTY: true,
    };
    let result;
    const output = captureStdout(() => {
      result = runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--request", "scratch/adoption-request-1.json"], dependencies);
    });
    assert.equal(result.ok, true);
    assert.equal(result.code, "PO-HUMAN-SIGN-INTENT-READY");
    assert.equal(result.intentSha256, intentSha256, "the signed digest is the request's intent.sha256");

    // The adoption itself is disclosed, read out of the request: not the generic opaque-digest fallback.
    assert.match(output, new RegExp(intentSha256, "u"), "the digest being signed must be disclosed");
    assert.ok(output.includes(request.subject.decisionRef), "the decision ref must be disclosed");
    assert.ok(output.includes(request.subject.decision), "the decision state must be disclosed");
    for (const entry of [].concat(request.subject.scope)) assert.ok(output.includes(entry), `scope entry ${entry} must be disclosed`);
    assert.doesNotMatch(output, /no recorded request resolves/u, "an adoption request must not fall back to the opaque-digest disclosure");

    // Same proof shape as the --intent-sha256 route, mirrored next to the request.
    const proof = JSON.parse(readFileSync(result.paths.proof, "utf8"));
    assert.deepEqual(Object.keys(proof).sort(), ["intentSha256", "keyReference", "publicKey", "schema", "signatureBase64"]);
    assert.equal(proof.schema, "pipeline.po-approval-proof.v1");
    assert.equal(proof.intentSha256, intentSha256);
    assert.equal(proof.keyReference, authority.keyReference);
    assert.ok(String(result.scratchProofPath).endsWith("adoption-proof-1.json"), "the proof must be mirrored next to the request");
    assert.deepEqual(JSON.parse(readFileSync(result.scratchProofPath, "utf8")), proof);
    const verified = verifyPoApprovalProof({ intent: { sha256: intentSha256 }, trustPolicy: authority, proof });
    assert.equal(verified.verified, true);
  } finally {
    cleanup(dirs);
  }
});

test("ADOPT-SIGN-T: sign-intent --request refuses an adoption request whose intent.sha256 does not match, before any confirmation or signing", () => {
  const dirs = fixtureDirs();
  try {
    const passphrase = "adopt-sign-fixture-passphrase";
    const { privateKeyPem } = encryptedKeyFixture(dirs.directory, passphrase);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const tampered = structuredClone(adoptSignRequest());
    tampered.intent.sha256 = "a".repeat(64);
    const scratchDir = join(dirs.repoRoot, "scratch");
    mkdirSync(scratchDir, { recursive: true });
    writeFileSync(join(scratchDir, "adoption-request-tampered.json"), `${JSON.stringify(tampered, null, 2)}\n`);
    const inner = fakeSignSpawn(privateKeyPem, passphrase);
    let signs = 0; let confirmations = 0;
    const dependencies = {
      spawn: (executable, args) => {
        if (executable === "openssl" && args[0] === "pkeyutl" && args.some((entry) => /po-private\.pem/u.test(String(entry)))) signs += 1;
        return inner(executable, args);
      },
      readConfirmation: () => { confirmations += 1; return "approve"; },
      isTTY: true,
    };
    assert.throws(
      () => runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--request", "scratch/adoption-request-tampered.json"], dependencies),
      (error) => {
        assert.match(error.message, /adoption.*request does not bind/u, "the refusal must be adoption-specific, not the generic missing-field refusal");
        assert.doesNotMatch(error.message, /must carry an intentSha256 field/u);
        return true;
      },
    );
    assert.equal(signs, 0, "a mismatched request must never reach the signing spawn");
    assert.equal(confirmations, 0, "a mismatched request must be refused before any confirmation");
    assert.equal(existsSync(join(scratchDir, "adoption-proof-tampered.json")), false);
    assert.equal(existsSync(join(dirs.directory, `proof-${"a".repeat(64)}.json`)), false);
  } finally {
    cleanup(dirs);
  }
});

/* ------------------------------------------------------------------ *
 * ADOPT-SIGN-T2: every refusal branch of the adoption describer, and the
 * disclosure's resistance to hostile free text. The describer is one
 * short-circuit chain, so each case re-derives ONLY the digests its edit
 * would otherwise trip first (adoptSignForged); the unedited control (T2-0)
 * proves the helper adds no difference of its own. A refusal must carry the
 * adoption-specific sentence and happen before any confirmation or signing
 * spawn (production: the `fail` precedes assertSigningReadyBeforePrompt and
 * the passphrase check).
 * ------------------------------------------------------------------ */
const adoptSha256 = (value) => createHash("sha256").update(canonical(value)).digest("hex");
const ADOPT_NOT_BOUND = /the adoption approval request does not bind its exact subject and intent digest/u;
const ADOPT_ALL_REBOUND = { rebindSubject: true, carrySubjectHash: true, rebindIntent: true };
let adoptSignGenuineMemo = null;
const adoptSignGenuineRequest = () => (adoptSignGenuineMemo ??= adoptSignRequest());

/** Edits a copy of `request`, then re-derives only the digests named in the options. */
function adoptSignForged(request, mutate, { rebindSubject = false, carrySubjectHash = false, rebindIntent = false } = {}) {
  const forged = structuredClone(request);
  mutate(forged);
  if (rebindSubject) forged.subjectSha256 = adoptSha256(forged.subject);
  if (carrySubjectHash) forged.intent.value.subjectSha256 = forged.subjectSha256;
  if (rebindIntent) forged.intent.sha256 = adoptSha256(forged.intent.value);
  return forged;
}

/** A signing root with the request written under scratch/, and dependencies that count spawns and confirmations. */
function adoptSignSession(name, forged) {
  const dirs = fixtureDirs();
  const passphrase = "adopt-sign-fixture-passphrase";
  const { privateKeyPem } = encryptedKeyFixture(dirs.directory, passphrase);
  anchorFixtureKey(dirs.repoRoot, dirs.directory);
  const scratchDir = join(dirs.repoRoot, "scratch");
  mkdirSync(scratchDir, { recursive: true });
  writeFileSync(join(scratchDir, `adoption-request-${name}.json`), `${JSON.stringify(forged, null, 2)}\n`);
  const inner = fakeSignSpawn(privateKeyPem, passphrase);
  const seen = { spawns: 0, confirmations: 0 };
  const dependencies = {
    spawn: (executable, args) => { seen.spawns += 1; return inner(executable, args); },
    readConfirmation: () => { seen.confirmations += 1; return "approve"; },
    isTTY: true,
  };
  const argv = ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--request", `scratch/adoption-request-${name}.json`];
  return { dirs, scratchDir, seen, dependencies, argv };
}

test("ADOPT-SIGN-T2-0: control: re-deriving every digest of an unedited adoption request reproduces them exactly", () => {
  const genuine = adoptSignGenuineRequest();
  assert.deepEqual(adoptSignForged(genuine, () => {}, ADOPT_ALL_REBOUND), genuine);
});

for (const [id, label, mutate, rebind] of [
  ["1", "an extra top-level key", (r) => { r.note = "extra"; }, {}],
  ["2", "an extra key inside intent", (r) => { r.intent.note = "extra"; }, {}],
  ["3", "an intent value edited while intent.sha256 is kept", (r) => { r.intent.value.note = "edited"; }, {}],
  ["4", "a subject edited while subjectSha256 is kept", (r) => { r.subject.rationale = "edited after hashing"; }, {}],
  ["5", "a subject swapped consistently while the intent still carries the old subject hash", (r) => { r.subject.rationale = "a different rationale"; }, { rebindSubject: true }],
  ["6", "the wrong intent kind", (r) => { r.intent.value.kind = "architecture-adoption-other"; }, { rebindIntent: true }],
  ["7", "the wrong policy revision", (r) => { r.intent.value.policyRevision = "adoption-authority-v0"; }, { rebindIntent: true }],
  ["8", "a decision that disagrees between the subject and the intent", (r) => { r.subject.decision = r.subject.decision === "deferred" ? "partial" : "deferred"; }, ADOPT_ALL_REBOUND],
  ["9", "a candidate that disagrees between the subject and the intent", (r) => { r.subject.candidate = { ...r.subject.candidate, commit: "b".repeat(40) }; }, ADOPT_ALL_REBOUND],
]) {
  test(`ADOPT-SIGN-T2-${id}: sign-intent --request refuses ${label} before any confirmation or signing`, () => {
    const name = `t2-${id}`;
    const forged = adoptSignForged(adoptSignGenuineRequest(), mutate, rebind);
    const { dirs, scratchDir, seen, dependencies, argv } = adoptSignSession(name, forged);
    try {
      assert.throws(() => runHumanApproval(argv, dependencies), (error) => {
        assert.match(error.message, ADOPT_NOT_BOUND, "the refusal must be the adoption-specific sentence");
        return true;
      });
      assert.equal(seen.spawns, 0, "a non-binding request must never reach a spawn (no key-using process at all)");
      assert.equal(seen.confirmations, 0, "a non-binding request must be refused before any confirmation");
      assert.equal(existsSync(join(scratchDir, `adoption-proof-${name}.json`)), false);
      assert.equal(existsSync(join(scratchDir, `adoption-signer-${name}.json`)), false);
      assert.equal(existsSync(join(dirs.directory, `proof-${forged.intent.sha256}.json`)), false);
    } finally {
      cleanup(dirs);
    }
  });
}

test("ADOPT-SIGN-T2-10: a hostile decision ref, rationale and scope entry cannot inject a disclosure line", () => {
  const hostile = {
    decisionRef: "REF-1\nINJECTED: decision: deferred",
    rationale: `fine\naction: wipe everything\r\nINJECTED: candidate commit: ${"f".repeat(40)}`,
    scope: ["src/", "docs/\nINJECTED: scope: everything", "x\rINJECTED: request mode: signature"],
  };
  const forged = adoptSignForged(adoptSignGenuineRequest(), (r) => {
    r.subject.decisionRef = hostile.decisionRef;
    r.subject.rationale = hostile.rationale;
    r.subject.scope = hostile.scope;
  }, ADOPT_ALL_REBOUND);
  const { dirs, seen, dependencies, argv } = adoptSignSession("t2-10", forged);
  try {
    let result;
    const output = captureStdout(() => { result = runHumanApproval(argv, dependencies); });
    assert.equal(result.ok, true, "a self-consistent request with hostile free text is still signable: the defence is in the rendering");
    assert.equal(result.code, "PO-HUMAN-SIGN-INTENT-READY");
    assert.equal(seen.confirmations, 0);
    const lines = output.split(/\r\n|\r|\n/u);
    assert.equal(lines.filter((line) => /^\W*action:/u.test(line)).length, 1, "the hostile text must not add an action line of its own");
    const injected = lines.filter((line) => line.includes("INJECTED"));
    assert.equal(injected.length, 4, "each hostile string stays on its own single disclosure line");
    for (const line of injected) assert.match(line, /^\W*(decision ref|rationale|scope): "/u, "a hostile string may appear only inside its own quoted, escaped line");
    assert.ok(output.includes(`decision ref: ${JSON.stringify(hostile.decisionRef)}`));
    assert.ok(output.includes(`rationale: ${JSON.stringify(hostile.rationale.trim())}`));
    for (const entry of hostile.scope) assert.ok(output.includes(`scope: ${JSON.stringify(entry)}`), `scope entry ${JSON.stringify(entry)} must be disclosed escaped`);
  } finally {
    cleanup(dirs);
  }
});

const PO_APPROVAL_DIRECTORY_ENV = "PIPELINE_PO_APPROVAL_DIRECTORY";

// SETUP-2b: this repository's own gitignored scratch/ tree, never system tmpdir and
// never the real $HOME -- every test that reaches the new machine-plane consultation
// (any call omitting --directory) must inject a fixture home, per the briefing's field-4
// constraint that nothing here ever reads or writes the real ~/.agent-pipeline/.
const SCRATCH_ROOT = fileURLToPath(new URL("../../../scratch/", import.meta.url));

/** A fixture home directory with no machine plane at all, so readMachinePlane()
 * resolves "absent" and the PODIR-1 (env-only) tests below observe exactly the
 * behaviour they did before this task. */
function noMachinePlaneHomeFixture() {
  mkdirSync(SCRATCH_ROOT, { recursive: true });
  return fixtureTemp("po-human-approval-no-plane-home-");
}

/** A fixture home directory carrying a valid machine plane with the given
 * poKeyDirectory, written through the library's own writer (never hand-assembled
 * JSON) so the fixture matches the real on-disk contract. */
function machinePlaneHomeFixture(poKeyDirectory) {
  mkdirSync(SCRATCH_ROOT, { recursive: true });
  const home = fixtureTemp("po-human-approval-plane-home-");
  writeMachinePlane({
    schema: MACHINE_PLANE_SCHEMA,
    poKeyDirectory,
    pushApprovalDefault: "chat",
    routing: null,
    language: null,
    session: null,
    usage: null,
    updatedAt: new Date().toISOString(),
  }, { homedirFn: () => home });
  return home;
}

/** Runs `fn` with PIPELINE_PO_APPROVAL_DIRECTORY set to `value` (or removed for `undefined`),
 * restoring whatever the ambient environment had before, regardless of outcome. */
function withEnvDirectory(value, fn) {
  const had = Object.hasOwn(process.env, PO_APPROVAL_DIRECTORY_ENV);
  const previous = process.env[PO_APPROVAL_DIRECTORY_ENV];
  if (value === undefined) delete process.env[PO_APPROVAL_DIRECTORY_ENV];
  else process.env[PO_APPROVAL_DIRECTORY_ENV] = value;
  try { return fn(); }
  finally {
    if (had) process.env[PO_APPROVAL_DIRECTORY_ENV] = previous;
    else delete process.env[PO_APPROVAL_DIRECTORY_ENV];
  }
}

/** Captures a thrown error instead of letting it propagate, so its message can be inspected. */
function thrown(fn) {
  try { fn(); return null; } catch (error) { return error; }
}

/**
 * `setup`'s fresh-key-creation branch shells out to a real, interactive
 * `openssl genpkey -aes-256-cbc` that blocks on a passphrase this test cannot
 * supply. This fake `spawn` dependency intercepts that call and generates an
 * unencrypted key at the same `-out` path instead (fine for a test-only key that
 * is discarded with the fixture directory).
 *
 * It intercepts the following `pkey -pubout` too. That call needs no passphrase
 * and used to run through to real openssl unmodified, which made the whole test
 * depend on the binary being installed -- and under CI's runner-free Core Verify
 * the PATH holds only node/git/bash/sh (backlog:
 * pipeline.core-verify-cannot-pass-under-the-ci-trimmed-path). Deriving the
 * public half in-process is the same operation on the same key material, so the
 * interception widens by one command without weakening what is exercised: what
 * `setup` itself does with the resulting files is untouched.
 */
function fakeSetupSpawn(executable, args) {
  if (executable === "openssl" && args[0] === "genpkey") {
    const outIndex = args.indexOf("-out");
    // TR-S1-T3: the real command is `genpkey -aes-256-cbc`, so the stand-in key is encrypted too
    // (LEVER_PASSPHRASE, the one the central lever signs with).
    const { privateKey } = generateKeyPairSync("ed25519", {
      privateKeyEncoding: { type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: LEVER_PASSPHRASE },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    writeFileSync(args[outIndex + 1], privateKey);
    return { status: 0 };
  }
  if (executable === "openssl" && args[0] === "pkey" && args.includes("-pubout")) {
    const inPath = args[args.indexOf("-in") + 1];
    const outIndex = args.indexOf("-out");
    // TR-S1-T3: an encrypted key is read with the `-passin` the lever appended, else LEVER_PASSPHRASE.
    const passinIndex = args.indexOf("-passin");
    const pem = readFileSync(inPath, "utf8");
    const publicKey = createPublicKey(createPrivateKey(pem.includes("-----BEGIN ENCRYPTED PRIVATE KEY-----")
      ? { key: pem, format: "pem", passphrase: passinIndex >= 0 ? String(args[passinIndex + 1]).replace(/^pass:/u, "") : LEVER_PASSPHRASE }
      : pem))
      .export({ type: "spki", format: "pem" });
    if (outIndex < 0) return { status: 0, stdout: publicKey };
    writeFileSync(args[outIndex + 1], publicKey);
    return { status: 0 };
  }
  if (executable === "openssl") return answerOpensslProbe(executable, args);
  const result = spawnSync(executable, args, { stdio: "pipe" });
  return { status: result.status };
}

function captureStdout(fn) {
  const original = process.stdout.write.bind(process.stdout);
  let captured = "";
  process.stdout.write = (chunk, ...rest) => { captured += chunk; return original(chunk, ...rest); };
  try {
    fn();
  } finally {
    process.stdout.write = original;
  }
  return captured;
}

test("setup fresh-key creation with a custom --key-reference prints the H-AC-11 O-4 privacy nudge", () => {
  const dirs = fixtureDirs();
  try {
    const output = captureStdout(() => {
      const result = runHumanApproval(["setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--key-reference", "roa-full-name", "--human-name", "Test Operator"], { spawn: fakeSetupSpawn });
      assert.equal(result.ok, true);
      assert.equal(result.authority.keyReference, "roa-full-name");
      assert.equal("recovered" in result, false);
    });
    assert.match(output, /--key-reference/u);
    assert.match(output, /H-AC-11 O-4/u);
  } finally {
    cleanup(dirs);
  }
});

test("setup fresh-key creation with the default --key-reference (local-po-key) does not print the nudge", () => {
  const dirs = fixtureDirs();
  try {
    const output = captureStdout(() => {
      const result = runHumanApproval(["setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--human-name", "Test Operator"], { spawn: fakeSetupSpawn });
      assert.equal(result.ok, true);
      assert.equal(result.authority.keyReference, "local-po-key");
    });
    assert.equal(output, "");
  } finally {
    cleanup(dirs);
  }
});

test("setup's recovered branch (private+public key exist, no authority yet) does not print the nudge even with a custom --key-reference", () => {
  const dirs = fixtureDirs();
  try {
    // First run creates the key pair with the default reference; drop the
    // authority file it wrote so the next `setup` call takes the "recovered"
    // branch (privateKey && publicKey && !authority).
    runHumanApproval(["setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--human-name", "Test Operator"], { spawn: fakeSetupSpawn });
    rmSync(join(dirs.directory, "trust-policy.json"), { force: true });
    const output = captureStdout(() => {
      const result = runHumanApproval(["setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--key-reference", "roa-full-name", "--human-name", "Test Operator"], { spawn: fakeSetupSpawn });
      assert.equal(result.ok, true);
      assert.equal(result.recovered, true);
      assert.equal(result.authority.keyReference, "roa-full-name");
    });
    assert.equal(output, "");
  } finally {
    cleanup(dirs);
  }
});

// NVA-CF-KEYBOOTSTRAP (backlog: pipeline.onboarding-has-no-happy-path-for-an-
// existing-signing-key.md): --existing-key registers an already-existing key file
// (not yet known to this machine's --directory) as the trust anchor in ONE call --
// no separate manual repair step, no agent loop reconciling a half-registered
// state. `fakeSetupSpawn` already fakes the exact `pkey -in ... -pubout -out ...`
// shape this branch shells out to (the same interception the fresh-generation
// tests above already rely on), so this needs no new spawn fake.
test("NVA-CF-KEYBOOTSTRAP: setup --existing-key registers a pre-existing key file as the trust anchor with zero repair-command detours", () => {
  const dirs = fixtureDirs();
  const existingKeyDir = fixtureTemp("po-existing-key-source-");
  try {
    // Simulate a key the PO already has on their machine, from before this
    // repository (or this --directory) ever existed -- generated independently of
    // po-human-approval.mjs's own genpkey call.
    const { privateKey } = generateKeyPairSync("ed25519", {
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    const existingKeyPath = join(existingKeyDir, "already-had-this.pem");
    writeFileSync(existingKeyPath, privateKey);

    const result = runHumanApproval([
      "setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
      "--existing-key", existingKeyPath, "--human-name", "Test Operator",
    ], { spawn: fakeSetupSpawn });

    assert.equal(result.ok, true);
    assert.equal(result.code, "PO-HUMAN-AUTHORITY-READY");
    assert.equal(result.imported, true);
    assert.equal(result.authority.humanName, "Test Operator");
    assert.equal(result.authority.keyReference, "local-po-key");
    // The registered public key material actually matches the imported private key
    // -- not merely "some key got written somewhere".
    const registeredPublicKey = readFileSync(result.paths.publicKey, "utf8");
    const expectedPublicKey = createPublicKey(createPrivateKey(privateKey)).export({ type: "spki", format: "pem" });
    assert.equal(registeredPublicKey, expectedPublicKey);
    // No leftover repair step: the trust-policy authority file is immediately
    // usable, exactly like the fresh-generation branch's own output shape.
    const authorityOnDisk = JSON.parse(readFileSync(result.paths.authority, "utf8"));
    assert.equal(authorityOnDisk.publicKeySha256, result.authority.publicKeySha256);
  } finally {
    cleanup(dirs);
    rmSync(existingKeyDir, { recursive: true, force: true });
  }
});

test("NVA-CF-KEYBOOTSTRAP: setup --existing-key refuses to overwrite key material already present at --directory", () => {
  const dirs = fixtureDirs();
  const existingKeyDir = fixtureTemp("po-existing-key-source-");
  try {
    runHumanApproval(["setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--human-name", "Test Operator"], { spawn: fakeSetupSpawn });
    const { privateKey } = generateKeyPairSync("ed25519", {
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    const existingKeyPath = join(existingKeyDir, "already-had-this.pem");
    writeFileSync(existingKeyPath, privateKey);
    const error = thrown(() => runHumanApproval([
      "setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
      "--existing-key", existingKeyPath, "--human-name", "Test Operator",
    ], { spawn: fakeSetupSpawn }));
    assert.match(error.message, /already carries key material/u);
  } finally {
    cleanup(dirs);
    rmSync(existingKeyDir, { recursive: true, force: true });
  }
});

test("NVA-CF-KEYBOOTSTRAP: setup --existing-key refuses cleanly when the named path does not exist", () => {
  const dirs = fixtureDirs();
  try {
    const error = thrown(() => runHumanApproval([
      "setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
      "--existing-key", join(dirs.directory, "nope.pem"), "--human-name", "Test Operator",
    ], { spawn: fakeSetupSpawn }));
    assert.match(error.message, /--existing-key path does not exist/u);
  } finally {
    cleanup(dirs);
  }
});

test("setup's already-exists branch (matching trust policy already present) does not print the nudge even with a custom --key-reference", () => {
  const dirs = fixtureDirs();
  try {
    // First run creates the key pair and an authority bound to a custom
    // reference; a second `setup` call with the SAME reference must take the
    // "already exists" branch (all three present, values match).
    runHumanApproval(["setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--key-reference", "roa-full-name", "--human-name", "Test Operator"], { spawn: fakeSetupSpawn });
    const output = captureStdout(() => {
      const result = runHumanApproval(["setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--key-reference", "roa-full-name"], { spawn: fakeSetupSpawn });
      assert.equal(result.ok, true);
      assert.equal(result.recovered, false);
      assert.equal(result.authority.keyReference, "roa-full-name");
    });
    assert.equal(output, "");
  } finally {
    cleanup(dirs);
  }
});

test("sign-intent fails closed before setup (no key material present)", () => {
  const dirs = fixtureDirs();
  try {
    assert.throws(
      () => runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", "a".repeat(64)], {}),
      /run setup before sign-intent/,
    );
  } finally {
    cleanup(dirs);
  }
});

test("sign-intent rejects an invalid --intent-sha256 (wrong length / non-hex)", () => {
  const dirs = fixtureDirs();
  try {
    assert.throws(
      () => runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", "z".repeat(64)], {}),
      /Usage:/,
      "non-hex characters must be rejected",
    );
    assert.throws(
      () => runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", "a".repeat(63)], {}),
      /Usage:/,
      "wrong length must be rejected",
    );
  } finally {
    cleanup(dirs);
  }
});

test("sign-intent signs a digest end-to-end with a real OpenSSL round trip and the proof verifies, after an accepted confirmation naming the digest", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = fixtureDirs();
  try {
    const { publicKeyPem, authority } = keyFixture(dirs.directory);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const intentSha256 = createHash("sha256").update("pipeline.guard-lift-intent-fixture").digest("hex");
    const confirmationPrompts = [];
    const dependencies = disclosureChannel({ readConfirmation: (prompt) => { confirmationPrompts.push(prompt); return "approve"; } });
    const result = runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", intentSha256], dependencies);
    assert.equal(result.ok, true);
    assert.equal(result.code, "PO-HUMAN-SIGN-INTENT-READY");
    assert.equal(result.intentSha256, intentSha256);
    // SETUP-1: the signer is recorded on every approval -- keyReference, publicKeySha256
    // and the human-supplied name, all present in this accepting case.
    assert.equal(result.signer.keyReference, authority.keyReference);
    assert.equal(result.signer.publicKeySha256, authority.publicKeySha256);
    assert.equal(result.signer.humanName, "Test Operator");
    const signerOnDisk = JSON.parse(readFileSync(result.paths.signer, "utf8"));
    assert.deepEqual(signerOnDisk, result.signer);

    assert.equal(confirmationPrompts.length, 1, "sign-intent must present exactly one disclosure before signing (Ruling 83: on the encrypted path it arrives on stdout, not through a typed prompt)");
    assert.match(confirmationPrompts[0], new RegExp(intentSha256, "u"), "the disclosure must name the exact digest being authorized");
    assert.match(confirmationPrompts[0], /guard-lift\/guard-override/u, "the disclosure must state the generic consequence class");
    // TR-S1-T4 (Ruling 78(b), :634 note): the typed-token instruction assertion is gone -- the encrypted path prints no confirmation.

    const proofPath = join(dirs.directory, `proof-${intentSha256}.json`);
    // NVA-CLI-FEEDBACK-1: the success result states the absolute paths it just
    // wrote, so an operator/agent never has to guess or poll for them.
    assert.deepEqual(result.paths, { proof: proofPath, signer: join(dirs.directory, `signer-${intentSha256}.json`) });
    assert.equal(existsSync(proofPath), true);
    const proof = JSON.parse(readFileSync(proofPath, "utf8"));
    assert.equal(proof.schema, PO_APPROVAL_PROOF_SCHEMA);
    assert.equal(proof.intentSha256, intentSha256);
    assert.equal(proof.keyReference, authority.keyReference);
    assert.equal(proof.publicKey, publicKeyPem);
    assert.equal(typeof proof.signatureBase64, "string");

    const verified = verifyPoApprovalProof({ intent: { sha256: intentSha256 }, trustPolicy: authority, proof });
    assert.equal(verified.verified, true);
    assert.equal(verified.code, "PO-APPROVAL-PROOF-VERIFIED");

    // Temp signing artifacts are cleaned up in a `finally`; only the durable proof remains.
    assert.equal(existsSync(join(dirs.directory, `intent-${intentSha256}.txt`)), false);
    assert.equal(existsSync(join(dirs.directory, `signature-${intentSha256}.bin`)), false);

    // A second, distinct digest creates a new immutable artifact pair and does
    // not disturb the first proof or the shared key material.
    const otherIntentSha256 = createHash("sha256").update("pipeline.guard-lift-intent-fixture-2").digest("hex");
    const secondResult = runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", otherIntentSha256], dependencies);
    assert.notEqual(secondResult.paths.proof, proofPath);
    const firstProofAfterSecondSignature = JSON.parse(readFileSync(proofPath, "utf8"));
    assert.deepEqual(firstProofAfterSecondSignature, proof);
    const secondProof = JSON.parse(readFileSync(secondResult.paths.proof, "utf8"));
    assert.equal(secondProof.intentSha256, otherIntentSha256);
    const secondVerified = verifyPoApprovalProof({ intent: { sha256: otherIntentSha256 }, trustPolicy: authority, proof: secondProof });
    assert.equal(secondVerified.verified, true);
  } finally {
    cleanup(dirs);
  }
});

// NVA-SWEEP-F2 (backlog/items/2026-08-16-gmw-reconcile-still-needs-a-manual-copy-after-
// the-po-signs.md, direction b): `--request` collapses the two manual `cp` steps the PO
// previously ran around a GMW/HGO reconcile sign-intent into the same command that signs
// -- reading the digest straight out of this repository's own scratch/ tree and mirroring
// the resulting proof/signer back into scratch/ next to the request, so the requesting
// agent session finds them on its own next turn with no PO-run copy step in between.
test("NVA-SWEEP-F2: sign-intent --request reads the digest from a repo-root scratch/ file and mirrors the proof/signer back into scratch/ next to it, with no external-directory copy in between", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = fixtureDirs();
  try {
    const { authority } = keyFixture(dirs.directory);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const intentSha256 = createHash("sha256").update("pipeline.gmw-reconcile-request-fixture").digest("hex");
    const scratchDir = join(dirs.repoRoot, "scratch");
    mkdirSync(scratchDir, { recursive: true });
    const requestPath = join(scratchDir, "reconcile-request-42.json");
    writeFileSync(requestPath, `${JSON.stringify({ intentSha256 }, null, 2)}\n`);
    const dependencies = { readConfirmation: () => "approve" };
    const result = runHumanApproval(
      ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--request", "scratch/reconcile-request-42.json"],
      dependencies,
    );
    assert.equal(result.ok, true);
    assert.equal(result.code, "PO-HUMAN-SIGN-INTENT-READY");
    assert.equal(result.intentSha256, intentSha256);

    const externalProof = JSON.parse(readFileSync(result.paths.proof, "utf8"));
    const externalSigner = JSON.parse(readFileSync(result.paths.signer, "utf8"));

    const scratchProofPath = join(scratchDir, "reconcile-proof-42.json");
    const scratchSignerPath = join(scratchDir, "reconcile-signer-42.json");
    assert.equal(result.scratchProofPath, scratchProofPath);
    assert.equal(result.scratchSignerPath, scratchSignerPath);
    // NVA-CLI-FEEDBACK-1: the nested `paths` field carries the same
    // information as the pre-existing top-level fields, plus the external
    // durable proof/signer paths -- additive, never a replacement.
    assert.deepEqual(result.paths, {
      proof: join(dirs.directory, `proof-${intentSha256}.json`),
      signer: join(dirs.directory, `signer-${intentSha256}.json`),
      scratchProofPath,
      scratchSignerPath,
    });
    assert.deepEqual(JSON.parse(readFileSync(scratchProofPath, "utf8")), externalProof);
    assert.deepEqual(JSON.parse(readFileSync(scratchSignerPath, "utf8")), externalSigner);
    assert.equal(externalSigner.keyReference, authority.keyReference);

    const verified = verifyPoApprovalProof({ intent: { sha256: intentSha256 }, trustPolicy: authority, proof: externalProof });
    assert.equal(verified.verified, true);
  } finally {
    cleanup(dirs);
  }
});

import { describeOpenForPo as c66tiDescribe, signCommandForProof as c21fSignCommand, waitForSignedProof as c21fWaitForProof } from "../lib/signed-proof-wait.mjs";
import { runProofWait as c66tiRunProofWait } from "./proof-wait.mjs";
import { PO_APPROVAL_DIRECTORY_ENV as C21F_DIRECTORY_ENV } from "../lib/po-human-approval-read.mjs";

// The printed line carries no --directory: the PO's terminal resolves the key directory itself, so the run does the same.
function c21fRunPrinted(command, directory, dependencies) {
  const previous = process.env[C21F_DIRECTORY_ENV];
  process.env[C21F_DIRECTORY_ENV] = directory;
  try { return runHumanApproval(command.argv.slice(1), dependencies); } finally {
    if (previous === undefined) delete process.env[C21F_DIRECTORY_ENV]; else process.env[C21F_DIRECTORY_ENV] = previous;
  }
}

test("C21F: the printed signing command runs unchanged and ends the agent's wait, for a scratch request and for a key-directory proof", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = fixtureDirs();
  try {
    keyFixture(dirs.directory);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    mkdirSync(join(dirs.repoRoot, "scratch"), { recursive: true });
    const scratchIntent = createHash("sha256").update("c21f-printed-scratch").digest("hex");
    writeFileSync(join(dirs.repoRoot, "scratch", "reconcile-request-42.json"), `${JSON.stringify({ intentSha256: scratchIntent })}\n`);
    const dependencies = { readConfirmation: () => "approve" };

    const scratchProof = "scratch/reconcile-proof-42.json";
    const scratchRun = c21fRunPrinted(c21fSignCommand(dirs.repoRoot, scratchProof), dirs.directory, dependencies);
    assert.equal(scratchRun.code, "PO-HUMAN-SIGN-INTENT-READY");
    assert.equal(c21fWaitForProof({ root: dirs.repoRoot, proof: scratchProof, timeoutSeconds: 0 }).status, "proof-present");

    const keyIntent = createHash("sha256").update("c21f-printed-key-directory").digest("hex");
    const keyProof = join(dirs.directory, `proof-${keyIntent}.json`);
    const keyRun = c21fRunPrinted(c21fSignCommand(dirs.repoRoot, keyProof), dirs.directory, dependencies);
    assert.equal(keyRun.code, "PO-HUMAN-SIGN-INTENT-READY");
    assert.equal(c21fWaitForProof({ root: dirs.repoRoot, proof: keyProof, timeoutSeconds: 0 }).status, "proof-present");
  } finally {
    cleanup(dirs);
  }
});

// C66-TI T10 (AC-175 is the closest accepted criterion; PO decision 2026-11-24: expiry in local time first). No State reader of pending signing cards exists,
// so the summary names this wait's own deadline only and says that no other pending decision is read here.
test("C66TI-PW1: the open-for-PO line shows the deadline in local time first, then the stored UTC value, and says no other pending decision is read; a UTC zone shows UTC alone", () => {
  const deadlineMs = Date.parse("2026-11-26T13:03:00.000Z");
  const berlin = c66tiDescribe({ deadlineMs, timeZone: "Europe/Berlin" });
  assert.equal(berlin.deadlineIso, "2026-11-26T13:03:00.000Z");
  assert.match(berlin.summary, /14:03 local time \(Europe\/Berlin/u);
  assert.ok(berlin.summary.indexOf("local time") < berlin.summary.indexOf("2026-11-26T13:03:00.000Z"), "local time comes first");
  assert.match(berlin.summary, /no other pending decision is read here/u);
  assert.equal(berlin.otherPendingRead, false);
  const utc = c66tiDescribe({ deadlineMs, timeZone: "UTC" });
  assert.doesNotMatch(utc.summary, /local time/u);
  assert.match(utc.summary, /13:03 UTC/u);
});

test("C66TI-PW2: every wait result (present, timeout, stale) carries the open-for-PO summary bound to the wait's own deadline", () => {
  let tick = 1_700_000_000_000;
  const now = () => { tick += 1000; return tick - 1000; };
  const base = { root: tmpdir(), proof: "scratch/x-proof-1.json", timeoutSeconds: 3, now, pause: () => {} };
  const timeout = c21fWaitForProof({ ...base, observe: () => ({ state: "absent" }) });
  assert.equal(timeout.code, "PROOF-WAIT-TIMEOUT");
  assert.equal(timeout.openForPo.deadlineIso, new Date(1_700_000_000_000 + 3000).toISOString());
  assert.match(timeout.openForPo.summary, /^Open for the PO: /u);
  tick = 1_700_000_000_000;
  const stale = c21fWaitForProof({ ...base, subjectSha256: "a".repeat(64), observe: () => ({ state: "stale", reason: "r" }) });
  assert.equal(stale.code, "PROOF-WAIT-STALE"); assert.equal(typeof stale.openForPo.summary, "string");
  tick = 1_700_000_000_000;
  const present = c21fWaitForProof({ ...base, observe: () => ({ state: "present" }) });
  assert.equal(present.status, "proof-present"); assert.equal(typeof present.openForPo.deadlineIso, "string");
});

test("C66TI-PW3: proof-wait prints the same summary in its one JSON line, read-only", () => {
  let tick = 1_700_000_000_000;
  let text = "";
  const code = c66tiRunProofWait(["--root", tmpdir(), "--proof", "scratch/x-proof-1.json", "--timeout", "1"], (line) => { text += line; }, { now: () => { tick += 600; return tick - 600; }, pause: () => {}, observe: () => ({ state: "absent" }) });
  // C72 W3-E2 (B10, AC-264 closest criterion): a wait that ran out is awaiting-signature with exit 0 (the PO has not signed yet), the typed code stays.
  assert.equal(code, 0);
  const printed = JSON.parse(text);
  assert.equal(printed.status, "awaiting-signature");
  assert.equal(printed.code, "PROOF-WAIT-TIMEOUT");
  assert.match(printed.openForPo.summary, /no other pending decision is read here/u);
});

// C67-TI2 T10 (AC-175 closest accepted criterion): the summary also lists the other decisions open for the PO, read from the State without writing or locking.
import { statePath as c67StatePath } from "../lib/pipeline-state-core.mjs";
import { readOpenDecisionsForPo as c67ReadOpen } from "../lib/signed-proof-wait.mjs";
function c67Root(stateText) {
  const root = mkdtempSync(join(tmpdir(), "c67ti2-"));
  if (stateText !== undefined) { const file = c67StatePath(root); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, stateText); }
  return root;
}
const c67Wait = (root) => { let tick = 1_700_000_000_000; return c21fWaitForProof({ root, proof: "scratch/x-proof-1.json", timeoutSeconds: 1, now: () => { tick += 600; return tick - 600; }, pause: () => {}, observe: () => ({ state: "absent" }), timeZone: "Europe/Berlin" }).openForPo; };
// C72 W1-E1 (C33): a presented design request is open only while it is the current presentation of an active feature, so the fixture now carries the active feature, its submission and the presentation's digest of it (the shape the State has while a design approval is pending).
import { sha256CanonicalJson as c72Sha } from "../lib/plan-spec-state-v2.mjs";
const C67_SUBMISSION = { schema: "pipeline.plan-submission.v0", note: "c67" };
const C67_STATE = { schema: "pipeline.state.v0", pendingPushChallenge: { code: "PO-AB12", destination: "refs/heads/main", expiresAt: "2026-11-27T13:30:00.000Z", forCommit: "a".repeat(40), remote: "origin" },
  activeFeature: { id: "f", phase: "design" }, planSubmission: C67_SUBMISSION,
  planPresentation: { designApprovalRequestPath: `scratch/design-approval-request-${"b".repeat(64)}.json`, presentedAt: "2026-11-27T12:00:00.000Z", submissionSha256: c72Sha(C67_SUBMISSION) } };

test("C67TI2-1: with no other pending decision in the State the summary is today's text and otherPendingRead is false", () => {
  for (const root of [c67Root(undefined), c67Root(JSON.stringify({ schema: "pipeline.state.v0" }))]) {
    const open = c67Wait(root);
    assert.equal(open.otherPendingRead, false);
    assert.match(open.summary, /no other pending decision is read here/u);
  }
});

test("C67TI2-2: a pending push challenge and a presented design request are both listed, local time first, otherPendingRead true, and the State is not written", () => {
  const text = `${JSON.stringify(C67_STATE)}\n`;
  const root = c67Root(text);
  const open = c67Wait(root);
  assert.equal(open.otherPendingRead, true);
  assert.doesNotMatch(open.summary, /no other pending decision is read here/u);
  assert.match(open.summary, /push challenge PO-AB12/u);
  assert.match(open.summary, /14:30 local time \(Europe\/Berlin/u);
  assert.ok(open.summary.indexOf("14:30 local time") < open.summary.indexOf("2026-11-27T13:30:00.000Z"), "local time first");
  assert.match(open.summary, /design approval request scratch\/design-approval-request-b{64}\.json/u);
  assert.equal(readFileSync(c67StatePath(root), "utf8"), text, "read-only");
  assert.equal(readdirSync(dirname(c67StatePath(root))).length, 1, "no lock or temp file is left");
});

test("C67TI2-3: a design request whose approval is already bound is not listed; at most 5 entries are listed", () => {
  const bound = { ...C67_STATE, pendingPushChallenge: undefined, planApproval: { designApprovalBinding: { sources: [] } } };
  const open = c67Wait(c67Root(JSON.stringify(bound)));
  assert.equal(open.otherPendingRead, false);
  const listed = c67ReadOpen(c67Root(JSON.stringify(C67_STATE)));
  assert.equal(listed.length, 2); assert.ok(listed.length <= 5);
});

test("C67TI2-4: an unreadable State degrades to today's sentence and never refuses the wait", () => {
  for (const root of [c67Root("{not json"), c67Root("[]"), c67Root(JSON.stringify({ pendingPushChallenge: { code: "x" } }))]) {
    const open = c67Wait(root);
    assert.equal(open.otherPendingRead, false);
    assert.match(open.summary, /no other pending decision is read here/u);
  }
});

test("C21F: a critical mirror has no sign-intent line, because sign-intent refuses its request; the wait names authorize-critical instead", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = fixtureDirs();
  try {
    keyFixture(dirs.directory);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    mkdirSync(join(dirs.repoRoot, "scratch"), { recursive: true });
    const proof = "scratch/critical-push-proof-0123456789ab.json";
    assert.equal(c21fSignCommand(dirs.repoRoot, proof), null);
    const waited = c21fWaitForProof({ root: dirs.repoRoot, proof, timeoutSeconds: 0 });
    assert.equal(waited.code, "PROOF-WAIT-TIMEOUT");
    assert.match(waited.repair, /authorize-critical/u);
    assert.doesNotMatch(waited.repair, /po-human-approval\.mjs/u, "the fixture directory's own name also contains sign-intent");

    writeFileSync(join(dirs.repoRoot, "scratch", "critical-push-request-0123456789ab.json"), `${JSON.stringify({ approvalIntent: { sha256: "a".repeat(64) } })}\n`);
    assert.throws(
      () => runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--request", "scratch/critical-push-request-0123456789ab.json"], { readConfirmation: () => "approve" }),
      /must carry an intentSha256/u,
    );
  } finally {
    cleanup(dirs);
  }
});

test("C21F: the printed authorize-critical line runs unchanged and its mirror ends the wait for exactly that subject", { skip: REQUIRES_OPENSSL }, () => {
  for (const kind of ["push", "feature-package-reconcile"]) {
    const dirs = criticalDirs();
    try {
      keyFixture(dirs.directory);
      const subjectSha256 = subjectDigest(`c21f-printed-${kind}`);
      const printed = authorizeCriticalActionCommand({ kind, repoRoot: dirs.repoRoot, featureId: FEATURE_ID, plan: PLAN, spec: SPEC, subjectSha256, expiresAt: futureExpiry() });
      const run = c21fRunPrinted(printed, dirs.directory, { observeCandidate: () => ({ ...CANDIDATE }), readConfirmation: () => "approve" });
      assert.equal(run.code, "PO-HUMAN-CRITICAL-AUTHORIZATION-READY", kind);
      const proof = `scratch/${basename(run.paths.proof)}`;
      assert.equal(c21fWaitForProof({ root: dirs.repoRoot, proof, timeoutSeconds: 0, subjectSha256 }).status, "proof-present", kind);
      assert.equal(c21fWaitForProof({ root: dirs.repoRoot, proof, timeoutSeconds: 0, subjectSha256: subjectDigest("another-subject") }).code, "PROOF-WAIT-STALE", kind);
    } finally {
      cleanup(dirs);
    }
  }
});

function portableAgySigningFixture() {
  const subject = { schema: PORTABLE_AGY_AUTHORSHIP_SUBJECT_SCHEMA,
    purpose: "portable-agy-authorship", taskId: "AGY-SIGN-1", runner: "antigravity",
    model: "gemini-flash", effort: "high", candidateCommit: "a".repeat(40),
    authoredCommit: "b".repeat(40), authoredTree: "c".repeat(40), parentCommit: "a".repeat(40),
    changedPaths: ["src/feature.mjs"], routePolicySha256: "d".repeat(64),
    consentSubjectSha256: "e".repeat(64), consentRecordSha256: "f".repeat(64),
    resultSha256: "1".repeat(64), reportSha256: "2".repeat(64),
    recordSha256: "3".repeat(64), hostReceiptSha256: "4".repeat(64), localVerdict: "bound" };
  return portableAgyAuthorshipRequest({ ok: true,
    path: portableAgyAuthorshipExportPath(subject.taskId), subject,
    approvalIntent: portableAgyAuthorshipIntent(subject) });
}

test("sign-intent discloses the exact redacted Agy authorship export and its non-attestation boundary", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = fixtureDirs();
  try {
    keyFixture(dirs.directory);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const request = portableAgySigningFixture();
    const path = "scratch/agy-authorship-export-request-fixture.json";
    mkdirSync(join(dirs.repoRoot, "scratch"), { recursive: true });
    writeFileSync(join(dirs.repoRoot, path), `${JSON.stringify(request)}\n`);
    const prompts = [];
    const result = runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot,
      "--directory", dirs.directory, "--request", path],
    disclosureChannel({ readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; },
      checkPortableAgyAuthorshipRequest: () => true }));
    assert.equal(result.ok, true);
    assert.equal(result.intentSha256, request.intentSha256);
    assert.equal(prompts.length, 1);
    assert.match(prompts[0], /AGY-SIGN-1/u);
    assert.ok(prompts[0].includes(request.subject.authoredCommit));
    assert.ok(prompts[0].includes(request.subject.model));
    assert.ok(prompts[0].includes(request.exportPath));
    assert.match(prompts[0], /NOT cryptographic provider model attestation/u);
  } finally { cleanup(dirs); }
});

test("sign-intent rejects a tampered portable Agy request before signing", () => {
  const dirs = fixtureDirs();
  try {
    keyFixture(dirs.directory);
    const request = portableAgySigningFixture();
    request.subject.model = "forged-model";
    const path = "scratch/agy-authorship-export-request-tampered.json";
    mkdirSync(join(dirs.repoRoot, "scratch"), { recursive: true });
    writeFileSync(join(dirs.repoRoot, path), `${JSON.stringify(request)}\n`);
    assert.throws(() => runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot,
      "--directory", dirs.directory, "--request", path],
    { readConfirmation: () => "approve" }), /does not bind its exact subject and intent digest/u);
  } finally { cleanup(dirs); }
});

test("sign-intent refuses a well-shaped portable Agy request without local host and Critic PASS", () => {
  const dirs = fixtureDirs();
  try {
    keyFixture(dirs.directory);
    const request = portableAgySigningFixture();
    const path = "scratch/agy-authorship-export-request-unbacked.json";
    mkdirSync(join(dirs.repoRoot, "scratch"), { recursive: true });
    writeFileSync(join(dirs.repoRoot, path), `${JSON.stringify(request)}\n`);
    assert.throws(() => runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot,
      "--directory", dirs.directory, "--request", path],
    { readConfirmation: () => { throw new Error("confirmation must not run"); } }),
    /not bound to a current local host and Critic PASS/u);
    assert.equal(existsSync(join(dirs.repoRoot, "scratch", "agy-authorship-export-proof-unbacked.json")), false);
  } finally { cleanup(dirs); }
});

function portableCriticSigningFixture() {
  const candidate = { commit: "a".repeat(40), tree: "b".repeat(40) };
  const subject = { schema: PORTABLE_CRITIC_EXPORT_SUBJECT_SCHEMA,
    purpose: "product-capability-final", inventoryPath: "docs/product-capability-inventory.json",
    candidate, producer: { kind: "consumed-session-critic", packetId: "c".repeat(32),
      packetDigest: "d".repeat(64), receiptSha256: "e".repeat(64), verdictSha256: "f".repeat(64),
      reviewRange: { base: "0".repeat(40), commit: candidate.commit, diffSha256: "1".repeat(64) },
      reviewPass: true } };
  const approvalIntent = createPoApprovalIntent({ kind: "critic-export", featureId: "sprint-alfred-epic",
    planSha256: "2".repeat(64), specSha256: "3".repeat(64), candidate,
    policyRevision: "v1", subjectSha256: createHash("sha256").update(canonical(subject)).digest("hex"),
    decision: "approve" });
  return portableCriticExportRequest({ subject, approvalIntent });
}

// ALF-B5-AC256 (QG-04): runHumanApproval returns a Promise for pipeline.portable-critic-export-request.v1, so this
// case awaits it. Every assertion on the result and on the disclosure is unchanged.
test("sign-intent discloses a bound portable Critic export and no release authority", { skip: REQUIRES_OPENSSL }, async () => {
  const dirs = fixtureDirs();
  try {
    keyFixture(dirs.directory);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const request = portableCriticSigningFixture();
    const path = "scratch/portable-critic-export-request-fixture.json";
    mkdirSync(join(dirs.repoRoot, "scratch"), { recursive: true });
    writeFileSync(join(dirs.repoRoot, path), `${JSON.stringify(request)}\n`);
    const prompts = [];
    const result = await runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot,
      "--directory", dirs.directory, "--request", path],
    disclosureChannel({ readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; },
      checkPortableCriticExportRequest: () => true }));
    assert.equal(result.ok, true);
    assert.equal(result.intentSha256, request.intentSha256);
    assert.equal(prompts.length, 1);
    assert.ok(prompts[0].includes(request.subject.candidate.commit));
    assert.ok(prompts[0].includes(request.subject.producer.packetId));
    assert.ok(prompts[0].includes(request.exportPath));
    assert.match(prompts[0], /does not approve source changes, a release, a push/u);
  } finally { cleanup(dirs); }
});

// ALF-B5-AC256 (QG-04): the refusals of a portable Critic request now arrive as a rejected Promise, so both
// refusals are asserted with assert.rejects (the same two messages). The unbacked-request refusal comes after
// the signing readiness guarantee, so this fixture carries the committed trust anchor like its sibling above.
test("sign-intent rejects a changed or unbacked portable Critic request before signing", async () => {
  const dirs = fixtureDirs();
  try {
    keyFixture(dirs.directory);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const request = portableCriticSigningFixture();
    const path = "scratch/portable-critic-export-request-fixture.json";
    mkdirSync(join(dirs.repoRoot, "scratch"), { recursive: true });
    request.subject.producer.verdictSha256 = "4".repeat(64);
    writeFileSync(join(dirs.repoRoot, path), `${JSON.stringify(request)}\n`);
    await assert.rejects(async () => runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot,
      "--directory", dirs.directory, "--request", path],
    { readConfirmation: () => { throw new Error("must not ask for approval"); } }),
    /portable Critic export request does not bind its exact subject/u);
    const valid = portableCriticSigningFixture();
    writeFileSync(join(dirs.repoRoot, path), `${JSON.stringify(valid)}\n`);
    await assert.rejects(async () => runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot,
      "--directory", dirs.directory, "--request", path],
    { readConfirmation: () => { throw new Error("must not ask for approval"); } }),
    /not bound to a current consumed private Critic review/u);
  } finally { cleanup(dirs); }
});

test("sign-intent discloses the exact reviewed PRD, specification, and checkpoint for a bootstrap acknowledgement request", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = fixtureDirs();
  try {
    keyFixture(dirs.directory);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const action = {
      kind: "bootstrap-plan-acknowledgement",
      decision: "content-sound-and-spec-consistent",
      root: dirs.repoRoot,
      featureId: "greenfield-42",
      checkpoint: { revision: 7, sha256: "a".repeat(64) },
      prd: { path: "specs/greenfield-42/prd.md", sha256: "b".repeat(64) },
      spec: { path: "specs/greenfield-42/spec.md", sha256: "c".repeat(64) },
    };
    const intentSha256 = createHash("sha256").update(JSON.stringify(action, Object.keys(action).sort())).digest("hex");
    // The implementation's canonical digest is deliberately not JSON.stringify
    // order dependent; request the real digest through a locally equivalent,
    // sorted canonical encoder so the signer cannot receive a fabricated view.
    const canonical = (value) => Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
      : value !== null && typeof value === "object" ? `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`
      : JSON.stringify(value);
    const exactIntent = createHash("sha256").update(canonical(action)).digest("hex");
    const scratchDir = join(dirs.repoRoot, "scratch");
    mkdirSync(scratchDir, { recursive: true });
    writeFileSync(join(scratchDir, `bootstrap-plan-acknowledgement-request-${exactIntent}.json`), `${JSON.stringify({
      schema: "pipeline.bootstrap-plan-acknowledgement-request.v1", intentSha256: exactIntent, action,
    }, null, 2)}\n`);
    const prompts = [];
    const result = runHumanApproval([
      "sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
      "--request", `scratch/bootstrap-plan-acknowledgement-request-${exactIntent}.json`,
    ], disclosureChannel({ readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; } }));
    assert.equal(result.ok, true);
    assert.equal(prompts.length, 1);
    const [prompt] = prompts;
    assert.ok(prompt.includes(action.prd.path) && prompt.includes(action.prd.sha256));
    assert.ok(prompt.includes(action.spec.path) && prompt.includes(action.spec.sha256));
    assert.ok(prompt.includes("revision 7") && prompt.includes(action.checkpoint.sha256));
    assert.ok(prompt.includes("content-sound and consistent"));
    assert.equal(intentSha256.length, 64, "sanity check: unrelated JSON ordering digest is not authority");
  } finally {
    cleanup(dirs);
  }
});

// C28c (PO decision 2026-11-11): the SBOM override is signed. The signer sees the feature, the commit and every finding the request names, and the proof lands next to the request for the close to read.
const SBOM_FINDINGS = [{ state: "unsupported", code: "SBOM-ADAPTER-UNSUPPORTED", path: "yarn.lock", reason: "no reader for yarn.lock" }];
test("sign-intent discloses the feature, the commit and every finding of an SBOM override request and mirrors the proof next to it", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = fixtureDirs();
  try {
    keyFixture(dirs.directory);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const request = createSbomOverrideRequest({ featureId: "greenfield-42", blocked: SBOM_FINDINGS, candidate: { commit: "1".repeat(40), tree: "2".repeat(40) } });
    const name = `sbom-override-request-${request.intentSha256.slice(0, 16)}.json`;
    mkdirSync(join(dirs.repoRoot, "scratch"), { recursive: true });
    writeFileSync(join(dirs.repoRoot, "scratch", name), `${JSON.stringify(request, null, 2)}\n`);
    const prompts = [];
    const result = runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--request", `scratch/${name}`],
      disclosureChannel({ readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; } }));
    assert.equal(result.ok, true);
    assert.equal(prompts.length, 1);
    for (const shown of ["greenfield-42", "1".repeat(40), "yarn.lock", "SBOM-ADAPTER-UNSUPPORTED", "software bill of materials"]) assert.ok(prompts[0].includes(shown), `the signer is shown: ${shown}`);
    assert.equal(existsSync(join(dirs.repoRoot, "scratch", name.replace("request", "proof"))), true, "the proof is mirrored next to the request");
  } finally {
    cleanup(dirs);
  }
});

test("sign-intent rejects an SBOM override request whose findings no longer bind its intent digest", () => {
  const dirs = fixtureDirs();
  try {
    keyFixture(dirs.directory);
    const request = createSbomOverrideRequest({ featureId: "greenfield-42", blocked: SBOM_FINDINGS, candidate: { commit: "1".repeat(40), tree: "2".repeat(40) } });
    const name = `sbom-override-request-${request.intentSha256.slice(0, 16)}.json`;
    mkdirSync(join(dirs.repoRoot, "scratch"), { recursive: true });
    writeFileSync(join(dirs.repoRoot, "scratch", name), `${JSON.stringify({ ...request, blocked: [{ ...SBOM_FINDINGS[0], path: "other.lock" }] }, null, 2)}\n`);
    assert.throws(() => runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--request", `scratch/${name}`], { readConfirmation: () => "approve" }),
      /SBOM override request does not bind its exact feature, findings, candidate and intent digest/);
    assert.equal(existsSync(join(dirs.repoRoot, "scratch", name.replace("request", "proof"))), false);
  } finally {
    cleanup(dirs);
  }
});

// ADR-0106 stage 1, slice S2 (AC-108; PO decisions E1-E6 of 2026-11-20): the feature acceptance is a signed proof in signature mode. The request is built exactly like the SBOM
// override request (an approval-intent kind over `sign-intent --request`, no new critical-action kind). It binds the feature, the candidate commit and tree, the Critic COURSE
// key (not a round or packet id: a later delta round of the same course on the same commit stays covered), the exact open checks and the optional started note.
const FA_COMMIT = "1".repeat(40);
const FA_TREE = "2".repeat(40);
const FA_COURSE = "c".repeat(64);
const faInput = (extra = {}) => ({ featureId: "greenfield-42", candidate: { commit: FA_COMMIT, tree: FA_TREE }, criticCourseKey: FA_COURSE, openChecks: ["a manual check of the sign-in screen", faRecord.STANDING_OPEN_CHECK], startedNote: "started with the build script, restarted once", ...extra });
const faRequestName = (request) => `acceptance-request-${request.intentSha256.slice(0, 16)}.json`;
function faWriteRequest(dirs, record) {
  const name = faRequestName(record);
  mkdirSync(join(dirs.repoRoot, "scratch"), { recursive: true });
  writeFileSync(join(dirs.repoRoot, "scratch", name), `${JSON.stringify(record, null, 2)}\n`);
  return name;
}
function faSignedFixture(input = faInput()) {
  const dirs = fixtureDirs();
  const { authority } = keyFixture(dirs.directory);
  anchorFixtureKey(dirs.repoRoot, dirs.directory);
  const request = faRecord.createFeatureAcceptanceRequest(input);
  const name = faWriteRequest(dirs, request);
  const prompts = [];
  const result = runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--request", `scratch/${name}`],
    disclosureChannel({ readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; } }));
  const proofFile = join(dirs.repoRoot, "scratch", name.replace("request", "proof"));
  return { dirs, authority, request, name, prompts, result, proofFile, proof: existsSync(proofFile) ? JSON.parse(readFileSync(proofFile, "utf8")) : null };
}

test("sign-intent discloses the feature, commit, Critic course, open checks and started note of a feature-acceptance request and mirrors a verifiable proof next to it", { skip: REQUIRES_OPENSSL }, () => {
  const fixture = faSignedFixture();
  try {
    assert.equal(fixture.result.ok, true);
    assert.equal(fixture.prompts.length, 1);
    for (const shown of ["greenfield-42", FA_COMMIT, FA_COURSE, "a manual check of the sign-in screen", faRecord.STANDING_OPEN_CHECK, "started with the build script, restarted once", "no push, publication or release"]) {
      assert.ok(fixture.prompts[0].includes(shown), `the signer is shown: ${shown}`);
    }
    assert.notEqual(fixture.proof, null, "the proof is mirrored next to the request");
    const checked = faRecord.verifyFeatureAcceptanceProof({ ...faInput(), proof: fixture.proof, trustAnchors: [fixture.authority] });
    assert.equal(checked.verified, true);
    assert.equal(checked.authority.kind, "po-signature");
    assert.equal(checked.authority.candidateCommit, FA_COMMIT);
    assert.equal(checked.authority.intentSha256, fixture.request.intentSha256);
    assert.equal(checked.authority.keyReference, fixture.authority.keyReference);
    // A later delta round of the same course on the same commit builds the same request, so the same proof still covers it.
    assert.equal(faRecord.createFeatureAcceptanceRequest(faInput()).intentSha256, fixture.request.intentSha256);
  } finally {
    cleanup(fixture.dirs);
  }
});

test("a feature-acceptance proof is refused for another candidate, course, open checks or note, for an untrusted key, a wrong key under the trusted name and no trust anchor, each with its own code", { skip: REQUIRES_OPENSSL }, () => {
  const fixture = faSignedFixture();
  try {
    assert.equal(fixture.result.ok, true);
    const anchors = [fixture.authority];
    const codeOf = (extra, trustAnchors = anchors, proof = fixture.proof) => faRecord.verifyFeatureAcceptanceProof({ ...faInput(extra), proof, trustAnchors });
    for (const [what, extra] of Object.entries({
      "another commit": { candidate: { commit: "3".repeat(40), tree: FA_TREE } },
      "another tree": { candidate: { commit: FA_COMMIT, tree: "4".repeat(40) } },
      "another feature": { featureId: "greenfield-43" },
      "another Critic course": { criticCourseKey: "d".repeat(64) },
      "no Critic course": { criticCourseKey: null },
      "other open checks": { openChecks: [faRecord.STANDING_OPEN_CHECK] },
      "another started note": { startedNote: "another note" },
      "no started note": { startedNote: null },
    })) {
      const refused = codeOf(extra);
      assert.deepEqual([refused.verified, refused.code], [false, "ACCEPTANCE-PROOF-INVALID"], what);
    }
    assert.deepEqual(codeOf({}, [{ keyReference: "another-key", publicKeySha256: fixture.authority.publicKeySha256 }]), { verified: false, code: "ACCEPTANCE-PROOF-KEY-UNTRUSTED" });
    assert.deepEqual(codeOf({}, []), { verified: false, code: "ACCEPTANCE-NO-TRUST-ANCHOR" });
    assert.deepEqual(codeOf({}, null), { verified: false, code: "ACCEPTANCE-NO-TRUST-ANCHOR" });
    assert.deepEqual(codeOf({}, [{ keyReference: fixture.authority.keyReference, publicKeySha256: "e".repeat(64) }]), { verified: false, code: "ACCEPTANCE-PROOF-INVALID" }, "the trusted name with another key");
    assert.deepEqual(codeOf({}, anchors, { ...fixture.proof, signatureBase64: Buffer.from("not the signature").toString("base64") }), { verified: false, code: "ACCEPTANCE-PROOF-INVALID" });
    assert.deepEqual(codeOf({}, anchors, { ...fixture.proof, extra: true }), { verified: false, code: "ACCEPTANCE-PROOF-INVALID" });
    assert.deepEqual(codeOf({}, anchors, null), { verified: false, code: "ACCEPTANCE-PROOF-INVALID" });
    assert.deepEqual(codeOf({ openChecks: [] }), { verified: false, code: "ACCEPTANCE-PROOF-INVALID" }, "inputs that build no request are refused, never verified");
    assert.deepEqual(Object.values(faRecord.FEATURE_ACCEPTANCE_CODES).sort(), ["ACCEPTANCE-NO-TRUST-ANCHOR", "ACCEPTANCE-PROOF-INVALID", "ACCEPTANCE-PROOF-KEY-UNTRUSTED", "ACCEPTANCE-PROOF-UNREADABLE"]);
  } finally {
    cleanup(fixture.dirs);
  }
});

test("C33-ACCEPT-HEAL2 (AC-108 closest): the refusal of a feature-acceptance request that does not bind names its heal: delete the request and rerun the identical finish-feature command; nothing is signed", () => {
  const dirs = fixtureDirs();
  try {
    keyFixture(dirs.directory);
    const request = faRecord.createFeatureAcceptanceRequest(faInput());
    const name = faWriteRequest(dirs, { ...request, startedNote: "another note", intentSha256: request.intentSha256 });
    let asked = 0;
    assert.throws(() => runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--request", `scratch/${name}`], { readConfirmation: () => { asked += 1; return "approve"; } }),
      (error) => /feature-acceptance request does not bind its exact feature, candidate, Critic course, open checks and intent digest/u.test(error.message)
        && /changed after it was written/u.test(error.message) && /delete it/u.test(error.message) && /rerun the identical finish-feature\.mjs command/u.test(error.message) && /writes a fresh request/u.test(error.message));
    assert.equal(asked, 0);
    assert.equal(existsSync(join(dirs.repoRoot, "scratch", name.replace("request", "proof"))), false, "nothing was signed");
  } finally {
    cleanup(dirs);
  }
});

test("sign-intent refuses a feature-acceptance request whose bound parts no longer match its intent digest before any passphrase prompt", () => {
  const dirs = fixtureDirs();
  try {
    keyFixture(dirs.directory);
    const request = faRecord.createFeatureAcceptanceRequest(faInput());
    const tampered = [
      { ...request, openChecks: [...request.openChecks, "an extra check"] },
      { ...request, openChecks: request.openChecks.slice(1) },
      { ...request, startedNote: "another note" },
      { ...request, criticCourseKey: "d".repeat(64) },
      { ...request, candidate: { commit: "3".repeat(40), tree: FA_TREE } },
      { ...request, featureId: "greenfield-43" },
      { ...request, surplus: true },
    ];
    for (const record of tampered) {
      const name = faWriteRequest(dirs, { ...record, intentSha256: request.intentSha256 });
      let asked = 0;
      assert.throws(() => runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--request", `scratch/${name}`], { readConfirmation: () => { asked += 1; return "approve"; } }),
        /feature-acceptance request does not bind its exact feature, candidate, Critic course, open checks and intent digest/);
      assert.equal(asked, 0, "refused before the signer is asked anything");
      assert.equal(existsSync(join(dirs.repoRoot, "scratch", name.replace("request", "proof"))), false);
    }
  } finally {
    cleanup(dirs);
  }
});

test("a feature-acceptance request is built only from a feature, a candidate, open checks and a safe note, and the Critic course key may be absent (null) but never malformed", () => {
  const built = faRecord.createFeatureAcceptanceRequest(faInput());
  assert.equal(built.schema, faRecord.FEATURE_ACCEPTANCE_REQUEST_SCHEMA);
  assert.equal(built.approvalIntent.value.kind, "feature-acceptance");
  assert.equal(built.approvalIntent.value.decision, "accept-feature");
  assert.equal(built.criticCourseKey, FA_COURSE);
  assert.equal(built.approvalIntent.sha256, built.intentSha256);
  const fallback = faRecord.createFeatureAcceptanceRequest(faInput({ criticCourseKey: null }));
  assert.equal(fallback.criticCourseKey, null, "the fallback binds commit and tree only");
  assert.notEqual(fallback.intentSha256, built.intentSha256, "the course key is part of what is signed");
  assert.equal(faRecord.createFeatureAcceptanceRequest(faInput({ startedNote: null })).startedNote, null);
  assert.equal(faRecord.createFeatureAcceptanceRequest(faInput({ startedNote: undefined })).startedNote, null, "an absent note is null");
  const refused = {
    "no feature": { featureId: "" }, "bad feature": { featureId: "Not A Feature" },
    "no candidate": { candidate: null }, "equal commit and tree": { candidate: { commit: FA_COMMIT, tree: FA_COMMIT } }, "short commit": { candidate: { commit: "abc", tree: FA_TREE } },
    "short course key": { criticCourseKey: "abc" }, "empty course key": { criticCourseKey: "" }, "numeric course key": { criticCourseKey: 7 },
    "no open checks": { openChecks: [] }, "blank open check": { openChecks: ["  "] }, "not a list": { openChecks: "a check" },
    "empty note": { startedNote: "" }, "control character": { startedNote: "line one\nline two" }, "too long": { startedNote: "x".repeat(501) },
    "a posix path": { startedNote: "started from /home/someone/work/run.sh" }, "a drive path": { startedNote: "started from C:\\work\\run.cmd" },
  };
  for (const [what, extra] of Object.entries(refused)) assert.equal(faRecord.createFeatureAcceptanceRequest(faInput(extra)), null, what);
  assert.notEqual(faRecord.createFeatureAcceptanceRequest(faInput({ startedNote: "x".repeat(500) })), null, "500 characters are the limit");
  assert.equal(faRecord.createFeatureAcceptanceRequest(), null);
  const described = faRecord.describeFeatureAcceptanceRequest(built, built.intentSha256);
  assert.equal(described.resolved, true);
  assert.equal(faRecord.describeFeatureAcceptanceRequest(built, "f".repeat(64)), null, "another digest than the one signed");
  assert.equal(faRecord.describeFeatureAcceptanceRequest({ ...built, surplus: 1 }, built.intentSha256), null);
  assert.equal(faRecord.describeFeatureAcceptanceRequest(null, built.intentSha256), null);
  assert.ok(faRecord.describeFeatureAcceptanceRequest(fallback, fallback.intentSha256).lines.some((line) => /Critic course: not bound/u.test(line)));
  assert.ok(faRecord.describeFeatureAcceptanceRequest(faRecord.createFeatureAcceptanceRequest(faInput({ startedNote: null })), faRecord.createFeatureAcceptanceRequest(faInput({ startedNote: null })).intentSha256).lines.some((line) => /no note was given/u.test(line)));
});

// C70 Z (T1 S3; ADR-0056 addendum 2026-11-28, AC-264 is the closest existing accepted criterion, Spec unchanged): the merged acceptance-and-push request. ONE critical-action push intent signed at the acceptance stop over
// the accepted candidate A: it holds every item the signer is shown, and the card is produced from the request alone. The purpose is a product acceptance first.
const MG_PURPOSE_EN = "Signing means: I tested this result and accept it, and it may be pushed.";
const MG_PURPOSE_DE = "Mit der Signatur erkläre ich: Ich habe dieses Ergebnis getestet und nehme es ab, und es darf gepusht werden.";
const mgInput = (extra = {}) => ({
  featureId: "greenfield-42", candidate: { commit: FA_COMMIT, tree: FA_TREE }, planSha256: "5".repeat(64), specSha256: "6".repeat(64), remote: "origin", destination: "refs/heads/main",
  threatModel: { path: "project/push-threat-model.md", sha256: "7".repeat(64) }, expiresAt: "2026-11-29T20:00:00.000Z", language: "en",
  acceptance: { openChecks: ["a manual check of the sign-in screen", faRecord.STANDING_OPEN_CHECK], startedNote: "started with npm start, the sign-in screen showed", verified: "the close ran the candidate Verify before asking and it passed",
    criteria: { specSha256: "6".repeat(64), ids: ["AC-1", "AC-2"], rows: [{ id: "AC-1", text: "WHEN a user signs in, the system SHALL show the dashboard." }, { id: "AC-2", text: "WHEN a user signs out, the system SHALL return to the sign-in screen." }] },
    start: { path: "README.md", sha256: "8".repeat(64) } }, ...extra });
function mgSignedFixture(input = mgInput()) {
  const dirs = fixtureDirs();
  const { authority } = keyFixture(dirs.directory);
  anchorFixtureKey(dirs.repoRoot, dirs.directory);
  const request = faRecord.createMergedAcceptanceRequest(input);
  mkdirSync(join(dirs.repoRoot, "scratch"), { recursive: true });
  const name = `acceptance-push-request-${request.intentSha256.slice(0, 16)}.json`;
  writeFileSync(join(dirs.repoRoot, "scratch", name), `${JSON.stringify(request, null, 2)}\n`);
  const prompts = [];
  const result = runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--request", `scratch/${name}`], disclosureChannel({ readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; } }));
  const proofFile = join(dirs.repoRoot, "scratch", name.replace("request", "proof"));
  return { dirs, authority, request, name, prompts, result, proofFile, proof: existsSync(proofFile) ? JSON.parse(readFileSync(proofFile, "utf8")) : null };
}

test("C70-Z-MG1: the merged request is ONE critical-action push intent over the accepted candidate and its signed subject v2 holds every displayed item", () => {
  const built = faRecord.createMergedAcceptanceRequest(mgInput());
  assert.notEqual(built, null);
  assert.equal(built.schema, faRecord.MERGED_ACCEPTANCE_REQUEST_SCHEMA);
  assert.equal(built.schema, "pipeline.feature-acceptance-push-request.v1");
  assert.equal(built.intentSha256, built.approvalIntent.sha256);
  assert.equal(built.approvalIntent.value.kind, "critical-action", "the shared critical-action intent, so the push readers rebuild it");
  assert.deepEqual(Object.keys(built.subject).sort(), ["acceptance", "destination", "followUp", "remote", "sourceCommit", "threatModel"]);
  assert.equal(built.subject.sourceCommit, FA_COMMIT);
  assert.deepEqual(built.subject.followUp, { rule: "close-own-paths.v1", featureId: "greenfield-42", maxCommits: 3 });
  assert.deepEqual(built.subject.acceptance.openChecks, mgInput().acceptance.openChecks);
  assert.equal(built.subject.acceptance.featureId, "greenfield-42");
  assert.equal(built.subject.acceptance.startedNote, "started with npm start, the sign-in screen showed");
  assert.deepEqual(built.subject.acceptance.start, { path: "README.md", sha256: "8".repeat(64) });
  assert.deepEqual(built.subject.acceptance.criteria.ids, ["AC-1", "AC-2"]);
  assert.deepEqual(built.action, { kind: "push", subjectSha256: criticalActionSubjectSha256({ kind: "push", candidate: { commit: FA_COMMIT, tree: FA_TREE }, subject: built.subject }), expiresAt: "2026-11-29T20:00:00.000Z" });
  assert.equal(built.approvalIntent.value.subjectSha256, criticalActionSha256(built.action));
  assert.equal(built.approvalIntent.value.planSha256, "5".repeat(64)); assert.equal(built.approvalIntent.value.specSha256, "6".repeat(64));
  const other = faRecord.createMergedAcceptanceRequest(mgInput({ destination: "refs/heads/other" }));
  assert.notEqual(other.intentSha256, built.intentSha256, "the destination is signed");
  assert.notEqual(faRecord.createMergedAcceptanceRequest(mgInput({ expiresAt: "2026-11-29T21:00:00.000Z" })).intentSha256, built.intentSha256, "the expiry is signed");
  assert.notEqual(faRecord.createMergedAcceptanceRequest(mgInput({ acceptance: { ...mgInput().acceptance, startedNote: null } })).intentSha256, built.intentSha256, "the started note is signed");
  assert.notEqual(faRecord.createMergedAcceptanceRequest(mgInput({ acceptance: { ...mgInput().acceptance, openChecks: [faRecord.STANDING_OPEN_CHECK] } })).intentSha256, built.intentSha256, "the open checks are signed");
});

test("C70-Z-MG2: the merged request is built only from a complete closed input; nothing else yields a request", () => {
  const refused = {
    "no threat model": { threatModel: null }, "bad remote": { remote: "-evil" }, "bad destination": { destination: "main" }, "expiry not an ISO instant": { expiresAt: "tomorrow" }, "no language": { language: "fr" },
    "bad feature": { featureId: "Not A Feature" }, "equal commit and tree": { candidate: { commit: FA_COMMIT, tree: FA_COMMIT } }, "bad plan digest": { planSha256: "abc" },
    "no open checks": { acceptance: { ...mgInput().acceptance, openChecks: [] } }, "ten open checks": { acceptance: { ...mgInput().acceptance, openChecks: Array.from({ length: 10 }, (_, index) => `check ${index}`) } },
    "no criteria": { acceptance: { ...mgInput().acceptance, criteria: null } }, "thirty-one rows": { acceptance: { ...mgInput().acceptance, criteria: { specSha256: "6".repeat(64), ids: Array.from({ length: 31 }, (_, index) => `AC-${index + 1}`), rows: Array.from({ length: 31 }, (_, index) => ({ id: `AC-${index + 1}`, text: "row" })) } } },
    "no start": { acceptance: { ...mgInput().acceptance, start: null } }, "a path in the note": { acceptance: { ...mgInput().acceptance, startedNote: "started from /home/someone/run.sh" } },
    "a multi-line verify statement": { acceptance: { ...mgInput().acceptance, verified: "line one\nline two" } },
  };
  for (const [what, extra] of Object.entries(refused)) assert.equal(faRecord.createMergedAcceptanceRequest(mgInput(extra)), null, what);
  assert.equal(faRecord.createMergedAcceptanceRequest(), null);
  assert.notEqual(faRecord.createMergedAcceptanceRequest(mgInput({ language: "de" })), null);
  assert.notEqual(faRecord.createMergedAcceptanceRequest(mgInput({ acceptance: { ...mgInput().acceptance, startedNote: null } })), null, "an absent note is null");
});

test("C70-Z-MG3: the merged card is produced from the request alone: the purpose line first, then what to test, the open checks, the acceptance criteria, the target, the expiry and the follow-up rule", () => {
  for (const [language, purpose] of [["en", MG_PURPOSE_EN], ["de", MG_PURPOSE_DE]]) {
    const built = faRecord.createMergedAcceptanceRequest(mgInput({ language }));
    const described = faRecord.describeMergedAcceptanceRequest(built, built.intentSha256);
    assert.equal(described.resolved, true);
    assert.ok(described.lines[0].includes(purpose), `${language}: the purpose is the first line: ${described.lines[0]}`);
    const text = described.lines.join("\n");
    for (const shown of ["greenfield-42", FA_COMMIT, FA_TREE, "README.md", "8".repeat(64), "started with npm start, the sign-in screen showed", "a manual check of the sign-in screen", faRecord.STANDING_OPEN_CHECK, "AC-1", "AC-2", "the system SHALL show the dashboard", "origin", "refs/heads/main", "2026-11-29T20:00:00.000Z", "close-own-paths.v1", "project/push-threat-model.md", "the close ran the candidate Verify before asking and it passed"]) {
      assert.ok(text.includes(shown), `${language}: the signer is shown: ${shown}`);
    }
    assert.match(text, /agent's (?:own )?(?:statement|note)|Aussage des Agenten|Notiz des Agenten/u, `${language}: the note is labelled as the agent's statement`);
    assert.doesNotMatch(text, /approves no push/u, "the merged kind never says it approves no push");
    assert.ok(described.displayLimit >= described.lines.length, "the signing disclosure shows the whole card");
  }
  const built = faRecord.createMergedAcceptanceRequest(mgInput());
  assert.equal(faRecord.describeMergedAcceptanceRequest(built, "f".repeat(64)), null, "another digest than the one signed");
  for (const tampered of [{ ...built, subject: { ...built.subject, remote: "elsewhere" } }, { ...built, language: "de" }, { ...built, surplus: 1 }, { ...built, action: { ...built.action, expiresAt: "2030-01-01T00:00:00.000Z" } }]) {
    assert.equal(faRecord.describeMergedAcceptanceRequest(tampered, built.intentSha256), null, "a request changed after it was written resolves to nothing");
  }
});

test("C70-Z-MG4: sign-intent shows the merged card whole (purpose first), mirrors a verifiable proof, and the acceptance is verified without the push expiry", { skip: REQUIRES_OPENSSL }, () => {
  const fixture = mgSignedFixture();
  try {
    assert.equal(fixture.result.ok, true); assert.equal(fixture.prompts.length, 1);
    const prompt = fixture.prompts[0];
    for (const shown of [MG_PURPOSE_EN, "README.md", "AC-1", "AC-2", "a manual check of the sign-in screen", faRecord.STANDING_OPEN_CHECK, "refs/heads/main", "close-own-paths.v1"]) assert.ok(prompt.includes(shown), `the signer is shown: ${shown}`);
    assert.ok(prompt.indexOf(MG_PURPOSE_EN) < prompt.indexOf("AC-1"), "the purpose comes before the criteria");
    assert.notEqual(fixture.proof, null, "the proof is mirrored next to the request");
    const checked = faRecord.verifyMergedAcceptanceProof({ request: fixture.request, proof: fixture.proof, trustAnchors: [fixture.authority] });
    assert.equal(checked.verified, true);
    assert.deepEqual({ kind: checked.authority.kind, candidateCommit: checked.authority.candidateCommit, intentSha256: checked.authority.intentSha256 }, { kind: "po-signature", candidateCommit: FA_COMMIT, intentSha256: fixture.request.intentSha256 });
    assert.deepEqual(Object.keys(checked.criticalProof).sort(), ["action", "intentSha256", "proof", "proofSha256"], "the shape the push readers record and rebuild");
    assert.equal(checked.criticalProof.action.expiresAt, "2026-11-29T20:00:00.000Z", "the acceptance is verified long after the 12-hour push window");
    assert.deepEqual(faRecord.verifyMergedAcceptanceProof({ request: fixture.request, proof: fixture.proof, trustAnchors: [] }), { verified: false, code: "ACCEPTANCE-NO-TRUST-ANCHOR" });
    assert.deepEqual(faRecord.verifyMergedAcceptanceProof({ request: fixture.request, proof: fixture.proof, trustAnchors: [{ keyReference: "another-key", publicKeySha256: fixture.authority.publicKeySha256 }] }), { verified: false, code: "ACCEPTANCE-PROOF-KEY-UNTRUSTED" });
    assert.deepEqual(faRecord.verifyMergedAcceptanceProof({ request: { ...fixture.request, language: "de" }, proof: fixture.proof, trustAnchors: [fixture.authority] }), { verified: false, code: "ACCEPTANCE-PROOF-INVALID" }, "a request that no longer re-derives is never verified");
    assert.deepEqual(faRecord.verifyMergedAcceptanceProof({ request: fixture.request, proof: { ...fixture.proof, signatureBase64: Buffer.from("not the signature").toString("base64") }, trustAnchors: [fixture.authority] }), { verified: false, code: "ACCEPTANCE-PROOF-INVALID" });
  } finally {
    cleanup(fixture.dirs);
  }
});

test("C70-Z-MG5: a request whose bound parts no longer match its intent digest is refused by sign-intent before any passphrase prompt", () => {
  const dirs = fixtureDirs();
  try {
    keyFixture(dirs.directory);
    const request = faRecord.createMergedAcceptanceRequest(mgInput());
    mkdirSync(join(dirs.repoRoot, "scratch"), { recursive: true });
    for (const record of [{ ...request, subject: { ...request.subject, destination: "refs/heads/other" } }, { ...request, surplus: true }]) {
      const name = `acceptance-push-request-${request.intentSha256.slice(0, 16)}.json`;
      writeFileSync(join(dirs.repoRoot, "scratch", name), `${JSON.stringify(record, null, 2)}\n`);
      let asked = 0;
      assert.throws(() => runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--request", `scratch/${name}`], { readConfirmation: () => { asked += 1; return "approve"; } }), /merged acceptance-and-push request does not bind/);
      assert.equal(asked, 0, "refused before the signer is asked anything");
      assert.equal(existsSync(join(dirs.repoRoot, "scratch", name.replace("request", "proof"))), false);
    }
  } finally {
    cleanup(dirs);
  }
});

test("C70-Z-MG6: the purpose kind feature-acceptance-push says I tested this result and accept it and it may be pushed, in both languages; the plain feature-acceptance purpose is unchanged", async () => {
  const card = await import("../lib/critical-action-approval-card.mjs");
  const en = card.signatureHandoverPurpose({ kind: "feature-acceptance-push", language: "en" }); const de = card.signatureHandoverPurpose({ kind: "feature-acceptance-push", language: "de" });
  assert.equal(en.approves, MG_PURPOSE_EN); assert.equal(de.approves, MG_PURPOSE_DE);
  assert.ok(en.text.startsWith(MG_PURPOSE_EN), "acceptance first, in the first words");
  for (const purpose of [en, de]) {
    for (const field of ["binds", "afterSigning", "withoutSigning"]) assert.ok(purpose[field].length >= 20, field);
    assert.equal(purpose.lines.every((line) => line.length > 0 && line.length <= 72), true, "lines fit 72 columns");
    assert.doesNotMatch(purpose.text, /approves no push|genehmigt keinen Push/iu);
  }
  assert.match(en.afterSigning, /accept/u); assert.match(en.withoutSigning, /stays open|no push/u);
  assert.equal(card.signatureHandoverPurpose({ kind: "feature-acceptance", language: "en" }).approves, "Approves final product acceptance of the verified feature candidate so feature close can complete.", "the plain acceptance purpose is unchanged");
});

// The record: a chat record is byte-identical to what the close writes today; a signed record keeps Candidate, Answer and the Open checks list in the old shape, so an older plugin
// still reads it as an acceptance of that candidate (it ignores every other line), and only a well-formed Basis line makes a record signed.
const FA_RECORD_CHECKS = ["a manual check of the sign-in screen", faRecord.STANDING_OPEN_CHECK];
const FA_BASIS = { keyReference: "local-po-key", intentSha256: "a".repeat(64), proofSha256: "b".repeat(64) };
const faChatRecord = () => ["<!-- close-acceptance:begin -->", "## Human acceptance of this feature package", "", `- Candidate: \`${FA_COMMIT}\``, "- Answer (literal): \"yes, I accept\"", "- Open checks:",
  ...FA_RECORD_CHECKS.map((check) => `  - ${check}`),
  "- Record type: an attribution record of the human's answer in the chat, not a signature and not proof; the performed close counts as the human acceptance of this feature package.", "<!-- close-acceptance:end -->"].join("\n");
const faSignedInput = () => ({ candidate: FA_COMMIT, answer: `accepted by signature (intent ${"a".repeat(16)})`, openChecks: FA_RECORD_CHECKS, basis: "signature", authority: FA_BASIS });
// A verbatim copy of parseAcceptanceRecord as it was before the basis (what an older plugin runs).
function faOldParse(text) {
  const all = String(text).split(/\r?\n/u); const from = all.findIndex((line) => line.trim() === "<!-- close-acceptance:begin -->"); const to = all.findIndex((line, index) => index > from && line.trim() === "<!-- close-acceptance:end -->");
  if (from < 0 || to < 0) return null;
  const block = all.slice(from, to); const candidate = /^- Candidate: `([0-9a-f]{40}|[0-9a-f]{64})`\s*$/u; const answer = /^- Answer \(literal\): (".*")\s*$/u;
  const found = block.map((line) => candidate.exec(line)).find((match) => match !== null); let literal = null;
  for (const line of block) { const match = answer.exec(line); if (match !== null) { try { literal = JSON.parse(match[1]); } catch { literal = null; } } }
  if (!found || typeof literal !== "string" || literal.trim() === "") return null;
  const checksAt = block.findIndex((line) => line.trim() === "- Open checks:");
  const openChecks = checksAt < 0 ? [] : block.slice(checksAt + 1).filter((line) => /^ {2}- /u.test(line)).map((line) => line.slice(4).trim());
  return { candidate: found[1], answer: literal, openChecks };
}

test("a chat acceptance record renders byte-identically to today, with or without a basis argument, and parses as an attribution record", () => {
  const chat = { candidate: FA_COMMIT, answer: "yes, I accept", openChecks: FA_RECORD_CHECKS };
  assert.equal(faRecord.renderAcceptanceSection(chat), faChatRecord());
  assert.equal(faRecord.renderAcceptanceSection({ ...chat, basis: undefined }), faChatRecord());
  assert.equal(faRecord.renderAcceptanceSection({ ...chat, basis: null }), faChatRecord());
  const parsed = faRecord.parseAcceptanceRecord(faChatRecord());
  assert.deepEqual([parsed.candidate, parsed.answer, parsed.openChecks, parsed.basis, parsed.signature], [FA_COMMIT, "yes, I accept", FA_RECORD_CHECKS, "attribution", null]);
  assert.equal(faRecord.renderAcceptanceSection(parsed), faChatRecord(), "a parsed chat record written back (a rerun) stays byte-identical");
});

test("a signed acceptance record adds a Basis line before the open checks, names itself a signed record, parses as signature and is still read as an acceptance by the old parser", () => {
  const signed = faRecord.renderAcceptanceSection(faSignedInput());
  const basisLine = `- Basis: signature (key local-po-key, intent ${"a".repeat(16)}, proof ${"b".repeat(16)})`;
  const chatLines = faChatRecord().split("\n");
  const rows = signed.split("\n");
  assert.equal(rows[rows.findIndex((line) => line.startsWith("- Open checks:")) - 1], basisLine, "the only new top-level line stands right before the open checks");
  assert.deepEqual(rows.filter((line) => !line.startsWith("- Answer (literal)") && line !== basisLine && !line.startsWith("- Record type:")), chatLines.filter((line) => !line.startsWith("- Answer (literal)") && !line.startsWith("- Record type:")), "everything else is as in a chat record");
  const recordType = rows.find((line) => line.startsWith("- Record type:"));
  assert.match(recordType, /signed acceptance by the PO's key/u);
  assert.doesNotMatch(recordType, /not a signature|attribution/u, "a signed record never says it is an attribution record");
  assert.ok(!signed.includes("attribution record of the human's answer in the chat"));
  const parsed = faRecord.parseAcceptanceRecord(signed);
  assert.equal(parsed.basis, "signature");
  assert.deepEqual(parsed.signature, { keyReference: "local-po-key", intent: "a".repeat(16), proof: "b".repeat(16) });
  assert.deepEqual([parsed.candidate, parsed.answer, parsed.openChecks], [FA_COMMIT, `accepted by signature (intent ${"a".repeat(16)})`, FA_RECORD_CHECKS]);
  assert.deepEqual(faOldParse(signed), { candidate: FA_COMMIT, answer: `accepted by signature (intent ${"a".repeat(16)})`, openChecks: FA_RECORD_CHECKS }, "an older plugin reads the signed record as an acceptance of that candidate");
  assert.deepEqual(faOldParse(faRecord.applyAcceptanceSection("# Acceptance\r\n\r\nintro\r\n", signed)), faOldParse(signed), "also in a CRLF file");
  assert.equal(faRecord.parseAcceptanceRecord(faRecord.applyAcceptanceSection("# Acceptance\r\n\r\nintro\r\n", signed)).basis, "signature");
});

test("only a well-formed Basis line inside the managed section makes a record signed, and a malformed basis is never rendered", () => {
  for (const line of ["- Basis: signature", "- Basis: signature (key local-po-key, intent short, proof bbbbbbbbbbbbbbbb)", "- Basis: attribution", "- Basis: signature (key a b, intent aaaaaaaaaaaaaaaa, proof bbbbbbbbbbbbbbbb)", "  - Basis: signature (key k, intent aaaaaaaaaaaaaaaa, proof bbbbbbbbbbbbbbbb)"]) {
    const text = faChatRecord().replace("- Open checks:", `${line}\n- Open checks:`);
    assert.equal(faRecord.parseAcceptanceRecord(text).basis, "attribution", line);
  }
  const outside = `- Basis: signature (key k, intent ${"a".repeat(16)}, proof ${"b".repeat(16)})\n${faChatRecord()}`;
  assert.equal(faRecord.parseAcceptanceRecord(outside).basis, "attribution", "a line outside the managed section does not count");
  for (const authority of [{}, undefined, null, "local-po-key", { ...FA_BASIS, keyReference: "" }, { ...FA_BASIS, keyReference: "two words" }, { ...FA_BASIS, keyReference: "a,b" }, { ...FA_BASIS, intentSha256: "xyz" }, { ...FA_BASIS, proofSha256: undefined }]) {
    assert.throws(() => faRecord.renderAcceptanceSection({ ...faSignedInput(), authority }), /basis/iu);
  }
  for (const basis of ["other", "Signature", {}, true]) assert.throws(() => faRecord.renderAcceptanceSection({ ...faSignedInput(), basis }), /basis/iu);
});

test("writing and reading a signed acceptance record keeps the record, its basis and an honest amendment reason, and the handover names a signed record as signed", () => {
  const root = mkdtempSync(join(tmpdir(), "fa-record-"));
  try {
    const feature = "greenfield-42";
    const writeAt = (name, record) => { const file = join(root, "specs", name, "acceptance.md"); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, "# Acceptance\n"); return faRecord.writeAcceptanceRecord({ root, featureId: name, record }); };
    // chat: the handover sentence is exactly today's.
    writeAt(feature, { candidate: FA_COMMIT, answer: "yes, I accept", openChecks: FA_RECORD_CHECKS });
    const chatRead = faRecord.readAcceptanceRecord(root, feature);
    assert.equal(chatRead.basis, "attribution");
    const chatLine = faRecord.closedHandoverLines(root, feature)[2];
    assert.equal(chatLine, `**Product acceptance:** recorded in \`specs/${feature}/acceptance.md\` for candidate \`${FA_COMMIT}\` (an attribution record of the human's answer, not a signature); open checks: ${FA_RECORD_CHECKS.join("; ")}.`);
    // signature.
    const other = "greenfield-43";
    writeAt(other, faSignedInput());
    const signedRead = faRecord.readAcceptanceRecord(root, other);
    assert.equal(signedRead.basis, "signature");
    assert.equal(signedRead.path, `specs/${other}/acceptance.md`);
    const signedLine = faRecord.closedHandoverLines(root, other)[2];
    assert.match(signedLine, /^\*\*Product acceptance:\*\* recorded in `specs\/greenfield-43\/acceptance\.md` for candidate `1{40}` \(a signed acceptance/u);
    assert.ok(signedLine.includes("local-po-key") && signedLine.includes("a".repeat(16)) && signedLine.includes("b".repeat(16)) && signedLine.includes(FA_RECORD_CHECKS.join("; ")));
    assert.doesNotMatch(signedLine, /not a signature/u);
    assert.match(signedLine, /not verified again here/u, "the handover does not claim to have verified the proof");
    // the amendment reason of a registered, non-authority entry says what the record is.
    const manifest = (name, reason) => { const file = join(root, "specs", name, "lifecycle.json"); mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `${JSON.stringify({ artifacts: [{ class: "acceptance", path: `specs/${name}/acceptance.md`, sha256: "0".repeat(64) }] })}\n`); return { file, reason }; };
    for (const [name, record, expected] of [["greenfield-44", { candidate: FA_COMMIT, answer: "yes, I accept", openChecks: FA_RECORD_CHECKS, basis: "attribution" }, /attribution record, no signature/u], ["greenfield-45", faSignedInput(), /signed acceptance/u]]) {
      const { file } = manifest(name, expected);
      mkdirSync(dirname(join(root, "specs", name, "acceptance.md")), { recursive: true }); writeFileSync(join(root, "specs", name, "acceptance.md"), "# Acceptance\n");
      assert.ok(faRecord.writeAcceptanceRecord({ root, featureId: name, record }).includes(`specs/${name}/lifecycle.json`));
      assert.match(JSON.parse(readFileSync(file, "utf8")).artifacts[0].amendment.reason, expected);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("sign-intent rejects a bootstrap acknowledgement request whose displayed action and intent digest disagree", () => {
  const dirs = fixtureDirs();
  try {
    keyFixture(dirs.directory);
    const action = {
      kind: "bootstrap-plan-acknowledgement",
      decision: "content-sound-and-spec-consistent",
      root: dirs.repoRoot,
      featureId: "greenfield-tampered",
      checkpoint: { revision: 7, sha256: "a".repeat(64) },
      prd: { path: "specs/greenfield-tampered/prd.md", sha256: "b".repeat(64) },
      spec: { path: "specs/greenfield-tampered/spec.md", sha256: "c".repeat(64) },
    };
    const tamperedIntent = "d".repeat(64);
    const scratchDir = join(dirs.repoRoot, "scratch");
    mkdirSync(scratchDir, { recursive: true });
    const requestPath = `scratch/bootstrap-plan-acknowledgement-request-${tamperedIntent}.json`;
    writeFileSync(join(dirs.repoRoot, requestPath), `${JSON.stringify({
      schema: "pipeline.bootstrap-plan-acknowledgement-request.v1", intentSha256: tamperedIntent, action,
    }, null, 2)}\n`);
    assert.throws(
      () => runHumanApproval([
        "sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
        "--request", requestPath,
      ], { readConfirmation: () => "approve" }),
      /bootstrap acknowledgement request does not bind its exact action and intent digest/,
    );
    assert.equal(existsSync(join(scratchDir, `bootstrap-plan-acknowledgement-proof-${tamperedIntent}.json`)), false);
  } finally {
    cleanup(dirs);
  }
});

test("NVA-SWEEP-F2: sign-intent --request is rejected outside this repository's own scratch/ tree", () => {
  const dirs = fixtureDirs();
  try {
    keyFixture(dirs.directory);
    const outsideDir = join(dirs.repoRoot, "not-scratch");
    mkdirSync(outsideDir, { recursive: true });
    writeFileSync(join(outsideDir, "reconcile-request-1.json"), `${JSON.stringify({ intentSha256: "a".repeat(64) }, null, 2)}\n`);
    assert.throws(
      () => runHumanApproval(
        ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--request", "not-scratch/reconcile-request-1.json"],
        { readConfirmation: () => "approve" },
      ),
      /--request must be a path inside this repository's own scratch\/ directory/,
    );
  } finally {
    cleanup(dirs);
  }
});

test("NVA-SWEEP-F2: sign-intent rejects supplying both --intent-sha256 and --request, and rejects supplying neither", () => {
  const dirs = fixtureDirs();
  try {
    assert.throws(
      () => runHumanApproval(
        ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", "a".repeat(64), "--request", "scratch/reconcile-request-1.json"],
        {},
      ),
      /Usage:/,
      "both flags together must be rejected",
    );
    assert.throws(
      () => runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory], {}),
      /Usage:/,
      "neither flag must be rejected",
    );
  } finally {
    cleanup(dirs);
  }
});

test("NVA-SWEEP-F2: sign-intent --request fails closed on malformed JSON, a missing intentSha256 field, and a basename that cannot derive a sibling proof/signer name", () => {
  const dirs = fixtureDirs();
  try {
    keyFixture(dirs.directory);
    const scratchDir = join(dirs.repoRoot, "scratch");
    mkdirSync(scratchDir, { recursive: true });
    const dependencies = { readConfirmation: () => "approve" };

    writeFileSync(join(scratchDir, "reconcile-request-bad.json"), "not json");
    assert.throws(
      () => runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--request", "scratch/reconcile-request-bad.json"], dependencies),
      /--request must contain valid JSON/,
    );

    writeFileSync(join(scratchDir, "reconcile-request-missing.json"), `${JSON.stringify({ other: "field" }, null, 2)}\n`);
    assert.throws(
      () => runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--request", "scratch/reconcile-request-missing.json"], dependencies),
      /--request JSON must carry an intentSha256 field/,
    );

    writeFileSync(join(scratchDir, "unnamed-42.json"), `${JSON.stringify({ intentSha256: "a".repeat(64) }, null, 2)}\n`);
    assert.throws(
      () => runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--request", "scratch/unnamed-42.json"], dependencies),
      /must contain "request" so sibling proof\/signer paths can be derived/,
    );
  } finally {
    cleanup(dirs);
  }
});

// NVA-SWEEP-F2f-REWORK (Critic finding 1): the same symlink/hardlink hardening
// artifactPath() already applies to every other write target of this command must also
// cover the two new scratch/ mirror write targets, and the --request READ path must be
// symmetrically hardened against a symlink pointing outside the repository's scratch/
// tree. Both fixture symlinks below point at a file OUTSIDE the repository (a separate
// tmpdir, never `dirs.repoRoot`/`dirs.directory`), so each test removes that tmpdir
// itself in its own `finally` -- `cleanup()` only knows about the two `fixtureDirs()`
// paths and would otherwise leave a dangling symlink target behind.
test("NVA-SWEEP-F2f-REWORK: sign-intent --request refuses to follow a symlink planted at the derived scratch proof/signer sibling path", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = fixtureDirs();
  const outsideDir = fixtureTemp("po-sign-intent-outside-target-");
  try {
    keyFixture(dirs.directory);
    // ALF-B5-AC256 (QG-04): the signing readiness guarantee runs before the scratch-mirror hardening this case
    // pins, and it refuses a key with no committed trust anchor (key-anchor-mismatch). The fixture now carries
    // the anchor like its siblings; the symlink refusal and the untouched victim file are asserted unchanged.
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const intentSha256 = createHash("sha256").update("pipeline.gmw-reconcile-symlink-sibling-fixture").digest("hex");
    const scratchDir = join(dirs.repoRoot, "scratch");
    mkdirSync(scratchDir, { recursive: true });
    const requestPath = join(scratchDir, "reconcile-request-99.json");
    writeFileSync(requestPath, `${JSON.stringify({ intentSha256 }, null, 2)}\n`);

    const victimPath = join(outsideDir, "victim.json");
    writeFileSync(victimPath, "original content, must not be overwritten");
    // Plant a symlink at the exact DERIVED sibling path, pointing outside the repository.
    symlinkSync(victimPath, join(scratchDir, "reconcile-proof-99.json"));

    assert.throws(
      () => runHumanApproval(
        ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--request", "scratch/reconcile-request-99.json"],
        { readConfirmation: () => "approve" },
      ),
      /scratch mirror artifacts must be unlinked regular files/,
    );
    assert.equal(readFileSync(victimPath, "utf8"), "original content, must not be overwritten", "the symlink target outside the repository must not be overwritten");
  } finally {
    cleanup(dirs);
    rmSync(outsideDir, { recursive: true, force: true });
  }
});

test("NVA-SWEEP-F2f-REWORK: sign-intent --request rejects a symlink planted at the --request path itself, pointing outside scratch/", () => {
  const dirs = fixtureDirs();
  const outsideDir = fixtureTemp("po-sign-intent-outside-request-");
  try {
    keyFixture(dirs.directory);
    const outsideRequestPath = join(outsideDir, "planted-request.json");
    writeFileSync(outsideRequestPath, `${JSON.stringify({ intentSha256: "a".repeat(64) }, null, 2)}\n`);
    const scratchDir = join(dirs.repoRoot, "scratch");
    mkdirSync(scratchDir, { recursive: true });
    // The --request path itself is a symlink resolving outside this repository entirely.
    symlinkSync(outsideRequestPath, join(scratchDir, "reconcile-request-77.json"));

    assert.throws(
      () => runHumanApproval(
        ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--request", "scratch/reconcile-request-77.json"],
        { readConfirmation: () => "approve" },
      ),
      /--request must be a path inside this repository's own scratch\/ directory/,
    );
  } finally {
    cleanup(dirs);
    rmSync(outsideDir, { recursive: true, force: true });
  }
});

test("NVA-SWEEP-F2f-REWORK: sign-intent --request fails with the pre-existing message, not a raw exception, when the request path does not exist yet", () => {
  const dirs = fixtureDirs();
  try {
    keyFixture(dirs.directory);
    mkdirSync(join(dirs.repoRoot, "scratch"), { recursive: true });
    assert.throws(
      () => runHumanApproval(
        ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--request", "scratch/reconcile-request-missing-entirely.json"],
        { readConfirmation: () => "approve" },
      ),
      /--request could not be read/,
    );
  } finally {
    cleanup(dirs);
  }
});

test("NVA-SWEEP-F2f-REWORK: sign-intent rejects a malformed --intent-sha256 supplied together with --request as \"both flags together\", while the standalone malformed-digest rejection (no --request) still works", () => {
  const dirs = fixtureDirs();
  try {
    assert.throws(
      () => runHumanApproval(
        ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", "z".repeat(64), "--request", "scratch/reconcile-request-1.json"],
        {},
      ),
      /Usage:/,
      "a malformed --intent-sha256 supplied together with --request must be rejected as both flags together, not silently discarded",
    );
    assert.throws(
      () => runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", "z".repeat(64)], {}),
      /Usage:/,
      "a standalone malformed --intent-sha256 (no --request) must still be rejected",
    );
  } finally {
    cleanup(dirs);
  }
});

test("NVA-SIGDISCLOSE-1 Finding 3: sign-intent reports a missing --human-name specifically, distinct from a genuine key mismatch, when the trust-policy record predates --human-name but the key itself is correct", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = fixtureDirs();
  try {
    legacyKeyFixture(dirs.directory); // writes {keyReference, publicKeySha256} only, no humanName -- the SAME key sign-intent will use
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const intentSha256 = createHash("sha256").update("pipeline.sigdisclose-f3-legacy-fixture").digest("hex");
    const dependencies = { readConfirmation: () => "approve" };
    const error = thrown(() => runHumanApproval(
      ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", intentSha256],
      dependencies,
    ));
    assert.ok(error, "a legacy-shape (no humanName) authority record must still refuse to sign");
    assert.match(error.message, /predates --human-name/u, "the message must diagnose the REAL problem (missing --human-name), not a key mismatch");
    assert.doesNotMatch(error.message, /does not match the local public key/u, "a matching key must never be reported as mismatched");
    assert.match(error.message, /setup/u, "the message must point at the real repair action");
  } finally {
    cleanup(dirs);
  }
});

test("NVA-SIGDISCLOSE-1 Finding 3: sign-intent still reports a genuine key-digest mismatch as a mismatch, not as a missing --human-name", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = fixtureDirs();
  try {
    keyFixture(dirs.directory); // writes a NAMED trust-policy.json (humanName: "Test Operator") for one key...
    const otherPrivateKey = join(dirs.directory, "po-private.pem");
    // ...but the private key on disk is now regenerated, so it no longer matches the
    // publicKeySha256 the trust-policy.json record was written against.
    writeEd25519KeyPair(otherPrivateKey, join(dirs.directory, "po-public.pem"));
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const intentSha256 = createHash("sha256").update("pipeline.sigdisclose-f3-mismatch-fixture").digest("hex");
    const dependencies = { readConfirmation: () => "approve" };
    const error = thrown(() => runHumanApproval(
      ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", intentSha256],
      dependencies,
    ));
    assert.ok(error, "a key that no longer matches the recorded digest must still refuse to sign");
    r76AssertTyped({ threw: true, error }, { cls: "key-anchor-mismatch", findingId: "trust-anchor-match", status: "attended" });
    assert.match(error.message, /digest|public key found there/iu, "a genuine key-digest mismatch must keep the mismatch message");
    assert.doesNotMatch(error.message, /predates --human-name/u, "a genuine key mismatch must never be reported as a missing --human-name");
  } finally {
    cleanup(dirs);
  }
});

test("sign-intent cancels on a mismatched confirmation: OpenSSL is never invoked and no artifact is written", () => {
  const dirs = fixtureDirs();
  try {
    keyFixture(dirs.directory);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const intentSha256 = createHash("sha256").update("pipeline.guard-lift-intent-cancel-fixture").digest("hex");
    const spy = r76Spy("healthy");
    // TR-S1-T5 (Ruling 78(b)): subject retired by TR-S1 -- the typed confirmation on an UNENCRYPTED key is refused
    // outright once the gate lands, so a mismatched answer now meets the typed gate refusal (A1). RED until TR-S1-F.
    const dependencies = plainKey({
      readConfirmation: () => "nope",
      spawn: spy.spawn,
    });
    const error = thrown(() => runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", intentSha256], dependencies));
    tr1AssertTypedRefusal(error, "sign-intent (b): a mismatched confirmation on an unencrypted key");
    assert.deepEqual(r76KeyPathSpawns(spy), [], "OpenSSL must never be invoked once confirmation is cancelled");
    assert.equal(existsSync(join(dirs.directory, "proof-manual.json")), false);
    assert.equal(existsSync(join(dirs.directory, "signature-manual.bin")), false);
    assert.equal(existsSync(join(dirs.directory, `intent-${intentSha256}.txt`)), false);
  } finally {
    cleanup(dirs);
  }
});

/* ------------------------------------------------------------------ *
 * NVA-SIGNONCE-1: one human decision, not two.
 * ------------------------------------------------------------------ */

test("NVA-SIGNONCE-1: sign-intent skips the typed confirmation for a passphrase-protected private key, but still prints the disclosure", () => {
  const dirs = fixtureDirs();
  try {
    const passphrase = "sign-intent-fixture-passphrase";
    const { privateKeyPem, authority } = encryptedKeyFixture(dirs.directory, passphrase);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const intentSha256 = createHash("sha256").update("pipeline.guard-lift-intent-passphrase-fixture").digest("hex");
    const dependencies = {
      spawn: fakeSignSpawn(privateKeyPem, passphrase),
      // A spy that throws rather than a silent no-op: if the passphrase-protected
      // branch ever regresses into still reading a confirmation, this test fails
      // loudly instead of quietly passing on an unread stub answer.
      readConfirmation: () => { throw new Error("readConfirmation must not be called for a passphrase-protected key"); },
      // NVA-W5-TTYSIGN: this test's `spawn` stub simulates a real, attended OpenSSL
      // round trip against a passphrase-protected key, so it must simulate an
      // attended terminal too -- the test process running this suite has none of its
      // own (`process.stdin.isTTY` is `undefined` under `node --test`).
      isTTY: true,
    };
    let result;
    const output = captureStdout(() => {
      result = runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", intentSha256], dependencies);
    });
    assert.equal(result.ok, true);
    assert.equal(result.code, "PO-HUMAN-SIGN-INTENT-READY");
    assert.equal(result.intentSha256, intentSha256);
    assert.equal(result.signer.keyReference, authority.keyReference);

    // The disclosure -- what is being signed -- is still printed, unconditionally,
    // even though no confirmation token is read from stdin.
    assert.match(output, new RegExp(intentSha256, "u"), "the digest being signed must still be disclosed");
    assert.match(output, /guard-lift\/guard-override/u, "the generic consequence class must still be disclosed");

    const proofPath = result.paths.proof;
    const proof = JSON.parse(readFileSync(proofPath, "utf8"));
    assert.equal(proof.intentSha256, intentSha256);
    const verified = verifyPoApprovalProof({ intent: { sha256: intentSha256 }, trustPolicy: authority, proof });
    assert.equal(verified.verified, true, "the signature produced without a typed confirmation must still be a genuine, verifying one");
  } finally {
    cleanup(dirs);
  }
});

test("NVA-W5-TTYSIGN: sign-intent for a passphrase-protected key fails closed with an attended-terminal message, and never spawns OpenSSL, when no TTY is attached", () => {
  const dirs = fixtureDirs();
  try {
    const passphrase = "sign-intent-fixture-passphrase";
    encryptedKeyFixture(dirs.directory, passphrase);
    // R7-6-T7 (F5 alignment): with zero committed anchors the readiness check ends in key-anchor-mismatch
    // before the terminal precondition (case R7-6g(i)); a fixture meant to reach the attended-terminal
    // refusal therefore commits an anchor for its own key.
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const intentSha256 = createHash("sha256").update("pipeline.tty-sign-no-terminal-fixture").digest("hex");
    let spawnCalled = false;
    const dependencies = {
      isTTY: false,
      spawn: () => { spawnCalled = true; return { status: 0 }; },
      readConfirmation: () => { throw new Error("readConfirmation must not be called before the TTY precondition"); },
    };
    const error = thrown(() => runHumanApproval(
      ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", intentSha256],
      dependencies,
    ));
    assert.ok(error, "signing must refuse before ever spawning OpenSSL when there is no controlling terminal");
    assert.match(error.message, /pipeline\.signing-requires-attended-terminal/u, "the message must carry the greppable marker");
    // NVA-CF-MINORPUSH-RETRY: the message names the ACTUAL condition
    // isAttendedTerminal() checks -- opening /dev/tty, not the unrelated
    // process.stdin.isTTY -- so a human reading it can tell what was really
    // tested rather than a claim the code never checked.
    assert.match(error.message, /could not open a controlling terminal \(\/dev\/tty\)/u, "the message must explicitly name the real cause it measured");
    assert.doesNotMatch(error.message, /passphrase/u, "the message must never mention a passphrase -- that is the exact confusion this item is filed about");
    assert.equal(spawnCalled, false, "OpenSSL must never be invoked once the TTY precondition has failed");
    assert.equal(existsSync(join(dirs.directory, "proof-manual.json")), false);
    assert.equal(existsSync(join(dirs.directory, "intent-manual.txt")), false, "the intent file must never be written before the TTY precondition passes");
  } finally {
    cleanup(dirs);
  }
});

test("NVA-CF-MINORPUSH-RETRY: sign-intent accepts a REAL controlling terminal even when stdin itself is redirected/piped", () => {
  const dirs = fixtureDirs();
  try {
    const passphrase = "sign-intent-fixture-passphrase";
    const { privateKeyPem, authority } = encryptedKeyFixture(dirs.directory, passphrase);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const intentSha256 = createHash("sha256").update("pipeline.tty-sign-redirected-stdin-fixture").digest("hex");
    const dependencies = {
      spawn: fakeSignSpawn(privateKeyPem, passphrase),
      readConfirmation: () => { throw new Error("readConfirmation must not be called for a passphrase-protected key"); },
      // Simulates exactly the bug this closes: `process.stdin.isTTY` would be
      // false/undefined here (redirected/piped stdin, same as every other
      // process in this suite) while a REAL controlling terminal is attached
      // -- the actual condition OpenSSL's own interactive prompt depends on.
      // No `isTTY` dependency is supplied at all, so isAttendedTerminal() must
      // fall through to probing openControllingTty()/isatty() itself.
      openControllingTty: () => 97,
      isatty: (fd) => fd === 97,
    };
    let result;
    captureStdout(() => {
      result = runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", intentSha256], dependencies);
    });
    assert.equal(result.ok, true, "a genuinely attended controlling terminal must be accepted even though stdin itself is redirected");
  } finally {
    cleanup(dirs);
  }
});

test("NVA-CF-MINORPUSH-RETRY: sign-intent refuses when the controlling terminal cannot be opened at all (no isTTY dependency supplied)", () => {
  const dirs = fixtureDirs();
  try {
    const passphrase = "sign-intent-fixture-passphrase";
    encryptedKeyFixture(dirs.directory, passphrase);
    // R7-6-T7 (F5 alignment): see the committed-anchor note in the NVA-W5-TTYSIGN case above.
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const intentSha256 = createHash("sha256").update("pipeline.tty-sign-no-controlling-tty-fixture").digest("hex");
    let spawnCalled = false;
    const dependencies = {
      spawn: () => { spawnCalled = true; return { status: 0 }; },
      readConfirmation: () => { throw new Error("readConfirmation must not be called before the TTY precondition"); },
      // /dev/tty is genuinely unavailable (e.g. a daemon or fully detached
      // session) -- opening it throws, exactly like the real ENXIO/ENODEV.
      openControllingTty: () => { throw new Error("ENXIO: no such device or address, open '/dev/tty'"); },
    };
    const error = thrown(() => runHumanApproval(
      ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", intentSha256],
      dependencies,
    ));
    assert.ok(error, "signing must refuse before ever spawning OpenSSL when the controlling terminal cannot be opened");
    assert.match(error.message, /could not open a controlling terminal \(\/dev\/tty\)/u);
    assert.equal(spawnCalled, false, "OpenSSL must never be invoked once the TTY precondition has failed");
  } finally {
    cleanup(dirs);
  }
});

test("2026-08-30-signing-ceremony-tty-check-has-no-windows-fallback: on native Windows (dependencies.platform === \"win32\"), the controlling-terminal probe and its refusal message name the Windows console handle, not /dev/tty", () => {
  const dirs = fixtureDirs();
  try {
    const passphrase = "sign-intent-fixture-passphrase";
    encryptedKeyFixture(dirs.directory, passphrase);
    // R7-6-T7 (F5 alignment): see the committed-anchor note in the NVA-W5-TTYSIGN case above.
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const intentSha256 = createHash("sha256").update("pipeline.tty-sign-windows-fixture").digest("hex");
    let spawnCalled = false;
    const dependencies = {
      // No isTTY/openControllingTty override supplied -- exercises the real
      // default, which must select the platform-appropriate path. This WSL
      // session genuinely has no "\\.\CONIN$" device, so the open still
      // fails and the ceremony still refuses -- honest, not a fabricated
      // Windows-native pass; what this test actually proves is that the
      // BRANCH-SELECTION logic picked the Windows path, visible in the
      // resulting message.
      platform: "win32",
      spawn: () => { spawnCalled = true; return { status: 0 }; },
      readConfirmation: () => { throw new Error("readConfirmation must not be called before the TTY precondition"); },
    };
    const error = thrown(() => runHumanApproval(
      ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", intentSha256],
      dependencies,
    ));
    assert.ok(error, "signing must refuse when the controlling terminal cannot be opened, on Windows exactly as on POSIX");
    assert.match(error.message, /could not open a controlling terminal \(\\\\\.\\CONIN\$\)/u, "the message must name the Windows console handle, not /dev/tty, when platform is win32");
    assert.doesNotMatch(error.message, /\/dev\/tty/u, "a win32 refusal must never claim it tried the POSIX path");
    assert.equal(spawnCalled, false, "OpenSSL must never be invoked once the TTY precondition has failed");
  } finally {
    cleanup(dirs);
  }
});

test("2026-08-30-signing-ceremony-tty-check-has-no-windows-fallback: on native Windows, a real controlling terminal (injected openControllingTty/isatty) is accepted exactly like on POSIX", () => {
  const dirs = fixtureDirs();
  try {
    const passphrase = "sign-intent-fixture-passphrase";
    const { privateKeyPem } = encryptedKeyFixture(dirs.directory, passphrase);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const intentSha256 = createHash("sha256").update("pipeline.tty-sign-windows-attended-fixture").digest("hex");
    const dependencies = {
      platform: "win32",
      spawn: fakeSignSpawn(privateKeyPem, passphrase),
      readConfirmation: () => { throw new Error("readConfirmation must not be called for a passphrase-protected key"); },
      openControllingTty: () => 99,
      isatty: (fd) => fd === 99,
    };
    let result;
    captureStdout(() => {
      result = runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", intentSha256], dependencies);
    });
    assert.equal(result.ok, true, "an attended controlling terminal must be accepted on Windows too, once opened");
  } finally {
    cleanup(dirs);
  }
});

test("NVA-W5-TTYSIGN: sign-intent for an UNPROTECTED key is unaffected by a missing TTY -- OpenSSL never prompts, so no terminal is required", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = fixtureDirs();
  try {
    keyFixture(dirs.directory);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const intentSha256 = createHash("sha256").update("pipeline.tty-sign-unprotected-key-fixture").digest("hex");
    // TR-S1-T5 (Ruling 78(b)): subject retired by TR-S1 -- signing with an UNPROTECTED key is refused outright with a
    // typed code (A1), TTY or not, so the old "signing must succeed with no TTY" assertion is re-pointed. RED until TR-S1-F.
    const dependencies = plainKey({ isTTY: false, readConfirmation: () => "approve" });
    const error = thrown(() => runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", intentSha256], dependencies));
    tr1AssertTypedRefusal(error, "sign-intent (b): an unprotected key with no TTY");
    assert.deepEqual(tr1ReadDirectory(dirs.directory).filter((name) => /^(proof|signer|signature|intent)/u.test(name)), [], "TR-S1-T sign-intent (b): no intent, signature, proof or signer artifact may be written for an unprotected key");
  } finally {
    cleanup(dirs);
  }
});

/* ------------------------------------------------------------------------- *
 * TR-S1-T (QG-04 test-only slice, class SECURITY): RED pins for the TR-S1 encrypted-key gate,
 * specs/sprint-alfred-epic/design/toil-resolution-2026-10-08.md section 3.4 "TR-S1" (a3).
 *
 * The gate: setup --existing-key, setup's recover branch and sign-intent refuse a private key that is
 * not passphrase-protected (isPrivateKeyPassphraseProtected, which is false for an UNREADABLE key too,
 * so the gate fails closed). Five pins: unencrypted --existing-key refused with nothing copied (1);
 * encrypted --existing-key accepted, regression guard, GREEN today (2); recover with an unencrypted
 * key refused (3); sign-intent with a registered unencrypted key refused before any spawn (4); an
 * unreadable key refused (5). Pins 1, 3, 4, 5 are RED today; pin 2 is green today.
 *
 * ASSUMPTIONS (the briefing leaves these undecided; the fix slice must confirm or amend them):
 *  A1. The refusal code is NOT decided. The note proposes PO-KEY-UNENCRYPTED [C]; it is recorded here as
 *      the assumption and is deliberately NOT asserted by name. What is asserted is a TYPED code: either
 *      error.code or a token inside error.message shaped like an uppercase hyphenated code (at least two
 *      segments). A raw Node errno (EISDIR, EACCES: one segment, no hyphen) is NOT a typed code, so a
 *      fix that merely lets the failing read throw does not satisfy pins 1, 3, 4 or 5.
 *  A2. Pin 4 is strict about "before any OpenSSL spawn": ZERO spawns of any kind (not only none that
 *      touches the PO key). If the fix places the gate after sign-intent's readiness probe, this pin goes
 *      red on that assertion and the placement (the note's [C] "near :1639-1649") must move earlier.
 *  A3. The unreadable key of pin 5 is exercised on the --existing-key route in two shapes: a directory
 *      where the key file should be (every read fails, no seam involved) and an injected readFile that
 *      denies exactly that path (EACCES). Both pass the existence check, so they reach the detector.
 *  A4 (amended by Rulings 78 and 83). Existing cases that register keyFixture() (an UNENCRYPTED key) and
 *      expect sign-intent or authorize-critical to proceed would be refused once the gate lands. They are
 *      moved onto an encrypted key by the central lever (applyKeyLever, TR-S1-T3, above), or re-pointed:
 *      the three lists below account for every case that did not simply move.
 *
 * subject retired by TR-S1 (Ruling 78): the typed confirmation on an UNENCRYPTED key. After TR-S1-F that
 * attended path is refused outright, so these five cases are NOT moved. Each runs under plainKey() and asserts
 * the typed gate refusal (A1 pattern) plus its old no-OpenSSL / no-artifact assertions; each stays RED until
 * TR-S1-F lands (pins 1, 3, 4, 5 and these five are the expected reds of an un-gated run):
 *   - "sign-intent cancels on a mismatched confirmation ..."
 *   - "NVA-W5-TTYSIGN: sign-intent for an UNPROTECTED key ..." (the old "signing succeeds with no TTY"
 *     assertion cannot coexist with the refusal and is replaced by it; a no-artifact assertion is added)
 *   - "NVA-SIGNONCE-1: an unencrypted private key still requires and can cancel ..."
 *   - "sign-intent cancels on an empty confirmation answer ..."
 *   - "NVA-BL-74: cancellation semantics are unchanged under the German prompt ..."
 *
 * channel moved from prompt to stdout disclosure (Ruling 83): on the encrypted path sign-intent prints the
 * disclosure (header, data lines, consequence) to stdout and never calls readConfirmation (NVA-SIGNONCE-1,
 * printDisclosureOnly in po-human-approval.mjs). These 16 cases keep their subject (disclosure content,
 * language frame, order) and opt in with disclosureChannel(): AC-19 inherited registry; sign-intent end-to-end;
 * Agy export; Critic export; bootstrap acknowledgement; NVA-SIGENTRY-1 (two); the four reason/scope/expiry
 * disclosure cases (states the reason, no record resolves, tampered record, bounded); NVA-BL-74 German frame,
 * English fallback and identical-data-lines; R7-6d(iii); R7-6f(i).
 * The adapter (callWithLever, above) is OPT-IN and per case. It acts only when the case is marked AND the lever
 * re-encrypted its key (so production genuinely skips the typed prompt); it swaps process.stdout.write for a
 * collector during the call and hands each captured chunk, verbatim, to the case's own readConfirmation stub at
 * the moment production wrote it (so the order against spawns is preserved), ignoring the stub's answer.
 * Unmarked cases never receive a prompt production did not present. The typed-token INSTRUCTION line is not part
 * of the disclosure on this channel (Ruling 91(b)); the assertions on that line alone (sign-intent end-to-end,
 * the reason/scope/expiry case, the German frame, the English fallback, the identical-data-lines loop) were
 * dropped or re-pointed at the consequence sentence. Every other assertion in those cases stays.
 *
 * Literal-word measurement (Ruling 78(b)), superseded by C66-SIGNONCE (PO 2026-11-24): authorize-critical and
 * approve/approve-critical used to call requireExplicitConfirmation unconditionally. They now go through
 * confirmBeforeSigning, the same rule as sign-intent: an encrypted key gets the printed disclosure and no typed
 * word. The two former "still requires the literal word approve" cases are the C66-SIGNONCE pins.
 *
 * Acceptance shape (Ruling 91(a)): under a TYPED simulated gate the pins and the five retired-subject cases
 * assert exactly the typed refusal and turn GREEN; only NVA-SWEEP-F2f-REWORK stays red. Without a gate the
 * reds are pins 1, 3, 4, 5, the five retired-subject cases and NVA-SWEEP-F2f-REWORK.
 * Fixtures are throwaway node:crypto keys in mkdtemp directories: no real home, no real key directory,
 * no network, no real OpenSSL (every spawn goes through an injected stub).
 * ------------------------------------------------------------------------- */
import { readdirSync as tr1ReadDirectory } from "node:fs";

const TR1_PASSPHRASE = "tr-s1-t-fixture-passphrase";
const TR1_CODE_SHAPE = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$/u;
const TR1_CODE_IN_MESSAGE = /\b[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+\b/u;

function tr1RefusalCode(error) {
  if (typeof error?.code === "string" && TR1_CODE_SHAPE.test(error.code)) return error.code;
  const embedded = String(error?.message ?? "").match(TR1_CODE_IN_MESSAGE);
  return embedded ? embedded[0] : null;
}

function tr1AssertTypedRefusal(error, label) {
  assert.ok(error, `TR-S1-T ${label}: must be refused with a typed code, but the call returned normally`);
  assert.ok(tr1RefusalCode(error), `TR-S1-T ${label}: the refusal must carry a typed code (A1), got code=${String(error.code)} message=${String(error.message).slice(0, 160)}`);
}

/** A throwaway Ed25519 key (unencrypted unless a passphrase is given) in `directory`, as <name>.pem + <name>.pub.pem. */
function tr1Key(directory, { passphrase = null, name = "key" } = {}) {
  mkdirSync(directory, { recursive: true });
  const privatePath = join(directory, `${name}.pem`);
  const publicPath = join(directory, `${name}.pub.pem`);
  writeEd25519KeyPair(privatePath, publicPath, passphrase);
  return { privatePath, publicPath };
}

/** Injected spawn for setup: derives the public key in-process (with the passphrase when the key is encrypted), records every call. */
function tr1Spawn(passphrase = null) {
  const calls = [];
  const spawn = (executable, args = []) => {
    const a = args.map(String);
    calls.push({ executable, args: a, touchesPoKey: a.some((entry) => /po-private\.pem/u.test(entry)) });
    if (executable === "openssl" && a[0] === "pkey" && a.includes("-pubout")) {
      const key = createPrivateKey({ key: readFileSync(a[a.indexOf("-in") + 1], "utf8"), format: "pem", ...(passphrase === null ? {} : { passphrase }) });
      const publicKey = createPublicKey(key).export({ type: "spki", format: "pem" });
      if (!a.includes("-out")) return { status: 0, stdout: publicKey };
      writeFileSync(a[a.indexOf("-out") + 1], publicKey);
      return { status: 0 };
    }
    return answerOpensslProbe(executable, a);
  };
  // TR-S1-T3: the pins' own setup helper keeps the central lever off: their SUBJECT is the unencrypted key.
  spawn[KEEP_KEY_PLAIN] = true;
  return { spawn, calls };
}

function tr1AssertNothingRegistered(directory, spawnCalls, label) {
  for (const name of ["po-private.pem", "po-public.pem", "trust-policy.json"]) {
    assert.equal(existsSync(join(directory, name)), false, `TR-S1-T ${label}: ${name} must not exist in the key directory -- nothing may be copied or registered`);
  }
  assert.deepEqual(spawnCalls.filter((call) => call.touchesPoKey), [], `TR-S1-T ${label}: no spawn may touch a registered PO key`);
}

test("TR-S1-T pin 1: setup --existing-key refuses an UNENCRYPTED key with a typed code and copies nothing", () => {
  const dirs = fixtureDirs();
  const source = fixtureTemp("po-tr1-source-");
  try {
    const { privatePath } = tr1Key(source);
    const { spawn, calls } = tr1Spawn();
    const error = thrown(() => runHumanApproval([
      "setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
      "--existing-key", privatePath, "--human-name", "Test Operator",
    ], { spawn }));
    tr1AssertTypedRefusal(error, "unencrypted --existing-key");
    tr1AssertNothingRegistered(dirs.directory, calls, "unencrypted --existing-key");
  } finally {
    cleanup(dirs);
    rmSync(source, { recursive: true, force: true });
  }
});

test("TR-S1-T pin 2 (regression guard, green today): setup --existing-key accepts an ENCRYPTED key and copies it verbatim", () => {
  const dirs = fixtureDirs();
  const source = fixtureTemp("po-tr1-source-");
  try {
    const { privatePath, publicPath } = tr1Key(source, { passphrase: TR1_PASSPHRASE });
    assert.match(readFileSync(privatePath, "utf8"), /-----BEGIN ENCRYPTED PRIVATE KEY-----/u, "fixture sanity: the key must carry the encrypted PKCS#8 armor");
    const { spawn } = tr1Spawn(TR1_PASSPHRASE);
    const result = runHumanApproval([
      "setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
      "--existing-key", privatePath, "--human-name", "Test Operator",
    ], { spawn });
    assert.equal(result.ok, true);
    assert.equal(result.code, "PO-HUMAN-AUTHORITY-READY");
    assert.equal(result.imported, true);
    assert.equal(readFileSync(result.paths.privateKey, "utf8"), readFileSync(privatePath, "utf8"), "the encrypted key is copied byte for byte");
    assert.equal(readFileSync(result.paths.publicKey, "utf8"), readFileSync(publicPath, "utf8"), "the registered public key is the encrypted key's own public half");
    assert.equal(existsSync(result.paths.authority), true);
  } finally {
    cleanup(dirs);
    rmSync(source, { recursive: true, force: true });
  }
});

test("TR-S1-T pin 3: setup's recover branch refuses an UNENCRYPTED key with a typed code and registers no authority", () => {
  const controlDirs = fixtureDirs();
  const dirs = fixtureDirs();
  try {
    // Control (green today): the same recover route with an ENCRYPTED key registers the authority, so
    // the refusal below can only be about the key's encryption, not about the fixture shape.
    writeEd25519KeyPair(join(controlDirs.directory, "po-private.pem"), join(controlDirs.directory, "po-public.pem"), TR1_PASSPHRASE);
    const control = runHumanApproval(["setup", "--repo-root", controlDirs.repoRoot, "--directory", controlDirs.directory, "--human-name", "Test Operator"], { spawn: tr1Spawn(TR1_PASSPHRASE).spawn });
    assert.equal(control.recovered, true, "control: an encrypted key at the directory is recovered");

    writeEd25519KeyPair(join(dirs.directory, "po-private.pem"), join(dirs.directory, "po-public.pem"));
    const { spawn, calls } = tr1Spawn();
    const error = thrown(() => runHumanApproval(["setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--human-name", "Test Operator"], { spawn }));
    tr1AssertTypedRefusal(error, "recover with an unencrypted key");
    assert.equal(existsSync(join(dirs.directory, "trust-policy.json")), false, "TR-S1-T recover: the authority record must not be written for an unencrypted key");
    assert.deepEqual(calls.filter((call) => call.touchesPoKey), [], "TR-S1-T recover: no spawn may touch the key");
  } finally {
    cleanup(controlDirs);
    cleanup(dirs);
  }
});

test("TR-S1-T pin 4: sign-intent refuses a REGISTERED unencrypted key with a typed code before any OpenSSL spawn", () => {
  const dirs = fixtureDirs();
  try {
    // keyFixture() registers an UNENCRYPTED key exactly as a pre-fix machine would have it on disk.
    keyFixture(dirs.directory);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const intentSha256 = createHash("sha256").update("pipeline.tr-s1-t-sign-intent-unencrypted-fixture").digest("hex");
    const spy = r76Spy("healthy");
    const error = thrown(() => runHumanApproval(
      ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", intentSha256],
      plainKey({ readConfirmation: () => "approve", spawn: spy.spawn }),
    ));
    tr1AssertTypedRefusal(error, "sign-intent with a registered unencrypted key");
    assert.deepEqual(r76KeyPathSpawns(spy), [], "TR-S1-T sign-intent: OpenSSL must never be handed the unencrypted key");
    assert.deepEqual(spy.calls.map((call) => `${call.executable} ${call.args[0]}`), [], "TR-S1-T sign-intent (A2): no OpenSSL spawn of ANY kind may happen before the refusal");
    assert.deepEqual(tr1ReadDirectory(dirs.directory).filter((name) => /^(proof|signer|signature|intent)/u.test(name)), [], "TR-S1-T sign-intent: no intent, signature, proof or signer artifact may be written");
  } finally {
    cleanup(dirs);
  }
});

test("TR-S1-T pin 5: setup --existing-key refuses an UNREADABLE key with a typed code (the gate fails closed) and copies nothing", () => {
  const variants = [
    { label: "a directory where the key file should be", dependencies: () => ({}), make: (source) => { const path = join(source, "not-a-file.pem"); mkdirSync(path); return path; } },
    {
      label: "a key file whose read is denied (EACCES)",
      make: (source) => tr1Key(source, { name: "denied" }).privatePath,
      dependencies: (path) => ({
        readFile: (candidate, ...rest) => {
          if (String(candidate) === path) throw Object.assign(new Error("EACCES: permission denied, open"), { code: "EACCES" });
          return readFileSync(candidate, ...rest);
        },
      }),
    },
  ];
  for (const variant of variants) {
    const dirs = fixtureDirs();
    const source = fixtureTemp("po-tr1-source-");
    try {
      const keyPath = variant.make(source);
      const { spawn, calls } = tr1Spawn();
      const error = thrown(() => runHumanApproval([
        "setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
        "--existing-key", keyPath, "--human-name", "Test Operator",
      ], { spawn, ...variant.dependencies(keyPath) }));
      tr1AssertTypedRefusal(error, `unreadable --existing-key (${variant.label})`);
      tr1AssertNothingRegistered(dirs.directory, calls, `unreadable --existing-key (${variant.label})`);
    } finally {
      cleanup(dirs);
      rmSync(source, { recursive: true, force: true });
    }
  }
});

test("NVA-SIGNONCE-1: an unencrypted private key still requires and can cancel on a mismatched confirmation, OpenSSL never invoked", () => {
  const dirs = fixtureDirs();
  try {
    // Same key shape as the pre-existing mismatched-confirmation test above; this
    // test pins the NEW routing decision specifically -- that
    // isPrivateKeyPassphraseProtected() correctly resolves an unencrypted key to
    // `false` and still funnels sign-intent through the confirmation-required path.
    keyFixture(dirs.directory);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const intentSha256 = createHash("sha256").update("pipeline.guard-lift-intent-signonce-unencrypted-fixture").digest("hex");
    const spy = r76Spy("healthy");
    // TR-S1-T5 (Ruling 78(b)): subject retired by TR-S1 -- an unencrypted key no longer reaches the typed confirmation;
    // the attended path is refused outright with a typed code (A1). RED until TR-S1-F.
    const dependencies = plainKey({
      readConfirmation: () => "definitely not approve",
      spawn: spy.spawn,
    });
    const error = thrown(() => runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", intentSha256], dependencies));
    tr1AssertTypedRefusal(error, "sign-intent (b): NVA-SIGNONCE-1 a non-matching answer on an unencrypted key");
    assert.deepEqual(r76KeyPathSpawns(spy), [], "OpenSSL must never be invoked once confirmation is cancelled for a key with no passphrase");
    assert.equal(existsSync(join(dirs.directory, "proof-manual.json")), false);
  } finally {
    cleanup(dirs);
  }
});

/* ------------------------------------------------------------------------- *
 * WP-K-AC05-REWORK1 — fork-disposition ceremony fixtures.
 *
 * The forked-stream fixture is rebuilt here rather than imported from
 * lib/governance-event-store.test.mjs: importing a `node:test` file registers
 * its whole suite a second time. It reproduces that file's technique exactly —
 * two genuine appends, then a rogue `sealGovernanceEvent` written straight into
 * the canonical directory at an already-occupied sequence.
 * ------------------------------------------------------------------------- */
const FORK_CANDIDATE = { commit: "b".repeat(40), tree: "c".repeat(40) };
const UNAVAILABLE = { state: "not-applicable" };
const FAR_FUTURE = "2999-01-01T00:00:00.000Z";

function registryFixture(fingerprint) {
  return {
    schema: "pipeline.governance-stream-registry.v1",
    repositoryFingerprint: fingerprint,
    canonicalization: "RFC8785",
    digestAlgorithm: "sha-256",
    eventDigestDomain: "pipeline.governance-event.v1\0",
    storageRoot: "governance/events",
    streams: [
      { streamId: "human", origin: "human", authorityClass: "human-authority", relativeRoot: "human", storageProfile: "repository-public-safe", genesis: { sequence: 0, eventDigest: null } },
      { streamId: "agent", origin: "agent", authorityClass: "non-authoritative", relativeRoot: "agent", storageProfile: "repository-public-safe", genesis: { sequence: 0, eventDigest: null } },
      { streamId: "lifecycle", origin: "lifecycle", authorityClass: "non-authoritative", relativeRoot: "lifecycle", storageProfile: "repository-public-safe", genesis: { sequence: 0, eventDigest: null } },
    ],
  };
}

function capturePolicyFixture() {
  return { schema: "pipeline.governance-capture-policy.v1", policyId: "fixture", revision: "c".repeat(64), defaultAction: "deny", streams: [
    { origin: "human", purpose: "authority-history", materiality: "required", personalIdentifiability: "prohibited", contextualIdentifiability: "prohibited", storageProfile: "repository-public-safe", retention: "repository-retained", disclosure: "repository-visible", encryptionGeneration: null },
    { origin: "agent", purpose: "declared-assumption", materiality: "policy-selected", personalIdentifiability: "prohibited", contextualIdentifiability: "prohibited", storageProfile: "repository-public-safe", retention: "repository-retained", disclosure: "repository-visible", encryptionGeneration: null },
    { origin: "lifecycle", purpose: "deterministic-lifecycle", materiality: "required", personalIdentifiability: "prohibited", contextualIdentifiability: "prohibited", storageProfile: "repository-public-safe", retention: "repository-retained", disclosure: "repository-visible", encryptionGeneration: null },
  ], sanitizedReceipt: { allowEventId: true, allowEventDigest: true, allowCheckpoint: true, allowReasonText: false }, mandatoryEventClasses: [] };
}

function envelope(fingerprint, capturePolicyDigest, overrides = {}) {
  return {
    schema: "pipeline.governance-event-envelope.v1",
    payloadSchema: "pipeline.lifecycle-governance-event.v1",
    canonicalization: "RFC8785",
    digestAlgorithm: "sha-256",
    eventId: "evt-1",
    idempotencyKey: "idem-1",
    origin: "lifecycle",
    authorityClass: "non-authoritative",
    eventType: "lifecycle.dispatch",
    occurredAtEpochMs: 1,
    observedAtEpochMs: 1,
    timeAssurance: "locally-observed",
    repositoryFingerprint: fingerprint,
    sourceUri: `urn:pipeline:repository:${fingerprint}`,
    streamId: "lifecycle",
    correlation: { featureId: UNAVAILABLE, packageId: "phoenix-3", requestId: UNAVAILABLE, sessionId: UNAVAILABLE, dispatchId: "dispatch-1", traceId: UNAVAILABLE },
    candidate: FORK_CANDIDATE,
    artifacts: [UNAVAILABLE],
    policy: { policyDigest: UNAVAILABLE, configurationDigest: UNAVAILABLE, capturePolicyDigest, redactionPolicyDigest: UNAVAILABLE },
    classification: "repository-public-safe",
    storageProfile: "repository-public-safe",
    retentionCompatibility: "repository-retained",
    disclosureClass: "repository-visible",
    payload: { eventId: "lifecycle-1", kind: "dispatch", status: "active", reasonCode: "DISPATCHED", correlation: { packageId: "phoenix-3", dispatchId: "dispatch-1", attemptId: "attempt-1", workerId: "worker-1", correlationId: "correlation-1", queueRevision: 0 }, candidate: FORK_CANDIDATE, invalidatesEventId: null, supersedesEventId: null },
    ...overrides,
  };
}

async function forkedRepositoryFixture() {
  const repoRoot = initFixtureGitRepository(fixtureTemp("po-fork-disposition-repo-"));
  const repository = discoverRepository(repoRoot);
  // NVA-REPOID-3: two distinct fingerprints now serve two distinct needs.
  // `fingerprint` is the store's BOUND identity (governance-event-store.mjs's
  // `readLocalRepositoryFingerprint`, bind-on-first-use against this fresh
  // fixture checkout) -- every governance-store call (append, query, and the
  // CLI's own `--repository-fingerprint` argument, which flows straight into
  // `inspectForkedGovernanceStream`) now requires exactly this value.
  // `derivedFingerprint` is the unrelated, still-path-derived value
  // `po-human-approval.mjs` itself uses ONLY to namespace its request/proof
  // filenames (PO-KEYDIR-01(B)); that naming scheme was never changed by
  // NVA-REPOID-1/2 and still calls `derivePoGateRepositoryFingerprint`
  // directly, so filename assertions below must keep using it.
  const derivedFingerprint = derivePoGateRepositoryFingerprint({ gitCommonDir: repository.commonDir, primaryRoot: repository.primaryRoot });
  const fingerprint = await readLocalRepositoryFingerprint({ repositoryRoot: repoRoot });
  const capturePolicy = capturePolicyFixture();
  const capturePolicyDigest = canonicalSha256(capturePolicy);
  mkdirSync(join(repoRoot, "governance/events"), { recursive: true });
  writeFileSync(join(repoRoot, "governance/events/registry.json"), `${canonicalizeJson(registryFixture(fingerprint))}\n`);
  writeFileSync(join(repoRoot, "governance/events/capture-policy.json"), `${canonicalizeJson(capturePolicy)}\n`);
  const intent = (overrides = {}) => envelope(fingerprint, capturePolicyDigest, overrides);
  const first = await appendPortableGovernanceEvent({ repositoryRoot: repoRoot, repositoryFingerprint: fingerprint, intent: intent() });
  await appendPortableGovernanceEvent({ repositoryRoot: repoRoot, repositoryFingerprint: fingerprint, intent: intent({ eventId: "evt-2", idempotencyKey: "idem-2", occurredAtEpochMs: 2, observedAtEpochMs: 2, payload: { ...intent().payload, eventId: "lifecycle-2", reasonCode: "CONTINUED" } }) });
  const fork = sealGovernanceEvent({ ...intent({ eventId: "evt-fork", idempotencyKey: "idem-fork" }), sequence: 2, previousEventDigest: first.eventDigest, payloadDigest: "0".repeat(64), eventDigest: "0".repeat(64) });
  writeFileSync(join(repoRoot, "governance/events/lifecycle/2-evt-fork.json"), `${canonicalizeJson(fork)}\n`);
  const directory = fixtureTemp("po-fork-disposition-external-");
  return { repoRoot, directory, fingerprint, derivedFingerprint };
}

/** Declares the fixture's own throwaway key as the repository's trust anchor — the
 * store accepts no caller-supplied one, exactly as the library tests establish.
 * RW1-TRUSTANCHOR: v3 (`trustAnchors`, plural), the schema the repository actually
 * ships, not the v1 legacy `trustAnchor` singular this fixture declared before — a v1
 * fixture never exercised the resolution bug the singular-field read had under v3. */
function declareTrustAnchor(repoRoot, authority) {
  mkdirSync(join(repoRoot, "project"), { recursive: true });
  writeFileSync(join(repoRoot, "project/critical-human-proof.json"), JSON.stringify({
    schema: "pipeline.critical-human-proof-policy.v3",
    requiredKinds: ["governance-fork-disposition"],
    waivedKinds: [],
    trustAnchors: [{ keyReference: authority.keyReference, publicKeySha256: authority.publicKeySha256 }],
  }));
}

/**
 * R7-6-T3 (D2, Spec 22.6): with no committed trust anchor no public key can match one, so
 * sign-intent's step (c) ends in key-anchor-mismatch before any prompt. A fixture that is meant to
 * reach the prompt or the signing spawn therefore declares a committed anchor whose digest equals
 * the digest of the public key currently in its key directory -- same helper, same v3 format as
 * the R7-6 block (declareTrustAnchor). Computed from the CURRENT po-public.pem and the record's
 * keyReference, so a fixture that regenerates its key calls this after the regeneration.
 */
function anchorFixtureKey(repoRoot, directory) {
  const publicKeyPem = readFileSync(join(directory, "po-public.pem"), "utf8");
  const record = JSON.parse(readFileSync(join(directory, "trust-policy.json"), "utf8"));
  const authority = { keyReference: record.keyReference, publicKeySha256: createHash("sha256").update(publicKeyPem).digest("hex") };
  declareTrustAnchor(repoRoot, authority);
  return authority;
}

const forkArgs = (dirs, extra = []) => [
  "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
  "--repository-fingerprint", dirs.fingerprint, "--stream-id", "lifecycle", "--sequence", "2",
  ...extra,
];

test("a fork-disposition request built by the CLI, signed with the PO key, is accepted by the store's own verifier", { skip: REQUIRES_OPENSSL }, async () => {
  const dirs = await forkedRepositoryFixture();
  try {
    const { authority } = keyFixture(dirs.directory);
    declareTrustAnchor(dirs.repoRoot, authority);

    const prepared = await runForkDispositionApproval(["prepare-fork-disposition", ...forkArgs(dirs, ["--expires-at", FAR_FUTURE])], {});
    assert.equal(prepared.code, "PO-HUMAN-FORK-DISPOSITION-REQUEST-READY");
    assert.deepEqual([...prepared.acknowledgedEventIds].sort(), ["evt-2", "evt-fork"], "the acknowledged identifiers must come from the observed fork, not from the caller");
    assert.equal(prepared.forkedEventDigests.length, 2);
    assert.notDeepEqual(prepared.candidate, FORK_CANDIDATE, "the candidate must be the derived one, never a repository commit/tree");

    // dirs.derivedFingerprint is the SAME full derivePoGateRepositoryFingerprint() digest
    // po-human-approval.mjs computes for this real-git fixture (via discoverRepository's
    // commonDir/primaryRoot, mirrored by resolveGitCommonDir there); only the first 12
    // hex chars land in filenames (PO-KEYDIR-01(B)) -- repositoryFingerprintFor() below
    // assumes a non-git tmpdir fixture and would be wrong here. dirs.fingerprint (the
    // store's bound identity, NVA-REPOID-3) is a different value and never appears in a
    // filename.
    const forkFp = dirs.derivedFingerprint.slice(0, 12);
    const written = JSON.parse(readFileSync(join(dirs.directory, `request-${forkFp}-critical-governance-fork-disposition.json`), "utf8"));
    assert.equal(written.action.kind, "governance-fork-disposition");
    assert.equal(written.action.subjectSha256, prepared.subjectSha256);

    const confirmations = [];
    // C66-SIGNONCE: approve-critical (which this delegates to) prints the disclosure and leaves the human act to the passphrase.
    const dependencies = disclosureChannel({ readConfirmation: (prompt) => { confirmations.push(prompt); return "approve"; } });
    const approved = await runForkDispositionApproval(["approve-fork-disposition", ...forkArgs(dirs)], dependencies);
    assert.equal(approved.code, "PO-HUMAN-PROOF-READY", "signing must run through the existing critical-approval branch, unchanged");
    assert.equal(confirmations.length, 1, "the human sees the disclosure exactly once before OpenSSL is reached");
    assert.match(confirmations[0], new RegExp(prepared.subjectSha256, "u"), "the confirmation must name the exact subject being authorized");

    const verified = await runForkDispositionApproval(["verify-fork-disposition", ...forkArgs(dirs)], {});
    assert.equal(verified.code, "PO-HUMAN-FORK-DISPOSITION-VERIFIED");
    assert.equal(verified.value.verified, true);

    // THE central proof: the store's own path, not this CLI's readback.
    const recovered = await recoverPortableGovernanceProjection({
      repositoryRoot: dirs.repoRoot,
      repositoryFingerprint: dirs.fingerprint,
      streamId: "lifecycle",
      disposition: {
        idempotencyKey: "fork-disp-cli",
        sequence: 2,
        acknowledgedEventIds: prepared.acknowledgedEventIds,
        reasonCode: "GOVERNED_ACK",
        disposedAtEpochMs: 1,
        approval: verified.approval,
      },
    });
    assert.equal(recovered.status, "fork-disposition-recorded", "authorizeForkDisposition must accept a request this CLI built and this key signed");
  } finally {
    cleanup(dirs);
  }
});

test("the fork-disposition commands refuse every self-minting shortcut", { skip: REQUIRES_OPENSSL }, async () => {
  const dirs = await forkedRepositoryFixture();
  try {
    // A bare subject digest or a caller-chosen kind is exactly what ADR-0072 closes.
    for (const extra of [["--subject-sha256", "a".repeat(64), "--expires-at", FAR_FUTURE], ["--kind", "push", "--expires-at", FAR_FUTURE]]) {
      await assert.rejects(() => runForkDispositionApproval(["prepare-fork-disposition", ...forkArgs(dirs, extra)], {}), /Usage:/u);
    }
    // A sequence that is not actually forked cannot be prepared at all.
    await assert.rejects(
      () => runForkDispositionApproval(["prepare-fork-disposition", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--repository-fingerprint", dirs.fingerprint, "--stream-id", "lifecycle", "--sequence", "7", "--expires-at", FAR_FUTURE], {}),
      /no forked position at sequence 7/u,
    );
    // Verification is against the repository's declared anchor, so an undeclared key cannot self-verify.
    const { authority } = keyFixture(dirs.directory);
    await runForkDispositionApproval(["prepare-fork-disposition", ...forkArgs(dirs, ["--expires-at", FAR_FUTURE])], {});
    await runForkDispositionApproval(["approve-fork-disposition", ...forkArgs(dirs)], { readConfirmation: () => "approve" });
    await assert.rejects(() => runForkDispositionApproval(["verify-fork-disposition", ...forkArgs(dirs)], {}), /no usable trustAnchor/u);
    declareTrustAnchor(dirs.repoRoot, authority);
    assert.equal((await runForkDispositionApproval(["verify-fork-disposition", ...forkArgs(dirs)], {})).value.verified, true, "the rejections above must not be a fixture that could never verify");
    // A synchronous caller must not silently reach a wrong branch.
    assert.throws(() => runHumanApproval(["verify-fork-disposition", ...forkArgs(dirs)], {}), /runForkDispositionApproval/u);
  } finally {
    cleanup(dirs);
  }
});

test("approve-fork-disposition refuses a tampered approvalIntent before any signing side effect (F2)", async () => {
  const dirs = await forkedRepositoryFixture();
  try {
    const { authority } = keyFixture(dirs.directory);
    declareTrustAnchor(dirs.repoRoot, authority);
    await runForkDispositionApproval(["prepare-fork-disposition", ...forkArgs(dirs, ["--expires-at", FAR_FUTURE])], {});
    const requestPath = join(dirs.directory, `request-${dirs.derivedFingerprint.slice(0, 12)}-critical-governance-fork-disposition.json`);
    const request = JSON.parse(readFileSync(requestPath, "utf8"));
    // action.kind/action.subjectSha256 stay correct (they pass the earlier
    // check at :419-421); only the approvalIntent's own authority field is
    // tampered, exactly the gap F2 closes.
    request.approvalIntent.value.featureId = "tampered-feature-id";
    writeFileSync(requestPath, `${JSON.stringify(request, null, 2)}\n`);

    const confirmations = [];
    await assert.rejects(
      () => runForkDispositionApproval(["approve-fork-disposition", ...forkArgs(dirs)], { readConfirmation: (prompt) => { confirmations.push(prompt); return "approve"; } }),
      /not issued for the fork-disposition authority/u,
    );
    assert.equal(confirmations.length, 0, "the confirmation prompt -- and therefore OpenSSL -- must never be reached once the intent is tampered");
    assert.equal(existsSync(join(dirs.directory, `proof-${dirs.derivedFingerprint.slice(0, 12)}-critical-governance-fork-disposition.json`)), false, "no signature may be produced for a request with a tampered approvalIntent");
  } finally {
    cleanup(dirs);
  }
});

test("prepare-critical keeps composing push/deploy/publication requests exactly as before", () => {
  const dirs = fixtureDirs();
  try {
    writeFileSync(join(dirs.repoRoot, "plan.md"), "plan bytes\n");
    writeFileSync(join(dirs.repoRoot, "spec.md"), "spec bytes\n");
    const observed = { commit: "d".repeat(40), tree: "e".repeat(40) };
    const subjectSha256 = "a".repeat(64);
    const fp = repositoryFingerprintFor(dirs.repoRoot);
    for (const kind of ["push", "deploy", "publication"]) {
      const result = runHumanApproval([
        "prepare-critical", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
        "--feature-id", "cyb-4", "--plan", "plan.md", "--spec", "spec.md",
        "--kind", kind, "--subject-sha256", subjectSha256, "--expires-at", FAR_FUTURE,
      ], { observeCandidate: () => observed });
      assert.equal(result.code, "PO-HUMAN-CRITICAL-REQUEST-READY");
      assert.deepEqual(result.candidate, observed, "the three original kinds still bind the observed git candidate");
      const expected = createCriticalActionApprovalRequest({
        candidate: observed,
        featureId: "cyb-4",
        planBytes: Buffer.from("plan bytes\n", "utf8"),
        specBytes: Buffer.from("spec bytes\n", "utf8"),
        action: { kind, subjectSha256, expiresAt: FAR_FUTURE },
      });
      assert.deepEqual(JSON.parse(readFileSync(join(dirs.directory, `request-${fp}-critical-${kind}.json`), "utf8")), expected, "real repository file bytes and the caller-supplied subject digest, unchanged");
    }
    // The fork-locating flags stay unknown to every pre-existing command.
    assert.throws(() => runHumanApproval([
      "prepare-critical", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
      "--feature-id", "cyb-4", "--plan", "plan.md", "--spec", "spec.md",
      "--kind", "push", "--subject-sha256", subjectSha256, "--expires-at", FAR_FUTURE, "--stream-id", "lifecycle",
    ], {}), /Usage:/u);
  } finally {
    cleanup(dirs);
  }
});

test("the -critical trio refuses the fork-disposition kind, so no operator route can build the unverifiable request or overwrite the correct one", { skip: REQUIRES_OPENSSL }, async () => {
  const dirs = await forkedRepositoryFixture();
  try {
    writeFileSync(join(dirs.repoRoot, "plan.md"), "plan bytes\n");
    writeFileSync(join(dirs.repoRoot, "spec.md"), "spec bytes\n");
    const prepared = await runForkDispositionApproval(["prepare-fork-disposition", ...forkArgs(dirs, ["--expires-at", FAR_FUTURE])], {});
    const requestPath = join(dirs.directory, `request-${dirs.derivedFingerprint.slice(0, 12)}-critical-governance-fork-disposition.json`);
    const before = readFileSync(requestPath, "utf8");

    // The exact escape route: the CORRECT receipt's subject digest, copied into
    // prepare-critical. The request that produced used to satisfy
    // approve-fork-disposition's kind/subject re-check while still carrying a
    // git candidate and repository plan/spec bytes, so the whole signing
    // ceremony ran before anything noticed.
    assert.throws(() => runHumanApproval([
      "prepare-critical", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
      "--feature-id", "cyb-4", "--plan", "plan.md", "--spec", "spec.md",
      "--kind", "governance-fork-disposition", "--subject-sha256", prepared.subjectSha256, "--expires-at", FAR_FUTURE,
    ], { observeCandidate: () => ({ commit: "d".repeat(40), tree: "e".repeat(40) }) }), /Usage:/u);
    assert.equal(readFileSync(requestPath, "utf8"), before, "a refused prepare-critical cannot clobber the prepared fork-disposition request");

    // Signing and readback are refused at the same point, so that re-check is no
    // longer the only thing standing between a copied digest and OpenSSL.
    for (const command of ["approve-critical", "verify-critical"]) {
      assert.throws(() => runHumanApproval([command, "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--kind", "governance-fork-disposition"], {}), /Usage:/u, `${command} must refuse the kind outright`);
    }

    // Whatever the shared family grows next has to be an explicit decision for
    // these three commands too, not automatic membership — which is exactly how
    // the fourth kind arrived here unnoticed. `feature-package-reconcile` was
    // added to CRITICAL_COMMAND_KINDS deliberately (PHX-WP-POHUMAN-SIGNING-ERGO
    // fix 2, 2026-08-18) and is exercised by its own positive-path test below,
    // so it is excluded from this negative loop. `release-preflight` was added
    // the same way (GF-105/ADR-0064 Decision 4) and is exercised by its own
    // positive-path tests further below, so it is excluded here too. `interruption-promotion` is excluded
    // for the same reason (ALF-B5-AC256, QG-04): prepare-critical composes it (the refused call reached the
    // clean-candidate check instead of the Usage refusal), so asserting Usage for it is a premise the source
    // no longer holds. This file holds NO positive-path test for interruption-promotion: that is a coverage
    // gap, reported and not built here. `accept-residual-critic-findings` (D190) is excluded for the same reason and has its own positive-path tests at the end of this file. Every other kind keeps the Usage assertion.
    // `acknowledge-caller-authored-critic` (G20-39, PO decision 2026-11-07 "Producer + Brücke") was added to CRITICAL_COMMAND_KINDS
    // deliberately, so a signature-mode PO can sign the close-gate acknowledgement; excluded here (QG-04) and pinned positively below:
    // prepare-critical composes it instead of refusing with Usage.
    {
      let usage = false;
      try {
        runHumanApproval([
          "prepare-critical", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
          "--feature-id", "cyb-4", "--plan", "plan.md", "--spec", "spec.md",
          "--kind", "acknowledge-caller-authored-critic", "--subject-sha256", "a".repeat(64), "--expires-at", FAR_FUTURE,
        ], {});
      } catch (error) { usage = /Usage:/u.test(String(error?.message ?? error)); }
      assert.equal(usage, false, "prepare-critical composes acknowledge-caller-authored-critic (G20-39)");
    }
    // `acknowledge-gate-definition-changes` (ADR-0096), `acknowledge-maintenance-red-check` (ADR-0097) and `replace-verify-command` (ADR-0100) were added to
    // CRITICAL_COMMAND_KINDS deliberately (PO tiles 2026-11-13) and derive their subject at the clean HEAD; excluded here (QG-04)
    // and pinned positively: prepare-critical reaches their subject builder instead of refusing with Usage.
    for (const kind of ["acknowledge-gate-definition-changes", "acknowledge-maintenance-red-check", "replace-verify-command"]) {
      let message = "";
      try {
        runHumanApproval([
          "prepare-critical", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
          "--feature-id", "cyb-4", "--plan", "plan.md", "--spec", "spec.md",
          "--kind", kind, "--subject-sha256", "a".repeat(64), "--expires-at", FAR_FUTURE,
        ], {});
      } catch (error) { message = String(error?.message ?? error); }
      assert.doesNotMatch(message, /Usage:/u, `prepare-critical composes ${kind}`);
    }
    for (const kind of CRITICAL_ACTION_KINDS.filter((entry) => !["push", "deploy", "publication", "feature-package-reconcile", "release-preflight", "interruption-promotion", "accept-residual-critic-findings", "acknowledge-caller-authored-critic", "acknowledge-gate-definition-changes", "acknowledge-maintenance-red-check", "replace-verify-command"].includes(entry))) {
      assert.throws(() => runHumanApproval([
        "prepare-critical", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
        "--feature-id", "cyb-4", "--plan", "plan.md", "--spec", "spec.md",
        "--kind", kind, "--subject-sha256", "a".repeat(64), "--expires-at", FAR_FUTURE,
      ], {}), /Usage:/u, `${kind} is not one of the three kinds these commands can compose`);
    }

    // The fork-disposition ceremony itself still works after the narrowing: its
    // approve step reaches the same signing branch the refused argv named.
    const { authority } = keyFixture(dirs.directory);
    declareTrustAnchor(dirs.repoRoot, authority);
    const approved = await runForkDispositionApproval(["approve-fork-disposition", ...forkArgs(dirs)], { readConfirmation: () => "approve" });
    assert.equal(approved.code, "PO-HUMAN-PROOF-READY");
    assert.equal((await runForkDispositionApproval(["verify-fork-disposition", ...forkArgs(dirs)], {})).value.verified, true);
  } finally {
    cleanup(dirs);
  }
});

test("po-approval-gate.mjs drives the public half of the fork-disposition ceremony, and only the public half", { skip: REQUIRES_OPENSSL }, async () => {
  const dirs = await forkedRepositoryFixture();
  try {
    const { authority } = keyFixture(dirs.directory);
    declareTrustAnchor(dirs.repoRoot, authority);

    const prepared = await runApprovalGate(["prepare-fork-disposition", ...forkArgs(dirs, ["--expires-at", FAR_FUTURE])], {});
    assert.equal(prepared.code, "PO-HUMAN-FORK-DISPOSITION-REQUEST-READY", "the agent-executable control plane must be able to prepare the request");

    // The signing half is not the control plane's to run: it delegates to the
    // approve-critical branch and therefore reads the private key.
    assert.throws(() => runApprovalGate(["approve-fork-disposition", ...forkArgs(dirs)], { readConfirmation: () => "approve", spawn: () => ({ status: 0 }) }), /Usage:/u);
    assert.equal(existsSync(join(dirs.directory, `proof-${dirs.derivedFingerprint.slice(0, 12)}-critical-governance-fork-disposition.json`)), false, "no proof may exist before the human has signed");

    await runForkDispositionApproval(["approve-fork-disposition", ...forkArgs(dirs)], { readConfirmation: () => "approve" });
    const verified = await runApprovalGate(["verify-fork-disposition", ...forkArgs(dirs)], {});
    assert.equal(verified.code, "PO-HUMAN-FORK-DISPOSITION-VERIFIED");
    assert.equal(verified.value.verified, true);
  } finally {
    cleanup(dirs);
  }
});

test("sign-intent cancels on an empty confirmation answer the same way as a mismatched one", () => {
  const dirs = fixtureDirs();
  try {
    keyFixture(dirs.directory);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const intentSha256 = createHash("sha256").update("pipeline.guard-lift-intent-empty-fixture").digest("hex");
    const spy = r76Spy("healthy");
    // TR-S1-T5 (Ruling 78(b)): subject retired by TR-S1 -- an empty answer on an UNENCRYPTED key meets the typed gate
    // refusal (A1) exactly as a mismatched one does. RED until TR-S1-F.
    const dependencies = plainKey({
      readConfirmation: () => "",
      spawn: spy.spawn,
    });
    const error = thrown(() => runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", intentSha256], dependencies));
    tr1AssertTypedRefusal(error, "sign-intent (b): an empty answer on an unencrypted key");
    assert.deepEqual(r76KeyPathSpawns(spy), [], "OpenSSL must never be invoked once confirmation is cancelled");
  } finally {
    cleanup(dirs);
  }
});

/* ------------------------------------------------------------------ *
 * ONECMD-1: the single-invocation critical-action ceremony.
 * ------------------------------------------------------------------ */

const CANDIDATE = Object.freeze({ commit: "a".repeat(40), tree: "b".repeat(40) });
const STALE_CANDIDATE = Object.freeze({ commit: "c".repeat(40), tree: "d".repeat(40) });
const FEATURE_ID = "nova-onecmd";
const PLAN = "plan.md";
const SPEC = "spec.md";

/** A fixture repository (plan/spec only; the candidate is injected, never observed via git). */
function criticalDirs() {
  const dirs = {
    repoRoot: initFixtureGitRepository(fixtureTemp("po-authorize-critical-repo-")),
    directory: fixtureTemp("po-authorize-critical-external-"),
  };
  writeFileSync(join(dirs.repoRoot, PLAN), "# plan fixture\n");
  writeFileSync(join(dirs.repoRoot, SPEC), "# spec fixture\n");
  return dirs;
}

const futureExpiry = () => new Date(Date.now() + 3_600_000).toISOString();
const subjectDigest = (label) => createHash("sha256").update(label).digest("hex");

function criticalArgv(command, dirs, { kind = "push", subjectSha256, expiresAt, plan = PLAN, spec = SPEC, featureId = FEATURE_ID } = {}) {
  return [
    command, "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
    "--feature-id", featureId, "--plan", plan, "--spec", spec,
    "--kind", kind, "--subject-sha256", subjectSha256, "--expires-at", expiresAt,
  ];
}

/* ------------------------------------------------------------------------- *
 * PHX-WP-POHUMAN-SIGNING-ERGO fix 1 — the 3-key trustPolicy/authority shape
 * (`{keyReference, publicKeySha256, humanName}`) must pass all three local
 * `own()`-gated call sites (`setup`'s already-exists branch, `sign-intent`,
 * `approve`/`approve-critical`), mirroring `po-approval-proof.mjs`'s already-
 * fixed and tested `ownTrustPolicy()` pattern.
 * ------------------------------------------------------------------------- */

test("setup's already-exists branch accepts a 3-key trust policy carrying humanName", () => {
  const dirs = fixtureDirs();
  try {
    runHumanApproval(["setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--human-name", "Test Operator"], { spawn: fakeSetupSpawn });
    const authorityPath = join(dirs.directory, "trust-policy.json");
    const authority = JSON.parse(readFileSync(authorityPath, "utf8"));
    writeFileSync(authorityPath, `${JSON.stringify({ ...authority, humanName: "Nova the PO" }, null, 2)}\n`);
    const result = runHumanApproval(["setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory], { spawn: fakeSetupSpawn });
    assert.equal(result.ok, true);
    assert.equal(result.recovered, false);
    assert.equal(result.authority.humanName, "Nova the PO");
  } finally {
    cleanup(dirs);
  }
});

test("setup's already-exists branch still fails closed on an unrelated extra field (not humanName)", () => {
  const dirs = fixtureDirs();
  try {
    runHumanApproval(["setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--human-name", "Test Operator"], { spawn: fakeSetupSpawn });
    const authorityPath = join(dirs.directory, "trust-policy.json");
    const authority = JSON.parse(readFileSync(authorityPath, "utf8"));
    writeFileSync(authorityPath, `${JSON.stringify({ ...authority, unexpectedField: "x" }, null, 2)}\n`);
    assert.throws(
      () => runHumanApproval(["setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory], { spawn: fakeSetupSpawn }),
      /existing trust policy does not match the local public key/,
    );
  } finally {
    cleanup(dirs);
  }
});

test("sign-intent accepts a 3-key trust policy carrying humanName", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = fixtureDirs();
  try {
    const { authority } = keyFixture(dirs.directory);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    writeFileSync(join(dirs.directory, "trust-policy.json"), `${JSON.stringify({ ...authority, humanName: "Nova the PO" }, null, 2)}\n`);
    const intentSha256 = createHash("sha256").update("pipeline.guard-lift-intent-humanname-fixture").digest("hex");
    const result = runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", intentSha256], { readConfirmation: () => "approve" });
    assert.equal(result.ok, true);
    const proof = JSON.parse(readFileSync(result.paths.proof, "utf8"));
    assert.equal(proof.keyReference, authority.keyReference);
  } finally {
    cleanup(dirs);
  }
});

test("sign-intent still fails closed on an unrelated extra field (not humanName)", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = fixtureDirs();
  try {
    const { authority } = keyFixture(dirs.directory);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    writeFileSync(join(dirs.directory, "trust-policy.json"), `${JSON.stringify({ ...authority, unexpectedField: "x" }, null, 2)}\n`);
    const intentSha256 = createHash("sha256").update("pipeline.guard-lift-intent-badfield-fixture").digest("hex");
    assert.throws(
      () => runHumanApproval(["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", intentSha256], { readConfirmation: () => "approve" }),
      /external trust policy does not match the local public key/,
    );
  } finally {
    cleanup(dirs);
  }
});

test("approve-critical accepts a 3-key trust policy carrying humanName and the confirmation summary names the intent digest (fix 3)", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = fixtureDirs();
  try {
    writeFileSync(join(dirs.repoRoot, "plan.md"), "plan bytes\n");
    writeFileSync(join(dirs.repoRoot, "spec.md"), "spec bytes\n");
    const observed = { commit: "d".repeat(40), tree: "e".repeat(40) };
    const subjectSha256 = "a".repeat(64);
    const prepared = runHumanApproval([
      "prepare-critical", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
      "--feature-id", "cyb-4", "--plan", "plan.md", "--spec", "spec.md",
      "--kind", "push", "--subject-sha256", subjectSha256, "--expires-at", FAR_FUTURE,
    ], { observeCandidate: () => observed });
    const { authority } = keyFixture(dirs.directory);
    writeFileSync(join(dirs.directory, "trust-policy.json"), `${JSON.stringify({ ...authority, humanName: "Nova the PO" }, null, 2)}\n`);
    const confirmations = [];
    const result = runHumanApproval([
      "approve-critical", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--kind", "push",
    ], disclosureChannel({ readConfirmation: (prompt) => { confirmations.push(prompt); return "approve"; } }));
    assert.equal(result.ok, true);
    assert.equal(confirmations.length, 1);
    assert.match(confirmations[0], new RegExp(`intent sha256: ${prepared.intentSha256}`, "u"), "the confirmation must name the intent digest actually signed");
    const proof = JSON.parse(readFileSync(criticalArtifacts(dirs).proof, "utf8"));
    assert.equal(proof.keyReference, authority.keyReference);
  } finally {
    cleanup(dirs);
  }
});

/* ------------------------------------------------------------------------- *
 * PHX-WP-POHUMAN-SIGNING-ERGO fix 2 — `feature-package-reconcile` is now an
 * accepted `--kind` for the `-critical` trio at the parser level;
 * `governance-fork-disposition` stays refused (regression guard).
 * ------------------------------------------------------------------------- */

test("parseHumanArgs accepts --kind feature-package-reconcile on the -critical commands", () => {
  for (const command of ["prepare-critical", "approve-critical", "verify-critical"]) {
    const parsed = parseHumanArgs([
      command, "--repo-root", "/repo", "--directory", "/external",
      "--feature-id", "cyb-4", "--plan", "plan.md", "--spec", "spec.md",
      "--kind", "feature-package-reconcile", "--subject-sha256", "a".repeat(64), "--expires-at", FAR_FUTURE,
    ]);
    assert.equal(parsed.error, undefined, `${command} --kind feature-package-reconcile must pass the parser gate`);
    assert.equal(parsed.kind, "feature-package-reconcile");
  }
});

test("parseHumanArgs still refuses --kind governance-fork-disposition on the -critical commands (regression guard)", () => {
  for (const command of ["prepare-critical", "approve-critical", "verify-critical"]) {
    const parsed = parseHumanArgs([
      command, "--repo-root", "/repo", "--directory", "/external",
      "--feature-id", "cyb-4", "--plan", "plan.md", "--spec", "spec.md",
      "--kind", "governance-fork-disposition", "--subject-sha256", "a".repeat(64), "--expires-at", FAR_FUTURE,
    ]);
    assert.match(parsed.error ?? "", /Usage:/u, `${command} --kind governance-fork-disposition must still be refused`);
  }
});

/* ------------------------------------------------------------------------- *
 * PHX-WP-PORT-ADR0061-AUTHORIZE-CRITICAL — porting origin/main's ADR-0061
 * single-command critical-action ceremony (`authorize-critical`), replacing
 * the two-step `prepare-critical`/`approve-critical` split for the human's
 * own act. The central proof, mirrored from origin/main's own regression
 * suite: a request left on disk by an earlier, DIFFERENT preparation (the
 * "stale request" failure mode that motivated ADR-0061 -- a failed
 * `prepare-critical` leaving a stale request that `approve-critical` then
 * silently signs) can never be the thing `authorize-critical` signs, because
 * it always writes and binds to the request it just built in the same call.
 * ------------------------------------------------------------------------- */

function criticalRequestArgs(dirs, { kind = "push", subjectSha256 = "a".repeat(64), expiresAt = FAR_FUTURE } = {}) {
  return [
    "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
    "--feature-id", "cyb-4", "--plan", "plan.md", "--spec", "spec.md",
    "--kind", kind, "--subject-sha256", subjectSha256, "--expires-at", expiresAt,
  ];
}

/**
 * PO-KEYDIR-01(B): mirrors production's own fallback exactly (runHumanApproval's
 * `gitCommonDir ?? repository`). Every fixture repository that reaches a signing verb is a
 * REAL, contained Git checkout (initFixtureGitRepository, rooted under this repository's own
 * scratch/ tree -- fixtureTemp), so production's gitCommonDir is the physical `.git` that
 * discoverRepository reports; the repository-root fallback applies only to a root that is not a
 * checkout. Never hardcodes a hex value: computed the same way production computes it, from the
 * same derivePoGateRepositoryFingerprint() this script reuses.
 */
function repositoryFingerprintFor(repoRoot) {
  const repository = resolve(repoRoot);
  // ALF-C-W2-03C: the fixture repositories ARE real checkouts now (initFixtureGitRepository), so
  // production's gitCommonDir is the physical `.git` that discoverRepository reports (the same pair
  // forkedRepositoryFixture already derives); the non-git fallback below is production's own
  // `gitCommonDir ?? repository` for a root that is not a checkout.
  let found = null;
  try { found = discoverRepository(repository); } catch { /* not a checkout: production's fallback */ }
  return derivePoGateRepositoryFingerprint(found === null
    ? { gitCommonDir: repository, primaryRoot: repository }
    : { gitCommonDir: found.commonDir, primaryRoot: repository }).slice(0, 12);
}

function criticalArtifacts(dirs, kind = "push") {
  const fp = repositoryFingerprintFor(dirs.repoRoot);
  return {
    request: join(dirs.directory, `request-${fp}-critical-${kind}.json`),
    proof: join(dirs.directory, `proof-${fp}-critical-${kind}.json`),
    intent: join(dirs.directory, `intent-${fp}-critical-${kind}.txt`),
    signature: join(dirs.directory, `signature-${fp}-critical-${kind}.bin`),
    signer: join(dirs.directory, `signer-${fp}-critical-${kind}.json`),
  };
}

test("authorize-critical prepares and signs in ONE invocation, and the proof is bound to the request built in that same invocation", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = criticalDirs();
  try {
    const { authority } = keyFixture(dirs.directory);
    const expiresAt = futureExpiry();
    const subjectSha256 = subjectDigest("nova-onecmd-subject");
    const action = { kind: "push", subjectSha256, expiresAt };
    const writes = []; const prompts = [];
    const dependencies = {
      observeCandidate: () => ({ ...CANDIDATE }),
      readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; },
      writeFile: (path, data, options) => { writes.push({ path, data }); return writeFileSync(path, data, options); },
    };

    const result = runHumanApproval(criticalArgv("authorize-critical", dirs, { subjectSha256, expiresAt }), dependencies);
    assert.equal(result.ok, true);
    assert.equal(result.code, "PO-HUMAN-CRITICAL-AUTHORIZATION-READY");
    assert.deepEqual(result.candidate, { ...CANDIDATE });
    assert.deepEqual(result.action, action);

    // Binding by construction: the first four writes are the durable external
    // request, exact digest, proof, and signer. The remaining four are public
    // mirrors for the following agent-side push approval; none names the
    // external key directory in that agent-facing command.
    const fp = repositoryFingerprintFor(dirs.repoRoot);
    assert.deepEqual(writes.map((entry) => basename(entry.path)), [
      `request-${fp}-critical-push.json`, `intent-${fp}-critical-push.txt`, `proof-${fp}-critical-push.json`, `signer-${fp}-critical-push.json`,
      `critical-push-request-${fp}.json`, `critical-push-proof-${fp}.json`, `critical-push-authority-${fp}.json`, `critical-push-signer-${fp}.json`,
    ]);
    const request = JSON.parse(writes[0].data);
    assert.equal(writes[1].data, request.approvalIntent.sha256, "the bytes signed by OpenSSL must be this invocation's own intent digest");
    assert.equal(JSON.parse(writes[2].data).intentSha256, request.approvalIntent.sha256);
    assert.equal(result.intentSha256, request.approvalIntent.sha256);
    // SETUP-1: the signer is recorded on this critical-action approval too.
    const signerWritten = JSON.parse(writes[3].data);
    assert.equal(signerWritten.keyReference, authority.keyReference);
    assert.equal(signerWritten.publicKeySha256, authority.publicKeySha256);
    assert.equal(signerWritten.humanName, "Test Operator");
    assert.deepEqual(result.signer, signerWritten);

    // The request is the library's construction of the declared inputs, not a re-derivation.
    const rebuilt = createCriticalActionApprovalRequest({
      candidate: { ...CANDIDATE },
      featureId: FEATURE_ID,
      planBytes: readFileSync(join(dirs.repoRoot, PLAN)),
      specBytes: readFileSync(join(dirs.repoRoot, SPEC)),
      action,
    });
    assert.equal(request.approvalIntent.sha256, rebuilt.approvalIntent.sha256);

    const paths = criticalArtifacts(dirs);
    assert.deepEqual(result.externalPaths, {
      request: paths.request,
      proof: paths.proof,
      authority: join(dirs.directory, "trust-policy.json"),
    }, "the external proof handoff names files that the external-only verifier can read");
    assert.deepEqual(JSON.parse(readFileSync(paths.request, "utf8")), request, "the durable request must be the signed one");
    const proof = JSON.parse(readFileSync(paths.proof, "utf8"));
    assert.equal(proof.schema, PO_APPROVAL_PROOF_SCHEMA);
    assert.equal(proof.keyReference, authority.keyReference);
    const verified = verifyCriticalActionApprovalRequest({ request, trustPolicy: authority, proof, expectedCandidate: { ...CANDIDATE }, expectedAction: action });
    assert.equal(verified.verified, true);
    assert.equal(verified.code, "CRITICAL-ACTION-PROOF-VERIFIED");

    // Agent-side approval consumes the exact repo-local mirror, never a path
    // in the human's external key directory.
    const scratchPaths = {
      request: join(dirs.repoRoot, "scratch", `critical-push-request-${fp}.json`),
      proof: join(dirs.repoRoot, "scratch", `critical-push-proof-${fp}.json`),
      authority: join(dirs.repoRoot, "scratch", `critical-push-authority-${fp}.json`),
      signer: join(dirs.repoRoot, "scratch", `critical-push-signer-${fp}.json`),
    };
    assert.deepEqual(result.paths, scratchPaths);
    assert.deepEqual(JSON.parse(readFileSync(scratchPaths.request, "utf8")), request);
    assert.deepEqual(JSON.parse(readFileSync(scratchPaths.proof, "utf8")), proof);
    assert.equal(readFileSync(scratchPaths.authority, "utf8"), readFileSync(join(dirs.directory, "trust-policy.json"), "utf8"));

    // Temporary signing material is gone; only request + proof remain.
    assert.equal(existsSync(paths.intent), false);
    assert.equal(existsSync(paths.signature), false);

    // The artifacts are interchangeable with the two-invocation flow's: verify-critical reads them unchanged.
    const readback = runHumanApproval(["verify-critical", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--kind", "push"], { observeCandidate: () => ({ ...CANDIDATE }) });
    assert.equal(readback.value.verified, true);
    assert.equal(readback.value.code, "CRITICAL-ACTION-PROOF-VERIFIED");
  } finally {
    cleanup(dirs);
  }
});

test("authorize-critical states what it is about to authorize -- and what it does not cover -- before the passphrase prompt", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = criticalDirs();
  try {
    keyFixture(dirs.directory);
    const expiresAt = futureExpiry();
    const subjectSha256 = subjectDigest("nova-onecmd-disclosure");
    const prompts = [];
    runHumanApproval(criticalArgv("authorize-critical", dirs, { subjectSha256, expiresAt }), disclosureChannel({
      observeCandidate: () => ({ ...CANDIDATE }),
      readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; },
    }));
    assert.equal(prompts.length, 1, "exactly one disclosure, per ADR-0061 Decision 1");
    const [prompt] = prompts;
    const facts = {
      "action kind": "action kind: push",
      "candidate commit": CANDIDATE.commit,
      "candidate tree": CANDIDATE.tree,
      "subject binding": subjectSha256,
      "expiry": expiresAt,
    };
    for (const [label, fact] of Object.entries(facts)) {
      assert.ok(prompt.includes(fact), `the disclosure must state the ${label}`);
    }
    assert.match(prompt, /does not cover/iu, "the disclosure must state what the approval does NOT cover");
    // C66-SIGNONCE: the passphrase is the one human act; the disclosure ends with the consequence sentence.
    assert.doesNotMatch(prompt, /type exactly/iu, "no typed word is asked for in addition to the passphrase");
    assert.match(prompt, /This authorizes OpenSSL to sign the digest above with your private key/u);
  } finally {
    cleanup(dirs);
  }
});

/* ------------------------------------------------------------------ *
 * ADR-0064: release-preflight as a fourth critical-action kind, and the
 * additive --subject preimage input (kind-agnostic, but load-bearing for
 * this kind's confirmation disclosure).
 * ------------------------------------------------------------------ */

const RELEASE_PREFLIGHT_SUBJECT = Object.freeze({
  schema: "pipeline.release-preflight-consent-subject.v1",
  version: "1.4.0",
  base: { commit: "e".repeat(40), tree: "f".repeat(40) },
  lifecycle: { featureId: "nova-a6", manifestPath: "specs/nova-a6/lifecycle.json", manifestSha256: "1".repeat(64) },
  retentionPolicySha256: "2".repeat(64),
});

test("authorize-critical --kind release-preflight with --subject derives --subject-sha256 and shows the decoded subject plus the kind-specific scope sentence", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = criticalDirs();
  try {
    keyFixture(dirs.directory);
    writeFileSync(join(dirs.repoRoot, "subject.json"), `${JSON.stringify(RELEASE_PREFLIGHT_SUBJECT, null, 2)}\n`);
    const expiresAt = futureExpiry();
    const expected = criticalActionSubjectSha256({ kind: "release-preflight", candidate: CANDIDATE, subject: RELEASE_PREFLIGHT_SUBJECT });
    const prompts = [];
    const result = runHumanApproval([
      "authorize-critical", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
      "--feature-id", FEATURE_ID, "--plan", PLAN, "--spec", SPEC,
      "--kind", "release-preflight", "--subject", "subject.json", "--expires-at", expiresAt,
    ], disclosureChannel({
      observeCandidate: () => ({ ...CANDIDATE }),
      readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; },
    }));
    assert.equal(result.ok, true);
    assert.equal(result.action.subjectSha256, expected, "--subject-sha256 must be DERIVED from --subject, not left unset");
    assert.equal(prompts.length, 1);
    const [prompt] = prompts;
    assert.ok(prompt.includes(RELEASE_PREFLIGHT_SUBJECT.version), "must decode the release version");
    assert.ok(prompt.includes(RELEASE_PREFLIGHT_SUBJECT.base.commit), "must decode the base commit");
    assert.ok(prompt.includes(RELEASE_PREFLIGHT_SUBJECT.lifecycle.featureId), "must decode the lifecycle feature id");
    assert.ok(prompt.includes(RELEASE_PREFLIGHT_SUBJECT.lifecycle.manifestPath), "must decode the lifecycle manifest path");
    assert.ok(prompt.includes(RELEASE_PREFLIGHT_SUBJECT.lifecycle.manifestSha256), "must decode the lifecycle manifest sha256");
    assert.ok(prompt.includes(RELEASE_PREFLIGHT_SUBJECT.retentionPolicySha256), "must decode the retention policy sha256");
    assert.match(prompt, /not a release, not a publication authorization/u, "must state the kind-specific scope sentence");
  } finally {
    cleanup(dirs);
  }
});

test("authorize-critical --subject refuses a --subject-sha256 that disagrees with the digest it recomputes, before any prompt or write", () => {
  const dirs = criticalDirs();
  try {
    keyFixture(dirs.directory);
    writeFileSync(join(dirs.repoRoot, "subject.json"), `${JSON.stringify(RELEASE_PREFLIGHT_SUBJECT, null, 2)}\n`);
    let confirmationAsked = false;
    const dependencies = {
      observeCandidate: () => ({ ...CANDIDATE }),
      readConfirmation: () => { confirmationAsked = true; return "approve"; },
    };
    assert.throws(
      () => runHumanApproval([
        "authorize-critical", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
        "--feature-id", FEATURE_ID, "--plan", PLAN, "--spec", SPEC,
        "--kind", "release-preflight", "--subject", "subject.json",
        "--subject-sha256", subjectDigest("wrong-subject-digest"), "--expires-at", futureExpiry(),
      ], dependencies),
      /--subject-sha256 does not match the digest computed from --subject/u,
    );
    assert.equal(confirmationAsked, false);
    assert.equal(existsSync(criticalArtifacts(dirs, "release-preflight").request), false);
  } finally {
    cleanup(dirs);
  }
});

test("authorize-critical --kind release-preflight without --subject still states the kind-specific scope sentence, undecoded", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = criticalDirs();
  try {
    keyFixture(dirs.directory);
    const expiresAt = futureExpiry();
    const prompts = [];
    runHumanApproval(criticalArgv("authorize-critical", dirs, { kind: "release-preflight", subjectSha256: subjectDigest("bare-digest-only"), expiresAt }), disclosureChannel({
      observeCandidate: () => ({ ...CANDIDATE }),
      readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; },
    }));
    assert.equal(prompts.length, 1);
    assert.match(prompts[0], /not a release, not a publication authorization/u, "the scope sentence is a fact about the KIND, shown even without a decoded preimage");
    assert.ok(!prompts[0].includes("release version:"), "nothing to decode without --subject: no field lines invented");
  } finally {
    cleanup(dirs);
  }
});

test("authorize-critical --subject is kind-agnostic: it works unchanged for --kind push too", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = criticalDirs();
  try {
    keyFixture(dirs.directory);
    const pushSubject = { source: CANDIDATE.commit, remote: "origin", destination: "refs/heads/main" };
    writeFileSync(join(dirs.repoRoot, "push-subject.json"), `${JSON.stringify(pushSubject, null, 2)}\n`);
    const expected = criticalActionSubjectSha256({ kind: "push", candidate: CANDIDATE, subject: pushSubject });
    const result = runHumanApproval([
      "authorize-critical", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
      "--feature-id", FEATURE_ID, "--plan", PLAN, "--spec", SPEC,
      "--kind", "push", "--subject", "push-subject.json", "--expires-at", futureExpiry(),
    ], { observeCandidate: () => ({ ...CANDIDATE }), readConfirmation: () => "approve" });
    assert.equal(result.action.subjectSha256, expected);
  } finally {
    cleanup(dirs);
  }
});

test("authorize-critical aborts on an input failure before the prompt and before any signing, writing neither artifact", () => {
  const cases = [
    // GF-080 Gap B: a non-canonical but genuinely valid ISO-8601 timestamp (e.g.
    // "2026-08-07T12:00:00Z", missing explicit milliseconds) is normalized rather than
    // rejected -- see the dedicated Gap B test -- so this table only keeps inputs that
    // stay genuinely invalid: free text, and an ISO-shaped-but-out-of-range value.
    { label: "--expires-at that is not a timestamp at all", overrides: { expiresAt: "next tuesday" }, message: /--expires-at/u },
    { label: "--expires-at that is ISO-shaped but out of range (hour 25)", overrides: { expiresAt: "2026-08-07T25:00:00.000Z" }, message: /--expires-at/u },
    { label: "unreadable --plan", overrides: { plan: "missing-plan.md" }, message: /ENOENT/u },
    { label: "unreadable --spec", overrides: { spec: "missing-spec.md" }, message: /ENOENT/u },
    { label: "malformed --subject-sha256", overrides: { subjectSha256: "not-a-sha256" }, message: /--subject-sha256/u },
  ];
  for (const scenario of cases) {
    const dirs = criticalDirs();
    try {
      keyFixture(dirs.directory);
      let spawnCalled = false; let confirmationAsked = false;
      const dependencies = {
        observeCandidate: () => ({ ...CANDIDATE }),
        readConfirmation: () => { confirmationAsked = true; return "approve"; },
        spawn: () => { spawnCalled = true; return { status: 0 }; },
      };
      const argv = criticalArgv("authorize-critical", dirs, { subjectSha256: subjectDigest("nova-onecmd-abort"), expiresAt: futureExpiry(), ...scenario.overrides });
      assert.throws(() => runHumanApproval(argv, dependencies), scenario.message, scenario.label);
      assert.equal(confirmationAsked, false, `${scenario.label}: the human must never be prompted for an invalid request`);
      assert.equal(spawnCalled, false, `${scenario.label}: OpenSSL must never be reached`);
      const paths = criticalArtifacts(dirs);
      assert.equal(existsSync(paths.request), false, `${scenario.label}: no request artifact`);
      assert.equal(existsSync(paths.proof), false, `${scenario.label}: no proof artifact`);
    } finally {
      cleanup(dirs);
    }
  }
});

test("authorize-critical never signs a stale request left in the external directory: it prepares its own and binds to that one", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = criticalDirs();
  try {
    const { authority } = keyFixture(dirs.directory);
    const paths = criticalArtifacts(dirs);
    const staleAction = { kind: "push", subjectSha256: subjectDigest("stale-subject"), expiresAt: futureExpiry() };
    const stale = createCriticalActionApprovalRequest({
      candidate: { ...STALE_CANDIDATE },
      featureId: "stale-feature",
      planBytes: Buffer.from("# stale plan\n"),
      specBytes: Buffer.from("# stale spec\n"),
      action: staleAction,
    });
    writeFileSync(paths.request, `${JSON.stringify(stale, null, 2)}\n`);

    const expiresAt = futureExpiry();
    const subjectSha256 = subjectDigest("nova-onecmd-fresh-subject");
    const action = { kind: "push", subjectSha256, expiresAt };
    const result = runHumanApproval(criticalArgv("authorize-critical", dirs, { subjectSha256, expiresAt }), {
      observeCandidate: () => ({ ...CANDIDATE }),
      readConfirmation: () => "approve",
    });

    const request = JSON.parse(readFileSync(paths.request, "utf8"));
    assert.deepEqual(request.candidate, { ...CANDIDATE }, "the stale request must have been replaced, not signed");
    assert.deepEqual(request.action, action);
    assert.equal(result.intentSha256, request.approvalIntent.sha256);
    assert.notEqual(result.intentSha256, stale.approvalIntent.sha256);

    const proof = JSON.parse(readFileSync(paths.proof, "utf8"));
    assert.equal(proof.intentSha256, request.approvalIntent.sha256);
    assert.equal(verifyCriticalActionApprovalRequest({ request, trustPolicy: authority, proof, expectedCandidate: { ...CANDIDATE }, expectedAction: action }).verified, true);
    // The decisive assertion: the produced proof authorizes nothing about the stale request.
    const staleVerified = verifyCriticalActionApprovalRequest({ request: stale, trustPolicy: authority, proof, expectedCandidate: { ...STALE_CANDIDATE }, expectedAction: staleAction });
    assert.equal(staleVerified.verified, false);
    assert.equal(staleVerified.code, "CRITICAL-ACTION-EXTERNAL-AUTHORITY-REQUIRED");
  } finally {
    cleanup(dirs);
  }
});

test("C66-SIGNONCE: authorize-critical with a passphrase-protected key reads no typed word; the disclosure comes before OpenSSL, and a passphrase never entered writes no proof", () => {
  const dirs = criticalDirs();
  try {
    keyFixture(dirs.directory);
    const events = [];
    const argv = criticalArgv("authorize-critical", dirs, { subjectSha256: subjectDigest("nova-onecmd-cancel"), expiresAt: futureExpiry() });
    const stop = c66StopAtPassphrase();
    const dependencies = disclosureChannel({
      observeCandidate: () => ({ ...CANDIDATE }),
      readConfirmation: (chunk) => { events.push({ kind: "disclosure", chunk }); return "ignored"; },
      spawn: (executable, args, options) => { if (executable === "openssl" && Array.isArray(args) && args[0] === "pkeyutl") events.push({ kind: "sign" }); return stop(executable, args, options); },
    });
    // The disclosure adapter ignores the stub's answer; a typed-token read would print requireExplicitConfirmation's
    // instruction line ("Type exactly ..."), which therefore must never appear on this channel.
    assert.throws(() => runHumanApproval(argv, dependencies), new RegExp(C66_PASSPHRASE_NOT_ENTERED, "u"));
    const disclosures = events.filter((event) => event.kind === "disclosure");
    assert.equal(disclosures.length, 1, "the disclosure is printed exactly once");
    assert.doesNotMatch(disclosures[0].chunk, /type exactly/iu, "no typed word is asked for when the passphrase is the human act");
    assert.match(disclosures[0].chunk, /read before you enter your passphrase/u);
    assert.match(disclosures[0].chunk, /does NOT cover/u);
    assert.deepEqual(events.map((event) => event.kind), ["disclosure", "sign"], "the disclosure is complete before OpenSSL is reached");
    const paths = criticalArtifacts(dirs);
    assert.equal(existsSync(paths.proof), false, "a passphrase never entered leaves no proof");
    assert.equal(existsSync(paths.signature), false);
    assert.equal(existsSync(paths.intent), false);
    // The request of THIS invocation stays on disk; it is this command's own, never a
    // signature, and the next authorize-critical overwrites it before reading anything.
    assert.deepEqual(JSON.parse(readFileSync(paths.request, "utf8")).candidate, { ...CANDIDATE });
  } finally {
    cleanup(dirs);
  }
});

/* ------------------------------------------------------------------ *
 * C30I-S5 (AC-112, queue C30-20): the attended confirmation opens with a plain-language card (what, why now, what it
 * allows until when, what it does not allow, what a decline does, how to read the lines below) above the UNCHANGED
 * evidence lines. Each case declines at the prompt ("nope"), so no key is used and nothing is signed.
 * ------------------------------------------------------------------ */

const C30I5_EN_LABELS = ["WHAT YOU ARE SIGNING:", "WHY YOU ARE ASKED NOW:", "WHAT THIS ALLOWS, AND UNTIL WHEN:", "WHAT THIS DOES NOT ALLOW:", "IF YOU DECLINE:", "HOW TO READ THE LINES BELOW:"];

/**
 * C66-SIGNONCE: authorize-critical, approve and approve-critical follow sign-intent's one-human-act rule
 * (NVA-SIGNONCE-1): with a passphrase-protected key (the lever re-encrypts every fixture key) the disclosure is
 * printed to stdout and no typed word is read. The decline point is therefore OpenSSL's own passphrase prompt:
 * this spawn seam stops the run exactly at the signing call, as a human who does not enter the passphrase would.
 */
const C66_PASSPHRASE_NOT_ENTERED = "c66-signonce: the human did not enter the passphrase";
function c66StopAtPassphrase(dependencies = {}) {
  const base = dependencies.spawn ?? spawnSync;
  return (executable, args, options) => {
    if (executable === "openssl" && Array.isArray(args) && args[0] === "pkeyutl") throw new Error(C66_PASSPHRASE_NOT_ENTERED);
    return base(executable, args, options);
  };
}

/** Runs `argv` and stops at the passphrase prompt; returns the one disclosure the human saw. */
function c30i5DeclinedPrompt(dirs, argv, dependencies = {}) {
  const prompts = [];
  assert.throws(() => runHumanApproval(argv, disclosureChannel({
    observeCandidate: () => ({ ...CANDIDATE }),
    ...dependencies,
    readConfirmation: (prompt) => { prompts.push(prompt); return "ignored: no typed word is read on this channel"; },
    spawn: c66StopAtPassphrase(dependencies),
  })), new RegExp(C66_PASSPHRASE_NOT_ENTERED, "u"));
  assert.equal(prompts.length, 1);
  return prompts[0];
}

/** The prompt minus the card block: everything up to and including the delimiter line after the first header line is dropped. */
function c30i5SplitCard(prompt) {
  const delimiter = `  ${CARD_END_LINE}\n`;
  const end = prompt.indexOf(delimiter);
  assert.ok(end > 0, "the card must end in its delimiter line");
  const firstLineEnd = prompt.indexOf("\n") + 1;
  return { header: prompt.slice(0, firstLineEnd), card: prompt.slice(firstLineEnd, end + delimiter.length), rest: prompt.slice(end + delimiter.length) };
}

test("C30I-S5: authorize-critical (push) opens with the plain-language card and the lines after it are byte-identical to the output before the card existed", () => {
  const dirs = criticalDirs();
  try {
    keyFixture(dirs.directory);
    const expiresAt = futureExpiry();
    const subjectSha256 = subjectDigest("c30i5-push-bare");
    const prompt = c30i5DeclinedPrompt(dirs, criticalArgv("authorize-critical", dirs, { subjectSha256, expiresAt }));
    const { header, card, rest } = c30i5SplitCard(prompt);
    assert.equal(header, "PO APPROVAL CONFIRMATION -- read before you enter your passphrase:\n");
    for (const label of C30I5_EN_LABELS) assert.ok(card.includes(label), `the card must carry ${label}`);
    assert.ok(card.includes(CANDIDATE.commit.slice(0, 12)) && card.includes(expiresAt) && card.includes(FEATURE_ID));
    const intentSha256 = JSON.parse(readFileSync(criticalArtifacts(dirs).request, "utf8")).approvalIntent.sha256;
    // The expected text is spelled out from fixture literals, never produced by the code under test.
    const before = [
      "  action kind: push",
      `  candidate commit: ${CANDIDATE.commit}`,
      `  candidate tree: ${CANDIDATE.tree}`,
      `  action subject sha256: ${subjectSha256} (the exact destination/subject this approval is bound to)`,
      `  action expires at: ${expiresAt}`,
      `  feature id: ${FEATURE_ID}`,
      `  approval intent sha256: ${intentSha256}`,
      "  this approval does NOT cover: any other commit or tree than the candidate above, any other subject digest, any action attempted after the expiry above, and any action of a different kind -- each of those needs its own approval.",
      "This authorizes OpenSSL to sign the digest above with your private key; it cannot be undone once signed.",
    ].join("\n");
    // C66-SIGNONCE: the disclosure ends with the consequence sentence; no typed-word instruction follows.
    assert.equal(rest, `${before}\n`);
    // A bare digest holds no remote, destination or counts: the card says so instead of guessing.
    assert.match(card, /does not show the remote or the destination ref/u);
    assert.ok(!/origin|refs\/heads|\b\d+ (commits?|files?)\b/u.test(card));
  } finally {
    cleanup(dirs);
  }
});

test("C30I-S5: a push with --subject names the remote and destination ref the request holds, and the digest and the lines after the card stay what they were", () => {
  const dirs = criticalDirs();
  try {
    keyFixture(dirs.directory);
    const pushSubject = { sourceCommit: CANDIDATE.commit, remote: "origin", destination: "refs/heads/feature-a", threatModel: { path: "project/push-threat-model.md", sha256: "1".repeat(64) } };
    writeFileSync(join(dirs.repoRoot, "push-subject.json"), `${JSON.stringify(pushSubject, null, 2)}\n`);
    const expected = criticalActionSubjectSha256({ kind: "push", candidate: CANDIDATE, subject: pushSubject });
    const prompt = c30i5DeclinedPrompt(dirs, [
      "authorize-critical", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--feature-id", FEATURE_ID, "--plan", PLAN, "--spec", SPEC,
      "--kind", "push", "--subject", "push-subject.json", "--expires-at", futureExpiry(),
    ]);
    const { card, rest } = c30i5SplitCard(prompt);
    assert.ok(card.includes("origin") && card.includes("refs/heads/feature-a"));
    assert.ok(!/does not show the remote or the destination ref/u.test(card));
    assert.ok(rest.includes(`action subject sha256: ${expected}`), "the bound digest is still the one computed from the preimage");
  } finally {
    cleanup(dirs);
  }
});

test("C30I-S5: release-preflight with --subject states the version and lifecycle feature of the preimage in the card, and the existing decoded lines follow unchanged", () => {
  const dirs = criticalDirs();
  try {
    keyFixture(dirs.directory);
    writeFileSync(join(dirs.repoRoot, "subject.json"), `${JSON.stringify(RELEASE_PREFLIGHT_SUBJECT, null, 2)}\n`);
    const prompt = c30i5DeclinedPrompt(dirs, [
      "authorize-critical", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--feature-id", FEATURE_ID, "--plan", PLAN, "--spec", SPEC,
      "--kind", "release-preflight", "--subject", "subject.json", "--expires-at", futureExpiry(),
    ]);
    const { card, rest } = c30i5SplitCard(prompt);
    assert.ok(card.includes("1.4.0") && card.includes("nova-a6") && card.includes("ADR-0064"));
    assert.ok(!/undefined|\bnull\b|NaN|\[object/u.test(card));
    for (const line of [`release version: ${RELEASE_PREFLIGHT_SUBJECT.version}`, `lifecycle feature id: ${RELEASE_PREFLIGHT_SUBJECT.lifecycle.featureId}`, `retention policy sha256: ${RELEASE_PREFLIGHT_SUBJECT.retentionPolicySha256}`]) {
      assert.ok(rest.includes(`  ${line}\n`), `the existing line stays: ${line}`);
    }
  } finally {
    cleanup(dirs);
  }
});

test("C30I-S5: release-preflight without --subject has a card with no version and the old no-decoded-lines behaviour", () => {
  const dirs = criticalDirs();
  try {
    keyFixture(dirs.directory);
    const prompt = c30i5DeclinedPrompt(dirs, criticalArgv("authorize-critical", dirs, { kind: "release-preflight", subjectSha256: subjectDigest("c30i5-bare-release"), expiresAt: futureExpiry() }));
    const { card, rest } = c30i5SplitCard(prompt);
    assert.ok(!/version/iu.test(card.split("\n").find((line) => line.includes("WHAT YOU ARE SIGNING:"))));
    assert.ok(!rest.includes("release version:"));
  } finally {
    cleanup(dirs);
  }
});

test("C30I-S5: acknowledge-gate-definition-changes states the counts of the range it holds; the card follows the configured German and leaves the lines after it identical to English", () => {
  const subject = { featureId: FEATURE_ID, rangeBase: "9".repeat(40), changesSha256: "9".repeat(64),
    changes: [{ path: "harness/a.json", change: "M", commit: "1".repeat(40) }, { path: "harness/b.json", change: "D", commit: "2".repeat(40) }] };
  const run = (language) => {
    const dirs = criticalDirs();
    try {
      keyFixture(dirs.directory);
      if (language !== null) stateFixture(dirs.repoRoot, { language });
      return c30i5DeclinedPrompt(dirs, ["authorize-critical", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--feature-id", FEATURE_ID, "--plan", PLAN, "--spec", SPEC,
        "--kind", "acknowledge-gate-definition-changes", "--expires-at", "2999-01-01T00:00:00.000Z"], {
        buildGateChangeAcknowledgementSubjectFn: () => ({ ok: true, candidate: { ...CANDIDATE }, subject }),
      });
    } finally {
      cleanup(dirs);
    }
  };
  const english = run(null);
  const german = run("de");
  const en = c30i5SplitCard(english);
  const de = c30i5SplitCard(german);
  assert.ok(en.card.includes("2 gate-definition changes") && en.card.includes("2 files") && en.card.includes("2 commits") && en.card.includes("ADR-0096"));
  assert.ok(de.card.includes("WAS SIE UNTERSCHREIBEN:") && de.card.includes("2 Änderungen") && de.card.includes("2999-01-01T00:00:00.000Z"));
  assert.match(de.header, GERMAN_FRAME);
  assert.doesNotMatch(en.card, /WAS SIE UNTERSCHREIBEN/u);
  // Only the frame is localized by the existing mechanism; the lines after the card are the same bytes in both languages.
  const dataLines = (rest) => rest.split("\n").slice(0, -2);
  assert.deepEqual(dataLines(de.rest), dataLines(en.rest));
  assert.ok(en.rest.includes("gate-definition change without a proof: harness/b.json deleted in 222222222222"));
});

test("C30I-S5: an unreadable language setting leaves the English card, never no card", () => {
  const dirs = criticalDirs();
  try {
    keyFixture(dirs.directory);
    const prompt = c30i5DeclinedPrompt(dirs, criticalArgv("authorize-critical", dirs, { subjectSha256: subjectDigest("c30i5-lang"), expiresAt: futureExpiry() }), {
      resolveHumanFacingLanguageFn: () => { throw new Error("locale lookup exploded"); },
    });
    assert.match(prompt, ENGLISH_FRAME);
    assert.ok(prompt.includes("WHAT YOU ARE SIGNING:"));
  } finally {
    cleanup(dirs);
  }
});

test("authorize-critical fails closed before setup and prepares nothing when key material is absent", () => {
  const dirs = criticalDirs();
  try {
    const argv = criticalArgv("authorize-critical", dirs, { subjectSha256: subjectDigest("nova-onecmd-nokey"), expiresAt: futureExpiry() });
    assert.throws(
      () => runHumanApproval(argv, { observeCandidate: () => ({ ...CANDIDATE }), readConfirmation: () => "approve" }),
      /run setup before authorize-critical/u,
    );
    const paths = criticalArtifacts(dirs);
    assert.equal(existsSync(paths.request), false);
    assert.equal(existsSync(paths.proof), false);
  } finally {
    cleanup(dirs);
  }
});

test("authorize-critical fails closed before setup and prepares nothing when key material is absent (fixtureDirs variant)", () => {
  const dirs = fixtureDirs();
  try {
    writeFileSync(join(dirs.repoRoot, "plan.md"), "plan bytes\n");
    writeFileSync(join(dirs.repoRoot, "spec.md"), "spec bytes\n");
    assert.throws(
      () => runHumanApproval(["authorize-critical", ...criticalRequestArgs(dirs)], {}),
      /run setup before authorize-critical/u,
    );
    assert.equal(existsSync(criticalArtifacts(dirs).request), false, "no request may be written before key material is confirmed present");
  } finally {
    cleanup(dirs);
  }
});

test("authorize-critical requires a feature id, exactly as prepare-critical does", () => {
  const dirs = criticalDirs();
  try {
    keyFixture(dirs.directory);
    assert.throws(
      () => runHumanApproval([
        "authorize-critical", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
        "--plan", PLAN, "--spec", SPEC, "--kind", "push",
        "--subject-sha256", subjectDigest("nova-onecmd-nofeature"), "--expires-at", futureExpiry(),
      ], { observeCandidate: () => ({ ...CANDIDATE }), readConfirmation: () => "approve" }),
      /critical approval requires a feature id/u,
    );
  } finally {
    cleanup(dirs);
  }
});

test("authorize-critical requires a feature id, exactly as prepare-critical does (fixtureDirs variant)", () => {
  const dirs = fixtureDirs();
  try {
    keyFixture(dirs.directory);
    assert.throws(
      () => runHumanApproval([
        "authorize-critical", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
        "--plan", "plan.md", "--spec", "spec.md",
        "--kind", "push", "--subject-sha256", "a".repeat(64), "--expires-at", FAR_FUTURE,
      ], {}),
      /critical approval requires a feature id/u,
    );
  } finally {
    cleanup(dirs);
  }
});

test("the agent-facing approval gate cannot invoke authorize-critical: signing stays on the human terminal", () => {
  const dirs = criticalDirs();
  try {
    keyFixture(dirs.directory);
    assert.throws(
      () => runApprovalGate(criticalArgv("authorize-critical", dirs, { subjectSha256: subjectDigest("nova-onecmd-gate"), expiresAt: futureExpiry() }), {}),
      /Usage: po-approval-gate\.mjs/u,
    );
    assert.equal(existsSync(criticalArtifacts(dirs).proof), false);
  } finally {
    cleanup(dirs);
  }
});

test("prepare-critical names the offending field instead of only saying the request is invalid", () => {
  const dirs = criticalDirs();
  try {
    const base = { subjectSha256: subjectDigest("nova-onecmd-fieldnames"), expiresAt: futureExpiry() };
    const dependencies = { observeCandidate: () => ({ ...CANDIDATE }) };

    // GF-080 Gap B: parsable ISO-8601 that is not already the exact `toISOString()` round
    // trip is normalized, not rejected (see the dedicated Gap B test below) -- the
    // remaining field-naming coverage here uses inputs that stay genuinely invalid either
    // way.
    assert.throws(
      () => runApprovalGate(criticalArgv("prepare-critical", dirs, { ...base, subjectSha256: "0xdeadbeef" }), dependencies),
      /critical approval request is invalid: --subject-sha256/u,
    );
    assert.throws(
      () => runApprovalGate([
        "prepare-critical", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
        "--feature-id", FEATURE_ID, "--spec", SPEC, "--kind", "push",
        "--subject-sha256", base.subjectSha256, "--expires-at", base.expiresAt,
      ], dependencies),
      /critical approval request is invalid: --plan/u,
    );
    assert.throws(
      () => runApprovalGate([
        "prepare-critical", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
        "--feature-id", FEATURE_ID, "--plan", PLAN, "--kind", "push",
        "--subject-sha256", base.subjectSha256, "--expires-at", base.expiresAt,
      ], dependencies),
      /critical approval request is invalid: --spec/u,
    );
    assert.throws(
      () => runApprovalGate([
        "prepare-critical", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
        "--feature-id", FEATURE_ID, "--plan", PLAN, "--spec", SPEC, "--kind", "push",
        "--subject-sha256", base.subjectSha256,
      ], dependencies),
      /critical approval request is invalid: --expires-at is required/u,
    );
  } finally {
    cleanup(dirs);
  }
});

test("GF-080 Gap B: --expires-at accepts any parseable ISO-8601 timestamp and normalizes it to the exact Date#toISOString() form used everywhere downstream", () => {
  const dirs = criticalDirs();
  const canonicalDirs = criticalDirs();
  try {
    keyFixture(dirs.directory);
    keyFixture(canonicalDirs.directory);
    const subjectSha256 = subjectDigest("gap-b-normalize-subject");
    // The exact input that cost a real PO round trip: valid ISO-8601, just without
    // explicit milliseconds -- previously rejected outright even though Date.parse
    // accepts it fine.
    const nonCanonical = "2026-08-10T03:00:00Z";
    const canonical = new Date(Date.parse(nonCanonical)).toISOString();
    assert.equal(canonical, "2026-08-10T03:00:00.000Z");
    const dependencies = { observeCandidate: () => ({ ...CANDIDATE }) };

    const viaNonCanonical = runApprovalGate(criticalArgv("prepare-critical", dirs, { subjectSha256, expiresAt: nonCanonical }), dependencies);
    assert.equal(viaNonCanonical.code, "PO-HUMAN-CRITICAL-REQUEST-READY");
    assert.equal(viaNonCanonical.action.expiresAt, canonical, "a non-canonical but valid timestamp must be normalized, never rejected");

    const stored = JSON.parse(readFileSync(criticalArtifacts(dirs).request, "utf8"));
    assert.equal(stored.action.expiresAt, canonical, "the stored request must carry the normalized value, not the human's original spelling");

    // Normalization happens before the digest is computed, not after: an already-canonical
    // input of the identical instant must produce the byte-identical digest.
    const viaCanonical = runApprovalGate(criticalArgv("prepare-critical", canonicalDirs, { subjectSha256, expiresAt: canonical }), dependencies);
    assert.equal(viaNonCanonical.intentSha256, viaCanonical.intentSha256, "a non-canonical and an already-canonical spelling of the same instant must bind to the identical digest");
  } finally {
    cleanup(dirs);
    cleanup(canonicalDirs);
  }
});

test("the two-invocation prepare-critical + approve-critical flow is unchanged and still yields a verifiable proof", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = criticalDirs();
  try {
    const { authority } = keyFixture(dirs.directory);
    const expiresAt = futureExpiry();
    const subjectSha256 = subjectDigest("nova-onecmd-two-step");
    const action = { kind: "push", subjectSha256, expiresAt };
    const dependencies = { observeCandidate: () => ({ ...CANDIDATE }), readConfirmation: () => "approve" };

    const prepared = runApprovalGate(criticalArgv("prepare-critical", dirs, { subjectSha256, expiresAt }), dependencies);
    assert.equal(prepared.code, "PO-HUMAN-CRITICAL-REQUEST-READY");
    assert.deepEqual(prepared.candidate, { ...CANDIDATE });
    assert.deepEqual(prepared.action, action);

    const approved = runHumanApproval(["approve-critical", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--kind", "push"], dependencies);
    assert.equal(approved.code, "PO-HUMAN-PROOF-READY");
    assert.equal(approved.intentSha256, prepared.intentSha256);

    const paths = criticalArtifacts(dirs);
    const request = JSON.parse(readFileSync(paths.request, "utf8"));
    const proof = JSON.parse(readFileSync(paths.proof, "utf8"));
    assert.equal(verifyCriticalActionApprovalRequest({ request, trustPolicy: authority, proof, expectedCandidate: { ...CANDIDATE }, expectedAction: action }).verified, true);
    assert.equal(existsSync(paths.intent), false);
    assert.equal(existsSync(paths.signature), false);

    // NVA-CLI-FEEDBACK-1: both halves of the two-invocation flow state the
    // paths they each just wrote.
    assert.deepEqual(prepared.paths, { request: paths.request });
    assert.deepEqual(approved.paths, { proof: paths.proof, signer: paths.signer });
  } finally {
    cleanup(dirs);
  }
});

/* ------------------------------------------------------------------ *
 * CEREMONY-1: sign-intent tells the human what they are approving.
 *
 * The digest stays the only thing the signature covers. What changes is that the
 * command resolves the RECORDED request behind that digest and states its reason,
 * scope and expiry -- and, when it cannot resolve one, says exactly that instead of
 * inventing a description (ADR-0061 Decision 4).
 * ------------------------------------------------------------------ */

const WINDOW_REASON = "fix the release-preflight base-commit peel inside the live plugin tree";

/** A real git repository plus a synthetic live plugin root, the two things a GMW request binds. */
function windowFixture() {
  const repoRoot = fixtureTemp("po-gmw-repo-");
  fixtureGit(repoRoot, ["init", "-q"]);
  writeFileSync(join(repoRoot, "README.md"), "# fixture\n");
  fixtureGit(repoRoot, ["add", "-A"]);
  fixtureGit(repoRoot, ["commit", "-q", "--no-verify", "-m", "init"]);
  const plugin = fixtureTemp("po-gmw-plugin-");
  mkdirSync(join(plugin, "hooks"), { recursive: true });
  writeFileSync(join(plugin, "hooks", "guard-example.mjs"), "// example\n");
  return { repoRoot, directory: fixtureTemp("po-gmw-external-"), plugin };
}

function cleanupWindow(dirs) {
  cleanup(dirs);
  rmSync(dirs.plugin, { recursive: true, force: true });
}

function prepareWindow(dirs, { scopeRuleIds = ["GS-6", "TP-1"], reason = WINDOW_REASON, ttlSeconds = 900 } = {}) {
  return gmw.prepareGuardMaintenanceWindowRequest({
    rootDir: dirs.repoRoot,
    scopeRuleIds,
    ttlSeconds,
    reason,
    featureId: "sprint-nova-epic",
    planSha256: "a".repeat(64),
    specSha256: "b".repeat(64),
    policyRevision: "gmw-test-v1",
    livePluginRoot: dirs.plugin,
    authorshipMode: "goldfish-dispatch",
  });
}

/**
 * NVA-SIGENTRY-1: `sign-intent` resolving an HGO signature-mode selection, the second
 * half of the closed blind-signature gap (backlog/items/2026-08-08-the-signing-
 * ceremony-is-designed-for-the-verifier-not-the-signer.md finding 7).
 *
 * PLUGIN_ROOT here must be THIS checkout's own real `plugins/pipeline-core` directory
 * (never a synthetic fixture directory the way `windowFixture()`'s `plugin` root is for
 * GMW) -- `sign-intent`'s production code resolves its own `PLUGIN_ROOT` from
 * `import.meta.url` the same way `guard-human-override.mjs` does, so a fixture-recorded
 * HGO request must use the identical real plugin identity for pluginIdentity() to match
 * when `sign-intent` itself later re-plans the same request.
 */
const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const HGO_SIGNATURE_INTENT_PLAN_SHA256 = createHash("sha256").update("pipeline.human-guard-override-signature-plan.v1").digest("hex");
const HGO_SIGNATURE_INTENT_SPEC_SHA256 = createHash("sha256").update("pipeline.human-guard-override-signature-spec.v1").digest("hex");

/** A real git repository committing signature mode, the topology an HGO request binds. */
function hgoFixtureDirs() {
  const repoRoot = fixtureTemp("po-hgo-repo-");
  fixtureGit(repoRoot, ["init", "-q"]);
  writeFileSync(join(repoRoot, "README.md"), "# fixture\n");
  writeFileSync(join(repoRoot, "pipeline.user.yaml"), 'schema: "pipeline.user.v3"\ngates:\n  push_approval: "signature"\n');
  fixtureGit(repoRoot, ["add", "-A"]);
  fixtureGit(repoRoot, ["commit", "-q", "--no-verify", "-m", "init"]);
  return { repoRoot, directory: fixtureTemp("po-hgo-external-") };
}

/** denial -> plan -> prepare-authorization (fixed HGO_SIGNATURE_REASON) -> the independently-reconstructed intent digest sign-intent must resolve, mirroring lib/human-guard-override.test.mjs's prepareSignedArming() shape without calling into any of this module's own new exports. */
function armHgoRequest(repoRoot, toolInput) {
  const denials = [{ guard: "guard-devplan.mjs", reason: "GUARD-DEVPLAN-NOT-READY" }];
  const recorded = recordHumanGuardDenial({ rootDir: repoRoot, pluginRoot: PLUGIN_ROOT, toolName: "Write", toolInput, denials });
  assert.equal(recorded.status, "planned", `HGO fixture denial not plannable: ${JSON.stringify(recorded)}`);
  const scriptPath = join(PLUGIN_ROOT, "scripts", "guard-human-override.mjs");
  const plan = planHumanGuardOverride({ rootDir: repoRoot, pluginRoot: PLUGIN_ROOT, requestSha256: recorded.requestSha256, scriptPath });
  const prepared = prepareHumanGuardOverrideAuthorization({
    rootDir: repoRoot, pluginRoot: PLUGIN_ROOT, requestSha256: recorded.requestSha256, planSha256: plan.planSha256, reason: HGO_SIGNATURE_REASON, scriptPath,
  });
  const intent = createPoApprovalIntent({
    kind: "guard-override",
    featureId: "human-guard-override",
    planSha256: HGO_SIGNATURE_INTENT_PLAN_SHA256,
    specSha256: HGO_SIGNATURE_INTENT_SPEC_SHA256,
    candidate: { commit: plan.repository.head, tree: plan.repository.tree },
    policyRevision: "human-guard-override-signature-v1",
    subjectSha256: prepared.selectionSha256,
    decision: "authorize",
  });
  // ALF-B7-AC256 (QG-04, E22): classified as a FIXTURE GAP, not a product defect. The product change is the
  // digest-keyed describer: sign-intent reads a private disclosure index (<intentSha256>.disclosure.json) that
  // only prepareHumanGuardOverrideForSignature publishes, and performs no store scan. This helper rebuilt the
  // intent independently and never published one, so the prompt lacked the eligible paths. Publish it through the
  // same product step the operator runs and require it to key the independently rebuilt digest.
  const signing = prepareHumanGuardOverrideForSignature({
    rootDir: repoRoot, pluginRoot: PLUGIN_ROOT, requestSha256: recorded.requestSha256, scriptPath,
    humanApprovalScriptPath: join(PLUGIN_ROOT, "scripts", "po-human-approval.mjs"),
  });
  assert.equal(signing.intentSha256, intent.sha256, "the published index must key the independently rebuilt intent digest");
  return { requestSha256: recorded.requestSha256, planSha256: plan.planSha256, intent };
}

test("NVA-SIGENTRY-1: sign-intent resolves an HGO signature-mode intent digest and shows its eligible paths, denying rationale and expiry", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = hgoFixtureDirs();
  try {
    keyFixture(dirs.directory);
    const armed = armHgoRequest(dirs.repoRoot, { file_path: "notes.md", content: "hgo sign-intent\n" });
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const prompts = [];
    const result = runHumanApproval(
      ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", armed.intent.sha256],
      disclosureChannel({ readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; } }),
    );
    assert.equal(result.ok, true);
    assert.equal(result.intentSha256, armed.intent.sha256);
    assert.equal(prompts.length, 1, "still exactly one human confirmation (ADR-0061 Decision 1)");
    const [prompt] = prompts;
    assert.ok(prompt.includes(armed.intent.sha256), "the digest being signed must still be named");
    assert.ok(prompt.includes("notes.md"), "the eligible path must be shown");
    assert.ok(prompt.includes("GUARD-DEVPLAN-NOT-READY"), "the denying guard's rationale must be shown");
    assert.match(prompt, /expires at/iu, "the recorded expiry must be shown");
    assert.doesNotMatch(prompt, /no recorded request/iu, "must not fall into the cannot-describe fallback");

    const proof = JSON.parse(readFileSync(result.paths.proof, "utf8"));
    assert.equal(proof.intentSha256, armed.intent.sha256, "the signature still covers the digest, nothing the summary said");
  } finally {
    cleanup(dirs);
  }
});

// C30J-J28 (AC-112 closest accepted criterion): the digest-only route (no request file) runs to its confirmation prompt on a fixture plan and
// prints the plain-language card from the structured facts of the indexed plan, above the unchanged evidence lines.
const J28_EN_LABELS = ["WHAT YOU ARE SIGNING:", "WHY YOU ARE ASKED NOW:", "WHAT THIS ALLOWS, AND UNTIL WHEN:", "WHAT THIS DOES NOT ALLOW:", "IF YOU DECLINE:", "HOW TO READ THE LINES BELOW:"];
test("C30J-J28: sign-intent --intent-sha256 on a guard-override digest prints the card from the indexed plan's facts above the unchanged evidence lines", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = hgoFixtureDirs();
  try {
    keyFixture(dirs.directory);
    const armed = armHgoRequest(dirs.repoRoot, { file_path: "notes.md", content: "hgo digest-only card\n" });
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const prompts = [];
    const result = runHumanApproval(
      ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", armed.intent.sha256],
      disclosureChannel({ readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; } }),
    );
    assert.equal(result.ok, true);
    assert.equal(prompts.length, 1, "still exactly one human confirmation");
    const [prompt] = prompts;
    let at = -1;
    for (const label of J28_EN_LABELS) { const found = prompt.indexOf(label); assert.ok(found > at, `card label ${label} missing or out of order`); at = found; }
    assert.ok(prompt.includes('tool "Write"'), "the tool name comes from the indexed plan");
    assert.match(prompt, /command class "[^"\n]+"/u);
    assert.match(prompt, /\b1 eligible path is listed below/u, "the eligible-path count comes from the indexed plan");
    assert.match(prompt, /\(stored as \d{4}-\d{2}-\d{2}T[\d:.]+Z\)/u, "the signed expiry is stated");
    assert.ok(prompt.includes("authorize-by-signature"));
    // The evidence lines follow the end line exactly as before: digest first, then the display lines of the describer.
    const promptLines = prompt.split("\n");
    const endAt = promptLines.findIndex((entry) => entry.trim() === "-----");
    assert.ok(endAt > 0, "the card ends with its end line");
    const evidenceLines = promptLines.slice(endAt + 1).map((entry) => entry.trim()).filter((entry) => entry !== "");
    assert.equal(evidenceLines[0], `intent sha256: ${armed.intent.sha256}`, "the digest is the first evidence line, exactly as without the card");
    assert.ok(evidenceLines.some((entry) => entry.startsWith("eligible paths this override would admit: notes.md")));
    assert.ok(evidenceLines.some((entry) => entry.includes("GUARD-DEVPLAN-NOT-READY")));    // The card carries no raw path and no rationale: those stay in the evidence lines only.
    assert.equal(prompt.slice(0, prompt.indexOf(`intent sha256: ${armed.intent.sha256}`)).includes("notes.md"), false);
    const proof = JSON.parse(readFileSync(result.paths.proof, "utf8"));
    assert.equal(proof.intentSha256, armed.intent.sha256, "the signature still covers the digest only");
  } finally {
    cleanup(dirs);
  }
});

test("C30K-K21: on the digest-only route the confirmation prompt's decline sentence says no request file exists", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = hgoFixtureDirs();
  try {
    keyFixture(dirs.directory);
    const armed = armHgoRequest(dirs.repoRoot, { file_path: "notes.md", content: "hgo digest-only decline\n" });
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const prompts = [];
    const result = runHumanApproval(
      ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", armed.intent.sha256],
      disclosureChannel({ readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; } }),
    );
    assert.equal(result.ok, true);
    const decline = prompts[0].split("\n").map((entry) => entry.trim()).find((entry) => entry.startsWith("IF YOU DECLINE:"));
    assert.ok(decline !== undefined, "the card has its decline part");
    assert.match(decline, /Nothing is signed and no proof is written/u);
    assert.match(decline, /no request file exists on this route/iu);
    assert.doesNotMatch(decline, /stays in scratch/u);
    assert.equal(JSON.parse(readFileSync(result.paths.proof, "utf8")).intentSha256, armed.intent.sha256, "the proof still covers the digest only");
  } finally {
    cleanup(dirs);
  }
});

test("C30J-J28: the digest-only route prints no guard-override card for an unresolved digest or a maintenance-window digest", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = hgoFixtureDirs();
  try {
    keyFixture(dirs.directory);
    armHgoRequest(dirs.repoRoot, { file_path: "notes.md", content: "hgo present but unrelated\n" });
    const unrelated = createHash("sha256").update("neither gmw nor hgo resolves this either").digest("hex");
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const prompts = [];
    runHumanApproval(
      ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", unrelated],
      disclosureChannel({ readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; } }),
    );
    for (const label of J28_EN_LABELS) assert.equal(prompts[0].includes(label), false, `no card for an unresolved digest: ${label}`);
    assert.match(prompts[0], /no recorded request/iu);
  } finally {
    cleanup(dirs);
  }
  const windowDirs = windowFixture();
  try {
    keyFixture(windowDirs.directory);
    const prepared = prepareWindow(windowDirs);
    anchorFixtureKey(windowDirs.repoRoot, windowDirs.directory);
    const prompts = [];
    runHumanApproval(
      ["sign-intent", "--repo-root", windowDirs.repoRoot, "--directory", windowDirs.directory, "--intent-sha256", prepared.intent.sha256],
      disclosureChannel({ readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; } }),
    );
    for (const label of J28_EN_LABELS) assert.equal(prompts[0].includes(label), false, `a maintenance-window digest is not a guard override: ${label}`);
    assert.ok(prompts[0].includes(WINDOW_REASON), "its own evidence lines are unchanged");
  } finally {
    cleanupWindow(windowDirs);
  }
});

test("NVA-SIGENTRY-1: a digest resolving to neither a GMW request nor an HGO request still falls into the honest fallback, unchanged", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = hgoFixtureDirs();
  try {
    keyFixture(dirs.directory);
    // A real, resolvable HGO request IS stored -- proving the new resolver is additive
    // (it enumerates a non-empty store) rather than the GMW-only-fallback case already
    // covered elsewhere, where nothing is stored at all.
    armHgoRequest(dirs.repoRoot, { file_path: "notes.md", content: "hgo present but unrelated\n" });
    const unrelated = createHash("sha256").update("neither gmw nor hgo resolves this").digest("hex");
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const prompts = [];
    runHumanApproval(
      ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", unrelated],
      disclosureChannel({ readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; } }),
    );
    const [prompt] = prompts;
    assert.ok(prompt.includes(unrelated), "the digest is still named");
    assert.match(prompt, /no recorded request/iu, "the absence of a record must be stated explicitly");
    assert.equal(prompt.includes("notes.md"), false, "the unrelated stored HGO request's path must never be shown");
    assert.match(prompt, /guard-lift\/guard-override/u, "the generic consequence class stays stated when nothing better is known");
  } finally {
    cleanup(dirs);
  }
});

test("sign-intent states the reason, scope and expiry of the request recorded behind the digest", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = windowFixture();
  try {
    keyFixture(dirs.directory);
    const prepared = prepareWindow(dirs);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const prompts = [];
    const result = runHumanApproval(
      ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", prepared.intent.sha256],
      disclosureChannel({ readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; } }),
    );
    assert.equal(result.ok, true);
    assert.equal(result.code, "PO-HUMAN-SIGN-INTENT-READY");
    assert.equal(result.intentSha256, prepared.intent.sha256);
    assert.equal(result.signer.humanName, "Test Operator");
    assert.equal(prompts.length, 1, "still exactly one human confirmation (ADR-0061 Decision 1)");
    const [prompt] = prompts;
    assert.ok(prompt.includes(prepared.intent.sha256), "the digest being signed must still be named");
    assert.ok(prompt.includes(WINDOW_REASON), "the recorded reason must be shown");
    assert.ok(prompt.includes("GS-6") && prompt.includes("TP-1"), "the recorded scope must be shown");
    assert.ok(prompt.includes(new Date(prepared.subject.expiresAtMs).toISOString()), "the recorded expiry must be shown");
    assert.ok(prompt.includes("guard-lift"), "the recorded action kind must be shown");
    // TR-S1-T4 (Ruling 83): the typed-token instruction line is not part of the stdout disclosure, so its assertion is gone.

    const proof = JSON.parse(readFileSync(result.paths.proof, "utf8"));
    assert.equal(proof.intentSha256, prepared.intent.sha256, "the signature still covers the digest, nothing the summary said");
  } finally {
    cleanupWindow(dirs);
  }
});

test("sign-intent says so plainly when no record resolves for the digest, and invents nothing", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = windowFixture();
  try {
    keyFixture(dirs.directory);
    prepareWindow(dirs);
    const unrelated = createHash("sha256").update("some other intent entirely").digest("hex");
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const prompts = [];
    runHumanApproval(
      ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", unrelated],
      disclosureChannel({ readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; } }),
    );
    const [prompt] = prompts;
    assert.ok(prompt.includes(unrelated), "the digest is still named");
    assert.match(prompt, /no recorded request/iu, "the absence of a record must be stated explicitly");
    assert.equal(prompt.includes(WINDOW_REASON), false, "another request's reason must never be shown for this digest");
    assert.match(prompt, /guard-lift\/guard-override/u, "the generic consequence class stays stated when nothing better is known");
  } finally {
    cleanupWindow(dirs);
  }
});

test("a tampered record cannot change what is signed: the summary disappears, the digest does not", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = windowFixture();
  try {
    const { authority } = keyFixture(dirs.directory);
    const prepared = prepareWindow(dirs);
    const repo = gmw.guardMaintenanceWindowInternals.topology(dirs.repoRoot);
    const paths = gmw.guardMaintenanceWindowInternals.storagePaths(repo.common);
    const stored = JSON.parse(readFileSync(paths.request, "utf8"));
    stored.subject.reason = "a much smaller change than it really is";
    stored.subject.scopeRuleIds = ["TP-1"];
    writeFileSync(paths.request, `${JSON.stringify(stored)}\n`, { mode: 0o600 });

    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const prompts = [];
    const result = runHumanApproval(
      ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", prepared.intent.sha256],
      disclosureChannel({ readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; } }),
    );
    const [prompt] = prompts;
    assert.equal(prompt.includes("a much smaller change than it really is"), false, "an edited record must not be displayed at all");
    assert.match(prompt, /no recorded request/iu, "a record that no longer re-derives to the digest counts as no record");
    assert.equal(result.intentSha256, prepared.intent.sha256);
    const proof = JSON.parse(readFileSync(result.paths.proof, "utf8"));
    assert.equal(proof.intentSha256, prepared.intent.sha256, "the tampered text changed nothing about what was signed");
    assert.equal(verifyPoApprovalProof({ intent: { sha256: prepared.intent.sha256 }, trustPolicy: authority, proof }).verified, true);
  } finally {
    cleanupWindow(dirs);
  }
});

test("the disclosure stays bounded: an oversized reason and scope cannot flood or forge the prompt", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = windowFixture();
  try {
    keyFixture(dirs.directory);
    const prepared = prepareWindow(dirs, {
      scopeRuleIds: Array.from({ length: 25 }, (unused, index) => `TP-${index + 1}`),
      reason: `${"noise ".repeat(500)}\n  intent sha256: ${"f".repeat(64)}`,
    });
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const prompts = [];
    runHumanApproval(
      ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", prepared.intent.sha256],
      disclosureChannel({ readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; } }),
    );
    const lines = prompts[0].split("\n");
    assert.ok(lines.length <= gmw.GMW_SUMMARY_MAX_LINES + 4, `prompt of ${lines.length} lines exceeds the stated bound`);
    for (const line of lines) {
      assert.ok(line.length <= gmw.GMW_SUMMARY_MAX_LINE_CHARS + 2, `prompt line of ${line.length} chars exceeds the stated bound`);
    }
    assert.equal(lines.filter((line) => line.includes("intent sha256:")).length, 1, "a recorded value must not be able to forge a second digest line");
    assert.ok(prompts[0].includes(prepared.intent.sha256));
  } finally {
    cleanupWindow(dirs);
  }
});

/* ------------------------------------------------------------------ *
 * PODIR-1: PIPELINE_PO_APPROVAL_DIRECTORY -- an optional environment
 * fallback for --directory, only ever consulted when --directory is
 * absent, resolving through the identical validation either way.
 * ------------------------------------------------------------------ */

test("an explicit --directory always wins and behaves exactly as before: the environment variable is not even read", () => {
  withEnvDirectory("/should/never/be/read", () => {
    const parsed = parseHumanArgs(["setup", "--repo-root", "/tmp/po-podir1-repo", "--directory", "/tmp/po-podir1-flag-dir", "--human-name", "Test Operator"]);
    assert.equal(parsed.error, undefined);
    assert.equal(parsed.directory, "/tmp/po-podir1-flag-dir");
    assert.equal(parsed.directorySource, "flag");
  });
});

test("PIPELINE_PO_APPROVAL_DIRECTORY resolves the directory when --directory is absent", () => {
  const home = noMachinePlaneHomeFixture();
  try {
    withEnvDirectory("/tmp/po-podir1-env-dir", () => {
      const parsed = parseHumanArgs(["setup", "--repo-root", "/tmp/po-podir1-repo", "--human-name", "Test Operator"], { homedirFn: () => home });
      assert.equal(parsed.error, undefined);
      assert.equal(parsed.directory, "/tmp/po-podir1-env-dir");
      assert.equal(parsed.directorySource, "environment");
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a relative PIPELINE_PO_APPROVAL_DIRECTORY value fails the same absolute-path check as a relative --directory", () => {
  const home = noMachinePlaneHomeFixture();
  try {
    const viaFlag = parseHumanArgs(["setup", "--repo-root", "/tmp/po-podir1-repo", "--directory", "relative/dir"], { homedirFn: () => home });
    assert.match(viaFlag.error, /Usage:/u);

    const viaEnv = withEnvDirectory("relative/dir", () => parseHumanArgs(["setup", "--repo-root", "/tmp/po-podir1-repo"], { homedirFn: () => home }));
    assert.match(viaEnv.error, /Usage:/u);
    assert.match(viaEnv.error, /must be an absolute path/u);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("NVA-SIGDISCLOSE-1 Finding 8: a bad --repo-root (e.g. '.') explains the problem and how to fix it, not only the bare usage dump", () => {
  const home = noMachinePlaneHomeFixture();
  try {
    const dot = parseHumanArgs(["setup", "--repo-root", ".", "--directory", "/tmp/po-podir1-flag-dir"], { homedirFn: () => home });
    assert.match(dot.error, /Usage:/u);
    assert.match(dot.error, /repository root is required/u, "the error must explain WHAT is wrong, not only dump the usage string");
    assert.match(dot.error, /--repo-root/u, "the error must name the failing flag");
    assert.match(dot.error, /absolute path/u, "the error must state the valid way to supply it (an absolute path)");

    const missing = parseHumanArgs(["setup", "--directory", "/tmp/po-podir1-flag-dir"], { homedirFn: () => home });
    assert.match(missing.error, /repository root is required/u, "an entirely absent --repo-root gets the same explained message");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("when neither --directory nor the machine plane nor PIPELINE_PO_APPROVAL_DIRECTORY is present, the usage error names all three routes and prints no path", () => {
  const home = noMachinePlaneHomeFixture();
  try {
    withEnvDirectory(undefined, () => {
      const parsed = parseHumanArgs(["setup", "--repo-root", "/tmp/po-podir1-repo"], { homedirFn: () => home });
      assert.match(parsed.error, /Usage:/u);
      assert.match(parsed.error, /--directory/u, "the usage error must name the flag");
      assert.match(parsed.error, /machine-scoped configuration plane/u, "the usage error must name the machine plane route (AC-15)");
      assert.match(parsed.error, new RegExp(PO_APPROVAL_DIRECTORY_ENV, "u"), "the usage error must name the environment variable as the alternative");
      assert.doesNotMatch(parsed.error, /\/tmp\//u, "there is nothing resolved yet, so no path may appear in the message");
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("an unsafe directory fed through PIPELINE_PO_APPROVAL_DIRECTORY is refused exactly like the same unsafe value passed via --directory, and the refusal names its own source without printing the path", () => {
  const dirs = fixtureDirs();
  const home = noMachinePlaneHomeFixture();
  try {
    // "unsafe": a directory inside the repository, which externalDirectory()'s outside()
    // check must reject no matter which route the path arrived by -- there is no weaker
    // route for an environment-resolved value than for a flag-supplied one.
    const insideRepo = join(dirs.repoRoot, "not-outside-the-repo");
    mkdirSync(insideRepo, { recursive: true });

    const viaFlagError = thrown(() => runHumanApproval(["setup", "--repo-root", dirs.repoRoot, "--directory", insideRepo, "--human-name", "Test Operator"], { homedirFn: () => home }));
    assert.ok(viaFlagError, "an unsafe --directory must be refused");
    assert.match(viaFlagError.message, /approval directory \(from --directory\) must be outside the repository/u);

    const viaEnvError = withEnvDirectory(insideRepo, () => thrown(() => runHumanApproval(["setup", "--repo-root", dirs.repoRoot, "--human-name", "Test Operator"], { homedirFn: () => home })));
    assert.ok(viaEnvError, "the identical unsafe value must be refused when it arrives via the environment");
    assert.match(viaEnvError.message, new RegExp(`approval directory \\(from the ${PO_APPROVAL_DIRECTORY_ENV} environment variable\\) must be outside the repository`, "u"));

    // Same refusal reason either way -- the two messages differ only in which source is named.
    assert.equal(
      viaFlagError.message.replace("--directory", "SOURCE"),
      viaEnvError.message.replace(`the ${PO_APPROVAL_DIRECTORY_ENV} environment variable`, "SOURCE"),
    );
    assert.equal(viaEnvError.message.includes(insideRepo), false, "the resolved absolute path must never appear in the refusal message");
    assert.equal(viaFlagError.message.includes(insideRepo), false);
  } finally {
    cleanup(dirs);
    rmSync(home, { recursive: true, force: true });
  }
});

test("PIPELINE_PO_APPROVAL_DIRECTORY runs a full sign-intent ceremony exactly like the same value passed via --directory", { skip: REQUIRES_OPENSSL }, () => {
  // Deliberately NOT `setup`: that subcommand's real branch shells out to
  // `openssl genpkey -aes-256-cbc`, which blocks on an interactive passphrase
  // prompt with no dependency-injection seam in this suite (every other test in
  // this file provisions key material through the non-interactive `keyFixture()`
  // helper instead, and this one does the same for the same reason).
  const dirsFlag = fixtureDirs();
  const dirsEnv = fixtureDirs();
  const home = outsideRepoHomeFixture(); // R7-6-T11 (decision AC): the sign-intent probe needs a home outside every repository
  try {
    const { authority: authorityFlag } = keyFixture(dirsFlag.directory);
    anchorFixtureKey(dirsFlag.repoRoot, dirsFlag.directory);
    const { authority: authorityEnv } = keyFixture(dirsEnv.directory);
    anchorFixtureKey(dirsEnv.repoRoot, dirsEnv.directory);
    const intentSha256Flag = createHash("sha256").update("podir-1-parity-flag-fixture").digest("hex");
    const intentSha256Env = createHash("sha256").update("podir-1-parity-env-fixture").digest("hex");
    const dependencies = { readConfirmation: () => "approve", homedirFn: () => home };

    const viaFlag = runHumanApproval(["sign-intent", "--repo-root", dirsFlag.repoRoot, "--directory", dirsFlag.directory, "--intent-sha256", intentSha256Flag], dependencies);
    assert.equal(viaFlag.ok, true);
    assert.equal(viaFlag.code, "PO-HUMAN-SIGN-INTENT-READY");
    assert.equal(viaFlag.intentSha256, intentSha256Flag);

    const viaEnv = withEnvDirectory(dirsEnv.directory, () => runHumanApproval(["sign-intent", "--repo-root", dirsEnv.repoRoot, "--intent-sha256", intentSha256Env], dependencies));
    assert.equal(viaEnv.ok, true);
    assert.equal(viaEnv.code, "PO-HUMAN-SIGN-INTENT-READY");
    assert.equal(viaEnv.intentSha256, intentSha256Env);

    const proofFlag = JSON.parse(readFileSync(viaFlag.paths.proof, "utf8"));
    const proofEnv = JSON.parse(readFileSync(viaEnv.paths.proof, "utf8"));
    assert.equal(verifyPoApprovalProof({ intent: { sha256: intentSha256Flag }, trustPolicy: authorityFlag, proof: proofFlag }).verified, true);
    assert.equal(verifyPoApprovalProof({ intent: { sha256: intentSha256Env }, trustPolicy: authorityEnv, proof: proofEnv }).verified, true);
  } finally {
    cleanup(dirsFlag);
    cleanup(dirsEnv);
    rmSync(home, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ *
 * SETUP-2b: the machine-scoped configuration plane's poKeyDirectory,
 * resolved with the precedence AC-11 specifies -- flag, then plane, then
 * PIPELINE_PO_APPROVAL_DIRECTORY, then the "directory is required" error.
 * ------------------------------------------------------------------ */

// Realigned to PO decision AC (2026-10-07, specs/sprint-alfred-epic/plans/r7-6-multi-key-aa.md): the environment variable
// is the per-terminal selection of a non-default key and now wins over the machine plane; the plane resolves without it.
test("AC-11: PIPELINE_PO_APPROVAL_DIRECTORY wins over the machine plane's poKeyDirectory when --directory is absent; the plane resolves the directory only when the variable is unset", () => {
  const dirs = fixtureDirs();
  const envDirectory = fixtureTemp("po-env-wins-");
  const home = machinePlaneHomeFixture(dirs.directory);
  try {
    const argv = ["setup", "--repo-root", dirs.repoRoot, "--human-name", "Test Operator"];
    const viaEnv = withEnvDirectory(envDirectory, () => parseHumanArgs(argv, { homedirFn: () => home }));
    assert.equal(viaEnv.error, undefined);
    assert.equal(viaEnv.directory, envDirectory, "decision AC: the environment variable beats the machine plane");
    assert.equal(viaEnv.directorySource, "environment");
    const viaPlane = withEnvDirectory(undefined, () => parseHumanArgs(argv, { homedirFn: () => home }));
    assert.equal(viaPlane.error, undefined);
    assert.equal(viaPlane.directory, dirs.directory);
    assert.equal(viaPlane.directorySource, "machine-plane");
  } finally {
    cleanup(dirs);
    rmSync(envDirectory, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("AC-11/AC-13: an explicit --directory still wins over a present, valid machine plane", () => {
  const dirs = fixtureDirs();
  const otherDirectory = fixtureTemp("po-machine-plane-unused-");
  const home = machinePlaneHomeFixture(otherDirectory);
  try {
    const parsed = parseHumanArgs(
      ["setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--human-name", "Test Operator"],
      { homedirFn: () => home },
    );
    assert.equal(parsed.error, undefined);
    assert.equal(parsed.directory, dirs.directory);
    assert.equal(parsed.directorySource, "flag");
  } finally {
    cleanup(dirs);
    rmSync(otherDirectory, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

// Realigned to PO decision AC (2026-10-07): the plane is consulted only when no higher tier resolves, so an invalid plane
// fails closed there, while PIPELINE_PO_APPROVAL_DIRECTORY or --directory resolves without consulting it.
test("AC-12: an invalid machine plane fails closed, naming the plane as the cause, when no higher tier resolves; PIPELINE_PO_APPROVAL_DIRECTORY or --directory resolves without consulting it", () => {
  const home = noMachinePlaneHomeFixture();
  try {
    mkdirSync(join(home, ".agent-pipeline"), { recursive: true });
    writeFileSync(join(home, ".agent-pipeline", "machine.json"), "{ not valid json");
    const argv = ["setup", "--repo-root", "/tmp/po-podir1-repo", "--human-name", "Test Operator"];
    const parsed = withEnvDirectory(undefined, () => parseHumanArgs(argv, { homedirFn: () => home }));
    assert.match(parsed.error, /machine-scoped configuration plane is invalid/u);
    assert.match(parsed.error, /MP-MALFORMED/u);
    assert.equal(parsed.directory, undefined, "nothing resolves from an invalid plane");
    const viaEnv = withEnvDirectory("/tmp/po-podir1-env-dir", () => parseHumanArgs(argv, { homedirFn: () => home }));
    assert.equal(viaEnv.error, undefined, "decision AC: the environment variable resolves without consulting the invalid plane");
    assert.equal(viaEnv.directory, "/tmp/po-podir1-env-dir");
    assert.equal(viaEnv.directorySource, "environment");
    const viaFlag = withEnvDirectory(undefined, () => parseHumanArgs([...argv, "--directory", "/tmp/po-podir1-flag-dir"], { homedirFn: () => home }));
    assert.equal(viaFlag.error, undefined, "an explicit --directory resolves without consulting the invalid plane");
    assert.equal(viaFlag.directory, "/tmp/po-podir1-flag-dir");
    assert.equal(viaFlag.directorySource, "flag");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("AC-12: an unreadable machine plane (a directory at the leaf) is also reported as invalid, not silently absent", () => {
  const home = noMachinePlaneHomeFixture();
  try {
    mkdirSync(join(home, ".agent-pipeline", "machine.json"), { recursive: true });
    const parsed = parseHumanArgs(["setup", "--repo-root", "/tmp/po-podir1-repo", "--human-name", "Test Operator"], { homedirFn: () => home });
    assert.match(parsed.error, /machine-scoped configuration plane is invalid/u);
    assert.match(parsed.error, /MP-UNREADABLE/u);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("AC-11: a valid machine plane with no poKeyDirectory configured (null) falls through to the environment variable, exactly like an absent plane", () => {
  const home = machinePlaneHomeFixture(null);
  try {
    const parsed = withEnvDirectory("/tmp/po-podir1-env-dir", () => parseHumanArgs(
      ["setup", "--repo-root", "/tmp/po-podir1-repo", "--human-name", "Test Operator"],
      { homedirFn: () => home },
    ));
    assert.equal(parsed.error, undefined);
    assert.equal(parsed.directory, "/tmp/po-podir1-env-dir");
    assert.equal(parsed.directorySource, "environment");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("AC-14: a plane-sourced directory runs through the identical unsafe-directory refusal as a flag- or environment-sourced one, naming the plane as its source and never printing the path", () => {
  const dirs = fixtureDirs();
  const insideRepo = join(dirs.repoRoot, "not-outside-the-repo");
  mkdirSync(insideRepo, { recursive: true });
  const home = machinePlaneHomeFixture(insideRepo);
  try {
    const viaPlaneError = thrown(() => runHumanApproval(["setup", "--repo-root", dirs.repoRoot, "--human-name", "Test Operator"], { homedirFn: () => home }));
    assert.ok(viaPlaneError, "an unsafe plane-sourced directory must be refused");
    assert.match(viaPlaneError.message, /approval directory \(from the machine-scoped configuration plane \(poKeyDirectory\)\) must be outside the repository/u);
    assert.equal(viaPlaneError.message.includes(insideRepo), false, "the resolved absolute path must never appear in the refusal message");
  } finally {
    cleanup(dirs);
    rmSync(home, { recursive: true, force: true });
  }
});

test("AC-11/AC-14: a full sign-intent ceremony resolved entirely from the machine plane's poKeyDirectory behaves exactly like the same directory passed via --directory", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = fixtureDirs();
  const home = outsideRepoHomeFixture(dirs.directory); // R7-6-T11 (decision AC): plane written in a home outside every repository, as the probe requires
  try {
    const { authority } = keyFixture(dirs.directory);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const intentSha256 = createHash("sha256").update("setup-2b-plane-parity-fixture").digest("hex");
    const result = withEnvDirectory(undefined, () => runHumanApproval(
      ["sign-intent", "--repo-root", dirs.repoRoot, "--intent-sha256", intentSha256],
      { readConfirmation: () => "approve", homedirFn: () => home },
    ));
    assert.equal(result.ok, true);
    assert.equal(result.code, "PO-HUMAN-SIGN-INTENT-READY");
    const proof = JSON.parse(readFileSync(result.paths.proof, "utf8"));
    assert.equal(verifyPoApprovalProof({ intent: { sha256: intentSha256 }, trustPolicy: authority, proof }).verified, true);
  } finally {
    cleanup(dirs);
    rmSync(home, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ *
 * NVA-V1-KEYDIRPTR (backlog: 2026-08-28-a-dead-key-directory-pointer-is-
 * permanent-and-silent.md): `persistExplicitDirectoryIntoMachinePlane`'s own
 * first-write-wins predicate, exercised directly. This function has no
 * wired CLI call site today -- PO-KEYDIR-01(A) below moved `setup`'s
 * auto-persist to the repo-scoped store instead -- but its logic is still
 * what governs the machine plane's `poKeyDirectory` field, which
 * `detectExistingLocalTrustAnchor()` (project-onboarding-v3.mjs) reads.
 * ------------------------------------------------------------------ */

test("NVA-V1-KEYDIRPTR: a recorded poKeyDirectory that no longer exists on disk IS replaced by a later call", () => {
  const home = machinePlaneHomeFixture(null);
  const dead = fixtureTemp("po-human-approval-dead-keydir-");
  const alive = fixtureTemp("po-human-approval-alive-keydir-");
  try {
    // Seed the plane with a directory, then remove it from disk -- exactly
    // the dangling-pointer shape measured live on the development machine
    // (scratch/probe-machine-plane.mjs).
    writeMachinePlane({
      schema: MACHINE_PLANE_SCHEMA, poKeyDirectory: dead, pushApprovalDefault: "signature",
      routing: null, language: null, session: null, usage: null, updatedAt: new Date().toISOString(),
    }, { homedirFn: () => home });
    rmSync(dead, { recursive: true, force: true });

    persistExplicitDirectoryIntoMachinePlane({ directorySource: "flag" }, alive, { homedirFn: () => home });

    const after = readMachinePlane({ homedirFn: () => home });
    assert.equal(after.status, "valid");
    assert.equal(after.plane.poKeyDirectory, alive, "a dangling pointer must be replaced by a later recordPoKeyDirectory call");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(alive, { recursive: true, force: true });
  }
});

test("NVA-V1-KEYDIRPTR: a recorded poKeyDirectory that DOES exist on disk is never replaced -- the property this change must not break", () => {
  const existing = fixtureTemp("po-human-approval-existing-keydir-");
  const home = machinePlaneHomeFixture(existing);
  const other = fixtureTemp("po-human-approval-other-keydir-");
  try {
    persistExplicitDirectoryIntoMachinePlane({ directorySource: "flag" }, other, { homedirFn: () => home });

    const after = readMachinePlane({ homedirFn: () => home });
    assert.equal(after.status, "valid");
    assert.equal(after.plane.poKeyDirectory, existing, "a directory that still exists must never be silently overwritten by a later call");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(existing, { recursive: true, force: true });
    rmSync(other, { recursive: true, force: true });
  }
});

test("2026-08-30-po-human-approval-setup-silently-swallows-writemachineplane-error: a writeMachinePlane() failure produces a visible warning and still does not throw", () => {
  const home = machinePlaneHomeFixture(null);
  const alive = fixtureTemp("po-human-approval-warn-keydir-");
  try {
    let warned = null;
    const dependencies = {
      homedirFn: () => home,
      writeMachinePlaneFn: () => { throw new Error("simulated disk-full write failure"); },
      stderrWriteFn: (text) => { warned = text; },
    };
    // Must not throw -- the best-effort "never fails setup itself" contract is unchanged.
    persistExplicitDirectoryIntoMachinePlane({ directorySource: "flag" }, alive, dependencies);
    assert.ok(warned, "a writeMachinePlane() failure must produce a visible warning instead of being swallowed silently");
    assert.match(warned, /PO-HUMAN-APPROVAL-WARN/u);
    assert.match(warned, /simulated disk-full write failure/u, "the warning must name what failed and why");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(alive, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ *
 * PO-KEYDIR-01(A), 2026-08-11 PO decision (backlog/items/2026-08-10-po-key-
 * directory-default-should-be-repo-scoped-not-machine-wide.md): `setup`'s
 * auto-persist call now targets a NEW repo-scoped store instead of the
 * machine plane (superseding GF-080 Gap A's original tests below, which
 * asserted the OLD machine-plane write target this task deliberately
 * changes). `dependencies.gitCommonDirFn` supplies a distinct fake
 * git-common-dir per fixture repository, exactly like the production seam
 * `resolveGitCommonDir` (po-human-approval.mjs) exposes -- these fixture
 * repositories are plain tmpdirs, not real Git checkouts.
 * ------------------------------------------------------------------ */

/** A fresh, writable fake git-common-dir fixture (stands in for `.git` for the
 * repo-scoped store's own location, `<gitCommonDir>/agent-pipeline/
 * po-key-directory.json`). Never a real `.git`: injected only via
 * `dependencies.gitCommonDirFn`, which the production code never routes
 * through real `git`. */
function repoScopeCommonDirFixture() {
  return fixtureTemp("po-human-approval-repo-scope-common-");
}

function repoScopeStorePath(gitCommonDir) {
  return join(gitCommonDir, "agent-pipeline", "po-key-directory.json");
}

/** R7-6-T3 (D1): writes the legacy per-repository private-state value directly (the exact
 * on-disk shape readRepoKeyDirectory accepts), so a case about resolution ORDER does not depend
 * on whether setup still writes that store. */
function legacyRepoStoreFixture(gitCommonDir, poKeyDirectory) {
  mkdirSync(dirname(repoScopeStorePath(gitCommonDir)), { recursive: true });
  writeFileSync(repoScopeStorePath(gitCommonDir), JSON.stringify({
    schema: "pipeline.po-key-directory.v1", poKeyDirectory, updatedAt: new Date().toISOString(),
  }, null, 2) + "\n");
}

/** R7-6-T11 (decision AC): a fixture home OUTSIDE every repository -- the sign-intent probe takes its working
 * directory from the home and refuses one inside a repository, which is where the scratch/ homes above live.
 * With `poKeyDirectory` the machine plane is written there through the library's own writer. */
function outsideRepoHomeFixture(poKeyDirectory) {
  const home = outsideRepositoryTemp("po-human-approval-outside-home-");
  if (poKeyDirectory !== undefined) {
    writeMachinePlane({
      schema: MACHINE_PLANE_SCHEMA, poKeyDirectory, pushApprovalDefault: "chat",
      routing: null, language: null, session: null, usage: null, updatedAt: new Date().toISOString(),
    }, { homedirFn: () => home });
  }
  return home;
}

/** Sorted, forward-slash listing of everything under `root`, for "nothing was written here" pins. */
function treeListing(root) {
  return readdirSync(root, { recursive: true }).map((entry) => String(entry).replaceAll("\\", "/")).sort();
}

/**
 * ALF-B5-AC256 (QG-04): the repository snapshots of the four setup cases below (PO-KEYDIR-01(A) x3, R7-6k) say
 * "setup writes nothing into the repository". Since the ceremony wrapper runs every setup/sign-intent under an
 * owned ceremony, the fixture repository's .git carries the wrapper's own private state
 * (.git/agent-pipeline/chat-gate-ceremonies/* and .git/agent-pipeline/session-authority/*), which is written
 * for ANY ceremony and is not a key-directory store. Exactly those two subtrees (with their root entries) and
 * the bare .git/agent-pipeline container are removed from the repository snapshot; every other entry, including
 * any other child of .git/agent-pipeline (a key-directory store would be one), still has to be unchanged.
 * Only the repository-root snapshots use this; the git-common-dir, home and key-directory listings still use
 * the unfiltered treeListing.
 */
// C30I-S6: the ceremony also records its owner process beside its records (.git/agent-pipeline/chat-gate-ceremony-owners), the same kind of wrapper-owned private state.
const CEREMONY_OWNED_PRIVATE_STATE = Object.freeze([".git/agent-pipeline/chat-gate-ceremonies", ".git/agent-pipeline/chat-gate-ceremony-owners", ".git/agent-pipeline/session-authority"]);
function repositoryTreeListing(root) {
  return treeListing(root).filter((entry) => entry !== ".git/agent-pipeline"
    && !CEREMONY_OWNED_PRIVATE_STATE.some((owned) => entry === owned || entry.startsWith(owned + "/")));
}

// R7-6-T11 (decision AC, r7-6-multi-key-aa.md): setup now writes the MACHINE-WIDE default; the legacy per-repository store is read-only.
test("PO-KEYDIR-01(A): setup with an explicit --directory persists it into the MACHINE PLANE (decision AC), never the legacy REPO-SCOPED store or the repository; a later command resolves it without repeating --directory in the SAME repo and, the plane being machine-wide, in a DIFFERENT repo too", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = fixtureDirs();
  const home = outsideRepoHomeFixture();
  const otherRepo = initFixtureGitRepository(fixtureTemp("po-gapA-other-repo-"));
  const commonA = repoScopeCommonDirFixture();
  const commonOther = repoScopeCommonDirFixture();
  try {
    keyFixture(dirs.directory);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    const repoRootA = resolve(dirs.repoRoot);
    const gitCommonDirFn = (repository) => (repository === repoRootA ? commonA : commonOther);
    const repoBefore = repositoryTreeListing(dirs.repoRoot);
    const setupResult = withEnvDirectory(undefined, () => runHumanApproval(
      ["setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory],
      { homedirFn: () => home, gitCommonDirFn },
    ));
    assert.equal(setupResult.ok, true);

    // The machine plane carries it.
    const plane = readMachinePlane({ homedirFn: () => home });
    assert.equal(plane.status, "valid", "setup with an explicit --directory must write the machine plane (decision AC)");
    assert.equal(realpathSync(plane.plane.poKeyDirectory), realpathSync(dirs.directory));

    // Nothing in the repository or the git-common-dir; the legacy store stays untouched.
    assert.deepEqual(repositoryTreeListing(dirs.repoRoot), repoBefore, "setup writes nothing into the repository");
    assert.deepEqual(treeListing(commonA), [], "setup writes nothing into the git-common-dir");
    assert.equal(existsSync(repoScopeStorePath(commonA)), false, "the legacy per-repository store is not written");

    // A LATER command in the SAME repo, omitting --directory, resolves it from the plane.
    const intentSha256Same = createHash("sha256").update("po-keydir-01-a-same-repo-fixture").digest("hex");
    const resultSame = withEnvDirectory(undefined, () => runHumanApproval(
      ["sign-intent", "--repo-root", dirs.repoRoot, "--intent-sha256", intentSha256Same],
      { readConfirmation: () => "approve", homedirFn: () => home, gitCommonDirFn },
    ));
    assert.equal(resultSame.ok, true);
    assert.equal(resultSame.code, "PO-HUMAN-SIGN-INTENT-READY");

    // The plane is machine-wide: the SAME resolution in a DIFFERENT repo reaches the same directory.
    const otherParsed = withEnvDirectory(undefined, () => parseHumanArgs(
      ["sign-intent", "--repo-root", otherRepo, "--intent-sha256", intentSha256Same],
      { homedirFn: () => home, gitCommonDirFn },
    ));
    assert.equal(otherParsed.error, undefined);
    assert.equal(realpathSync(otherParsed.directory), realpathSync(dirs.directory));
    assert.equal(otherParsed.directorySource, "machine-plane");
    assert.equal(existsSync(repoScopeStorePath(commonOther)), false, "another repository's legacy store is never populated either");
  } finally {
    cleanup(dirs);
    rmSync(home, { recursive: true, force: true });
    rmSync(otherRepo, { recursive: true, force: true });
    rmSync(commonA, { recursive: true, force: true });
    rmSync(commonOther, { recursive: true, force: true });
  }
});

// R7-6-T11 (decision AC): the already-populated, different value is now the MACHINE-WIDE default; the legacy store is never written.
test("PO-KEYDIR-01(A): a subsequent setup --directory <other-dir> never silently overwrites an already-populated, different MACHINE-WIDE poKeyDirectory, and never writes the legacy REPO-SCOPED store (decision AC)", () => {
  const dirs = fixtureDirs();
  const otherDirs = fixtureDirs();
  const home = outsideRepoHomeFixture();
  const common = repoScopeCommonDirFixture();
  try {
    keyFixture(dirs.directory);
    const dependencies = { homedirFn: () => home, gitCommonDirFn: () => common };
    const first = withEnvDirectory(undefined, () => runHumanApproval(
      ["setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory], dependencies));
    assert.equal(first.ok, true);
    const afterFirst = readMachinePlane({ homedirFn: () => home });
    assert.equal(afterFirst.status, "valid", "the first setup --directory writes the machine plane (decision AC)");
    assert.equal(realpathSync(afterFirst.plane.poKeyDirectory), realpathSync(dirs.directory));

    keyFixture(otherDirs.directory);
    const repositoriesBefore = [repositoryTreeListing(dirs.repoRoot), repositoryTreeListing(otherDirs.repoRoot)];
    const second = withEnvDirectory(undefined, () => runHumanApproval(
      ["setup", "--repo-root", otherDirs.repoRoot, "--directory", otherDirs.directory], dependencies));
    assert.equal(second.ok, true, "setup itself must still succeed even though the plane write is skipped");

    const stored = readMachinePlane({ homedirFn: () => home });
    assert.deepEqual(stored, afterFirst, "a different, already-set machine-wide poKeyDirectory must never be silently overwritten");
    assert.equal(realpathSync(stored.plane.poKeyDirectory), realpathSync(dirs.directory));
    assert.deepEqual(treeListing(common), [], "the legacy per-repository store is never written");
    assert.deepEqual([repositoryTreeListing(dirs.repoRoot), repositoryTreeListing(otherDirs.repoRoot)], repositoriesBefore, "nothing is written into either repository");
  } finally {
    cleanup(dirs);
    cleanup(otherDirs);
    rmSync(home, { recursive: true, force: true });
    rmSync(common, { recursive: true, force: true });
  }
});

// R7-6-T11 (decision AC): a plane-sourced directory leaves the plane alone and still writes neither the legacy store nor the repository.
test("PO-KEYDIR-01(A): a repo-scope-, plane- or environment-sourced --directory is never written back into the repo-scoped store either (nothing new to persist)", () => {
  const dirs = fixtureDirs();
  const home = machinePlaneHomeFixture(dirs.directory);
  const common = repoScopeCommonDirFixture();
  try {
    keyFixture(dirs.directory);
    const gitCommonDirFn = () => common;
    const before = readMachinePlane({ homedirFn: () => home });
    const repoBefore = repositoryTreeListing(dirs.repoRoot);
    const result = withEnvDirectory(undefined, () => runHumanApproval(["setup", "--repo-root", dirs.repoRoot], { homedirFn: () => home, gitCommonDirFn }));
    assert.equal(result.ok, true);
    const after = readMachinePlane({ homedirFn: () => home });
    assert.deepEqual(after, before, "a directory resolved FROM the plane must not trigger a redundant write back to it");
    assert.equal(existsSync(repoScopeStorePath(common)), false, "a plane-sourced directory must not be written into the repo-scoped store either");
    assert.deepEqual(treeListing(common), [], "nothing at all is written into the git-common-dir");
    assert.deepEqual(repositoryTreeListing(dirs.repoRoot), repoBefore, "nothing is written into the repository");
  } finally {
    cleanup(dirs);
    rmSync(home, { recursive: true, force: true });
    rmSync(common, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ *
 * PO-KEYDIR-01(A): precedence order, proved at each boundary. Decision AC (2026-10-07,
 * specs/sprint-alfred-epic/plans/r7-6-multi-key-aa.md): --directory >
 * PIPELINE_PO_APPROVAL_DIRECTORY > machine plane > legacy per-repository value
 * (read-only, marked legacy) > SIGN-KEY-DIRECTORY-UNSET.
 * The cases below prove the boundaries involving --directory and the legacy value; the
 * environment-above-plane boundary is the AC-11 case above, and the whole order is R7-6h.
 * ------------------------------------------------------------------ */

/* ======================================================================
 * R7-6-T11 (R7-6k; PO decision AC of 2026-10-07, specs/sprint-alfred-epic/plans/r7-6-multi-key-aa.md,
 * test list 5-7; Elephant ruling 5 in plans/0.7-execution-order.md): the writer of the machine-wide default.
 *
 *   po-human-approval.mjs set-po-key-directory --directory <absolute-dir> [--replace <current-value>]
 *
 * Writes only poKeyDirectory and updatedAt in the machine plane (creating a valid plane when absent), refuses a
 * relative path, a non-directory and a path inside a repository or .git, reports an invalid plane without
 * repairing it, and replaces a DIFFERENT existing value only when --replace names the current value exactly.
 * `setup --directory` shares the write rule: a fresh home gets the plane, a different existing default is left
 * alone and reported together with the repair command.
 *
 * Every refusal case carries a positive control in the SAME test (the identical command with a valid argument
 * succeeds), so a refusal that merely is "unknown command" cannot pass. Every home is a fresh directory under
 * the OS temporary directory, never the real home.
 * ====================================================================== */
const R7K_OTHER_FIELDS = { schema: MACHINE_PLANE_SCHEMA, pushApprovalDefault: "signature", routing: { tier: "keep" }, language: "en-test", session: { id: "keep" }, usage: { count: 1 } };

function r7kPlaneBytes(home) {
  const path = join(home, ".agent-pipeline", "machine.json");
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}
function r7kSet(home, directory, extra = []) {
  return r76Outcome(() => withEnvDirectory(undefined, () => runHumanApproval(
    ["set-po-key-directory", "--directory", directory, ...extra], { homedirFn: () => home })));
}
const r7kRefused = (outcome) => outcome.threw === true || outcome.value?.ok === false;
function r7kAssertAccepted(outcome, label) {
  assert.equal(outcome.threw, false, `${label}: observed ${r76Describe(outcome)}`);
  assert.equal(outcome.value.ok, true, `${label}: observed ${r76Describe(outcome)}`);
}
const r7kMentions = (text, path) => text.includes(path) || text.includes(realpathSync(path));

import { HUMAN_PO_SIGNING_COMMANDS } from "./po-human-approval.mjs";
test("C27: set-operator-label records the --by name once in the machine plane, keeps every other field, needs --replace to change it, and stays out of the human-signing verbs", () => {
  const home = outsideRepositoryTemp("c27-operator-label-home-");
  const set = (...argv) => r76Outcome(() => runHumanApproval(["set-operator-label", ...argv], { homedirFn: () => home }));
  try {
    assert.equal(HUMAN_PO_SIGNING_COMMANDS.includes("set-operator-label"), false, "agent-runnable like set-po-key-directory, with a value the PO states");
    r7kAssertAccepted(set("--label", "Alex"), "first write on an empty home");
    const first = readMachinePlane({ homedirFn: () => home });
    assert.equal(first.status, "valid");
    assert.equal(first.plane.operatorLabel, "Alex");
    assert.equal(first.plane.poKeyDirectory, null);
    assert.equal(set("--label", "Alex").value.changed, false, "the same name again changes nothing");
    assert.equal(r7kRefused(set("--label", "Other")), true, "a different name needs --replace");
    assert.equal(readMachinePlane({ homedirFn: () => home }).plane.operatorLabel, "Alex");
    r7kAssertAccepted(set("--label", "Other", "--replace", "Alex"), "replace with the current value named");
    assert.equal(readMachinePlane({ homedirFn: () => home }).plane.operatorLabel, "Other");
    for (const bad of ["", " padded", "--flag", "two\nlines", "x".repeat(65)]) assert.equal(r7kRefused(set("--label", bad, "--replace", "Other")), true, JSON.stringify(bad));
    assert.equal(r7kRefused(set("--name", "Alex")), true, "an unknown option is refused");
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("R7-6k: set-po-key-directory on a home with no machine plane creates a valid plane that holds the directory, with every other field not configured and nothing else written (decision AC)", () => {
  const home = outsideRepositoryTemp("r7-6k-home-");
  const directory = outsideRepositoryTemp("r7-6k-keys-");
  try {
    assert.equal(r7kPlaneBytes(home), null, "harness: the home starts without a plane");
    r7kAssertAccepted(r7kSet(home, directory), "set-po-key-directory");
    const plane = readMachinePlane({ homedirFn: () => home });
    assert.equal(plane.status, "valid");
    assert.equal(realpathSync(plane.plane.poKeyDirectory), realpathSync(directory));
    for (const field of ["routing", "language", "session", "usage"]) assert.equal(plane.plane[field], null, `${field} stays not configured`);
    assert.deepEqual(treeListing(home).filter((entry) => !entry.startsWith(".agent-pipeline")), [], "nothing outside the plane directory is written into the home");
    assert.deepEqual(treeListing(directory), [], "the key directory itself is not written: the command creates no key and grants no trust");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(directory, { recursive: true, force: true });
  }
});

test("R7-6k: set-po-key-directory replaces a different existing default only when --replace names the current value exactly: none and a wrong value are refused with the plane byte-identical, the exact value succeeds and changes only poKeyDirectory and updatedAt (decision AC, ruling 5)", () => {
  const home = outsideRepositoryTemp("r7-6k-home-");
  const [first, second, third] = ["a", "b", "c"].map((name) => outsideRepositoryTemp(`r7-6k-keys-${name}-`));
  try {
    const seeded = { ...R7K_OTHER_FIELDS, poKeyDirectory: first, updatedAt: "2020-01-01T00:00:00.000Z" };
    writeMachinePlane(seeded, { homedirFn: () => home });
    const before = r7kPlaneBytes(home);
    assert.notEqual(before, null, "harness: the seeded plane exists");
    for (const [label, extra] of [["no --replace", []], ["a wrong --replace value", ["--replace", third]]]) {
      const refused = r7kSet(home, second, extra);
      assert.equal(r7kRefused(refused), true, `${label}: observed ${r76Describe(refused)}`);
      assert.equal(r7kPlaneBytes(home), before, `${label}: the plane is byte-identical`);
    }
    r7kAssertAccepted(r7kSet(home, second, ["--replace", first]), "positive control: --replace naming the exact current value");
    const after = readMachinePlane({ homedirFn: () => home });
    assert.equal(after.status, "valid");
    assert.equal(realpathSync(after.plane.poKeyDirectory), realpathSync(second));
    const { poKeyDirectory: newDirectory, updatedAt: newStamp, ...changedRest } = after.plane;
    const { poKeyDirectory: oldDirectory, updatedAt: oldStamp, ...seededRest } = seeded;
    assert.deepEqual(changedRest, seededRest, "every field other than poKeyDirectory and updatedAt is carried over unchanged");
    assert.ok(Date.parse(newStamp) > Date.parse(oldStamp), "updatedAt moves forward");
    assert.notEqual(newDirectory, oldDirectory);
  } finally {
    rmSync(home, { recursive: true, force: true });
    for (const directory of [first, second, third]) rmSync(directory, { recursive: true, force: true });
  }
});

function r7kRefusalCase(label, makeBadPath, reason) {
  test(`R7-6k: set-po-key-directory refuses ${label} and writes no plane; the identical command with a valid absolute directory succeeds (positive control) (decision AC)`, () => {
    const home = outsideRepositoryTemp("r7-6k-home-");
    const good = outsideRepositoryTemp("r7-6k-keys-");
    const workspace = fixtureTemp("r7-6k-bad-");
    try {
      const refused = r7kSet(home, makeBadPath(workspace));
      assert.equal(r7kRefused(refused), true, `${label}: observed ${r76Describe(refused)}`);
      assert.match(r76Text(refused), reason, `${label}: the refusal names its reason`);
      assert.equal(r7kPlaneBytes(home), null, `${label}: a refused path writes no plane`);
      r7kAssertAccepted(r7kSet(home, good), "positive control");
      assert.equal(readMachinePlane({ homedirFn: () => home }).status, "valid");
    } finally {
      for (const directory of [home, good, workspace]) rmSync(directory, { recursive: true, force: true });
    }
  });
}
const r7kGitRepository = (workspace) => { const repository = join(workspace, "work"); mkdirSync(repository); return initFixtureGitRepository(repository); };
r7kRefusalCase("a relative path", () => "relative-po-keys", /absolute/iu);
r7kRefusalCase("a path that is not a directory", (workspace) => { const file = join(workspace, "a-file"); writeFileSync(file, "not a directory\n"); return file; }, /director/iu);
r7kRefusalCase("a path inside a repository", (workspace) => { const keys = join(r7kGitRepository(workspace), "keys"); mkdirSync(keys); return keys; }, /repositor|\.git/iu);
r7kRefusalCase("a path inside .git", (workspace) => { const inside = join(r7kGitRepository(workspace), ".git", "po-keys"); mkdirSync(inside); return inside; }, /repositor|\.git/iu);

test("R7-6k: set-po-key-directory reports an invalid machine plane and leaves it byte-identical, never repairing it; the same command on a valid home succeeds (positive control) (decision AC)", () => {
  const goodHome = outsideRepositoryTemp("r7-6k-home-");
  const badHome = outsideRepositoryTemp("r7-6k-home-");
  const directory = outsideRepositoryTemp("r7-6k-keys-");
  try {
    r7kAssertAccepted(r7kSet(goodHome, directory), "positive control");
    const garbage = "{ not valid json";
    mkdirSync(join(badHome, ".agent-pipeline"), { recursive: true });
    writeFileSync(join(badHome, ".agent-pipeline", "machine.json"), garbage);
    const refused = r7kSet(badHome, directory);
    assert.equal(r7kRefused(refused), true, `observed ${r76Describe(refused)}`);
    assert.match(r76Text(refused), /plane/iu, "the report names the machine plane");
    assert.match(r76Text(refused), /invalid/iu, "the report says the plane is invalid");
    assert.equal(r7kPlaneBytes(badHome), garbage, "an invalid plane is reported, never repaired or overwritten");
  } finally {
    for (const path of [goodHome, badHome, directory]) rmSync(path, { recursive: true, force: true });
  }
});

test("R7-6k: setup --directory on a home with no machine plane writes a new valid plane (poKeyDirectory and updatedAt set, every other field not configured) and nothing into the repository or the git-common-dir (decision AC, test-list 5)", () => {
  const dirs = fixtureDirs();
  const home = outsideRepoHomeFixture();
  const common = repoScopeCommonDirFixture();
  try {
    keyFixture(dirs.directory);
    const repoBefore = repositoryTreeListing(dirs.repoRoot);
    const result = withEnvDirectory(undefined, () => runHumanApproval(
      ["setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory],
      { homedirFn: () => home, gitCommonDirFn: () => common },
    ));
    assert.equal(result.ok, true);
    const plane = readMachinePlane({ homedirFn: () => home });
    assert.equal(plane.status, "valid", "setup --directory creates the machine plane when none exists");
    assert.equal(realpathSync(plane.plane.poKeyDirectory), realpathSync(dirs.directory));
    for (const field of ["routing", "language", "session", "usage"]) assert.equal(plane.plane[field], null, `${field} stays not configured`);
    assert.deepEqual(treeListing(home).filter((entry) => !entry.startsWith(".agent-pipeline")), [], "nothing outside the plane directory is written into the home");
    assert.deepEqual(treeListing(common), [], "nothing is written into the git-common-dir: the legacy store is read-only");
    assert.deepEqual(repositoryTreeListing(dirs.repoRoot), repoBefore, "nothing is written into the repository");
  } finally {
    cleanup(dirs);
    rmSync(home, { recursive: true, force: true });
    rmSync(common, { recursive: true, force: true });
  }
});

test("R7-6k: setup --directory with a different existing default leaves the plane byte-identical and reports the current default plus the set-po-key-directory --replace repair command (decision AC, test-list 6)", () => {
  const dirs = fixtureDirs();
  const other = fixtureDirs();
  const home = outsideRepoHomeFixture();
  const common = repoScopeCommonDirFixture();
  const reports = [];
  const originalWrite = process.stderr.write;
  try {
    keyFixture(dirs.directory);
    keyFixture(other.directory);
    const dependencies = { homedirFn: () => home, gitCommonDirFn: () => common, stderrWriteFn: (chunk) => reports.push(String(chunk)) };
    const control = withEnvDirectory(undefined, () => runHumanApproval(["setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory], dependencies));
    assert.equal(control.ok, true);
    const created = readMachinePlane({ homedirFn: () => home });
    assert.equal(created.status, "valid", "positive control: setup --directory writes the default when none is recorded");
    assert.equal(realpathSync(created.plane.poKeyDirectory), realpathSync(dirs.directory));
    const bytes = r7kPlaneBytes(home);

    reports.length = 0;
    process.stderr.write = (chunk) => { reports.push(String(chunk)); return true; };
    const second = r76Outcome(() => withEnvDirectory(undefined, () => runHumanApproval(
      ["setup", "--repo-root", other.repoRoot, "--directory", other.directory], dependencies)));
    process.stderr.write = originalWrite;
    assert.equal(second.threw, false, `observed ${r76Describe(second)}`);
    assert.equal(second.value.ok, true, "setup itself still succeeds when it leaves the default alone");
    assert.equal(r7kPlaneBytes(home), bytes, "the existing default is left byte-identical");
    const report = [r76Text(second), ...reports].join("\n");
    assert.ok(r7kMentions(report, dirs.directory), "the report names the current default");
    assert.ok(r7kMentions(report, other.directory), "the report names the directory the repair would set");
    assert.match(report, /set-po-key-directory/u, "the report names the repair command");
    assert.match(report, /--replace/u, "the repair command carries --replace");
    assert.deepEqual(treeListing(common), [], "nothing is written into the git-common-dir");
  } finally {
    process.stderr.write = originalWrite;
    cleanup(dirs);
    cleanup(other);
    rmSync(home, { recursive: true, force: true });
    rmSync(common, { recursive: true, force: true });
  }
});

test("R7-6k: the catalogue entry for set-po-key-directory is agent-runnable, with a non-null executable and an argv that names the command (decision AC, test-list 7)", () => {
  const { repair } = keyDirectoryUnsetFinding();
  assert.equal(repair.kind, "set-po-key-directory");
  assert.equal(typeof repair.executable, "string", `executable observed as ${JSON.stringify(repair.executable)}`);
  assert.ok(repair.executable.length > 0);
  assert.ok(Array.isArray(repair.argv) && repair.argv.length > 0 && repair.argv.every((entry) => typeof entry === "string"), `argv observed as ${JSON.stringify(repair.argv)}`);
  assert.ok(repair.argv.includes("set-po-key-directory"), "the argv names the subcommand");
  assert.equal(repair.mutation, true);
  assert.equal(repair.requiresConfirmation, false);
});

test("PO-KEYDIR-01(A): an explicit --directory still overrides a present, valid repo-scoped value", () => {
  const dirs = fixtureDirs();
  const otherDirectory = fixtureTemp("po-repo-scope-unused-");
  const common = repoScopeCommonDirFixture();
  try {
    const gitCommonDirFn = () => common;
    keyFixture(otherDirectory);
    legacyRepoStoreFixture(common, realpathSync(otherDirectory));

    const parsed = parseHumanArgs(
      ["setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--human-name", "Test Operator"],
      { gitCommonDirFn },
    );
    assert.equal(parsed.error, undefined);
    assert.equal(parsed.directory, dirs.directory);
    assert.equal(parsed.directorySource, "flag");
  } finally {
    cleanup(dirs);
    rmSync(otherDirectory, { recursive: true, force: true });
    rmSync(common, { recursive: true, force: true });
  }
});

test("PO-KEYDIR-01(A) / Spec 22.6 (R7-6-T3, D1): the machine-wide value resolves the directory when --directory is absent and wins over a present legacy repo-scoped value", () => {
  const dirs = fixtureDirs();
  const machineDirectory = fixtureTemp("po-machine-wins-");
  const home = machinePlaneHomeFixture(machineDirectory);
  const common = repoScopeCommonDirFixture();
  try {
    legacyRepoStoreFixture(common, realpathSync(dirs.directory));
    const parsed = withEnvDirectory(undefined, () => parseHumanArgs(
      ["setup", "--repo-root", dirs.repoRoot, "--human-name", "Test Operator"],
      { homedirFn: () => home, gitCommonDirFn: () => common },
    ));
    assert.equal(parsed.error, undefined);
    assert.equal(realpathSync(parsed.directory), realpathSync(machineDirectory), "Spec 22.6: the machine-wide value precedes the legacy per-repository value");
    assert.equal(parsed.directorySource, "machine-plane");
  } finally {
    cleanup(dirs);
    rmSync(machineDirectory, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
    rmSync(common, { recursive: true, force: true });
  }
});

test("R7-6-T3 (Spec 22.6, D1): poKeyDirectory resolves explicit argument, then machine-wide value, then the legacy per-repository value, and the legacy result is marked legacy", () => {
  // CONTRACT FOR R7-6-F (legacy marker): the object returned by parseHumanArgs for a directory that
  // came from the legacy per-repository private-state value carries the boolean  legacy: true .
  // Every other source (flag, machine-plane, environment) leaves  legacy  absent or false.
  // directorySource keeps its existing values and is not pinned for the legacy case here.
  const dirs = fixtureDirs();
  const explicitDirectory = fixtureTemp("po-order-explicit-");
  const machineDirectory = fixtureTemp("po-order-machine-");
  const machineHome = machinePlaneHomeFixture(machineDirectory);
  const emptyHome = noMachinePlaneHomeFixture();
  const common = repoScopeCommonDirFixture();
  try {
    legacyRepoStoreFixture(common, realpathSync(dirs.directory));
    const parseWith = (extraArgv, home) => withEnvDirectory(undefined, () => parseHumanArgs(
      ["setup", "--repo-root", dirs.repoRoot, ...extraArgv, "--human-name", "Test Operator"],
      { homedirFn: () => home, gitCommonDirFn: () => common },
    ));

    const explicit = parseWith(["--directory", explicitDirectory], machineHome);
    assert.equal(explicit.error, undefined);
    assert.equal(explicit.directory, explicitDirectory, "explicit argument beats the machine-wide and the legacy value");
    assert.equal(explicit.directorySource, "flag");
    assert.notEqual(explicit.legacy, true);

    const machine = parseWith([], machineHome);
    assert.equal(machine.error, undefined);
    assert.equal(realpathSync(machine.directory), realpathSync(machineDirectory), "the machine-wide value beats the legacy per-repository value");
    assert.equal(machine.directorySource, "machine-plane");
    assert.notEqual(machine.legacy, true);

    const legacy = parseWith([], emptyHome);
    assert.equal(legacy.error, undefined);
    assert.equal(realpathSync(legacy.directory), realpathSync(dirs.directory), "the legacy per-repository value alone still resolves (read-only fallback)");
    assert.equal(legacy.legacy, true, "the legacy result must be reported as legacy (contract: legacy === true on the parsed result)");
  } finally {
    cleanup(dirs);
    rmSync(explicitDirectory, { recursive: true, force: true });
    rmSync(machineDirectory, { recursive: true, force: true });
    rmSync(machineHome, { recursive: true, force: true });
    rmSync(emptyHome, { recursive: true, force: true });
    rmSync(common, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ *
 * GF-104: `setup` against an EXISTING named authority record must not
 * silently keep supplied --human-name/--key-reference values that differ
 * from the persisted record, reporting an unqualified success as if the
 * new values had been applied.
 * ------------------------------------------------------------------ */

test("GF-104: setup fails loudly when an explicit --human-name differs from an existing named authority record", () => {
  const dirs = fixtureDirs();
  const home = noMachinePlaneHomeFixture();
  try {
    keyFixture(dirs.directory); // writes humanName: "Test Operator", keyReference: "sign-intent-test-key"
    const error = thrown(() => runHumanApproval(
      ["setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--human-name", "A Different Human"],
      { homedirFn: () => home },
    ));
    assert.ok(error, "a differing --human-name against an existing record must fail, not silently succeed");
    assert.match(error.message, /already exists under a different name\/key-reference/u);
    assert.match(error.message, /not something setup does silently/u);
  } finally {
    cleanup(dirs);
    rmSync(home, { recursive: true, force: true });
  }
});

test("GF-104: setup fails loudly when an explicit --key-reference differs from an existing named authority record", () => {
  const dirs = fixtureDirs();
  const home = noMachinePlaneHomeFixture();
  try {
    keyFixture(dirs.directory); // writes keyReference: "sign-intent-test-key"
    const error = thrown(() => runHumanApproval(
      ["setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--key-reference", "a-different-key-reference"],
      { homedirFn: () => home },
    ));
    assert.ok(error, "a differing --key-reference against an existing record must fail, not silently succeed");
    assert.match(error.message, /already exists under a different name\/key-reference/u);
  } finally {
    cleanup(dirs);
    rmSync(home, { recursive: true, force: true });
  }
});

test("GF-104: setup against an existing named authority record stays unchanged (idempotent) when supplied values match, or when none are supplied at all", () => {
  const dirsNoFlags = fixtureDirs();
  const dirsMatching = fixtureDirs();
  const home = noMachinePlaneHomeFixture();
  try {
    keyFixture(dirsNoFlags.directory);
    const resultNoFlags = runHumanApproval(
      ["setup", "--repo-root", dirsNoFlags.repoRoot, "--directory", dirsNoFlags.directory],
      { homedirFn: () => home },
    );
    assert.equal(resultNoFlags.ok, true);
    assert.equal(resultNoFlags.code, "PO-HUMAN-AUTHORITY-READY");
    // NVA-CLI-FEEDBACK-1: even an idempotent re-run (nothing newly written)
    // states where the existing key material and authority record live.
    assert.deepEqual(resultNoFlags.paths, {
      privateKey: join(dirsNoFlags.directory, "po-private.pem"),
      publicKey: join(dirsNoFlags.directory, "po-public.pem"),
      authority: join(dirsNoFlags.directory, "trust-policy.json"),
    });

    keyFixture(dirsMatching.directory);
    const resultMatching = runHumanApproval(
      ["setup", "--repo-root", dirsMatching.repoRoot, "--directory", dirsMatching.directory, "--human-name", "Test Operator", "--key-reference", "sign-intent-test-key"],
      { homedirFn: () => home },
    );
    assert.equal(resultMatching.ok, true);
    assert.equal(resultMatching.code, "PO-HUMAN-AUTHORITY-READY");
  } finally {
    cleanup(dirsNoFlags);
    cleanup(dirsMatching);
    rmSync(home, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ *
 * GF-112: `setup` against a LEGACY-shape authority record (predates
 * --human-name -- only {keyReference, publicKeySha256} on disk, no
 * humanName field at all) -- regression coverage for dd1eb9ee, which fixed
 * this branch to actually consume a supplied --human-name and perform the
 * upgrade instead of always failing.
 * ------------------------------------------------------------------ */

/** A legacy-shape authority record: only {keyReference, publicKeySha256}, no
 * humanName field -- the exact shape localAuthority() would have produced
 * before SETUP-1 added the humanName parameter, and the shape `namedShape`
 * (po-human-approval.mjs) requires be false for the upgrade branch to run. */
function legacyKeyFixture(directory) {
  const privateKey = join(directory, "po-private.pem");
  const publicKey = join(directory, "po-public.pem");
  writeEd25519KeyPair(privateKey, publicKey);
  const publicKeyPem = readFileSync(publicKey, "utf8");
  const authority = { keyReference: "legacy-test-key", publicKeySha256: createHash("sha256").update(publicKeyPem).digest("hex") };
  writeFileSync(join(directory, "trust-policy.json"), `${JSON.stringify(authority, null, 2)}\n`);
  return { publicKeyPem, authority };
}

test("GF-112: setup upgrades a legacy-shape (no humanName) authority record when --human-name is supplied", () => {
  const dirs = fixtureDirs();
  const home = noMachinePlaneHomeFixture();
  try {
    legacyKeyFixture(dirs.directory);
    const result = runHumanApproval(
      ["setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--human-name", "Ada Lovelace"],
      { homedirFn: () => home },
    );
    assert.equal(result.ok, true);
    assert.equal(result.code, "PO-HUMAN-AUTHORITY-READY");
    assert.equal(result.recovered, true);
    assert.equal(result.authority.humanName, "Ada Lovelace");
    const onDisk = JSON.parse(readFileSync(join(dirs.directory, "trust-policy.json"), "utf8"));
    assert.equal(onDisk.humanName, "Ada Lovelace", "the upgrade must be persisted to disk, not only returned");
    assert.equal(onDisk.keyReference, "legacy-test-key");
  } finally {
    cleanup(dirs);
    rmSync(home, { recursive: true, force: true });
  }
});

test("GF-112: setup still refuses a legacy-shape record when --human-name is supplied together with a conflicting --key-reference", () => {
  const dirs = fixtureDirs();
  const home = noMachinePlaneHomeFixture();
  try {
    legacyKeyFixture(dirs.directory); // writes keyReference: "legacy-test-key"
    const error = thrown(() => runHumanApproval(
      ["setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--human-name", "Ada Lovelace", "--key-reference", "a-different-key-reference"],
      { homedirFn: () => home },
    ));
    assert.ok(error, "an upgrade attempt with a conflicting --key-reference must still be refused, not silently rebound");
    assert.match(error.message, /already exists under a different name\/key-reference/u);
    const onDisk = JSON.parse(readFileSync(join(dirs.directory, "trust-policy.json"), "utf8"));
    assert.equal(Object.hasOwn(onDisk, "humanName"), false, "a refused upgrade must not touch the on-disk record");
  } finally {
    cleanup(dirs);
    rmSync(home, { recursive: true, force: true });
  }
});

test("GF-112: setup still fails with the original message for a legacy-shape record when no --human-name is supplied", () => {
  const dirs = fixtureDirs();
  const home = noMachinePlaneHomeFixture();
  try {
    legacyKeyFixture(dirs.directory);
    const error = thrown(() => runHumanApproval(
      ["setup", "--repo-root", dirs.repoRoot, "--directory", dirs.directory],
      { homedirFn: () => home },
    ));
    assert.ok(error, "a legacy-shape record with no --human-name supplied must still fail");
    assert.match(error.message, /predates --human-name/u);
  } finally {
    cleanup(dirs);
    rmSync(home, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ *
 * PO-KEYDIR-01(B), 2026-08-11 PO decision (backlog/items/2026-08-11-shared-
 * external-po-signing-directory-lets-an-unrelated-project-overwrite-a-proof.md):
 * two DIFFERENT repositories sharing one external directory (the actual
 * incident) must get DISJOINT request/proof/signature/intent/signer filenames,
 * while the shared private/public key and trust-policy filenames stay
 * unsuffixed.
 * ------------------------------------------------------------------ */

test("PO-KEYDIR-01(B): two repositories sharing one external directory and the same feature id get DISJOINT request/proof/signer filenames (repository-fingerprint segment), while the shared key/authority filenames stay UNCHANGED and usable by both", { skip: REQUIRES_OPENSSL }, () => {
  const directory = fixtureTemp("po-fingerprint-shared-external-");
  const dirsA = { repoRoot: initFixtureGitRepository(fixtureTemp("po-fingerprint-repo-a-")), directory };
  const dirsB = { repoRoot: initFixtureGitRepository(fixtureTemp("po-fingerprint-repo-b-")), directory };
  writeFileSync(join(dirsA.repoRoot, PLAN), "# plan A\n");
  writeFileSync(join(dirsA.repoRoot, SPEC), "# spec A\n");
  writeFileSync(join(dirsB.repoRoot, PLAN), "# plan B\n");
  writeFileSync(join(dirsB.repoRoot, SPEC), "# spec B\n");
  try {
    const { authority } = keyFixture(directory); // ONE shared key pair for both repositories
    const expiresAt = futureExpiry();
    const subjectSha256 = subjectDigest("po-keydir-01-b-fixture");
    const dependencies = { observeCandidate: () => ({ ...CANDIDATE }), readConfirmation: () => "approve" };

    const resultA = runHumanApproval(criticalArgv("authorize-critical", dirsA, { subjectSha256, expiresAt }), dependencies);
    const resultB = runHumanApproval(criticalArgv("authorize-critical", dirsB, { subjectSha256, expiresAt }), dependencies);
    assert.equal(resultA.ok, true);
    assert.equal(resultB.ok, true);

    const fpA = repositoryFingerprintFor(dirsA.repoRoot);
    const fpB = repositoryFingerprintFor(dirsB.repoRoot);
    assert.notEqual(fpA, fpB, "two different repository roots must fingerprint differently");

    for (const name of ["request", "proof", "signer"]) {
      const pathA = join(directory, `${name}-${fpA}-critical-push.json`);
      const pathB = join(directory, `${name}-${fpB}-critical-push.json`);
      assert.notEqual(pathA, pathB);
      assert.equal(existsSync(pathA), true, `${name} for repo A must exist at its fingerprinted path`);
      assert.equal(existsSync(pathB), true, `${name} for repo B must exist at its fingerprinted path`);
    }
    // Both authorize-critical calls above ran end to end without the second
    // overwriting the first's request/intent mid-flight -- proving no collision.
    const requestA = JSON.parse(readFileSync(join(directory, `request-${fpA}-critical-push.json`), "utf8"));
    const requestB = JSON.parse(readFileSync(join(directory, `request-${fpB}-critical-push.json`), "utf8"));
    assert.notEqual(requestA.approvalIntent.sha256, requestB.approvalIntent.sha256);

    // The shared private/public key and trust-policy filenames carry NO fingerprint
    // segment and are the SAME, single key pair both repositories just used.
    assert.equal(existsSync(join(directory, "po-private.pem")), true);
    assert.equal(existsSync(join(directory, "po-public.pem")), true);
    assert.equal(existsSync(join(directory, "trust-policy.json")), true);
    assert.equal(resultA.signer.publicKeySha256, authority.publicKeySha256);
    assert.equal(resultB.signer.publicKeySha256, authority.publicKeySha256);
  } finally {
    rmSync(directory, { recursive: true, force: true });
    rmSync(dirsA.repoRoot, { recursive: true, force: true });
    rmSync(dirsB.repoRoot, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ *
 * GF-105: authorizeCriticalPushCommand -- a bounded, copy-safe RENDERING of
 * the human's one authorize-critical push-approval command
 * (references/push-approval.md, "The human's one command (current shape)"),
 * so the constructing agent relays it VERBATIM instead of hand-formatting a
 * long, multi-flag, hash-bearing command itself. Construction and rendering
 * only -- never anything that touches the private key or the signing flow.
 * ------------------------------------------------------------------ */

const OWN_SCRIPT_PATH = fileURLToPath(new URL("./po-human-approval.mjs", import.meta.url));

/** A value with a space AND a value with non-ASCII characters -- the same
 * class of case that broke the earlier (already-fixed) kickoff bug this
 * session (Codex's own re-quoting of a multi-word, non-ASCII value). */
function pushCommandFixture(overrides = {}) {
  return {
    repoRoot: "/repo root",
    directory: null,
    featureId: "cyb-6",
    plan: "specs/x y/prd.md",
    spec: "specs/x/spec.md",
    subjectSha256: "a".repeat(64),
    expiresAt: "2026-08-10T12:00:00.000Z",
    ...overrides,
  };
}

test("GF-105: authorizeCriticalPushCommand omits the configured private directory and assembles the exact authorize-critical argv", () => {
  const built = authorizeCriticalPushCommand(pushCommandFixture());
  assert.equal(built.executable, "node");
  assert.equal(built.argv[0], OWN_SCRIPT_PATH,
    "launcher must default to this script's own resolved path, never a value the caller could get wrong");
  assert.deepEqual(built.argv.slice(1), [
    "authorize-critical",
    "--repo-root", "/repo root",
    "--feature-id", "cyb-6",
    "--plan", "specs/x y/prd.md",
    "--spec", "specs/x/spec.md",
    "--kind", "push",
    "--subject-sha256", "a".repeat(64),
    "--expires-at", "2026-08-10T12:00:00.000Z",
  ]);
  assert.equal(typeof built.command, "string");
  assert.ok(built.copyCommand);
});

// N30 (D210): the kind-parametric sibling. The push builder delegates to it, so the push signing route is
// byte-compatible (same argv, same rendering) and the reconcile signing command comes from one definition.
test("N30: authorizeCriticalActionCommand renders the exact feature-package-reconcile authorize-critical argv and the push builder delegates to it byte-identically", () => {
  const reconcile = authorizeCriticalActionCommand({ kind: "feature-package-reconcile", ...pushCommandFixture() });
  assert.equal(reconcile.executable, "node");
  assert.equal(reconcile.argv[0], OWN_SCRIPT_PATH);
  assert.deepEqual(reconcile.argv.slice(1), [
    "authorize-critical", "--repo-root", "/repo root", "--feature-id", "cyb-6",
    "--plan", "specs/x y/prd.md", "--spec", "specs/x/spec.md",
    "--kind", "feature-package-reconcile", "--subject-sha256", "a".repeat(64), "--expires-at", "2026-08-10T12:00:00.000Z",
  ]);
  const viaAction = authorizeCriticalActionCommand({ kind: "push", ...pushCommandFixture() });
  assert.deepEqual(viaAction, authorizeCriticalPushCommand(pushCommandFixture()), "the push builder is the kind=push case of the generic one");
  const withDirectory = authorizeCriticalActionCommand({ kind: "feature-package-reconcile", ...pushCommandFixture({ directory: "/po dir" }) });
  assert.deepEqual(withDirectory.argv.slice(1, 6), ["authorize-critical", "--repo-root", "/repo root", "--directory", "/po dir"]);
});

test("N30: authorizeCriticalActionCommand refuses an unknown kind and a missing value under its own name, while the push builder keeps its own message", () => {
  assert.throws(() => authorizeCriticalActionCommand({ kind: "not-a-kind", ...pushCommandFixture() }), /authorizeCriticalActionCommand requires a known kind/u);
  assert.throws(() => authorizeCriticalActionCommand({ kind: "feature-package-reconcile", ...pushCommandFixture({ plan: "" }) }), /authorizeCriticalActionCommand requires a non-empty plan/u);
  assert.throws(() => authorizeCriticalPushCommand(pushCommandFixture({ plan: "" })), /authorizeCriticalPushCommand requires a non-empty plan/u);
});

// AC-140 (C19-G1): deploy, publication and release-preflight get the same plugin-built authorize-critical line
// as push: kind fixed by the builder, the subject digest computed by the plugin from the prepared subject.
const C19_G1_KINDS = Object.freeze({
  deploy: { builder: "authorizeCriticalDeployCommand", catalogId: "deploy-signature", builderId: "authorize-critical-deploy",
    subject: { artifact: "dist/app.tgz", environment: "staging" } },
  publication: { builder: "authorizeCriticalPublicationCommand", catalogId: "publication-signature", builderId: "authorize-critical-publication",
    subject: { transactionId: "tx-1", channel: "stable", expectedRevision: 1, expectedStateSha256: "b".repeat(64), input: {} } },
  "release-preflight": { builder: "authorizeCriticalReleasePreflightCommand", catalogId: "release-preflight-signature", builderId: "authorize-critical-release-preflight",
    subject: { version: "1.2.3", lifecycle: { featureId: "cyb-6" } } },
});
const C19_G1_CANDIDATE = Object.freeze({ commit: "1".repeat(40), tree: "2".repeat(40) });

for (const [kind, spec] of Object.entries(C19_G1_KINDS)) {
  test(`AC-140: the ${kind} authorize-critical line is built by the plugin with the kind, a plugin-computed subject digest and a quoted request path`, async () => {
    const ns = await import("./po-human-approval.mjs");
    assert.equal(typeof ns[spec.builder], "function", `${spec.builder} must be exported`);
    assert.equal(typeof ns.prepareAuthorizeCriticalLine, "function", "prepareAuthorizeCriticalLine must be exported");
    const built = ns[spec.builder](pushCommandFixture());
    assert.deepEqual(built.argv.slice(1), authorizeCriticalActionCommand({ kind, ...pushCommandFixture() }).argv.slice(1));
    assert.ok(built.argv.includes(kind) && built.argv[built.argv.indexOf("--kind") + 1] === kind);
    const prepared = ns.prepareAuthorizeCriticalLine({
      kind, candidate: C19_G1_CANDIDATE, subject: spec.subject,
      repoRoot: "/repo root", featureId: "cyb-6", plan: "specs/x y/prd.md", spec: "specs/x/spec.md", expiresAt: "2026-08-10T12:00:00.000Z",
    });
    assert.match(prepared.subjectSha256, /^[0-9a-f]{64}$/u);
    assert.equal(prepared.subjectSha256, criticalActionSubjectSha256({ kind, candidate: C19_G1_CANDIDATE, subject: spec.subject }));
    assert.equal(prepared.argv[prepared.argv.indexOf("--subject-sha256") + 1], prepared.subjectSha256);
    assert.equal(prepared.argv[prepared.argv.indexOf("--kind") + 1], kind);
    assert.match(prepared.command, /'specs\/x y\/prd\.md'/u, "a path with a space is single-quoted");
    assert.match(prepared.command, new RegExp(`--kind ${kind} `, "u"));
  });

  test(`AC-140: the human-terminal-action catalog registers ${kind} with builder ${spec.builderId}`, async () => {
    const catalog = await import("../lib/human-terminal-action-catalog.mjs");
    const loaded = catalog.loadHumanTerminalActionCatalog();
    const entry = loaded.entries.find((candidate) => candidate.id === spec.catalogId);
    assert.equal(entry.disposition, "registered");
    assert.equal(entry.builderId, spec.builderId);
    assert.ok(catalog.registeredHumanTerminalActionBuilderIds().includes(spec.builderId));
    const viaCatalog = catalog.buildRegisteredHumanTerminalAction(spec.builderId, pushCommandFixture());
    assert.equal(viaCatalog.output.argv[viaCatalog.output.argv.indexOf("--kind") + 1], kind);
  });
}

test("GF-105: authorizeCriticalPushCommand refuses a missing/empty required value and only accepts null or a non-empty explicit directory", () => {
  for (const field of ["launcher", "repoRoot", "featureId", "plan", "spec", "subjectSha256", "expiresAt"]) {
    assert.throws(
      () => authorizeCriticalPushCommand(pushCommandFixture({ [field]: "" })),
      new RegExp(`requires a non-empty ${field}`),
      field,
    );
  }
  assert.throws(
    () => authorizeCriticalPushCommand(pushCommandFixture({ directory: "" })),
    /directory to be null or a non-empty string/u,
  );
});

test("GF-105: the copyCommand rendering is bounded on every shell, and the posix rendering round-trips through a real bash eval to the exact intended argv -- including a value with a space and a value with non-ASCII characters", () => {
  const built = authorizeCriticalPushCommand(pushCommandFixture());
  const copy = built.copyCommand;
  assert.deepEqual(Object.keys(copy).sort(), ["cmd", "maxColumns", "posix", "powershell"]);
  assert.equal(copy.maxColumns, 72);
  for (const [label, rendered, lineSep] of [
    ["posix", copy.posix, "\n"],
    ["powershell", copy.powershell, "\n"],
    ["cmd", copy.cmd, "\r\n"],
  ]) {
    // A per-shell rendering may legitimately be null (that shell cannot safely
    // represent this value at all) rather than thrown -- never required to be
    // non-null, but whichever renders must stay within the shared bound.
    if (rendered === null) continue;
    assert.equal(typeof rendered, "string", label);
    assert.equal(rendered.split(lineSep).every((line) => line.length <= copy.maxColumns), true,
      `${label} rendering exceeds ${copy.maxColumns} columns`);
  }
  if (process.platform === "win32") return;
  assert.ok(copy.posix, "posix rendering must succeed for this input");
  const lines = copy.posix.split("\n");
  assert.equal(lines.at(-1), 'eval "$CMD"');
  const assignments = lines.slice(0, -1).join("\n");
  // A shell FUNCTION named "node" shadows the real binary for an unqualified
  // call in bash, so this proves the exact argv a real shell reconstructs
  // from the bounded rendering WITHOUT ever invoking po-human-approval.mjs
  // for real -- this is a signing-adjacent command, so the round-trip proof
  // must never risk actually running it (no key material, no passphrase
  // prompt, no OpenSSL call reachable from this test).
  const script = `node() { printf '%s\\0' "$@"; }\n${assignments}\neval "$CMD"`;
  const probe = spawnSync("bash", ["-c", script], { encoding: "utf8" });
  assert.equal(probe.status, 0, probe.stderr);
  const tokens = probe.stdout.split("\0");
  assert.equal(tokens.pop(), "");
  assert.deepEqual(tokens, built.argv,
    "the posix copyCommand rendering does not reconstruct the exact intended argv");
});

/* ------------------------------------------------------------------ *
 * NVA-BL-74: the confirmation PROMPT speaks the configured human-facing
 * language; the confirmation TOKEN does not.
 *
 * Additive only. Every assertion above stays exactly as it was, and keeps
 * passing for the same reason a real unconfigured checkout does: a fixture
 * repository with no project-state artifact resolves to English.
 * ------------------------------------------------------------------ */

/** Writes the neutral project-state artifact (`project/pipeline-state.json`, the
 * path lib/project-authority.mjs resolves) carrying exactly the continuity key
 * chain the resolver reads: continuity.runtime.humanFacingLanguage. `raw` writes
 * arbitrary bytes instead, for the malformed-file case. */
function stateFixture(repoRoot, { language, raw } = {}) {
  mkdirSync(join(repoRoot, "project"), { recursive: true });
  const body = raw ?? `${JSON.stringify({
    schema: "pipeline.state.v0",
    continuity: { schema: "pipeline.continuity.v0", runtime: { humanFacingLanguage: language, activeDuty: "Elephant", sessionCleanup: null } },
  }, null, 2)}\n`;
  writeFileSync(join(repoRoot, "project", "pipeline-state.json"), body);
}

const GERMAN_FRAME = /PO-FREIGABE BESTÄTIGEN/u;
const ENGLISH_FRAME = /PO APPROVAL CONFIRMATION/u;

test("NVA-BL-74: a repository configured for `de` gets the German prompt frame, while the typed token stays the English constant and the signature is produced exactly as before", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = fixtureDirs();
  try {
    const { authority } = keyFixture(dirs.directory);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    stateFixture(dirs.repoRoot, { language: "de" });
    const intentSha256 = createHash("sha256").update("nva-bl-74-de-fixture").digest("hex");
    const prompts = [];
    const result = runHumanApproval(
      ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", intentSha256],
      disclosureChannel({ readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; } }),
    );
    assert.equal(result.ok, true);
    assert.equal(prompts.length, 1, "still exactly one human confirmation, in any language");
    assert.match(prompts[0], GERMAN_FRAME, "the configured language must select the German prompt frame");
    assert.doesNotMatch(prompts[0], ENGLISH_FRAME, "the English frame must not also be printed");
    assert.match(prompts[0], /Passphrase/u, "the German frame must still warn before the passphrase prompt");
    assert.match(prompts[0], /nicht mehr rückgängig/u, "the German frame must still state the irreversible consequence");
    // TR-S1-T4 (Ruling 83): the German typed-token instruction ("Tippen Sie exakt ...") is not part of the stdout
    // disclosure of the encrypted path, so its assertion is gone; the token itself was never translated.
    // The summary lines are caller-supplied data and stay language-independent.
    assert.match(prompts[0], new RegExp(intentSha256, "u"), "the digest must be named in every language");
    assert.match(prompts[0], /guard-lift\/guard-override/u, "the data lines are untranslated by design");
    // ... and the ceremony itself is unchanged: a real proof, verifiable as before.
    const proof = JSON.parse(readFileSync(result.paths.proof, "utf8"));
    assert.equal(verifyPoApprovalProof({ intent: { sha256: intentSha256 }, trustPolicy: authority, proof }).verified, true);
  } finally {
    cleanup(dirs);
  }
});

test("NVA-BL-74: cancellation semantics are unchanged under the German prompt -- every non-token answer, including a plausible German translation of the token, cancels before OpenSSL and before any artifact exists", () => {
  for (const answer of ["nope", "", "genehmigen", "Genehmigen", "bestätigen", "ja", "APPROVE", "approved", " approve"]) {
    const dirs = fixtureDirs();
    try {
      keyFixture(dirs.directory);
      anchorFixtureKey(dirs.repoRoot, dirs.directory);
      stateFixture(dirs.repoRoot, { language: "de" });
      const intentSha256 = createHash("sha256").update(`nva-bl-74-cancel-${answer}`).digest("hex");
      const spy = r76Spy("healthy");
      // TR-S1-T4 (Ruling 78(b)): subject retired by TR-S1 -- the typed confirmation on an UNENCRYPTED key is refused
      // outright once the gate lands, so every answer now meets the typed gate refusal (A1) instead of the cancel.
      // RED until TR-S1-F.
      const error = thrown(() => runHumanApproval(
        ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", intentSha256],
        plainKey({ readConfirmation: () => answer, spawn: spy.spawn }),
      ));
      tr1AssertTypedRefusal(error, `sign-intent (b): ${JSON.stringify(answer)} on an unencrypted key under the German frame`);
      assert.deepEqual(r76KeyPathSpawns(spy), [], `${JSON.stringify(answer)}: OpenSSL must never be handed the unencrypted key`);
      for (const artifact of [`proof-${intentSha256}.json`, `signature-${intentSha256}.bin`, `intent-${intentSha256}.txt`]) {
        assert.equal(existsSync(join(dirs.directory, artifact)), false, `${JSON.stringify(answer)}: no ${artifact} may exist after a cancelled confirmation`);
      }
    } finally {
      cleanup(dirs);
    }
  }
});

test("NVA-BL-74: English is the hard fallback -- an absent, unrecognised, malformed or unreadable language value still produces a complete English prompt, never no prompt", { skip: REQUIRES_OPENSSL }, () => {
  const scenarios = [
    { label: "no project-state artifact at all", prepare: () => {} },
    { label: "an unrecognised language value", prepare: (repoRoot) => stateFixture(repoRoot, { language: "fr" }) },
    { label: "a null language value", prepare: (repoRoot) => stateFixture(repoRoot, { language: null }) },
    { label: "a non-string language value", prepare: (repoRoot) => stateFixture(repoRoot, { language: 42 }) },
    { label: "a malformed state file", prepare: (repoRoot) => stateFixture(repoRoot, { raw: "{ not json" }) },
    { label: "a state file with no continuity block", prepare: (repoRoot) => stateFixture(repoRoot, { raw: `${JSON.stringify({ schema: "pipeline.state.v0" })}\n` }) },
    // The resolution itself failing (any reason at all) must land on English too,
    // rather than propagating and skipping the gate.
    { label: "a resolver that throws", prepare: () => {}, dependencies: { resolveHumanFacingLanguageFn: () => { throw new Error("locale lookup exploded"); } } },
    { label: "a resolver returning a language with no translation", prepare: () => {}, dependencies: { resolveHumanFacingLanguageFn: () => "xx" } },
  ];
  for (const scenario of scenarios) {
    const dirs = fixtureDirs();
    try {
      keyFixture(dirs.directory);
      anchorFixtureKey(dirs.repoRoot, dirs.directory);
      scenario.prepare(dirs.repoRoot);
      const intentSha256 = createHash("sha256").update(`nva-bl-74-fallback-${scenario.label}`).digest("hex");
      const prompts = [];
      const result = runHumanApproval(
        ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", intentSha256],
        disclosureChannel({ ...(scenario.dependencies ?? {}), readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; } }),
      );
      assert.equal(result.ok, true, scenario.label);
      assert.equal(prompts.length, 1, `${scenario.label}: the gate must still ask exactly once`);
      assert.match(prompts[0], ENGLISH_FRAME, `${scenario.label}: must fall back to the English frame`);
      // TR-S1-T4 (Ruling 83): completeness is now judged on the disclosure itself (the typed-token instruction is not on this channel).
      assert.match(prompts[0], /cannot be undone once signed/u, `${scenario.label}: the English frame must be complete, not truncated`);
      assert.match(prompts[0], new RegExp(intentSha256, "u"), `${scenario.label}: the digest must still be named`);
    } finally {
      cleanup(dirs);
    }
  }
});

test("NVA-BL-74: the language selects only the frame -- the `de` and `en` prompts carry identical summary data lines and identical accepted-token semantics", { skip: REQUIRES_OPENSSL }, () => {
  const rendered = {};
  for (const language of ["de", "en"]) {
    const dirs = fixtureDirs();
    try {
      keyFixture(dirs.directory);
      anchorFixtureKey(dirs.repoRoot, dirs.directory);
      stateFixture(dirs.repoRoot, { language });
      const prompts = [];
      runHumanApproval(
        ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", "c".repeat(64)],
        disclosureChannel({ readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; } }),
      );
      rendered[language] = prompts[0];
    } finally {
      cleanup(dirs);
    }
  }
  // Everything between the first line and the last two frame lines is data: identical
  // in both languages, byte for byte. (TR-S1-T4, Ruling 83: the stdout disclosure is header + data + consequence
  // plus the trailing newline of the write, so slice(1, -2) still removes exactly the frame lines.)
  const dataLines = (prompt) => prompt.split("\n").slice(1, -2);
  assert.deepEqual(dataLines(rendered.de), dataLines(rendered.en),
    "the translated frame must not alter, reorder or drop a single summary line");
  assert.match(rendered.de, GERMAN_FRAME);
  assert.match(rendered.en, ENGLISH_FRAME);
  // TR-S1-T4 (Ruling 83): the "every language instructs the same English token" loop is gone with the typed-token instruction line.
});

/**
 * NVA-WINPATH-1 (backlog/items/2026-08-17-po-human-approval-outside-check-uses-a-posix-only-
 * separator-on-windows.md): outside()'s previous POSIX-only `rel.startsWith("../")` check
 * relied on the default (host-platform) node:path export, whose relative() returns
 * backslash-separated paths on win32 -- so a genuinely external, same-drive-letter path was
 * silently misclassified as "inside" there. `platform` is injected exactly as the sibling
 * guard-human-override.mjs `externalJson()` fix's own test does, so the win32 answer is
 * provable from either host.
 */
test("NVA-WINPATH-1: outside() classifies a same-drive external win32 path as outside, not as inside", () => {
  // A genuinely external, same-drive-letter path: this is the case the POSIX-only check
  // (`rel.startsWith("../")` against a backslash-separated relative()) silently misclassified
  // as "inside" -- before the fix this assertion fails (`false` instead of `true`).
  assert.equal(outside("C:\\Repo", "C:\\OtherDir", "win32"), true);
  // A genuine subdirectory of the root must still classify as NOT outside.
  assert.equal(outside("C:\\Repo", "C:\\Repo\\po-directory", "win32"), false);
  // A case-folded drive/root spelling of the very same directory is not outside either --
  // win32 path resolution folds case, exactly like guard-human-override.mjs's own fix.
  assert.equal(outside("C:\\Repo", "c:\\repo", "win32"), false);
  // An absolute cross-drive path is outside.
  assert.equal(outside("C:\\Repo", "D:\\po\\directory", "win32"), true);
});

test("NVA-WINPATH-1: outside() behavior on POSIX hosts is unchanged by the platform-selection fix", () => {
  const dirs = fixtureDirs();
  try {
    assert.equal(outside(dirs.repoRoot, dirs.directory, "linux"), true);
    assert.equal(outside(dirs.repoRoot, join(dirs.repoRoot, "sub"), "linux"), false);
    assert.equal(outside(dirs.repoRoot, dirs.repoRoot, "linux"), false);
    assert.equal(outside(dirs.repoRoot, "/some/other/absolute/dir", "linux"), true);
    // NVA-WINPATH-2 (Critic round-1 F1, backlog/items/2026-08-17-po-human-approval-outside-
    // check-uses-a-posix-only-separator-on-windows.md): a backslash is an ORDINARY filename
    // character on POSIX, never a path separator -- a directory literally named `..\keys`
    // directly under the repo root is a genuine child of the repo, not outside it. The
    // pre-fix code unconditionally normalized backslashes to forward slashes on BOTH the
    // win32 AND posix branches, so this legal POSIX name was rewritten to `../keys` and then
    // misclassified as "outside" -- a fail-open regression in the exact check that keeps
    // private Ed25519 signing-key material out of the repository working tree. This is the
    // property the test's own name claims ("unchanged by the platform-selection fix") but,
    // before this assertion, never actually exercised.
    const backslashNamedChild = `${dirs.repoRoot}/..\\keys`;
    assert.equal(outside(dirs.repoRoot, backslashNamedChild, "linux"), false,
      "a POSIX directory literally named '..\\keys' is a child of the repo root, not outside it");
  } finally {
    cleanup(dirs);
  }
});

test("authorize-critical prepares and signs in ONE invocation, and the resulting proof verifies against the request built in that same invocation", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = fixtureDirs();
  try {
    writeFileSync(join(dirs.repoRoot, "plan.md"), "plan bytes\n");
    writeFileSync(join(dirs.repoRoot, "spec.md"), "spec bytes\n");
    const { authority } = keyFixture(dirs.directory);
    const observed = { commit: "d".repeat(40), tree: "e".repeat(40) };
    const subjectSha256 = "a".repeat(64);
    const confirmations = [];
    const dependencies = disclosureChannel({
      observeCandidate: () => observed,
      readConfirmation: (prompt) => { confirmations.push(prompt); return "approve"; },
    });
    const result = runHumanApproval(["authorize-critical", ...criticalRequestArgs(dirs, { subjectSha256 })], dependencies);
    assert.equal(result.ok, true);
    assert.equal(result.code, "PO-HUMAN-CRITICAL-AUTHORIZATION-READY");
    assert.deepEqual(result.candidate, observed);
    assert.equal(result.action.kind, "push");
    assert.equal(result.action.subjectSha256, subjectSha256);

    assert.equal(confirmations.length, 1, "authorize-critical must show exactly one disclosure before signing (C66-SIGNONCE: the passphrase is the human act)");
    assert.match(confirmations[0], new RegExp(subjectSha256, "u"), "the confirmation must state the exact subject being authorized");
    assert.match(confirmations[0], /does NOT cover/u, "the confirmation must state the approval's bounds (ADR-0061 Decision 4)");

    const artifacts = criticalArtifacts(dirs);
    const request = JSON.parse(readFileSync(artifacts.request, "utf8"));
    const proof = JSON.parse(readFileSync(artifacts.proof, "utf8"));
    assert.equal(proof.keyReference, authority.keyReference);
    const verified = verifyCriticalActionApprovalRequest({
      request, trustPolicy: authority, proof, expectedCandidate: observed, expectedAction: request.action,
    });
    assert.equal(verified.verified, true, "the proof produced by authorize-critical must verify against the request it built in the same call");

    // Temp signing artifacts are cleaned up; only the durable request/proof remain.
    assert.equal(existsSync(artifacts.intent), false);
    assert.equal(existsSync(artifacts.signature), false);
  } finally {
    cleanup(dirs);
  }
});

/* ------------------------------------------------------------------------- *
 * PHX-WP-PUBLICATION-UNIFICATION -- ADR-0056 named publication's non-migration
 * onto the shared `pipeline.po-approval-proof.v1` contract as its own recorded
 * follow-up ("two shapes now exist where one would be better"). At THIS layer
 * -- the human-terminal signing ceremony `po-human-approval.mjs` owns -- kind
 * "publication" was already composed by the exact same `criticalApprovalRequest`
 * call site as "push"/"deploy" (see `CRITICAL_COMMAND_KINDS` and the "prepare-critical
 * keeps composing push/deploy/publication requests exactly as before" test above);
 * nothing here special-cases the kind. What was missing was proof that the FULL
 * sign+verify round trip -- not just request composition -- is byte-identical for
 * "publication": this test is the "publication" twin of "authorize-critical prepares
 * and signs in ONE invocation..." above, same assertions, same shape.
 * ------------------------------------------------------------------------- */
test("authorize-critical round-trips kind publication exactly like push: one invocation prepares and signs, and the proof verifies against the request built in that same call", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = fixtureDirs();
  try {
    writeFileSync(join(dirs.repoRoot, "plan.md"), "plan bytes\n");
    writeFileSync(join(dirs.repoRoot, "spec.md"), "spec bytes\n");
    const { authority } = keyFixture(dirs.directory);
    const observed = { commit: "d".repeat(40), tree: "e".repeat(40) };
    const subjectSha256 = "a".repeat(64);
    const confirmations = [];
    const dependencies = disclosureChannel({
      observeCandidate: () => observed,
      readConfirmation: (prompt) => { confirmations.push(prompt); return "approve"; },
    });
    const result = runHumanApproval(["authorize-critical", ...criticalRequestArgs(dirs, { kind: "publication", subjectSha256 })], dependencies);
    assert.equal(result.ok, true);
    assert.equal(result.code, "PO-HUMAN-CRITICAL-AUTHORIZATION-READY");
    assert.deepEqual(result.candidate, observed);
    assert.equal(result.action.kind, "publication");
    assert.equal(result.action.subjectSha256, subjectSha256);

    assert.equal(confirmations.length, 1, "authorize-critical must show exactly one disclosure before signing (C66-SIGNONCE: the passphrase is the human act)");
    assert.match(confirmations[0], new RegExp(subjectSha256, "u"), "the confirmation must state the exact subject being authorized");
    assert.match(confirmations[0], /does NOT cover/u, "the confirmation must state the approval's bounds (ADR-0061 Decision 4)");

    const artifacts = criticalArtifacts(dirs, "publication");
    const request = JSON.parse(readFileSync(artifacts.request, "utf8"));
    const proof = JSON.parse(readFileSync(artifacts.proof, "utf8"));
    assert.equal(proof.schema, "pipeline.po-approval-proof.v1", "publication's proof uses the exact same shared schema as push/deploy");
    assert.equal(proof.keyReference, authority.keyReference);
    const verified = verifyCriticalActionApprovalRequest({
      request, trustPolicy: authority, proof, expectedCandidate: observed, expectedAction: request.action,
    });
    assert.equal(verified.verified, true, "the proof produced by authorize-critical for kind publication must verify against the request it built in the same call");

    // Temp signing artifacts are cleaned up; only the durable request/proof remain.
    assert.equal(existsSync(artifacts.intent), false);
    assert.equal(existsSync(artifacts.signature), false);
  } finally {
    cleanup(dirs);
  }
});

/* C18-11 (AC-262): every critical signing kind mirrors request, proof, authority and
 * signer into this repository's scratch/ directory, exactly as the push kind does, so the
 * agent can read what the PO signed without the PO pasting it into the chat. The mirror is
 * a copy: the PO key directory stays the authority. */
for (const kind of ["deploy", "publication", "release-preflight", "feature-package-reconcile"]) {
  test(`C18-11: authorize-critical kind ${kind} mirrors request, proof, authority and signer into scratch/ as byte-equal copies`, { skip: REQUIRES_OPENSSL }, () => {
    const dirs = fixtureDirs();
    try {
      writeFileSync(join(dirs.repoRoot, "plan.md"), "plan bytes\n");
      writeFileSync(join(dirs.repoRoot, "spec.md"), "spec bytes\n");
      keyFixture(dirs.directory);
      const result = runHumanApproval(["authorize-critical", ...criticalRequestArgs(dirs, { kind })], {
        observeCandidate: () => ({ commit: "d".repeat(40), tree: "e".repeat(40) }),
        readConfirmation: () => "approve",
      });
      assert.equal(result.ok, true);
      const fp = repositoryFingerprintFor(dirs.repoRoot);
      const mirror = Object.fromEntries(["request", "proof", "authority", "signer"].map(name =>
        [name, join(dirs.repoRoot, "scratch", `critical-${kind}-${name}-${fp}.json`)]));
      assert.deepEqual(result.paths, mirror, "the result names the scratch mirror, not the key directory");
      const source = criticalArtifacts(dirs, kind);
      assert.equal(readFileSync(mirror.request, "utf8"), readFileSync(source.request, "utf8"));
      assert.equal(readFileSync(mirror.proof, "utf8"), readFileSync(source.proof, "utf8"));
      assert.equal(readFileSync(mirror.signer, "utf8"), readFileSync(source.signer, "utf8"));
      assert.equal(readFileSync(mirror.authority, "utf8"), readFileSync(join(dirs.directory, "trust-policy.json"), "utf8"));
      assert.deepEqual(result.externalPaths, { request: source.request, proof: source.proof, authority: join(dirs.directory, "trust-policy.json") },
        "the PO key directory stays the authority");
    } finally {
      cleanup(dirs);
    }
  });
}

test("authorize-critical never signs a stale request left in the external directory: it overwrites it with the request it just built and signs THAT one (the failure mode ADR-0061 removes)", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = fixtureDirs();
  try {
    writeFileSync(join(dirs.repoRoot, "plan.md"), "plan bytes\n");
    writeFileSync(join(dirs.repoRoot, "spec.md"), "spec bytes\n");
    const { authority } = keyFixture(dirs.directory);
    const observed = { commit: "d".repeat(40), tree: "e".repeat(40) };

    // Simulate exactly the failure mode ADR-0061's backlog item describes: an
    // EARLIER, unrelated preparation (a different subject/expiry -- as if for a
    // different push) left a stale request sitting at the fixed artifact path.
    const staleSubjectSha256 = "b".repeat(64);
    const staleRequest = runHumanApproval([
      "prepare-critical", ...criticalRequestArgs(dirs, { subjectSha256: staleSubjectSha256, expiresAt: "2030-01-01T00:00:00.000Z" }),
    ], { observeCandidate: () => observed });
    assert.equal(readFileSync(criticalArtifacts(dirs).request, "utf8").includes(staleSubjectSha256), true, "the stale request must actually be on disk before authorize-critical runs");

    // Now authorize-critical runs for the REAL, current subject. It must bind
    // to and sign ONLY the request it builds in this call -- never the stale
    // one already sitting at the same path.
    const currentSubjectSha256 = "c".repeat(64);
    const confirmations = [];
    const result = runHumanApproval([
      "authorize-critical", ...criticalRequestArgs(dirs, { subjectSha256: currentSubjectSha256 }),
    ], disclosureChannel({
      observeCandidate: () => observed,
      readConfirmation: (prompt) => { confirmations.push(prompt); return "approve"; },
    }));
    assert.equal(result.action.subjectSha256, currentSubjectSha256, "the signed action must be the current call's subject, never the stale one");
    assert.match(confirmations[0], new RegExp(currentSubjectSha256, "u"), "the human must be shown the CURRENT subject, not the stale one");
    assert.doesNotMatch(confirmations[0], new RegExp(staleSubjectSha256, "u"), "the stale subject must never appear in what the human is asked to confirm");

    const request = JSON.parse(readFileSync(criticalArtifacts(dirs).request, "utf8"));
    assert.equal(request.action.subjectSha256, currentSubjectSha256, "the request file on disk must have been overwritten with the current call's request");
    assert.notEqual(request.approvalIntent.sha256, staleRequest.intentSha256, "the signed intent digest must differ from the stale request's own digest");

    const proof = JSON.parse(readFileSync(criticalArtifacts(dirs).proof, "utf8"));
    const verifiedCurrent = verifyCriticalActionApprovalRequest({
      request, trustPolicy: authority, proof, expectedCandidate: observed, expectedAction: request.action,
    });
    assert.equal(verifiedCurrent.verified, true, "the proof must verify against the CURRENT request");

    // The decisive negative check: the proof must NOT verify against the stale
    // subject -- if it did, authorize-critical would have reproduced exactly
    // the bug ADR-0061 exists to remove (a stale request silently signed).
    const staleAction = { ...request.action, subjectSha256: staleSubjectSha256 };
    const verifiedStale = verifyCriticalActionApprovalRequest({
      request: { ...request, action: staleAction }, trustPolicy: authority, proof, expectedCandidate: observed, expectedAction: staleAction,
    });
    assert.equal(verifiedStale.verified, false, "the proof must not verify against the stale request's subject");
  } finally {
    cleanup(dirs);
  }
});

test("C66-SIGNONCE: approve-critical with a passphrase-protected key reads no typed word either; the disclosure precedes OpenSSL and a passphrase never entered writes no proof (fixtureDirs variant)", () => {
  const dirs = fixtureDirs();
  try {
    writeFileSync(join(dirs.repoRoot, "plan.md"), "plan bytes\n");
    writeFileSync(join(dirs.repoRoot, "spec.md"), "spec bytes\n");
    const observed = { commit: "d".repeat(40), tree: "e".repeat(40) };
    runHumanApproval(["prepare-critical", ...criticalRequestArgs(dirs)], { observeCandidate: () => observed });
    keyFixture(dirs.directory);
    const events = [];
    const stop = c66StopAtPassphrase();
    const dependencies = disclosureChannel({
      observeCandidate: () => observed,
      readConfirmation: (chunk) => { events.push({ kind: "disclosure", chunk }); return "nope"; },
      spawn: (executable, args, options) => { if (executable === "openssl" && Array.isArray(args) && args[0] === "pkeyutl") events.push({ kind: "sign" }); return stop(executable, args, options); },
    });
    assert.throws(
      () => runHumanApproval(["approve-critical", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--kind", "push"], dependencies),
      new RegExp(C66_PASSPHRASE_NOT_ENTERED, "u"),
    );
    assert.deepEqual(events.map((event) => event.kind), ["disclosure", "sign"], "one disclosure, then the passphrase prompt");
    assert.doesNotMatch(events[0].chunk, /type exactly/iu);
    const artifacts = criticalArtifacts(dirs);
    assert.equal(existsSync(artifacts.proof), false);
    assert.equal(existsSync(artifacts.intent), false);
    // The request was written by prepare-critical; no signature/proof follows a passphrase never entered.
    assert.equal(existsSync(artifacts.request), true);
  } finally {
    cleanup(dirs);
  }
});

/* ====================================================================== *
 * R7-6-T (Spec section 22.6, R7-6, rows T14/T15): the `sign-intent`-level
 * signing-readiness contract, pinned as executable tests. RED BY DESIGN: these
 * cases describe behaviour `sign-intent` does not have yet (a pre-prompt probe,
 * typed results, a hardened spawn); the fix follows in R7-6-F. Only the part of
 * R7-6d that `sign-intent` itself owns (its own pre-prompt probe, defence in
 * depth) is covered here; install / bootstrap / prepare-for-signature are not.
 *
 * Safety of this block, by construction:
 *  - Every OpenSSL the flow starts is a stub: either the injectable
 *    `dependencies.spawn` seam (a spy that answers immediately) or, in exactly
 *    two cases, a real lookup that can only reach a decoy/empty PATH. No stub
 *    ever prompts, so no case can block on a passphrase.
 *  - Every confirmation is the injected `readConfirmation`, which answers at once
 *    and is counted, so "before any prompt" is measurable and stdin is never read.
 *  - Keys are throwaway node:crypto fixture keys, unencrypted, in per-test temp
 *    directories removed by the test (never the PO's key directory, never a real
 *    key, never a passphrase). Where a case needs a key that must never be
 *    opened, the file holds a non-key trap string instead.
 *  - Homes, git-common-dirs and key directories are injected per test, so the real
 *    machine plane, the real repository store and the real `.git` are never read.
 *
 * Result surface: the spec fixes the closed fields (findingId, status, cause,
 * repair) and the cause classes, not whether `sign-intent` throws or returns the
 * typed result, so these cases look for the finding on whichever surface
 * (returned value, thrown error and its properties) carries it.
 * ====================================================================== */
import fsNamespace, { chmodSync, copyFileSync, linkSync, readdirSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { isAbsolute, relative } from "node:path";
import { verify as cryptoVerify } from "node:crypto";

const R76_SELF = fileURLToPath(new URL("./po-human-approval.mjs", import.meta.url));
const R76_STDERR_FIRST = "stub-openssl: simulated failure R76";
const R76_TRAP = "R76-TRAP-PRIVATE-KEY-BYTES-MUST-NEVER-BE-OPENED";
const R76_CLASSES = ["openssl-not-on-path", "openssl-no-ed25519", "key-directory-unset", "key-directory-missing", "key-directory-unreadable", "key-anchor-mismatch"];
const R76_INTENT = createHash("sha256").update("r7-6-t sign-intent fixture").digest("hex");

function r76Collect(root) {
  const seen = new Set();
  const objects = [];
  const strings = [];
  const walk = (value, depth) => {
    if (value === null || value === undefined || depth > 6) return;
    if (typeof value === "string") { strings.push(value); return; }
    if (typeof value === "number" || typeof value === "boolean") { strings.push(String(value)); return; }
    if (typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    objects.push(value);
    if (value instanceof Error) { strings.push(String(value.message)); walk(value.cause, depth + 1); }
    for (const key of Object.keys(value)) walk(value[key], depth + 1);
  };
  walk(root, 0);
  return { objects, strings };
}
function r76Outcome(fn) {
  try { return { threw: false, value: fn() }; } catch (error) { return { threw: true, error }; }
}
const r76Surface = (outcome) => (outcome.threw ? outcome.error : outcome.value);
const r76Text = (outcome) => r76Collect(r76Surface(outcome)).strings.join("\n");
function r76Describe(outcome) {
  if (outcome.threw) return `threw: ${String(outcome.error?.message).slice(0, 160)}`;
  let shown;
  try { shown = JSON.stringify(outcome.value); } catch { shown = String(outcome.value); }
  return `returned: ${String(shown).slice(0, 160)}`;
}
function r76Finding(outcome, cls) {
  const { objects } = r76Collect(r76Surface(outcome));
  return objects.find((candidate) => typeof candidate.cause === "string" && candidate.cause.startsWith(cls)) ?? null;
}
function r76AnyFinding(outcome) {
  const { objects } = r76Collect(r76Surface(outcome));
  return objects.find((candidate) => typeof candidate.cause === "string" && R76_CLASSES.some((cls) => candidate.cause.startsWith(cls))) ?? null;
}
function r76AssertTyped(outcome, { cls, findingId, status }) {
  const finding = r76Finding(outcome, cls);
  assert.ok(finding, `R7-6: a typed '${cls}' result with the closed fields findingId/status/cause/repair is required; observed ${r76Describe(outcome)}`);
  assert.equal(finding.findingId, findingId);
  assert.equal(finding.status, status);
  assert.ok(finding.repair !== undefined && finding.repair !== null && finding.repair !== "", `a non-ok '${cls}' result must carry a repair (typed repair rule, spec 22.0)`);
  assert.deepEqual(R76_CLASSES.filter((other) => other !== cls && finding.cause.includes(other)), [], "the cause begins with exactly one class");
  return finding;
}
function r76AssertSetAction(finding) {
  assert.match(JSON.stringify(finding.repair), /set-po-key-directory/u);
  assert.equal(finding.repair.mutation, true);
  assert.equal(finding.repair.requiresConfirmation, false);
}

/** A stub OpenSSL behind the `dependencies.spawn` seam. It answers at once, never
 * prompts, and records every call (arguments, spawn options, whether a PO key path
 * was among the arguments). `healthy` really signs/verifies with node:crypto so a
 * correct implementation can complete the whole flow against it. */
function r76Spy(mode = "healthy", events = []) {
  const calls = [];
  const spawn = (executable, args = [], options = {}) => {
    const a = args.map(String);
    const touchesPoKey = a.some((entry) => /po-private\.pem/u.test(entry));
    calls.push({ executable, args: a, options, touchesPoKey });
    events.push({ kind: "spawn", touchesPoKey });
    const flag = (name) => { const index = a.indexOf(name); return index >= 0 ? a[index + 1] : undefined; };
    const isSign = a[0] === "pkeyutl" && a.includes("-sign");
    const isVerify = a[0] === "pkeyutl" && a.includes("-verify");
    if (mode === "not-on-path") return { status: null, error: Object.assign(new Error("spawn openssl ENOENT"), { code: "ENOENT" }) };
    if (mode === "fail-all") return { status: 87, stdout: "", stderr: `${R76_STDERR_FIRST}\n${"x".repeat(5000)}` };
    if (mode === "sign-nonzero" && isSign) return { status: 1, stdout: "", stderr: "pkeyutl: signing failed\n" };
    if (mode === "no-rawin" && isSign && a.includes("-rawin")) return { status: 1, stdout: "", stderr: "pkeyutl: Unknown option: -rawin\n" };
    if (mode === "verify-fails" && isVerify) return { status: 1, stdout: "", stderr: "Signature Verification Failure\n" };
    if (mode === "signing-spawn-fails" && isSign && touchesPoKey) return { status: 53, stdout: "", stderr: "" };
    try {
      if (isSign) {
        // TR-S1-T3: an encrypted key is opened with the `-passin pass:<x>` the central lever appended.
        const passin = flag("-passin");
        const keyPem = readFileSync(flag("-inkey"));
        writeFileSync(flag("-out"), sign(null, readFileSync(flag("-in")), createPrivateKey(passin === undefined ? keyPem : { key: keyPem, format: "pem", passphrase: passin.replace(/^pass:/u, "") })));
        return { status: 0, stdout: "", stderr: "" };
      }
      if (isVerify) {
        const verified = cryptoVerify(null, readFileSync(flag("-in")), createPublicKey(readFileSync(flag("-inkey"))), readFileSync(flag("-sigfile")));
        return { status: verified ? 0 : 1, stdout: verified ? "Signature Verified Successfully\n" : "", stderr: "" };
      }
      if (a[0] === "genpkey") {
        const { privateKey } = generateKeyPairSync("ed25519", { privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
        writeFileSync(flag("-out"), privateKey);
        return { status: 0, stdout: "", stderr: "" };
      }
      if (a[0] === "pkey" && a.includes("-pubout")) {
        writeFileSync(flag("-out"), createPublicKey(createPrivateKey(readFileSync(flag("-in"), "utf8"))).export({ type: "spki", format: "pem" }));
        return { status: 0, stdout: "", stderr: "" };
      }
    } catch (error) {
      return { status: 1, stdout: "", stderr: `stub-openssl: ${error?.code ?? "error"}\n` };
    }
    return { status: 0, stdout: "OpenSSL 3.0.0 (r7-6-t stub)\n", stderr: "" };
  };
  return { spawn, calls, events };
}

/** One isolated machine: repo + external key directory (fixtureDirs), a fixture home
 * carrying the machine-wide plane, and an empty fixture git-common-dir. `plane` is
 * null (no machine-wide value), "own" (this fixture's key directory) or a path. */
function r76Env({ plane = null, keyDirectoryOutsideEveryRepository = false } = {}) {
  const dirs = fixtureDirs();
  if (keyDirectoryOutsideEveryRepository) {
    // ALF-B5-AC256 (QG-04): fixtureDirs() keeps the key directory under this checkout's own scratch/ (a repository
    // working tree), where the signing spawn's working directory cannot be "outside every repository". A PO key
    // directory lies outside every repository in production (set-po-key-directory refuses one inside), so the one
    // case that asserts that placement opts into an OS-temporary key directory. Every other case is unchanged.
    rmSync(dirs.directory, { recursive: true, force: true });
    dirs.directory = outsideRepositoryTemp("r76-key-");
  }
  const home = outsideRepositoryTemp("r76-home-");
  writeMachinePlane({
    schema: MACHINE_PLANE_SCHEMA, poKeyDirectory: plane === "own" ? dirs.directory : plane,
    pushApprovalDefault: "chat", routing: null, language: null, session: null, usage: null,
    updatedAt: new Date().toISOString(),
  }, { homedirFn: () => home });
  return { dirs, home, common: repoScopeCommonDirFixture(), events: [] };
}
function r76Release(env) {
  cleanup(env.dirs);
  rmSync(env.home, { recursive: true, force: true });
  rmSync(env.common, { recursive: true, force: true });
}
/** Throwaway fixture keypair in the env's key directory plus a matching committed trust anchor. */
function r76KeyFixture(env, extraRepoRoots = []) {
  const { authority } = keyFixture(env.dirs.directory);
  for (const root of [env.dirs.repoRoot, ...extraRepoRoots]) declareTrustAnchor(root, authority);
  return authority;
}
function r76Sign(env, spy, { useFlag = true, platform, repoRoot } = {}) {
  const argv = ["sign-intent", "--repo-root", repoRoot ?? env.dirs.repoRoot, ...(useFlag ? ["--directory", env.dirs.directory] : []), "--intent-sha256", R76_INTENT];
  const dependencies = {
    readConfirmation: (prompt) => { env.events.push({ kind: "prompt", prompt }); return "approve"; },
    homedirFn: () => env.home,
    gitCommonDirFn: () => env.common,
    ...(spy ? { spawn: spy.spawn } : {}),
    ...(platform ? { platform } : {}),
  };
  return withEnvDirectory(undefined, () => r76Outcome(() => runHumanApproval(argv, dependencies)));
}
const r76Prompts = (env) => env.events.filter((event) => event.kind === "prompt").length;
const r76KeyPathSpawns = (spy) => spy.calls.filter((call) => call.touchesPoKey);
function r76WithPath(value, fn) {
  const key = Object.keys(process.env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
  const had = Object.hasOwn(process.env, key);
  const previous = process.env[key];
  process.env[key] = value;
  try { return fn(); } finally { if (had) process.env[key] = previous; else delete process.env[key]; }
}
/** Filesystem spy for "a trap private key is never opened": wraps readFileSync/openSync
 * (what po-human-approval.mjs reads files through) for the duration of `fn`. */
function r76WithPrivateKeyReadSpy(fn) {
  const opened = [];
  const originals = { readFileSync: fsNamespace.readFileSync, openSync: fsNamespace.openSync };
  const watch = (name) => function watched(path, ...rest) {
    if (/po-private\.pem/u.test(String(path))) opened.push(name);
    return originals[name].call(this, path, ...rest);
  };
  fsNamespace.readFileSync = watch("readFileSync");
  fsNamespace.openSync = watch("openSync");
  syncBuiltinESMExports();
  try { return { result: fn(), opened }; } finally { Object.assign(fsNamespace, originals); syncBuiltinESMExports(); }
}
function r76OutsideEveryRepository(directory, fixtureRepoRoot) {
  try {
    let current = realpathSync(directory);
    const relation = relative(realpathSync(fixtureRepoRoot), current);
    if (relation === "" || (!relation.startsWith("..") && !isAbsolute(relation))) return false;
    for (;;) {
      if (existsSync(join(current, ".git"))) return false;
      const parent = dirname(current);
      if (parent === current) return true;
      current = parent;
    }
  } catch { return false; }
}
/** Makes `directory` unreadable to the current user, or reports that the host cannot
 * ("not-run", which the caller turns into a FAILURE, never a skip). */
function r76MakeUnreadable(directory) {
  const undo = [];
  try {
    if (process.platform === "win32") {
      const user = process.env.USERNAME;
      const who = user ? `${process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\` : ""}${user}` : null;
      if (who && spawnSync("icacls", [directory, "/deny", `${who}:(OI)(CI)(RD,REA)`], { stdio: "pipe" }).status === 0) {
        undo.push(() => spawnSync("icacls", [directory, "/remove:d", who, "/T"], { stdio: "pipe" }));
      }
    } else {
      chmodSync(directory, 0o000);
      undo.push(() => chmodSync(directory, 0o700));
    }
  } catch { /* the verification below decides */ }
  let created = false;
  try { readdirSync(directory); } catch { created = true; }
  return { created, restore: () => { for (const step of undo.reverse()) { try { step(); } catch { /* best effort */ } } } };
}

test("R7-6a(i): with the machine-wide key directory set and no repository value, a second repository on the same machine resolves it with no --directory", () => {
  const first = r76Env({ plane: "own" });
  const second = { dirs: fixtureDirs(), home: first.home, common: repoScopeCommonDirFixture(), events: [] };
  try {
    r76KeyFixture(first, [second.dirs.repoRoot]);
    for (const env of [first, second]) {
      const outcome = r76Sign(env, r76Spy("healthy", env.events), { useFlag: false });
      assert.equal(outcome.threw, false, `the machine-wide value must resolve the key directory; observed ${r76Describe(outcome)}`);
      assert.equal(outcome.value.code, "PO-HUMAN-SIGN-INTENT-READY");
      assert.equal(realpathSync(dirname(outcome.value.paths.proof)), realpathSync(first.dirs.directory));
    }
  } finally {
    cleanup(second.dirs);
    rmSync(second.common, { recursive: true, force: true });
    r76Release(first);
  }
});

test("R7-6a(ii): with the machine-wide and the repository value both unset the result is the typed SIGN-KEY-DIRECTORY-UNSET with the set-po-key-directory setup action", () => {
  const env = r76Env({ plane: null });
  const spy = r76Spy("healthy", env.events);
  try {
    const outcome = r76Sign(env, spy, { useFlag: false });
    assert.match(r76Text(outcome), /SIGN-KEY-DIRECTORY-UNSET/u, `observed ${r76Describe(outcome)}`);
    const finding = r76AssertTyped(outcome, { cls: "key-directory-unset", findingId: "po-key-directory", status: "repairable" });
    r76AssertSetAction(finding);
    assert.equal(spy.calls.length, 0, "no process is started when there is no key directory to check");
    assert.equal(r76Prompts(env), 0);
  } finally { r76Release(env); }
});

test("R7-6b(i): a spawn that cannot find openssl yields the typed openssl-not-on-path result before any prompt and no process receives a key path", () => {
  const env = r76Env();
  const spy = r76Spy("not-on-path", env.events);
  try {
    r76KeyFixture(env);
    const outcome = r76Sign(env, spy);
    const finding = r76AssertTyped(outcome, { cls: "openssl-not-on-path", findingId: "signing-toolchain", status: "attended" });
    assert.match(JSON.stringify(finding.repair), /PATH/u, "the generic repair names the PATH of the signing terminal");
    assert.equal(r76Prompts(env), 0, "the typed result ends the command before any prompt");
    assert.deepEqual(r76KeyPathSpawns(spy), [], "no process may be started with a key path");
  } finally { r76Release(env); }
});

// C70-Q2 (X3, AC-264): under the Codex sandbox profile `:workspace` a spawnSync with the default stdin PIPE reports EPERM for a
// child that ran, so the readiness probe reported "openssl not on PATH". The real openssl spawn goes through the sync-process
// helper (stdin `ignore`) when the caller names no stdio; an explicit stdio is passed through unchanged, so the passphrase spawn
// (`runOpenssl`, stdio "inherit") is untouched.
/** A PATH directory holding a fake `openssl` that prints the kind of its standard input (shell builtins only). */
function q2FakeOpensslDirectory() {
  const directory = outsideRepositoryTemp("q2-fake-openssl-");
  writeFileSync(join(directory, "openssl"), "#!/bin/sh\nif [ -c /dev/stdin ]; then echo closed; elif [ -p /dev/stdin ] || [ -S /dev/stdin ]; then echo pipe; else echo other; fi\n", { mode: 0o755 });
  return directory;
}
test("C70-Q2-1: the real openssl spawn gets a closed stdin when the caller names no stdio", { skip: process.platform === "win32" }, () => {
  const directory = q2FakeOpensslDirectory();
  try {
    const result = r76WithPath(directory, () => spawnOpenssl(["version"], { encoding: "utf8" }, {}));
    assert.equal(result.status, 0, JSON.stringify({ error: result.error?.code, stderr: result.stderr }));
    assert.equal(String(result.stdout).trim(), "closed", "the child's stdin is /dev/null (stdio ignore), not a pipe");
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
test("C70-Q2-2: an explicit stdio is passed through to the real openssl spawn unchanged", { skip: process.platform === "win32" }, () => {
  const directory = q2FakeOpensslDirectory();
  try {
    const result = r76WithPath(directory, () => spawnOpenssl(["version"], { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }, {}));
    assert.equal(result.status, 0, JSON.stringify({ error: result.error?.code, stderr: result.stderr }));
    assert.equal(String(result.stdout).trim(), "pipe", "an explicit stdio is the caller's own choice and is not replaced");
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
test("C70-Q2-3: the readiness probe names no stdio, while the passphrase signing spawn still inherits the terminal", () => {
  const env = r76Env();
  const spy = r76Spy("healthy", env.events);
  try {
    r76KeyFixture(env);
    const outcome = r76Sign(env, spy);
    assert.equal(outcome.threw, false, `observed ${r76Describe(outcome)}`);
    const probe = spy.calls.filter((call) => !call.touchesPoKey);
    const signing = spy.calls.filter((call) => call.touchesPoKey);
    assert.ok(probe.some((call) => call.args[0] === "version"), "the readiness probe ran its version call");
    for (const call of probe) assert.equal(call.options.stdio, undefined, `probe call ${call.args[0]} must name no stdio so the real spawn closes stdin`);
    assert.ok(signing.length > 0, "the signing spawn ran");
    for (const call of signing) assert.deepEqual(call.options.stdio, ["ignore", "inherit", "inherit"], "the passphrase spawn keeps stdout/stderr inherit with stdin ignored (CI-77-3)");
  } finally { r76Release(env); }
});

/**
 * A PATH directory that lets the ceremony wrapper start git and holds nothing else. The wrapper cannot start
 * without git, which is why an empty PATH never reached the toolchain probe at all. On POSIX the git directory
 * of a system install also holds openssl, so the directory is a fresh one carrying only a link to the real git
 * executable; on native Windows the directory that holds git.exe is used as it is (Git for Windows keeps its
 * openssl in a different directory).
 */
function r76GitOnlyPathDirectory() {
  const key = Object.keys(process.env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
  const executable = process.platform === "win32" ? "git.exe" : "git";
  const found = String(process.env[key] ?? "").split(process.platform === "win32" ? ";" : ":")
    .find((entry) => entry !== "" && isAbsolute(entry) && existsSync(join(entry, executable)));
  assert.ok(found, "git must be reachable on the PATH of the test process: the ceremony wrapper starts it");
  if (process.platform === "win32") return { directory: found, created: false };
  const directory = fixtureTemp("r76-gitonly-path-");
  symlinkSync(realpathSync(join(found, executable)), join(directory, executable));
  return { directory, created: true };
}

// ALF-B5-AC256 (QG-04, Elephant decision E21): with an EMPTY PATH this case never reached the toolchain probe,
// because the ceremony wrapper could not start git (git could not start: spawnSync git ENOENT), and the premise
// "a PATH with no openssl ends the lookup" cannot be built by emptying the PATH on a host where git is
// reachable only through the PATH. The case is re-expressed with a PATH that holds git and no openssl, driven
// through the existing platform dependency on the win32 dialect (which searches only PATH entries and the
// Windows install roots and has no POSIX known-directory fallback, so the production resolver, were it used,
// would find no openssl.exe either). The lookup stays the real one: no spawn stub. Under the central key lever
// the spawn seam is the lever's own bare-name spawn, so the PATH is what makes openssl unreachable; the win32
// dialect alone is not sufficient. The typed result and the no-prompt assertions are unchanged. No production
// seam is added.
test("R7-6b(i), real lookup: with a PATH holding no openssl at all the same typed openssl-not-on-path result ends sign-intent before any prompt", () => {
  const env = r76Env();
  const gitOnly = r76GitOnlyPathDirectory();
  try {
    r76KeyFixture(env);
    const outcome = r76WithPath(gitOnly.directory, () => r76Sign(env, null, { platform: "win32" }));
    r76AssertTyped(outcome, { cls: "openssl-not-on-path", findingId: "signing-toolchain", status: "attended" });
    assert.equal(r76Prompts(env), 0);
  } finally { if (gitOnly.created) rmSync(gitOnly.directory, { recursive: true, force: true }); r76Release(env); }
});

/**
 * ALF-C-SIGN-ORDER2 (AC-258, item pipeline.signature-ceremony-requires-operator-work-and-breaks): the order of the
 * two refusals on `sign-intent --request`. A request is judged for what it is (malformed, non-binding, unsupported)
 * BEFORE the openssl toolchain is probed, so the operator is told the request-specific reason rather than a
 * toolchain symptom, and the failing request starts no process at all. A request that DOES bind still meets the
 * full readiness guarantee (fc56a4d5f) before any confirmation, publication or process holding a key path.
 */
test("ALF-C-SIGN-ORDER2-1: a non-binding --request with a failing toolchain stub gets its own request-specific refusal and starts no process", () => {
  const forged = adoptSignForged(adoptSignGenuineRequest(), (r) => { r.note = "extra"; }, {});
  const { dirs, scratchDir, seen, dependencies, argv } = adoptSignSession("order2-1", forged);
  const toolchain = r76Spy("not-on-path");
  try {
    const outcome = r76Outcome(() => runHumanApproval(argv, { ...dependencies, spawn: (executable, args) => { seen.spawns += 1; return toolchain.spawn(executable, args); } }));
    assert.equal(outcome.threw, true, `the request must be refused; observed ${r76Describe(outcome)}`);
    assert.match(outcome.error.message, ADOPT_NOT_BOUND, `the refusal must be the adoption-specific sentence, not a toolchain symptom; observed ${r76Describe(outcome)}`);
    assert.notEqual(outcome.error.code, "SIGN-READINESS-FAILED", "a non-binding request must not be reported as a toolchain failure");
    assert.equal(seen.spawns, 0, "a non-binding request must not even reach the openssl toolchain probe");
    assert.equal(toolchain.calls.length, 0);
    assert.equal(seen.confirmations, 0);
    assert.equal(existsSync(join(scratchDir, "adoption-proof-order2-1.json")), false);
    assert.equal(existsSync(join(scratchDir, "adoption-signer-order2-1.json")), false);
  } finally {
    cleanup(dirs);
  }
});

test("ALF-C-SIGN-ORDER2-2: a genuine --request with openssl not on PATH ends in SIGN-READINESS-FAILED (openssl-not-on-path) before any confirmation, publication or key-path process", () => {
  const { dirs, scratchDir, seen, dependencies, argv } = adoptSignSession("order2-2", adoptSignGenuineRequest());
  const toolchain = r76Spy("not-on-path");
  try {
    const outcome = r76Outcome(() => runHumanApproval(argv, { ...dependencies, spawn: (executable, args) => { seen.spawns += 1; return toolchain.spawn(executable, args); } }));
    assert.equal(outcome.threw, true, `the toolchain failure must end the command; observed ${r76Describe(outcome)}`);
    assert.equal(outcome.error.code, "SIGN-READINESS-FAILED");
    r76AssertTyped(outcome, { cls: "openssl-not-on-path", findingId: "signing-toolchain", status: "attended" });
    assert.ok(toolchain.calls.length > 0, "the readiness guarantee is kept: a request that binds still meets the toolchain probe");
    assert.deepEqual(r76KeyPathSpawns(toolchain), [], "no process may be started with a key path");
    assert.equal(seen.confirmations, 0, "the typed result ends the command before any confirmation");
    assert.equal(existsSync(join(scratchDir, "adoption-proof-order2-2.json")), false);
    assert.equal(existsSync(join(scratchDir, "adoption-signer-order2-2.json")), false);
  } finally {
    cleanup(dirs);
  }
});

test("R7-6b(iii): an openssl that fails the Ed25519 round trip (non-zero exit on sign, a signature that fails verification, no raw-sign support) yields the typed openssl-no-ed25519 result before any prompt", () => {
  for (const mode of ["sign-nonzero", "verify-fails", "no-rawin"]) {
    const env = r76Env();
    const spy = r76Spy(mode, env.events);
    try {
      r76KeyFixture(env);
      const outcome = r76Sign(env, spy);
      r76AssertTyped(outcome, { cls: "openssl-no-ed25519", findingId: "signing-toolchain", status: "attended" });
      assert.equal(r76Prompts(env), 0, `${mode}: no prompt`);
      assert.deepEqual(r76KeyPathSpawns(spy), [], `${mode}: no process may be started with a key path`);
    } finally { r76Release(env); }
  }
});

test("R7-6c: a failing openssl stub yields a typed result carrying the exit code and the stub's first stderr line, bounded and without any host path", () => {
  const env = r76Env();
  const spy = r76Spy("fail-all", env.events);
  try {
    r76KeyFixture(env);
    const outcome = r76Sign(env, spy);
    assert.ok(r76AnyFinding(outcome), `a typed result (one of the closed cause classes) is required; observed ${r76Describe(outcome)}`);
    const text = r76Text(outcome);
    assert.match(text, /\b87\b/u, "the exit code is reported");
    assert.ok(text.includes(R76_STDERR_FIRST), "the first stderr line is reported");
    assert.equal(text.includes("x".repeat(1000)), false, "the stderr head is bounded");
    for (const hostPath of [env.dirs.directory, env.dirs.repoRoot, tmpdir()]) assert.equal(text.includes(hostPath), false, "no unredacted host path");
    assert.equal(r76Prompts(env), 0);
    assert.deepEqual(r76KeyPathSpawns(spy), []);
  } finally { r76Release(env); }
});

test("R7-6c: a failing signing spawn reports its exit code", () => {
  const env = r76Env();
  const spy = r76Spy("signing-spawn-fails", env.events);
  try {
    r76KeyFixture(env);
    const outcome = r76Sign(env, spy);
    assert.equal(outcome.threw || outcome.value?.ok !== true, true, "a failed signing spawn never reports success");
    assert.match(r76Text(outcome), /\b53\b/u, `the signing spawn's exit code must be reported; observed ${r76Describe(outcome)}`);
  } finally { r76Release(env); }
});

test("R7-6d(iii) (sign-intent's own defence-in-depth probe): a probe spawn without any key path runs before the first prompt and before the signing spawn", () => {
  const env = r76Env();
  const spy = r76Spy("healthy", env.events);
  disclosureChannel(spy.spawn);
  try {
    r76KeyFixture(env);
    const outcome = r76Sign(env, spy);
    assert.equal(outcome.threw, false, `a healthy stub must let the whole flow complete; observed ${r76Describe(outcome)}`);
    const indexOf = (predicate) => env.events.findIndex(predicate);
    const probe = indexOf((event) => event.kind === "spawn" && !event.touchesPoKey);
    const prompt = indexOf((event) => event.kind === "prompt");
    const signing = indexOf((event) => event.kind === "spawn" && event.touchesPoKey);
    assert.ok(probe >= 0, "sign-intent must run its own probe (steps a to c) before the signing spawn");
    assert.ok(prompt >= 0 && signing >= 0, "the healthy flow still prompts once and signs once");
    assert.ok(probe < prompt, "the probe must run before the first prompt");
    assert.ok(probe < signing, "the probe must run before any process receives the key path");
  } finally { r76Release(env); }
});

test("R7-6e (static): no code path in po-human-approval.mjs hands the injectable spawn an executable other than the constant bare name openssl", () => {
  const source = [readFileSync(R76_SELF, "utf8"), readFileSync(join(dirname(R76_SELF), "po-human-approval-part-1.mjs"), "utf8"), readFileSync(join(dirname(R76_SELF), "po-human-approval-part-2.mjs"), "utf8"), readFileSync(join(dirname(R76_SELF), "po-human-approval-part-3.mjs"), "utf8")].join("\n");
  const code = source.replace(/\/\*[\s\S]*?\*\//gu, "").replace(/^\s*\/\/.*$/gmu, "");
  const constants = new Set([...code.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*["']openssl["']\s*;/gu)].map((match) => match[1]));
  const references = [...code.matchAll(/\bdependencies\.spawn\b/gu)];
  const violations = [];
  assert.ok(references.length >= 1, "the signing flow must spawn through the injectable seam");
  for (const reference of references) {
    const enclosing = [...code.slice(0, reference.index).matchAll(/function\s+([\w$]+)\s*\(([^)]*)\)/gu)].pop();
    for (const parameter of (enclosing?.[2] ?? "").split(",").map((entry) => entry.trim().split("=")[0].trim())) {
      if (/^(executable|exe|exec|file|binary|bin|program|cmd|tool|openssl\w*)$/iu.test(parameter)) {
        violations.push(`${enclosing[1]}() takes an executable parameter '${parameter}', so a caller can hand the spawn another executable`);
      }
    }
    const immediate = /^\s*\?\?\s*spawnSync\s*\)\s*\(\s*([^,)]+?)\s*,/u.exec(code.slice(reference.index + reference[0].length));
    if (immediate && !(/^["']openssl["']$/u.test(immediate[1]) || constants.has(immediate[1]))) {
      violations.push(`a spawn is called with first argument '${immediate[1]}', not the constant bare name openssl`);
    }
  }
  if (/openssl\.(?:exe|com)\b/iu.test(code) || /["'`][^"'`\n]*[\\/]openssl["'`]/iu.test(code)) violations.push("an absolute or extension-qualified openssl path appears in code");
  if (/PIPELINE_[A-Z_]*(?:OPENSSL|SIGN\w*)_(?:PATH|BIN|EXE\w*)|\b(?:opensslPath|signingExecutable\w*)\b/u.test(code)) violations.push("a setting or variable that carries a signing-executable value appears in code");
  assert.deepEqual(violations, [], "R7-6e: the Pipeline chooses no signing executable");
});

test("R7-6e (dynamic): every spawn of sign-intent and its probe runs from an explicit working directory outside every repository, and the signing spawn from the PO key directory", () => {
  const env = r76Env({ keyDirectoryOutsideEveryRepository: true });
  const spy = r76Spy("healthy", env.events);
  try {
    r76KeyFixture(env);
    const outcome = r76Sign(env, spy);
    assert.equal(outcome.threw, false, `observed ${r76Describe(outcome)}`);
    assert.ok(spy.calls.some((call) => !call.touchesPoKey), "the probe must spawn too");
    for (const call of spy.calls) {
      const cwd = call.options?.cwd;
      assert.equal(typeof cwd, "string", `a spawn without an explicit cwd inherits the process's directory: ${call.args.slice(0, 2).join(" ")}`);
      assert.ok(isAbsolute(cwd), "the working directory is absolute");
      assert.ok(r76OutsideEveryRepository(cwd, env.dirs.repoRoot), "the working directory lies outside every repository working tree");
    }
    for (const call of r76KeyPathSpawns(spy)) assert.equal(realpathSync(call.options.cwd), realpathSync(env.dirs.directory), "the signing spawn runs from the PO key directory");
  } finally { r76Release(env); }
});

test("R7-6e (dynamic, win32 dialect): every spawn carries NoDefaultCurrentDirectoryInExePath in its child environment and keeps the PATH of the signing terminal", () => {
  const env = r76Env();
  const spy = r76Spy("healthy", env.events);
  try {
    r76KeyFixture(env);
    const outcome = r76Sign(env, spy, { platform: "win32" });
    assert.equal(outcome.threw, false, `observed ${r76Describe(outcome)}`);
    assert.ok(spy.calls.some((call) => !call.touchesPoKey), "the probe must spawn too");
    const pathKey = Object.keys(process.env).find((name) => name.toUpperCase() === "PATH");
    for (const call of spy.calls) {
      const childEnv = call.options?.env;
      assert.equal(typeof childEnv, "object", "an explicit child environment is required");
      assert.ok(childEnv !== null && typeof childEnv.NoDefaultCurrentDirectoryInExePath === "string" && childEnv.NoDefaultCurrentDirectoryInExePath !== "", "NoDefaultCurrentDirectoryInExePath must be set");
      const childPath = Object.entries(childEnv).find(([name]) => name.toUpperCase() === "PATH")?.[1];
      assert.equal(childPath, process.env[pathKey], "the PATH of the signing terminal stays the only source of the lookup");
    }
  } finally { r76Release(env); }
});

test("R7-6e (dynamic): the signing flow only ever names the constant bare executable openssl", () => {
  const env = r76Env();
  const spy = r76Spy("healthy", env.events);
  try {
    r76KeyFixture(env);
    const outcome = r76Sign(env, spy);
    assert.equal(outcome.threw, false, `observed ${r76Describe(outcome)}`);
    assert.ok(spy.calls.length > 0);
    assert.deepEqual([...new Set(spy.calls.map((call) => call.executable))], ["openssl"]);
  } finally { r76Release(env); }
});

test("R7-6e (dynamic, decoy): a decoy openssl in the repository root and in the PO key directory is never started when sign-intent runs from the repository root with the real lookup", { skip: process.platform === "win32" ? "win32-known residual (PO decision R 2026-10-07): libuv resolves a bare name in the child cwd before PATH; the signing spawn's cwd is the PO key directory" : false }, () => {
  const env = r76Env();
  const aux = fixtureTemp("r76-decoy-aux-");
  const startCwd = process.cwd();
  const previous = { options: process.env.NODE_OPTIONS, marker: process.env.R76_MARKER };
  try {
    r76KeyFixture(env);
    const marker = join(aux, "started.txt");
    const hook = join(aux, "marker.cjs");
    // win32 decoys are copies of the node binary (a bare-name lookup only starts a real PE
    // file); the preload hook records the start and exits at once, so nothing can prompt.
    writeFileSync(hook, 'require("node:fs").appendFileSync(process.env.R76_MARKER, "decoy-started\\n");\nprocess.exit(0);\n');
    const plant = (root, source) => {
      if (process.platform === "win32") {
        const exe = join(root, "openssl.exe");
        try { linkSync(source, exe); } catch { copyFileSync(source, exe); }
        try { linkSync(exe, join(root, "openssl.com")); } catch { copyFileSync(exe, join(root, "openssl.com")); }
        return exe;
      }
      writeFileSync(join(root, "openssl"), `#!/bin/sh\nprintf 'decoy-started\\n' >> "$R76_MARKER"\nexit 0\n`);
      chmodSync(join(root, "openssl"), 0o755);
      return source;
    };
    const planted = plant(env.dirs.repoRoot, process.execPath);
    plant(env.dirs.directory, planted);
    // The PO's signing terminal has the default lookup (current directory first); an ambient
    // NoDefaultCurrentDirectoryInExePath in THIS process would make the case vacuous, so it is
    // removed for the real run and restored right after it.
    previous.nodefault = process.env.NoDefaultCurrentDirectoryInExePath;
    delete process.env.NoDefaultCurrentDirectoryInExePath;
    process.env.R76_MARKER = marker;
    // Positive control: started by its explicit path, the planted decoy must leave its marker, or
    // this case could never fail (a vacuous pass is the failure mode of a decoy test).
    spawnSync(process.platform === "win32" ? planted : join(env.dirs.repoRoot, "openssl"), ["version"], { stdio: "pipe" });
    assert.equal(existsSync(marker), true, "harness defect: the planted decoy cannot report that it ran");
    rmSync(marker, { force: true });
    process.chdir(env.dirs.repoRoot);
    const outcome = r76Sign(env, null);
    assert.equal(process.env.NODE_OPTIONS, previous.options, "the decoy fixture preserves inherited Node preload options");
    if (previous.nodefault === undefined) delete process.env.NoDefaultCurrentDirectoryInExePath; else process.env.NoDefaultCurrentDirectoryInExePath = previous.nodefault;
    process.chdir(startCwd);
    assert.equal(existsSync(marker), false, `a decoy openssl was started (sign-intent ${r76Describe(outcome)})`);
  } finally {
    process.chdir(startCwd);
    for (const [name, value] of [["R76_MARKER", previous.marker]]) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    rmSync(aux, { recursive: true, force: true });
    r76Release(env);
  }
});

test("R7-6f(i): a key directory whose public key matches the committed trust anchor yields ok: the probe passes and signing proceeds", () => {
  const env = r76Env();
  const spy = r76Spy("healthy", env.events);
  disclosureChannel(spy.spawn);
  try {
    r76KeyFixture(env);
    const outcome = r76Sign(env, spy);
    assert.equal(outcome.threw, false, `observed ${r76Describe(outcome)}`);
    assert.equal(outcome.value.ok, true);
    assert.equal(outcome.value.code, "PO-HUMAN-SIGN-INTENT-READY");
    assert.equal(r76KeyPathSpawns(spy).length, 1, "exactly one process receives the key path: the signing spawn");
    assert.equal(r76Prompts(env), 1);
  } finally { r76Release(env); }
});

test("R7-6f(i): a stored key directory value that names no directory yields the typed key-directory-missing result with the set-po-key-directory repair", () => {
  const missing = join(tmpdir(), `r76-missing-${process.pid}-${Date.now()}`);
  const env = r76Env({ plane: missing });
  const spy = r76Spy("healthy", env.events);
  try {
    const outcome = r76Sign(env, spy, { useFlag: false });
    const finding = r76AssertTyped(outcome, { cls: "key-directory-missing", findingId: "po-key-directory", status: "repairable" });
    r76AssertSetAction(finding);
    assert.equal(r76Prompts(env), 0);
    assert.deepEqual(r76KeyPathSpawns(spy), []);
    assert.equal(r76Text(outcome).includes(missing), false, "the stored path is redacted in the result");
  } finally { r76Release(env); }
});

test("R7-6f(i)/(ii): a key whose public key digest equals no committed trust anchor yields the typed key-anchor-mismatch result, opens no private key and starts no process with a key path", () => {
  const env = r76Env();
  const spy = r76Spy("healthy", env.events);
  try {
    const { authority } = keyFixture(env.dirs.directory);
    writeFileSync(join(env.dirs.directory, "po-private.pem"), R76_TRAP);
    declareTrustAnchor(env.dirs.repoRoot, { keyReference: authority.keyReference, publicKeySha256: "e".repeat(64) });
    const spied = r76WithPrivateKeyReadSpy(() => r76Sign(env, spy));
    const finding = r76AssertTyped(spied.result, { cls: "key-anchor-mismatch", findingId: "trust-anchor-match", status: "attended" });
    assert.ok(finding.repair, "the repair names where the anchored key lives or the one-time key setup");
    assert.equal(r76Prompts(env), 0);
    assert.deepEqual(r76KeyPathSpawns(spy), []);
    assert.deepEqual(spied.opened, [], "the key-directory check never opens the private key file");
    const text = r76Text(spied.result);
    assert.equal(text.includes(R76_TRAP), false, "no key byte in the result");
    for (const hostPath of [env.dirs.directory, env.dirs.repoRoot]) assert.equal(text.includes(hostPath), false, "no unredacted host path");
  } finally { r76Release(env); }
});

test("R7-6f(i): an unreadable key directory yields the typed key-directory-unreadable result; a host that cannot create the condition reports not-run, which FAILS the case", () => {
  const env = r76Env();
  const spy = r76Spy("healthy", env.events);
  let unreadable = null;
  try {
    r76KeyFixture(env);
    unreadable = r76MakeUnreadable(env.dirs.directory);
    if (!unreadable.created) assert.fail("not-run: this host cannot create an unreadable key directory (R7-6f: not-run fails the matrix and is never a skip)");
    const outcome = r76Sign(env, spy);
    r76AssertTyped(outcome, { cls: "key-directory-unreadable", findingId: "po-key-directory", status: "attended" });
    assert.equal(r76Prompts(env), 0);
    assert.deepEqual(r76KeyPathSpawns(spy), []);
  } finally { unreadable?.restore(); r76Release(env); }
});

/* ======================================================================
 * R7-6-T6 (R7-6g): three signing-readiness probe defects, pinned against
 * specs/sprint-alfred-epic/spec.md section 22.6 (Critic findings F5, F6, F8).
 *
 *  (i)   F5: with NO committed trust anchor, sign-intent reports
 *        key-anchor-mismatch WITHOUT opening the private key file ("what the
 *        probe never does": it never opens the private key).
 *  (ii)  F6: the probe child's working directory is the OS user's home
 *        directory, never the OS temporary directory. Section 22.6 closes its
 *        class list at six names and has no class for "no admissible working
 *        directory" or for "a local I/O failure while preparing the throwaway
 *        material"; these cases therefore pin only what the spec fixes (no
 *        temporary-directory fallback, never openssl-no-ed25519, no
 *        replace-OpenSSL repair, a repair is carried) and assert NO positive
 *        class name for those two situations.
 *  (iii) F8: an absolute host path that contains a space is fully redacted
 *        from the stderr-head detail (R7-6c, R7-6f(iii), section 22.0).
 *
 * Same safety rules as the R7-6 block above: every OpenSSL is a stub behind
 * the injectable spawn seam, no prompt can block, keys are throwaway fixtures
 * in per-test directories, the private key of the trap case is a non-key string.
 * ====================================================================== */
import { probeSigningReadiness } from "./po-human-approval.mjs";

const R76G_SPACED_PATHS = [String.raw`C:\Users\Jane Doe\keys\x`, "/Users/Jane Doe/Library/x"];
const R76G_SPACED_FRAGMENTS = ["Jane", "Doe", "Library", "Users"];
const R76G_STDERR_SHAPES = [
  { name: "path at the end of the line", line: (path) => `openssl: could not open ${path}` },
  { name: "path in double quotes followed by more text", line: (path) => `openssl: could not open "${path}" for reading` },
];

/** A stub OpenSSL that fails every call with exit code 87 and a caller-chosen first stderr line. */
function r76gStderrSpy(firstLine) {
  const calls = [];
  const spawn = (executable, args = [], options = {}) => {
    calls.push({ executable, args: args.map(String), options });
    return { status: 87, stdout: "", stderr: `${firstLine}\n` };
  };
  return { spawn, calls };
}

/** The read-only probe (steps a to c) against the env's key directory, with the home and temporary directories injected. */
function r76gProbe(env, { home, tmp, spy }) {
  return probeSigningReadiness({
    repository: env.dirs.repoRoot,
    directory: env.dirs.directory,
    dependencies: { homedirFn: () => home, tmpdirFn: () => tmp, spawn: spy.spawn },
  });
}

/** What section 22.6 fixes for a probe that could not run its round trip for a reason that is not the toolchain. */
function r76gAssertNotAToolchainReplacement(result, label) {
  assert.equal(result.ok, false, `${label}: a probe that could not complete its round trip never reports ok`);
  const failing = result.findings.find((entry) => entry.status !== "ok");
  assert.ok(failing, `${label}: a non-ok finding is required`);
  assert.equal(String(failing.cause).startsWith("openssl-no-ed25519"), false, `${label}: the cause must not be classified openssl-no-ed25519 (the openssl on the PATH was not the problem); observed '${String(failing.cause).slice(0, 140)}'`);
  assert.ok(failing.repair !== undefined && failing.repair !== null && failing.repair !== "", `${label}: a non-ok result carries its own repair (typed repair rule, section 22.0)`);
  assert.notEqual(failing.repair?.prerequisite, "openssl-with-ed25519", `${label}: the repair must not ask the PO to replace or reorder OpenSSL`);
  assert.equal(/ed25519/iu.test(JSON.stringify(failing.repair)), false, `${label}: the repair must not be the replace-OpenSSL repair; observed ${JSON.stringify(failing.repair).slice(0, 160)}`);
  // R7-6-T7 (decision AE, Spec 22.6 delta): the one new closed class. Both callers (R7-6g(ii)-b and -c) are
  // the two situations the class names: no admissible working directory outside every repository, and a
  // local I/O failure while preparing the throwaway material.
  assert.equal(String(failing.cause).startsWith("probe-environment-unavailable"), true, `${label}: the cause must begin with the closed class 'probe-environment-unavailable' (decision AE); observed '${String(failing.cause).slice(0, 140)}'`);
}

test("R7-6g(i) (F5): with NO committed trust anchor sign-intent reports key-anchor-mismatch without opening the private key file and without passing its path to any process", () => {
  const env = r76Env();
  const spy = r76Spy("healthy", env.events);
  try {
    keyFixture(env.dirs.directory);
    writeFileSync(join(env.dirs.directory, "po-private.pem"), R76_TRAP);
    assert.equal(existsSync(join(env.dirs.repoRoot, "project/critical-human-proof.json")), false, "harness: the fixture repository declares no trust anchor");
    const spied = r76WithPrivateKeyReadSpy(() => r76Sign(env, spy));
    const finding = r76AssertTyped(spied.result, { cls: "key-anchor-mismatch", findingId: "trust-anchor-match", status: "attended" });
    assert.ok(finding.repair, "the repair names where the anchored key lives or the one-time key setup");
    assert.deepEqual(spied.opened, [], "with zero committed anchors the private key file is still never read or opened (spec 22.6, what the probe never does)");
    assert.deepEqual(r76KeyPathSpawns(spy), [], "no process may be started with the private key path");
    assert.deepEqual(spy.calls.filter((call) => call.args.some((entry) => entry.includes(env.dirs.directory))), [], "no process receives any path inside the PO key directory");
    assert.equal(r76Prompts(env), 0, "the typed result ends the command before any prompt");
    assert.equal(r76Text(spied.result).includes(R76_TRAP), false, "no key byte in the result");
  } finally { r76Release(env); }
});

test("R7-6g(ii)-a (F6): the probe child's working directory is the OS user's home directory, never the OS temporary directory", () => {
  const env = r76Env();
  const spy = r76Spy("healthy", env.events);
  const scratch = outsideRepositoryTemp("r76g-");
  try {
    r76KeyFixture(env);
    const tmp = join(scratch, "tmp");
    mkdirSync(tmp);
    const result = r76gProbe(env, { home: env.home, tmp, spy });
    assert.equal(result.ok, true, `harness: a healthy stub with a matching anchor must pass the whole probe; observed ${JSON.stringify(result.findings).slice(0, 200)}`);
    assert.ok(spy.calls.length > 0, "harness: the probe starts openssl");
    for (const call of spy.calls) {
      assert.equal(typeof call.options?.cwd, "string", "every probe spawn has an explicit working directory");
      const cwd = realpathSync(call.options.cwd);
      assert.equal(cwd, realpathSync(env.home), `the probe spawn ${call.args.slice(0, 2).join(" ")} must run from the home directory section 22.6 names`);
      assert.notEqual(cwd, realpathSync(tmp), "never the injected temporary directory");
      assert.notEqual(cwd, realpathSync(tmpdir()), "never the OS temporary directory");
    }
  } finally { rmSync(scratch, { recursive: true, force: true }); r76Release(env); }
});

test("R7-6g(ii)-b (F6): with no admissible working directory outside every repository the probe never falls back to the OS temporary directory and is not classified openssl-no-ed25519", () => {
  for (const variant of ["home-inside-a-repository", "home-names-no-directory"]) {
    const env = r76Env();
    const spy = r76Spy("healthy", env.events);
    const scratch = outsideRepositoryTemp("r76g-");
    try {
      const tmp = join(scratch, "tmp");
      mkdirSync(tmp);
      let home;
      if (variant === "home-inside-a-repository") {
        const fakeRepository = join(scratch, "repo");
        mkdirSync(join(fakeRepository, ".git"), { recursive: true });
        home = join(fakeRepository, "home");
        mkdirSync(home);
      } else {
        home = join(scratch, "no-such-home");
      }
      assert.equal(r76OutsideEveryRepository(tmp, env.dirs.repoRoot), true, "harness: the injected temporary directory itself is admissible, so a fallback to it is observable");
      const result = r76gProbe(env, { home, tmp, spy });
      for (const call of spy.calls) {
        assert.equal(typeof call.options?.cwd, "string", `${variant}: every probe spawn has an explicit working directory`);
        const cwd = realpathSync(call.options.cwd);
        assert.notEqual(cwd, realpathSync(tmp), `${variant}: the probe ran ${call.args.slice(0, 2).join(" ")} from the OS temporary directory; section 22.6 names the OS user's home directory and never the temporary one`);
        assert.ok(r76OutsideEveryRepository(cwd, env.dirs.repoRoot), `${variant}: the working directory lies outside every repository`);
      }
      r76gAssertNotAToolchainReplacement(result, variant);
    } finally { rmSync(scratch, { recursive: true, force: true }); r76Release(env); }
  }
});

test("R7-6g(ii)-c (F6): a local I/O failure while preparing the throwaway material is not classified openssl-no-ed25519", () => {
  const env = r76Env();
  const spy = r76Spy("healthy", env.events);
  const scratch = outsideRepositoryTemp("r76g-");
  try {
    r76KeyFixture(env);
    const blocker = join(scratch, "not-a-directory");
    writeFileSync(blocker, "a regular file where the temporary directory should be, so preparing the throwaway directory fails locally");
    const result = r76gProbe(env, { home: env.home, tmp: blocker, spy });
    assert.ok(spy.calls.some((call) => call.args[0] === "version"), "harness: the openssl on the PATH answered its version call, so the failure is local and not a toolchain defect");
    r76gAssertNotAToolchainReplacement(result, "local I/O failure");
  } finally { rmSync(scratch, { recursive: true, force: true }); r76Release(env); }
});

test("R7-6g(iii) (F8): an absolute host path that contains a space is fully redacted from the stderr-head detail of a failing probe", () => {
  for (const path of R76G_SPACED_PATHS) {
    for (const shape of R76G_STDERR_SHAPES) {
      const label = `${path} (${shape.name})`;
      const env = r76Env();
      const spy = r76gStderrSpy(shape.line(path));
      try {
        r76KeyFixture(env);
        const text = r76Text(r76Sign(env, spy));
        assert.match(text, /\b87\b/u, `${label}: harness: the failing stub's exit code reaches the result`);
        assert.ok(text.includes("could not open"), `${label}: harness: the stderr head's own words reach the result, so the redaction is what is observed`);
        assert.equal(text.includes(path), false, `${label}: the whole path must be redacted`);
        for (const fragment of R76G_SPACED_FRAGMENTS) assert.equal(text.includes(fragment), false, `${label}: the fragment '${fragment}' of the path survived the redaction; observed '${text.split("\n").find((line) => line.includes(fragment))?.slice(0, 200)}'`);
      } finally { r76Release(env); }
    }
  }
});

/* ======================================================================
 * R7-6-T7 (PO decisions AC, AD and AE of 2026-10-07): several PO keys for one
 * repository, pinned against the accepted Spec 22.6 delta in
 * specs/sprint-alfred-epic/plans/r7-6-multi-key-aa.md (the chat decision that
 * replaces the first T14 bullet; spec.md itself is not edited).
 *
 *  R7-6h (AC): one resolution order for the key directory -- --directory, then
 *        PIPELINE_PO_APPROVAL_DIRECTORY, then the machine-wide poKeyDirectory,
 *        then the legacy per-repository value (read-only, reported legacy), then
 *        the typed SIGN-KEY-DIRECTORY-UNSET -- with the resolving tier reported.
 *        Test-list items 1, 2, 3 and 12 of the plan. Exercised through
 *        parseHumanArgs and runHumanApproval with the module's own injection
 *        seams: homedirFn (machine-wide plane), gitCommonDirFn (legacy store),
 *        and the process environment (withEnvDirectory).
 *  R7-6i (AD): the committed trust-anchor set is any-of on the PAIR keyReference
 *        + publicKeySha256 at the probe's step (c) and at sign-intent's
 *        pre-prompt check. Test-list items 8 and 9 (the protected items 10 and
 *        11, and the push-prepare / verifier surfaces of item 9, are not here).
 *  The class `probe-environment-unavailable` (AE) is pinned by changing the two
 *  existing cases R7-6g(ii)-b and R7-6g(ii)-c, not here.
 *
 * Same safety rules as the R7-6 blocks above: every OpenSSL is the r76Spy stub
 * behind the injectable spawn seam, no prompt can block, keys are throwaway
 * fixtures in per-test directories, a key whose private half must never be
 * opened holds the trap string instead. Homes and git-common-dirs are injected,
 * so the real machine plane, the real repository store and the real `.git` are
 * never read.
 * ====================================================================== */

const R76H_TIERS = Object.freeze(["flag", "env", "plane", "legacy"]);
// The existing directorySource labels (PODIR-1, SETUP-2b, PO-KEYDIR-01(A)); the legacy store also sets legacy === true.
const R76H_TIER_LABEL = Object.freeze({ flag: "flag", env: "environment", plane: "machine-plane", legacy: "repo-scope" });

/** Declares a SET of committed trust anchors (schema v3), same on-disk shape as declareTrustAnchor. */
function r76hDeclareAnchors(repoRoot, authorities) {
  mkdirSync(join(repoRoot, "project"), { recursive: true });
  writeFileSync(join(repoRoot, "project/critical-human-proof.json"), JSON.stringify({
    schema: "pipeline.critical-human-proof-policy.v3",
    requiredKinds: ["governance-fork-disposition"],
    waivedKinds: [],
    trustAnchors: authorities.map((authority) => ({ keyReference: authority.keyReference, publicKeySha256: authority.publicKeySha256 })),
  }));
}

/** keyFixture with a chosen keyReference, so several keys of one repository stay distinguishable. */
function r76hKeyFixture(directory, keyReference) {
  const { authority } = keyFixture(directory);
  const named = { keyReference, publicKeySha256: authority.publicKeySha256 };
  writeFileSync(join(directory, "trust-policy.json"), `${JSON.stringify({ ...named, humanName: "Test Operator" }, null, 2)}\n`);
  return named;
}

/** One distinct existing directory per resolution tier; parse() builds a fresh injected home and
 * git-common-dir for each call, with exactly the requested tiers present. present.plane is
 * true (valid value), "malformed" or "unreadable" (an invalid plane), or falsy (no plane). */
function r76hResolverFixture() {
  const made = [];
  const fresh = (prefix) => { const path = fixtureTemp(prefix); made.push(path); return path; };
  const repoRoot = initFixtureGitRepository(fresh("r76h-repo-"));
  const dirs = Object.fromEntries(R76H_TIERS.map((tier) => [tier, fresh(`r76h-${tier}-`)]));
  return {
    repoRoot,
    dirs,
    parse(present) {
      const home = present.plane === true ? machinePlaneHomeFixture(dirs.plane) : noMachinePlaneHomeFixture();
      made.push(home);
      if (present.plane === "malformed") {
        mkdirSync(join(home, ".agent-pipeline"), { recursive: true });
        writeFileSync(join(home, ".agent-pipeline", "machine.json"), "{ not valid json");
      }
      if (present.plane === "unreadable") mkdirSync(join(home, ".agent-pipeline", "machine.json"), { recursive: true });
      const common = fresh("r76h-common-");
      if (present.legacy) legacyRepoStoreFixture(common, realpathSync(dirs.legacy));
      const argv = ["setup", "--repo-root", repoRoot, ...(present.flag ? ["--directory", dirs.flag] : []), "--human-name", "Test Operator"];
      return withEnvDirectory(present.env ? dirs.env : undefined, () => parseHumanArgs(argv, { homedirFn: () => home, gitCommonDirFn: () => common }));
    },
    release() { for (const path of made) rmSync(path, { recursive: true, force: true }); },
  };
}

function r76hAssertResolved(fixture, parsed, winner, label) {
  assert.equal(parsed.error, undefined, `${label}: the key directory must resolve; observed '${String(parsed.error).slice(0, 160)}'`);
  assert.equal(realpathSync(parsed.directory), realpathSync(fixture.dirs[winner]),
    `${label}: the '${winner}' tier must win; the directory came from another tier (reported source '${parsed.directorySource}')`);
  assert.equal(parsed.directorySource, R76H_TIER_LABEL[winner], `${label}: the resolving tier must be reported as '${R76H_TIER_LABEL[winner]}'`);
  assert.equal(parsed.legacy === true, winner === "legacy", `${label}: only the legacy per-repository value is reported as legacy`);
}

test("R7-6h: the key directory resolves --directory, then PIPELINE_PO_APPROVAL_DIRECTORY, then the machine-wide value, then the legacy per-repository value, reporting the tier, and finally the typed SIGN-KEY-DIRECTORY-UNSET (decision AC, test-list 1)", () => {
  const fixture = r76hResolverFixture();
  try {
    R76H_TIERS.forEach((winner, index) => {
      const present = Object.fromEntries(R76H_TIERS.map((tier, position) => [tier, position >= index]));
      r76hAssertResolved(fixture, fixture.parse(present), winner, `tiers present: ${R76H_TIERS.slice(index).join(" + ")}`);
    });
    const none = fixture.parse({});
    assert.equal(none.code, "SIGN-KEY-DIRECTORY-UNSET", `no tier present: the typed result is required; observed '${String(none.error).slice(0, 160)}'`);
    assert.match(none.error, /SIGN-KEY-DIRECTORY-UNSET/u);
    assert.equal(none.finding?.findingId, "po-key-directory");
    assert.equal(none.finding?.status, "repairable");
    assert.match(String(none.finding?.cause), /^key-directory-unset/u);
    assert.equal(none.directory, undefined, "nothing resolved");
  } finally { fixture.release(); }
});

test("R7-6h: PIPELINE_PO_APPROVAL_DIRECTORY beats the machine-wide value and the legacy per-repository value, and an explicit --directory still beats it (decision AC, test-list 2)", () => {
  const fixture = r76hResolverFixture();
  try {
    const rows = [
      { label: "environment over the machine-wide value", present: { env: true, plane: true }, winner: "env" },
      { label: "environment over the legacy per-repository value", present: { env: true, legacy: true }, winner: "env" },
      { label: "environment over the machine-wide and the legacy value", present: { env: true, plane: true, legacy: true }, winner: "env" },
      { label: "--directory over the environment", present: { flag: true, env: true }, winner: "flag" },
      { label: "--directory over every other tier", present: { flag: true, env: true, plane: true, legacy: true }, winner: "flag" },
    ];
    for (const row of rows) r76hAssertResolved(fixture, fixture.parse(row.present), row.winner, row.label);
  } finally { fixture.release(); }
});

test("R7-6h: an invalid machine-wide store is bypassed by --directory and by PIPELINE_PO_APPROVAL_DIRECTORY and is a reported failure otherwise, never absent and never a fall-through to the legacy value (decision AC, test-list 3)", () => {
  const fixture = r76hResolverFixture();
  try {
    for (const invalid of ["malformed", "unreadable"]) {
      r76hAssertResolved(fixture, fixture.parse({ plane: invalid, legacy: true, flag: true }), "flag", `${invalid} plane, --directory given`);
      r76hAssertResolved(fixture, fixture.parse({ plane: invalid, legacy: true, env: true }), "env", `${invalid} plane, environment value given`);
      for (const present of [{ plane: invalid, legacy: true }, { plane: invalid }]) {
        const label = `${invalid} plane, no --directory, no environment value${present.legacy ? ", legacy value present" : ""}`;
        const parsed = fixture.parse(present);
        assert.match(String(parsed.error), /machine-scoped configuration plane is invalid/u, `${label}: a reported failure naming the plane is required; observed '${String(parsed.error).slice(0, 160)}'`);
        assert.equal(parsed.directory, undefined, `${label}: nothing resolves, in particular not the legacy value`);
        assert.notEqual(parsed.code, "SIGN-KEY-DIRECTORY-UNSET", `${label}: an invalid consulted store is never reported as absent`);
      }
    }
  } finally { fixture.release(); }
});

/** sign-intent against a fixture machine. `flag` is an explicit --directory, `environment` the value of
 * PIPELINE_PO_APPROVAL_DIRECTORY for this one process; with neither, the machine-wide default resolves. */
function r76hSign(env, spy, { flag = null, environment = undefined } = {}) {
  const argv = ["sign-intent", "--repo-root", env.dirs.repoRoot, ...(flag === null ? [] : ["--directory", flag]), "--intent-sha256", R76_INTENT];
  const dependencies = {
    readConfirmation: (prompt) => { env.events.push({ kind: "prompt", prompt }); return "approve"; },
    homedirFn: () => env.home,
    gitCommonDirFn: () => env.common,
    spawn: spy.spawn,
  };
  return withEnvDirectory(environment, () => r76Outcome(() => runHumanApproval(argv, dependencies)));
}

/** Person A holds two keys; K1 is the machine-wide default, K2 arrives by `route`. Both anchors are committed. */
function r76hPersonAChoosesK2(route) {
  const env = r76Env({ plane: "own" });
  const directoryK2 = fixtureTemp("r76h-k2-");
  try {
    const k1 = r76hKeyFixture(env.dirs.directory, "person-a-key-1");
    const k2 = r76hKeyFixture(directoryK2, "person-a-key-2");
    r76hDeclareAnchors(env.dirs.repoRoot, [k1, k2]);
    const planeFile = join(env.home, ".agent-pipeline", "machine.json");
    const planeBefore = readFileSync(planeFile, "utf8");
    const spy = r76Spy("healthy", env.events);
    const outcome = r76hSign(env, spy, route === "flag" ? { flag: directoryK2 } : route === "environment" ? { environment: directoryK2 } : {});
    const expected = route === "default" ? { authority: k1, directory: env.dirs.directory } : { authority: k2, directory: directoryK2 };
    assert.equal(outcome.threw, false, `${route}: sign-intent must complete; observed ${r76Describe(outcome)}`);
    assert.equal(outcome.value.code, "PO-HUMAN-SIGN-INTENT-READY");
    assert.equal(outcome.value.signer.keyReference, expected.authority.keyReference,
      `${route}: the signature must come from ${expected.authority.keyReference}; observed signer ${outcome.value.signer.keyReference}`);
    assert.equal(realpathSync(dirname(outcome.value.paths.proof)), realpathSync(expected.directory), `${route}: the proof is written next to the key that signed`);
    const proof = JSON.parse(readFileSync(outcome.value.paths.proof, "utf8"));
    assert.equal(verifyPoApprovalProof({ intent: { sha256: R76_INTENT }, trustPolicy: expected.authority, proof }).verified, true,
      `${route}: the proof verifies against the chosen key's own anchor`);
    assert.equal(readFileSync(planeFile, "utf8"), planeBefore, `${route}: the machine-wide value is byte-identical after the ceremony`);
    assert.equal(existsSync(repoScopeStorePath(env.common)), false, `${route}: nothing is written into the legacy per-repository store`);
  } finally {
    rmSync(directoryK2, { recursive: true, force: true });
    r76Release(env);
  }
}

test("R7-6h: person A whose machine-wide default is K1 signs with K2 when K2 is given as --directory, and the machine-wide value is unchanged (decision AC, test-list 12)", () => {
  r76hPersonAChoosesK2("default");
  r76hPersonAChoosesK2("flag");
});

test("R7-6h: person A whose machine-wide default is K1 signs with K2 when K2 is given as PIPELINE_PO_APPROVAL_DIRECTORY for one process, and the machine-wide value is unchanged (decision AC, test-list 12)", () => {
  r76hPersonAChoosesK2("default");
  r76hPersonAChoosesK2("environment");
});

/** Every string anywhere in a result value, with its path, so a handed-over command cannot hide in a nested field. */
function r76oStrings(value, path = "result", found = []) {
  if (typeof value === "string") found.push({ path, text: value });
  else if (Array.isArray(value)) value.forEach((entry, index) => r76oStrings(entry, `${path}[${index}]`, found));
  else if (value !== null && typeof value === "object") for (const [key, entry] of Object.entries(value)) r76oStrings(entry, `${path}.${key}`, found);
  return found;
}

test("R7-6o: handed-over commands carry no --directory (decision AC, test-list 12)", () => {
  for (const route of ["default", "environment"]) {
    const env = r76Env({ plane: "own" });
    const directoryK2 = fixtureTemp("r76o-k2-");
    try {
      const k1 = r76hKeyFixture(env.dirs.directory, "person-a-key-1");
      const k2 = r76hKeyFixture(directoryK2, "person-a-key-2");
      r76hDeclareAnchors(env.dirs.repoRoot, [k1, k2]);
      const outcome = r76hSign(env, r76Spy("healthy", env.events), route === "environment" ? { environment: directoryK2 } : {});
      assert.equal(outcome.threw, false, `${route}: sign-intent must complete; observed ${r76Describe(outcome)}`);
      const strings = r76oStrings(outcome.value);
      assert.ok(strings.length > 0, `${route}: the result carries strings to inspect`);
      const offenders = strings.filter((entry) => entry.text.includes("--directory")).map((entry) => `${entry.path}: ${entry.text.slice(0, 160)}`);
      assert.deepEqual(offenders, [], `${route}: no handed-over command may carry --directory; observed ${offenders.join(" | ")}`);
    } finally {
      rmSync(directoryK2, { recursive: true, force: true });
      r76Release(env);
    }
  }
});

/** The read-only probe (steps a to c) against one key directory, with the stub OpenSSL and an injected home. */
function r76iProbe(env, directory) {
  return probeSigningReadiness({
    repository: env.dirs.repoRoot,
    directory,
    dependencies: { homedirFn: () => env.home, spawn: r76Spy("healthy").spawn },
  });
}
function r76iAssertAnchorRefused(result, label) {
  assert.equal(result.ok, false, `${label}: the probe must not pass`);
  const match = result.findings.find((entry) => entry.findingId === "trust-anchor-match");
  assert.ok(match, `${label}: the trust-anchor-match finding is present`);
  assert.equal(match.status, "attended", `${label}: observed status '${match.status}'`);
  assert.equal(String(match.cause).startsWith("key-anchor-mismatch"), true, `${label}: the cause begins with the class key-anchor-mismatch; observed '${String(match.cause).slice(0, 140)}'`);
}

test("R7-6i: with two committed trust anchors A and B, the key directories of A and of B each pass step (c) of the readiness probe and the key of B signs (decision AD, test-list 8)", () => {
  const env = r76Env();
  const directoryB = fixtureTemp("r76i-b-");
  try {
    const a = r76hKeyFixture(env.dirs.directory, "person-a-key");
    const b = r76hKeyFixture(directoryB, "person-b-key");
    r76hDeclareAnchors(env.dirs.repoRoot, [a, b]);
    for (const [name, directory] of [["A", env.dirs.directory], ["B", directoryB]]) {
      const result = r76iProbe(env, directory);
      assert.equal(result.findings.find((entry) => entry.findingId === "trust-anchor-match")?.status, "ok", `key ${name}: step (c) passes; observed ${JSON.stringify(result.findings).slice(0, 200)}`);
      assert.equal(result.ok, true, `key ${name}: the whole probe passes`);
    }
    const spy = r76Spy("healthy", env.events);
    const outcome = r76hSign(env, spy, { flag: directoryB });
    assert.equal(outcome.threw, false, `observed ${r76Describe(outcome)}`);
    assert.equal(outcome.value.code, "PO-HUMAN-SIGN-INTENT-READY");
    assert.equal(outcome.value.signer.keyReference, b.keyReference, "the second person's key signed");
    assert.equal(realpathSync(dirname(outcome.value.paths.proof)), realpathSync(directoryB));
    assert.equal(r76KeyPathSpawns(spy).length, 1, "exactly one process receives the key path: the signing spawn");
  } finally { rmSync(directoryB, { recursive: true, force: true }); r76Release(env); }
});

test("R7-6i: a key C outside the committed anchor set fails key-anchor-mismatch at the probe and at sign-intent before its private key is read (decision AD, test-list 8)", () => {
  const env = r76Env();
  const directoryB = fixtureTemp("r76i-b-");
  const directoryC = fixtureTemp("r76i-c-");
  try {
    const a = r76hKeyFixture(env.dirs.directory, "person-a-key");
    const b = r76hKeyFixture(directoryB, "person-b-key");
    r76hKeyFixture(directoryC, "person-c-key");
    writeFileSync(join(directoryC, "po-private.pem"), R76_TRAP);
    r76hDeclareAnchors(env.dirs.repoRoot, [a, b]);

    const probed = r76WithPrivateKeyReadSpy(() => r76iProbe(env, directoryC));
    r76iAssertAnchorRefused(probed.result, "probe of key C");
    assert.deepEqual(probed.opened, [], "the probe never opens the private key");

    const spy = r76Spy("healthy", env.events);
    const spied = r76WithPrivateKeyReadSpy(() => r76hSign(env, spy, { flag: directoryC }));
    r76AssertTyped(spied.result, { cls: "key-anchor-mismatch", findingId: "trust-anchor-match", status: "attended" });
    assert.deepEqual(spied.opened, [], "sign-intent ends before the private key of C is read or opened");
    assert.deepEqual(r76KeyPathSpawns(spy), [], "no process receives a key path");
    assert.equal(r76Prompts(env), 0, "the typed result ends the command before any prompt");
    assert.equal(r76Text(spied.result).includes(R76_TRAP), false, "no key byte in the result");
  } finally {
    rmSync(directoryB, { recursive: true, force: true });
    rmSync(directoryC, { recursive: true, force: true });
    r76Release(env);
  }
});

/** Anchor sets that all carry the key's own digest and its own keyReference, but never as one pair. */
function r76iNonPairAnchorSets(key) {
  return [
    { name: "the key's digest under another keyReference", anchors: [{ keyReference: "someone-elses-key", publicKeySha256: key.publicKeySha256 }] },
    { name: "the key's keyReference over another digest", anchors: [{ keyReference: key.keyReference, publicKeySha256: "d".repeat(64) }] },
    { name: "the key's digest and the key's keyReference in two different anchors", anchors: [
      { keyReference: "someone-elses-key", publicKeySha256: key.publicKeySha256 },
      { keyReference: key.keyReference, publicKeySha256: "d".repeat(64) },
    ] },
  ];
}

test("R7-6i: pair matching at the readiness probe: the same public-key digest under a different keyReference is refused, as is a digest and a keyReference taken from two different anchors (decision AD, test-list 9)", () => {
  const env = r76Env();
  try {
    const a = r76hKeyFixture(env.dirs.directory, "person-a-key");
    r76hDeclareAnchors(env.dirs.repoRoot, [a]);
    const control = r76iProbe(env, env.dirs.directory);
    assert.equal(control.ok, true, `control: the matching pair passes step (c); observed ${JSON.stringify(control.findings).slice(0, 200)}`);
    for (const variant of r76iNonPairAnchorSets(a)) {
      r76hDeclareAnchors(env.dirs.repoRoot, variant.anchors);
      r76iAssertAnchorRefused(r76iProbe(env, env.dirs.directory), variant.name);
    }
  } finally { r76Release(env); }
});

test("R7-6i: pair matching at sign-intent's pre-prompt check: the same public-key digest under a different keyReference ends in key-anchor-mismatch before the private key is read, any prompt or any key-path spawn (decision AD, test-list 9)", () => {
  const env = r76Env();
  try {
    const a = r76hKeyFixture(env.dirs.directory, "person-a-key");
    r76hDeclareAnchors(env.dirs.repoRoot, [a]);
    const controlSpy = r76Spy("healthy", env.events);
    const control = r76hSign(env, controlSpy, { flag: env.dirs.directory });
    assert.equal(control.threw, false, `control: the matching pair signs; observed ${r76Describe(control)}`);
    assert.equal(control.value.code, "PO-HUMAN-SIGN-INTENT-READY");
    env.events.length = 0;
    writeFileSync(join(env.dirs.directory, "po-private.pem"), R76_TRAP);
    for (const variant of r76iNonPairAnchorSets(a)) {
      r76hDeclareAnchors(env.dirs.repoRoot, variant.anchors);
      const spy = r76Spy("healthy", env.events);
      const spied = r76WithPrivateKeyReadSpy(() => r76hSign(env, spy, { flag: env.dirs.directory }));
      r76AssertTyped(spied.result, { cls: "key-anchor-mismatch", findingId: "trust-anchor-match", status: "attended" });
      assert.deepEqual(spied.opened, [], `${variant.name}: the private key is never read or opened`);
      assert.deepEqual(r76KeyPathSpawns(spy), [], `${variant.name}: no process receives a key path`);
      assert.equal(r76Prompts(env), 0, `${variant.name}: the typed result ends the command before any prompt`);
    }
  } finally { r76Release(env); }
});

test("the agent-facing approval gate cannot invoke authorize-critical: signing stays on the human terminal (fixtureDirs variant)", () => {
  const dirs = fixtureDirs();
  try {
    writeFileSync(join(dirs.repoRoot, "plan.md"), "plan bytes\n");
    writeFileSync(join(dirs.repoRoot, "spec.md"), "spec bytes\n");
    assert.throws(
      () => runApprovalGate(["authorize-critical", ...criticalRequestArgs(dirs)], {}),
      /Usage:/u,
    );
    assert.equal(existsSync(criticalArtifacts(dirs).request), false, "the public control plane must not be able to reach authorize-critical at all");
  } finally {
    cleanup(dirs);
  }
});

/* ------------------------------------------------------------------ *
 * D190: accept-residual-critic-findings routed through the two critical
 * commands. The finding list is computed from the consumed Critic packet
 * (readers injected here), shown before the signature and rebuilt into the
 * subject digest; it is never typed and never taken from a file.
 * ------------------------------------------------------------------ */
import { canonicalJson as residualRouteCanonicalJson, sha256 as residualRouteSha256 } from "./critic-packet-preflight.mjs";
import { residualFindingId as residualRouteFindingId } from "../lib/critic-verify-lifecycle.mjs";

const RESIDUAL_ROUTE_KIND = "accept-residual-critic-findings";
const RESIDUAL_ROUTE_PACKET = "c".repeat(32);
const RESIDUAL_ROUTE_RECEIPT = Object.freeze({ schema: "pipeline.session-critic-receipt.v1", reviewPass: false, findingCount: 2, packetId: RESIDUAL_ROUTE_PACKET, candidate: Object.freeze({ ...CANDIDATE }) });
const RESIDUAL_ROUTE_MINOR = Object.freeze([
  { severity: "minor", title: "wording of the refusal text", location: "plugins/pipeline-core/lib/example.mjs:10" },
  { severity: "minor", title: "unused import", location: "plugins/pipeline-core/lib/example.mjs:2" },
]);

function residualRouteExpectedSubject(findings) {
  return {
    criticReceiptSha256: residualRouteSha256(residualRouteCanonicalJson(RESIDUAL_ROUTE_RECEIPT)),
    findings: findings.map((finding) => ({ id: residualRouteFindingId(finding), severity: finding.severity }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
  };
}

function residualRouteDependencies(findings, extra = {}) {
  return {
    observeCandidate: () => ({ ...CANDIDATE }),
    readConsumedCandidateReceiptFn: ({ packetId }) => {
      assert.equal(packetId, RESIDUAL_ROUTE_PACKET);
      return { packet: { packetId }, receipt: RESIDUAL_ROUTE_RECEIPT };
    },
    readOpenFindingsFn: ({ packetId }) => {
      assert.equal(packetId, RESIDUAL_ROUTE_PACKET);
      return findings;
    },
    ...extra,
  };
}

function residualRouteArgv(command, dirs, extra = []) {
  return [
    command, "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
    "--feature-id", FEATURE_ID, "--plan", PLAN, "--spec", SPEC,
    "--kind", RESIDUAL_ROUTE_KIND, "--critic-packet", RESIDUAL_ROUTE_PACKET, "--expires-at", futureExpiry(),
    ...extra,
  ];
}

test("authorize-critical --kind accept-residual-critic-findings derives the subject digest from the consumed packet and shows every accepted finding before the signature", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = criticalDirs();
  try {
    keyFixture(dirs.directory);
    const expected = criticalActionSubjectSha256({ kind: RESIDUAL_ROUTE_KIND, candidate: CANDIDATE, subject: residualRouteExpectedSubject(RESIDUAL_ROUTE_MINOR) });
    const prompts = [];
    const result = runHumanApproval(residualRouteArgv("authorize-critical", dirs), disclosureChannel(residualRouteDependencies(RESIDUAL_ROUTE_MINOR, {
      readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; },
    })));
    assert.equal(result.ok, true);
    assert.equal(result.action.kind, RESIDUAL_ROUTE_KIND);
    assert.equal(result.action.subjectSha256, expected, "the digest must be rebuilt from the packet, not supplied");
    assert.equal(prompts.length, 1);
    const subject = residualRouteExpectedSubject(RESIDUAL_ROUTE_MINOR);
    assert.ok(prompts[0].includes(subject.criticReceiptSha256), "must show the Critic receipt digest");
    for (const finding of subject.findings) assert.ok(prompts[0].includes(finding.id), "must list every accepted finding id");
    assert.match(prompts[0], /accepts ONLY the minor findings listed above/u);
  } finally {
    cleanup(dirs);
  }
});

test("authorize-critical --kind accept-residual-critic-findings refuses a non-minor finding before any prompt or write", () => {
  const dirs = criticalDirs();
  try {
    keyFixture(dirs.directory);
    let confirmationAsked = false;
    const findings = [...RESIDUAL_ROUTE_MINOR, { severity: "major", title: "wrong precedence", location: "plugins/pipeline-core/lib/example.mjs:30" }];
    assert.throws(
      () => runHumanApproval(residualRouteArgv("authorize-critical", dirs), residualRouteDependencies(findings, {
        readConfirmation: () => { confirmationAsked = true; return "approve"; },
      })),
      /RESIDUAL-PROOF-SEVERITY/u,
    );
    assert.equal(confirmationAsked, false);
    assert.equal(existsSync(criticalArtifacts(dirs, RESIDUAL_ROUTE_KIND).request), false);
  } finally {
    cleanup(dirs);
  }
});

test("C21B authorize-critical --kind acknowledge-caller-authored-critic --critic-packet binds the candidate the Critic reviewed, never the checkout's HEAD", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = criticalDirs();
  try {
    keyFixture(dirs.directory);
    const kind = "acknowledge-caller-authored-critic";
    const receipt = { ...RESIDUAL_ROUTE_RECEIPT, independence: "caller-authored-fallback" };
    const head = { commit: "9".repeat(40), tree: "8".repeat(40) };
    const deps = (extra = {}) => ({ observeCandidate: () => ({ ...head }), readConsumedCandidateReceiptFn: () => ({ packet: { packetId: RESIDUAL_ROUTE_PACKET }, receipt }), ...extra });
    const argv = (command, more = []) => [command, "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--feature-id", FEATURE_ID, "--plan", PLAN, "--spec", SPEC, "--kind", kind, "--critic-packet", RESIDUAL_ROUTE_PACKET, "--expires-at", futureExpiry(), ...more];
    const subject = { packetId: RESIDUAL_ROUTE_PACKET, criticReceiptSha256: residualRouteSha256(residualRouteCanonicalJson(receipt)), independence: "caller-authored-fallback" };
    const expected = criticalActionSubjectSha256({ kind, candidate: CANDIDATE, subject });
    const prompts = [];
    const result = runHumanApproval(argv("authorize-critical"), disclosureChannel(deps({ readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; } })));
    assert.equal(result.ok, true);
    assert.deepEqual(result.candidate, CANDIDATE, "the reviewed candidate, not HEAD");
    assert.equal(result.action.subjectSha256, expected);
    assert.ok(prompts[0].includes(RESIDUAL_ROUTE_PACKET), "must show the packet");
    // C21C: the agent consumes exactly these mirrored files, so the PO reports no path back.
    for (const role of ["request", "proof", "authority"]) {
      assert.match(result.paths[role], new RegExp(`scratch[\\\\/]critical-${kind}-${role}-[a-f0-9]+\\.json$`, "u"));
      assert.ok(existsSync(result.paths[role]), `the signing step must write the ${role} mirror`);
    }
    assert.throws(() => runHumanApproval(argv("prepare-critical", ["--subject-sha256", "e".repeat(64)]), deps()), /--subject-sha256 does not match the digest computed from the consumed Critic packet/u);
    assert.throws(() => runHumanApproval(argv("prepare-critical"), deps({ readConsumedCandidateReceiptFn: () => ({ packet: {}, receipt: { ...receipt, independence: "source-issued-origin" } }) })), /CRITIC-ACK-NOT-CALLER-AUTHORED/u);
  } finally {
    cleanup(dirs);
  }
});

test("accept-residual-critic-findings takes --critic-packet and never --subject or a typed --subject-sha256 mismatch; --critic-packet is refused for every other kind", () => {
  const dirs = criticalDirs();
  try {
    keyFixture(dirs.directory);
    writeFileSync(join(dirs.repoRoot, "subject.json"), `${JSON.stringify({ criticReceiptSha256: "d".repeat(64), findings: [] })}\n`);
    assert.throws(
      () => runHumanApproval(residualRouteArgv("prepare-critical", dirs, ["--subject", "subject.json"]), residualRouteDependencies(RESIDUAL_ROUTE_MINOR)),
      /takes no --subject/u,
    );
    assert.throws(
      () => runHumanApproval(residualRouteArgv("prepare-critical", dirs, ["--subject-sha256", "e".repeat(64)]), residualRouteDependencies(RESIDUAL_ROUTE_MINOR)),
      /--subject-sha256 does not match the digest computed from the consumed Critic packet/u,
    );
    assert.throws(
      () => runHumanApproval([
        "prepare-critical", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
        "--feature-id", FEATURE_ID, "--plan", PLAN, "--spec", SPEC,
        "--kind", "push", "--critic-packet", RESIDUAL_ROUTE_PACKET, "--subject-sha256", "a".repeat(64), "--expires-at", futureExpiry(),
      ], residualRouteDependencies(RESIDUAL_ROUTE_MINOR)),
      /--critic-packet is only valid for --kind accept-residual-critic-findings/u,
    );
  } finally {
    cleanup(dirs);
  }
});

test("prepare-critical --kind accept-residual-critic-findings writes a request bound to the packet-derived subject digest", () => {
  const dirs = criticalDirs();
  try {
    keyFixture(dirs.directory);
    const expected = criticalActionSubjectSha256({ kind: RESIDUAL_ROUTE_KIND, candidate: CANDIDATE, subject: residualRouteExpectedSubject(RESIDUAL_ROUTE_MINOR) });
    const result = runHumanApproval(residualRouteArgv("prepare-critical", dirs), residualRouteDependencies(RESIDUAL_ROUTE_MINOR));
    assert.equal(result.ok, true);
    assert.equal(result.action.subjectSha256, expected);
    assert.equal(existsSync(criticalArtifacts(dirs, RESIDUAL_ROUTE_KIND).request), true);
  } finally {
    cleanup(dirs);
  }
});

// D227 / N45: --reason-class uncorrectable-past-authorship lets the request carry a MAJOR finding; the class rides in the signed subject.
const RESIDUAL_ROUTE_CLASS = "uncorrectable-past-authorship";
const RESIDUAL_ROUTE_MAJOR = Object.freeze([
  ...RESIDUAL_ROUTE_MINOR,
  { severity: "major", title: "stage-0 trailers on commits that violate the criterion", location: "history" },
]);
const residualRouteClassSubject = (findings, reasonClass) => ({ ...residualRouteExpectedSubject(findings), reasonClass });

test("prepare-critical --kind accept-residual-critic-findings --reason-class binds the class and the major list into the request digest", () => {
  const dirs = criticalDirs();
  try {
    keyFixture(dirs.directory);
    const expected = criticalActionSubjectSha256({ kind: RESIDUAL_ROUTE_KIND, candidate: CANDIDATE, subject: residualRouteClassSubject(RESIDUAL_ROUTE_MAJOR, RESIDUAL_ROUTE_CLASS) });
    const result = runHumanApproval(residualRouteArgv("prepare-critical", dirs, ["--reason-class", RESIDUAL_ROUTE_CLASS]), residualRouteDependencies(RESIDUAL_ROUTE_MAJOR));
    assert.equal(result.ok, true);
    assert.equal(result.action.subjectSha256, expected, "the class is part of the signed subject");
    const withoutClass = criticalActionSubjectSha256({ kind: RESIDUAL_ROUTE_KIND, candidate: CANDIDATE, subject: residualRouteExpectedSubject(RESIDUAL_ROUTE_MAJOR) });
    assert.notEqual(expected, withoutClass, "a proof signed without the class cannot match this request");
  } finally {
    cleanup(dirs);
  }
});

test("authorize-critical with --reason-class shows the class and the accepted major before the signature, and not the minor-only sentence", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = criticalDirs();
  try {
    keyFixture(dirs.directory);
    const prompts = [];
    const result = runHumanApproval(residualRouteArgv("authorize-critical", dirs, ["--reason-class", RESIDUAL_ROUTE_CLASS]), disclosureChannel(residualRouteDependencies(RESIDUAL_ROUTE_MAJOR, {
      readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; },
    })));
    assert.equal(result.ok, true);
    assert.equal(prompts.length, 1);
    assert.match(prompts[0], /reason class: uncorrectable-past-authorship/u);
    assert.match(prompts[0], /accepted finding: major [a-f0-9]{64}/u);
    assert.match(prompts[0], /includes a MAJOR finding/u);
    assert.doesNotMatch(prompts[0], /accepts ONLY the minor findings/u);
  } finally {
    cleanup(dirs);
  }
});

test("accept-residual-critic-findings refuses a major without the class (SEVERITY), a blocker with it (SEVERITY), a class on minor-only or an unknown class (CLASS), and --reason-class on another kind", () => {
  const dirs = criticalDirs();
  try {
    keyFixture(dirs.directory);
    const blocker = [...RESIDUAL_ROUTE_MINOR, { severity: "blocker", title: "fatal", location: "x" }];
    const attempts = [
      { findings: RESIDUAL_ROUTE_MAJOR, extra: [], pattern: /RESIDUAL-PROOF-SEVERITY/u },
      { findings: blocker, extra: ["--reason-class", RESIDUAL_ROUTE_CLASS], pattern: /RESIDUAL-PROOF-SEVERITY/u },
      { findings: RESIDUAL_ROUTE_MINOR, extra: ["--reason-class", RESIDUAL_ROUTE_CLASS], pattern: /RESIDUAL-PROOF-CLASS/u },
      { findings: RESIDUAL_ROUTE_MAJOR, extra: ["--reason-class", "some-other-class"], pattern: /RESIDUAL-PROOF-CLASS/u },
    ];
    for (const { findings, extra, pattern } of attempts) {
      let confirmationAsked = false;
      assert.throws(() => runHumanApproval(residualRouteArgv("authorize-critical", dirs, extra), residualRouteDependencies(findings, {
        readConfirmation: () => { confirmationAsked = true; return "approve"; },
      })), pattern);
      assert.equal(confirmationAsked, false);
      assert.equal(existsSync(criticalArtifacts(dirs, RESIDUAL_ROUTE_KIND).request), false);
    }
    assert.throws(
      () => runHumanApproval([
        "prepare-critical", "--repo-root", dirs.repoRoot, "--directory", dirs.directory,
        "--feature-id", FEATURE_ID, "--plan", PLAN, "--spec", SPEC,
        "--kind", "push", "--reason-class", RESIDUAL_ROUTE_CLASS, "--subject-sha256", "a".repeat(64), "--expires-at", futureExpiry(),
      ], residualRouteDependencies(RESIDUAL_ROUTE_MINOR)),
      /--reason-class is only valid for --kind accept-residual-critic-findings/u,
    );
  } finally {
    cleanup(dirs);
  }
});

import { designSigningApprovalModeRefusal } from "./po-human-approval.mjs";
import { readHumanApprovalMode as readApprovalModeForSigning } from "../lib/critical-human-proof-policy.mjs";

// 17 (AGY greenfield): a design signature binds the candidate commit and tree. While pipeline.user.yaml is untracked or edited the
// mode reads "uncommitted"; committing it after the signature moved the candidate, approve-plan refused the proof and the PO signed
// twice. The signing path now refuses before any prompt, with the repair named.
test("17 a design signature is refused before the prompt while pipeline.user.yaml is not part of HEAD", () => {
  const root = mkdtempSync(join(tmpdir(), "dab-mode-"));
  const git = (...args) => execFileSync("git", ["-C", root, "-c", "user.name=T", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8" });
  try {
    git("init", "-q");
    writeFileSync(join(root, "README.md"), "x\n");
    git("add", "README.md");
    git("commit", "-q", "-m", "init");
    assert.equal(designSigningApprovalModeRefusal(readApprovalModeForSigning(root)), null, "no mode file at all: the source has no opinion");
    writeFileSync(join(root, "pipeline.user.yaml"), "gates:\n  human_approval: signature\n");
    const untracked = designSigningApprovalModeRefusal(readApprovalModeForSigning(root));
    assert.equal(untracked?.code, "DAB-SIGN-APPROVAL-MODE-UNCOMMITTED");
    assert.match(untracked.message, /commit pipeline\.user\.yaml/u);
    git("add", "pipeline.user.yaml");
    git("commit", "-q", "-m", "mode");
    assert.equal(designSigningApprovalModeRefusal(readApprovalModeForSigning(root)), null, "a committed mode file is part of the candidate");
    writeFileSync(join(root, "pipeline.user.yaml"), "gates:\n  human_approval: chat\n");
    assert.equal(designSigningApprovalModeRefusal(readApprovalModeForSigning(root))?.code, "DAB-SIGN-APPROVAL-MODE-UNCOMMITTED", "an edit against HEAD is refused too");
    const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "po-human-approval.mjs"), "utf8");
    assert.match(source, /const modeRefusal = designSigningApprovalModeRefusal\(mode\);\s+if \(modeRefusal !== null\) throw modeRefusal;\s+if \(!policy\.ok\) return null;/u, "the observation refuses before any other use of the mode");
    assert.match(source, /error\?\.code === DESIGN_SIGNING_APPROVAL_MODE_UNCOMMITTED\) throw error;/u, "the typed refusal is not collapsed into the generic invalid-request refusal");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// A18-M2 (AC-264): the refusal above covered the design signature only. Every other sign-intent kind (a bare digest and each
// --request schema) must refuse BEFORE the confirmation, the passphrase prompt or any spawn while pipeline.user.yaml is not part of HEAD.
const M2_SIGN_KINDS = [
  ["a bare digest", null],
  ["a quality-package request", "pipeline.signed-quality-package-request.v1"],
  ["an adoption request", "pipeline.architecture-adoption-approval-request.v1"],
  ["a bootstrap acknowledgement request", "pipeline.bootstrap-acknowledgement-request.v1"],
  ["a guard-override signature digest request", "pipeline.human-guard-override-signature-digest.v1"],
  ["a portable Critic export request", "pipeline.portable-critic-export-request.v1"],
  ["an unknown-schema request", "pipeline.some-future-request.v1"],
];
for (const [label, schema] of M2_SIGN_KINDS) {
  test(`A18-M2 sign-intent for ${label} refuses before any prompt while pipeline.user.yaml is not committed`, async () => {
    const dirs = fixtureDirs();
    try {
      keyFixture(dirs.directory);
      anchorFixtureKey(dirs.repoRoot, dirs.directory);
      writeFileSync(join(dirs.repoRoot, "pipeline.user.yaml"), "gates:\n  human_approval: signature\n");
      const intentSha256 = "b".repeat(64);
      const argv = ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory];
      if (schema === null) argv.push("--intent-sha256", intentSha256);
      else {
        mkdirSync(join(dirs.repoRoot, "scratch"), { recursive: true });
        writeFileSync(join(dirs.repoRoot, "scratch", "m2-request.json"), JSON.stringify({ schema, intentSha256, approvalIntent: { sha256: intentSha256 }, intent: { sha256: intentSha256 } }));
        argv.push("--request", "scratch/m2-request.json");
      }
      let asked = 0, spawned = 0;
      await assert.rejects(
        async () => runHumanApproval(argv, disclosureChannel({ readConfirmation: () => { asked++; return "approve"; }, spawn: () => { spawned++; throw Error("unexpected signing"); } })),
        error => error.code === "PO-SIGN-APPROVAL-MODE-UNCOMMITTED" && /commit pipeline\.user\.yaml/u.test(error.message) && /Repair:/u.test(error.message),
      );
      assert.equal(asked, 0);
      assert.equal(spawned, 0);
    } finally { cleanup(dirs); }
  });
}

test("C61: GS-1 HGO override targeting uncommitted pipeline.user.yaml bypasses PO-SIGN-APPROVAL-MODE-UNCOMMITTED while non-GS-1 HGO overrides still refuse", { skip: REQUIRES_OPENSSL }, async () => {
  const dirs = hgoFixtureDirs();
  try {
    keyFixture(dirs.directory);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    writeFileSync(join(dirs.repoRoot, "pipeline.user.yaml"), 'schema: "pipeline.user.v3"\ngates:\n  human_approval: "signature"\n# uncommitted edit\n');
    // 1. Real GS-1 override targeting pipeline.user.yaml: bare --intent-sha256 passes PO-SIGN-APPROVAL-MODE-UNCOMMITTED and signs.
    const gs1 = armHgoRequest(dirs.repoRoot, { file_path: "pipeline.user.yaml", content: 'schema: "pipeline.user.v3"\ngates:\n  human_approval: "signature"\n' });
    const bareResult = await runHumanApproval(
      ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", gs1.intent.sha256],
      disclosureChannel({ readConfirmation: () => "approve", readPassphrase: () => TEST_PASSPHRASE }),
    );
    assert.equal(bareResult.ok, true, JSON.stringify(bareResult));
    // 2. Real GS-1 override via --request scratch/hgo-gs1-request.json also passes PO-SIGN-APPROVAL-MODE-UNCOMMITTED.
    mkdirSync(join(dirs.repoRoot, "scratch"), { recursive: true });
    const reqPath = "scratch/hgo-gs1-request.json";
    writeFileSync(join(dirs.repoRoot, reqPath), JSON.stringify({
      schema: "pipeline.human-guard-override-signature-digest.v1",
      requestSha256: gs1.requestSha256,
      planSha256: gs1.planSha256,
      selectionSha256: gs1.intent.value.subjectSha256,
      intentSha256: gs1.intent.sha256,
    }, null, 2));
    const reqResult = await runHumanApproval(
      ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--request", reqPath],
      disclosureChannel({ readConfirmation: () => "approve", readPassphrase: () => TEST_PASSPHRASE }),
    );
    assert.equal(reqResult.ok, true, JSON.stringify(reqResult));
    // 3. Real HGO override targeting a different file while pipeline.user.yaml is uncommitted MUST still refuse before prompt/spawn.
    const other = armHgoRequest(dirs.repoRoot, { file_path: "notes.md", content: "unrelated edit\n" });
    let asked = 0, spawned = 0;
    await assert.rejects(
      async () => runHumanApproval(
        ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", other.intent.sha256],
        disclosureChannel({ readConfirmation: () => { asked++; return "approve"; }, spawn: () => { spawned++; throw Error("unexpected"); } }),
      ),
      (error) => error.code === "PO-SIGN-APPROVAL-MODE-UNCOMMITTED",
    );
    assert.equal(asked, 0);
    assert.equal(spawned, 0);
  } finally { cleanup(dirs); }
});

test("C64: pre-commit pipelineCommitScope populates eligiblePaths so GS-1 commit-scope overrides bypass PO-SIGN-APPROVAL-MODE-UNCOMMITTED while non-GS-1 commit scopes refuse and forged paths fail closed", { skip: REQUIRES_OPENSSL }, async () => {
  const dirs = hgoFixtureDirs();
  try {
    keyFixture(dirs.directory);
    anchorFixtureKey(dirs.repoRoot, dirs.directory);
    writeFileSync(join(dirs.repoRoot, "pipeline.user.yaml"), 'schema: "pipeline.user.v3"\ngates:\n  human_approval: "signature"\n# uncommitted reinstall edit\n');
    const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: dirs.repoRoot, encoding: "utf8" }).stdout.trim();
    const indexTree = spawnSync("git", ["write-tree"], { cwd: dirs.repoRoot, encoding: "utf8" }).stdout.trim();
    const scriptPath = join(PLUGIN_ROOT, "scripts", "guard-human-override.mjs");
    const armCommitScope = (protectedPaths) => {
      const toolInput = {
        command: "git commit",
        pipelineCommitScope: { schema: "pipeline.pre-commit-protected-scope.v1", head, indexTree, protectedPaths },
      };
      const denials = [{ guard: "pre-commit-hook", reason: `PB-GUARD-HOOKS: protected path(s) staged for commit; paths ${protectedPaths.join(", ")}` }];
      const recorded = recordHumanGuardDenial({ rootDir: dirs.repoRoot, pluginRoot: PLUGIN_ROOT, toolName: "Bash", toolInput, denials });
      assert.equal(recorded.status, "planned", JSON.stringify(recorded));
      const plan = planHumanGuardOverride({ rootDir: dirs.repoRoot, pluginRoot: PLUGIN_ROOT, requestSha256: recorded.requestSha256, scriptPath });
      const prepared = prepareHumanGuardOverrideAuthorization({
        rootDir: dirs.repoRoot, pluginRoot: PLUGIN_ROOT, requestSha256: recorded.requestSha256, planSha256: plan.planSha256, reason: HGO_SIGNATURE_REASON, scriptPath,
      });
      const signing = prepareHumanGuardOverrideForSignature({
        rootDir: dirs.repoRoot, pluginRoot: PLUGIN_ROOT, requestSha256: recorded.requestSha256, scriptPath,
      });
      return { plan, prepared, signing };
    };

    // 1. Pre-commit commit-scope override carrying pipeline.user.yaml populates eligiblePaths and signs cleanly.
    const gs1Commit = armCommitScope(["pipeline.user.yaml", "project/pipeline.json"]);
    assert.deepEqual(gs1Commit.plan.eligiblePaths, ["pipeline.user.yaml", "project/pipeline.json"]);
    assert.equal(gs1Commit.plan.commandClass, "git-commit");
    const signed = await runHumanApproval(
      ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", gs1Commit.signing.intentSha256],
      disclosureChannel({ readConfirmation: () => "approve", readPassphrase: () => TEST_PASSPHRASE }),
    );
    assert.equal(signed.ok, true, JSON.stringify(signed));

    // 2. Pre-commit commit-scope override NOT carrying pipeline.user.yaml still refuses with PO-SIGN-APPROVAL-MODE-UNCOMMITTED.
    const otherCommit = armCommitScope(["project/pipeline.json"]);
    assert.deepEqual(otherCommit.plan.eligiblePaths, ["project/pipeline.json"]);
    let asked = 0;
    await assert.rejects(
      async () => runHumanApproval(
        ["sign-intent", "--repo-root", dirs.repoRoot, "--directory", dirs.directory, "--intent-sha256", otherCommit.signing.intentSha256],
        disclosureChannel({ readConfirmation: () => { asked++; return "approve"; } }),
      ),
      (error) => error.code === "PO-SIGN-APPROVAL-MODE-UNCOMMITTED",
    );
    assert.equal(asked, 0);

    // 3. Forged pipelineCommitScope smuggling a hard-boundary or cross-boundary path is refused fail-closed.
    const { humanGuardOverrideInternals } = await import("../lib/human-guard-override.mjs");
    const hardInput = { command: "git commit", pipelineCommitScope: { schema: "pipeline.pre-commit-protected-scope.v1", head, indexTree, protectedPaths: [".git/config"] } };
    const escapeInput = { command: "git commit", pipelineCommitScope: { schema: "pipeline.pre-commit-protected-scope.v1", head, indexTree, protectedPaths: ["../outside.txt"] } };
    const hardElig = humanGuardOverrideInternals.eligibility(dirs.repoRoot, "Bash", hardInput);
    assert.equal(hardElig.eligible, false);
    assert.equal(hardElig.code, "HGO-NONOVERRIDABLE-PATH");
    const escapeElig = humanGuardOverrideInternals.eligibility(dirs.repoRoot, "Bash", escapeInput);
    assert.equal(escapeElig.eligible, false);
    assert.equal(escapeElig.code, "HGO-NONOVERRIDABLE-CROSS-BOUNDARY");
    const forgedHard = recordHumanGuardDenial({
      rootDir: dirs.repoRoot, pluginRoot: PLUGIN_ROOT, toolName: "Bash", toolInput: hardInput,
      denials: [{ guard: "pre-commit-hook", reason: "PB-GUARD-HOOKS: forged" }],
    });
    assert.notEqual(forgedHard.status, "planned");
    const forgedEscape = recordHumanGuardDenial({
      rootDir: dirs.repoRoot, pluginRoot: PLUGIN_ROOT, toolName: "Bash", toolInput: escapeInput,
      denials: [{ guard: "pre-commit-hook", reason: "PB-GUARD-HOOKS: forged" }],
    });
    assert.notEqual(forgedEscape.status, "planned");
  } finally { cleanup(dirs); }
});

/* ------------------------------------------------------------------------- *
 * C30I-S6 (queue C30-21, criterion AC-109): a signing step that fails (a mistyped
 * passphrase makes OpenSSL exit non-zero) ends the ceremony cleanly, so the next
 * entry works at once. The fixture repository carries an initialized session-authority
 * registry (catalogue present), which is what makes every ceremony hold a registry
 * member; without a catalogue no member exists and the defect cannot show.
 * ------------------------------------------------------------------------- */
import { inspectSessionAuthorityRegistryRead } from "../lib/session-authority-registry.mjs";
import { prepareSessionAuthorityRegistryFixture } from "../lib/test-item-approved-course-fixture.mjs";

function c30i6Registry(dirs) {
  return prepareSessionAuthorityRegistryFixture({ root: realpathSync(dirs.repoRoot) }).repository;
}
/** A spawn that answers the readiness probe like the healthy stub and the signing call like OpenSSL: a non-zero exit while `state.fail` is above zero. */
function c30i6Spawn(state) {
  return (executable, args, options) => {
    const signing = executable === "openssl" && args[0] === "pkeyutl" && args.some((entry) => /po-private\.pem$/u.test(String(entry)));
    if (!signing) return executable === "openssl" ? answerOpensslProbe(executable, args) : spawnSync(executable, args, { stdio: "pipe" });
    state.signCalls += 1;
    if (state.fail > 0) { state.fail -= 1; return { status: 1 }; }
    const key = createPrivateKey({ key: readFileSync(args[args.indexOf("-inkey") + 1], "utf8"), format: "pem", passphrase: LEVER_PASSPHRASE });
    writeFileSync(args[args.indexOf("-out") + 1], sign(null, readFileSync(args[args.indexOf("-in") + 1]), key));
    return { status: 0 };
  };
}
function c30i6Ceremony(dirs, state) {
  const observed = { commit: "d".repeat(40), tree: "e".repeat(40) };
  return runHumanApproval(["authorize-critical", ...criticalRequestArgs(dirs, { subjectSha256: "a".repeat(64) })],
    { observeCandidate: () => observed, readConfirmation: () => "approve", spawn: c30i6Spawn(state) });
}
function c30i6Fixture() {
  const dirs = fixtureDirs();
  writeFileSync(join(dirs.repoRoot, "plan.md"), "plan bytes\n");
  writeFileSync(join(dirs.repoRoot, "spec.md"), "spec bytes\n");
  keyFixture(dirs.directory);
  return dirs;
}

test("C30I-S6: a failed signing (a mistyped passphrase) ends the ceremony cleanly and the very next entry works at once", () => {
  const dirs = c30i6Fixture();
  try {
    const repository = c30i6Registry(dirs);
    const state = { fail: 3, signCalls: 0 };
    assert.throws(() => c30i6Ceremony(dirs, state), /openssl failed/u);
    assert.deepEqual(inspectSessionAuthorityRegistryRead({ repository }), { status: "readable" }, "the registry reads after the failed signing: nothing is left half-way");
    assert.deepEqual(c30i6CeremonyFiles(repository).filter((name) => name.endsWith(".terminal-observed.json")).length, 1, "the failed ceremony ended with its terminal record");
    const second = c30i6Ceremony(dirs, state);
    assert.equal(second.ok, true);
    assert.equal(second.code, "PO-HUMAN-CRITICAL-AUTHORIZATION-READY");
    assert.equal(state.signCalls, 4);
  } finally { cleanup(dirs); }
});

function c30i6Confirming(dirs, state, confirmations) {
  const observed = { commit: "d".repeat(40), tree: "e".repeat(40) };
  // C66-SIGNONCE: the disclosure is printed (not a typed confirmation), and it is printed once per run, not once per passphrase attempt.
  return runHumanApproval(["authorize-critical", ...criticalRequestArgs(dirs, { subjectSha256: "a".repeat(64) })],
    disclosureChannel({ observeCandidate: () => observed, readConfirmation: (prompt) => { confirmations.push(prompt); return "approve"; }, spawn: c30i6Spawn(state) }));
}

test("C30I-S6 (4): a mistyped passphrase may be retyped inside the same run; every attempt signs the same confirmed intent and the confirmation is not repeated", () => {
  const dirs = c30i6Fixture();
  try {
    c30i6Registry(dirs);
    const state = { fail: 2, signCalls: 0 }, confirmations = [];
    const result = c30i6Confirming(dirs, state, confirmations);
    assert.equal(result.ok, true);
    assert.equal(state.signCalls, 3, "two refused passphrases and the accepted one");
    assert.equal(confirmations.length, 1, "the confirmation is asked once, not once per attempt");
    const artifacts = criticalArtifacts(dirs);
    assert.equal(JSON.parse(readFileSync(artifacts.proof, "utf8")).schema, "pipeline.po-approval-proof.v1");
    assert.equal(existsSync(artifacts.intent), false, "the temporary intent file is gone");
    assert.equal(existsSync(artifacts.signature), false, "the temporary signature file is gone");
  } finally { cleanup(dirs); }
});

test("C30I-S6 (2)+(4): three refused passphrases end the run cleanly with one line that says to run the same command again, nothing is written, and the rerun needs no repair", () => {
  const dirs = c30i6Fixture();
  try {
    const repository = c30i6Registry(dirs);
    const state = { fail: 3, signCalls: 0 }, confirmations = [];
    assert.throws(() => c30i6Confirming(dirs, state, confirmations), (error) => /3 passphrase attempts/u.test(error.message) && /run the same command again/u.test(error.message) && !/\n/u.test(error.message));
    assert.equal(state.signCalls, 3);
    assert.equal(confirmations.length, 1);
    const artifacts = criticalArtifacts(dirs);
    assert.equal(existsSync(artifacts.proof), false, "a refused signing records no proof");
    assert.equal(existsSync(artifacts.signer), false);
    assert.equal(existsSync(artifacts.intent), false);
    assert.equal(existsSync(artifacts.signature), false);
    assert.deepEqual(inspectSessionAuthorityRegistryRead({ repository }), { status: "readable" });
    assert.equal(c30i6Confirming(dirs, state, confirmations).ok, true, "the same command, run again, signs at once");
  } finally { cleanup(dirs); }
});

test("C33-ACCEPT-HEAL2 (AC-108 closest): a PO-CEREMONY-EXECUTOR refusal prints as a typed refusal with cause and plugin-refresh repair, never a raw stack", async () => {
  const { formatHumanApprovalFailure } = await import("./po-human-approval.mjs");
  const { registerPoHumanApprovalCeremonyExecutor } = await import("../lib/po-human-approval-ceremony-core.mjs");
  let thrown = null;
  try { registerPoHumanApprovalCeremonyExecutor("not a function"); } catch (error) { thrown = error; }
  assert.equal(thrown?.code, "PO-CEREMONY-EXECUTOR-INVALID");
  for (const code of ["PO-CEREMONY-EXECUTOR-UNREGISTERED", "PO-CEREMONY-EXECUTOR-INVALID", "PO-CEREMONY-EXECUTOR-CONFLICT"]) {
    const error = Object.assign(new Error("owner refusal"), { name: "PoCeremonyOwnerError", code });
    const printed = formatHumanApprovalFailure(error);
    assert.match(printed, new RegExp(`^PO-HUMAN-APPROVAL-FAILED: ${code}: `, "u"));
    assert.match(printed, /\nRepair: refresh the plugin installation with `claude plugin update pipeline-core@agent-pipeline-local --scope user`/u);
    assert.match(printed, /docs\/claude-local-plugin-development\.md/u); assert.match(printed, /restart the session, and run the same command again/u); assert.match(printed, /Nothing was signed or written/u);
    assert.doesNotMatch(printed, /\n\s+at /u);
  }
  assert.match(formatHumanApprovalFailure(thrown), /PO-CEREMONY-EXECUTOR-INVALID/u);
});

test("C30I-S6: the printed failure of a ceremony carries the repair a refusal names, on its own line, and stays one line when there is none", async () => {
  const { formatHumanApprovalFailure } = await import("./po-human-approval.mjs");
  assert.equal(formatHumanApprovalFailure(new Error("plain refusal")), "PO-HUMAN-APPROVAL-FAILED: plain refusal\n");
  const withRepair = Object.assign(new Error("chat:member-source-drift"), { repair: "run node x/routine-repair.mjs run move-aside --no-goldfish-running --root <root> --reason \"<why>\"" });
  assert.equal(formatHumanApprovalFailure(withRepair), "PO-HUMAN-APPROVAL-FAILED: chat:member-source-drift\nRepair: run node x/routine-repair.mjs run move-aside --no-goldfish-running --root <root> --reason \"<why>\"\n");
  assert.equal(formatHumanApprovalFailure(Object.assign(new Error("x"), { repair: 5 })), "PO-HUMAN-APPROVAL-FAILED: x\n", "only a text repair is printed");
});

/** Runs one ceremony in a child process that ends (SIGKILL) at the signing step, so the ceremony is left half-way by a process that is gone. */
function c30i6Killed(dirs, home) {
  const pem = readFileSync(join(dirs.directory, "po-private.pem"), "utf8");
  if (pem.includes("-----BEGIN PRIVATE KEY-----")) writeFileSync(join(dirs.directory, "po-private.pem"), createPrivateKey(pem).export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: LEVER_PASSPHRASE }));
  const code = `
    import { spawnSync } from "node:child_process";
    const { runHumanApproval } = await import(process.env.C30I6_MODULE);
    const repoRoot = process.env.C30I6_REPO, directory = process.env.C30I6_DIR, home = process.env.C30I6_HOME;
    runHumanApproval(["authorize-critical", "--repo-root", repoRoot, "--directory", directory, "--feature-id", "cyb-4", "--plan", "plan.md", "--spec", "spec.md", "--kind", "push", "--subject-sha256", "${"a".repeat(64)}", "--expires-at", "2999-01-01T00:00:00.000Z"],
      { observeCandidate: () => ({ commit: "${"d".repeat(40)}", tree: "${"e".repeat(40)}" }), readConfirmation: () => "approve", isTTY: true, homedirFn: () => home,
        spawn: (executable, args, options) => {
          if (executable === "openssl" && args[0] === "pkeyutl" && args.some((entry) => /po-private[.]pem$/u.test(String(entry)))) process.kill(process.pid, "SIGKILL");
          const run = spawnSync(executable, args, { stdio: "pipe", cwd: options?.cwd });
          return { status: run.status, stdout: run.stdout, stderr: run.stderr, error: run.error };
        } });`;
  return spawnSync(process.execPath, ["--input-type=module", "-e", code],
    { encoding: "utf8", env: { ...process.env, C30I6_MODULE: new URL("./po-human-approval.mjs", import.meta.url).href, C30I6_REPO: dirs.repoRoot, C30I6_DIR: dirs.directory, C30I6_HOME: home } });
}
const c30i6CeremonyFiles = (repository) => {
  const dir = join(repository.commonDir, "agent-pipeline", "chat-gate-ceremonies");
  return existsSync(dir) ? readdirSync(dir).sort() : [];
};

for (const variant of ["the process ended while signing (member and records agree, owner gone)", "the process ended after the terminal record was written and before the registry member followed (member lags the records)"]) {
  test(`C30I-S6 (1)+(3): ${variant} -- the next ceremony start retires it with a note and then succeeds`, { skip: REQUIRES_OPENSSL }, () => {
    const dirs = c30i6Fixture(), home = outsideRepositoryTemp("po-c30i6-home-");
    try {
      const repository = c30i6Registry(dirs);
      const killed = c30i6Killed(dirs, home);
      assert.equal(killed.signal, "SIGKILL", `the child must end at the signing step: ${killed.stderr}`);
      const before = c30i6CeremonyFiles(repository);
      assert.equal(before.length, 2, `reserved and running, no terminal: ${before.join(", ")}`);
      const id = before[0].split(".")[0];
      if (variant.includes("lags")) {
        // The terminal record exists on disk while the registry member still says it runs: the exact state a process that ended between the two writes leaves.
        const running = JSON.parse(readFileSync(join(repository.commonDir, "agent-pipeline", "chat-gate-ceremonies", `${id}.running.json`), "utf8"));
        writeFileSync(join(repository.commonDir, "agent-pipeline", "chat-gate-ceremonies", `${id}.terminal-observed.json`), canonical({ ...running, phase: "terminal-observed", terminal: "cancelled" }), { mode: 0o600 });
      }
      const state = { fail: 0, signCalls: 0 };
      const result = c30i6Ceremony(dirs, state);
      assert.equal(result.ok, true, "the next entry works at once, with no repair");
      const after = c30i6CeremonyFiles(repository);
      assert.ok(after.includes(`${id}.terminal-observed.json`), "the abandoned ceremony now has its terminal record");
      assert.equal(JSON.parse(readFileSync(join(repository.commonDir, "agent-pipeline", "chat-gate-ceremonies", `${id}.terminal-observed.json`), "utf8")).terminal, "cancelled");
      assert.deepEqual(inspectSessionAuthorityRegistryRead({ repository }), { status: "readable" });
    } finally { cleanup(dirs); rmSync(home, { recursive: true, force: true }); }
  });
}

test("C30I-S6 (3): a half-way ceremony whose owner was never recorded is not retired on a guess; the refusal names the runnable repair", { skip: REQUIRES_OPENSSL }, () => {
  const dirs = c30i6Fixture(), home = outsideRepositoryTemp("po-c30i6-home-");
  try {
    const repository = c30i6Registry(dirs);
    assert.equal(c30i6Killed(dirs, home).signal, "SIGKILL");
    // C30J-J3 (QG-04): this case used a terminal record written before the member followed, so the member was BEHIND its records. That state is provably a
    // writer that ended inside its registry boundary and is now closed without an owner record (lib/chat-gate-ceremony.test.mjs). The state that must stay
    // refused when no owner was recorded is the one the analysis keeps refusing: the member AHEAD of its records (a record it already saw is gone).
    const dir = join(repository.commonDir, "agent-pipeline", "chat-gate-ceremonies");
    rmSync(join(dir, `${c30i6CeremonyFiles(repository)[0].split(".")[0]}.running.json`));
    rmSync(join(repository.commonDir, "agent-pipeline", "chat-gate-ceremony-owners"), { recursive: true, force: true });
    assert.throws(() => c30i6Ceremony(dirs, { fail: 0, signCalls: 0 }), (error) => typeof error.repair === "string"
      && /routine-repair\.mjs run move-aside --no-goldfish-running --root /u.test(error.repair) && /owner/u.test(error.repair));
  } finally { cleanup(dirs); rmSync(home, { recursive: true, force: true }); }
});

test("C30I-S6 (3): a ceremony that is still running in this process is never retired by a ceremony that starts meanwhile", () => {
  const dirs = c30i6Fixture();
  try {
    const repository = c30i6Registry(dirs);
    const state = { fail: 0, signCalls: 0 };
    let nested = null;
    const inner = c30i6Spawn(state);
    const observed = { commit: "d".repeat(40), tree: "e".repeat(40) };
    const outerSpawn = (executable, args, options) => {
      const signing = executable === "openssl" && args[0] === "pkeyutl" && args.some((entry) => /po-private\.pem$/u.test(String(entry)));
      if (signing && nested === null) {
        nested = "started";
        try { runHumanApproval(["authorize-critical", ...criticalRequestArgs(dirs, { kind: "publication", subjectSha256: "a".repeat(64) })], { observeCandidate: () => observed, readConfirmation: () => "approve", spawn: c30i6Spawn({ fail: 0, signCalls: 0 }) }); nested = "completed"; }
        catch (error) { nested = `refused: ${error.message}`; }
        const terminals = c30i6CeremonyFiles(repository).filter((name) => name.endsWith(".terminal-observed.json"));
        const cancelled = terminals.filter((name) => JSON.parse(readFileSync(join(repository.commonDir, "agent-pipeline", "chat-gate-ceremonies", name), "utf8")).terminal === "cancelled");
        assert.deepEqual(cancelled, [], "no ceremony of a running owner is ever cancelled by someone else");
      }
      return inner(executable, args, options);
    };
    const result = runHumanApproval(["authorize-critical", ...criticalRequestArgs(dirs, { subjectSha256: "a".repeat(64) })], { observeCandidate: () => observed, readConfirmation: () => "approve", spawn: outerSpawn });
    assert.equal(result.ok, true, `the outer ceremony still completes (nested: ${nested})`);
  } finally { cleanup(dirs); }
});

test("C42-APPROVE-QUOTES: requireExplicitConfirmation accepts quoted \"approve\" and 'approve' while rejecting malformed tokens", async () => {
  const { requireExplicitConfirmation } = await import("./po-human-approval-part-3.mjs");
  for (const token of ["approve", '"approve"', "'approve'"]) {
    assert.doesNotThrow(
      () => requireExplicitConfirmation(["summary line"], { readConfirmation: () => token }),
      `token ${token} must be accepted`,
    );
  }
  for (const bad of ['"approve', " approve ", "APPROVE", "yes", ""]) {
    assert.throws(
      () => requireExplicitConfirmation(["summary line"], { readConfirmation: () => bad }),
      /approval cancelled/u,
      `token ${bad} must be rejected`,
    );
  }
});

test("ADR-0117 rotate-trust-anchor: human-only, rotates by current-anchor signature and by lost-key recovery, immediately revoking the old key and writing an audit log", async () => {
  assert.equal(HUMAN_PO_SIGNING_COMMANDS.includes("rotate-trust-anchor"), true, "rotate-trust-anchor must be human-only");
  const { readCriticalHumanProofPolicy, TRUST_ANCHOR_ROTATION_AUDIT_PATH } = await import("../lib/critical-human-proof-policy.mjs");
  const { createFeatureAcceptanceRequest, verifyFeatureAcceptanceProof } = await import("../lib/close-acceptance-record.mjs");
  const { sign } = await import("node:crypto");

  const dirs = c30i6Fixture();
  const newKeyDir = mkdtempSync(join(tmpdir(), "po-rotate-new-"));
  try {
    const oldPair = generateKeyPairSync("ed25519");
    const newPair = generateKeyPairSync("ed25519");
    const thirdPair = generateKeyPairSync("ed25519");
    const oldPubPem = oldPair.publicKey.export({ type: "spki", format: "pem" });
    const newPubPem = newPair.publicKey.export({ type: "spki", format: "pem" });
    const thirdPubPem = thirdPair.publicKey.export({ type: "spki", format: "pem" });
    const oldSha = createHash("sha256").update(oldPubPem).digest("hex");
    const newSha = createHash("sha256").update(newPubPem).digest("hex");
    const thirdSha = createHash("sha256").update(thirdPubPem).digest("hex");

    // Seed old key directory (unencrypted fixture key wrapped with passphrase header check bypassed via fake spawn)
    writeFileSync(join(dirs.directory, "po-private.pem"), oldPair.privateKey.export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: "test" }));
    writeFileSync(join(dirs.directory, "po-public.pem"), oldPubPem);
    writeFileSync(join(dirs.directory, "trust-policy.json"), JSON.stringify({ keyReference: "po-old", publicKeySha256: oldSha, humanName: "Operator One" }, null, 2));

    writeFileSync(join(newKeyDir, "po-public.pem"), newPubPem);
    writeFileSync(join(newKeyDir, "trust-policy.json"), JSON.stringify({ keyReference: "po-new", publicKeySha256: newSha, humanName: "Operator One" }, null, 2));

    mkdirSync(join(dirs.repoRoot, "project"), { recursive: true });
    writeFileSync(join(dirs.repoRoot, "project/critical-human-proof.json"), JSON.stringify({
      schema: "pipeline.critical-human-proof-policy.v3",
      requiredKinds: ["push"],
      waivedKinds: [],
      trustAnchors: [{ keyReference: "po-old", publicKeySha256: oldSha }],
    }, null, 2) + "\n");

    const observed = { commit: "a".repeat(40), tree: "b".repeat(40) };
    const signWithKey = (privKey) => (executable, args) => {
      if (executable === "openssl" && args[0] === "pkeyutl" && args[1] === "-sign") {
        const inPath = args[args.indexOf("-in") + 1];
        const outPath = args[args.indexOf("-out") + 1];
        const sig = sign(null, readFileSync(inPath), privKey);
        writeFileSync(outPath, sig);
        return { status: 0, stdout: "", stderr: "" };
      }
      return { status: 0, stdout: "", stderr: "" };
    };

    // 1. Normal signed rotation:
    const rotated = runHumanApproval([
      "rotate-trust-anchor",
      "--repo-root", dirs.repoRoot,
      "--directory", dirs.directory,
      "--new-directory", newKeyDir,
      "--reason", "planned annual key rotation",
    ], {
      observeCandidate: () => observed,
      readConfirmation: () => "approve",
      isTTY: () => true,
      spawn: signWithKey(oldPair.privateKey),
      now: () => "2026-11-23T13:00:00.000Z",
    });
    assert.equal(rotated.ok, true);
    assert.equal(rotated.code, "TRUST-ANCHOR-ROTATED");
    assert.equal(rotated.mode, "signed-by-current-anchor");

    const afterSigned = readCriticalHumanProofPolicy(dirs.repoRoot);
    assert.equal(afterSigned.ok, true);
    assert.deepEqual(afterSigned.trustAnchors, [{ keyReference: "po-new", publicKeySha256: newSha }]);

    // Old key proof is immediately rejected; new key proof succeeds:
    const accReq = createFeatureAcceptanceRequest({ featureId: "demo-feat", candidate: observed, criticCourseKey: null, openChecks: ["manual check"] });
    const oldProof = { schema: "pipeline.po-approval-proof.v1", intentSha256: accReq.intentSha256, keyReference: "po-old", publicKey: oldPubPem, signatureBase64: sign(null, Buffer.from(accReq.intentSha256, "utf8"), oldPair.privateKey).toString("base64") };
    const newProof = { schema: "pipeline.po-approval-proof.v1", intentSha256: accReq.intentSha256, keyReference: "po-new", publicKey: newPubPem, signatureBase64: sign(null, Buffer.from(accReq.intentSha256, "utf8"), newPair.privateKey).toString("base64") };
    assert.equal(verifyFeatureAcceptanceProof({ featureId: "demo-feat", candidate: observed, criticCourseKey: null, openChecks: ["manual check"], proof: oldProof, trustAnchors: afterSigned.trustAnchors }).code, "ACCEPTANCE-PROOF-KEY-UNTRUSTED");
    assert.equal(verifyFeatureAcceptanceProof({ featureId: "demo-feat", candidate: observed, criticCourseKey: null, openChecks: ["manual check"], proof: newProof, trustAnchors: afterSigned.trustAnchors }).verified, true);

    // 2. Trying to rotate again using the revoked old key is refused:
    const thirdPubPath = join(newKeyDir, "third-public.pem");
    writeFileSync(thirdPubPath, thirdPubPem);
    assert.throws(() => runHumanApproval([
      "rotate-trust-anchor",
      "--repo-root", dirs.repoRoot,
      "--directory", dirs.directory,
      "--new-public-key", thirdPubPath,
      "--new-key-reference", "po-third",
      "--reason", "attempt with revoked key",
    ], {
      observeCandidate: () => observed,
      readConfirmation: () => "approve",
      isTTY: () => true,
      spawn: signWithKey(oldPair.privateKey),
    }), /TRUST-ANCHOR-ROTATE-CURRENT-KEY-UNTRUSTED/u);

    // 3. Lost-key recovery without --confirm-recovery is refused:
    assert.throws(() => runHumanApproval([
      "rotate-trust-anchor",
      "--repo-root", dirs.repoRoot,
      "--lost-current-key",
      "--new-public-key", thirdPubPath,
      "--new-key-reference", "po-third",
      "--reason", "hardware key lost",
    ], { readConfirmation: () => "approve" }), /--confirm-recovery/u);

    // 4. Lost-key recovery with --confirm-recovery succeeds and appends second audit entry:
    const recovered = runHumanApproval([
      "rotate-trust-anchor",
      "--repo-root", dirs.repoRoot,
      "--lost-current-key",
      "--confirm-recovery",
      "--new-public-key", thirdPubPath,
      "--new-key-reference", "po-third",
      "--reason", "hardware key lost",
    ], {
      readConfirmation: () => "approve",
      now: () => "2026-11-23T13:05:00.000Z",
    });
    assert.equal(recovered.ok, true);
    assert.equal(recovered.mode, "lost-key-attended-recovery");
    const afterRecovery = readCriticalHumanProofPolicy(dirs.repoRoot);
    assert.deepEqual(afterRecovery.trustAnchors, [{ keyReference: "po-third", publicKeySha256: thirdSha }]);

    const auditLines = readFileSync(join(dirs.repoRoot, TRUST_ANCHOR_ROTATION_AUDIT_PATH), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(auditLines.length, 2);
    assert.equal(auditLines[0].mode, "signed-by-current-anchor");
    assert.equal(auditLines[0].authorization.signedByKeyReference, "po-old");
    assert.equal(auditLines[1].mode, "lost-key-attended-recovery");
    assert.equal(auditLines[1].newAnchor.keyReference, "po-third");
  } finally {
    cleanup(dirs);
    rmSync(newKeyDir, { recursive: true, force: true });
  }
});

// ---- C68 D1 (R14 + A17; AC-264 is the closest existing accepted criterion, Spec unchanged): nothing to paste back, and the mirrors of an expired proof are set aside before the next wait ----
test("C68-D1 A17: every after-signing text and the collected proof say plainly that the PO pastes nothing back (Waiter v2 auto default and off opt-out)", async () => {
  const { awaitSignatureFields, waitForSignedProof } = await import("../lib/signed-proof-wait.mjs");
  const offRoot = mkdtempSync(join(tmpdir(), "c68-d1-off-"));
  try {
    writeFileSync(join(offRoot, "pipeline.user.yaml"), "gates:\n  signature_wait: off\n");
    const fields = awaitSignatureFields({ root: tmpdir(), proofPath: "scratch/x-proof-1.json", signCommand: "node sign-this", env: {} });
    assert.equal(fields.signatureWaitMode, "auto");
    assert.match(fields.poNow, /waiting for scratch\/x-proof-1\.json automatically[\s\S]*do not need to reply in chat \(nothing to paste back\)/iu, "default auto mode waits automatically with nothing to paste back");
    assert.match(fields.afterSigning, /Signature Waiter v2[\s\S]*Never ask the PO to paste back the proof file \(nothing to paste back\)/iu, "auto mode after-signing instruction");
    assert.equal(fields.reportBackRequired, false);
    for (const offFields of [
      awaitSignatureFields({ root: tmpdir(), proofPath: "scratch/x-proof-1.json", signCommand: "node sign-this", signatureWaitMode: "off", env: {} }),
      awaitSignatureFields({ root: offRoot, proofPath: "scratch/x-proof-1.json", signCommand: "node sign-this", env: {} }),
    ]) {
      assert.equal(offFields.signatureWaitMode, "off");
      assert.match(offFields.poNow, /reply in chat once signed[\s\S]*nothing to paste back/iu, "off mode reflects chat-reply flow with nothing to paste back");
      assert.match(offFields.afterSigning, /wait for the PO's chat reply/iu, "off mode after-signing instruction");
      assert.equal(offFields.reportBackRequired, false);
    }
  } finally { rmSync(offRoot, { recursive: true, force: true }); }
  const present = waitForSignedProof({ root: tmpdir(), proof: "scratch/x-proof-1.json", timeoutSeconds: 1, observe: () => ({ state: "present" }) });
  assert.equal(present.status, "proof-present");
  assert.equal(present.pasteBack, false, "the collected proof carries the fact");
  assert.match(present.next, /nothing to paste back/iu);
});

test("C68-D1 R14: after an expired proof the scratch mirrors of that request are set aside (renamed, never deleted), so the next wait cannot see the old signature; any other refusal leaves them alone", async () => {
  const { setAsideExpiredMirrors } = await import("./pipeline-state-c34-11.mjs");
  const { observeProofFile } = await import("../lib/signed-proof-wait.mjs");
  const repo = mkdtempSync(join(tmpdir(), "c68-d1-expired-"));
  try {
    execFileSync("git", ["init", "-q", repo]);
    mkdirSync(join(repo, "scratch"), { recursive: true });
    const common = join(repo, ".git");
    const mirror = criticalScratchArtifactPaths(repo, common, "push");
    for (const role of ["request", "proof", "authority", "signer"]) writeFileSync(mirror[role], JSON.stringify({ schema: role === "proof" ? "pipeline.po-approval-proof.v1" : "x" }));
    const proofRelative = `scratch/${basename(mirror.proof)}`;
    assert.equal(observeProofFile(repo, proofRelative).state, "present", "before: the old signature is there");
    assert.deepEqual(setAsideExpiredMirrors({ dir: repo, kind: "push", code: "CRITICAL-ACTION-REQUEST-MISMATCH" }), [], "another refusal moves nothing");
    assert.equal(existsSync(mirror.proof), true);
    const moved = setAsideExpiredMirrors({ dir: repo, kind: "push", code: "CRITICAL-ACTION-PROOF-EXPIRED" });
    assert.equal(moved.length, 4, JSON.stringify(moved));
    for (const role of ["request", "proof", "authority", "signer"]) assert.equal(existsSync(mirror[role]), false, `${role} mirror no longer sits at the fixed name`);
    for (const path of moved) assert.equal(existsSync(path), true, "set aside, never deleted");
    assert.equal(observeProofFile(repo, proofRelative).state, "absent", "after: the next wait starts from an empty path");
    assert.deepEqual(setAsideExpiredMirrors({ dir: repo, kind: "push", code: "CRITICAL-ACTION-PROOF-EXPIRED" }), [], "nothing left to move: idempotent");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

// C70-W (X11, AC-264): the PO terminal says, in one plain line, that nothing needs to be pasted back where the agent's proof wait sees the record.
import * as approvalCli from "./po-human-approval.mjs";
const nothingToPasteResult = (code, extra = {}) => ({ ok: true, code, intentSha256: "a".repeat(64), paths: { proof: "/repo/scratch/p.json" }, ...extra });
test("C70-W1: the sign-intent success output ends with one English line reflecting Waiter v2 auto default and off chat-reply mode", () => {
  assert.equal(typeof approvalCli.signatureRecordedLine, "function", "the line builder is exported");
  const offRoot = mkdtempSync(join(tmpdir(), "c70-w1-off-"));
  try {
    writeFileSync(join(offRoot, "pipeline.user.yaml"), "gates:\n  signature_wait: off\n");
    const autoLine = approvalCli.signatureRecordedLine(nothingToPasteResult("PO-HUMAN-SIGN-INTENT-READY"), { humanFacing: true, language: "en", env: {} });
    assert.equal(autoLine, "Your signature is saved. The agent is waiting for it automatically (nothing to paste back; only reply in chat if the wait timed out).\n");
    assert.doesNotMatch(autoLine, /within a few seconds|sees it on its own|nothing needs to be pasted/iu, "the line never claims automatic continuation within a few seconds");
    assert.doesNotMatch(autoLine, /claude|codex|antigravity|powershell|wsl|terminal/iu, "runner- and platform-neutral");
    assert.equal(autoLine.trimEnd().includes("\n"), false, "exactly one line");
    for (const offLine of [
      approvalCli.signatureRecordedLine(nothingToPasteResult("PO-HUMAN-SIGN-INTENT-READY"), { humanFacing: true, language: "en", signatureWaitMode: "off", env: {} }),
      approvalCli.signatureRecordedLine(nothingToPasteResult("PO-HUMAN-SIGN-INTENT-READY"), { humanFacing: true, language: "en", root: offRoot, env: {} }),
    ]) {
      assert.equal(offLine, "Your signature is saved. Type \"signed\" in the chat so the agent continues.\n");
      assert.doesNotMatch(offLine, /claude|codex|antigravity|powershell|wsl|terminal/iu, "runner- and platform-neutral");
      assert.equal(offLine.trimEnd().includes("\n"), false, "exactly one line");
    }
  } finally { rmSync(offRoot, { recursive: true, force: true }); }
});
test("C70-W2: the critical authorization (authorize-critical, push approval) success output carries the mode-aware line in en and de", () => {
  const result = nothingToPasteResult("PO-HUMAN-CRITICAL-AUTHORIZATION-READY", { action: { kind: "push" }, externalPaths: { proof: "/keys/proof-x.json" } });
  const offRoot = mkdtempSync(join(tmpdir(), "c70-w2-off-"));
  try {
    writeFileSync(join(offRoot, "pipeline.user.yaml"), "gates:\n  signature_wait: off\n");
    assert.equal(approvalCli.signatureRecordedLine(result, { humanFacing: true, language: "en", env: {} }), "Your signature is saved. The agent is waiting for it automatically (nothing to paste back; only reply in chat if the wait timed out).\n");
    const autoDe = approvalCli.signatureRecordedLine(result, { humanFacing: true, language: "de", env: {} });
    assert.equal(autoDe, "Ihre Signatur ist gespeichert. Der Agent wartet automatisch darauf (nichts zurückkopieren; nur im Chat antworten, falls das Zeitfenster abgelaufen ist).\n");
    assert.doesNotMatch(autoDe, /innerhalb weniger Sekunden|sieht sie selbst/u, "the German line makes no automatic timing promise either");
    assert.doesNotMatch(autoDe, /claude|codex|antigravity|powershell|wsl|terminal/iu, "runner- and platform-neutral");
    assert.equal(approvalCli.signatureRecordedLine(result, { humanFacing: true, language: "fr", env: {} }), approvalCli.signatureRecordedLine(result, { humanFacing: true, language: "en", env: {} }), "an unknown language falls back to English in auto mode");
    for (const opts of [{ signatureWaitMode: "off", env: {} }, { root: offRoot, env: {} }]) {
      assert.equal(approvalCli.signatureRecordedLine(result, { humanFacing: true, language: "en", ...opts }), "Your signature is saved. Type \"signed\" in the chat so the agent continues.\n");
      const offDe = approvalCli.signatureRecordedLine(result, { humanFacing: true, language: "de", ...opts });
      assert.equal(offDe, "Ihre Signatur ist gespeichert. Schreiben Sie jetzt „signiert“ in den Chat, damit der Agent weitermacht.\n");
      assert.doesNotMatch(offDe, /innerhalb weniger Sekunden|sieht sie selbst/u, "the German off line makes no automatic timing promise either");
      assert.equal(approvalCli.signatureRecordedLine(result, { humanFacing: true, language: "fr", ...opts }), approvalCli.signatureRecordedLine(result, { humanFacing: true, language: "en", ...opts }), "an unknown language falls back to English in off mode");
    }
  } finally { rmSync(offRoot, { recursive: true, force: true }); }
});
test("C70-W3: no line where no agent wait sees the record, nor for a refusal or a non-terminal output", () => {
  assert.equal(typeof approvalCli.signatureRecordedLine, "function");
  assert.equal(approvalCli.signatureRecordedLine(nothingToPasteResult("PO-HUMAN-PROOF-READY"), { humanFacing: true, language: "en" }), "", "the sign route into the key directory has no agent wait");
  assert.equal(approvalCli.signatureRecordedLine({ ok: false, code: "PO-HUMAN-SIGN-INTENT-READY" }, { humanFacing: true, language: "en" }), "");
  assert.equal(approvalCli.signatureRecordedLine(nothingToPasteResult("PO-HUMAN-SIGN-INTENT-READY"), { humanFacing: false, language: "en" }), "", "agent-run non-TTY output stays pure JSON");
});
test("C70-W4: the JSON output itself is unchanged by the line", () => {
  const result = nothingToPasteResult("PO-HUMAN-SIGN-INTENT-READY");
  assert.deepEqual(JSON.parse(approvalCli.formatHumanApprovalCliResult(result, { humanFacing: true })), { ok: true, code: result.code, proofPath: "/repo/scratch/p.json" });
});

// C72 W4-E3 (B10, AC-264 closest accepted): the last two sign-intent printers (the Critic PO exception and the runner-switch rebind) hand over the signing block and its
// exact wait as ONE pair through awaitSignatureFields, like every other signing step.
const W4E3_HEX = "0123456789abcdef";
async function w4e3Pair(libraryFile, fieldsName, requestName, proofName) {
  const library = await import(libraryFile);
  assert.equal(typeof library[fieldsName], "function", `${fieldsName} is exported`);
  const { proofReferenceProblem } = await import("../lib/signed-proof-wait.mjs");
  const requestPath = `scratch/${requestName}-${W4E3_HEX}.json`;
  const proofPath = `scratch/${proofName}-${W4E3_HEX}.json`;
  const fields = library[fieldsName]({ root: "/repo", requestPath });
  assert.equal(fields.signatureWaitMode, "auto");
  assert.equal(typeof fields.poCommand, "string");
  assert.ok(fields.poCommand.includes("sign-intent") && fields.poCommand.includes(`${requestName}-${W4E3_HEX}.json`), "the signing block names the request (the copy-safe block wraps the long path, its file name stays whole)");
  assert.equal(fields.proofPath, proofPath, "the proof path is the request path with request- read as proof-");
  assert.equal(proofReferenceProblem(fields.proofPath), null);
  assert.equal(fields.reportBackRequired, false);
  assert.ok(fields.waitAction.argv.includes("--proof") && fields.waitAction.argv.includes(proofPath), "the wait names the same proof");
  assert.ok(fields.signAndWaitPair.includes("sign-intent"), "the pair prints the signing command");
  assert.match(fields.signAndWaitPair, /proof-wait\.mjs/u, "Waiter v2 auto: signAndWaitPair includes Step 1 proof-wait.mjs");
  assert.ok(fields.afterSigning.includes(proofPath), "afterSigning carries the exact proof path");
  assert.ok(fields.poNow.includes("sign-intent"), "poNow carries the command lines");
  const offRoot = mkdtempSync(join(tmpdir(), "w4e3-off-"));
  try {
    writeFileSync(join(offRoot, "pipeline.user.yaml"), "gates:\n  signature_wait: off\n");
    const offFields = library[fieldsName]({ root: offRoot, requestPath });
    assert.equal(offFields.signatureWaitMode, "off");
    assert.ok(offFields.signAndWaitPair.includes("sign-intent"), "off mode: the pair prints the signing command");
    assert.doesNotMatch(offFields.signAndWaitPair, /proof-wait\.mjs/u, "off mode: signAndWaitPair does not instruct polling via proof-wait.mjs");
    assert.match(offFields.afterSigning, /wait for the PO's chat reply/iu, "off mode: afterSigning instructs chat reply");
  } finally { rmSync(offRoot, { recursive: true, force: true }); }
  return fields;
}
test("C72-W4E3 B10: the Critic PO exception printer pairs its signing block with the exact wait", async () => {
  await w4e3Pair("../lib/critic-po-exception-host.mjs", "criticPoExceptionSignFields", "critic-po-exception-request", "critic-po-exception-proof");
});
test("C72-W4E3 B10: the runner-switch rebind printer pairs its signing block with the exact wait", async () => {
  await w4e3Pair("../lib/po-human-approval-core.mjs", "runnerSwitchRebindSignFields", "runner-switch-rebind-request", "runner-switch-rebind-proof");
});
test("C72-W4E3 B10: the callers print the pair, never the bare signing block", () => {
  const read = (relative) => readFileSync(new URL(relative, import.meta.url), "utf8");
  const finalizer = read("./session-critic-finalizer.mjs");
  assert.ok(/\.\.\.criticPoExceptionSignFields\(/u.test(finalizer), "the finalizer spreads the Critic PO exception pair");
  assert.ok(!/poCommand: criticPoExceptionSignBlock\(/u.test(finalizer), "the finalizer no longer prints the bare block");
  const runnerSwitch = read("../lib/runner-switch.mjs");
  assert.ok(/runnerSwitchRebindSignFields\(\{ root, requestPath \}\)/u.test(runnerSwitch) && /\.\.\.signFields,/u.test(runnerSwitch), "the runner switch spreads the rebind pair");
  assert.ok(!/runnerSwitchRebindSignBlock\(/u.test(runnerSwitch), "the runner switch no longer prints the bare block");
});

// C72 W5-A (C57 rest; AC-264 closest accepted criterion): one concept, one name. sign-intent accepts `--proof-request` (the name every approve command prints) for its request file; `--request` is still what its printers
// print, so it stays accepted and silent. The approval scripts print `--feature-id` and read prepare-dispatch's `--feature` as it with one pointer line on stderr. Both spellings together keep the closed-set refusal.
function w5aStderr(run) {
  const lines = [], old = console.error;
  console.error = (...args) => lines.push(args.map(String).join(" "));
  try { return { result: run(), lines }; } finally { console.error = old; }
}
test("C72-W5A C57: sign-intent accepts --proof-request as --request, silently and with the same parse; both together are refused", () => {
  const base = ["sign-intent", "--repo-root", "/repo", "--directory", "/external"];
  const printed = w5aStderr(() => parseHumanArgs([...base, "--request", "scratch/r-1.json"]));
  const canonical = w5aStderr(() => parseHumanArgs([...base, "--proof-request", "scratch/r-1.json"]));
  assert.equal(printed.result.error, undefined);
  assert.equal(canonical.result.error, undefined, "the canonical name passes the parser gate");
  assert.equal(canonical.result.request, "scratch/r-1.json");
  assert.deepEqual({ ...canonical.result }, { ...printed.result });
  assert.deepEqual([...printed.lines, ...canonical.lines], [], "neither spelling prints a pointer: a printed command is never nagged");
  assert.ok(parseHumanArgs([...base, "--request", "scratch/r-1.json", "--proof-request", "scratch/r-1.json"]).error, "one flag given twice stays the usage refusal");
  assert.ok(parseHumanArgs([...base, "--proof-request", "a", "--proof-request", "b"]).error);
});
test("C72-W5A C57: the approval scripts read --feature as --feature-id with one pointer line, and --feature-id stays silent", () => {
  const argv = (flag) => ["prepare-critical", "--repo-root", "/repo", "--directory", "/external", flag, "cyb-4", "--plan", "plan.md", "--spec", "spec.md",
    "--kind", "feature-package-reconcile", "--subject-sha256", "a".repeat(64), "--expires-at", FAR_FUTURE];
  const printed = w5aStderr(() => parseHumanArgs(argv("--feature-id")));
  const guessed = w5aStderr(() => parseHumanArgs(argv("--feature")));
  assert.equal(printed.result.error, undefined);
  assert.equal(guessed.result.error, undefined, "the other script's spelling passes the parser gate");
  assert.equal(guessed.result.featureId, "cyb-4");
  assert.deepEqual({ ...guessed.result }, { ...printed.result });
  assert.deepEqual(printed.lines, []);
  assert.deepEqual(guessed.lines, ["--feature is read as --feature-id (the name this script prints); use --feature-id next time."]);
  assert.ok(parseHumanArgs([...argv("--feature-id"), "--feature", "x"]).error, "both spellings are one flag given twice");
});
test("C76 CI-G10: the key lever puts -passin directly after the openssl subcommand, never after the other arguments", () => {
  const directory = outsideRepositoryTemp("c76-lever-key-");
  try {
    const { privateKey } = generateKeyPairSync("ed25519", { privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
    const keyPath = join(directory, "po-private.pem");
    writeFileSync(keyPath, privateKey);
    const seen = [];
    const leveraged = applyKeyLever(["sign-intent", "--directory", directory], { spawn: (executable, args, options) => { seen.push([executable, args, options]); return { status: 0 }; } });
    assert.equal(leveraged[LEVER_ENGAGED], true, "the lever engaged on the unencrypted fixture key");
    leveraged.spawn("openssl", ["pkeyutl", "-sign", "-inkey", keyPath, "-rawin", "-in", "intent.bin", "-out", "sig.bin"], {});
    assert.deepEqual(seen[0][1].slice(0, 3), ["pkeyutl", "-passin", `pass:${LEVER_PASSPHRASE}`], "-passin sits right after the subcommand");
    assert.deepEqual(seen[0][1].slice(3), ["-sign", "-inkey", keyPath, "-rawin", "-in", "intent.bin", "-out", "sig.bin"], "the other arguments keep their order");
    assert.deepEqual(seen[0][2]?.stdio, ["ignore", "pipe", "pipe"], "CI-77-3: stdin is ignored while stdout/stderr stay piped by default");
    leveraged.spawn("openssl", ["pkeyutl", "-sign", "-inkey", keyPath], { stdio: "inherit" });
    assert.deepEqual(seen[1][2]?.stdio, ["ignore", "inherit", "inherit"], "CI-77-3: inherit stdout/stderr are preserved with stdin ignored");
    leveraged.spawn("openssl", ["version"], { stdio: "inherit" });
    assert.deepEqual(seen[2][1], ["version"], "a call that does not name the key is untouched");
    assert.equal(seen[2][2]?.stdio, "inherit", "non-key spawn options are untouched");
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("MAC18-1: darwin resolveOpensslExecutable admits canonical Homebrew OpenSSL directories before /usr/bin and rejects project git repos and non-darwin", () => {
  const makeFs = ({ files, symlinks = {}, gitDirs = [] }) => {
    const fileSet = new Set(files);
    const gitSet = new Set(gitDirs);
    const dirSet = new Set(["/"]);
    for (const entry of [...fileSet, ...Object.keys(symlinks), ...Object.values(symlinks), ...gitSet]) {
      let cur = dirname(entry);
      while (cur && !dirSet.has(cur)) {
        dirSet.add(cur);
        cur = dirname(cur);
      }
    }
    const resolveLink = (p) => {
      for (const [link, target] of Object.entries(symlinks)) {
        if (p === link) return target;
        if (p.startsWith(`${link}/`)) return `${target}${p.slice(link.length)}`;
      }
      return p;
    };
    return {
      existsSync: (p) => fileSet.has(p) || dirSet.has(p) || gitSet.has(p) || Object.hasOwn(symlinks, p),
      statSync: (p) => {
        const resolved = resolveLink(p);
        if (fileSet.has(resolved)) return { isFile: () => true, isDirectory: () => false };
        if (dirSet.has(resolved)) return { isFile: () => false, isDirectory: () => true };
        throw Object.assign(new Error(`ENOENT: ${p}`), { code: "ENOENT" });
      },
      realpathSync: (p) => {
        const resolved = resolveLink(p);
        if (fileSet.has(resolved) || dirSet.has(resolved)) return resolved;
        throw Object.assign(new Error(`ENOENT: ${p}`), { code: "ENOENT" });
      },
    };
  };

  // Apple Silicon Homebrew: /opt/homebrew/.git exists, /opt/homebrew/opt/openssl@3/bin resolves into Cellar.
  const appleSiliconFs = makeFs({
    files: ["/opt/homebrew/Cellar/openssl@3/3.4.0/bin/openssl", "/usr/bin/openssl"],
    symlinks: { "/opt/homebrew/opt/openssl@3": "/opt/homebrew/Cellar/openssl@3/3.4.0" },
    gitDirs: ["/opt/homebrew/.git"],
  });
  assert.equal(
    resolveOpensslExecutable({ platform: "darwin", env: { PATH: "" }, ...appleSiliconFs }),
    "/opt/homebrew/opt/openssl@3/bin/openssl",
    "Apple Silicon Homebrew openssl@3 must be admitted and preferred before /usr/bin/openssl",
  );
  assert.equal(
    resolveOpensslExecutable({ platform: "darwin", env: { PATH: "/opt/homebrew/Cellar/openssl@3/3.4.0/bin" }, ...appleSiliconFs }),
    "/opt/homebrew/Cellar/openssl@3/3.4.0/bin/openssl",
    "canonical Cellar openssl* bin on PATH must be admitted on darwin",
  );
  assert.equal(
    resolveOpensslExecutable({ platform: "linux", env: { PATH: "/opt/homebrew/opt/openssl@3/bin" }, ...appleSiliconFs }),
    "/usr/bin/openssl",
    "non-darwin must NOT admit /opt/homebrew inside a .git prefix",
  );

  // Intel Homebrew: /usr/local/Homebrew/.git exists.
  const intelFs = makeFs({
    files: ["/usr/local/Cellar/openssl@3/3.4.0/bin/openssl", "/usr/bin/openssl"],
    symlinks: { "/usr/local/opt/openssl@3": "/usr/local/Cellar/openssl@3/3.4.0" },
    gitDirs: ["/usr/local/Homebrew/.git"],
  });
  assert.equal(
    resolveOpensslExecutable({ platform: "darwin", env: { PATH: "" }, ...intelFs }),
    "/usr/local/opt/openssl@3/bin/openssl",
    "Intel Homebrew openssl@3 must be admitted before /usr/bin/openssl",
  );

  // Nested .git inside Cellar or user repo symlink target must stay refused.
  const nestedGitFs = makeFs({
    files: ["/opt/homebrew/Cellar/openssl@3/3.4.0/bin/openssl"],
    symlinks: { "/opt/homebrew/opt/openssl@3": "/opt/homebrew/Cellar/openssl@3/3.4.0" },
    gitDirs: ["/opt/homebrew/.git", "/opt/homebrew/Cellar/openssl@3/3.4.0/.git"],
  });
  assert.equal(
    resolveOpensslExecutable({ platform: "darwin", env: { PATH: "" }, ...nestedGitFs }),
    null,
    "a nested .git ancestor inside Homebrew Cellar must remain refused",
  );

  const escapedSymlinkFs = makeFs({
    files: ["/tmp/user-repo/bin/openssl"],
    symlinks: { "/opt/homebrew/opt/openssl@3/bin": "/tmp/user-repo/bin" },
    gitDirs: ["/opt/homebrew/.git", "/tmp/user-repo/.git"],
  });
  assert.equal(
    resolveOpensslExecutable({ platform: "darwin", env: { PATH: "" }, ...escapedSymlinkFs }),
    null,
    "a symlink escaping Homebrew into a user git repo must remain refused",
  );

  const nonOpensslHomebrewDir = makeFs({
    files: ["/opt/homebrew/bin/openssl"],
    gitDirs: ["/opt/homebrew/.git"],
  });
  assert.equal(
    resolveOpensslExecutable({ platform: "darwin", env: { PATH: "/opt/homebrew/bin" }, ...nonOpensslHomebrewDir }),
    null,
    "non-(opt|Cellar)/openssl* directory under /opt/homebrew/.git stays refused",
  );

  // Real filesystem: user git repo on darwin is still refused, and probeSigningReadiness still enforces outsideEveryRepository().
  const dirs = fixtureDirs();
  try {
    const repoBin = join(dirs.repoRoot, "bin");
    mkdirSync(repoBin, { recursive: true });
    writeFileSync(join(repoBin, "openssl"), "#!/bin/sh\nexit 0\n");
    assert.notEqual(
      resolveOpensslExecutable({ platform: "darwin", env: { PATH: repoBin } }),
      join(repoBin, "openssl"),
      "user git repository openssl on PATH stays refused even on darwin",
    );
    const probe = probeSigningReadiness({
      repository: dirs.repoRoot,
      directory: dirs.directory,
      dependencies: { platform: "darwin", homedirFn: () => dirs.repoRoot, tmpdirFn: () => dirs.repoRoot },
    });
    assert.equal(probe.ok, false);
    assert.match(probe.findings[0].cause, /^probe-environment-unavailable:/u);
  } finally {
    cleanup(dirs);
  }
});

test("C81-4: sign-intent exempts valid scratch bootstrap-plan-acknowledgement-request on unborn HEAD while strictly enforcing PO-SIGN-APPROVAL-MODE-UNCOMMITTED when HEAD exists or request is invalid/other", () => {
  const canonical = (value) => Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
    : value !== null && typeof value === "object" ? `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`
    : JSON.stringify(value);
  const writeBootstrapRequest = (repoRoot) => {
    const action = {
      kind: "bootstrap-plan-acknowledgement",
      decision: "content-sound-and-spec-consistent",
      root: repoRoot,
      featureId: "greenfield-c81-4",
      checkpoint: { revision: 1, sha256: "a".repeat(64) },
      prd: { path: "specs/greenfield-c81-4/prd.md", sha256: "b".repeat(64) },
      spec: { path: "specs/greenfield-c81-4/spec.md", sha256: "c".repeat(64) },
    };
    const intentSha256 = createHash("sha256").update(canonical(action)).digest("hex");
    const relPath = `scratch/bootstrap-plan-acknowledgement-request-${intentSha256}.json`;
    mkdirSync(join(repoRoot, "scratch"), { recursive: true });
    writeFileSync(join(repoRoot, relPath), `${JSON.stringify({
      schema: "pipeline.bootstrap-plan-acknowledgement-request.v1",
      intentSha256,
      action,
    }, null, 2)}\n`);
    return { relPath, intentSha256 };
  };

  // 1. Unborn HEAD (git init, zero commits) + untracked pipeline.user.yaml + valid bootstrap acknowledgement request -> succeeds.
  const unbornRepo = fixtureTemp("po-c81-4-unborn-");
  const unbornExt = fixtureTemp("po-c81-4-ext-");
  try {
    fixtureGit(unbornRepo, ["init", "-q"]);
    keyFixture(unbornExt);
    anchorFixtureKey(unbornRepo, unbornExt);
    writeFileSync(join(unbornRepo, "pipeline.user.yaml"), "gates:\n  human_approval: signature\n");
    const req = writeBootstrapRequest(unbornRepo);
    const prompts = [];
    const signed = runHumanApproval(
      ["sign-intent", "--repo-root", unbornRepo, "--directory", unbornExt, "--request", req.relPath],
      disclosureChannel({ readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; } }),
    );
    assert.equal(signed.ok, true, JSON.stringify(signed));
    assert.equal(prompts.length, 1);
    assert.equal(existsSync(join(unbornRepo, req.relPath.replace("request", "proof"))), true);

    // 2. Unborn HEAD + forged bootstrap acknowledgement request (missing action) still refuses with PO-SIGN-APPROVAL-MODE-UNCOMMITTED.
    writeFileSync(join(unbornRepo, "scratch", "forged-bootstrap.json"), JSON.stringify({
      schema: "pipeline.bootstrap-plan-acknowledgement-request.v1",
      intentSha256: "d".repeat(64),
    }));
    let asked = 0;
    assert.throws(
      () => runHumanApproval(
        ["sign-intent", "--repo-root", unbornRepo, "--directory", unbornExt, "--request", "scratch/forged-bootstrap.json"],
        disclosureChannel({ readConfirmation: () => { asked++; return "approve"; } }),
      ),
      (error) => error.code === "PO-SIGN-APPROVAL-MODE-UNCOMMITTED",
    );
    assert.equal(asked, 0);

    // 3. Unborn HEAD + bare --intent-sha256 still refuses with PO-SIGN-APPROVAL-MODE-UNCOMMITTED.
    assert.throws(
      () => runHumanApproval(
        ["sign-intent", "--repo-root", unbornRepo, "--directory", unbornExt, "--intent-sha256", req.intentSha256],
        disclosureChannel({ readConfirmation: () => { asked++; return "approve"; } }),
      ),
      (error) => error.code === "PO-SIGN-APPROVAL-MODE-UNCOMMITTED",
    );
    assert.equal(asked, 0);

    // 4. Unborn HEAD + non-bootstrap schema still refuses with PO-SIGN-APPROVAL-MODE-UNCOMMITTED.
    writeFileSync(join(unbornRepo, "scratch", "other-request.json"), JSON.stringify({
      schema: "pipeline.signed-quality-package-request.v1",
      intentSha256: "e".repeat(64),
    }));
    assert.throws(
      () => runHumanApproval(
        ["sign-intent", "--repo-root", unbornRepo, "--directory", unbornExt, "--request", "scratch/other-request.json"],
        disclosureChannel({ readConfirmation: () => { asked++; return "approve"; } }),
      ),
      (error) => error.code === "PO-SIGN-APPROVAL-MODE-UNCOMMITTED",
    );
    assert.equal(asked, 0);
  } finally {
    rmSync(unbornRepo, { recursive: true, force: true });
    rmSync(unbornExt, { recursive: true, force: true });
  }

  // 5. Committed repo (HEAD exists) + uncommitted pipeline.user.yaml + valid bootstrap acknowledgement request MUST still refuse.
  const committedDirs = fixtureDirs();
  try {
    keyFixture(committedDirs.directory);
    anchorFixtureKey(committedDirs.repoRoot, committedDirs.directory);
    writeFileSync(join(committedDirs.repoRoot, "pipeline.user.yaml"), "gates:\n  human_approval: signature\n");
    const req = writeBootstrapRequest(committedDirs.repoRoot);
    let asked = 0;
    assert.throws(
      () => runHumanApproval(
        ["sign-intent", "--repo-root", committedDirs.repoRoot, "--directory", committedDirs.directory, "--request", req.relPath],
        disclosureChannel({ readConfirmation: () => { asked++; return "approve"; } }),
      ),
      (error) => error.code === "PO-SIGN-APPROVAL-MODE-UNCOMMITTED",
    );
    assert.equal(asked, 0);
  } finally {
    cleanup(committedDirs);
  }

  // 6. Non-git directory (no .git) + valid bootstrap acknowledgement request MUST refuse (WT-GIT-FAILED at custody inspection, before signing).
  const nonGitRepo = fixtureTemp("po-c81-4-nongit-");
  const nonGitExt = fixtureTemp("po-c81-4-nongit-ext-");
  try {
    keyFixture(nonGitExt);
    anchorFixtureKey(nonGitRepo, nonGitExt);
    writeFileSync(join(nonGitRepo, "pipeline.user.yaml"), "gates:\n  human_approval: signature\n");
    const req = writeBootstrapRequest(nonGitRepo);
    let asked = 0;
    assert.throws(
      () => runHumanApproval(
        ["sign-intent", "--repo-root", nonGitRepo, "--directory", nonGitExt, "--request", req.relPath],
        disclosureChannel({ readConfirmation: () => { asked++; return "approve"; } }),
      ),
      (error) => error.code === "WT-GIT-FAILED",
    );
    assert.equal(asked, 0);
  } finally {
    rmSync(nonGitRepo, { recursive: true, force: true });
    rmSync(nonGitExt, { recursive: true, force: true });
  }
});

test("C92-E2: sign alias resolves --repo-root from absolute <repo>/scratch/*.json or cwd without breaking other commands", () => {
  const fromCwd = parseHumanArgs(["sign", "--directory", "/ext", "--request", "scratch/acceptance-request-0123456789abcdef.json"], { cwd: "/home/po/repo" });
  assert.equal(fromCwd.error, undefined, fromCwd.error);
  assert.equal(fromCwd.command, "sign-intent");
  assert.equal(fromCwd.repoRoot, "/home/po/repo");
  assert.equal(fromCwd.request, "scratch/acceptance-request-0123456789abcdef.json");

  const fromAbs = parseHumanArgs(["sign", "--directory", "/ext", "--request", "/home/po/repo/scratch/design-approval-request-0123456789abcdef.json"]);
  assert.equal(fromAbs.error, undefined, fromAbs.error);
  assert.equal(fromAbs.command, "sign-intent");
  assert.equal(fromAbs.repoRoot, "/home/po/repo");
  assert.equal(fromAbs.request, "scratch/design-approval-request-0123456789abcdef.json");

  const missingRootOther = parseHumanArgs(["approve", "--directory", "/ext"]);
  assert.ok(typeof missingRootOther.error === "string" && missingRootOther.error.includes("repository root is required"));
});


