// SPDX-License-Identifier: SUL-1.0
// Pure coverage of the item-queue admission step (orderAndCoverAdmittedSlice) and the disjoint-advance rule
// (candidateAdvancedDisjointly), judged by the real validator in lib/slice-queue.mjs against in-memory v2 queues.
// Deliberately no approved-course fixture: building one costs about 200 s on the Windows host and the host item
// check allows 60 s per check. prepareGovernedItemQueue itself is therefore not driven from this file.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { devNull } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { registerTestCaseCompletion } from "./test-case-completion.mjs";
import { candidateAdvancedDisjointly, itemReservationRepair, NATIVE_TERMINAL_SIBLING_RACES, nativeBoundaryRounds, orderAndCoverAdmittedSlice, retryWhileSessionAuthorityLockHeld } from "./native-goldfish-host-state.mjs";
import { ITEM_QUEUE_SCHEMA, validateSliceQueue } from "./slice-queue.mjs";
import * as deadline from "./admission-deadline.mjs";

const BASE = "a".repeat(40);
const NEXT = "b".repeat(40);
const SPEC = "specs/fixture/spec.md";
const CHECK = "src/change.test.mjs";
const sha = ch => ch.repeat(64);

/** The slice shape prepareGovernedItemQueue publishes for an admitted item: the modern v2 delivery binding. */
function itemSlice(id, criterionId, writeScope, extra = {}) {
  return { id, title: criterionId, state: "ready", dependsOn: [], writeScope: [...writeScope], readScope: [SPEC], tier: "implementor", commitMode: "host-commit", loadClass: "light",
    delivery: { itemId: id, criteria: [criterionId], baseCommit: BASE,
      criterionLocator: { schema: "pipeline.critic-criterion-locator.v1", sourcePath: SPEC, sourceSha256: sha("c"), criterionId, startByte: 100, endByte: 240, excerptSha256: sha("d") },
      checks: [{ id: `${id}-check`, path: CHECK, dependencies: [...writeScope, CHECK] }], approvalSha256: sha("e") },
    ...extra };
}
const queueOf = (...slices) => ({ schema: ITEM_QUEUE_SCHEMA, feature: "fanout-fixture", slices });
const codes = raw => validateSliceQueue(raw).errors.map(error => (error.sliceId ? `${error.code}:${error.sliceId}` : error.code)).sort();
const assertValid = raw => assert.deepEqual(codes(raw), [], JSON.stringify(validateSliceQueue(raw).errors));
const admit = (raw, slice, baseCommit) => { raw.slices.push(slice); orderAndCoverAdmittedSlice(raw, slice.id, baseCommit); return raw; };
const criticsOf = raw => raw.slices.filter(row => row.tier === "critic");
const byId = (raw, id) => raw.slices.find(row => row.id === id);
const sorted = list => [...list].sort();

// ---- git fixture for candidateAdvancedDisjointly (a tiny repository under the ignored scratch/ directory)
const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key)));
function git(root, ...args) {
  const run = spawnSync("git", ["-C", root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "-c", `core.hooksPath=${devNull}`, ...args],
    { env: gitEnv, encoding: "utf8", shell: false, timeout: 30000 });
  assert.equal(run.status, 0, `git ${args[0]} failed: ${run.stderr}`);
  return run.stdout.trim();
}
function commitFile(root, path, text) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
  git(root, "add", "--", path);
  git(root, "commit", "-q", "-m", `change ${path}`);
  return git(root, "rev-parse", "HEAD");
}
function gitFixture(run) {
  const parent = fileURLToPath(new URL("../../../scratch/native-goldfish-fanout-fixtures/", import.meta.url));
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const root = mkdtempSync(join(realpathSync(parent), "advance-"));
  try {
    git(root, "init", "-q");
    return run(root);
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); }
}

