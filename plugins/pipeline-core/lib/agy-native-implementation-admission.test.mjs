// SPDX-License-Identifier: SUL-1.0
// Criterion-bound cases for the native Antigravity implementation admission (AC-108 closest accepted criterion): deny by default, admit only
// under a stored v1 session consent whose SIGNED scope carries a nativeImplementation grant. All dependencies are injected; the hook payload's
// session id being the parent's is an UNMEASURED assumption (no real Antigravity run was made).
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { listAntigravityBrain } from "./agy-native-goldfish.mjs";
import { evaluateNativeImplementationAdmission, NATIVE_IMPLEMENTATION_SCOPE_SCHEMA } from "./agy-native-implementation-admission.mjs";

const SHA = "a".repeat(64);
const IMPL = (extra = {}) => ({ TypeName: "pipeline-core:goldfish-implementor", Model: "flash", Prompt: "x", ...extra });
const grant = (models = ["flash"]) => ({ schema: NATIVE_IMPLEMENTATION_SCOPE_SCHEMA, models });
const record = ({ scope = { nativeImplementation: grant() }, roles = ["pipeline-core:goldfish-implementor"], schema = "pipeline.agy-session-consent.v1" } = {}) => ({
  schema, subjectSha256: "b".repeat(64), subject: { roles, scope },
});
function deps(overrides = {}) {
  return {
    loadSessionDescriptor: () => ({ descriptorSha256: SHA, repo: { primaryRoot: "r" } }),
    loadLiveSession: () => ({ ok: true, session: { id: "s1", descriptorSha256: SHA }, descriptor: { repo: { primaryRoot: "r" } } }),
    loadStoredConsent: () => ({ descriptor: { repo: { primaryRoot: "r" } }, record: record() }),
    validateConsentRecord: () => ({ ok: true, mode: "signature" }),
    ...overrides,
  };
}
const call = (args = {}, d = deps()) => evaluateNativeImplementationAdmission({ root: "/r", hookSessionId: "s1", subagents: [IMPL()], ...args }, d);

test("a call naming no implementation role needs no admission", () => {
  const result = call({ subagents: [{ TypeName: "pipeline-core:critic", Model: "pro" }] });
  assert.equal(result.ok, true);
  assert.equal(result.implementation, 0);
});

test("deny 1: a payload without a session is refused before any lookup", () => {
  const boom = () => { throw new Error("must not be reached"); };
  const d = deps({ loadSessionDescriptor: boom, loadLiveSession: boom, loadStoredConsent: boom });
  for (const hookSessionId of [undefined, "", null]) {
    const result = call({ hookSessionId }, d);
    assert.equal(result.ok, false);
    assert.equal(result.code, "AGY-NATIVE-SESSION-UNIDENTIFIED");
  }
  assert.equal(call({ root: null }).code, "AGY-NATIVE-SESSION-UNIDENTIFIED");
});

test("deny 2: an unknown session descriptor is refused", () => {
  const result = call({}, deps({ loadSessionDescriptor: () => { throw new Error("none"); } }));
  assert.deepEqual([result.ok, result.code], [false, "AGY-NATIVE-SESSION-UNKNOWN"]);
});

test("deny 3: a session whose owner is not live is refused with the owner code", () => {
  const dead = call({}, deps({ loadLiveSession: () => ({ ok: false, code: "AGY-SESSION-OWNER-DEAD" }) }));
  assert.deepEqual([dead.ok, dead.code], [false, "AGY-SESSION-OWNER-DEAD"]);
  const thrown = call({}, deps({ loadLiveSession: () => { throw new Error("x"); } }));
  assert.deepEqual([thrown.ok, thrown.code], [false, "AGY-SESSION-OWNER-UNAVAILABLE"]);
});

