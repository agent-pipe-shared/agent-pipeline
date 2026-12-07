// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { registerTestCaseCompletion } from "./test-case-completion.mjs";
import { openSync as openCompletionDescriptor } from "node:fs";
import { parseArchitectureDesign } from "./architecture-design.mjs";
import { renderArchitectureDesignSkeleton, renderDesignTraceabilitySkeleton, hasGeneratedCriterionPlaceholder, stagingDesignAuthoringMarkers, stagingDesignNeedsAuthoring, compactActionReadback } from "./design-authoring.mjs";
import { createHash } from "node:crypto";
import { inspectSpecCriterionRows, parseAcceptedCriticCriterion, scanAcceptedCriterionRows } from "./critic-accepted-contract.mjs";
import { devNull } from "node:os";
import { readFileSync } from "node:fs";
const completionCases = [];
function test(name, optionsOrRun, possibleRun) {
  const options = typeof optionsOrRun === "function" ? {} : optionsOrRun ?? {};
  const run = typeof optionsOrRun === "function" ? optionsOrRun : possibleRun;
  if (typeof name !== "string" || typeof run !== "function") throw new TypeError("invalid callback registration");
  const entry = { id: "DAU" + String(completionCases.length + 1).padStart(3, "0"), name, run };
  if (options.skip === true) entry.mode = "skip";
  completionCases.push(entry);
}

