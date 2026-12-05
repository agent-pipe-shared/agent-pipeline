// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { canonical } from "../../plugins/pipeline-core/lib/po-approval-proof.mjs";
import { checkVerifySuiteAppend, evaluateCaseListExtension, evaluateDuplicateRepair, evaluateSignedHistoryRestoration, integrationTrailerWitness } from "./check-verify-suite-append.mjs";
import { evaluateVerifySuiteAppend } from "../../plugins/pipeline-core/lib/verify-suite-append-policy.mjs";
import * as check from "./check-verify-suite-append.mjs";
import { fileURLToPath } from "node:url";

function fixture(run) {
  const root = mkdtempSync(join(tmpdir(), "verify-suite-append-history-"));
  const git = (...args) => execFileSync("git", ["-C", root, ...args],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const registry = (suites) => JSON.stringify({ schema: "pipeline.verify-suites.v1", suites });
  const suite = (name) => ({ name, file: `${name}.test.mjs` });
  const writeRegistry = (names) => writeFileSync(join(root, "harness", "verify-suites.json"),
    registry(names.map(suite)));
  const writeConfig = (protectedTestPaths) => writeFileSync(join(root, "project", "guard-config.json"),
    JSON.stringify({ protectedTestPaths }));
  const tp13 = { id: "TP-13", pattern: "harness/verify-suites\\.json$" };
  const commit = (message) => { git("add", "."); git("-c", "user.name=Test", "-c",
    "user.email=test@example.invalid", "commit", "-m", message); };
  try {
    mkdirSync(join(root, "harness"));
    mkdirSync(join(root, "project"));
    git("init", "-q");
    writeRegistry(["a"]);
    writeConfig([]);
    commit("initial");
    return run({ root, git, writeRegistry, writeConfig, tp13, commit });
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test("uncommitted TP-13 checks the exact proposed append, not merely a valid JSON file", () => fixture((f) => {
  f.writeConfig([f.tp13]);
  assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).ok, true);
  f.writeRegistry(["a", "b"]);
  assert.deepEqual(checkVerifySuiteAppend({ rootDir: f.root }),
    { ok: true, code: "VSA-UNCOMMITTED-INTRODUCTION", checked: 1, appended: 1 });
  f.writeRegistry(["z", "b"]);
  assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED");
}));

test("every committed edit after TP-13 is checked, even if a later append masks a rewrite", () => fixture((f) => {
  f.writeConfig([f.tp13]);
  f.writeRegistry(["a", "b"]);
  f.commit("introduce protected append");
  f.writeRegistry(["a", "b", "c"]);
  f.commit("another append");
  assert.deepEqual(checkVerifySuiteAppend({ rootDir: f.root }),
    { ok: true, code: "VSA-HISTORY-APPEND-ONLY", checked: 2 });
  f.writeRegistry(["z", "b", "c", "d"]);
  f.commit("rewrite old registration");
  f.writeRegistry(["z", "b", "c", "d", "e"]);
  f.commit("later append");
  assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED");
}));

const OID = "a".repeat(40);
const entry = {
  schema: "pipeline.verify-suite-history-recovery-entry.v1",
  integrationCommit: OID,
  integrationParent: "c".repeat(40),
  integrationIntentSha256: "b".repeat(64),
  parentRegistryBlobOid: "d".repeat(40),
  defectRegistryBlobOid: "e".repeat(40),
  priorSuiteCount: 87,
  appendedSuiteCount: 21,
};
const prior = Array.from({ length: 87 }, (_, i) => ({
  name: "prior-" + String(i).padStart(3, "0"),
  file: "prior-" + String(i).padStart(3, "0") + ".test.mjs",
}));
const additions = Array.from({ length: 21 }, (_, i) => ({
  name: "new-" + String(i).padStart(3, "0"),
  file: "new-" + String(i).padStart(3, "0") + ".test.mjs",
}));
const registry = (suites) => JSON.stringify({ schema: "pipeline.verify-suites.v1", suites }, null, 2) + "\n";
const defectRows = [...prior.slice(0, 40), ...additions, ...prior.slice(40)];
const common = {
  entry,
  integrationCommit: entry.integrationCommit,
  integrationParent: entry.integrationParent,
  parentRegistryBlobOid: entry.parentRegistryBlobOid,
  defectRegistryBlobOid: entry.defectRegistryBlobOid,
  parentBytes: registry(prior),
  defectBytes: registry(defectRows),
  candidateBytes: registry([...prior, ...additions]),
  integrationVerified: true,
};
const evaluate = (overrides = {}) => evaluateSignedHistoryRestoration({ ...common, ...overrides });

test("exact signed b7 witness reconstructs the prefix accepted by the unchanged append policy", () => {
  const result = evaluate();
  assert.equal(result.code, "VSA-RECOVERY-VERIFIED");
  assert.equal(result.priorSuiteCount, 87);
  assert.equal(result.appendedSuiteCount, 21);
  assert.equal(evaluateVerifySuiteAppend({ beforeBytes: common.parentBytes, afterBytes: result.restoredBytes }).appended, 21);
});

test("missing public proof and wrong commit, parent, or registry preimage bindings fail closed", () => {
  assert.equal(evaluate({ integrationVerified: false }).code, "VSA-RECOVERY-AUTHORIZATION");
  assert.equal(evaluate({ integrationCommit: "f".repeat(40) }).code, "VSA-RECOVERY-AUTHORIZATION");
  assert.equal(evaluate({ integrationParent: "f".repeat(40) }).code, "VSA-RECOVERY-AUTHORIZATION");
  assert.equal(evaluate({ parentRegistryBlobOid: "f".repeat(40) }).code, "VSA-RECOVERY-AUTHORIZATION");
  assert.equal(evaluate({ defectRegistryBlobOid: "f".repeat(41) }).code, "VSA-RECOVERY-AUTHORIZATION");
});

test("changed or dropped historical row cannot qualify as ordering-only", () => {
  const altered = [...defectRows];
  altered[10] = { ...altered[10], invariantPinned: "changed" };
  assert.equal(evaluate({ defectBytes: registry(altered) }).code, "VSA-RECOVERY-NOT-ORDERING-ONLY");
  assert.equal(evaluate({ defectBytes: registry(defectRows.slice(1)) }).code, "VSA-RECOVERY-SHAPE");
});

test("candidate must restore original order and preserve b7 addition order without duplicate identities", () => {
  assert.equal(evaluate({ candidateBytes: registry([...prior, ...additions].reverse()) }).code, "VSA-RECOVERY-CANDIDATE-MISMATCH");
  assert.equal(evaluate({ candidateBytes: registry([...prior, ...additions.slice().reverse()]) }).code, "VSA-RECOVERY-CANDIDATE-MISMATCH");
  const duplicate = [...prior, ...additions, { name: prior[0].name, file: "other.test.mjs" }];
  assert.equal(evaluate({ candidateBytes: registry(duplicate) }).code, "VSA-RECOVERY-DUPLICATE-IDENTITY");
  const duplicateFile = [...prior, ...additions, { name: "other-name", file: prior[0].file }];
  assert.equal(evaluate({ candidateBytes: registry(duplicateFile) }).code, "VSA-RECOVERY-DUPLICATE-IDENTITY");
});

test("missing restoration and an unrelated historical commit are not accepted", () => {
  assert.equal(evaluate({ candidateBytes: registry(defectRows) }).code, "VSA-RECOVERY-CANDIDATE-MISMATCH");
  const sameShapeWrongRestoration = [{ name: "unrelated", file: "unrelated.test.mjs" }, ...prior.slice(1), ...additions];
  assert.equal(sameShapeWrongRestoration.length, prior.length + additions.length);
  assert.equal(evaluate({ candidateBytes: registry(sameShapeWrongRestoration) }).code, "VSA-RECOVERY-CANDIDATE-MISMATCH");
  assert.equal(evaluate({ integrationCommit: "f".repeat(40) }).code, "VSA-RECOVERY-AUTHORIZATION");
});

// D101: the exception must be provable from committed history alone, in a clone
// that has no machine-local receipt directory at all.
const INTENT = "9".repeat(64);
const pretty = (names) => registry(names.map((name) => ({ name, file: `${name}.test.mjs` })));
function recoveryFixture(f, { trailerIntent = INTENT, entryIntent = INTENT, commitRecovery = true } = {}) {
  f.writeConfig([f.tp13]);
  writeFileSync(join(f.root, "harness", "verify-suites.json"), pretty(["a", "b"]));
  f.commit("introduce protected append");
  const parent = f.git("rev-parse", "HEAD").trim();
  writeFileSync(join(f.root, "harness", "verify-suites.json"), pretty(["a", "x", "y", "b"]));
  f.git("add", ".");
  f.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-m", "import",
    "-m", `Dispatch: quality-package-${trailerIntent} (integration)\nAI-Assisted: true`);
  const integration = f.git("rev-parse", "HEAD").trim();
  writeFileSync(join(f.root, "harness", "verify-suites.json"), pretty(["a", "b", "x", "y"]));
  f.commit("restore order");
  const recovery = {
    schema: "pipeline.verify-suite-history-recovery.v1",
    entries: [{
      schema: entry.schema, integrationCommit: integration, integrationParent: parent,
      integrationIntentSha256: entryIntent,
      parentRegistryBlobOid: f.git("rev-parse", parent + ":harness/verify-suites.json").trim(),
      defectRegistryBlobOid: f.git("rev-parse", integration + ":harness/verify-suites.json").trim(),
      priorSuiteCount: 2, appendedSuiteCount: 2,
    }],
  };
  writeFileSync(join(f.root, "harness", "verify-suite-history-recovery.json"), JSON.stringify(recovery, null, 2) + "\n");
  if (commitRecovery) f.commit("record recovery");
}