test("deny 4: a missing or unreadable stored consent is refused", () => {
  const none = call({}, deps({ loadStoredConsent: () => ({ record: null }) }));
  assert.deepEqual([none.ok, none.code], [false, "AGY-SESSION-CONSENT-REQUIRED"]);
  const thrown = call({}, deps({ loadStoredConsent: () => { throw new Error("x"); } }));
  assert.deepEqual([thrown.ok, thrown.code], [false, "AGY-SESSION-CONSENT-UNAVAILABLE"]);
});

test("deny 5: a model-family (v2) consent is refused", () => {
  const result = call({}, deps({ loadStoredConsent: () => ({ record: record({ schema: "pipeline.agy-session-consent.v2" }) }) }));
  assert.deepEqual([result.ok, result.code], [false, "AGY-NATIVE-CONSENT-FAMILY-UNSUPPORTED"]);
});

test("deny 6: a consent that does not validate is refused with the validator code", () => {
  const result = call({}, deps({ validateConsentRecord: () => ({ ok: false, code: "AGY-CONSENT-PROOF-MISSING" }) }));
  assert.deepEqual([result.ok, result.code], [false, "AGY-CONSENT-PROOF-MISSING"]);
});

test("deny 7: a signed scope without a valid nativeImplementation grant is refused", () => {
  const scopes = [
    {},
    { nativeImplementation: { schema: "wrong", models: ["flash"] } },
    { nativeImplementation: { schema: NATIVE_IMPLEMENTATION_SCOPE_SCHEMA, models: [] } },
    { nativeImplementation: { schema: NATIVE_IMPLEMENTATION_SCOPE_SCHEMA, models: ["gemini-3.8-flash-high"] } },
    { nativeImplementation: { schema: NATIVE_IMPLEMENTATION_SCOPE_SCHEMA } },
  ];
  for (const scope of scopes) {
    const result = call({}, deps({ loadStoredConsent: () => ({ record: record({ scope }) }) }));
    assert.deepEqual([result.ok, result.code], [false, "AGY-NATIVE-SCOPE-NOT-GRANTED"], JSON.stringify(scope));
  }
});

test("deny 8: a role outside the signed role list is refused", () => {
  const result = call({ subagents: [IMPL({ TypeName: "pipeline-core:goldfish-mechanic" })] });
  assert.deepEqual([result.ok, result.code], [false, "AGY-CONSENT-ROLE-MISMATCH"]);
});

test("deny 9: a Model alias outside the grant is refused", () => {
  for (const Model of ["pro", undefined]) {
    const result = call({ subagents: [IMPL({ Model })] });
    assert.deepEqual([result.ok, result.code], [false, "AGY-NATIVE-MODEL-NOT-GRANTED"]);
  }
});

test("deny order: the first failing reason wins when several fail", () => {
  const d = deps({ loadSessionDescriptor: () => { throw new Error("none"); }, loadStoredConsent: () => ({ record: null }) });
  assert.equal(call({}, d).code, "AGY-NATIVE-SESSION-UNKNOWN");
});

test("admit: a live session with a valid v1 consent carrying a grant for the role and Model", () => {
  const seen = [];
  const d = deps({ validateConsentRecord: (rec, opts) => { seen.push(opts.session.id); return { ok: true }; } });
  const result = call({ subagents: [IMPL(), { TypeName: "pipeline-core:critic", Model: "pro" }] }, d);
  assert.equal(result.ok, true);
  assert.equal(result.implementation, 1);
  assert.equal(result.assurance, "unmeasured-hook-session-id");
  assert.equal(result.sessionId, "s1");
  assert.equal(result.consentSubjectSha256, "b".repeat(64));
  assert.deepEqual(seen, ["s1"]);
});

test("admit: the bare role name and a granted second alias are accepted", () => {
  const rec = record({ scope: { nativeImplementation: grant(["flash", "pro"]) } });
  const result = call({ subagents: [IMPL({ TypeName: "goldfish-implementor", Model: "pro" })] }, deps({ loadStoredConsent: () => ({ record: rec }) }));
  assert.equal(result.ok, true);
});

