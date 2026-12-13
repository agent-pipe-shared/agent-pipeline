// SPDX-License-Identifier: SUL-1.0
// C30I-S5 (AC-112, queue C30-20): pure unit cases of the plain-language card that opens the attended signature confirmation.
// The cases run against fixtures of what the request and the subject preimage hold; no key, no git, no OpenSSL.
// Registration note: this FILE is new and is not run by Verify until it is listed in harness/verify-suites.json (the Coordinator does that);
// the same criterion is also pinned by the registered cases in scripts/po-human-approval.test.mjs.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import * as cardModule from "./critical-action-approval-card.mjs";
import * as ccd from "./close-critic-disposition.mjs";
import * as approvalModule from "../scripts/po-human-approval.mjs";
import { resolveRepoSignatureLanguage } from "./po-human-approval-core.mjs";

const { CARD_END_LINE, CARD_KINDS, criticalActionApprovalCard } = cardModule;
// Namespace access (not named imports) so a missing export fails its own cases instead of the whole file.
const signingConfirmationCard = (input) => approvalModule.signingConfirmationCard(input);

const CANDIDATE = Object.freeze({ commit: "a1b2c3d4e5f6".padEnd(40, "a"), tree: "0f9e8d7c6b5a".padEnd(40, "b") });
const EXPIRES = "2026-11-18T10:30:00.000Z";
const FEATURE = "feature-a";
const SHA = (c) => c.repeat(64);

const EN_LABELS = ["WHAT YOU ARE SIGNING:", "WHY YOU ARE ASKED NOW:", "WHAT THIS ALLOWS, AND UNTIL WHEN:", "WHAT THIS DOES NOT ALLOW:", "IF YOU DECLINE:", "HOW TO READ THE LINES BELOW:"];
const DE_LABELS = ["WAS SIE UNTERSCHREIBEN:", "WARUM JETZT GEFRAGT WIRD:", "WAS DAS ERLAUBT, UND BIS WANN:", "WAS DAS NICHT ERLAUBT:", "WENN SIE ABLEHNEN:", "SO LESEN SIE DIE ZEILEN DARUNTER:"];

// One fixture per kind: the preimage the request really holds, plus the facts the card must state from it.
const FIXTURES = Object.freeze({
  push: { subject: { sourceCommit: CANDIDATE.commit, remote: "origin", destination: "refs/heads/feature-a", threatModel: { path: "project/push-threat-model.md", sha256: SHA("1") } }, facts: ["origin", "refs/heads/feature-a", "a1b2c3d4e5f6"], ids: ["GIT-05", "ADR-0061"] },
  deploy: { subject: { target: "staging" }, facts: ["a1b2c3d4e5f6"], ids: ["ADR-0061"] },
  publication: { subject: { target: "registry" }, facts: ["a1b2c3d4e5f6"], ids: ["ADR-0075"] },
  "feature-package-reconcile": { subject: { anything: "x" }, facts: [FEATURE, "a1b2c3d4e5f6"], ids: ["ADR-0056"] },
  "release-preflight": { subject: { schema: "pipeline.release-preflight-consent-subject.v1", version: "1.4.0", base: { commit: "e".repeat(40), tree: "f".repeat(40) }, lifecycle: { featureId: "feature-b", manifestPath: "specs/feature-b/lifecycle.json", manifestSha256: SHA("1") }, retentionPolicySha256: SHA("2") }, facts: ["1.4.0", "feature-b"], ids: ["ADR-0064"] },
  "interruption-promotion": { subject: { baselineSha256: SHA("3"), registrySha256: SHA("4"), window: { start: { value: "2026-11-01T00:00:00.000Z", status: "measured" }, end: { value: "2026-11-10T00:00:00.000Z", status: "measured" } }, coverage: { receipts: "measured", followup: "measured" }, scope: { featureId: null, packageId: null, dispatchId: null }, limitations: [] }, facts: ["333333333333", "2026-11-01T00:00:00.000Z", "2026-11-10T00:00:00.000Z"], ids: ["AC-6"] },
  "accept-residual-critic-findings": { subject: { criticReceiptSha256: SHA("5"), findings: [{ severity: "minor", id: "F-101" }, { severity: "minor", id: "F-102" }] }, facts: ["2 ", "F-101", "F-102"], ids: ["D190"] },
  "acknowledge-caller-authored-critic": { subject: { packetId: "packet-feature-a-1", criticReceiptSha256: SHA("6") }, facts: ["packet-feature-a-1"], ids: ["C21B"] },
  "spec-addendum": { subject: { addendumPath: "specs/feature-a/addendum-1.md", addendumSha256: SHA("7"), specPath: "specs/feature-a/spec.md", specSha256: SHA("8"), packetId: "packet-feature-a-2", findingIds: ["F-7", "F-8", "F-9"] }, facts: ["specs/feature-a/addendum-1.md", "specs/feature-a/spec.md", "3 "], ids: ["ADR-0095"] },
  "acknowledge-gate-definition-changes": { subject: { featureId: FEATURE, rangeBase: "9".repeat(40), changesSha256: SHA("9"), changes: [{ path: "harness/a.json", change: "M", commit: "1".repeat(40) }, { path: "harness/b.json", change: "D", commit: "2".repeat(40) }, { path: "harness/a.json", change: "M", commit: "2".repeat(40) }] }, facts: ["3 gate-definition change", "2 file", "2 commit"], factsDe: ["3 Änderungen", "2 Dateien", "2 Commits"], ids: ["ADR-0096"] },
  "acknowledge-maintenance-red-check": { subject: { featureId: FEATURE, checksSha256: SHA("a"), checks: [{ check: { command: "one" }, observedExitCode: 1 }, { check: { command: "two" }, observedExitCode: 2 }] }, facts: ["2 check", FEATURE], factsDe: ["2 Prüfungen", FEATURE], ids: ["ADR-0097"] },
  "replace-verify-command": { subject: { featureId: FEATURE, previousCommand: "node old.mjs", verifyCommand: "node new.mjs", testRunSha256: SHA("b"), entries: [{ path: "project/pipeline.json", afterSha256: SHA("c") }, { path: ".claude/pipeline.json", afterSha256: SHA("d") }] }, facts: ["node new.mjs", "2 calibration file"], factsDe: ["node new.mjs", "2 Kalibrierungsdateien"], ids: ["ADR-0100"] },
});

const card = (kind, subject, language = "en") => criticalActionApprovalCard({ kind, candidate: CANDIDATE, expiresAt: EXPIRES, featureId: FEATURE, subject, language }).join("\n");

test("C30I-S5: the card table covers exactly the twelve kinds authorize-critical accepts, and the fixtures cover every one", () => {
  const commandKinds = ["push", "deploy", "publication", "feature-package-reconcile", "release-preflight", "interruption-promotion", "accept-residual-critic-findings",
    "acknowledge-caller-authored-critic", "spec-addendum", "acknowledge-gate-definition-changes", "acknowledge-maintenance-red-check", "replace-verify-command"];
  assert.deepEqual([...CARD_KINDS].sort(), [...commandKinds].sort());
  assert.deepEqual(Object.keys(FIXTURES).sort(), [...commandKinds].sort());
});