test("integration trailer witness binds the exact intent digest recorded in the recovery entry", () => {
  const message = (sha) => `import\n\nDispatch: quality-package-${sha} (integration)\nAI-Assisted: true\n`;
  assert.equal(integrationTrailerWitness({ entry: { ...entry, integrationIntentSha256: INTENT }, message: message(INTENT) }), true);
  assert.equal(integrationTrailerWitness({ entry: { ...entry, integrationIntentSha256: INTENT }, message: message("8".repeat(64)) }), false);
  assert.equal(integrationTrailerWitness({ entry, message: "import\n\nDispatch: stage-0 (elephant)\nAI-Assisted: true\n" }), false);
  assert.equal(integrationTrailerWitness({ entry: { ...entry, integrationIntentSha256: "short" }, message: message(INTENT) }), false);
});

test("committed ordering repair is accepted from tracked history alone, with no receipt directory", () => fixture((f) => {
  recoveryFixture(f);
  const result = checkVerifySuiteAppend({ rootDir: f.root });
  assert.equal(result.ok, true);
  assert.equal(result.code, "VSA-HISTORY-APPEND-ONLY-RECORDED-RESTORATION");
}));

test("the same repair is refused when the integration trailer, the entry digest, or the commit state differs", () => {
  for (const options of [
    { trailerIntent: "8".repeat(64) },
    { entryIntent: "8".repeat(64) },
    { commitRecovery: false },
  ]) fixture((f) => {
    recoveryFixture(f, options);
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED");
  });
});

// D103: later rows may be inserted anywhere, also while a recorded restoration is in force.
test("a mid-file insertion commit is admitted by the relaxed contract; a change next to it is not", () => fixture((f) => {
  f.writeConfig([f.tp13]);
  f.writeRegistry(["a", "b"]);
  f.commit("introduce protected registry");
  f.writeRegistry(["a", "x", "b"]);
  f.commit("insert in the middle");
  f.writeRegistry(["w", "a", "x", "b", "c"]);
  f.commit("insert in front and append");
  assert.deepEqual(checkVerifySuiteAppend({ rootDir: f.root }),
    { ok: true, code: "VSA-HISTORY-APPEND-ONLY", checked: 3 });
  f.writeRegistry(["w", "a", "b", "x", "c", "d"]);
  f.commit("reorder prior rows while appending");
  assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED");
}));

test("the recorded restoration still holds after later rows were inserted mid-file", () => {
  const restoredWithInsertions = registry([...prior.slice(0, 50), { name: "mid-a", file: "mid-a.test.mjs" },
    ...prior.slice(50), ...additions.slice(0, 5), { name: "mid-b", file: "mid-b.test.mjs" }, ...additions.slice(5),
    { name: "tail", file: "tail.test.mjs" }]);
  const result = evaluate({ candidateBytes: restoredWithInsertions });
  assert.equal(result.code, "VSA-RECOVERY-VERIFIED");
  assert.equal(result.futureAppendCount, 3);
  const lostRow = registry([...prior.slice(0, 50), ...prior.slice(51), ...additions, { name: "tail", file: "tail.test.mjs" }]);
  assert.equal(evaluate({ candidateBytes: lostRow }).code, "VSA-RECOVERY-CANDIDATE-MISMATCH");
  const duplicated = registry([...prior, ...additions, { name: "tail", file: additions[0].file }]);
  assert.equal(evaluate({ candidateBytes: duplicated }).code, "VSA-RECOVERY-DUPLICATE-IDENTITY");
});