test("C93-4B (P0-5): listAntigravityBrain isolates declared workspace ownership from cross-repo mentions and keeps synthetic fallback", () => {
  const base = mkdtempSync(join(tmpdir(), "c93-4b-brain-scope-"));
  const writeTranscript = (convId, rows) => {
    const logs = join(base, convId, ".system_generated", "logs");
    mkdirSync(logs, { recursive: true });
    writeFileSync(join(logs, "transcript.jsonl"), `${rows.map((r) => JSON.stringify(r)).join("\n")}\n`);
  };
  try {
    const repoA = "/work/alpha-repo";
    const repoB = "/work/beta-repo";
    const repoAPrefix = "/work/alpha-repo-other";

    const idHeaderA = "11111111-1111-4111-8111-111111111111";
    const idJsonA = "22222222-2222-4222-8222-222222222222";
    const idSubagentA = "33333333-3333-4333-8333-333333333333";
    const idPrefix = "44444444-4444-4444-8444-444444444444";
    const idSyntheticB = "55555555-5555-4555-8555-555555555555";

    // 1. Owned by repoA via Active Workspaces / Command Working Directory, mentions repoB in body -> ONLY repoA
    writeTranscript(idHeaderA, [
      {
        step_index: 0,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        content: `<user_information>\nActive Workspaces:\n- ${repoA}\nCommand Working Directory: ${repoA}\n</user_information>\ncheck files`,
      },
      { step_index: 1, source: "MODEL", type: "GENERIC", content: `Compared against ${repoB}/docs/spec.md` },
    ]);

    // 2. Owned by repoA via JSON workspacePaths, mentions repoB in body -> ONLY repoA
    writeTranscript(idJsonA, [
      { step_index: 0, workspacePaths: [repoA], content: "start" },
      { step_index: 1, source: "MODEL", type: "GENERIC", content: `Mentioned ${repoB}` },
    ]);

    // 3. Owned by repoA via sibling subagent descriptor workspaceUris, mentions repoB in body -> ONLY repoA
    writeTranscript(idSubagentA, [
      { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", content: "start" },
      { step_index: 1, source: "MODEL", type: "GENERIC", content: `Also looked at ${repoB}` },
    ]);
    const subDir = join(base, idSubagentA, ".system_generated", "subagents");
    mkdirSync(subDir, { recursive: true });
    writeFileSync(
      join(subDir, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.json"),
      JSON.stringify({
        conversationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        subagentDescriptor: { typeName: "critic", role: "critic" },
        state: "SUBAGENT_STATE_ALIVE",
        spawnStepIndex: 1,
        workspaceUris: [`file://${repoA}`],
      }),
    );

    // 4. Owned by /work/alpha-repo-other -> MUST NOT match /work/alpha-repo
    writeTranscript(idPrefix, [
      { step_index: 0, cwd: repoAPrefix, content: "prefix sibling" },
    ]);

    // 5. Synthetic fixture with NO declared workspace metadata, mentions repoB -> fallback text match attributes to repoB
    writeTranscript(idSyntheticB, [
      { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", content: "start" },
      { step_index: 1, source: "MODEL", type: "GENERIC", content: `working in ${repoB}` },
    ]);

    const forA = listAntigravityBrain({ brainRoot: base, projectRoots: [repoA] });
    assert.equal(forA.status, "available");
    assert.deepEqual(
      forA.conversations.map((c) => c.conversationId).sort(),
      [idHeaderA, idJsonA, idSubagentA].sort(),
      "repoA receives only sessions declaring repoA ownership, excluding prefix sibling",
    );

    const forB = listAntigravityBrain({ brainRoot: base, projectRoots: [repoB] });
    assert.equal(forB.status, "available");
    assert.deepEqual(
      forB.conversations.map((c) => c.conversationId),
      [idSyntheticB],
      "repoB must NOT pull in repoA sessions that only mention repoB, while synthetic fallback still matches",
    );
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
