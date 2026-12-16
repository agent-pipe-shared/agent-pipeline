// SPDX-License-Identifier: SUL-1.0
// Pin for C72 W1-D (AC-264; findings B5, C24, C30 of the C72 intake): every shell command the Critic briefing suggests is admitted by the closed shell grammar as
// written, and the Claude Critic spawn instruction of `critic-round prepare` carries its model and says to issue the launches in ONE message.
// Every case drives the real grammar module and the real round code; only the host steps (preflight, fill, admission) are stubs.
//
// Points:
//   P1 every `git ...` / `sha256sum ...` command of a rendered briefing and of the Critic agent definition is admitted by isReadOnlyDiagnosticCommand
//   P2 no suggested command chains with `;`
//   P3 the Claude spawn entry carries `model` (the fill result's model when it has one, else the --model-id the briefing's slot was filled with)
//   P4 the printed note says to issue every launch in ONE message
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { isReadOnlyDiagnosticCommand } from "../guard/shell-grammar.mjs";
import { renderCriticBriefings } from "../critic-briefing-build.mjs";
import { prepareCriticRound } from "../../scripts/critic-round-cli.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..", "..", "..");
const pluginRoot = resolve(here, "..", "..");
const TEMPLATE = readFileSync(join(pluginRoot, "templates", "prompts", "critic-review.md"), "utf8");
const AGENT = readFileSync(join(pluginRoot, "agents", "critic.md"), "utf8");
const HASH_FILLER = existsSync(join(repoRoot, "VERSION")) ? "VERSION" : "plugins/pipeline-core/lib/guard/shell-grammar.mjs";
const BASE = "a".repeat(40), HEAD = "b".repeat(40);

const briefing = () => renderCriticBriefings({
  preflight: { status: "packet-ready", admitRequest: { trigger: "T1" }, dispatch: { reviewerInput: { baseCommit: BASE, candidateCommit: HEAD, rulesetSha: "c".repeat(64), specPath: "specs/demo/spec.md" } } },
  templateText: TEMPLATE, commits: [BASE, HEAD], runner: "claude", root: null, projectName: "p", reviewPaths: ["src/x.mjs"] }).briefings[0].text;

/** The inline code spans that are shell commands of the git / sha256sum family, with `<name>` and `{{NAME}}` fillers replaced by concrete words. */
function suggestedCommands(text) {
  return [...text.matchAll(/`([^`\n]+)`/gu)].map((match) => match[1].trim())
    .filter((span) => /^(?:git|sha256sum)\s/u.test(span))
    // The grammar admits a hash command only over an existing file, so the filler is a file every checkout has.
    // An installed plugin copy has no repository-root VERSION; the shipped grammar module is a file every copy has.
    .map((span) => span.replace(/<([a-z-]+)>/gu, (_, name) => (span.startsWith("sha256sum") ? HASH_FILLER : name === "blob-oid" ? "0".repeat(40) : "HEAD")).replace(/\{\{[^}]*\}\}/gu, "HEAD"));
}

for (const [label, source] of [["rendered briefing", briefing()], ["agent definition", AGENT]]) {
  test(`C72 W1-D C30 every suggested git or sha256sum command of the ${label} is admitted by the shell grammar as written`, () => {
    const commands = suggestedCommands(source);
    if (label === "rendered briefing") {
      assert.ok(commands.length >= 3, `the briefing suggests commands: ${commands.join(" | ")}`);
      for (const head of ["git log -1 --format=%H%x20%T ", "sha256sum "]) assert.ok(commands.some((command) => command.startsWith(head)), `the briefing suggests ${head}: ${commands.join(" | ")}`);
    }
    for (const command of commands) {
      assert.equal(command.includes(";"), false, `no ; chain: ${command}`);
      assert.equal(isReadOnlyDiagnosticCommand(command, repoRoot), true, `admitted: ${command}`);
    }
  });
}

function memoryFs(files) {
  const key = (path) => String(path).replace(/\\/gu, "/");
  return { exists: (path) => files.has(key(path)), mkdir: () => {}, writeFile: (path, text) => files.set(key(path), String(text)), rename: (from, to) => { files.set(key(to), files.get(key(from))); files.delete(key(from)); },
    readFile: (path) => { if (!files.has(key(path))) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); return files.get(key(path)); } };
}

function claudeRound(fill) {
  const root = resolve(repoRoot, "scratch", "w1d-pin-root");
  const files = new Map();
  const slot = (path) => `<FILL ${path}: hint>`;
  const request = { packetId: "d".repeat(32), sessionId: slot("sessionId"), verdictPath: slot("verdictPath"), event: slot("event"),
    route: Object.fromEntries(["routeId", "runner", "adapter", "provider", "modelTier", "effortTier"].map((key) => [key, slot(`route.${key}`)])) };
  const fs = memoryFs(files);
  files.set(join(root, "scratch", "req.json").replace(/\\/gu, "/"), JSON.stringify(request));
  const host = {
    SELF: "prepare-dispatch.mjs", usageRepair: (verb) => `run ${verb} --print-template`, criticArgv: () => ["critic"],
    stopped: (verb, step, stop, code) => ({ status: "stopped", verb, step, stop, code }),
    outcome: (verb, status, value) => ({ status, verb, ...value }),
    prepareCriticDispatch: () => ({ status: "ready", candidate: HEAD, next: { requestPath: "scratch/req.json", briefings: [{ entryId: null, path: "scratch/critic-briefing/f/critic.briefing.md" }] } }),
    prepareCriticFill: () => ({ status: "ready", next: { tool: "Agent", subagent_type: "pipeline-core:critic", prompt: "pointer", ...fill } }),
  };
  const options = { root, modelId: "claude-sonnet-5-5", effort: "high", routeId: "session-critic", adapter: "session-functional-equivalent", provider: "anthropic" };
  return prepareCriticRound(options, { ...fs, env: { CLAUDECODE: "1" }, admitCli: () => ({ exitCode: 0, output: { status: "admitted" } }) }, host);
}

test("C72 W1-D B5 the Claude spawn instruction carries the model of the briefing and tells to issue every launch in ONE message", () => {
  const result = claudeRound({});
  assert.equal(result.status, "ready", JSON.stringify(result.stop ?? result));
  assert.equal(result.next.spawn[0].model, "claude-sonnet-5-5");
  assert.equal(result.next.spawn[0].subagent_type, "pipeline-core:critic");
  assert.match(result.next.note, /ONE message/u);
});

test("C72 W1-D C14 the critic-review skill states one route per review: the skill or the hand preparation, never both", () => {
  const skill = readFileSync(join(pluginRoot, "skills", "critic-review", "SKILL.md"), "utf8");
  assert.match(skill, /\*\*One route per review:\*\*[^\n]*never both/u);
});

test("C72 W1-D B5 a model the fill step names wins over the flag", () => {
  const result = claudeRound({ model: "sonnet" });
  assert.equal(result.next.spawn[0].model, "sonnet");
});