// AC-108 (candidate 33, C33-AFG): the design guidance states the module cut rule and the size facts as judgements with the way to calibrate them.
// Each text carries a passage that opens with "Cut rule and size facts"; the passage is read from that anchor to the end of the text (the first number of the passage is what the judgement marker must precede).
function assertCutRuleAndSizeFacts(label, text) {
  const flat = text.replace(/\s+/gu, " ");
  const at = flat.search(/cut rule and size facts/iu);
  assert.ok(at >= 0, `${label} carries the passage "Cut rule and size facts"`);
  const passage = flat.slice(at);
  assert.ok(passage.search(/judgements?\b/iu) >= 0 && passage.search(/judgements?\b/iu) < passage.search(/\d/u), `${label}: the word judgement comes before the first number of the passage`);
  assert.match(passage, /calibrat/iu, `${label} names how to calibrate`);
  assert.match(passage, /one responsibility/iu, `${label} states what makes a module`);
  assert.match(passage, /domain seam/iu, `${label} cuts along a domain seam`);
  assert.match(passage, /interface[^.]*internals|internals[^.]*interface/iu, `${label} separates the public interface from the internals`);
  assert.match(passage, /only the touched module/iu, `${label} says how many modules an agent's map holds in use`);
  assert.match(passage, /one dispatch per touched module/iu, `${label} cuts a cross-module feature into dispatches`);
  assert.match(passage, /provider before (?:its )?consumers?/iu, `${label} orders provider before consumer`);
  assert.match(passage, /64 KiB/u, `${label} names the read page in bytes`);
  assert.match(passage, /2,000 lines/u, `${label} names the read page in lines`);
  assert.match(passage, /over (?:the project's line bound \(default )?1000 lines/u, `${label} names the line finding`);
  assert.match(passage, /bytes and context cost[^.]*(?:do not block|never block)/iu, `${label} says bytes and context cost do not block`);
}

test("authoring skeleton uses the actual architecture contract and remains visibly draft", () => {
  const text = renderArchitectureDesignSkeleton();
  assert.match(text, /DRAFT TEMPLATE/u);
  assert.throws(() => parseArchitectureDesign(text), /ARCHITECTURE-DESIGN-AUTHORING-INCOMPLETE/u);
  // The skeleton comment is one line, still starts with the draft sentence the markers key on, and carries the cut rule and the size facts.
  const comment = /^<!-- DRAFT TEMPLATE:[^\n]*-->\n/u.exec(text)?.[0] ?? "";
  assert.ok(comment.startsWith("<!-- DRAFT TEMPLATE: replace every REPLACE value and all example paths."), "the draft sentence is unchanged");
  assertCutRuleAndSizeFacts("the skeleton comment", comment);
  // A draft written from the OLD skeleton (comment without the passage) stays valid: still a draft until authored, and the parser reads it once authored.
  const oldComment = "<!-- DRAFT TEMPLATE: replace every REPLACE value and all example paths. Split modules as needed: cut one module per separable responsibility, a part that two people could build without talking to each other, each with its own ownedPaths, publicContracts and verificationEntryPoints; a single module means no slice can run in parallel. The disposition records a proposal for the final signed design; this template grants no approval. Decisions to record: for every decision that needs an ADR, name its title, trigger and ADR path (docs/adr/NNNN-title.md) in the adrReferences of the module it concerns; classic triggers are module boundaries, data keeping, offline and error strategy, and a security trade-off. -->\n";
  const oldDraft = oldComment + text.slice(comment.length);
  assert.equal(stagingDesignNeedsAuthoring(oldDraft, ""), true);
  assert.equal(parseArchitectureDesign(oldDraft.replace(oldComment, "").replace(/REPLACE: /gu, "Authored: ")).modules[0].id, "application");
  const authored = text.replace(/^<!-- DRAFT TEMPLATE:[^\n]*-->\n/u, "").replace(/REPLACE: /gu, "Authored: ");
  const parsed = parseArchitectureDesign(authored);
  assert.equal(parsed.modules[0].id, "application");
  assert.deepEqual(parsed.baseline.acceptedViolations, []);
  assert.deepEqual(parsed.modules[0].verificationEntryPoints, ["tests/application.test.mjs"]);
  assert.match(parsed.disposition.rationale, /Authored/u);
  assert.match(renderDesignTraceabilitySkeleton(), /WHEN <trigger>.*SHALL/u);
});
test("the skeleton asks for the decisions to record (title, trigger, ADR path) and the readiness reviewer asks about them, never blocking", () => {
  const text = renderArchitectureDesignSkeleton();
  assert.match(text, /decisions to record/iu);
  for (const trigger of [/module boundaries/iu, /data keeping/iu, /offline and error strategy/iu, /security trade-off/iu]) assert.match(text, trigger);
  assert.match(text, /title, trigger and ADR path/iu);
  assert.match(text, /adrReferences/u);
  assert.equal(stagingDesignNeedsAuthoring(text, ""), true);
  const authored = text.replace(/^<!-- DRAFT TEMPLATE:[^\n]*-->\n/u, "").replace(/REPLACE: /gu, "Authored: ");
  assert.deepEqual(parseArchitectureDesign(authored).modules[0].adrReferences, []);
  const reviewer = readFileSync(new URL("../agents/readiness-reviewer.md", import.meta.url), "utf8");
  assert.match(reviewer, /Decisions to record/u);
  assert.match(reviewer, /architecture-decision/u);
  assert.match(reviewer, /question[^.]*never a block/iu);
  // AC-108 (C33-AFG): the design course and the PRD template carry the same cut rule and size facts; the reviewer's agent definition is not part of this change.
  assertCutRuleAndSizeFacts("the design course", readFileSync(new URL("../skills/pipeline-start/references/design-course.md", import.meta.url), "utf8"));
  assertCutRuleAndSizeFacts("the PRD template", readFileSync(new URL("../../../templates/prd.md", import.meta.url), "utf8"));
});
test("compact readback retains executable recovery and digests without copying design contents", () => {
  const action = { kind: "command", argv: ["inspect"] };
  const result = compactActionReadback({schema:"example.v1",status:"pending",nextAction:action,
    intentSha256:"a".repeat(64),requestPath:"scratch/request.json",designInput:"x".repeat(50000),plan:{designInput:"private"}});
  assert.equal(result.nextAction, action);
  assert.equal(result.intentSha256, "a".repeat(64));
  assert.equal(result.requestPath, "scratch/request.json");
  assert.equal(Object.hasOwn(result,"designInput"), false);
  assert.equal(Object.hasOwn(result,"plan"), false);
});

test("generated criterion uses the accepted parser shape while draft and legacy ids remain unapproved", () => {
  const draft = renderDesignTraceabilitySkeleton();
  assert.equal(hasGeneratedCriterionPlaceholder(draft), true);
  assert.equal(hasGeneratedCriterionPlaceholder("## Acceptance criteria\n- AC-01: WHEN <trigger>, the system SHALL <observable result>.\n"), true);
  assert.equal(hasGeneratedCriterionPlaceholder("## Notes\n\nThe example says WHEN <trigger>, the system SHALL <observable result>.\n"), false);
  assert.equal(hasGeneratedCriterionPlaceholder("## Acceptance criteria\n\n> - AC-01: WHEN <trigger>, the system SHALL <observable result>.\n"), false);
  assert.equal(hasGeneratedCriterionPlaceholder("## Notes\n\n| AC-1 | WHEN <trigger>, the system SHALL <observable result>. | quoted example |\n"), false);
  for (const heading of ["## Acceptance requirements — project", "## Abnahmeanforderungen"]) {
    const variant = draft.replace("## Acceptance criteria", heading);
    assert.deepEqual(scanAcceptedCriterionRows(variant).filter(row => row.normative).map(row => row.id), ["AC-1"]);
    assert.equal(hasGeneratedCriterionPlaceholder(variant), true, heading);
  }
  const nested = draft.replace("## Acceptance criteria\n", "## Acceptance criteria\n\n### Delivery flow\n");
  assert.deepEqual(scanAcceptedCriterionRows(nested).filter(row => row.normative).map(row => row.id), ["AC-1"]);
  assert.equal(hasGeneratedCriterionPlaceholder(nested), true);
  const excluded = draft.replace("## Acceptance criteria\n", "## Acceptance criteria\n\n### Notes\n");
  assert.deepEqual(scanAcceptedCriterionRows(excluded).filter(row => row.normative).map(row => row.id), []);
  assert.equal(hasGeneratedCriterionPlaceholder(excluded), false);
  const legacyNested = "## Acceptance requirements — project\n\n### Delivery flow\n- AC-01: WHEN <trigger>, the system SHALL <observable result>.\n";
  assert.equal(hasGeneratedCriterionPlaceholder(legacyNested), true);
  assert.deepEqual(inspectSpecCriterionRows(draft), { ok: true, located: ["AC-1"] });
  const rows = scanAcceptedCriterionRows(draft).filter(row => row.normative);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, "AC-1");
  assert.equal(rows[0].text, "WHEN <trigger>, the system SHALL <observable result>.");
  const malformed = draft.replace("| AC-1 |", "| AC-01 |");
  assert.equal(inspectSpecCriterionRows(malformed).code, "CAC-CRITERION-UNSUPPORTED");
  assert.match(inspectSpecCriterionRows(malformed).message, /\| # \| Criterion \| Evidence \|.*\| AC-1 \| WHEN/u);
  const badHeader = draft.replace("| # | Criterion | Evidence |", "| ID | Criterion | Evidence |");
  assert.equal(inspectSpecCriterionRows(badHeader).code, "CAC-CRITERION-UNSUPPORTED");

  const authored = draft.replace("WHEN <trigger>, the system SHALL <observable result>.",
    "The package must receive a PASS verdict from an independent Critic before acceptance.")
    .replaceAll("REPLACE: ", "Authored: ");
  assert.equal(hasGeneratedCriterionPlaceholder(authored), false);
  assert.deepEqual(inspectSpecCriterionRows(authored), { ok: true, located: ["AC-1"] });
  const row = scanAcceptedCriterionRows(authored).find(item => item.id === "AC-1");
  const bytes = Buffer.from(authored);
  const hash = value => createHash("sha256").update(value).digest("hex");
  const sourcePath = "specs/synthetic/spec.md";
  const sourceSha256 = hash(bytes);
  const result = parseAcceptedCriticCriterion({ sourceBytes: bytes,
    locator: { schema: "pipeline.critic-criterion-locator.v1", sourcePath, sourceSha256, criterionId: "AC-1",
      startByte: row.startByte, endByte: row.endByte, excerptSha256: hash(bytes.subarray(row.startByte, row.endByte)) },
    packageContext: { featureId: "synthetic", sourceBindings: [{ path: sourcePath, sha256: sourceSha256, role: "spec" }] } });
  assert.equal(result.status, "explicit-actual-independent-pass");
});

test("staging authoring distinguishes generated placeholders from reviewed source", () => {
  assert.equal(stagingDesignNeedsAuthoring(renderArchitectureDesignSkeleton(), renderDesignTraceabilitySkeleton()), true);
  assert.equal(stagingDesignNeedsAuthoring("# Product brief\nReviewed goals.\n", "## Acceptance criteria\n| # | Criterion | Evidence |\n|---|---|---|\n| AC-1 | WHEN submitted, the system SHALL retain sources. | tests/submission.test.mjs |\n"), false);
});

test("AGY18-P1-5: acceptance table cells containing escaped pipes (\\|) parse cleanly with exact byte offsets", () => {
  const spec = "# Spec\n\n## Acceptance criteria\n\n| # | Criterion | Evidence |\n| --- | --- | --- |\n| AC-1 | WHEN input has A \\| B or C \\\\\\| D, the system SHALL keep both. | tests/pipe.test.mjs |\n";
  assert.deepEqual(inspectSpecCriterionRows(spec), { ok: true, located: ["AC-1"] });
  const rows = scanAcceptedCriterionRows(spec).filter((row) => row.normative);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, "AC-1");
  assert.equal(rows[0].text, "WHEN input has A \\| B or C \\\\\\| D, the system SHALL keep both.");
  assert.equal(Buffer.from(spec, "utf8").subarray(rows[0].startByte, rows[0].endByte).toString("utf8"), rows[0].text);
});

// C32 F10 (Claude and Codex greenfield 2026-11-19): both searched the plugin source for the marker that keeps the bind blocked. The labels are derived from the bytes and agree with the signal.
test("the staging markers name what is still draft, per document, and agree with the needs-authoring signal", () => {
  const draftPrd = renderArchitectureDesignSkeleton();
  const draftSpec = renderDesignTraceabilitySkeleton();
  const labels = stagingDesignAuthoringMarkers(draftPrd, draftSpec);
  assert.ok(labels.some(label => label.startsWith("PRD: the `<!-- DRAFT TEMPLATE: replace every REPLACE value")), labels.join("\n"));
  assert.ok(labels.some(label => label.startsWith("PRD: an architecture block value")), labels.join("\n"));
  assert.ok(labels.some(label => label.startsWith("Spec: a table row that still says `REPLACE:")), labels.join("\n"));
  assert.ok(labels.some(label => label.startsWith("Spec: the generated placeholder criterion")), labels.join("\n"));
  const authoredSpec = "## Acceptance criteria\n| # | Criterion | Evidence |\n|---|---|---|\n| AC-1 | WHEN submitted, the system SHALL retain sources. | tests/submission.test.mjs |\n";
  assert.deepEqual(stagingDesignAuthoringMarkers("# Product brief\nReviewed goals.\n", authoredSpec), [], "an authored pair lists nothing");
  for (const [prd, spec] of [[draftPrd, draftSpec], [draftPrd, authoredSpec], ["# Product brief\n", draftSpec], ["# Product brief\n", authoredSpec], [undefined, null]]) {
    assert.equal(stagingDesignNeedsAuthoring(prd, spec), stagingDesignAuthoringMarkers(prd, spec).length > 0, "the signal and the labels never disagree");
  }
});

test("C81-W6: readiness-reviewer blocks unrecorded significant decisions and ADR docs make --selection optional", () => {
  const reviewer = readFileSync(new URL("../agents/readiness-reviewer.md", import.meta.url), "utf8");
  const questionsSection = reviewer.slice(reviewer.indexOf("- **Question:**"), reviewer.indexOf("Say **ready**"));
  assert.doesNotMatch(questionsSection, /a missing ADR/iu);
  assert.match(reviewer, /Blocking finding:[\s\S]*?(?:accepted ADR|bound ADR proposal)/iu);
  assert.match(reviewer, /Decisions to record:[\s\S]*?Blocking finding[\s\S]*?DESIGN-REVIEW-/u);
  assert.match(reviewer, /bind-adr-proposals\.mjs[^\n]*--carrier[^\n]*--draft/u);
  assert.match(reviewer, /\[--selection|<po-selection\.json>[^\n]*optional/iu);

  const skill = readFileSync(new URL("../skills/architecture-decision/SKILL.md", import.meta.url), "utf8");
  assert.match(skill, /bind-adr-proposals\.mjs[^\n]*\[--selection <po-selection>\.json\]/u);
  assert.match(skill, /greenfield[\s\S]*?(?:MUST|must) author ADR drafts[\s\S]*?create-adr\.mjs[\s\S]*?bind-adr-proposals\.mjs/iu);

  const happy = readFileSync(new URL("../skills/pipeline-start/references/happy-path.md", import.meta.url), "utf8");
  assert.match(happy, /bind-adr-proposals\.mjs[^\n]*\[--selection <po-selection\.json>\]/u);
  assert.match(happy, /greenfield[\s\S]*?create-adr\.mjs[\s\S]*?bind-adr-proposals\.mjs/iu);
});

// QG-04: 7 -> 8 (C81-W6 readiness-reviewer blocking ADR check & optional --selection docs).
if (completionCases.length !== 8) throw new Error("case completion count drift: expected 8, got " + completionCases.length);
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openCompletionDescriptor(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({ cases: completionCases, fd: completionFd, maxBytes: 65536 });