// D107: one exact, byte-bound, unsigned exception for a duplicate row added by one commit
// and removed again by another. Narrow by construction: it names two full commit SHAs and
// four registry digests, so a look-alike commit of the same shape stays refused.
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const row = (name, extra = {}) => ({ name, file: `${name}.test.mjs`, ...extra });
const rowHash = (value) => sha256(canonical(value));
const dupRow = row("a", { invariantPinned: "generic second entry" });
const registryText = (rows) => JSON.stringify({ schema: "pipeline.verify-suites.v1", suites: rows }, null, 2) + "\n";
function dupRepairHistory(f, { lookAlike = false, mutateEntry = (e) => e, commitRecovery = true } = {}) {
  const write = (rows) => writeFileSync(join(f.root, "harness", "verify-suites.json"), registryText(rows));
  const sha = (rev) => f.git("rev-parse", rev).trim();
  const bytes = (rev) => f.git("show", rev + ":harness/verify-suites.json");
  f.writeConfig([f.tp13]);
  write([row("a"), row("b")]);
  f.commit("introduce protected registry");
  write([row("a"), row("b"), row("c"), dupRow]);
  f.commit("add rows including a duplicate identity");
  const addCommit = sha("HEAD");
  write([row("a"), row("b"), row("c"), row("d"), row("e")]);
  f.commit("drop the duplicate again and add rows");
  const removeCommit = sha("HEAD");
  const dupEntry = mutateEntry({
    schema: "pipeline.verify-suite-duplicate-repair-entry.v1",
    addCommit, addParent: sha(addCommit + "^"), removeCommit, removeParent: sha(removeCommit + "^"),
    addPreimageSha256: sha256(bytes(addCommit + "^")), addPostimageSha256: sha256(bytes(addCommit)),
    removePreimageSha256: sha256(bytes(removeCommit + "^")), removePostimageSha256: sha256(bytes(removeCommit)),
    duplicateName: dupRow.name, duplicateFile: dupRow.file, duplicateRowSha256: rowHash(dupRow),
    owner: "Elephant", signed: false,
    reason: "Historical, unsigned exception recorded by the Elephant: narrow, bound to these two commits and their registry bytes, not extendable.",
  });
  if (lookAlike) {
    // The very same shape again, by two other commits that the entry does not name.
    write([row("a"), row("b"), row("c"), row("d"), row("e"), row("g", { invariantPinned: "x" }), row("g2", { name: "d", file: "d.test.mjs", invariantPinned: "generic" })]);
    f.commit("look-alike: add a duplicate identity again");
    write([row("a"), row("b"), row("c"), row("d"), row("e"), row("g", { invariantPinned: "x" }), row("h")]);
    f.commit("look-alike: drop it again");
  }
  writeFileSync(join(f.root, "harness", "verify-suite-history-recovery.json"), JSON.stringify({
    schema: "pipeline.verify-suite-history-recovery.v1", entries: [entry], duplicateRepairs: [dupEntry],
  }, null, 2) + "\n");
  if (commitRecovery) f.commit("record recovery");
  return { dupEntry, addCommit, removeCommit };
}

test("a duplicate row added by one commit and removed by another is accepted only for the exactly named pair", () => fixture((f) => {
  dupRepairHistory(f);
  const result = checkVerifySuiteAppend({ rootDir: f.root });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.code, "VSA-HISTORY-APPEND-ONLY-RECORDED-DUPLICATE-REPAIR");
}));

test("a look-alike commit pair of the same shape is refused (the exception is not extendable)", () => fixture((f) => {
  const { addCommit } = dupRepairHistory(f, { lookAlike: true });
  const result = checkVerifySuiteAppend({ rootDir: f.root });
  assert.equal(result.ok, false);
  assert.equal(result.code, "VSA-ENTRY");
  assert.notEqual(result.detail, addCommit);
}));

test("the exception is refused when a digest, a commit, the reason or the commit state is wrong", () => {
  const variants = [
    (e) => ({ ...e, addPostimageSha256: "0".repeat(64) }),
    (e) => ({ ...e, removePreimageSha256: "0".repeat(64) }),
    (e) => ({ ...e, addCommit: "f".repeat(40) }),
    (e) => ({ ...e, removeCommit: e.addCommit }),
    (e) => ({ ...e, duplicateRowSha256: "1".repeat(64) }),
    (e) => ({ ...e, signed: true }),
    (e) => ({ ...e, owner: "Someone" }),
    (e) => ({ ...e, reason: "short" }),
    (e) => ({ ...e, extra: 1 }),
  ];
  for (const mutateEntry of variants) fixture((f) => {
    dupRepairHistory(f, { mutateEntry });
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).ok, false, mutateEntry.toString());
  });
  fixture((f) => {
    dupRepairHistory(f, { commitRecovery: false });
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).ok, false);
  });
});

test("evaluateDuplicateRepair derives the shape from the bytes: no duplicate add, no removal, or an extra change is refused", () => {
  const base = [row("a"), row("b")];
  const withDup = [...base, row("c"), dupRow];
  const fixed = [...base, row("c"), row("d")];
  const input = (over = {}) => {
    const e = {
      schema: "pipeline.verify-suite-duplicate-repair-entry.v1",
      addCommit: "a".repeat(40), addParent: "b".repeat(40), removeCommit: "c".repeat(40), removeParent: "d".repeat(40),
      addPreimageSha256: sha256(registryText(base)), addPostimageSha256: sha256(registryText(withDup)),
      removePreimageSha256: sha256(registryText(withDup)), removePostimageSha256: sha256(registryText(fixed)),
      duplicateName: dupRow.name, duplicateFile: dupRow.file, duplicateRowSha256: rowHash(dupRow),
      owner: "Elephant", signed: false, reason: "Historical, unsigned exception recorded by the Elephant: narrow, not extendable.",
    };
    return { entry: e, addCommit: e.addCommit, addParent: e.addParent, removeCommit: e.removeCommit, removeParent: e.removeParent,
      addBeforeBytes: registryText(base), addAfterBytes: registryText(withDup),
      removeBeforeBytes: registryText(withDup), removeAfterBytes: registryText(fixed), ...over };
  };
  assert.equal(evaluateDuplicateRepair(input()).ok, true);
  // The add step must really be a duplicate identity, not a plain append.
  const plain = [...base, row("c"), row("z")];
  assert.equal(evaluateDuplicateRepair(input({ addAfterBytes: registryText(plain) })).ok, false);
  // The removal step must remove exactly that row and change no other prior row.
  const alsoRemoved = [row("a"), row("c"), row("d")];
  assert.equal(evaluateDuplicateRepair(input({ removeAfterBytes: registryText(alsoRemoved) })).ok, false);
  const keptDup = [...base, row("c"), dupRow, row("d")];
  assert.equal(evaluateDuplicateRepair(input({ removeAfterBytes: registryText(keptDup) })).ok, false);
  const changedPrior = [row("a"), { ...row("b"), invariantPinned: "weakened" }, row("c"), row("d")];
  assert.equal(evaluateDuplicateRepair(input({ removeAfterBytes: registryText(changedPrior) })).ok, false);
});

test("evaluateCaseListExtension admits only an in-place case-list extension bound to its exact bytes (K143 V3)", () => {
  const row = (name, ids, extra = {}) => ({ name, file: `${name}.test.mjs`, caseCompletion: { caseIds: ids, maxBytes: 65536 }, ...extra });
  const text = (suites) => JSON.stringify({ schema: "pipeline.verify-suites.v1", suites }, null, 2) + "\n";
  const sha = (value) => createHash("sha256").update(value).digest("hex");
  const before = text([row("a", ["A1", "A2"]), row("b", ["B1"])]);
  const after = text([row("a", ["A1", "A2", "A3"]), row("c", ["C1"]), row("b", ["B1"])]);
  const entry = (b, a) => ({ schema: "pipeline.verify-suite-case-list-extension-entry.v1", commit: "b".repeat(40), parent: "a".repeat(40), preimageSha256: sha(b), postimageSha256: sha(a), owner: "Elephant", signed: false, reason: "Historical, unsigned exception recorded by the Elephant for a test." });
  const run = (e, b, a, over = {}) => evaluateCaseListExtension({ entry: e, commit: "b".repeat(40), parent: "a".repeat(40), beforeBytes: b, afterBytes: a, ...over });
  assert.equal(run(entry(before, after), before, after).ok, true);
  assert.equal(run(entry(before, after), before, after, { commit: "c".repeat(40) }).code, "VSA-REWRITE-AUTHORIZATION");
  const reordered = text([row("a", ["A2", "A1", "A3"]), row("b", ["B1"])]);
  assert.equal(run(entry(before, reordered), before, reordered).ok, false, "a reordered case list is not an extension");
  const shrunk = text([row("a", ["A1"]), row("b", ["B1"])]);
  assert.equal(run(entry(before, shrunk), before, shrunk).ok, false);
  const otherChange = text([row("a", ["A1", "A2", "A3"], { invariantPinned: "x" }), row("b", ["B1"])]);
  assert.equal(run(entry(before, otherChange), before, otherChange).code, "VSA-REWRITE-PRIOR-ENTRY-CHANGED");
  const insertOnly = text([row("a", ["A1", "A2"]), row("c", ["C1"]), row("b", ["B1"])]);
  assert.equal(run(entry(before, insertOnly), before, insertOnly).code, "VSA-REWRITE-NO-EXTENSION");
  assert.equal(run({ ...entry(before, after), signed: true }, before, after).code, "VSA-REWRITE-SHAPE");
});

