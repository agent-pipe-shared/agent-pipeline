// SPDX-License-Identifier: SUL-1.0
// C74 W7b CX9 (AC-264 is the closest existing accepted criterion; PRD and Spec unchanged): the close drops a named open check that says nothing but "the Verify is still pending" because its own candidate Verify has passed.
// The audit said the drop recognised only one wording shape. The producer wordings were enumerated from their sources, one case per shape (the source is named on each); every one of them is already dropped, and no other wording
// was found, so the expression is unchanged: a line a human signs is never dropped on a guessed spelling. A mixed check and every manual check stays.
import assert from "node:assert/strict";
import { test } from "node:test";

import { openChecksOf, refreshOpenChecks, STANDING_OPEN_CHECK } from "./close-acceptance-record.mjs";

// [wording, where a producer emits it]
const PRODUCER_WORDINGS = [
  ["Full Verify pending", "Codex greenfield report 2026-11-30 (CX9): the check an agent named with --open-check"],
  ["final verify: not yet run", "C73 G3 notes (item 1)"],
  ["pending: verify", "C73 G3 notes (item 1)"],
  ["verify: pending", "templates/prompts/goldfish-task.md: the category wording an agent reports an open Verify with"],
  ["the Verify is still pending", "lib/close-acceptance-record.mjs doc comment (the shape the drop was written for)"],
];
const KEPT = [
  "Full Verify pending and a real-device check", "real device check", "the PO has not run the product on a phone", "Verify the login flow by hand", "Full Verify passed",
  "Awaiting the PO's reply", "Verify pending on the staging server", "browser verification pending", "not yet run on Safari",
];

test("C74 W7b CX9: every producer wording of a bare 'the Verify is pending' check is dropped, whole checks only", () => {
  for (const [check, source] of PRODUCER_WORDINGS) {
    for (const spelled of [check, check.toUpperCase(), `${check}.`, `  ${check}  `]) {
      const refreshed = refreshOpenChecks([spelled, "real device check"]);
      assert.deepEqual(refreshed, { checks: ["real device check"], dropped: [spelled] }, `${spelled} (${source})`);
    }
  }
});

test("C74 W7b CX9: a check that says anything else, or is another kind of check, stays; nothing is ever dropped by similarity", () => {
  for (const check of KEPT) assert.deepEqual(refreshOpenChecks([check]), { checks: [check], dropped: [] }, check);
  assert.deepEqual(refreshOpenChecks(null), { checks: null, dropped: [] });
  assert.deepEqual(refreshOpenChecks([]), { checks: [], dropped: [] });
});

