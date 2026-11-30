// SPDX-License-Identifier: SUL-1.0
/**
 * C70 L (AC-264): the guard catalogue admits `land-wave.mjs` as exactly three argv shapes and nothing else (C73 S7b added the third):
 *   plan  --root <this root> --wave scratch/<manifest>
 *   apply --root <this root> --wave scratch/<manifest> --expect-sha256 <64 hex>
 *   plan|apply --root <this root> --dispatch <id> [--dispatch <id>...] INSTEAD of --wave (1..50 distinct ids; apply also takes its --expect-sha256 <64 hex>);
 *   the cases below pin the first two shapes and the refusals, the --dispatch neighbours are pinned in guard-lifecycle-ready.test.mjs "C73 S7b".
 * Each case asks the real hook classifier (`isSanctionedLifecycleCommand`, the hook's own export) and then the real guard entry (`main` of
 * guard-lifecycle-ready.mjs, in a governed root whose onboarding is NOT ready, the state in which only a sanctioned lifecycle command passes):
 * exit 0 only where the classifier says admitted, exit 2 otherwise.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { main as guardMain, isSanctionedLifecycleCommand } from "./guard-lifecycle-ready.mjs";
import { ProjectOnboardingReadyError } from "../lib/project-onboarding-ready-gate.mjs";

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(pluginRoot, "scripts/land-wave.mjs");
const WAVE = "scratch/wave-example.json";
const DIGEST = "a".repeat(64);

function governedRoot() {
  const scratch = resolve(pluginRoot, "../../scratch");
  mkdirSync(scratch, { recursive: true });
  const root = mkdtempSync(join(scratch, "lw-guard-"));
  execFileSync("git", ["init", "-q", root], { env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))) });
  mkdirSync(join(root, ".agent-pipeline"), { recursive: true });
  writeFileSync(join(root, ".agent-pipeline/onboarding-consent.json"), JSON.stringify({
    schema: "pipeline.onboarding-consent-marker.v1", status: "consent-given-onboarding-incomplete", consentGivenAt: "2026-11-28T00:00:00.000Z" }));
  return root;
}

// The real guard entry for one Bash command in a session that is not ready: 0 allows, 2 refuses.
function guard(command, root) {
  let stderr = "";
  const code = guardMain({ tool_name: "Bash", tool_input: { command } }, {
    projectDir: root, runner: "codex",
    requireProjectOnboardingReadyFn: () => { throw new ProjectOnboardingReadyError("PORG-NOT-READY", "fixture is not ready", { intent: "session", lifecycleStatus: "not-initialized" }); },
    writeErrorFn: (value) => { stderr += value; },
    recordHumanGuardDenialFn: () => ({ status: "ineligible" }),
  });
  return { code, stderr };
}

function check(root, command, admitted) {
  assert.equal(isSanctionedLifecycleCommand(command, root), admitted, `classifier: ${command}`);
  const verdict = guard(command, root);
  assert.equal(verdict.code, admitted ? 0 : 2, `guard entry: ${command}\n${verdict.stderr}`);
}

const plan = (root, extra = "") => `node ${SCRIPT} plan --root ${root} --wave ${WAVE}${extra}`;
const apply = (root, extra = "") => `node ${SCRIPT} apply --root ${root} --wave ${WAVE} --expect-sha256 ${DIGEST}${extra}`;

test("land-wave plan and apply are admitted as their two exact argv shapes", () => {
  const root = governedRoot();
  try {
    check(root, plan(root), true);
    check(root, apply(root), true);
    check(root, `${process.execPath} ${SCRIPT} plan --root ${root} --wave ${WAVE}`, true);
    // Flag order after --root is free, each flag still exactly once.
    check(root, `node ${SCRIPT} apply --root ${root} --expect-sha256 ${DIGEST} --wave ${WAVE}`, true);
    check(root, `node ${SCRIPT} --help`, true);
    check(root, `node ${SCRIPT} -h`, true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("apply without its digest and plan with a digest are refused", () => {
  const root = governedRoot();
  try {
    check(root, `node ${SCRIPT} apply --root ${root} --wave ${WAVE}`, false);
    check(root, plan(root, ` --expect-sha256 ${DIGEST}`), false);
    for (const bad of ["", "abc", "A".repeat(64), "a".repeat(63), "a".repeat(65), `${"a".repeat(63)}g`]) {
      check(root, `node ${SCRIPT} apply --root ${root} --wave ${WAVE} --expect-sha256 ${bad === "" ? "''" : bad}`, false);
    }
    check(root, `node ${SCRIPT} plan --root ${root}`, false);
    check(root, `node ${SCRIPT} apply --root ${root} --expect-sha256 ${DIGEST}`, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("another --root, an alias of the root and a missing --root are refused", () => {
  const root = governedRoot();
  try {
    for (const other of [dirname(root), `${root}/.`, `${root}/..`, `${root}/scratch`, `${root}x`, "/tmp", "."]) {
      check(root, `node ${SCRIPT} plan --root ${other} --wave ${WAVE}`, false);
      check(root, `node ${SCRIPT} apply --root ${other} --wave ${WAVE} --expect-sha256 ${DIGEST}`, false);
    }
    check(root, `node ${SCRIPT} plan --wave ${WAVE} --root ${root}`, false);
    check(root, `node ${SCRIPT} plan --wave ${WAVE}`, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("an unknown flag, a repeated flag, a stray word, another verb and another script are refused", () => {
  const root = governedRoot();
  try {
    for (const extra of [" --dry-run", " --force", " --path x", " --allowed-path scratch/x", " --briefing scratch/b.md", " --handback scratch/h.md",
      " --dispatch-id X1", " --branch subagent-x", " --root " + root, ` --wave ${WAVE}`, " stray", " --wave", " --"]) {
      check(root, plan(root, extra), false);
      check(root, apply(root, extra), false);
    }
    check(root, apply(root, ` --expect-sha256 ${DIGEST}`), false);
    for (const verb of ["", "land", "plan2", "PLAN", "heal", "--plan"]) check(root, `node ${SCRIPT} ${verb} --root ${root} --wave ${WAVE}`.replace("  ", " "), false);
    check(root, `node ${join(root, "scripts/land-wave.mjs")} plan --root ${root} --wave ${WAVE}`, false);
    check(root, `node ${join(pluginRoot, "scripts/land-wave-copy.mjs")} plan --root ${root} --wave ${WAVE}`, false);
    check(root, `node ${SCRIPT} --help --root ${root}`, false);
    check(root, `node ${SCRIPT}`, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a trailing smuggled command, a redirect, a substitution and a newline are refused", () => {
  const root = governedRoot();
  try {
    for (const tail of ["; git push", " && rm -rf scratch", " && git push origin HEAD", " | sh", " > scratch/x", " 2>&1", " `id`", " $(id)", "\ngit push", " || git push", " &"]) {
      check(root, plan(root, tail), false);
      check(root, apply(root, tail), false);
    }
    check(root, `node ${SCRIPT} plan --root ${root} --wave '${WAVE}; git push'`, false);
    check(root, `node ${SCRIPT} plan --root ${root} --wave ${WAVE}$(id)`, false);
    check(root, `node ${SCRIPT} plan --root ${root} --wave "${WAVE} --expect-sha256 ${DIGEST}"`, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a --wave value that is absolute, outside scratch/, dot-segmented, backslashed, empty or flag-shaped is refused", () => {
  const root = governedRoot();
  try {
    for (const wave of ["/etc/passwd", `${root}/scratch/w.json`, "scratch/../w.json", "scratch/./w.json", "scratch//w.json", "../scratch/w.json", "./scratch/w.json",
      "scratch/..", "scratch/", "scratch", "evidence/w.json", "specs/w.json", "w.json", "docs/scratch/w.json", "scratch\\w.json", "scratch/w .json",
      "scratch/w.json/", "--root", "-x", "scratch/" + "a".repeat(300), "C:/scratch/w.json", "scratch/w;x.json", "scratch/w$x.json"]) {
      check(root, `node ${SCRIPT} plan --root ${root} --wave '${wave}'`, false);
      check(root, `node ${SCRIPT} apply --root ${root} --wave '${wave}' --expect-sha256 ${DIGEST}`, false);
    }
    check(root, `node ${SCRIPT} plan --root ${root} --wave ''`, false);
    // A nested manifest folder under scratch/ keeps its shape.
    check(root, `node ${SCRIPT} plan --root ${root} --wave scratch/c70/wave-1.json`, true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