test("full history traversal refuses a rewrite when recovery is missing or invalid", () => {
  const invalidRecovery = JSON.stringify({
    schema: "pipeline.verify-suite-history-recovery.v1",
    entries: [{ ...entry, integrationCommit: "f".repeat(41) }],
  });
  for (const recoveryContents of [null, invalidRecovery]) fixture((f) => {
    f.writeConfig([f.tp13]);
    f.writeRegistry(["a", "b"]);
    f.commit("introduce protected append");
    f.writeRegistry(["z", "b", "c"]);
    f.commit("unrelated historical rewrite");
    f.writeRegistry(["z", "b", "c", "d"]);
    f.commit("later append that must not mask rewrite");
    if (recoveryContents !== null) {
      writeFileSync(join(f.root, "harness", "verify-suite-history-recovery.json"), recoveryContents);
    }
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED");
  });
});

// Recorded test-file move (candidate 33, Full Verify red): one commit changes only the `file` of one existing
// row because the test moved with its code. The exception names that commit and its parent, both registry
// digests, the row name and the old and new path; the witness re-derives the rest from bytes and tree state.
const MOVE_SCHEMA = "pipeline.verify-suite-test-file-move-entry.v1";
const moveRow = (name, extra = {}) => ({ name, file: `old/${name}.test.mjs`, invariantPinned: `${name} pin`, ...extra });
const movedRow = (name, extra = {}) => ({ ...moveRow(name, extra), file: `new/${name}.test.mjs` });
const moveEntry = (before, after, over = {}) => ({
  schema: MOVE_SCHEMA, commit: "b".repeat(40), parent: "a".repeat(40),
  preimageSha256: sha256(before), postimageSha256: sha256(after), name: "b",
  oldFile: "old/b.test.mjs", newFile: "new/b.test.mjs", owner: "Elephant", signed: false,
  reason: "Historical, unsigned exception recorded by the Elephant for a test of a recorded test-file move.", ...over,
});
const moveRun = (entryValue, before, after, over = {}) => check.evaluateTestFileMove({
  entry: entryValue, commit: "b".repeat(40), parent: "a".repeat(40), beforeBytes: before, afterBytes: after,
  oldFilePresent: false, newFilePresent: true, ...over,
});

test("evaluateTestFileMove admits exactly one row whose only changed field is the moved file", () => {
  const before = registryText([moveRow("a"), moveRow("b"), moveRow("c")]);
  const after = registryText([moveRow("a"), movedRow("b"), moveRow("c")]);
  const result = moveRun(moveEntry(before, after), before, after);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.code, "VSA-MOVE-VERIFIED");
});

test("evaluateTestFileMove refuses a second changed field, a changed name, two rows, a wrong commit, a wrong digest and a present old file", () => {
  const before = registryText([moveRow("a"), moveRow("b"), moveRow("c")]);
  const after = registryText([moveRow("a"), movedRow("b"), moveRow("c")]);
  const good = moveEntry(before, after);
  const secondField = registryText([moveRow("a"), movedRow("b", { invariantPinned: "weakened" }), moveRow("c")]);
  assert.equal(moveRun(moveEntry(before, secondField), before, secondField).code, "VSA-MOVE-ROW-CHANGED");
  const added = registryText([moveRow("a"), movedRow("b", { nonOverlapNote: "x" }), moveRow("c")]);
  assert.equal(moveRun(moveEntry(before, added), before, added).code, "VSA-MOVE-ROW-CHANGED");
  const renamed = registryText([moveRow("a"), { ...movedRow("b"), name: "b2" }, moveRow("c")]);
  assert.equal(moveRun(moveEntry(before, renamed), before, renamed).code, "VSA-MOVE-ROW-CHANGED");
  const twoRows = registryText([movedRow("a"), movedRow("b"), moveRow("c")]);
  assert.equal(moveRun(moveEntry(before, twoRows), before, twoRows).code, "VSA-MOVE-ROWS");
  const inserted = registryText([moveRow("a"), movedRow("b"), moveRow("c"), moveRow("d")]);
  assert.equal(moveRun(moveEntry(before, inserted), before, inserted).code, "VSA-MOVE-SHAPE");
  const otherPath = registryText([moveRow("a"), { ...moveRow("b"), file: "elsewhere/b.test.mjs" }, moveRow("c")]);
  assert.equal(moveRun(moveEntry(before, otherPath), before, otherPath).code, "VSA-MOVE-ROW-CHANGED");
  assert.equal(moveRun(good, before, after, { commit: "c".repeat(40) }).code, "VSA-MOVE-AUTHORIZATION");
  assert.equal(moveRun(good, before, after, { parent: "c".repeat(40) }).code, "VSA-MOVE-AUTHORIZATION");
  assert.equal(moveRun({ ...good, postimageSha256: "0".repeat(64) }, before, after).code, "VSA-MOVE-AUTHORIZATION");
  assert.equal(moveRun({ ...good, preimageSha256: "0".repeat(64) }, before, after).code, "VSA-MOVE-AUTHORIZATION");
  assert.equal(moveRun(good, before, after, { oldFilePresent: true }).code, "VSA-MOVE-FILES");
  assert.equal(moveRun(good, before, after, { newFilePresent: false }).code, "VSA-MOVE-FILES");
  assert.equal(moveRun({ ...good, signed: true }, before, after).code, "VSA-MOVE-SHAPE");
  assert.equal(moveRun({ ...good, extra: 1 }, before, after).code, "VSA-MOVE-SHAPE");
  assert.equal(moveRun({ ...good, newFile: good.oldFile }, before, after).code, "VSA-MOVE-SHAPE");
  assert.equal(moveRun({ ...good, newFile: "../escape.test.mjs" }, before, after).code, "VSA-MOVE-SHAPE");
  const duplicateFile = registryText([moveRow("a"), movedRow("b"), moveRow("c", { file: "new/b.test.mjs" })]);
  const duplicateBefore = registryText([moveRow("a"), moveRow("b"), moveRow("c", { file: "new/b.test.mjs" })]);
  assert.equal(moveRun(moveEntry(duplicateBefore, duplicateFile), duplicateBefore, duplicateFile).code, "VSA-MOVE-ENTRY");
});

