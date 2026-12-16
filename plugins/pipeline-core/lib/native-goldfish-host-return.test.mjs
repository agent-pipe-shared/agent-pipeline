// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { registerTestCaseCompletion } from "./test-case-completion.mjs";
import { createHash } from "node:crypto";
import { mkdtempSync, openSync, rmSync } from "node:fs";
import { tmpdir, devNull } from "node:os";
import { join } from "node:path";
import { NATIVE_GOLDFISH_BRIEFING_SCHEMA, NATIVE_GOLDFISH_CODEX_BRIEFING_SCHEMA, NATIVE_GOLDFISH_RETURN_SCHEMA,
  NATIVE_GOLDFISH_BRANCH_DIRECTIVE, NATIVE_GOLDFISH_DIRECTIVE_PREFIX, NATIVE_GOLDFISH_HOST_DIRECTIVE, observeClaudeGoldfishReturn, observeCodexGoldfishReturn, parseNativeGoldfishBriefing,
  validateNativeGoldfishFinal, validateItemDeliveryBriefing } from "./native-goldfish-host-return.mjs";

const { testFirstEvidenceParagraph } = await import("./dispatch-briefing-build.mjs");
const SHA = (text) => createHash("sha256").update(text).digest("hex");
const binding = { schema: NATIVE_GOLDFISH_BRIEFING_SCHEMA, dispatchId: "NATIVE-RETURN-1",
  candidateCommit: "a".repeat(40), candidateTree: "b".repeat(40),
  runner: "claude",
  role: "pipeline-core:goldfish-implementor", agentType: "goldfish-implementor",
  model: "claude-sonnet-5", effort: "medium", rulesetSha: "c".repeat(64),
  allowedPaths: ["src/change.mjs"],
  criticDecision: { schema: "pipeline.critic-required-decision.v1",
    trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 1, riskClass: "medium", riskFlag: false,
      diff: { mechanical: false, architecture: true, guardrails: false, security: false } }, appliedRow: "T1" } };
const final = { schema: NATIVE_GOLDFISH_RETURN_SCHEMA, dispatchId: binding.dispatchId,
  candidateCommit: binding.candidateCommit, outcome: "succeeded", report: "Implemented and verified.",
  changedPaths: ["src/change.mjs"] };
const finalText = JSON.stringify(final);
const claudePending = { runner: "claude", sessionId: "session-1", toolUseId: "tool-use-1", binding };
const codexBinding = { ...binding, runner: "codex" };
const { agentType: _legacyAgentType, ...bindingWithoutNativeAlias } = binding;
const codexWorkerBinding = { ...bindingWithoutNativeAlias, schema: NATIVE_GOLDFISH_CODEX_BRIEFING_SCHEMA, runner: "codex",
  nativeAgentType: "worker" };
const codexPending = { runner: "codex", sessionId: "session-1", agentId: "agent-1", binding: codexBinding };