// C75 Y (AC-264 is the closest existing accepted criterion; PO tile 2026-12-03): a user-documentation change of a browser product opens the same named browser/device item.
test("C75 Y: the user-documentation classifier names README files and docs/ except ADRs; the browser-product rule needs a changed user document AND a browser Spec in the project", async () => {
  const record = await import("./close-acceptance-record.mjs");
  assert.equal(typeof record.isUserDocumentationPath, "function");
  assert.equal(typeof record.closeBrowserBasis, "function");
  assert.deepEqual(record.openChecksOf([], { browserProduct: true, browserCapabilityState: "ready", browserEvidenceUnproven: true }).length, 2, "a documentation basis names the item whatever the capability");
  assert.deepEqual(record.openChecksOf([], { browserProduct: true, browserCapabilityState: "ready" }), [STANDING_OPEN_CHECK], "the Spec basis keeps its ready exemption");
  for (const path of ["README.md", "README", "README.txt", "readme.md", "docs/usage.md", "docs/guide/start.md", "docs/img/tablet.png", "apps/web/README.md"]) assert.equal(record.isUserDocumentationPath(path), true, path);
  for (const path of ["src/app.js", "docs/adr/0001-x.md", "docs/adr/sub/y.md", "specs/f/spec.md", "READMEX.md", "docs", "backlog/items/a.md", "", null, 7]) assert.equal(record.isUserDocumentationPath(path), false, String(path));
  const BROWSER = "| AC-1 | works | browser-e2e |\n", SMOKE = "Verify with command:browser-smoke\n", PLAIN = "| AC-1 | works | unit test |\n";
  const ask = ({ own = PLAIN, others = {}, paths = ["README.md"], list } = {}) => record.closeBrowserBasis({
    featureId: "own-feature", readSpec: (id) => (id === "own-feature" ? own : others[id] ?? PLAIN), listFeatures: () => list ?? ["own-feature", ...Object.keys(others)], changedPaths: () => paths,
  });
  assert.equal(ask({ own: BROWSER, paths: [] }), "spec", "the own Spec alone decides as before, whatever changed");
  assert.equal(ask({ own: SMOKE, paths: ["src/a.js"] }), "spec");
  assert.equal(ask({ others: { earlier: BROWSER } }), "documentation", "an earlier Spec of the project plus a user document");
  assert.equal(ask({ others: { earlier: SMOKE }, paths: ["docs/usage.md"] }), "documentation");
  assert.equal(ask({ others: { earlier: BROWSER }, paths: ["src/a.js", "docs/adr/0002-y.md"] }), null, "no user document changed");
  assert.equal(ask({ others: { earlier: PLAIN } }), null, "no browser Spec anywhere");
  assert.equal(ask({ others: { earlier: BROWSER }, paths: null }), null);
  assert.equal(record.closeBrowserBasis({ featureId: "own-feature", readSpec: () => { throw new Error("x"); }, listFeatures: () => ["a"], changedPaths: () => ["README.md"] }), null, "an unreadable Spec is no item");
  assert.equal(record.closeBrowserBasis({ featureId: "own-feature", readSpec: () => BROWSER, listFeatures: () => { throw new Error("x"); }, changedPaths: () => ["README.md"] }), "spec", "the own Spec needs no listing");
  assert.equal(record.closeBrowserBasis({ featureId: "own-feature", readSpec: (id) => (id === "own-feature" ? PLAIN : BROWSER), listFeatures: () => { throw new Error("x"); }, changedPaths: () => ["README.md"] }), null, "an unreadable listing is no item");
});

// C75 L2 R-16 (AC-264 is the closest existing accepted criterion): a browser product without the browser capability never passes its device/browser check silently.
test("C75 L2 R-16: a browser product whose browser capability is not ready carries a named open check with an owner; a ready one and a non-browser product do not", () => {
  assert.deepEqual(openChecksOf(["a"]), ["a", STANDING_OPEN_CHECK], "no option: the list is exactly as before");
  const missing = openChecksOf(["a"], { browserProduct: true, browserCapabilityState: "unavailable", owner: "the PO" });
  assert.equal(missing.length, 3);
  assert.match(missing[1], /browser\/device check/u);
  assert.match(missing[1], /unavailable/u);
  assert.match(missing[1], /owner: the PO/u);
  assert.equal(missing[2], STANDING_OPEN_CHECK);
  assert.match(openChecksOf([], { browserProduct: true })[0], /unobserved.*owner: the product owner/u, "an unobserved capability is named, with the default owner");
  assert.deepEqual(openChecksOf([], { browserProduct: true, browserCapabilityState: "ready" }), [STANDING_OPEN_CHECK]);
  assert.deepEqual(openChecksOf([], { browserProduct: false, browserCapabilityState: "unavailable" }), [STANDING_OPEN_CHECK]);
});

// C75 AB (Claude 070_15 V2; PO tile 2026-12-03; AC-264 is the closest existing accepted criterion, PRD and Spec unchanged): the acceptance decides the findings the agent only proposed.
const FINDING_ROWS = [{ findingId: "sf-0123456789abcdef", rule: "pipeline-default-dom-sink", path: "src/a.js", reason: "bound parameters", decidedBy: "agent-proposal" }];
test("C75 AB: the acceptance question lists each proposed security finding (id, rule, file, reason) and says the answer decides it; without one it is unchanged", async () => {
  const { acceptanceQuestion, ACCEPTANCE_YES_FORMS } = await import("./close-acceptance-record.mjs");
  const base = { featureId: "feature-abc", candidate: "a".repeat(40), openChecks: [STANDING_OPEN_CHECK] };
  const plain = acceptanceQuestion(base);
  assert.equal(acceptanceQuestion({ ...base, proposedFindings: [] }), plain, "no proposed finding: the text of before");
  const en = acceptanceQuestion({ ...base, proposedFindings: FINDING_ROWS });
  assert.match(en, /sf-0123456789abcdef \(pipeline-default-dom-sink in src\/a\.js\): bound parameters/u);
  assert.match(en, /proposed by the agent.*your answer decides/u);
  const de = acceptanceQuestion({ ...base, form: ACCEPTANCE_YES_FORMS.de, proposedFindings: FINDING_ROWS });
  assert.match(de, /sf-0123456789abcdef \(pipeline-default-dom-sink in src\/a\.js\): bound parameters/u);
  assert.match(de, /vom Agenten vorgeschlagen.*Ihre Antwort entscheidet/u);
});