/** Registry history with real tracked files: `files` moves with the code in the commit under test. */
function moveHistory(f, { second = false, keepOld = false, skipNew = false, mutateEntry = (e) => e, commitRecovery = true, recordMove = true } = {}) {
  const write = (rows) => writeFileSync(join(f.root, "harness", "verify-suites.json"), registryText(rows));
  const sha = (rev) => f.git("rev-parse", rev).trim();
  const bytes = (rev) => f.git("show", rev + ":harness/verify-suites.json");
  const put = (path) => { mkdirSync(join(f.root, path, ".."), { recursive: true }); writeFileSync(join(f.root, path), "// test\n"); };
  f.writeConfig([f.tp13]);
  const keep = { name: "a", file: "a.test.mjs" }; // the row the shared fixture starts with
  for (const name of ["b", "c"]) put(`old/${name}.test.mjs`);
  write([keep, moveRow("b"), moveRow("c")]);
  f.commit("introduce protected registry");
  if (!skipNew) put("new/b.test.mjs");
  if (!keepOld) rmSync(join(f.root, "old", "b.test.mjs"));
  write([keep, movedRow("b"), moveRow("c")]);
  f.commit("move one test file with its code");
  const moveCommit = sha("HEAD");
  const move = mutateEntry({
    schema: MOVE_SCHEMA, commit: moveCommit, parent: sha(moveCommit + "^"),
    preimageSha256: sha256(bytes(moveCommit + "^")), postimageSha256: sha256(bytes(moveCommit)), name: "b",
    oldFile: "old/b.test.mjs", newFile: "new/b.test.mjs", owner: "Elephant", signed: false,
    reason: "Historical, unsigned exception recorded by the Elephant: one test file moved with its code, bound to this commit.",
  });
  if (second) {
    put("new/c.test.mjs"); rmSync(join(f.root, "old", "c.test.mjs"));
    write([keep, movedRow("b"), movedRow("c")]);
    f.commit("move a second test file, not recorded");
  }
  writeFileSync(join(f.root, "harness", "verify-suite-history-recovery.json"), JSON.stringify({
    schema: "pipeline.verify-suite-history-recovery.v1", entries: [entry], ...(recordMove ? { testFileMoves: [move] } : {}),
  }, null, 2) + "\n");
  if (commitRecovery) f.commit("record recovery");
  return { move, moveCommit };
}

test("full history traversal admits the one recorded test-file move and nothing else", () => {
  fixture((f) => {
    moveHistory(f);
    const result = checkVerifySuiteAppend({ rootDir: f.root });
    assert.equal(result.ok, true, JSON.stringify(result));
  });
  fixture((f) => {
    moveHistory(f, { recordMove: false });
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED", "an unrecorded move stays refused");
  });
  fixture((f) => {
    moveHistory(f, { second: true });
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED", "a second, unrecorded move stays refused");
  });
});

test("a recorded test-file move is refused when the old file is still tracked, the new file is absent, an entry value is wrong or the recording is uncommitted", () => {
  fixture((f) => {
    moveHistory(f, { keepOld: true });
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED");
  });
  fixture((f) => {
    moveHistory(f, { skipNew: true });
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED");
  });
  fixture((f) => {
    moveHistory(f, { commitRecovery: false });
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED");
  });
  for (const mutate of [
    (e) => ({ ...e, commit: "f".repeat(40) }),
    (e) => ({ ...e, parent: "f".repeat(40) }),
    (e) => ({ ...e, postimageSha256: "0".repeat(64) }),
    (e) => ({ ...e, preimageSha256: "0".repeat(64) }),
    (e) => ({ ...e, name: "c" }),
    (e) => ({ ...e, newFile: "new/other.test.mjs" }),
    (e) => ({ ...e, signed: true }),
    (e) => ({ ...e, extra: 1 }),
  ]) fixture((f) => {
    moveHistory(f, { mutateEntry: mutate });
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED", mutate.toString());
  });
});

test("a malformed test-file-move list voids the recovery file (fail closed as before)", () => {
  const lists = [(move) => [], (move) => "x", (move) => [null], (move) => [move, { ...move, commit: "e".repeat(40) }],
    (move) => [move, { schema: MOVE_SCHEMA, commit: "0".repeat(40) }]];
  for (const make of lists) fixture((f) => {
    const { move } = moveHistory(f);
    writeFileSync(join(f.root, "harness", "verify-suite-history-recovery.json"), JSON.stringify({
      schema: "pipeline.verify-suite-history-recovery.v1", entries: [entry], testFileMoves: make(move),
    }));
    f.commit("malformed recording");
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED");
  });
});

const kPlain = (name) => ({ name, file: `${name}.test.mjs` });
const kPolicy = (ids) => ({ schema: "pipeline.verify-case-completion-policy.v1", caseIds: ids, maxBytes: 65536 });
const kCased = (name, ids) => ({ ...kPlain(name), caseCompletion: kPolicy(ids) });
const kEntry = (commit, parent, before, after) => ({
  schema: "pipeline.verify-suite-case-list-extension-entry.v1", commit, parent,
  preimageSha256: sha256(before), postimageSha256: sha256(after), owner: "Elephant", signed: false,
  reason: "Historical, unsigned exception recorded by the Elephant for a test of several recorded entries.",
});

test("evaluateCaseListExtension also admits a first case-completion policy on a row that had none, and nothing else", () => {
  const before = registryText([kPlain("a"), kPlain("b")]);
  const after = registryText([kPlain("a"), kCased("b", ["B1"])]);
  const run = (b, a) => evaluateCaseListExtension({ entry: kEntry("b".repeat(40), "a".repeat(40), b, a), commit: "b".repeat(40), parent: "a".repeat(40), beforeBytes: b, afterBytes: a });
  assert.equal(run(before, after).ok, true);
  const reworded = registryText([kPlain("a"), { ...kCased("b", ["B1"]), invariantPinned: "reworded" }]);
  assert.equal(run(before, reworded).code, "VSA-REWRITE-PRIOR-ENTRY-CHANGED", "a first policy next to another change is refused");
  const emptyPolicy = registryText([kPlain("a"), kCased("b", [])]);
  assert.equal(run(before, emptyPolicy).code, "VSA-REWRITE-PRIOR-ENTRY-CHANGED", "an empty policy adds no coverage");
  const noChange = registryText([kPlain("a"), kPlain("b")]);
  assert.equal(run(before, noChange).code, "VSA-REWRITE-NO-EXTENSION");
});

