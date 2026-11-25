#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { auditLanguageCanon } from "./check-language-canon.mjs";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(scriptDir, "..", "..");
const script = join(scriptDir, "check-language-canon.mjs");
const marker = "<!-- DE-REFERENCE-BELOW | complete German reader copy -->";
const bilingual = ["README.md", "docs/operating-model.md"];
const englishOnly = ["SETUP.md", "docs/README.md", "docs/overview.md", "docs/usage.md", "docs/migration.md"];

function fixture({ mutate } = {}) {
  const root = mkdtempSync(join(tmpdir(), "language-canon-"));
  for (const path of bilingual) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    const text = `# English authority\n\nEnglish body.\n\n${marker}\n\n# Deutsche Lesefassung\n\nDeutscher Text.\n`;
    writeFileSync(file, mutate ? mutate(path, text) : text);
  }
  writeFileSync(join(root, "PIPELINE_FLOW.md"), mutate
    ? mutate("PIPELINE_FLOW.md", "# English flow\n\nEnglish body.\n\n[Deutsche Lesefassung](PIPELINE_FLOW.de.md)\n")
    : "# English flow\n\nEnglish body.\n\n[Deutsche Lesefassung](PIPELINE_FLOW.de.md)\n");
  writeFileSync(join(root, "PIPELINE_FLOW.de.md"), mutate
    ? mutate("PIPELINE_FLOW.de.md", "# Deutscher Ablauf\n\nDeutscher Text.\n")
    : "# Deutscher Ablauf\n\nDeutscher Text.\n");
  for (const path of englishOnly) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "# English only\n");
  }
  return root;
}

test("Hawkeye audit passes for two embedded translations and the linked German flow", () => {
  assert.deepEqual(auditLanguageCanon(repoRoot), []);
});