test("C75 AB: the signing cards say that signing decides the dismissed security findings listed as open checks, and say nothing of it without one", async () => {
  const { createFeatureAcceptanceRequest, describeFeatureAcceptanceRequest } = await import("./close-acceptance-record.mjs");
  const dismissal = "dismissed security finding sf-0123456789abcdef (accepted-with-reason): bound parameters";
  const request = (openChecks) => createFeatureAcceptanceRequest({ featureId: "feature-abc", candidate: { commit: "a".repeat(40), tree: "b".repeat(40) }, criticCourseKey: null, openChecks });
  const withFinding = request([dismissal, STANDING_OPEN_CHECK]); const without = request([STANDING_OPEN_CHECK]);
  const card = describeFeatureAcceptanceRequest(withFinding, withFinding.intentSha256).lines;
  assert.ok(card.some((line) => /signing decides the dismissed security findings listed above/u.test(line) && /agent only proposed/u.test(line)), card.join("\n"));
  assert.equal(describeFeatureAcceptanceRequest(without, without.intentSha256).lines.some((line) => /dismissed security findings/u.test(line)), false);
});

test("C75 AB: the decision digest of an acceptance is its proof digest for a signature and a digest of candidate and literal answer for an attribution record", async () => {
  const { acceptanceDecisionDigest } = await import("./close-acceptance-record.mjs");
  const proofSha256 = "c".repeat(64);
  assert.equal(acceptanceDecisionDigest({ basis: "signature", authority: { proofSha256 }, candidate: "a".repeat(40), answer: "x" }), proofSha256);
  const chat = acceptanceDecisionDigest({ basis: "attribution", candidate: "a".repeat(40), answer: "yes" });
  assert.match(chat, /^[a-f0-9]{64}$/u);
  assert.notEqual(chat, acceptanceDecisionDigest({ basis: "attribution", candidate: "a".repeat(40), answer: "yes, accepted" }));
  assert.equal(acceptanceDecisionDigest({ basis: "signature", authority: null, candidate: "a".repeat(40), answer: "x" }), null);
});