test("evaluateCaseListExtension admits an appended invariant clause only together with a case-list extension of the same row (C19m w251)", () => {
  const pinned = (name, ids, text) => ({ ...kCased(name, ids), invariantPinned: text });
  const before = registryText([kPlain("a"), pinned("b", ["B1"], "old clause")]);
  const run = (b, a) => evaluateCaseListExtension({ entry: kEntry("b".repeat(40), "a".repeat(40), b, a), commit: "b".repeat(40), parent: "a".repeat(40), beforeBytes: b, afterBytes: a });
  assert.equal(run(before, registryText([kPlain("a"), pinned("b", ["B1", "B2"], "old clause; new clause")])).ok, true, "an appended clause with new cases is admitted");
  assert.equal(run(before, registryText([kPlain("a"), pinned("b", ["B1"], "old clause; new clause")])).code, "VSA-REWRITE-PRIOR-ENTRY-CHANGED", "an appended clause without new cases is refused");
  assert.equal(run(before, registryText([kPlain("a"), pinned("b", ["B1", "B2"], "new clause; old clause")])).code, "VSA-REWRITE-PRIOR-ENTRY-CHANGED", "text placed before the old invariant is refused");
  assert.equal(run(before, registryText([kPlain("a"), pinned("b", ["B1", "B2"], "old clauses")])).ok, true, "a byte-exact prefix is the whole rule");
  assert.equal(run(before, registryText([kPlain("a"), pinned("b", ["B1", "B2"], "old")])).code, "VSA-REWRITE-PRIOR-ENTRY-CHANGED", "a shortened invariant is refused");
  assert.equal(run(before, registryText([kPlain("a"), pinned("b", ["B1", "B2"], "Old clause; new clause")])).code, "VSA-REWRITE-PRIOR-ENTRY-CHANGED", "a reworded old invariant is refused");
  assert.equal(run(before, registryText([kPlain("a"), { ...pinned("b", ["B1", "B2"], "old clause; new clause"), nonOverlapNote: "x" }])).code, "VSA-REWRITE-PRIOR-ENTRY-CHANGED", "another field changed next to it is refused");
});

/** Three registry commits after TP-13: an append, a first policy on a row (R1), a case-list extension (R2); returns the entries of R1 and R2. */
function twoRewriteHistory(f, recordedFrom) {
  f.writeConfig([f.tp13]);
  const registry = join(f.root, "harness", "verify-suites.json");
  const states = [
    registryText([kPlain("a"), kCased("b", ["B1"])]),
    registryText([kCased("a", ["A1"]), kCased("b", ["B1"])]),
    registryText([kCased("a", ["A1"]), kCased("b", ["B1", "B2"])]),
  ];
  const commits = [];
  for (const [index, text] of states.entries()) {
    writeFileSync(registry, text);
    f.commit(`registry state ${index}`);
    commits.push(f.git("rev-parse", "HEAD").trim());
  }
  const entries = [kEntry(commits[1], commits[0], states[0], states[1]), kEntry(commits[2], commits[1], states[1], states[2])];
  writeFileSync(join(f.root, "harness", "verify-suite-history-recovery.json"),
    JSON.stringify({ schema: "pipeline.verify-suite-history-recovery.v1", entries: [entry], rewrites: recordedFrom(entries) }));
  f.commit("record the exceptions");
  return entries;
}

test("full history traversal admits several recorded case-list extensions, each bound to its own commit, and refuses a recording that misses one", () => {
  fixture((f) => {
    twoRewriteHistory(f, (entries) => entries);
    const result = checkVerifySuiteAppend({ rootDir: f.root });
    assert.equal(result.ok, true, JSON.stringify(result));
  });
  fixture((f) => {
    twoRewriteHistory(f, (entries) => [entries[0]]);
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED");
  });
  fixture((f) => {
    twoRewriteHistory(f, (entries) => [entries[1]]);
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED");
  });
});

test("the recovery file admits at most eight rewrites, each commit once, and a recording that is not exact binds nothing", () => {
  fixture((f) => {
    twoRewriteHistory(f, (entries) => [...entries, entries[1]]);
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED", "the same commit twice voids the list");
  });
  fixture((f) => {
    twoRewriteHistory(f, (entries) => [...entries, ...Array.from({ length: 7 }, (_, i) => kEntry(String(i).repeat(40), "f".repeat(40), "x", "y"))]);
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED", "nine entries void the list");
  });
  fixture((f) => {
    twoRewriteHistory(f, (entries) => [{ ...entries[0], signed: true }, entries[1]]);
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED", "a signed-looking entry voids the list");
  });
});

// Recorded in-place invariant rewrite (C69 I4, PO tile 2026-11-28, "enge Ausnahme"): the sixth narrow, historical,
// unsigned exception kind. One commit (ba1ee7a33) replaced a middle clause of one row's `invariantPinned` (not a prefix
// extension) and inserted one row. The entry binds that one commit, both registry digests, the row name and the digests of
// the old and the new invariant text; the witness re-derives from bytes that nothing else changed.
const INV_SCHEMA = "pipeline.verify-suite-invariant-rewrite-entry.v1";
const iRow = (name, text, extra = {}) => ({ name, file: `${name}.test.mjs`, invariantPinned: text, nonOverlapNote: `${name} note`, ...extra });
const iEntry = (before, after, over = {}) => ({
  schema: INV_SCHEMA, commit: "b".repeat(40), parent: "a".repeat(40),
  preimageSha256: sha256(before), postimageSha256: sha256(after), name: "b",
  oldInvariantSha256: sha256("keep one; old middle; keep two"), newInvariantSha256: sha256("keep one; new middle; keep two"),
  owner: "Elephant", signed: false,
  reason: "Historical, unsigned exception recorded by the Elephant (PO decision of 2026-11-28) for a test of a recorded invariant rewrite.", ...over,
});
const iRun = (entryValue, before, after, over = {}) => check.evaluateInvariantRewrite({
  entry: entryValue, commit: "b".repeat(40), parent: "a".repeat(40), beforeBytes: before, afterBytes: after, ...over,
});
const OLD_TEXT = "keep one; old middle; keep two";
const NEW_TEXT = "keep one; new middle; keep two";

test("evaluateInvariantRewrite admits one row that differs only in invariantPinned, with inserted rows", () => {
  const before = registryText([iRow("a", "a pin"), iRow("b", OLD_TEXT), iRow("c", "c pin")]);
  const after = registryText([iRow("a", "a pin"), iRow("b", NEW_TEXT), iRow("x", "inserted"), iRow("c", "c pin")]);
  const result = iRun(iEntry(before, after), before, after);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.code, "VSA-INVREWRITE-VERIFIED");
  const plain = registryText([iRow("a", "a pin"), iRow("b", NEW_TEXT), iRow("c", "c pin")]);
  assert.equal(iRun(iEntry(before, plain), before, plain).ok, true, "the insertion is optional");
});