const cases = [
  ["NGHR01 parses one closed host briefing binding and rejects duplicate markers", () => {
    const prompt = `briefing\n<!-- pipeline-native-goldfish-host-commit:v1\n${JSON.stringify(binding)}\n-->\n${NATIVE_GOLDFISH_HOST_DIRECTIVE}\nrest`;
    assert.deepEqual(parseNativeGoldfishBriefing(prompt), { ok: true, code: "NGHR-BRIEFING-VALID", binding });
    assert.equal(parseNativeGoldfishBriefing(`${prompt}\n${prompt}`).code, "NGHR-BRIEFING-MARKER");
  }],
  ["NGHR02 rejects malformed runner, model, candidate, scope and duplicate-key briefing metadata", () => {
    for (const change of [
      { role: "pipeline-core:critic" }, { agentType: "goldfish-mechanic" },
      { model: "" }, { candidateTree: "bad" }, { allowedPaths: ["../outside"] },
      { allowedPaths: ["src/change.mjs", "src/change.mjs"] },
    ]) {
      const prompt = `<!-- pipeline-native-goldfish-host-commit:v1\n${JSON.stringify({ ...binding, ...change })}\n-->\n${NATIVE_GOLDFISH_HOST_DIRECTIVE}`;
      assert.equal(parseNativeGoldfishBriefing(prompt).ok, false);
    }
    assert.equal(parseNativeGoldfishBriefing(`<!-- pipeline-native-goldfish-host-commit:v1\n{"schema":"${binding.schema}","schema":"forged"}\n-->\n${NATIVE_GOLDFISH_HOST_DIRECTIVE}`).code, "NGHR-BRIEFING-JSON");
  }],
  ["NGHR03 admits only one successful JSON return bound to dispatch, candidate and allowed paths", () => {
    const admitted = validateNativeGoldfishFinal(finalText, { binding });
    assert.equal(admitted.ok, true, admitted.code);
    assert.equal(admitted.final.reportSha256, SHA(final.report));
    for (const change of [
      { dispatchId: "OTHER" }, { candidateCommit: "d".repeat(40) },
      { outcome: "blocked", changedPaths: [] }, { changedPaths: ["src/change.mjs", "outside.txt"] },
      { changedPaths: ["../outside"] }, { extra: true },
    ]) assert.equal(validateNativeGoldfishFinal(JSON.stringify({ ...final, ...change }), { binding }).ok, false);
    assert.equal(validateNativeGoldfishFinal(`\`${finalText}\``, { binding }).code, "NGHR-FINAL-JSON");
    assert.equal(validateNativeGoldfishFinal(`{"schema":"${final.schema}","schema":"forged"}`, { binding }).code, "NGHR-FINAL-JSON");
    // Candidate 21b (Claude greenfield): one fence around the whole message is the same return; prose, a second block or a broken fence still fail closed.
    const plain = validateNativeGoldfishFinal(finalText, { binding });
    for (const wrapped of [`\`\`\`json\n${finalText}\n\`\`\``, `\`\`\`\n${finalText}\n\`\`\`\n`, `\n\`\`\`json\r\n${finalText}\r\n\`\`\`  \n`]) {
      const admitted = validateNativeGoldfishFinal(wrapped, { binding });
      assert.equal(admitted.ok, true, admitted.code);
      assert.equal(admitted.final.resultSha256, plain.final.resultSha256, "the fence changes nothing about the bound result");
      assert.equal(admitted.final.reportSha256, plain.final.reportSha256);
    }
    for (const refused of [
      `Here is the result:\n\`\`\`json\n${finalText}\n\`\`\``,
      `\`\`\`json\n${finalText}\n\`\`\`\nDone.`,
      `\`\`\`json\n${finalText}\n\`\`\`\n\`\`\`json\n${finalText}\n\`\`\``,
      `\`\`\`json\n${finalText}`,
      `\`\`\`json ${finalText} \`\`\``,
      `\`\`\`js\n${finalText}\n\`\`\``,
    ]) assert.equal(validateNativeGoldfishFinal(refused, { binding }).code, "NGHR-FINAL-JSON", refused.slice(0, 40));
    const fencedOther = validateNativeGoldfishFinal(`\`\`\`json\n${JSON.stringify({ ...final, dispatchId: "OTHER" })}\n\`\`\``, { binding });
    assert.equal(fencedOther.ok, false, "the binding is checked on the unwrapped object exactly as on a plain one");
  }],
  ["NGHR04 Claude Task/Agent return requires exact tool/session correlation, successful completion and stable resolved model", () => {
    const input = { hook_event_name: "PostToolUse", tool_name: "Task", tool_use_id: "tool-use-1",
      session_id: "session-1", tool_response: { status: "completed", resolvedModel: binding.model,
        modelsUsed: [binding.model], content: [{ type: "text", text: finalText }] } };
    const observed = observeClaudeGoldfishReturn(input, claudePending);
    assert.equal(observed.ok, true, observed.code);
    assert.equal(observed.runner, "claude");
    assert.equal(observeClaudeGoldfishReturn({ ...input, tool_name: "Agent" }, claudePending).ok, true);
    assert.equal(observeClaudeGoldfishReturn({ ...input, tool_use_id: "other" }, claudePending).ok, false);
    assert.equal(observeClaudeGoldfishReturn({ ...input, tool_response: { ...input.tool_response, resolvedModel: "other-model" } }, claudePending).code, "NGHR-CLAUDE-RETURN-MODEL");
    assert.equal(observeClaudeGoldfishReturn({ ...input, tool_response: { ...input.tool_response, modelsUsed: [binding.model, "other-model"] } }, claudePending).code, "NGHR-CLAUDE-MODEL-SWITCH");
    assert.equal(observeClaudeGoldfishReturn({ ...input, tool_response: { ...input.tool_response, status: "error" } }, claudePending).ok, false);
  }],
  ["NGHR05 Codex return requires the exact prior start-stop agent and session binding", () => {
    const input = { hook_event_name: "SubagentStop", session_id: "session-1", agent_id: "agent-1",
      agent_type: codexBinding.agentType, model: codexBinding.model, last_assistant_message: finalText };
    const observed = observeCodexGoldfishReturn(input, codexPending);
    assert.equal(observed.ok, true, observed.code);
    assert.equal(observed.assurance, "host-observed-subagent-start-stop-and-session-route");
    assert.equal(observeCodexGoldfishReturn({ ...input, agent_id: "other" }, codexPending).ok, false);
    assert.equal(observeCodexGoldfishReturn({ ...input, session_id: "other" }, codexPending).ok, false);
    assert.equal(observeCodexGoldfishReturn({ ...input, agent_type: "critic" }, codexPending).ok, false);
    assert.equal(observeCodexGoldfishReturn({ ...input, model: "other-model" }, codexPending).ok, false);
    assert.equal(observeCodexGoldfishReturn({ ...input, last_assistant_message: "partial" }, codexPending).ok, false);
    // C113: Codex SubagentStop admits typed checkpoint returns (matching Claude SubagentStop), while still rejecting invalid outcomes and followUps on checkpoint.
    const checkpointEmpty = JSON.stringify({ ...final, outcome: "checkpoint", report: "Stopped before edits; continuation card follows.", changedPaths: [] });
    const observedCheckpoint = observeCodexGoldfishReturn({ ...input, last_assistant_message: checkpointEmpty }, codexPending);
    assert.equal(observedCheckpoint.ok, true, observedCheckpoint.code);
    assert.equal(observedCheckpoint.final.outcome, "checkpoint");
    assert.deepEqual(observedCheckpoint.final.changedPaths, []);
    const checkpointWithFollowUps = JSON.stringify({ ...final, outcome: "checkpoint", report: "Checkpoint.", changedPaths: [], followUps: ["note"] });
    assert.equal(observeCodexGoldfishReturn({ ...input, last_assistant_message: checkpointWithFollowUps }, codexPending).code, "NGHR-FINAL-SHAPE");
    const badOutcome = JSON.stringify({ ...final, outcome: "blocked", report: "Blocked.", changedPaths: [] });
    assert.equal(observeCodexGoldfishReturn({ ...input, last_assistant_message: badOutcome }, codexPending).code, "NGHR-FINAL-SHAPE");
  }],
  ["NGHR06 item delivery briefing admits .test.js check files next to .test.mjs and .test.cjs, nothing else", () => {
    const locator = { schema: "pipeline.critic-criterion-locator.v1", sourcePath: "specs/unit/spec.md", sourceSha256: "a".repeat(64),
      criterionId: "AC-1", startByte: 10, endByte: 20, excerptSha256: "b".repeat(64) };
    const briefing = path => ({ schema: "pipeline.item-delivery-briefing.v1", sliceId: "ITEM-AC-1", itemId: "AC-1", criterionLocator: locator,
      checks: [{ id: "check-one", path, dependencies: ["src/change.js", path] }] });
    for (const path of ["src/change.test.mjs", "src/change.test.cjs", "src/change.test.js"])
      assert.equal(validateItemDeliveryBriefing(briefing(path)).ok, true, path);
    for (const path of ["src/change.test.ts", "src/change.js", "src/change.test.json"])
      assert.equal(validateItemDeliveryBriefing(briefing(path)).code, "NGHR-ITEM-DELIVERY-SHAPE", path);
  }],
  ["NGHR07 D31: a checkpoint return validates only where the caller allows it, with the same binding rules", () => {
    const checkpointText = JSON.stringify({ ...final, outcome: "checkpoint", report: "Budget stop; continuation card follows." });
    const admitted = validateNativeGoldfishFinal(checkpointText, { binding, allowCheckpoint: true });
    assert.equal(admitted.ok, true, admitted.code);
    assert.equal(admitted.final.outcome, "checkpoint");
    assert.equal(admitted.final.reportSha256, SHA("Budget stop; continuation card follows."));
    // The default route (foreground PostToolUse) still admits only a success.
    assert.equal(validateNativeGoldfishFinal(checkpointText, { binding }).code, "NGHR-FINAL-SHAPE");
    // Every other field is bound exactly as for a success.
    for (const change of [{ dispatchId: "OTHER" }, { candidateCommit: "d".repeat(40) }, { changedPaths: ["outside.txt"] }, { extra: true }])
      assert.equal(validateNativeGoldfishFinal(JSON.stringify({ ...JSON.parse(checkpointText), ...change }), { binding, allowCheckpoint: true }).ok, false);
  }],
  ["NGHR08 D31: an unknown outcome is refused with the same code even where checkpoints are allowed", () => {
    for (const outcome of ["blocked", "failed", "Checkpoint", ""])
      assert.equal(validateNativeGoldfishFinal(JSON.stringify({ ...final, outcome }), { binding, allowCheckpoint: true }).code, "NGHR-FINAL-SHAPE", outcome);
    assert.equal(validateNativeGoldfishFinal(finalText, { binding, allowCheckpoint: true }).final.outcome, "succeeded");
  }],
  ["NGHR09 D195: the item delivery briefing admits the additive command form {id,path,command,dependencies}; the .test form is unchanged", () => {
    const locator = { schema: "pipeline.critic-criterion-locator.v1", sourcePath: "specs/unit/spec.md", sourceSha256: "a".repeat(64),
      criterionId: "AC-1", startByte: 10, endByte: 20, excerptSha256: "b".repeat(64) };
    const briefing = check => ({ schema: "pipeline.item-delivery-briefing.v1", sliceId: "ITEM-AC-1", itemId: "AC-1", criterionLocator: locator, checks: [check] });
    const good = { id: "check-one", path: "project/pipeline.json", command: "make-check", dependencies: ["src/change.js", "project/pipeline.json"] };
    assert.equal(validateItemDeliveryBriefing(briefing(good)).ok, true);
    for (const bad of [{ ...good, command: "bad id" }, { ...good, command: "" }, { ...good, command: "-x" }, { ...good, command: 7 },
      { id: good.id, command: good.command, dependencies: good.dependencies }, { ...good, path: "/abs/project/pipeline.json" },
      { ...good, dependencies: ["src/change.js"] }, { ...good, extra: true }])
      assert.equal(validateItemDeliveryBriefing(briefing(bad)).code, "NGHR-ITEM-DELIVERY-SHAPE", JSON.stringify(bad));
    // The 3-key form still demands a .test file, with or without a command-looking path.
    assert.equal(validateItemDeliveryBriefing(briefing({ id: "check-one", path: "project/pipeline.json", dependencies: ["project/pipeline.json"] })).code, "NGHR-ITEM-DELIVERY-SHAPE");
    assert.equal(validateItemDeliveryBriefing(briefing({ id: "check-one", path: "src/change.test.mjs", dependencies: ["src/change.test.mjs"] })).ok, true);
  }],
  ["NGHR10 AC-164: NGHR-FINAL-SHAPE names which sub-condition fired in a bounded detail, keeping the code unchanged", () => {
    const two = { ...binding, allowedPaths: ["src/a.mjs", "src/b.mjs"] };
    const run = (change, options = { binding }) => validateNativeGoldfishFinal(JSON.stringify({ ...final, ...change }), options);
    const cases10 = [
      [{ schema: "x" }, "schema"], [{ dispatchId: "OTHER" }, "dispatch-id"], [{ candidateCommit: "d".repeat(40) }, "candidate-commit"],
      [{ outcome: "blocked" }, "outcome"], [{ outcome: "checkpoint" }, "outcome"], [{ report: "  " }, "report-empty"],
      [{ report: 5 }, "report-type"], [{ report: "x".repeat(1024 * 1024 + 1) }, "report-oversize"],
      [{ changedPaths: "src/change.mjs" }, "changed-paths-type"], [{ changedPaths: [] }, "changed-paths-empty"],
      [{ changedPaths: Array.from({ length: 65 }, (_, i) => `src/f${i}.mjs`) }, "changed-paths-too-many"],
      [{ changedPaths: ["../outside"] }, "path-not-normalized"], [{ changedPaths: ["src/change.mjs", "src/change.mjs"] }, "paths-duplicate"],
      [{ changedPaths: ["outside.txt"] }, "path-outside-allowed"], [{ extra: true }, "fields"],
    ];
    for (const [change, condition] of cases10) {
      const result = run(change);
      assert.equal(result.code, "NGHR-FINAL-SHAPE", condition);
      assert.equal(result.detail?.condition, condition, JSON.stringify(result));
    }
    // C72 W2-S1 (B1, restated by the briefed rule "sort before comparing instead of refusing an unsorted list"): an unsorted list is admitted and sorted.
    const resorted = run({ changedPaths: ["src/b.mjs", "src/a.mjs"] }, { binding: two });
    assert.equal(resorted.ok, true, JSON.stringify(resorted));
    assert.deepEqual(resorted.final.changedPaths, ["src/a.mjs", "src/b.mjs"]);
    // Which paths: only repository-relative ones, at most 5, and a path that is not normalized is never echoed.
    const outside = Array.from({ length: 7 }, (_, i) => `out/f${i}.txt`).sort();
    const named = run({ changedPaths: outside });
    assert.deepEqual(named.detail.paths, outside.slice(0, 5));
    const absolute = run({ changedPaths: ["/home/someone/secret.txt"] });
    assert.equal(absolute.detail.condition, "path-not-normalized");
    assert.equal(JSON.stringify(absolute).includes("/home/someone"), false);
    // The checkpoint outcome is an outcome failure only where it is not allowed.
    assert.equal(run({ outcome: "checkpoint" }, { binding, allowCheckpoint: true }).ok, true);
  }],
  ["NGHR11 AC-239: the return admits one optional closed testFirst block; every other shape is refused as NGHR-FINAL-SHAPE naming the field", () => {
    const red = { command: "node --test src/change.test.mjs", exitCode: 1, evidencePath: "evidence/red-run.txt" };
    const good = { red: [red], greenCommand: "node --test src/change.test.mjs" };
    const run = (testFirst) => validateNativeGoldfishFinal(JSON.stringify({ ...final, testFirst }), { binding });
    const admitted = run(good);
    assert.equal(admitted.ok, true, admitted.code);
    assert.deepEqual(admitted.final.testFirst, good);
    // The result digest stays the digest of the return without the block (the observation receipt re-derives it from the record).
    assert.equal(admitted.final.resultSha256, validateNativeGoldfishFinal(finalText, { binding }).final.resultSha256);
    // A return without the key is unchanged: no testFirst on the validated final.
    assert.equal(Object.hasOwn(validateNativeGoldfishFinal(finalText, { binding }).final, "testFirst"), false);
    assert.equal(run({ ...good, red: [red, { ...red, exitCode: -1 }] }).ok, true);
    const refused = [
      [{ ...good, red: [{ ...red, exitCode: 0 }] }, "test-first-red-exit-code"],
      [{ ...good, red: [{ ...red, exitCode: "1" }] }, "test-first-red-exit-code"],
      [{ ...good, red: [] }, "test-first-red-empty"],
      [{ ...good, red: "x" }, "test-first-red-type"],
      [{ ...good, extra: true }, "test-first-fields"],
      [{ red: good.red }, "test-first-fields"],
      [{ ...good, red: [{ ...red, extra: 1 }] }, "test-first-red-fields"],
      [{ ...good, red: [{ ...red, command: "" }] }, "test-first-red-command"],
      [{ ...good, red: [{ ...red, command: "x".repeat(501) }] }, "test-first-red-command"],
      [{ ...good, red: [{ ...red, evidencePath: "/abs/out.txt" }] }, "test-first-red-evidence-path"],
      [{ ...good, red: [{ ...red, evidencePath: "../out.txt" }] }, "test-first-red-evidence-path"],
      [{ ...good, greenCommand: "" }, "test-first-green-command"],
      [{ ...good, greenCommand: 5 }, "test-first-green-command"],
      [null, "test-first-type"], [[], "test-first-type"],
    ];
    for (const [testFirst, condition] of refused) {
      const result = run(testFirst);
      assert.equal(result.code, "NGHR-FINAL-SHAPE", condition);
      assert.equal(result.detail?.condition, condition, JSON.stringify(result));
    }
  }],
  ["NGHR12 C23 (AC-108): a return that is not JSON keeps NGHR-FINAL-JSON and names where the text stopped being JSON, never echoing the text", () => {
    // A valid return cut directly after the report value: no changedPaths, no closing brace (the live failure shape).
    const cut = finalText.slice(0, finalText.indexOf(",\"changedPaths\""));
    const truncated = validateNativeGoldfishFinal(cut, { binding, allowCheckpoint: true });
    assert.equal(truncated.ok, false);
    assert.equal(truncated.code, "NGHR-FINAL-JSON");
    assert.equal(truncated.detail?.condition, "json-truncated", JSON.stringify(truncated));
    assert.equal(truncated.detail.errorMessage, `parse failed at position ${cut.length} of ${cut.length} characters`);
    assert.equal(JSON.stringify(truncated).includes(final.report), false, "the message text never travels in the detail");
    // The same cut inside one whole-message fence: the position is that of the unwrapped text, which is what was parsed.
    const fenced = validateNativeGoldfishFinal(`\`\`\`json\n${cut}\n\`\`\``, { binding });
    assert.equal(fenced.detail?.condition, "json-truncated");
    assert.equal(fenced.detail.errorMessage, `parse failed at position ${cut.length} of ${cut.length} characters`);
    // A syntax error before the end is a syntax error, with its own position; prose has no usable position and says only that.
    const broken = finalText.replace("\"outcome\":", "\"outcome\" ");
    const syntax = validateNativeGoldfishFinal(broken, { binding });
    assert.equal(syntax.code, "NGHR-FINAL-JSON");
    assert.equal(syntax.detail?.condition, "json-syntax", JSON.stringify(syntax));
    assert.match(syntax.detail.errorMessage, new RegExp(`^parse failed at position \\d+ of ${broken.length} characters$`, "u"));
    const prose = validateNativeGoldfishFinal("All done, no JSON here.", { binding });
    assert.equal(prose.code, "NGHR-FINAL-JSON");
    assert.equal(prose.detail?.condition, "json-syntax");
    assert.equal(JSON.stringify(prose).includes("All done"), false);
    // C29 (Glossover K-27): a complete object followed by a closing sentence stays refused, and the detail says so instead of a bare position.
    const trailing = validateNativeGoldfishFinal(`${finalText}\n\nAll checks are green.`, { binding, allowCheckpoint: true });
    assert.equal(trailing.code, "NGHR-FINAL-JSON");
    assert.equal(trailing.detail?.condition, "json-trailing-text", JSON.stringify(trailing));
    assert.match(trailing.detail.errorMessage, new RegExp(`^a complete JSON value ends at character ${finalText.length}; \\d+ characters of other text follow it`, "u"));
    assert.equal(JSON.stringify(trailing).includes("All checks"), false, "the trailing text never travels in the detail");
    // A duplicate key and a text the strict parser refuses although native JSON accepts it are told apart.
    assert.equal(validateNativeGoldfishFinal(`{"schema":"${final.schema}","schema":"forged"}`, { binding }).detail?.condition, "json-duplicate-key");
    assert.equal(validateNativeGoldfishFinal(finalText.replace("Implemented and verified.", "lone\\ud800surrogate"), { binding }).detail?.condition, "json-not-strict");
    // A return that parses never carries a JSON detail, and an empty text is still the input refusal.
    assert.equal(validateNativeGoldfishFinal(finalText, { binding }).ok, true);
    assert.equal(validateNativeGoldfishFinal("", { binding }).code, "NGHR-FINAL-INPUT");
  }],
  ["NGHR13 C23 (AC-108): a wrong field set names the missing and the unexpected keys, bounded; every other shape condition is unchanged", () => {
    const { changedPaths, ...withoutPaths } = final;
    const misspelled = validateNativeGoldfishFinal(JSON.stringify({ ...withoutPaths, changedPath: changedPaths }), { binding });
    assert.equal(misspelled.code, "NGHR-FINAL-SHAPE");
    assert.equal(misspelled.detail.condition, "fields");
    assert.deepEqual(misspelled.detail.missingKeys, ["changedPaths"]);
    assert.deepEqual(misspelled.detail.unexpectedKeys, ["changedPath"]);
    const cutKeys = validateNativeGoldfishFinal(JSON.stringify(withoutPaths), { binding });
    assert.deepEqual(cutKeys.detail, { condition: "fields", missingKeys: ["changedPaths"] });
    const many = validateNativeGoldfishFinal(JSON.stringify({ ...final, k1: 1, k2: 2, k3: 3, k4: 4, k5: 5, k6: 6, k7: 7 }), { binding });
    assert.equal(many.detail.unexpectedKeys.length, 5, "at most 5 keys are named");
    // A JSON value that is no object has no keys to name.
    assert.deepEqual(validateNativeGoldfishFinal("[1]", { binding }).detail, { condition: "fields" });
    assert.deepEqual(validateNativeGoldfishFinal(JSON.stringify({ ...final, dispatchId: "OTHER" }), { binding }).detail, { condition: "dispatch-id" });
  }],
  ["NGHR14 C23: the Agent tool carries only a family alias, so a model of the configured family satisfies the binding and another family does not", () => {
    const familyBinding = (model) => ({ ...claudePending, binding: { ...claudePending.binding, model } });
    const input = (resolvedModel, modelsUsed = [resolvedModel]) => ({ hook_event_name: "PostToolUse", tool_name: "Agent", tool_use_id: "tool-use-1",
      session_id: "session-1", tool_response: { status: "completed", resolvedModel, modelsUsed, content: [{ type: "text", text: finalText }] } });
    const aliasBound = observeClaudeGoldfishReturn(input("claude-sonnet-5-5"), familyBinding("sonnet"));
    assert.equal(aliasBound.ok, true, aliasBound.code);
    assert.equal(aliasBound.resolvedModelDiffers, "claude-sonnet-5-5", "what really ran is reported, never overwritten by the configured value");
    const idBound = observeClaudeGoldfishReturn(input("claude-sonnet-5-5"), familyBinding("claude-sonnet-5-0"));
    assert.equal(idBound.ok, true, idBound.code);
    assert.equal(Object.hasOwn(observeClaudeGoldfishReturn(input("claude-sonnet-5-5"), familyBinding("claude-sonnet-5-5")), "resolvedModelDiffers"), false);
    assert.equal(observeClaudeGoldfishReturn(input("claude-opus-5-5"), familyBinding("sonnet")).code, "NGHR-CLAUDE-RETURN-MODEL");
    assert.equal(observeClaudeGoldfishReturn(input("claude-sonnet-5-5", ["claude-sonnet-5-5", "claude-opus-5-5"]), familyBinding("sonnet")).code, "NGHR-CLAUDE-MODEL-SWITCH");
    assert.equal(observeClaudeGoldfishReturn(input("claude-sonnet-5-5"), familyBinding("no-family-model")).code, "NGHR-CLAUDE-RETURN-MODEL", "a value with no family has only the exact comparison");
  }],
  ["NGHR15 C66 WP-3 (F6): the branch directive is accepted once for the Antigravity runner only; two rule lines, none, a partial quote and the branch rule for another runner are refused", () => {
    const agy = { ...binding, runner: "antigravity" };
    const promptOf = (bound, ...rules) => `briefing\n<!-- pipeline-native-goldfish-host-commit:v1\n${JSON.stringify(bound)}\n-->\n${rules.join("\n")}\nrest`;
    const options = { runners: ["claude", "codex", "antigravity"] };
    assert.equal(parseNativeGoldfishBriefing(promptOf(agy, NATIVE_GOLDFISH_BRANCH_DIRECTIVE), options).ok, true);
    assert.equal(parseNativeGoldfishBriefing(promptOf(agy, NATIVE_GOLDFISH_HOST_DIRECTIVE), options).ok, true);
    assert.equal(parseNativeGoldfishBriefing(promptOf(agy, NATIVE_GOLDFISH_BRANCH_DIRECTIVE, NATIVE_GOLDFISH_HOST_DIRECTIVE), options).code, "NGHR-BRIEFING-DIRECTIVE");
    assert.equal(parseNativeGoldfishBriefing(promptOf(agy, NATIVE_GOLDFISH_BRANCH_DIRECTIVE, NATIVE_GOLDFISH_BRANCH_DIRECTIVE), options).code, "NGHR-BRIEFING-DIRECTIVE");
    assert.equal(parseNativeGoldfishBriefing(promptOf(agy), options).code, "NGHR-BRIEFING-DIRECTIVE");
    assert.equal(parseNativeGoldfishBriefing(promptOf(agy, `${NATIVE_GOLDFISH_DIRECTIVE_PREFIX} commit whatever you like.`), options).code, "NGHR-BRIEFING-DIRECTIVE", "a rule line that is neither sentence");
    assert.equal(parseNativeGoldfishBriefing(promptOf(binding, NATIVE_GOLDFISH_BRANCH_DIRECTIVE)).code, "NGHR-BRIEFING-DIRECTIVE", "the branch rule is not valid for a host-committed runner");
    assert.equal(parseNativeGoldfishBriefing(promptOf(binding, NATIVE_GOLDFISH_HOST_DIRECTIVE)).ok, true);
  }],
  ["NGHR16 C67 TC2 (ADR-0124): a v3 marker may carry the optional generatedPaths key; it is accepted only when valid, and a marker without it parses exactly as before", () => {
    const itemDelivery = { schema: "pipeline.item-delivery-briefing.v1", sliceId: "TC2-1", itemId: "feat.tc2",
      criterionLocator: { schema: "pipeline.critic-criterion-locator.v1", sourcePath: "specs/f/spec.md", sourceSha256: "d".repeat(64), criterionId: "AC-1", startByte: 1, endByte: 40, excerptSha256: "e".repeat(64) },
      checks: [{ id: "tc2-1-check", path: "src/change.test.mjs", dependencies: ["src/change.mjs", "src/change.test.mjs"] }] };
    const v3 = { ...binding, schema: "pipeline.native-goldfish-host-briefing.v3", allowedPaths: ["src/change.mjs", "src/change.test.mjs"], itemDelivery };
    const promptOf3 = (bound) => `briefing\n<!-- pipeline-native-goldfish-host-commit:v3\n${JSON.stringify(bound)}\n-->\n${NATIVE_GOLDFISH_HOST_DIRECTIVE}\nrest`;
    const plain = parseNativeGoldfishBriefing(promptOf3(v3));
    assert.equal(plain.ok, true, plain.code);
    assert.equal(Object.hasOwn(plain.binding, "generatedPaths"), false, "no key, no key in the parsed binding");
    const generated = ["dist/", "public/app.js"];
    const accepted = parseNativeGoldfishBriefing(promptOf3({ ...v3, generatedPaths: generated }));
    assert.equal(accepted.ok, true, accepted.code);
    assert.deepEqual(accepted.binding.generatedPaths, generated);
    const many = Array.from({ length: 17 }, (_, index) => `gen${index}/`);
    for (const bad of [[], "dist/", [5], [""], ["/abs/"], ["../x/"], ["a\\b/"], ["dist//x/"], ["dist/", "dist/"], ["dist/.git/"], many, { 0: "dist/" }, null]) {
      assert.equal(parseNativeGoldfishBriefing(promptOf3({ ...v3, generatedPaths: bad })).code, "NGHR-BRIEFING-SHAPE", JSON.stringify(bad));
    }
    // the key belongs to the v3 item-delivery shape only: v1 and v2 stay closed
    assert.equal(parseNativeGoldfishBriefing(`briefing\n<!-- pipeline-native-goldfish-host-commit:v1\n${JSON.stringify(binding)}\n-->\n${NATIVE_GOLDFISH_HOST_DIRECTIVE}\nrest`).ok, true);
    assert.equal(parseNativeGoldfishBriefing(`briefing\n<!-- pipeline-native-goldfish-host-commit:v1\n${JSON.stringify({ ...binding, generatedPaths: generated })}\n-->\n${NATIVE_GOLDFISH_HOST_DIRECTIVE}\nrest`).ok, false);
    assert.equal(parseNativeGoldfishBriefing(promptOf3({ ...codexWorkerBinding, schema: "pipeline.native-goldfish-host-briefing.v3", allowedPaths: v3.allowedPaths, itemDelivery, generatedPaths: generated })).ok, true, "a codex v3 marker carries it too");
  }],
  // C71 O (AC-264 binding): a delivered task with an item outside its write scope is a success with follow-ups, never a checkpoint.
  ["NGHR17 C71 O: a succeeded return admits one optional followUps list (at most 10 strings of at most 500 bytes); every other shape, and any other outcome, is refused naming the field", () => {
    const run = (followUps, over = {}, options = { binding }) => validateNativeGoldfishFinal(JSON.stringify({ ...final, ...over, followUps }), options);
    const good = ["Add the new key to the hook's one-line text (plugins/pipeline-core/hooks/native-goldfish-host.mjs).", "Second item"];
    const admitted = run(good);
    assert.equal(admitted.ok, true, admitted.code);
    assert.deepEqual(admitted.final.followUps, good);
    // The result digest stays the digest of the return without the list (the observation receipt re-derives it from the record, which holds the report only).
    assert.equal(admitted.final.resultSha256, validateNativeGoldfishFinal(finalText, { binding }).final.resultSha256);
    assert.equal(Object.hasOwn(validateNativeGoldfishFinal(finalText, { binding }).final, "followUps"), false, "a return without the key is unchanged");
    // beside the optional testFirst block, in either order of presence
    const red = { command: "node --test src/change.test.mjs", exitCode: 1, evidencePath: "evidence/red-run.txt" };
    const both = validateNativeGoldfishFinal(JSON.stringify({ ...final, testFirst: { red: [red], greenCommand: "node --test src/change.test.mjs" }, followUps: good }), { binding });
    assert.equal(both.ok, true, both.code);
    assert.deepEqual(both.final.followUps, good);
    // the bounds: 10 entries and 500 bytes pass, 11 entries and 501 bytes do not (bytes, not characters)
    assert.equal(run(Array.from({ length: 10 }, (_, i) => `item ${i}`)).ok, true);
    assert.equal(run(["x".repeat(500)]).ok, true);
    assert.equal(run(["ä".repeat(250)]).ok, true, "250 two-byte characters are 500 bytes");
    // an empty list, a multi-line entry and a blank entry are admitted as given: refusing them would refuse a complete return; the finalizer normalizes them for the record
    assert.deepEqual(run([]).final.followUps, []);
    assert.deepEqual(run(["two\nlines", "  ", ""]).final.followUps, ["two\nlines", "  ", ""]);
    const refused = [
      [Array.from({ length: 11 }, (_, i) => `item ${i}`), "follow-ups-too-many"],
      [["x".repeat(501)], "follow-up-oversize"],
      [["ä".repeat(251)], "follow-up-oversize"],
      [["fine", 5], "follow-up-type"], [[null], "follow-up-type"], [[{ text: "x" }], "follow-up-type"],
      ["one string", "follow-ups-type"], [{ 0: "x" }, "follow-ups-type"], [null, "follow-ups-type"],
    ];
    for (const [followUps, condition] of refused) {
      const result = run(followUps);
      assert.equal(result.code, "NGHR-FINAL-SHAPE", `${condition}: ${JSON.stringify(result)}`);
      assert.equal(result.detail?.condition, condition, JSON.stringify(result));
    }
    // a private absolute path never travels into the durable record: refused like an unsafe report
    const unsafe = run(["see /home/someone/work/notes.md"]);
    assert.equal(unsafe.code, "NGHR-FINAL-REPORT-UNSAFE");
    assert.equal(unsafe.detail?.condition, "private-absolute-path", JSON.stringify(unsafe));
    assert.match(unsafe.detail?.errorMessage ?? "", /<plugin-root>/u);
    assert.match(unsafe.detail?.errorMessage ?? "", /repo-relative/u);
    assert.equal(/[\\/\u0000-\u001f]/u.test(unsafe.detail?.errorMessage ?? ""), false, "errorMessage passes finalizer detailMessage");
    // a checkpoint is an unfinished task: it never carries follow-ups
    assert.equal(run(["x"], { outcome: "checkpoint" }, { binding, allowCheckpoint: true }).detail?.condition, "follow-ups-not-on-success");
    // a second unknown key is still refused as before
    assert.equal(validateNativeGoldfishFinal(JSON.stringify({ ...final, followUps: good, extra: true }), { binding }).detail?.condition, "fields");
  }],
  ["NGHR18 C72 C21: NGHR-ITEM-DELIVERY-SHAPE names the offending field, the shape rules are unchanged", () => {
    const locator = { schema: "pipeline.critic-criterion-locator.v1", sourcePath: "specs/unit/spec.md", sourceSha256: "a".repeat(64),
      criterionId: "AC-1", startByte: 10, endByte: 20, excerptSha256: "b".repeat(64) };
    const briefing = (over = {}, check = { id: "check-one", path: "src/change.test.mjs", dependencies: ["src/change.test.mjs"] }) => ({ schema: "pipeline.item-delivery-briefing.v1",
      sliceId: "ITEM-AC-1", itemId: "AC-1", criterionLocator: locator, checks: [check], ...over });
    assert.equal(validateItemDeliveryBriefing(briefing()).ok, true);
    const fieldOf = (value) => { const result = validateItemDeliveryBriefing(value); assert.equal(result.code, "NGHR-ITEM-DELIVERY-SHAPE"); return result.detail?.field; };
    assert.equal(fieldOf(briefing({ criterionLocator: { ...locator, sourceSha256: "zz" } })), "criterionLocator.sourceSha256");
    assert.equal(fieldOf(briefing({ criterionLocator: { ...locator, sourcePath: "/abs/spec.md" } })), "criterionLocator.sourcePath");
    assert.equal(fieldOf(briefing({ sliceId: "bad id" })), "sliceId");
    assert.equal(fieldOf(briefing({ checks: [] })), "checks");
    assert.equal(fieldOf(briefing({}, { id: "check-one", path: "src/change.js", dependencies: ["src/change.js"] })), "checks[0].path");
    assert.equal(fieldOf(briefing({}, { id: "check-one", path: "src/change.test.mjs", dependencies: ["/abs/x.js"] })), "checks[0].dependencies");
    assert.equal(fieldOf(briefing({}, { id: "check-one", path: "src/change.test.mjs", dependencies: ["src/change.test.mjs"], extra: true })), "checks[0]");
    assert.match(validateItemDeliveryBriefing(briefing({ sliceId: "bad id" })).detail.condition, /sliceId/u);
  }],
  // C72b D1 (C32, AC-264): a task with several green checks lists them instead of inventing one combined command. Exactly one of the two keys.
  ["NGHR19 C32: testFirst carries `greenCommand` (one string, unchanged) OR `greenCommands` (a bounded list of bounded commands), never both and never neither", () => {
    const red = { command: "node --test src/change.test.mjs", exitCode: 1, evidencePath: "evidence/red-run.txt" };
    const run = (testFirst) => validateNativeGoldfishFinal(JSON.stringify({ ...final, testFirst }), { binding });
    const listed = { red: [red], greenCommands: ["node --test src/a.test.mjs", "node --test src/b.test.mjs"] };
    const admitted = run(listed);
    assert.equal(admitted.ok, true, JSON.stringify(admitted));
    assert.deepEqual(admitted.final.testFirst, listed);
    assert.equal(run({ red: [red], greenCommand: "node --test src/a.test.mjs" }).ok, true, "the string form stays admitted");
    assert.equal(run({ red: [red], greenCommands: ["node --test src/a.test.mjs"] }).ok, true, "a list of one is a list");
    assert.equal(run({ red: [red], greenCommands: Array.from({ length: 16 }, (_, index) => `node --test src/c${index}.test.mjs`) }).ok, true, "the bound is 16 commands");
    const refused = [
      [{ ...listed, greenCommand: "node --test src/a.test.mjs" }, "test-first-fields"],
      [{ red: [red] }, "test-first-fields"],
      [{ red: [red], greenCommands: [] }, "test-first-green-command"],
      [{ red: [red], greenCommands: "node --test src/a.test.mjs" }, "test-first-green-command"],
      [{ red: [red], greenCommands: ["ok", 5] }, "test-first-green-command"],
      [{ red: [red], greenCommands: ["ok", ""] }, "test-first-green-command"],
      [{ red: [red], greenCommands: ["ok", "x".repeat(501)] }, "test-first-green-command"],
      [{ red: [red], greenCommands: ["ok", "two\nlines"] }, "test-first-green-command"],
      [{ red: [red], greenCommands: Array.from({ length: 17 }, () => "ok") }, "test-first-green-command"],
    ];
    for (const [testFirst, condition] of refused) {
      const result = run(testFirst);
      assert.equal(result.code, "NGHR-FINAL-SHAPE", condition);
      assert.equal(result.detail?.condition, condition, JSON.stringify(result));
    }
  }],
  ["NGHR20 C32: the generated briefing says one combined green run or a list is fine, in place of greenCommand and never both", () => {
    const text = testFirstEvidenceParagraph({ criterion: "AC-1", paths: ["plugins/x/y.mjs", "plugins/x/y.test.mjs"], check: "scripts/check.mjs" });
    assert.match(text, /"greenCommand":"<the GREEN command>"/u, "the one-string form stays the first spelling");
    assert.match(text, /one combined green run is fine/u);
    assert.match(text, /"greenCommands":\["<check one>","<check two>"\]/u);
    assert.match(text, /never both/u);
  }],
  ["NGHR21 GF16-4: typed noOp true allows succeeded return with changedPaths [] while bare changedPaths [] stays refused", () => {
    const noOpValid = validateNativeGoldfishFinal(JSON.stringify({ ...final, changedPaths: [], noOp: true }), { binding });
    assert.equal(noOpValid.ok, true, JSON.stringify(noOpValid));
    assert.equal(noOpValid.final.noOp, true);
    assert.deepEqual(noOpValid.final.changedPaths, []);
    const bareEmpty = validateNativeGoldfishFinal(JSON.stringify({ ...final, changedPaths: [] }), { binding });
    assert.equal(bareEmpty.ok, false);
    assert.equal(bareEmpty.detail?.condition, "changed-paths-empty");
    for (const [patch, condition] of [
      [{ changedPaths: [], noOp: "yes" }, "no-op-type"],
      [{ changedPaths: [], noOp: false }, "no-op-false"],
      [{ outcome: "checkpoint", changedPaths: [], noOp: true }, "no-op-not-on-success"],
      [{ changedPaths: ["src/change.mjs"], noOp: true }, "no-op-with-changed-paths"],
    ]) {
      const bad = validateNativeGoldfishFinal(JSON.stringify({ ...final, ...patch }), { binding, allowCheckpoint: true });
      assert.equal(bad.code, "NGHR-FINAL-SHAPE", JSON.stringify(bad));
      assert.equal(bad.detail?.condition, condition, JSON.stringify(bad));
    }
  }],
];

const temp = mkdtempSync(join(tmpdir(), "native-goldfish-host-return-"));
try {
  for (const [name, run] of cases) {
    try { run(); process.stdout.write(`✔ ${name}\n`); }
    catch (error) { process.stdout.write(`✖ ${name}\n`); throw error; }
  }
} finally { rmSync(temp, { recursive: true, force: true }); }

const fd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openSync(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({ cases: cases.map(([name, run]) => ({ id: name.slice(0, 6), name: name.slice(7), run })),
  fd, maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536") });