// C77-W2 GF16-21 (ADR-0128 Decision 8; AC-264): acceptance record explicitly separates verifiedScope from info-only acceptedOpenChecks.
test("C77-W2 GF16-21: structured acceptance record separates verifiedScope from acceptedOpenChecks (informational-only, never release-blocking) and renders distinct sections in acceptance.md", async () => {
  const { mkdtempSync, readFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const mod = await import("./close-acceptance-record.mjs");
  const readMod = await import("./close-acceptance-record-read.mjs");
  assert.equal(typeof mod.normalizeAcceptedOpenChecks, "function");
  assert.equal(typeof mod.isReleaseBlockingOpenCheck, "function");

  const openChecksInput = [
    { id: "CHK-ANDROID", description: "Manual flight-mode check on Android device", owner: "qa-lead", targetDate: "2026-12-15" },
    { id: "CHK-SAFARI", description: "Safari tablet viewport verification", owner: "po", targetDate: "2026-12-20" },
  ];
  const normalized = mod.normalizeAcceptedOpenChecks(openChecksInput);
  assert.equal(normalized.length, 2);
  for (const entry of normalized) {
    assert.equal(entry.informationalOnly, true);
    assert.equal(entry.releaseBlocking, false);
    assert.equal(mod.isReleaseBlockingOpenCheck(entry), false, "accepted open checks are informational-only and never release-blocking");
  }

  const verifiedScope = [
    { id: "verify:unit", description: "Automated unit suite passed (42/42)" },
    { id: "verify:security", description: "Security scan passed with 0 blocking findings" },
  ];
  const candidate = "a".repeat(40);
  const rendered = mod.renderAcceptanceSection({
    candidate,
    answer: "yes, I accept",
    openChecks: [STANDING_OPEN_CHECK],
    verifiedScope,
    acceptedOpenChecks: openChecksInput,
  });

  assert.match(rendered, /^## Verified scope$/mu);
  assert.match(rendered, /^## Accepted open checks \(informational\)$/mu);
  assert.ok(rendered.indexOf("## Verified scope") < rendered.indexOf("## Accepted open checks (informational)"));
  assert.match(rendered, /verify:unit/u);
  assert.match(rendered, /CHK-ANDROID/u);
  assert.match(rendered, /qa-lead/u);
  assert.match(rendered, /2026-12-15/u);
  assert.match(rendered, /informational-only|never a release-blocking condition/iu);
  assert.equal(readMod.isCloseWrittenAcceptanceSection(rendered), true, "close-written check recognizes structured acceptance sections");

  const parsed = mod.parseAcceptanceRecord(rendered);
  assert.equal(parsed.candidate, candidate);
  assert.equal(parsed.answer, "yes, I accept");
  assert.deepEqual(parsed.openChecks, [STANDING_OPEN_CHECK]);
  assert.deepEqual(parsed.verifiedScope, verifiedScope);
  assert.equal(parsed.acceptedOpenChecks.length, 2);
  assert.deepEqual(parsed.acceptedOpenChecks[0], {
    id: "CHK-ANDROID",
    description: "Manual flight-mode check on Android device",
    owner: "qa-lead",
    targetDate: "2026-12-15",
    informationalOnly: true,
    releaseBlocking: false,
  });

  const root = mkdtempSync(join(tmpdir(), "gf16-21-"));
  try {
    const written = mod.writeAcceptanceRecord({
      root,
      featureId: "feature-abc",
      record: { candidate, answer: "yes, I accept", openChecks: [STANDING_OPEN_CHECK], verifiedScope, acceptedOpenChecks: openChecksInput },
    });
    assert.deepEqual(written, ["specs/feature-abc/acceptance.md"]);
    const onDisk = readFileSync(join(root, "specs/feature-abc/acceptance.md"), "utf8");
    assert.match(onDisk, /## Verified scope/u);
    assert.match(onDisk, /## Accepted open checks \(informational\)/u);
    const readBack = mod.readAcceptanceRecord(root, "feature-abc");
    assert.deepEqual(readBack.verifiedScope, verifiedScope);
    assert.equal(readBack.acceptedOpenChecks.length, 2);
    assert.equal(readBack.acceptedOpenChecks[1].owner, "po");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// C78 W2-3 GF17-3: explicit technical close vs functional acceptance classification & handover summary rendering.
test("C78 W2-3 GF17-3: acceptanceClosureClassification distinguishes technicalClose from pending-manual-checks vs complete and renders closure status cleanly", async () => {
  const mod = await import("./close-acceptance-record.mjs");
  const readMod = await import("./close-acceptance-record-read.mjs");
  assert.equal(typeof mod.acceptanceClosureClassification, "function");
  assert.equal(typeof mod.renderHandoverAcceptanceSummary, "function");

  const openChecksInput = [
    { id: "CHK-ANDROID", description: "Manual flight-mode check on Android device", owner: "qa-lead", targetDate: "2026-12-15" },
    { id: "CHK-SAFARI", description: "Safari tablet viewport verification", owner: "po", targetDate: "2026-12-20" },
  ];

  // 1. Both open -> pending-manual-checks
  const pending = mod.acceptanceClosureClassification({
    openChecks: [STANDING_OPEN_CHECK],
    acceptedOpenChecks: openChecksInput,
    resolvedBacklogItems: [],
  });
  assert.equal(pending.technicalClose, "complete");
  assert.equal(pending.functionalAcceptance, "pending-manual-checks");
  assert.equal(pending.openManualChecks.length, 2);
  assert.equal(pending.resolvedManualChecks.length, 0);

  // 2. Partial resolution (one done, one still open) -> still pending-manual-checks
  const partial = mod.acceptanceClosureClassification({
    openChecks: [STANDING_OPEN_CHECK],
    acceptedOpenChecks: openChecksInput,
    resolvedBacklogItems: [
      { id: "CHK-ANDROID", status: "done" },
      { id: "CHK-SAFARI", status: "open" },
    ],
  });
  assert.equal(partial.technicalClose, "complete");
  assert.equal(partial.functionalAcceptance, "pending-manual-checks");
  assert.deepEqual(partial.openManualChecks.map((c) => c.id), ["CHK-SAFARI"]);
  assert.deepEqual(partial.resolvedManualChecks.map((c) => c.id), ["CHK-ANDROID"]);

  // 3. All resolved -> complete
  const resolved = mod.acceptanceClosureClassification({
    openChecks: [STANDING_OPEN_CHECK],
    acceptedOpenChecks: openChecksInput,
    resolvedBacklogItems: [
      { id: "backlog.chk-android", checkId: "CHK-ANDROID", status: "done" },
      "CHK-SAFARI",
    ],
  });
  assert.equal(resolved.technicalClose, "complete");
  assert.equal(resolved.functionalAcceptance, "complete");
  assert.equal(resolved.openManualChecks.length, 0);
  assert.equal(resolved.resolvedManualChecks.length, 2);

  // 4. Only standing check and no acceptedOpenChecks -> complete
  const noManual = mod.acceptanceClosureClassification({ openChecks: [STANDING_OPEN_CHECK] });
  assert.equal(noManual.technicalClose, "complete");
  assert.equal(noManual.functionalAcceptance, "complete");

  // 5. renderAcceptanceSection emits Closure status line when acceptedOpenChecks or resolvedBacklogItems is supplied, and stays close-written
  const candidate = "a".repeat(40);
  const renderedPending = mod.renderAcceptanceSection({
    candidate,
    answer: "yes, I accept",
    openChecks: [STANDING_OPEN_CHECK],
    acceptedOpenChecks: openChecksInput,
  });
  assert.match(renderedPending, /^- Closure status: technical-close=complete; functional-acceptance=pending-manual-checks$/mu);
  assert.equal(readMod.isCloseWrittenAcceptanceSection(renderedPending), true);

  const renderedComplete = mod.renderAcceptanceSection({
    candidate,
    answer: "yes, I accept",
    openChecks: [STANDING_OPEN_CHECK],
    acceptedOpenChecks: openChecksInput,
    resolvedBacklogItems: ["CHK-ANDROID", "CHK-SAFARI"],
  });
  assert.match(renderedComplete, /^- Closure status: technical-close=complete; functional-acceptance=complete$/mu);
  assert.equal(readMod.isCloseWrittenAcceptanceSection(renderedComplete), true);

  // 6. renderHandoverAcceptanceSummary renders closure status and open/resolved manual checks
  const summaryPending = mod.renderHandoverAcceptanceSummary({
    featureId: "feature-abc",
    candidate,
    openChecks: [STANDING_OPEN_CHECK],
    acceptedOpenChecks: openChecksInput,
    resolvedBacklogItems: [{ id: "CHK-ANDROID", status: "done" }],
  });
  assert.match(summaryPending, /- Closure status: technical-close=complete; functional-acceptance=pending-manual-checks/u);
  assert.match(summaryPending, /CHK-SAFARI/u);
  assert.match(summaryPending, /CHK-ANDROID/u);
});

test("C93-W2-3B GAP-8b: closedHandoverLines renders recorded push line when private push approval matches candidate/deliveryTip and remote-tracking ref contains it, and preserves default sentence otherwise", async () => {
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { execFileSync } = await import("node:child_process");
  const mod = await import("./close-acceptance-record.mjs");
  const auth = await import("./critical-action-authorization.mjs");
  const { ACCEPTED_FOLLOW_UP_RULE } = await import("./accepted-candidate-follow-up.mjs");
  const DEFAULT_PUSH_LINE = "**Push:** not done by the close. Publication and push are separate human-gated steps. This sentence is written before any push and is not updated by one: what a remote holds is read with `<plugin-root>/scripts/publication-readback.mjs inspect --root <repo>`.";

  const root = mkdtempSync(join(tmpdir(), "close-handover-push-"));
  try {
    const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
    git("init", "-q", "-b", "main");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.invalid");
    mkdirSync(join(root, "specs/feature-abc"), { recursive: true });
    writeFileSync(join(root, "specs/feature-abc/prd.md"), "# PRD\n");
    git("add", "-A");
    git("commit", "-q", "-m", "base");
    const candidateCommit = git("rev-parse", "HEAD");
    writeFileSync(join(root, "specs/feature-abc/lifecycle.json"), `${JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: "feature-abc", rigor: 1 }, candidate: { commit: candidateCommit } })}\n`);
    git("add", "-A");
    git("commit", "-q", "-m", "close commit");
    const closeCommit = git("rev-parse", "HEAD");

    // 1. No private push approval -> exact default sentence byte-for-byte
    assert.equal(mod.closedHandoverLines(root, "feature-abc", null).at(-1), DEFAULT_PUSH_LINE);

    // 2. Private push approval for candidate exists, but remote-tracking ref does not -> exact default sentence byte-for-byte
    const common = auth.resolveCriticalApprovalCommonDir(root);
    assert.ok(common);
    assert.equal(auth.writeCriticalApproval({
      gitCommonDir: common,
      kind: "push",
      approval: { forCommit: candidateCommit, remote: "origin", destination: "refs/heads/main", approvedAt: "2026-12-11T10:00:00.000Z" },
    }).ok, true);
    assert.equal(mod.closedHandoverLines(root, "feature-abc", null).at(-1), DEFAULT_PUSH_LINE);

    // 3. Remote-tracking ref contains candidateCommit (at tip, then behind a newer commit) -> explicit recorded-push line
    git("update-ref", "refs/remotes/origin/main", candidateCommit);
    const pushLineDirect = mod.closedHandoverLines(root, "feature-abc", null).at(-1);
    assert.ok(!pushLineDirect.includes("not done by the close"), pushLineDirect);
    assert.ok(pushLineDirect.includes("origin") && pushLineDirect.includes("refs/heads/main") && pushLineDirect.includes(candidateCommit), pushLineDirect);

    // 4. Merged follow-up push approval matching deliveryTip, when remote-tracking ref contains deliveryTip (and newer commits exist on remote)
    assert.equal(auth.writeCriticalApproval({
      gitCommonDir: common,
      kind: "push",
      approval: {
        forCommit: candidateCommit,
        deliveryTip: closeCommit,
        followUp: { rule: ACCEPTED_FOLLOW_UP_RULE, candidate: candidateCommit },
        remote: "origin",
        destination: "refs/heads/main",
        approvedAt: "2026-12-11T11:00:00.000Z",
      },
    }).ok, true);
    writeFileSync(join(root, "README.md"), "# Later\n");
    git("add", "README.md");
    git("commit", "-q", "-m", "later");
    const laterCommit = git("rev-parse", "HEAD");
    git("update-ref", "refs/remotes/origin/main", laterCommit);
    const pushLineMerged = mod.closedHandoverLines(root, "feature-abc", null).at(-1);
    assert.ok(!pushLineMerged.includes("not done by the close"), pushLineMerged);
    assert.ok(pushLineMerged.includes("origin") && pushLineMerged.includes("refs/heads/main") && pushLineMerged.includes(closeCommit), pushLineMerged);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C102-W1 (Codex P1 #4): criteria text cap is 600 chars with word-boundary ellipsis helper", async () => {
  const { createHash } = await import("node:crypto");
  const mod = await import("./close-acceptance-record.mjs");
  assert.equal(mod.MAX_CRITERION_TEXT_CHARS, 600);
  assert.equal(typeof mod.boundedCriterionText, "function");

  const text350 = "Verify that the end-to-end feature workflow handles multi-step acceptance criteria accurately without mid-word truncation across long sentences. ".repeat(3).trim().slice(0, 350);
  assert.equal(mod.boundedCriterionText(text350), text350);

  const long700 = Array.from({ length: 100 }, (_, i) => `word${String(i).padStart(2, "0")}`).join(" ");
  assert.ok(long700.length > 600);
  const bounded = mod.boundedCriterionText(long700);
  assert.ok(bounded.length <= 600, `bounded length ${bounded.length} <= 600`);
  assert.ok(bounded.endsWith("…"));
  // Must not chop mid-word: the word immediately before '…' must be a full wordXX token
  assert.match(bounded, /\bword\d{2}…$/u);

  const singleWord700 = "x".repeat(700);
  const boundedSingle = mod.boundedCriterionText(singleWord700);
  assert.equal(boundedSingle.length, 600);
  assert.equal(boundedSingle, `${"x".repeat(599)}…`);
  assert.equal(mod.boundedCriterionText("   \n\t  ", "AC-1"), "AC-1");

  const boundaryExact = `${"a".repeat(595)} end extra`;
  assert.equal(mod.boundedCriterionText(boundaryExact), `${"a".repeat(595)} end…`);

  const sha = "a".repeat(64);
  const req350 = mod.createMergedAcceptanceRequest({
    featureId: "feat-cap",
    candidate: { commit: "b".repeat(40), tree: "c".repeat(40) },
    planSha256: sha,
    specSha256: sha,
    remote: "origin",
    destination: "refs/heads/main",
    threatModel: { path: "project/push-threat-model.md", sha256: sha },
    expiresAt: "2026-12-31T23:59:59.000Z",
    language: "en",
    acceptance: {
      openChecks: [STANDING_OPEN_CHECK],
      verified: "verify passed",
      start: { path: "README.md", sha256: createHash("sha256").update("start").digest("hex") },
      criteria: {
        specSha256: sha,
        ids: ["AC-1"],
        rows: [{ id: "AC-1", text: text350 }],
      },
    },
  });
  assert.ok(req350 !== null, "350-char criterion text must be accepted");
  assert.equal(req350.subject.acceptance.criteria.rows[0].text, text350);
  const described = mod.describeMergedAcceptanceRequest(req350, req350.intentSha256);
  assert.equal(described?.resolved, true);
  assert.ok(described.lines.some((line) => line.includes(text350)));

  const req601 = mod.createMergedAcceptanceRequest({
    featureId: "feat-cap",
    candidate: { commit: "b".repeat(40), tree: "c".repeat(40) },
    planSha256: sha,
    specSha256: sha,
    remote: "origin",
    destination: "refs/heads/main",
    threatModel: { path: "project/push-threat-model.md", sha256: sha },
    expiresAt: "2026-12-31T23:59:59.000Z",
    language: "en",
    acceptance: {
      openChecks: [STANDING_OPEN_CHECK],
      verified: "verify passed",
      start: { path: "README.md", sha256: createHash("sha256").update("start").digest("hex") },
      criteria: {
        specSha256: sha,
        ids: ["AC-1"],
        rows: [{ id: "AC-1", text: "z".repeat(601) }],
      },
    },
  });
  assert.equal(req601, null, "601-char criterion text must be refused");
});

test("C106-S2 (CX-16a): STANDING_OPEN_CHECK_DE, German openChecksOf localization, redundant standing check suppression, and acceptanceClosureClassification", async () => {
  const mod = await import("./close-acceptance-record.mjs");
  assert.equal(mod.STANDING_OPEN_CHECK_DE, "manuelle Prüfung oder Echtgerätetest des Produkts, die dieser Abschluss nicht ausführt");

  // German standing line and German browser/device line with default German owner
  assert.deepEqual(openChecksOf(["eigener Punkt"], { language: "de" }), ["eigener Punkt", mod.STANDING_OPEN_CHECK_DE]);
  assert.deepEqual(
    openChecksOf([], { language: "de", browserProduct: true, browserCapabilityState: "unavailable" }),
    ["Browser-/Geräteprüfung des Produkts wird hier nicht ausgeführt (Browser-Fähigkeit: unavailable); Zuständig: Product Owner", mod.STANDING_OPEN_CHECK_DE],
  );
  assert.deepEqual(
    openChecksOf([], { language: "de", browserProduct: true, browserCapabilityState: "unavailable", owner: "Max" }),
    ["Browser-/Geräteprüfung des Produkts wird hier nicht ausgeführt (Browser-Fähigkeit: unavailable); Zuständig: Max", mod.STANDING_OPEN_CHECK_DE],
  );

  // Suppress redundant generic standing line when explicit manual/real-device/tablet check is present AND (browser.length > 0 || language === 'de')
  assert.deepEqual(openChecksOf(["Echtgerätetest auf iPad"], { language: "de" }), ["Echtgerätetest auf iPad"]);
  assert.deepEqual(openChecksOf(["Tablet-Prüfung steht aus"], { language: "de", browserProduct: true, browserCapabilityState: "unavailable" }), [
    "Tablet-Prüfung steht aus",
    "Browser-/Geräteprüfung des Produkts wird hier nicht ausgeführt (Browser-Fähigkeit: unavailable); Zuständig: Product Owner",
  ]);
  assert.deepEqual(openChecksOf(["real-device check on iPhone"], { browserProduct: true, browserCapabilityState: "unavailable" }), [
    "real-device check on iPhone",
    "browser/device check of the product is not run here (browser capability: unavailable); owner: the product owner",
  ]);

  // English non-browser behavior stays 100% unchanged
  assert.deepEqual(openChecksOf(["real device check"]), ["real device check", STANDING_OPEN_CHECK]);

  // acceptanceClosureClassification recognizes STANDING_OPEN_CHECK_DE as standing (complete)
  const deClosure = mod.acceptanceClosureClassification({ openChecks: [mod.STANDING_OPEN_CHECK_DE] });
  assert.equal(deClosure.functionalAcceptance, "complete");
  assert.deepEqual(deClosure.openManualChecks, []);
});

test("AGY-05: openChecksOf trims trailing spaces after 200-char slice, enforces 9-entry ceiling, and validateOneShotOpenChecks validates raw checks", async () => {
  const mod = await import("./close-acceptance-record.mjs");
  const candidate = { commit: "a".repeat(40), tree: "b".repeat(40) };

  // Space at index 199 after 200-char slice must not leave trailing whitespace
  const spaceAt199 = `${"a".repeat(199)} bbbbb`;
  const checks = mod.openChecksOf([spaceAt199]);
  assert.equal(checks[0], "a".repeat(199));
  assert.ok(mod.createFeatureAcceptanceRequest({ featureId: "feature-abc", candidate, criticCourseKey: null, openChecks: checks }) !== null);

  // 9-entry ceiling enforced even when browser + standing lines are included
  const twelve = Array.from({ length: 12 }, (_, i) => `check-${i}`);
  const withBrowser = mod.openChecksOf(twelve, { browserProduct: true, browserCapabilityState: "unavailable" });
  assert.equal(withBrowser.length, 9);
  assert.ok(mod.createFeatureAcceptanceRequest({ featureId: "feature-abc", candidate, criticCourseKey: null, openChecks: withBrowser }) !== null);
  const withoutBrowser = mod.openChecksOf(twelve);
  assert.equal(withoutBrowser.length, 9);
  assert.ok(mod.createFeatureAcceptanceRequest({ featureId: "feature-abc", candidate, criticCourseKey: null, openChecks: withoutBrowser }) !== null);

  // validateOneShotOpenChecks
  assert.equal(typeof mod.validateOneShotOpenChecks, "function");
  assert.deepEqual(mod.validateOneShotOpenChecks(null), { ok: true });
  assert.deepEqual(mod.validateOneShotOpenChecks(["normal check"]), { ok: true });
  const tooLong = mod.validateOneShotOpenChecks(["x".repeat(201)]);
  assert.equal(tooLong.ok, false);
  assert.equal(tooLong.code, "ONESHOT-OPEN-CHECK-INVALID");
  assert.match(tooLong.reason, /#1.*201/u);
  assert.ok(tooLong.repair.length > 0);
  const ctrl = mod.validateOneShotOpenChecks(["ok", "bad\u0007check"]);
  assert.equal(ctrl.ok, false);
  assert.equal(ctrl.code, "ONESHOT-OPEN-CHECK-INVALID");
  assert.match(ctrl.reason, /#2/u);
});