test("evaluateInvariantRewrite refuses a wrong digest, commit or parent, a second changed field, a second changed row and every other difference with a typed code", () => {
  const before = registryText([iRow("a", "a pin"), iRow("b", OLD_TEXT), iRow("c", "c pin")]);
  const after = registryText([iRow("a", "a pin"), iRow("b", NEW_TEXT), iRow("x", "inserted"), iRow("c", "c pin")]);
  const good = iEntry(before, after);
  assert.equal(iRun({ ...good, postimageSha256: "0".repeat(64) }, before, after).code, "VSA-INVREWRITE-AUTHORIZATION");
  assert.equal(iRun({ ...good, preimageSha256: "0".repeat(64) }, before, after).code, "VSA-INVREWRITE-AUTHORIZATION");
  assert.equal(iRun(good, before, after, { commit: "c".repeat(40) }).code, "VSA-INVREWRITE-AUTHORIZATION");
  assert.equal(iRun(good, before, after, { parent: "c".repeat(40) }).code, "VSA-INVREWRITE-AUTHORIZATION");
  assert.equal(iRun(good, before, before + " ").code, "VSA-INVREWRITE-AUTHORIZATION", "bytes that do not hash to the entry");
  const secondField = registryText([iRow("a", "a pin"), iRow("b", NEW_TEXT, { nonOverlapNote: "weakened" }), iRow("c", "c pin")]);
  assert.equal(iRun(iEntry(before, secondField), before, secondField).code, "VSA-INVREWRITE-ROW-CHANGED");
  const fileMoved = registryText([iRow("a", "a pin"), iRow("b", NEW_TEXT, { file: "elsewhere/b.test.mjs" }), iRow("c", "c pin")]);
  assert.equal(iRun(iEntry(before, fileMoved), before, fileMoved).code, "VSA-INVREWRITE-PRIOR-ENTRY-CHANGED");
  const addedField = registryText([iRow("a", "a pin"), iRow("b", NEW_TEXT, { caseCompletion: { schema: "x", caseIds: ["B1"], maxBytes: 1 } }), iRow("c", "c pin")]);
  assert.equal(iRun(iEntry(before, addedField), before, addedField).code, "VSA-INVREWRITE-ROW-CHANGED");
  const secondRow = registryText([iRow("a", "a pin"), iRow("b", NEW_TEXT), iRow("c", "c pin changed")]);
  assert.equal(iRun(iEntry(before, secondRow), before, secondRow).code, "VSA-INVREWRITE-ROWS");
  const twoInvariants = registryText([iRow("a", "a pin changed"), iRow("b", NEW_TEXT), iRow("c", "c pin")]);
  assert.equal(iRun(iEntry(before, twoInvariants), before, twoInvariants).code, "VSA-INVREWRITE-ROWS");
  assert.equal(iRun(iEntry(before, before), before, before).code, "VSA-INVREWRITE-ROWS", "no row changed: nothing to except");
  const otherText = registryText([iRow("a", "a pin"), iRow("b", "keep one; other middle; keep two"), iRow("c", "c pin")]);
  assert.equal(iRun(iEntry(before, otherText), before, otherText).code, "VSA-INVREWRITE-ROW-CHANGED", "new text hashing to something else");
  assert.equal(iRun({ ...good, oldInvariantSha256: "0".repeat(64) }, before, after).code, "VSA-INVREWRITE-ROW-CHANGED");
  assert.equal(iRun({ ...good, newInvariantSha256: "0".repeat(64) }, before, after).code, "VSA-INVREWRITE-ROW-CHANGED");
  assert.equal(iRun({ ...good, name: "c" }, before, after).code, "VSA-INVREWRITE-ROW-CHANGED");
  const dropped = registryText([iRow("a", "a pin"), iRow("b", NEW_TEXT)]);
  assert.equal(iRun(iEntry(before, dropped), before, dropped).code, "VSA-INVREWRITE-SHAPE", "a dropped row");
  const reordered = registryText([iRow("b", NEW_TEXT), iRow("a", "a pin"), iRow("c", "c pin")]);
  assert.equal(iRun(iEntry(before, reordered), before, reordered).code, "VSA-INVREWRITE-PRIOR-ENTRY-CHANGED", "reordered rows");
  const renamedAway = registryText([iRow("a", "a pin"), iRow("c", "c pin"), iRow("b", NEW_TEXT)]);
  assert.equal(iRun(iEntry(before, renamedAway), before, renamedAway).code, "VSA-INVREWRITE-PRIOR-ENTRY-CHANGED", "a row moved later");
  const duplicate = registryText([iRow("a", "a pin"), iRow("b", NEW_TEXT), iRow("c", "c pin"), iRow("c", "inserted twin")]);
  assert.equal(iRun(iEntry(before, duplicate), before, duplicate).code, "VSA-INVREWRITE-ENTRY");
  for (const bad of [{ signed: true }, { owner: "Someone" }, { extra: 1 }, { schema: "other" }, { commit: "b".repeat(39) },
    { reason: "Historical record recorded by the Elephant, without the other required word, long enough." },
    { reason: "An unsigned record recorded by the Elephant, without the other required word, long enough." },
    { reason: "unsigned historical" }, { name: "" }, { oldInvariantSha256: "zz" }, { newInvariantSha256: good.oldInvariantSha256 }]) {
    assert.equal(iRun({ ...good, ...bad }, before, after).code, "VSA-INVREWRITE-SHAPE", JSON.stringify(bad));
  }
  const noReason = { ...good }; delete noReason.reason;
  assert.equal(iRun(noReason, before, after).code, "VSA-INVREWRITE-SHAPE");
  assert.equal(iRun({ ...good, reason: good.reason.replace("PO decision of 2026-11-28", "") }, before, after).code, "VSA-INVREWRITE-SHAPE", "the reason names the PO decision");
});

/** Registry history with one commit that rewrites the invariant of row b in place and inserts a row. */
function invariantHistory(f, { second = false, recordSecond = null, commitRecovery = true, recordIt = true, mutateEntry = (e) => e, changeNote = false } = {}) {
  const write = (rows) => writeFileSync(join(f.root, "harness", "verify-suites.json"), registryText(rows));
  const sha = (rev) => f.git("rev-parse", rev).trim();
  const bytes = (rev) => f.git("show", rev + ":harness/verify-suites.json");
  const keep = { name: "a", file: "a.test.mjs" }; // the row the shared fixture starts with
  f.writeConfig([f.tp13]);
  write([keep, iRow("b", OLD_TEXT), iRow("c", "c pin")]);
  f.commit("introduce protected registry");
  write([keep, iRow("b", NEW_TEXT, changeNote ? { nonOverlapNote: "weakened" } : {}), iRow("x", "inserted"), iRow("c", "c pin")]);
  f.commit("rewrite the invariant of one row and insert one row");
  const rewriteCommit = sha("HEAD");
  const rewrite = mutateEntry({
    schema: INV_SCHEMA, commit: rewriteCommit, parent: sha(rewriteCommit + "^"),
    preimageSha256: sha256(bytes(rewriteCommit + "^")), postimageSha256: sha256(bytes(rewriteCommit)), name: "b",
    oldInvariantSha256: sha256(OLD_TEXT), newInvariantSha256: sha256(NEW_TEXT), owner: "Elephant", signed: false,
    reason: "Historical, unsigned exception recorded by the Elephant (PO decision of 2026-11-28): one commit rewrote one invariant, bound to this commit.",
  });
  let secondRewrite = null;
  if (second) {
    write([keep, iRow("b", NEW_TEXT), iRow("x", "inserted"), iRow("c", "c pin rewritten")]);
    f.commit("a second invariant rewrite, not recorded");
    const secondCommit = sha("HEAD");
    // The recording of the second rewrite (C72b R1: the recovery file is a list); `recordSecond` may amend it to build a wrong entry.
    secondRewrite = {
      ...rewrite, commit: secondCommit, parent: sha(secondCommit + "^"), preimageSha256: sha256(bytes(secondCommit + "^")),
      postimageSha256: sha256(bytes(secondCommit)), name: "c", oldInvariantSha256: sha256("c pin"), newInvariantSha256: sha256("c pin rewritten"),
      ...(recordSecond ?? {}),
    };
  }
  writeFileSync(join(f.root, "harness", "verify-suite-history-recovery.json"), JSON.stringify({
    schema: "pipeline.verify-suite-history-recovery.v1", entries: [entry],
    ...(recordIt ? { invariantRewrites: recordSecond ? [rewrite, secondRewrite] : [rewrite] } : {}),
  }, null, 2) + "\n");
  if (commitRecovery) f.commit("record recovery");
  return { rewrite, rewriteCommit };
}