for (const kind of Object.keys(FIXTURES)) {
  test(`C30I-S5: kind ${kind} opens with all six labelled parts, the concrete facts of its fixture and the stored expiry, and no placeholder`, () => {
    const { subject, ids } = FIXTURES[kind];
    for (const language of ["en", "de"]) {
      const facts = language === "de" && FIXTURES[kind].factsDe ? FIXTURES[kind].factsDe : FIXTURES[kind].facts;
      const text = card(kind, subject, language);
      const labels = language === "en" ? EN_LABELS : DE_LABELS;
      let at = -1;
      for (const label of labels) { const found = text.indexOf(label); assert.ok(found > at, `${language}/${kind}: label ${label} missing or out of order`); at = found; }
      assert.ok(text.includes(EXPIRES), `${language}/${kind}: the stored ISO expiry must be stated`);
      for (const fact of facts) assert.ok(text.includes(fact), `${language}/${kind}: fact ${JSON.stringify(fact)} missing`);
      for (const id of ids) assert.ok(text.includes(id), `${language}/${kind}: id ${id} missing`);
      assert.ok(!/undefined|\bnull\b|NaN|\[object|\$\{|<[a-z-]+>/u.test(text), `${language}/${kind}: no placeholder may appear`);
      assert.ok(!/\r|\u0000/u.test(text));
    }
  });
}

test("C30I-S5: the German card is real German and the English card is real English for every kind (no shared wording)", () => {
  for (const [kind, { subject }] of Object.entries(FIXTURES)) {
    const de = card(kind, subject, "de"); const en = card(kind, subject, "en");
    assert.notEqual(de, en, kind);
    assert.match(de, /Sie|Ihr/u, `${kind}: German card addresses the human formally`);
    assert.doesNotMatch(en, /\b(Sie|Ihr|nicht|und)\b/u, `${kind}: English card must hold no German word`);
  }
});

test("C30I-S5: an unknown language falls back to the English card; an unknown kind yields no card", () => {
  assert.equal(card("push", FIXTURES.push.subject, "fr"), card("push", FIXTURES.push.subject, "en"));
  assert.deepEqual(criticalActionApprovalCard({ kind: "no-such-kind", candidate: CANDIDATE, expiresAt: EXPIRES, featureId: FEATURE, subject: null, language: "en" }), []);
});

test("C30I-S5: a card ends in the fixed delimiter line and never contains it earlier", () => {
  for (const [kind, { subject }] of Object.entries(FIXTURES)) {
    const lines = criticalActionApprovalCard({ kind, candidate: CANDIDATE, expiresAt: EXPIRES, featureId: FEATURE, subject, language: "en" });
    assert.equal(lines.at(-1), CARD_END_LINE);
    assert.equal(lines.filter((line) => line === CARD_END_LINE).length, 1);
  }
});

test("C30I-S5: when the request lacks a fact the card says nothing about it (bare digest, null or malformed preimage)", () => {
  // Push without --subject: no remote, no destination, no counts are invented; the card says only that they are not shown.
  const bare = card("push", null);
  assert.ok(!/origin|refs\/heads|\b\d+ (commits?|files?)\b/u.test(bare), "no remote, ref or count may be invented");
  assert.match(bare, /a1b2c3d4e5f6/u);
  assert.match(bare, /does not show the remote or the destination ref/u);
  // A push preimage that holds only a remote states the remote and still says the ref is not shown.
  const partial = card("push", { remote: "origin" });
  assert.match(partial, /remote "origin"/u);
  assert.match(partial, /does not show the remote or the destination ref/u);
  assert.ok(!partial.includes("refs/heads"));
  // Release without a preimage: no version, no lifecycle feature.
  const release = card("release-preflight", null);
  assert.ok(!/version/iu.test(release.split("\n").find((line) => line.startsWith("WHAT YOU ARE SIGNING:"))), "no version without a preimage");
  assert.ok(!release.includes("lifecycle"));
  // Malformed field types and multi-line strings are never rendered.
  const malformed = card("release-preflight", { version: 5, lifecycle: { featureId: "x\ny" } });
  assert.ok(!malformed.includes("x\ny") && !/\b5\b/u.test(malformed));
  assert.ok(!card("acknowledge-gate-definition-changes", { featureId: FEATURE, changes: "not-an-array" }).includes("0 gate"));
  assert.ok(!/ 0 /u.test(card("accept-residual-critic-findings", { findings: [] })), "an empty list yields no count sentence");
  assert.ok(!card("interruption-promotion", null).includes("window"), "no measurement window without a preimage");
  assert.ok(!card("replace-verify-command", { entries: [] }).includes("calibration file"));
  // Every kind still yields a complete card without any preimage and states the expiry.
  for (const kind of Object.keys(FIXTURES)) {
    const text = card(kind, null);
    for (const label of EN_LABELS) assert.ok(text.includes(label), `${kind}: ${label}`);
    assert.ok(text.includes(EXPIRES) && !/undefined|\bnull\b|NaN|\[object/u.test(text), kind);
  }
});

test("C30I-S5: the decline part says only what the code does -- nothing signed, no proof written -- and promises no message to the agent", () => {
  for (const kind of Object.keys(FIXTURES)) {
    const text = card(kind, FIXTURES[kind].subject);
    const line = text.split("\n").find((entry) => entry.startsWith("IF YOU DECLINE:"));
    assert.match(line, /Nothing is signed and no proof is written/u, kind);
    // C66-SIGNONCE: the passphrase is the one human act, so declining means not entering it (no typed word, no "approval cancelled").
    assert.match(line, /unless you enter the passphrase/u, kind);
    assert.doesNotMatch(line, /approval cancelled/u, kind);
    assert.doesNotMatch(line, /agent is told|notif/iu, kind);
  }
});

test("C30I-S5: the expiry is rendered the same on every machine (UTC, fixed month names), in the human's language, next to the stored ISO time", () => {
  assert.match(card("push", null, "en"), /18 November 2026, 10:30 UTC \(stored as 2026-11-18T10:30:00\.000Z\)/u);
  assert.match(card("push", null, "de"), /18\. November 2026, 10:30 Uhr UTC \(gespeichert als 2026-11-18T10:30:00\.000Z\)/u);
  const odd = criticalActionApprovalCard({ kind: "push", candidate: CANDIDATE, expiresAt: "not a time", featureId: FEATURE, subject: null, language: "en" }).join("\n");
  assert.ok(odd.includes("not a time") && !/NaN|undefined/u.test(odd));
});

// C66-LOCALTIME: the expiry leads with this machine's wall-clock time (zone and offset named), then the unchanged UTC rendering and stored value.
// Every case names its zone explicitly, so the result does not depend on the zone of the machine running the suite.
const pushCardIn = (timeZone, language = "en", expiresAt = EXPIRES) => criticalActionApprovalCard({ kind: "push", candidate: CANDIDATE, expiresAt, featureId: FEATURE, subject: null, language, timeZone }).join("\n");

test("C66-LOCALTIME: the expiry is shown in local time first, with zone and offset, and still carries the UTC rendering and the stored ISO time", () => {
  assert.match(pushCardIn("Europe/Berlin"), /18 November 2026, 11:30 local time \(Europe\/Berlin, UTC\+01:00\), which is 18 November 2026, 10:30 UTC \(stored as 2026-11-18T10:30:00\.000Z\)/u);
  assert.match(pushCardIn("Europe/Berlin", "de"), /18\. November 2026, 11:30 Uhr Ortszeit \(Europe\/Berlin, UTC\+01:00\), entspricht 18\. November 2026, 10:30 Uhr UTC \(gespeichert als 2026-11-18T10:30:00\.000Z\)/u);
});

test("C66-LOCALTIME: the offset follows daylight saving at the expiry instant, and a local date may differ from the UTC date", () => {
  assert.match(pushCardIn("Europe/Berlin", "en", "2026-07-01T22:30:00.000Z"), /2 July 2026, 00:30 local time \(Europe\/Berlin, UTC\+02:00\), which is 1 July 2026, 22:30 UTC/u);
  assert.match(pushCardIn("America/New_York", "en", "2026-11-18T03:00:00.000Z"), /17 November 2026, 22:00 local time \(America\/New_York, UTC-05:00\), which is 18 November 2026, 03:00 UTC/u);
});

test("C66-LOCALTIME: a UTC machine, an unknown zone or no zone shows the UTC rendering alone, never a guessed local time", () => {
  for (const timeZone of ["UTC", "Etc/UTC", "No/Such_Zone", "../etc", null]) {
    const text = pushCardIn(timeZone);
    assert.match(text, /This holds until 18 November 2026, 10:30 UTC \(stored as 2026-11-18T10:30:00\.000Z\); after that/u, String(timeZone));
    assert.doesNotMatch(text, /local time/u, String(timeZone));
  }
  assert.equal(typeof cardModule.systemTimeZone(), "string", "the runtime resolves a zone on a normal machine");
});

const OVERRIDE_FACTS_LOCALTIME = Object.freeze({ toolName: "Write", commandClass: "in-root-write", expiresAt: EXPIRES, pathCount: 1 });
test("C66-LOCALTIME: the guard-override ceremony card shows the same local-first expiry", () => {
  const text = cardModule.signingCeremonyCard({ kind: "guard-override", facts: OVERRIDE_FACTS_LOCALTIME, language: "de", timeZone: "Europe/Berlin" }).join("\n");
  assert.match(text, /Das gilt bis 18\. November 2026, 11:30 Uhr Ortszeit \(Europe\/Berlin, UTC\+01:00\), entspricht 18\. November 2026, 10:30 Uhr UTC/u);
});

test("C30I-S5: kind-specific limits the code knows are stated", () => {
  assert.match(card("acknowledge-gate-definition-changes", FIXTURES["acknowledge-gate-definition-changes"].subject), /does not judge whether any change is sound/u);
  assert.match(card("spec-addendum", FIXTURES["spec-addendum"].subject), /design approval is not reopened/u);
  assert.match(card("accept-residual-critic-findings", FIXTURES["accept-residual-critic-findings"].subject), /blocker is never accepted/u);
  assert.match(card("acknowledge-maintenance-red-check", FIXTURES["acknowledge-maintenance-red-check"].subject), /test or tooling paths only/u);
});

// ---------------------------------------------------------------------------------------------------------------------
// C30J-J12 (AC-112 closest accepted criterion, queue C30-20 gap): the same six-part card for the two ceremonies that go through
// `sign-intent` instead of `authorize-critical` -- the guard-override signature digest and the design approval. The new kinds live in a
// separate table (the twelve `authorize-critical` kinds above stay pinned); the facts come only from the request the ceremony already holds.
// ---------------------------------------------------------------------------------------------------------------------
const OVERRIDE_FACTS = Object.freeze({ toolName: "Write", commandClass: "in-root-write", expiresAt: EXPIRES, pathCount: 2 });
const DESIGN_FACTS = Object.freeze({ featureId: FEATURE, prdPath: "specs/feature-a/prd.md", specPath: "specs/feature-a/spec.md", companionCount: 3, receiptCount: 2, verdict: "pass", openFindingCount: 0, candidateCommit: CANDIDATE.commit });
const ceremony = (kind, facts, language = "en") => cardModule.signingCeremonyCard({ kind, facts, language });
const ceremonyText = (kind, facts, language = "en") => ceremony(kind, facts, language).join("\n");

test("C30J-J12: the two ceremony kinds have their own table; the twelve authorize-critical kinds stay exactly as they were", () => {
  assert.deepEqual([...cardModule.CEREMONY_CARD_KINDS].sort(), ["design-approval", "guard-override"]);
  assert.equal(CARD_KINDS.length, 12);
  for (const kind of cardModule.CEREMONY_CARD_KINDS) assert.ok(!CARD_KINDS.includes(kind), kind);
  assert.deepEqual(ceremony("no-such-ceremony", OVERRIDE_FACTS), []);
});

test("C30J-J12: the guard-override card has the six labelled parts in both languages and states the tool call class, the one-use arming and the stored expiry", () => {
  for (const language of ["en", "de"]) {
    const text = ceremonyText("guard-override", OVERRIDE_FACTS, language);
    const labels = language === "en" ? EN_LABELS : DE_LABELS;
    let at = -1;
    for (const label of labels) { const found = text.indexOf(label); assert.ok(found > at, `${language}: label ${label} missing or out of order`); at = found; }
    for (const fact of ['"Write"', '"in-root-write"', EXPIRES, "authorize-by-signature", "2 "]) assert.ok(text.includes(fact), `${language}: ${fact}`);
    assert.ok(!/undefined|\bnull\b|NaN|\[object|\$\{|<[a-z-]+>/u.test(text), `${language}: no placeholder`);
  }
  assert.match(ceremonyText("guard-override", OVERRIDE_FACTS), /once|one use|one retry/iu);
  assert.match(ceremonyText("guard-override", OVERRIDE_FACTS), /18 November 2026, 10:30 UTC \(stored as 2026-11-18T10:30:00\.000Z\)/u);
  assert.match(ceremonyText("guard-override", OVERRIDE_FACTS, "de"), /18\. November 2026, 10:30 Uhr UTC \(gespeichert als 2026-11-18T10:30:00\.000Z\)/u);
  const en = ceremonyText("guard-override", OVERRIDE_FACTS); const de = ceremonyText("guard-override", OVERRIDE_FACTS, "de");
  assert.notEqual(en, de);
  assert.doesNotMatch(en, /\b(Sie|Ihr|nicht|und)\b/u);
  assert.match(de, /Sie|Ihr/u);
});

test("C30J-J12: the design-approval card names the package, the stored absence of an expiry, what the approval releases and what it does not", () => {
  for (const language of ["en", "de"]) {
    const text = ceremonyText("design-approval", DESIGN_FACTS, language);
    const labels = language === "en" ? EN_LABELS : DE_LABELS;
    let at = -1;
    for (const label of labels) { const found = text.indexOf(label); assert.ok(found > at, `${language}: label ${label} missing or out of order`); at = found; }
    for (const fact of [FEATURE, "specs/feature-a/prd.md", "specs/feature-a/spec.md", "a1b2c3d4e5f6", "approve-plan", "ADR-0085"]) assert.ok(text.includes(fact), `${language}: ${fact}`);
    assert.ok(!/undefined|\bnull\b|NaN|\[object|\$\{|until unknown/u.test(text), `${language}: no placeholder`);
  }
  const en = ceremonyText("design-approval", DESIGN_FACTS);
  assert.match(en, /no expiry/u, "the request holds no expiry and the card says so instead of inventing one");
  assert.match(en, /3 companion/u);
  assert.match(en, /2 (readiness )?review/u);
  assert.doesNotMatch(en, /open finding|blocking finding/u, "a passing review states no open findings");
  const open = ceremonyText("design-approval", { ...DESIGN_FACTS, verdict: "open-findings", openFindingCount: 2 });
  assert.match(open, /2 blocking finding/u);
  assert.match(open, /knowingly/u);
});

test("C30J-J12: a fact the request does not hold is left out of the ceremony card, never guessed", () => {
  const bareOverride = ceremonyText("guard-override", {});
  for (const label of EN_LABELS) assert.ok(bareOverride.includes(label), label);
  assert.ok(!/tool "|class "|until|UTC|\b\d+ eligible/u.test(bareOverride), `no tool, class, time or count may be invented: ${bareOverride}`);
  assert.match(bareOverride, /does not show the expiry/u);
  const malformed = ceremonyText("guard-override", { toolName: "Wr\nite", commandClass: 5, expiresAt: 7, pathCount: -1 });
  assert.ok(!malformed.includes("Wr\nite") && !/\b5\b|\b7\b|-1/u.test(malformed));
  const bareDesign = ceremonyText("design-approval", {});
  for (const label of EN_LABELS) assert.ok(bareDesign.includes(label), label);
  assert.ok(!/specs\/|a1b2c3d4e5f6|companion|review round/u.test(bareDesign), `no package fact may be invented: ${bareDesign}`);
});

test("C30J-J12: the ceremony decline part covers both ways of saying no (no typed token with a passphrase key) and never names the authorize-critical request directory", () => {
  for (const [kind, facts] of [["guard-override", OVERRIDE_FACTS], ["design-approval", DESIGN_FACTS]]) {
    for (const language of ["en", "de"]) {
      const lines = ceremony(kind, facts, language);
      const line = lines.find((entry) => entry.startsWith(language === "en" ? "IF YOU DECLINE:" : "WENN SIE ABLEHNEN:"));
      if (language === "en") {
        assert.match(line, /Nothing is signed and no proof is written/u, kind);
        assert.match(line, /passphrase/u, kind);
      } else assert.match(line, /Nichts wird signiert und kein Nachweis geschrieben/u, kind);
      assert.doesNotMatch(line, /approval directory|overwritten by the next run|agent is told|notif/iu, kind);
      assert.equal(lines.at(-1), CARD_END_LINE);
      assert.equal(lines.filter((entry) => entry === CARD_END_LINE).length, 1);
    }
  }
});

test("C30J-J12: signingConfirmationCard builds the guard-override card from the structured plan the signature request holds, and only from it", () => {
  const record = { resolved: true, lines: ["recorded request: x"], fullReviewMaterial: { toolName: "Write", commandClass: "in-root-write", expiresAt: EXPIRES, eligiblePaths: ["a.txt", "b.txt"], preview: { guardRationale: [{ guard: "g", rationale: "SECRET-RATIONALE" }] } } };
  const lines = signingConfirmationCard({ requestSchema: "pipeline.human-guard-override-signature-digest.v1", request: { schema: "pipeline.human-guard-override-signature-digest.v1" }, record, language: "en" });
  const text = lines.join("\n");
  assert.equal(lines.at(-1), CARD_END_LINE);
  for (const fact of ['"Write"', '"in-root-write"', EXPIRES, "2 "]) assert.ok(text.includes(fact), fact);
  assert.ok(!text.includes("SECRET-RATIONALE") && !text.includes("a.txt"), "raw paths and the rationale stay in the redacting evidence lines");
  // The bare-digest route resolves display lines only: no structured plan, so no card and no guess.
  assert.deepEqual(signingConfirmationCard({ requestSchema: undefined, request: null, record: { resolved: true, lines: ["recorded request: x", "window expires at (signed, absolute): " + EXPIRES] }, language: "en" }), []);
  assert.deepEqual(signingConfirmationCard({ requestSchema: "pipeline.human-guard-override-signature-digest.v1", request: {}, record: { resolved: true, lines: [] }, language: "en" }).length > 0, true, "the signature request without a plan still gets a card that says the facts are not shown");
  assert.deepEqual(signingConfirmationCard({ requestSchema: "pipeline.human-guard-override-signature-digest.v1", request: {}, record: { resolved: false, lines: [] }, language: "en" }), []);
  assert.deepEqual(signingConfirmationCard({ requestSchema: "pipeline.signed-quality-package.v1", request: {}, record, language: "en" }), [], "another request schema gets no ceremony card");
});

// C30J-J28: the digest-only route (`sign-intent --intent-sha256`, no request file) resolves a description whose STRUCTURED `cardFacts` come from the
// indexed plan; the card is built from those facts and never from the display lines.
test("C30J-J28: the digest-only guard-override route builds the same card from the structured cardFacts of the resolved description", () => {
  const description = (cardFacts) => ({ resolved: true, lines: ["recorded request: x (tool Write, class in-root-write)", "window expires at (signed, absolute): " + EXPIRES], ...(cardFacts === undefined ? {} : { cardFacts }) });
  const bare = (record, language = "en") => signingConfirmationCard({ requestSchema: undefined, request: null, record, language });
  const lines = bare(description(OVERRIDE_FACTS));
  // QG-04 (C30K-K21): the same card apart from the decline sentence, which no longer names a request file on this route.
  const notDecline = (card) => card.filter((entry) => !entry.startsWith("IF YOU DECLINE:"));
  assert.deepEqual(notDecline(lines), notDecline(ceremony("guard-override", OVERRIDE_FACTS)), "the same card the signature request route builds from the same four facts");
  assert.equal(lines.at(-1), CARD_END_LINE);
  for (const fact of ['"Write"', '"in-root-write"', EXPIRES, "2 "]) assert.ok(lines.join("\n").includes(fact), fact);
  const notDeDecline = (card) => card.filter((entry) => !entry.startsWith("WENN SIE ABLEHNEN:"));
  assert.deepEqual(notDeDecline(bare(description(OVERRIDE_FACTS), "de")), notDeDecline(ceremony("guard-override", OVERRIDE_FACTS, "de")), "the configured language applies");
  // The facts, not the display lines, are the source: lines that say something else change nothing.
  assert.deepEqual(bare({ ...description(OVERRIDE_FACTS), lines: ["window expires at (signed, absolute): 1999-01-01T00:00:00.000Z"] }), lines);
  // Absent or malformed facts leave out that part of the card, never a guess.
  const partial = bare(description({ toolName: "Write", commandClass: 5, expiresAt: "multi\nline", pathCount: -1 })).join("\n");
  assert.ok(partial.includes('"Write"') && !/in-root-write|\b5\b|multi|-1/u.test(partial), partial);
  assert.match(partial, /does not show the expiry/u);
  // No facts or not a plain object: no card at all (a maintenance-window record has none), and an unresolved record gets none either.
  for (const record of [description(), description(null), description("Write"), description([OVERRIDE_FACTS]), { resolved: false, lines: [], cardFacts: OVERRIDE_FACTS }, { resolved: true, lines: ["x"] }]) assert.deepEqual(bare(record), []);
  // A request that names another schema never takes the digest-only facts.
  assert.deepEqual(signingConfirmationCard({ requestSchema: "pipeline.signed-quality-package.v1", request: {}, record: description(OVERRIDE_FACTS), language: "en" }), []);
});

// C30K-K21 (QG-04: the J28 case above pinned the request-file decline sentence for the digest-only route; it now compares the card apart from that one line).
test("C30K-K21: the digest-only route's decline sentence says no request file exists; the request-file route's text is unchanged", () => {
  const declineOf = (lines, language) => lines.find((entry) => entry.startsWith(language === "en" ? "IF YOU DECLINE:" : "WENN SIE ABLEHNEN:"));
  const bare = (language) => signingConfirmationCard({ requestSchema: undefined, request: null, record: { resolved: true, lines: ["x"], cardFacts: OVERRIDE_FACTS }, language });
  for (const language of ["en", "de"]) {
    const digestOnly = declineOf(bare(language), language);
    const withFile = declineOf(ceremony("guard-override", OVERRIDE_FACTS, language), language);
    assert.doesNotMatch(digestOnly, /stays in scratch|bleibt ohne Signatur in scratch/u, language);
    assert.match(digestOnly, language === "en" ? /no request file exists on this route/iu : /keine Anfragedatei/u, language);
    assert.match(digestOnly, language === "en" ? /Nothing is signed and no proof is written/u : /Nichts wird signiert und kein Nachweis geschrieben/u);
    assert.match(withFile, language === "en" ? /The request file stays in scratch\/ without a signature and grants nothing/u : /Die Anfrage bleibt ohne Signatur in scratch\/ und gewährt nichts/u, "request-file route text unchanged");
    // Only the decline line differs between the two routes.
    assert.deepEqual(bare(language).filter((entry) => entry !== digestOnly), ceremony("guard-override", OVERRIDE_FACTS, language).filter((entry) => entry !== withFile));
  }
  // The signature-request route keeps the request-file wording.
  const viaRequest = signingConfirmationCard({ requestSchema: "pipeline.human-guard-override-signature-digest.v1", request: {}, record: { resolved: true, lines: [], fullReviewMaterial: { toolName: "Write", commandClass: "in-root-write", expiresAt: EXPIRES, eligiblePaths: ["a"] } }, language: "en" });
  assert.match(declineOf(viaRequest, "en"), /The request file stays in scratch\//u);
});

test("C30J-J12: signingConfirmationCard builds the design-approval card from the validated request binding, in the configured language", () => {
  const request = { schema: "pipeline.design-approval-request.v1", binding: { featureId: FEATURE, sources: { prd: { path: "specs/feature-a/prd.md", sha256: SHA("1") }, spec: { path: "specs/feature-a/spec.md", sha256: SHA("2") }, companions: [{ path: "specs/feature-a/c1.md", sha256: SHA("3") }] }, reviewReceipts: [{ round: 1 }], verdict: "open-findings", openFindingIds: ["DCC-1", "DCC-2"] }, approvalIntent: { value: { candidate: CANDIDATE }, sha256: SHA("4") } };
  const en = signingConfirmationCard({ requestSchema: request.schema, request, record: { resolved: true, lines: [] }, language: "en" }).join("\n");
  const de = signingConfirmationCard({ requestSchema: request.schema, request, record: { resolved: true, lines: [] }, language: "de" }).join("\n");
  for (const fact of [FEATURE, "specs/feature-a/prd.md", "specs/feature-a/spec.md", "a1b2c3d4e5f6", "1 companion", "2 blocking finding"]) assert.ok(en.includes(fact), fact);
  assert.ok(de.includes("WAS SIE UNTERSCHREIBEN:") && de.includes(FEATURE));
  assert.deepEqual(signingConfirmationCard({ requestSchema: request.schema, request: { schema: request.schema }, record: { resolved: true, lines: [] }, language: "en" }).length > 0, true, "a request without a readable binding still gets a card that states no package fact");
});

test("C30J-J12: sign-intent prints the card above the unchanged evidence lines, for the typed confirmation and for the passphrase-only route alike", () => {
  const source = readFileSync(fileURLToPath(new URL("../scripts/po-human-approval.mjs", import.meta.url)), "utf8");
  assert.ok(source.includes("const disclosureLines = compactSigningDisclosure({ intentSha256, record, materialArtifact });"), "the evidence lines are still produced by the unchanged compact disclosure");
  const printed = source.slice(source.indexOf("const disclosureLines = compactSigningDisclosure({ intentSha256, record, materialArtifact });"));
  const upto = printed.indexOf("const manual = {");
  const region = printed.slice(0, upto);
  assert.match(region, /signingConfirmationCard\(\{ requestSchema, request: scratchRequestRecord, record, language: humanFacingLanguage \}\)/u);
  assert.match(region, /printDisclosureOnly\(confirmationLines, humanFacingLanguage\)/u);
  assert.match(region, /requireExplicitConfirmation\(confirmationLines, dependencies, humanFacingLanguage\)/u);
  assert.match(region, /\[\.\.\.signingConfirmationCard\([^\n]*\), \.\.\.disclosureLines\]/u, "card first, then the evidence lines byte for byte");
});

test("C30I-S5: a long finding list or change list is bounded and says how many were left out", () => {
  const findings = Array.from({ length: 14 }, (_, index) => ({ severity: "minor", id: `F-${index + 1}` }));
  const text = card("accept-residual-critic-findings", { findings });
  assert.match(text, /14 /u);
  assert.match(text, /and 4 more/u);
  assert.ok(!text.includes("F-14"));
});

test("C34-SIG: every signature kind carries a plain-language handover purpose in en and de with approves, binds, afterSigning and withoutSigning", () => {
  const expectedKinds = [
    ...CARD_KINDS,
    ...cardModule.CEREMONY_CARD_KINDS,
    "feature-acceptance",
    "sbom-override",
    "critic-po-exception",
    "bootstrap-plan-acknowledgement",
    "architecture-adoption",
    "model-family-approval",
    "po-key-setup",
    "runner-switch-packet-rebind",
  ];
  assert.deepEqual([...cardModule.SIGNATURE_HANDOVER_KINDS].sort(), [...expectedKinds].sort());
  assert.equal(cardModule.signatureHandoverPurpose({ kind: "no-such-kind" }), null);

  for (const kind of expectedKinds) {
    const en = cardModule.signatureHandoverPurpose({ kind, language: "en" });
    const de = cardModule.signatureHandoverPurpose({ kind, language: "de" });
    assert.ok(en && de, `${kind}: both en and de must exist`);
    assert.notEqual(en.text, de.text, `${kind}: en and de must be distinct`);
    for (const [lang, purpose] of [["en", en], ["de", de]]) {
      for (const field of ["approves", "binds", "afterSigning", "withoutSigning", "text"]) {
        assert.equal(typeof purpose[field], "string", `${kind}/${lang}/${field}`);
        assert.ok(purpose[field].length >= 20, `${kind}/${lang}/${field} non-trivial`);
        assert.doesNotMatch(purpose[field], /undefined|\bnull\b|NaN|<[a-z-]+>|sign-intent|authorize-by-signature|authorize-critical|Step:|POSIX:|PowerShell:/u, `${kind}/${lang}/${field} plain language without command tokens`);
      }
      assert.equal(purpose.lines.every((line) => line.length > 0 && line.length <= 72), true, `${kind}/${lang} lines fit 72 columns`);
    }
    assert.match(de.text, /Sie|Ihr/u, `${kind}: German purpose addresses the PO formally`);
    assert.doesNotMatch(en.text, /\b(Sie|Ihr|nicht|und)\b/u, `${kind}: English purpose contains no German words`);
  }
});

// C68 D1 (two signatures at the end; AC-264 is the closest existing accepted criterion, Spec unchanged): the acceptance purpose names a reduced-assurance Critic disposition; the other kinds and a full native Critic are unchanged.
const D1_DISPOSITION = { schema: "pipeline.close-critic-disposition.v1", packetId: "1".repeat(32), criticReceiptSha256: "a".repeat(64), route: "caller-authored", independence: "caller-authored-fallback", reason: "no-source-return", reviewPass: true, openFindings: 2 };
test("C68-D1 SIG: the feature-acceptance purpose names the Critic round, route, reason and open findings, in both languages, and only when a disposition is given", () => {
  const plain = cardModule.signatureHandoverPurpose({ kind: "feature-acceptance", language: "en" });
  assert.deepEqual(cardModule.signatureHandoverPurpose({ kind: "feature-acceptance", language: "en", criticDisposition: null }), plain, "a full native Critic adds no text");
  for (const language of ["en", "de"]) {
    const named = cardModule.signatureHandoverPurpose({ kind: "feature-acceptance", language, criticDisposition: D1_DISPOSITION });
    assert.notEqual(named.text, cardModule.signatureHandoverPurpose({ kind: "feature-acceptance", language }).text, language);
    assert.match(named.text, /1{32}/u, `${language}: the round`);
    assert.match(named.text, /caller-authored/u, `${language}: the route`);
    assert.match(named.text, /\b2\b/u, `${language}: the open findings`);
    assert.equal(named.lines.every((line) => line.length > 0 && line.length <= 72), true, `${language}: lines fit 72 columns`);
    assert.doesNotMatch(named.text, /undefined|\bnull\b|NaN|<[a-z-]+>/u, `${language}: plain language`);
  }
  assert.deepEqual(cardModule.signatureHandoverPurpose({ kind: "design-approval", language: "en", criticDisposition: D1_DISPOSITION }), cardModule.signatureHandoverPurpose({ kind: "design-approval", language: "en" }), "no other kind carries a disposition");
});

// C71 H (W3/W4, ADR-0093 addendum 2026-11-29; AC-264 is the closest existing accepted criterion, PRD and Spec unchanged): the acceptance card lists each triage receipt.
const H_RECEIPTS = [
  { findingId: `sf-${"a".repeat(16)}`, rule: "pipeline-default-sql-string-build", path: "src/db.js", decision: "accepted-with-reason", reason: "the query parameters are bound" },
  { findingId: `sf-${"b".repeat(16)}`, rule: "pipeline-default-dom-injection-sink", path: "src/view.js", decision: "fixed", reason: "textContent replaces innerHTML" },
];
test("C71-H SIG: the acceptance purpose lists each triage receipt (finding id, rule, path, decision, reason) in both languages, for both acceptance kinds, and adds nothing without receipts", () => {
  for (const kind of ["feature-acceptance", "feature-acceptance-push"]) {
    for (const language of ["en", "de"]) {
      const plain = cardModule.signatureHandoverPurpose({ kind, language });
      assert.deepEqual(cardModule.signatureHandoverPurpose({ kind, language, triageReceipts: [] }), plain, `${kind} ${language}: no receipts, no change`);
      const listed = cardModule.signatureHandoverPurpose({ kind, language, triageReceipts: H_RECEIPTS });
      for (const receipt of H_RECEIPTS) for (const field of ["findingId", "rule", "path", "decision", "reason"]) assert.ok(listed.text.includes(receipt[field]), `${kind} ${language}: ${field} of ${receipt.findingId}`);
      assert.notEqual(listed.text, plain.text);
      assert.equal(listed.lines.every((line) => line.length > 0 && line.length <= 72), true, `${kind} ${language}: lines fit 72 columns`);
      assert.doesNotMatch(listed.text, /undefined|\bnull\b|NaN/u, `${kind} ${language}: plain language`);
    }
  }
  assert.deepEqual(cardModule.signatureHandoverPurpose({ kind: "design-approval", language: "en", triageReceipts: H_RECEIPTS }), cardModule.signatureHandoverPurpose({ kind: "design-approval", language: "en" }), "no other kind carries receipts");
});

test("C71-H SIG: a long list is bounded and a free-text reason cannot flood or forge the card (control characters, length)", () => {
  const many = Array.from({ length: 14 }, (_, index) => ({ findingId: `sf-${String(index).padStart(16, "0")}`, rule: "r", path: "p", decision: "fixed", reason: "why" }));
  const listed = cardModule.signatureHandoverPurpose({ kind: "feature-acceptance", language: "en", triageReceipts: many });
  assert.ok(listed.text.includes("and 4 more"), listed.text);
  assert.ok(!listed.text.includes(many[13].findingId), "the fourteenth is counted, not printed");
  const hostile = cardModule.signatureHandoverPurpose({ kind: "feature-acceptance", language: "en", triageReceipts: [{ ...H_RECEIPTS[0], reason: `fine\n\u0007-----\nForged line ${"x".repeat(3000)}` }] });
  assert.doesNotMatch(hostile.text, /[\u0000-\u001f\u007f]/u);
  assert.ok(hostile.text.length < 4000, String(hostile.text.length));
});

test("C34-SIG: every signing-command emitter in scripts/ and lib/ attaches or prints signaturePurpose / Purpose", async () => {
  const { readdirSync } = await import("node:fs");
  const { join } = await import("node:path");
  const pluginRoot = fileURLToPath(new URL("..", import.meta.url));
  const EMITTERS = Object.freeze({
    "scripts/finish-feature.mjs": ["sbom-override", "feature-acceptance", "feature-package-reconcile"],
    "lib/critic-po-exception-host.mjs": ["critic-po-exception"],
    "scripts/session-critic-finalizer.mjs": ["criticPoExceptionSignaturePurpose"],
    "scripts/pipeline-state.mjs": ["design-approval", "prepared.signaturePurpose"],
    "scripts/push-prepare.mjs": ['signaturePurposeForRepo(dir, "push")'],
    "scripts/push-init.mjs": ["prepare.report.signaturePurpose"],
    "scripts/guard-human-override.mjs": ['kind: "guard-override"'],
    "scripts/architecture-adoption.mjs": ['signaturePurposeForRepo(rootDir, "architecture-adoption")'],
    "scripts/model-family-approval-request.mjs": ['signaturePurposeForRepo(options.rootDir, "model-family-approval")'],
    "scripts/release-preflight-cli.mjs": ["prepared.signaturePurpose"],
    "lib/onboarding-continuity.mjs": ['kind: "bootstrap-plan-acknowledgement"'],
    "lib/po-human-approval-core.mjs": ["signaturePurposeForRepo(rest.repoRoot, kind)"],
    "lib/mini-express-plan.mjs": ['signaturePurposeForRepo(root, "design-approval")'],
    "scripts/pr-merge-executor.mjs": ["signaturePurposeForRepo(root, PR_MERGE_PURPOSE_KIND)"],
  });

  const readFamily = (rel) => {
    const dir = join(pluginRoot, rel, "..");
    const base = rel.slice(rel.lastIndexOf("/") + 1, -".mjs".length);
    const partRe = new RegExp(`^${base}-(?:c34-\\d+|part-\\d+|support(?:-\\d+)?|cli-support)\\.mjs$`, "u");
    const primary = readFileSync(join(pluginRoot, rel), "utf8");
    const parts = readdirSync(dir).filter((n) => partRe.test(n)).sort().map((n) => readFileSync(join(dir, n), "utf8"));
    return [primary, ...parts].join("\n");
  };

  for (const [rel, markers] of Object.entries(EMITTERS)) {
    const source = readFamily(rel);
    for (const marker of markers) {
      assert.ok(source.includes(marker), `${rel} must wire purpose disclosure (${marker})`);
    }
  }

  // Enumerate all non-test files in scripts/ and lib/ that build a user-copy-only sign-intent or authorize-critical command
  // via renderPoTerminalCommand or authorizeCriticalPushCommand / prepareAuthorizeCriticalLine, and ensure each is in EMITTERS
  // (excluding copy-safe-command.mjs itself, signed-proof-wait.mjs which only echoes an already-handed command on timeout/stale,
  // and human-terminal-action-catalog.mjs whose catalog entries carry non-empty entry.purpose validated by HTA-CATALOG-ENTRY-PURPOSE).
  const EXEMPT = new Set([
    "lib/copy-safe-command.mjs",
    "lib/human-command-render.mjs",
    "lib/signed-proof-wait.mjs",
    "lib/human-terminal-action-catalog.mjs",
    "scripts/po-human-approval.mjs",
    "scripts/signing-ceremony.mjs",
    "scripts/measure-tofu-push-e2e.mjs",
  ]);
  for (const dir of ["scripts", "lib"]) {
    for (const name of readdirSync(join(pluginRoot, dir))) {
      if (!name.endsWith(".mjs") || name.endsWith(".test.mjs") || name.endsWith(".fixture.mjs")) continue;
      const rel = `${dir}/${name}`;
      const facadeRel = rel.replace(/-(?:c34-\d+|part-\d+|support(?:-\d+)?|cli-support)\.mjs$/u, ".mjs");
      if (EXEMPT.has(facadeRel)) continue;
      const source = readFileSync(join(pluginRoot, rel), "utf8");
      const emitsSigningCommand = /renderPoTerminalCommand\(|prepareAuthorizeCriticalLine\(|authorizeCriticalPushCommand\(/u.test(source);
      if (emitsSigningCommand) {
        assert.ok(Object.hasOwn(EMITTERS, facadeRel), `unlisted signing-command emitter ${rel} must attach signaturePurpose`);
      }
    }
  }
});

test("C80-W1-3 (6): non-push handover purposes do not authorize push while push/merged-acceptance state push and local-only consequences accurately", () => {
  const nonPushKinds = cardModule.SIGNATURE_HANDOVER_KINDS.filter((kind) => kind !== "push");
  for (const kind of nonPushKinds) {
    for (const language of ["en", "de"]) {
      const purpose = cardModule.signatureHandoverPurpose({ kind, language });
      assert.doesNotMatch(purpose.approves, /\b(?:git\s+)?push(?:en|ing)?\b/iu, `${kind}/${language} approves must not authorize push`);
    }
  }
  const pushEn = cardModule.signatureHandoverPurpose({ kind: "push", language: "en" });
  assert.match(pushEn.withoutSigning, /local only/u);
  const pushDe = cardModule.signatureHandoverPurpose({ kind: "push", language: "de" });
  assert.match(pushDe.withoutSigning, /rein lokal/u);
  const mergedEn = cardModule.signatureHandoverPurpose({ kind: cardModule.MERGED_ACCEPTANCE_PURPOSE_KIND, language: "en" });
  assert.match(mergedEn.approves, /accept it, and it may be pushed/u);
  assert.doesNotMatch(mergedEn.withoutSigning, /local only/u);
  const mergedDe = cardModule.signatureHandoverPurpose({ kind: cardModule.MERGED_ACCEPTANCE_PURPOSE_KIND, language: "de" });
  assert.match(mergedDe.approves, /nehme es ab, und es darf gepusht werden/u);
  assert.doesNotMatch(mergedDe.withoutSigning, /rein lokal/u);
});

test("C91-1b: resolveRepoSignatureLanguage resolves neutral project/pipeline-state.json and signatureHandoverPurpose highlights PO security dismissals in en and de", (t) => {
  const root = mkdtempSync(join(tmpdir(), "c91-1b-lang-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "project"), { recursive: true });
  writeFileSync(join(root, "project", "pipeline-state.json"), JSON.stringify({
    continuity: { runtime: { humanFacingLanguage: "de" } },
  }));
  assert.equal(resolveRepoSignatureLanguage(root), "de", "neutral project/pipeline-state.json without .claude/pipeline-state.json resolves to 'de'");

  const en = cardModule.signatureHandoverPurpose({ kind: "feature-acceptance", language: "en", triageReceipts: H_RECEIPTS });
  const de = cardModule.signatureHandoverPurpose({ kind: "feature-acceptance", language: "de", triageReceipts: H_RECEIPTS });
  assert.match(en.text, /SECURITY DISMISSALS ACCEPTED BY THIS SIGNATURE/u);
  assert.match(de.text, /MIT DIESER SIGNATUR AKZEPTIERTE SICHERHEITS-AUSNAHMEN/u);
  const fixedOnly = cardModule.signatureHandoverPurpose({
    kind: "feature-acceptance",
    language: "en",
    triageReceipts: [{ findingId: `sf-${"c".repeat(16)}`, rule: "r", path: "src/x.js", decision: "fixed", reason: "patched" }],
  });
  assert.doesNotMatch(fixedOnly.text, /SECURITY DISMISSALS ACCEPTED BY THIS SIGNATURE/u);
});

test("C93-W2-3B GAP-8a: signatureHandoverPurpose normalizes de-* and de_* locales to German and non-de locales to English", () => {
  const expectedDe = cardModule.signatureHandoverPurpose({ kind: "feature-acceptance", language: "de" });
  const expectedEn = cardModule.signatureHandoverPurpose({ kind: "feature-acceptance", language: "en" });
  for (const locale of ["de", "de-DE", "de_AT", "DE", "de-ch"]) {
    const actual = cardModule.signatureHandoverPurpose({ kind: "feature-acceptance", language: locale });
    assert.equal(actual.language, "de", `expected 'de' for ${locale}`);
    assert.equal(actual.text, expectedDe.text, `expected German text for ${locale}`);
  }
  for (const locale of ["en", "en-US", "fr", "", null, undefined]) {
    const actual = cardModule.signatureHandoverPurpose({ kind: "feature-acceptance", language: locale });
    assert.equal(actual.language, "en", `expected 'en' for ${String(locale)}`);
    assert.equal(actual.text, expectedEn.text, `expected English text for ${String(locale)}`);
  }
});

test("C94-1: mini critic waiver disposition closed shape, validation, ordering, terminal lines, and bilingual handover purpose", () => {
  assert.equal(ccd.MINI_CRITIC_WAIVER_ROUTE, "po-waived-mini");
  assert.equal(ccd.MINI_CRITIC_WAIVER_REASON, "po-waived-mini-critical-surface");
  assert.deepEqual(ccd.MINI_CRITIC_WAIVER_TRIGGERS, ["architecture", "guardrails", "security", "critical-zones"]);
  assert.deepEqual(ccd.CRITIC_DISPOSITION_ROUTES, ["native-isolated", "instruction-bound-fallback", "caller-authored"]);
  assert.equal(typeof ccd.isMiniCriticWaiverDisposition, "function");
  assert.equal(typeof ccd.buildMiniCriticWaiverDisposition, "function");

  const waiver = ccd.buildMiniCriticWaiverDisposition({
    triggers: ["security", "architecture", "security"],
    triggeredPaths: ["src/z.mjs", "src/auth/a.mjs", "src/z.mjs"],
  });
  assert.deepEqual(Object.keys(waiver), ["schema", "route", "reason", "profile", "triggers", "triggeredPaths", "totalTriggeredPaths"]);
  assert.equal(waiver.schema, ccd.CRITIC_DISPOSITION_SCHEMA);
  assert.equal(waiver.route, "po-waived-mini");
  assert.equal(waiver.reason, "po-waived-mini-critical-surface");
  assert.equal(waiver.profile, "mini");
  assert.deepEqual(waiver.triggers, ["architecture", "security"]);
  assert.deepEqual(waiver.triggeredPaths, ["src/auth/a.mjs", "src/z.mjs"]);
  assert.equal(waiver.totalTriggeredPaths, 2);
  assert.equal(ccd.isMiniCriticWaiverDisposition(waiver), true);
  assert.equal(ccd.isCriticDisposition(waiver), true);

  const shuffled = {
    totalTriggeredPaths: waiver.totalTriggeredPaths,
    triggeredPaths: waiver.triggeredPaths,
    triggers: waiver.triggers,
    profile: waiver.profile,
    reason: waiver.reason,
    route: waiver.route,
    schema: waiver.schema,
  };
  assert.equal(ccd.isMiniCriticWaiverDisposition(shuffled), true);
  assert.deepEqual(Object.keys(ccd.orderedCriticDisposition(shuffled)), Object.keys(waiver));
  assert.equal(ccd.sameCriticDisposition(waiver, shuffled), true);
  assert.equal(ccd.sameCriticDisposition(waiver, { ...waiver, totalTriggeredPaths: 3 }), false);

  // Truncation at 12 paths with 15 inputs
  const fifteen = Array.from({ length: 15 }, (_, i) => `src/auth/file-${String(i).padStart(2, "0")}.mjs`);
  const truncated = ccd.buildMiniCriticWaiverDisposition({ triggers: ["security"], triggeredPaths: fifteen });
  assert.equal(truncated.triggeredPaths.length, 12);
  assert.equal(truncated.totalTriggeredPaths, 15);
  assert.equal(ccd.isMiniCriticWaiverDisposition(truncated), true);

  // Reject invalid waiver shapes and ensure 8-key reduced-assurance shape stays closed
  for (const bad of [
    { ...waiver, extra: true },
    (({ profile: _p, ...rest }) => rest)(waiver),
    { ...waiver, route: "caller-authored" },
    { ...waiver, reason: "no-source-return" },
    { ...waiver, profile: "feature" },
    { ...waiver, triggers: [] },
    { ...waiver, triggers: ["security", "architecture"] },
    { ...waiver, triggers: ["unknown"] },
    { ...waiver, triggeredPaths: ["src/b.mjs", "src/a.mjs"] },
    { ...waiver, triggeredPaths: ["/abs/path.mjs"] },
    { ...waiver, triggeredPaths: ["../escape.mjs"] },
    { ...waiver, triggeredPaths: ["src\\win.mjs"] },
    { ...waiver, triggeredPaths: ["src/\u0000bad.mjs"] },
    { ...waiver, triggeredPaths: [`src/${"a".repeat(200)}.mjs`] },
    { ...waiver, totalTriggeredPaths: 1 },
    { ...waiver, totalTriggeredPaths: 10000 },
    { ...D1_DISPOSITION, route: "po-waived-mini" },
    { ...D1_DISPOSITION, reason: "po-waived-mini-critical-surface" },
  ]) {
    assert.equal(ccd.isMiniCriticWaiverDisposition(bad), false);
    assert.equal(ccd.isCriticDisposition(bad), false);
  }

  // Signing-terminal lines (including truncated count)
  const lines = ccd.criticDispositionLines(truncated);
  assert.ok(lines.includes("Critic: WAIVED BY PO (mini profile — no independent Critic review ran)"));
  assert.ok(lines.some((line) => line.includes("security")));
  assert.ok(lines.some((line) => line.includes("15") && line.includes("and 3 more")));
  assert.ok(lines.includes("Deterministic checks still enforced: candidate Verify, Security-Scan, SBOM"));
  assert.ok(lines.includes("signing this acceptance consciously waives independent Critic review for this mini feature"));
  assert.doesNotMatch(lines.join("\n"), /\b\d+\s*(?:min|minute|minutes|hour|hours|sec|seconds)\b/iu);

  // Sentences and signatureHandoverPurpose in en & de
  for (const language of ["en", "de"]) {
    const sentence = ccd.criticDispositionSentence(truncated, language);
    assert.match(sentence, /po-waived-mini/u);
    assert.match(sentence, /15/u);
    assert.doesNotMatch(sentence, /\b\d+\s*(?:min|minute|minutes|hour|hours|sec|seconds|Minuten|Stunden)\b/iu);

    const shortWaiver = ccd.buildMiniCriticWaiverDisposition({ triggers: ["security"], triggeredPaths: ["src/auth/a.mjs"] });
    const purpose = cardModule.signatureHandoverPurpose({ kind: "feature-acceptance", language, criticDisposition: shortWaiver });
    assert.match(purpose.text, /po-waived-mini/u);
    assert.match(purpose.text, /src\/auth\/a\.mjs/u);
    assert.equal(purpose.lines.every((line) => line.length > 0 && line.length <= 72), true, `${language}: lines fit 72 columns`);
    assert.doesNotMatch(purpose.text, /undefined|\bnull\b|NaN|<[a-z-]+>/u);
    if (language === "en") assert.doesNotMatch(purpose.text, /\b(Sie|Ihr|nicht|und)\b/u);
    else assert.match(purpose.text, /Sie|Ihr/u);
  }
});