const cases = [
  { id: "NGFO01", name: "SDC-LOCK-HELD is retried within budget and rethrown with the same code afterwards", run: () => {
    let calls = 0;
    const lockHeld = () => { const e = new Error("held"); e.code = "SDC-LOCK-HELD"; throw e; };
    assert.equal(retryWhileSessionAuthorityLockHeld(() => { calls += 1; if (calls < 3) lockHeld(); return "ok"; }, { sleep: () => {} }), "ok");
    let clock = 0;
    assert.throws(() => retryWhileSessionAuthorityLockHeld(lockHeld, { sleep: ms => { clock += ms; }, now: () => clock }), error => error.code === "SDC-LOCK-HELD");
    assert.ok(clock <= 10000);
    const other = () => { const e = new Error("x"); e.code = "OTHER"; throw e; };
    assert.throws(() => retryWhileSessionAuthorityLockHeld(other, { sleep: () => {} }), error => error.code === "OTHER");
    // C19L-W250 (QG-04, extension only): a sibling commit moving HEAD between inspection and boundary entry is retried only when the caller opts in
    // (the stop's pending read), only while the boundary was not entered, and stays a refusal for every other caller.
    const bindingChanged = () => { const e = new Error("moved"); e.code = "SDC-ROOT"; e.reason = "repository-binding-changed"; throw e; };
    let moves = 0;
    assert.equal(retryWhileSessionAuthorityLockHeld(() => { moves += 1; if (moves < 3) bindingChanged(); return "rebound"; }, { sleep: () => {}, retryBindingChange: true }), "rebound");
    assert.equal(moves, 3, "each attempt re-inspects; the third binds the moved HEAD");
    assert.throws(() => retryWhileSessionAuthorityLockHeld(bindingChanged, { sleep: () => {} }), error => error.code === "SDC-ROOT" && error.reason === "repository-binding-changed", "without the opt-in a binding change is still refused at once");
    let enteredMoves = 0;
    assert.throws(() => retryWhileSessionAuthorityLockHeld((entered) => { enteredMoves += 1; entered.value = true; bindingChanged(); }, { sleep: () => {}, retryBindingChange: true }), error => error.reason === "repository-binding-changed");
    assert.equal(enteredMoves, 1, "a refusal after the boundary opened is reported, not repeated");
    let bindingClock = 0;
    assert.throws(() => retryWhileSessionAuthorityLockHeld(bindingChanged, { sleep: ms => { bindingClock += ms; }, now: () => bindingClock, retryBindingChange: true }), error => error.reason === "repository-binding-changed");
    assert.ok(bindingClock <= 10000, "the opt-in retry stays inside the budget");
    const otherRoot = () => { const e = new Error("root"); e.code = "SDC-ROOT"; e.reason = "repository-root-changed"; throw e; };
    assert.throws(() => retryWhileSessionAuthorityLockHeld(otherRoot, { sleep: () => {}, retryBindingChange: true }), error => error.reason === "repository-root-changed", "only the binding change is retried, no other SDC-ROOT reason");
    // C21 (QG-04, extension only): a sibling replacing the registry surfaces as WIN-AUTH-CAS / WIN-AUTH-OPEN before the boundary; a few retries, never more, never after entry.
    for (const reason of ["WIN-AUTH-CAS", "WIN-AUTH-OPEN"]) {
      const windowsRefusal = () => { const e = new Error(reason); e.code = "SDC-AUTHORITY-UNAVAILABLE"; e.reason = reason; throw e; };
      let replaced = 0;
      assert.equal(retryWhileSessionAuthorityLockHeld(() => { replaced += 1; if (replaced < 3) windowsRefusal(); return "bound"; }, { sleep: () => {} }), "bound");
      let lasting = 0;
      assert.throws(() => retryWhileSessionAuthorityLockHeld(() => { lasting += 1; windowsRefusal(); }, { sleep: () => {} }), error => error.reason === reason);
      assert.equal(lasting, 5, "a lasting cause surfaces after the bounded retries");
      let afterEntry = 0;
      assert.throws(() => retryWhileSessionAuthorityLockHeld((entered) => { afterEntry += 1; entered.value = true; windowsRefusal(); }, { sleep: () => {} }), error => error.reason === reason);
      assert.equal(afterEntry, 1, "a refusal after the boundary opened is reported, not repeated");
    }
    const otherWindows = () => { const e = new Error("dacl"); e.code = "SDC-AUTHORITY-UNAVAILABLE"; e.reason = "WIN-AUTH-DACL"; throw e; };
    let dacl = 0;
    assert.throws(() => retryWhileSessionAuthorityLockHeld(() => { dacl += 1; otherWindows(); }, { sleep: () => {} }), error => error.reason === "WIN-AUTH-DACL");
    assert.equal(dacl, 1, "no other Windows authority refusal is retried");
    // C19L-W251 (QG-04, extension only): the terminal write boundary is repeated on a fresh boundary while a sibling race refuses it, with a refresh
    // between rounds, bounded; any other refusal and the last race are raised unchanged.
    const race = (reason) => () => { const e = new Error(reason); e.code = reason === "reference-preimage-changed" ? "SDC-AUTHORITY-CAS" : "SDC-AUTHORITY-UNAVAILABLE"; e.reason = reason; throw e; };
    for (const reason of NATIVE_TERMINAL_SIBLING_RACES) {
      let rounds = 0, refreshes = 0;
      assert.equal(nativeBoundaryRounds(() => { rounds += 1; if (rounds < 3) race(reason)(); return "released"; }, () => { refreshes += 1; }, { pause: () => {} }), "released", reason);
      assert.equal(rounds, 3, reason);
      assert.equal(refreshes, 2, `${reason}: the view is re-read between rounds`);
    }
    let bounded = 0;
    assert.throws(() => nativeBoundaryRounds(() => { bounded += 1; race("domain-membership-race")(); }, () => {}, { pause: () => {}, limit: 4 }), error => error.reason === "domain-membership-race");
    assert.equal(bounded, 4, "the rounds are bounded");
    let foreign = 0;
    assert.throws(() => nativeBoundaryRounds(() => { foreign += 1; race("native-authority-recovery-required")(); }, () => {}, { pause: () => {} }), error => error.reason === "native-authority-recovery-required");
    assert.equal(foreign, 1, "a refusal that is not a sibling race is raised at once");
    // C20 w252 (G20-4): with a budget, a sibling race is retried past the count bound while the budget lasts, the pause is capped at one
    // second, and the last race is raised once the next pause would overrun the budget. A foreign refusal is still raised at once.
    clock = 0;
    let budgeted = 0;
    const pauses = [];
    const fakePause = (ms) => { pauses.push(ms); clock += ms; };
    assert.equal(nativeBoundaryRounds(() => { budgeted += 1; if (budgeted < 12) race("domain-membership-race")(); return "released"; }, () => {},
      { limit: 4, budgetMs: 60_000, now: () => clock, pause: fakePause }), "released", "a long sibling race inside the budget is ridden out");
    assert.equal(budgeted, 12);
    assert.equal(Math.max(...pauses), 1000, "the pause is capped at one second");
    clock = 0; pauses.length = 0;
    let exhausted = 0;
    assert.throws(() => nativeBoundaryRounds(() => { exhausted += 1; race("native-authority-member-drift")(); }, () => {},
      { limit: 2, budgetMs: 3000, now: () => clock, pause: fakePause }), error => error.reason === "native-authority-member-drift");
    assert.ok(clock <= 3000, `the pauses never overrun the budget (${clock} ms)`);
    assert.ok(exhausted > 2, "the budget, not the count, ended the rounds");
    let foreignBudgeted = 0;
    assert.throws(() => nativeBoundaryRounds(() => { foreignBudgeted += 1; race("native-authority-recovery-required")(); }, () => {},
      { budgetMs: 60_000, now: () => 0, pause: () => {} }), error => error.reason === "native-authority-recovery-required");
    assert.equal(foreignBudgeted, 1, "a budget never retries a refusal that is not a sibling race");
  } },
  { id: "NGFO02", name: "overlapping admitted slice is ordered after the live overlap instead of refused", run: () => {
    const raw = queueOf(itemSlice("ITEM-A", "AC-1", ["src/change.mjs"]), itemSlice("ITEM-OLD", "AC-9", ["src/change.mjs"], { state: "cancelled", holdReason: "superseded" }));
    raw.slices.push(itemSlice("ITEM-B", "AC-2", ["src/change.mjs"]));
    assert.deepEqual(codes(raw), ["SQ-OVERLAP"], "an un-ordered overlap is what the admission step has to repair");
    orderAndCoverAdmittedSlice(raw, "ITEM-B", BASE);
    assert.deepEqual(byId(raw, "ITEM-B").dependsOn, ["ITEM-A"], "ordered after the live overlap only; the cancelled overlap is ignored");
    assert.deepEqual(byId(raw, "ITEM-A").dependsOn, [], "only the slice being admitted is edited");
    assert.equal(criticsOf(raw).length, 0, "a non-critical scope needs no critic");
    assertValid(raw);
    // An overlap that already runs before the admitted slice must not be turned into a cycle.
    const cyclic = queueOf(itemSlice("ITEM-A", "AC-1", ["src/change.mjs"], { dependsOn: ["ITEM-B"] }), itemSlice("ITEM-B", "AC-2", ["src/change.mjs"]));
    orderAndCoverAdmittedSlice(cyclic, "ITEM-B", BASE);
    assert.deepEqual(byId(cyclic, "ITEM-B").dependsOn, []);
    assertValid(cyclic);
  } },
  { id: "NGFO03", name: "critical-path slice gets one shared critic slice that later critical slices join", run: () => {
    const raw = queueOf();
    admit(raw, itemSlice("ITEM-G1", "AC-1", ["hooks/guard-one.mjs"]), BASE);
    assertValid(raw);
    admit(raw, itemSlice("ITEM-G2", "AC-2", ["hooks/guard-two.mjs"]), BASE);
    assertValid(raw);
    const critics = criticsOf(raw);
    assert.equal(critics.length, 1);
    assert.equal(critics[0].id, "BATCH-CRITIC");
    assert.ok(critics[0].tierReason);
    assert.deepEqual(sorted(critics[0].dependsOn), ["ITEM-G1", "ITEM-G2"]);
  } },
  { id: "NGFO04", name: "a lib/guard slice yields a validator-clean queue whose shared critic carries a valid delivery", run: () => {
    const raw = queueOf(itemSlice("ALF-C-OTHER", "AC-7", ["docs/elsewhere.md"]), itemSlice("ALF-C-HK-01", "AC-224", ["plugins/pipeline-core/lib/guard/command-catalogue.mjs"]));
    assert.deepEqual(codes(raw), ["SQ-TIER:ALF-C-HK-01"], "a critical-path slice without a critic is the starting point");
    orderAndCoverAdmittedSlice(raw, "ALF-C-HK-01", BASE);
    assertValid(raw);
    const [critic, ...extra] = criticsOf(raw);
    assert.equal(extra.length, 0);
    assert.equal(critic.id, "BATCH-CRITIC");
    assert.deepEqual(critic.dependsOn, ["ALF-C-HK-01"]);
    assert.deepEqual(critic.delivery, { itemId: "BATCH-CRITIC", baseCommit: BASE, criteria: ["AC-224"] });
    assert.equal(critic.state, "ready");
    assert.equal(critic.commitMode, "diff-only");
    assert.deepEqual(critic.writeScope, []);
    assert.equal(byId(raw, "ALF-C-OTHER").dependsOn.length, 0, "an unrelated slice is untouched");
    // The pre-fix function built exactly this critic minus its delivery; the validator then refuses the whole
    // queue, so this case would be RED without the fix.
    const preFix = structuredClone(raw);
    delete byId(preFix, "BATCH-CRITIC").delivery;
    assert.deepEqual(codes(preFix), ["SQ-DELIVERY:BATCH-CRITIC"]);
  } },
  { id: "NGFO05", name: "a second critical slice extends the same critic: union of criteria, first base commit kept, still valid", run: () => {
    const raw = queueOf();
    admit(raw, itemSlice("G1", "AC-224", ["plugins/pipeline-core/lib/guard/one.mjs"]), BASE);
    admit(raw, itemSlice("G2", "AC-225", ["hooks/guard-two.mjs"]), NEXT);
    assertValid(raw);
    assert.equal(criticsOf(raw).length, 1);
    const critic = byId(raw, "BATCH-CRITIC");
    assert.deepEqual(sorted(critic.dependsOn), ["G1", "G2"]);
    assert.deepEqual(critic.delivery, { itemId: "BATCH-CRITIC", baseCommit: BASE, criteria: ["AC-224", "AC-225"] }, "criteria extended; the critic keeps its original base commit");
    // The same criterion arriving again must not duplicate (the validator demands unique ids).
    admit(raw, itemSlice("G3", "AC-224", ["plugins/pipeline-core/lib/guard/three.mjs"]), NEXT);
    assertValid(raw);
    assert.deepEqual(byId(raw, "BATCH-CRITIC").delivery.criteria, ["AC-224", "AC-225"]);
    assert.deepEqual(sorted(byId(raw, "BATCH-CRITIC").dependsOn), ["G1", "G2", "G3"]);
    // The validator bounds a delivery to 64 criteria; a wider batch must still validate.
    const wide = queueOf(...Array.from({ length: 65 }, (_, index) => itemSlice(`W${index + 1}`, `AC-${index + 1}`, [`plugins/pipeline-core/lib/guard/wide-${index + 1}.mjs`])));
    orderAndCoverAdmittedSlice(wide, "W65", BASE);
    assert.ok(byId(wide, "BATCH-CRITIC").delivery.criteria.length <= 64);
    assert.equal(byId(wide, "BATCH-CRITIC").dependsOn.length, 65);
    assertValid(wide);
  } },
  { id: "NGFO06", name: "an already-present critic is extended in its own shape instead of being replaced", run: () => {
    const critic = (id, extra = {}) => ({ id, title: "Shared batch Critic review", state: "ready", dependsOn: [], writeScope: [], tier: "critic", tierReason: "batch review", commitMode: "diff-only", loadClass: "light", ...extra });
    // (i) a critic persisted without any delivery gains the basic binding to the admitting candidate
    const bare = queueOf(itemSlice("G1", "AC-224", ["hooks/guard-one.mjs"]), critic("BATCH-CRITIC", { dependsOn: ["G1"] }));
    admit(bare, itemSlice("G2", "AC-225", ["hooks/guard-two.mjs"]), NEXT);
    assertValid(bare);
    assert.deepEqual(byId(bare, "BATCH-CRITIC").delivery, { itemId: "BATCH-CRITIC", baseCommit: NEXT, criteria: ["AC-224", "AC-225"] });
    // (ii) a differently named critic is the one extended; no second critic appears
    const named = queueOf(itemSlice("G1", "AC-224", ["hooks/guard-one.mjs"]),
      critic("REVIEW-9", { dependsOn: ["G1"], delivery: { itemId: "REVIEW-9", baseCommit: BASE, criteria: ["AC-224"] } }));
    admit(named, itemSlice("G2", "AC-225", ["hooks/guard-two.mjs"]), NEXT);
    assertValid(named);
    assert.deepEqual(criticsOf(named).map(row => row.id), ["REVIEW-9"]);
    assert.deepEqual(sorted(byId(named, "REVIEW-9").dependsOn), ["G1", "G2"]);
    assert.deepEqual(byId(named, "REVIEW-9").delivery, { itemId: "REVIEW-9", baseCommit: BASE, criteria: ["AC-224", "AC-225"] });
    // (iii) a legacy-unbound critic keeps its delivery byte for byte; only the ordering edge is added
    const legacyDelivery = { status: "unbound-legacy", itemId: "BATCH-CRITIC", legacyQueueSha256: sha("f") };
    const legacy = queueOf(critic("BATCH-CRITIC", { state: "deferred", holdReason: "Original item binding is required.", delivery: structuredClone(legacyDelivery) }));
    admit(legacy, itemSlice("G1", "AC-224", ["hooks/guard-one.mjs"]), NEXT);
    assertValid(legacy);
    assert.deepEqual(byId(legacy, "BATCH-CRITIC").delivery, legacyDelivery);
    assert.deepEqual(byId(legacy, "BATCH-CRITIC").dependsOn, ["G1"]);
  } },
  { id: "NGFO07", name: "a non-critical slice creates no critic and edits no other slice", run: () => {
    const raw = queueOf(itemSlice("OLD-GUARD", "AC-3", ["hooks/guard-old.mjs"], { state: "cancelled", holdReason: "superseded" }), itemSlice("ITEM-A", "AC-1", ["docs/a.md"]));
    const before = structuredClone(raw.slices);
    admit(raw, itemSlice("ITEM-N", "AC-4", ["plugins/pipeline-core/lib/native-goldfish-host-state.mjs"]), BASE);
    assert.equal(criticsOf(raw).length, 0, "a cancelled critical slice does not count, and the admitted scope is not critical");
    assert.equal(raw.slices.length, before.length + 1);
    assert.deepEqual(raw.slices.slice(0, before.length), before);
    assert.deepEqual(byId(raw, "ITEM-N").dependsOn, []);
    assertValid(raw);
  } },
  { id: "NGFO08", name: "a checkout that advanced only through disjoint commits still admits; an overlapping or unrelated advance refuses", run: () => gitFixture(root => {
    const scope = ["src/change.mjs", CHECK];
    const base = commitFile(root, "src/change.mjs", "v0\n");
    git(root, "commit", "-q", "--allow-empty", "-m", "empty advance");
    const empty = git(root, "rev-parse", "HEAD");
    const disjoint = commitFile(root, "docs/unrelated.md", "elsewhere\n");
    const admits = (from, to, paths = scope) => candidateAdvancedDisjointly(root, { commit: from }, { candidate: { commit: to } }, paths);
    assert.equal(admits(base, empty), true, "an empty intervening commit touches nothing");
    assert.equal(admits(base, disjoint), true, "a disjoint intervening commit admits");
    const overlapping = commitFile(root, "src/change.mjs", "v1\n");
    assert.equal(admits(base, overlapping), false, "an overlapping intervening commit refuses");
    assert.equal(admits(disjoint, overlapping), false, "only the commits after the candidate count, and this one overlaps");
    assert.equal(admits(base, overlapping, ["src/"]), false, "a directory scope covers the changed file");
    assert.equal(admits(base, disjoint, ["lib/other.mjs"]), true, "the same history admits for a different, disjoint scope");
    assert.equal(admits(overlapping, base), false, "a candidate that is not an ancestor of the checkout refuses");
    assert.equal(admits("f".repeat(40), overlapping), false, "an unknown commit refuses");
    assert.equal(admits("HEAD", overlapping), false, "a non-hash candidate refuses");
    assert.equal(candidateAdvancedDisjointly(root, { commit: base }, {}, scope), false, "a repository without a candidate refuses");
  }) },
  // C66 WP-5 (F4b): a recorded terminal outcome frees nothing; the repair says what does (integration or cancellation) and keeps the cancel command and the trailer.
  { id: "NGFO09", name: "C66 F4b: the reservation repair says a terminal outcome does not release the slice, only its integration or cancellation does", run: () => {
    const repair = itemReservationRepair("S-1");
    assert.match(repair, /recorded terminal outcome[^.]*does not release/u);
    assert.match(repair, /integrated[^.]*"Dispatch: S-1 \(goldfish\)"[^.]*"Commit-Act: orchestrator"[^.]*or cancelled/u);
    assert.match(repair, /slice-queue\.mjs cancel S-1 --started --reason/u);
    assert.equal(/commit releases it/u.test(repair), false, "the host commit alone is no release");
    assert.match(itemReservationRepair(null), /report it to the PO/u);
  } },
  // C66 WP-5 (S5 change B): the literal RED evidence file(s) of an in-flight sibling are foreign paths of this slice, those of a released sibling are not.
  // Pinned at the source because the registry fixture of the plan costs minutes; the literal derivation itself is covered in agy-host-commit-admission.test.mjs.
  { id: "NGFO10", name: "C66 WP-5: only a sibling that is not released keeps its declared RED evidence paths foreign", run: () => {
    const source = readFileSync(fileURLToPath(new URL("./native-goldfish-host-state-part-2.mjs", import.meta.url)), "utf8");
    const branch = /if\(member\.phase!=='released'\)\{([\s\S]*?)inFlightSiblings\.push/u.exec(source)?.[1] ?? "";
    assert.match(branch, /for\(const path of declaredRedEvidencePaths\(pending\.binding\)\)foreignPaths\.add\(path\);/u);
    assert.equal((source.match(/declaredRedEvidencePaths\(/gu) ?? []).length, 1, "used nowhere outside the not-released branch");
  } },
  // C72b F1 (AC-264): the terminal check of a sibling whose host commit carried its declared RED evidence file. Pinned at the source for the same reason as NGFO10 (the registry fixture costs minutes);
  // the behaviour is driven end to end by NGHS17B / NGHS17C in native-goldfish-host-state.test.mjs and the predicate itself by AHC37 in agy-host-commit-admission.test.mjs.
  { id: "NGFO11", name: "C72b F1: the sibling observation check admits its write scope and declared RED evidence only, and the refusal names the sibling and the offending paths", run: () => {
    const source = readFileSync(fileURLToPath(new URL("./native-goldfish-host-state-part-2.mjs", import.meta.url)), "utf8");
    const check = /const terminal=read\.entries\.find\(([\s\S]*?)foreignCommits\.push/u.exec(source)?.[1] ?? "";
    assert.match(check, /undeclaredObservedPaths\(pending\.binding,observed\.value\.changedPaths\)/u, "the observed paths are judged by the shared predicate");
    assert.doesNotMatch(check, /changedPaths\.every\(/u, "no bare comparison with the write scope remains");
    assert.match(check, /if\(undeclared\.length\)throw foreignObservationFault\(pending\.binding\.dispatchId,undeclared,/u, "any undeclared path refuses");
    assert.match(check, /if\(!observed\)throw foreignObservationFault\(/u, "a missing observation still refuses");
    const fault = /function foreignObservationFault\(([\s\S]*?)\n\}/u.exec(source)?.[1] ?? "";
    assert.match(fault, /nativeManagedFault\('native-concurrent-foreign-observation'\)/u, "the reason slug callers match on is unchanged");
    assert.match(fault, /siblingDispatchId:siblingId,offendingPaths:shown/u, "the sibling and the paths are typed on the error");
    assert.match(fault, /message:`native-concurrent-foreign-observation sibling \$\{siblingId\} \$\{what\}`/u, "the message names the sibling and the path(s)");
    assert.match(fault, /repair:`/u, "the refusal carries its own repair instead of the registry-wide inspect");
  } },
  // C75 AH (AC-264, Claude 070_15 V7): five parallel launches on Windows retried WIN-AUTH-OPEN / WIN-AUTH-CAS in lockstep (25 to 200 ms, no jitter), a window shorter than one
  // PowerShell start. The wait is wider and jittered per refusal, bounded by the budget, and the final refusal carries how many retries it spent.
  { id: "NGFO12", name: "C75 AH: a WIN-AUTH-CAS / WIN-AUTH-OPEN race waits with widened, jittered backoff, stays inside the budget and the final refusal carries the retry count", run: () => {
    for (const reason of ["WIN-AUTH-CAS", "WIN-AUTH-OPEN"]) {
      const refusal = () => { const e = new Error(reason); e.code = "SDC-AUTHORITY-UNAVAILABLE"; e.reason = reason; throw e; };
      const waits = random => { const slept = []; assert.throws(() => retryWhileSessionAuthorityLockHeld(refusal, { sleep: ms => slept.push(ms), random }), error => error.reason === reason && error.windowsRetries === 4, `${reason} carries the retry count`); return slept; };
      const low = waits(() => 0), high = waits(() => 0.999);
      assert.equal(low.length, 4, "the retry count is unchanged");
      assert.equal(high.length, 4);
      low.forEach((ms, i) => { assert.ok(ms >= 50 * 2 ** i, `${reason} wait ${i} (${ms}) starts above half of the widened base`); assert.ok(high[i] > ms, `${reason} wait ${i} depends on the jitter`); });
      assert.ok(high.reduce((a, b) => a + b, 0) <= 10000, "the total stays inside the default budget");
      assert.ok(low[3] >= 400, "the last wait is wider than the old 200 ms ceiling");
      let clock = 0;
      assert.throws(() => retryWhileSessionAuthorityLockHeld(refusal, { budgetMs: 300, sleep: ms => { clock += ms; }, now: () => clock, random: () => 0.999 }), error => error.reason === reason);
      assert.ok(clock <= 300, "a wait that would pass the budget is never taken");
    }
  } },
  { id: "NGFO13", name: "C75 AH: the admission deadline counts its checks by class, reports the remaining time, and the slow refusal names the exact heal route", run: () => {
    try {
      deadline.clearAdmissionDeadline();
      assert.equal(deadline.admissionDeadlineRemainingMs(1000), Infinity, "no deadline means no bound to report");
      deadline.setAdmissionDeadline({ startMs: 1000, budgetMs: 10000 });
      assert.equal(deadline.admissionDeadlineRemainingMs(2000), 4000, "start + budget - margin - now");
      deadline.assertAdmissionDeadline(2000);
      deadline.assertAdmissionDeadline(2000, "registry-read");
      deadline.assertAdmissionDeadline(2000, "native-observation");
      assert.throws(() => deadline.assertAdmissionDeadline(10000, "native-observation"), error => {
        assert.equal(error.code, "GUARD-DISPATCH-SLOW");
        assert.match(error.reason, /after 9\.0s \(4 checks: registry-read 2, native-observation 2\)/u, "the check classes are named");
        assert.match(error.reason, /^GUARD-DISPATCH-SLOW: the admission was still reading the session-authority registry after/u, "the pinned phrase is kept");
        assert.match(error.repair, /session-authority-repair\.mjs inspect --root <root>/u);
        assert.match(error.repair, /routine-repair\.mjs run heal --root <root> --reason "<why>" --no-goldfish-running/u, "the exact heal command");
        assert.match(error.repair, /while a Goldfish still runs/u, "the heal precondition is stated");
        return true;
      });
    } finally { deadline.clearAdmissionDeadline(); }
  } },
];

const fd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openSync(devNull, "w") : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({ cases, fd, maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536") });