test("full history traversal admits the one recorded invariant rewrite and nothing else", () => {
  fixture((f) => {
    invariantHistory(f);
    const result = checkVerifySuiteAppend({ rootDir: f.root });
    assert.equal(result.ok, true, JSON.stringify(result));
  });
  fixture((f) => {
    invariantHistory(f, { recordIt: false });
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED", "an unrecorded rewrite stays refused");
  });
  fixture((f) => {
    invariantHistory(f, { second: true });
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED", "a second, unrecorded rewrite stays refused");
  });
  fixture((f) => {
    invariantHistory(f, { changeNote: true });
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED", "a second changed field is not covered by the recording");
  });
});

test("the recording is a list: two recorded invariant rewrites are both admitted, a wrong or unrecorded one is refused and a broken entry admits nothing", () => {
  fixture((f) => {
    invariantHistory(f, { second: true, recordSecond: {} });
    const result = checkVerifySuiteAppend({ rootDir: f.root });
    assert.equal(result.ok, true, JSON.stringify(result));
  });
  fixture((f) => {
    invariantHistory(f, { second: true });
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED", "the second rewrite is not recorded: refused although the first one is");
  });
  for (const wrong of [{ postimageSha256: "0".repeat(64) }, { name: "b" }, { newInvariantSha256: "0".repeat(64) }, { commit: "f".repeat(40) }]) fixture((f) => {
    invariantHistory(f, { second: true, recordSecond: wrong });
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED", `a wrong second entry voids the list: ${JSON.stringify(wrong)}`);
  });
  fixture((f) => {
    invariantHistory(f, { second: true, recordSecond: { commit: "b".repeat(40) } });
    // (a distinct fabricated commit); a repeated commit is refused by shape
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED");
  });
  fixture((f) => {
    const { rewrite } = invariantHistory(f, { second: true });
    writeFileSync(join(f.root, "harness", "verify-suite-history-recovery.json"), JSON.stringify({
      schema: "pipeline.verify-suite-history-recovery.v1", entries: [entry], invariantRewrites: [rewrite, { ...rewrite }],
    }));
    f.commit("the same commit recorded twice");
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED", "one commit recorded twice voids the file");
  });
});

test("a recorded invariant rewrite is refused when an entry value is wrong or the recording is uncommitted", () => {
  fixture((f) => {
    invariantHistory(f, { commitRecovery: false });
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED");
  });
  for (const mutate of [
    (e) => ({ ...e, commit: "f".repeat(40) }),
    (e) => ({ ...e, parent: "f".repeat(40) }),
    (e) => ({ ...e, postimageSha256: "0".repeat(64) }),
    (e) => ({ ...e, preimageSha256: "0".repeat(64) }),
    (e) => ({ ...e, name: "c" }),
    (e) => ({ ...e, oldInvariantSha256: "0".repeat(64) }),
    (e) => ({ ...e, newInvariantSha256: "0".repeat(64) }),
    (e) => ({ ...e, signed: true }),
    (e) => ({ ...e, extra: 1 }),
  ]) fixture((f) => {
    invariantHistory(f, { mutateEntry: mutate });
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED", mutate.toString());
  });
});

test("a malformed invariant-rewrite list voids the recovery file (fail closed as before)", () => {
  const lists = [(item) => [], (item) => "x", (item) => [null], (item) => [item, { ...item, commit: "e".repeat(40) }],
    (item) => [item, { schema: INV_SCHEMA, commit: "0".repeat(40) }]];
  for (const make of lists) fixture((f) => {
    const { rewrite } = invariantHistory(f);
    writeFileSync(join(f.root, "harness", "verify-suite-history-recovery.json"), JSON.stringify({
      schema: "pipeline.verify-suite-history-recovery.v1", entries: [entry], invariantRewrites: make(rewrite),
    }));
    f.commit("malformed recording");
    assert.equal(checkVerifySuiteAppend({ rootDir: f.root }).code, "VSA-PRIOR-ENTRY-CHANGED");
  });
});

test("the recorded invariant rewrites are bound to their real commits and row names and the real repository passes the history check", () => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const recovery = JSON.parse(execFileSync("git", ["-C", root, "show", "HEAD:harness/verify-suite-history-recovery.json"], { encoding: "utf8" }));
  // C72b R1: the recording is a list; c763894ca (verdict-receipt-tests) joined ba1ee7a33 (module-slice-proposal-tests).
  assert.deepEqual(recovery.invariantRewrites?.map((item) => [item.commit, item.name]), [
    ["ba1ee7a33ced60a1d48772e595615a04af0c9340", "module-slice-proposal-tests"],
    ["c763894ca59de9f4841b3358982f45e30b29a9f7", "verdict-receipt-tests"],
    ["80cc5ca3412553d40d9187e8cdd09bbff0c171e8", "verdict-receipt-tests"],
  ]);
  assert.ok(recovery.invariantRewrites.every((item) => item.signed === false));
  const result = checkVerifySuiteAppend({ rootDir: root });
  assert.equal(result.ok, true, JSON.stringify(result));
});

// C76 FV-C: the PO squashed the 170 unpushed C75 commits into one commit. The one registry change that is not an insertion
// in that commit (a clause inserted in the middle of the verdict-receipt-tests invariant, next to two inserted rows) is
// recorded as ONE invariant rewrite bound to the squash commit, its single parent and both registry digests.
const SQUASH = "80cc5ca3412553d40d9187e8cdd09bbff0c171e8";
const SQUASH_PARENT = "00624914c8ea2e3fca69adc37694f661584a1835";

test("the C75 squash commit is one recorded invariant rewrite of verdict-receipt-tests, bound to its parent and both registry bytes (C76 FV-C)", () => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 1 << 26 });
  const recovery = JSON.parse(git("show", "HEAD:harness/verify-suite-history-recovery.json"));
  const entry = recovery.invariantRewrites.find((item) => item.commit === SQUASH);
  assert.ok(entry, "the squash commit has a recorded invariant rewrite");
  assert.equal(entry.parent, SQUASH_PARENT);
  assert.equal(entry.name, "verdict-receipt-tests");
  assert.equal(entry.signed, false);
  assert.equal(git("rev-list", "--parents", "-n", "1", SQUASH).trim(), `${SQUASH} ${SQUASH_PARENT}`);
  const beforeBytes = git("show", `${SQUASH_PARENT}:harness/verify-suites.json`);
  const afterBytes = git("show", `${SQUASH}:harness/verify-suites.json`);
  const verdict = check.evaluateInvariantRewrite({ entry, commit: SQUASH, parent: SQUASH_PARENT, beforeBytes, afterBytes });
  assert.equal(verdict.code, "VSA-INVREWRITE-VERIFIED", JSON.stringify(verdict));
  // Exactly this transition: other bytes or another commit do not satisfy the entry.
  assert.equal(check.evaluateInvariantRewrite({ entry, commit: SQUASH, parent: SQUASH_PARENT, beforeBytes, afterBytes: beforeBytes }).code, "VSA-INVREWRITE-AUTHORIZATION");
  assert.equal(check.evaluateInvariantRewrite({ entry, commit: SQUASH_PARENT, parent: SQUASH_PARENT, beforeBytes, afterBytes }).code, "VSA-INVREWRITE-AUTHORIZATION");
});