test("Hawkeye audit rejects missing, incomplete, and misplaced translation boundaries", () => {
  const root = fixture({
    mutate(path, text) {
      if (path === "README.md") return text.replace(marker, "");
      if (path === "PIPELINE_FLOW.md") return text.replace("](PIPELINE_FLOW.de.md)", "](missing.de.md)");
      if (path === "PIPELINE_FLOW.de.md") return text.replace("# Deutscher Ablauf", "Deutscher Ablauf");
      return text;
    },
  });
  try {
    const findings = auditLanguageCanon(root).join("\n");
    assert.match(findings, /README\.md: expected exactly one DE-REFERENCE-BELOW marker/);
    assert.match(findings, /PIPELINE_FLOW\.md: missing link to the German reader copy/);
    assert.match(findings, /PIPELINE_FLOW\.de\.md: complete German reader copy is missing/);
    writeFileSync(join(root, "SETUP.md"), `# English only\n\n${marker}\n`);
    assert.match(auditLanguageCanon(root).join("\n"), /SETUP\.md: English-only user document contains a German reference marker/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Hawkeye language scope is fixed to the maintained embedded and linked translations", () => {
  const source = readFileSync(script, "utf8");
  assert.match(source, /const bilingualFrontDoors = \["README\.md", "docs\/operating-model\.md"\]/);
  assert.match(source, /const splitTranslation = \{ english: "PIPELINE_FLOW\.md", german: "PIPELINE_FLOW\.de\.md" \}/);
  assert.match(source, /const englishOnlyUserDocs = \["SETUP\.md", "docs\/README\.md", "docs\/overview\.md", "docs\/usage\.md", "docs\/migration\.md"\]/);
});

test("the complete German Operating Model copy retains its boundary-aware Verify and QG-13 Critic batch budget", () => {
  const text = readFileSync(join(repoRoot, "docs", "operating-model.md"), "utf8");
  const [english, german] = text.split("<!-- DE-REFERENCE-BELOW", 2);
  assert.ok(german, "expected the complete German reader-copy boundary");
  assert.match(english, /Verify is boundary-aware \(ADR-0081\)/);
  assert.match(german, /Verify ist grenzbewusst \(ADR-0081\)/);
  // Restated N33c (D190): the English text states one full review, then correction-diff reviews until genuine PASS or an explicit PO
  // decision, with no count. Restated candidate 29d: the German translation pass (29b C14) followed D190, so the German copy is pinned
  // to the same rule as the English one: one full review, then correction-diff reviews, no round count, and no "at most four" line.
  assert.match(english, /one full independent Critic review and correction-diff reviews until genuine PASS or an explicit PO decision/);
  assert.doesNotMatch(english, /Four Critic calls total is the maximum/);
  assert.match(german, /eine vollständige unabhängige Critic-Prüfung und Prüfungen des\s+Korrektur-Diffs bis zum echten PASS oder zu einer ausdrücklichen\s+PO-Entscheidung \(D190: keine Rundenzahl\)/);
  assert.doesNotMatch(german, /Insgesamt sind höchstens vier/);
});

// Reader course t7-release-070 batch 1, package P3 (AC-118): the Flow guide states the facts the code has today,
// and its German edition never contradicts the English one. The cases come from the findings, not from the new text.
const flowEn = () => readFileSync(join(repoRoot, "PIPELINE_FLOW.md"), "utf8");
const flowDe = () => readFileSync(join(repoRoot, "PIPELINE_FLOW.de.md"), "utf8");

test("the Flow guide keeps all fourteen capability markers, each with its anchor line", () => {
  const markers = [...flowEn().matchAll(/<!-- capability:([a-z0-9-]+) -->\n<a id="capability-\1"><\/a>/g)].map((m) => m[1]);
  assert.equal(markers.length, 14);
  assert.equal(new Set(markers).size, 14);
});

test("the Flow guide points to the review rounds, states that correction-diff rounds have no cap, and the German row follows (3, 36)", () => {
  const en = flowEn();
  const de = flowDe();
  assert.match(en, /docs\/usage\.md#review-rounds/);
  assert.match(en, /no round cap/i);
  assert.match(de, /docs\/usage\.md#review-rounds/);
  assert.match(de, /ADR-0114/);
  assert.match(de, /parallel/i);
  assert.doesNotMatch(de, /Derselbe Owner für alle Befunde/);
});

test("the Flow guide defines V3 and the Advisor and says who confirms the profile (24, 25, 26, 27)", () => {
  const en = flowEn();
  assert.match(en, /\bV3 is\b/);
  assert.match(en, /\*\*Advisor\*\*[^]*?never a gate/);
  assert.match(en, /readiness reviewer/i);
  assert.match(en, /you confirm[^]{0,200}design approval/i);
  assert.doesNotMatch(en, /Four terms prevent most confusion/);
  assert.match(flowDe(), /V3 ist/);
});

test("the Flow guide moves the skills paragraph toward section 5 and names the Verify modes (28, 30)", () => {
  const en = flowEn();
  assert.ok(en.indexOf("capability:session-and-delivery-skills") > en.indexOf("## 5. Close deliberately"));
  assert.match(en, /Verify — mandatory[^\n]*`work`/);
  assert.match(en, /Final Verify — mandatory[^\n]*`candidate`/);
});

test("the Flow guide makes acceptance fixed and shows the push step with its pointer (31, 32)", () => {
  const en = flowEn();
  const de = flowDe();
  assert.doesNotMatch(en, /Human acceptance required\?/);
  assert.doesNotMatch(en, /Calibration or stakes require final acceptance/);
  assert.doesNotMatch(de, /Menschliche Abnahme erforderlich\?/);
  assert.doesNotMatch(de, /Kalibrierung oder Stakes finale Abnahme verlangen/);
  assert.match(en, /docs\/usage\.md#push-approval/);
  assert.match(de, /docs\/usage\.md#push-approval/);
  assert.doesNotMatch(en, /Maintainer reference only/);
  assert.match(en, /\| Push/);
});

test("the Flow guide shortens the channel and handover paragraphs, defines AFK and retargets the Sprint pointer (33, 34, 35)", () => {
  const en = flowEn();
  assert.doesNotMatch(en, /non-exact/);
  assert.doesNotMatch(en, /Availability is read-only information/);
  assert.match(en, /SETUP\.md#update-channels/);
  assert.match(en, /AFK \(away from keyboard\)/);
  assert.doesNotMatch(en, /promotion\. See \[parallel work\]/);
});
