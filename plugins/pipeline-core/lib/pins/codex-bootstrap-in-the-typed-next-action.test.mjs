// SPDX-License-Identifier: SUL-1.0
// Regression pin: pipeline.codex-bootstrap-in-the-typed-next-action (AC-131).
//
// The original item is deliberately conditional: "After verifying the premise, include the design-readiness
// bootstrap in the fresh-host typed action." The premise (a PO hand-runs the Codex design-readiness bootstrap on
// fresh hosts, as recurring toil) was UNVERIFIED with no toil row. It was verified on 2026-10-22 and is REFUTED
// on two independent grounds, both pinned below through the real modules:
//   1. The script is not a host setup step. It is a per-design-package readiness producer: its argument contract
//      needs five committed package sources, a receipt path, an advisor preparation, a dispatch id and a session
//      descriptor (the usage string and the typed producer action), none of which exist on a fresh host.
//   2. ADR-0085 retired the design course behaviorally: `runCodexDesignReadinessBootstrap` returns
//      DESIGN-COURSE-RETIRED before parsing, state access, dispatch or publication. There is nothing to fold in.
// The fresh-host bootstrap typed next action therefore does not name the script, and must not. A case in the
// last group going RED means someone folded the script into the bootstrap action: that contradicts both
// grounds, so re-open the item with a new premise (and bind a toil record) rather than deleting this pin.
import { test } from "node:test";
import { sourceCheckoutGate } from "./source-checkout-gate.mjs";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { DESIGN_COURSE_RETIRED, retiredDesignResult } from "../retired-design-codes.mjs";

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const REPO_ROOT = resolve(PLUGIN_ROOT, "..", "..");
const SCRIPT = "codex-design-readiness-bootstrap.mjs";
const SCRATCH = join(REPO_ROOT, "scratch", "codex-bootstrap-next-action-pin");

const read = (rel) => readFileSync(join(REPO_ROOT, rel), "utf8");

/** Non-test plugin sources (relative, forward-slash) that mention the bootstrap script by name. */
function sourcesMentioning(dir, needle, base = dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "pins" || entry.name === "scratch") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) { sourcesMentioning(full, needle, base, out); continue; }
    if (!/\.(mjs|js)$/u.test(entry.name) || /\.test\.mjs$/u.test(entry.name)) continue;
    if (readFileSync(full, "utf8").includes(needle)) out.push(full.slice(base.length + 1).split(sep).join("/"));
  }
  return out.sort();
}

test("premise is recorded as refuted: the item names the two grounds and the inventory names no recurring-toil evidence", { skip: sourceCheckoutGate(REPO_ROOT, ["backlog/items/2026-10-08-codex-bootstrap-in-the-typed-next-action.md", "docs"]).skip }, () => {
  const item = read("backlog/items/2026-10-08-codex-bootstrap-in-the-typed-next-action.md");
  assert.match(item, /After verifying the premise, include the design-readiness\s+bootstrap in the fresh-host typed action/u);
  assert.match(item, /None measured: no toil row exists/u);
  assert.match(item, /premise refuted/iu);
  assert.match(item, /per-design-package/u);
  assert.match(item, /DESIGN-COURSE-RETIRED/u);
  const inventory = read("docs/admin-steps-inventory.md");
  const row = inventory.split("\n").find((line) => line.includes("Run Codex design-readiness bootstrap script on a fresh host"));
  assert.ok(row, "inventory row exists");
  assert.match(row, /per host/u);
  assert.match(row, /PO terminal/u);
  assert.match(row, /automatable/u);
  assert.match(row, /no toil row; cited as existing script only/u);
});

test("no toil record in docs binds the Codex design-readiness bootstrap as recurring toil", { skip: sourceCheckoutGate(REPO_ROOT, ["docs"]).skip }, () => {
  const docs = join(REPO_ROOT, "docs");
  const toilFiles = readdirSync(docs).filter((name) => /toil/iu.test(name) && name.endsWith(".md"));
  for (const name of toilFiles) {
    assert.ok(!readFileSync(join(docs, name), "utf8").includes(SCRIPT), `${name} must not bind ${SCRIPT} (premise would be verified: retarget this pin)`);
  }
});

test("the existing script is present and exports its entry point", async () => {
  assert.ok(existsSync(join(PLUGIN_ROOT, "scripts", SCRIPT)));
  const mod = await import(new URL(`file:///${join(PLUGIN_ROOT, "scripts", SCRIPT).split(sep).join("/")}`));
  assert.equal(typeof mod.runCodexDesignReadinessBootstrap, "function");
});

test("ground 2: the script is retired (ADR-0085) and answers before parsing, even with no arguments", async () => {
  const mod = await import(new URL(`file:///${join(PLUGIN_ROOT, "scripts", SCRIPT).split(sep).join("/")}`));
  const retired = await mod.runCodexDesignReadinessBootstrap([]);
  assert.deepEqual(retired, retiredDesignResult(DESIGN_COURSE_RETIRED));
  assert.equal(retired.ok, false);
  assert.equal(retired.implementationAuthority, false);
});

test("ground 1: the script's argument contract is per design package, nothing a fresh host has", () => {
  const source = read(`plugins/pipeline-core/scripts/${SCRIPT}`);
  const usage = /const USAGE = "([^"]+)"/u.exec(source)?.[1] ?? "";
  for (const required of ["--repo-root", "--dispatch-id", "--session-id", "--expected-descriptor-sha256", "--receipt", "--source"]) {
    assert.ok(usage.includes(required), `the usage requires ${required}`);
  }
  assert.ok(usage.includes("--advisor-preparation"), "the readiness binds an already-authored advisor preparation");
});

// QG-04 restatement (C75 Z; AC-264 closest, Spec unchanged; Codex report #268). Intent kept: the Codex readiness step of the design course is a typed route, not a name lookup. The route used to be an
// action naming this retired script (a Codex agent ran it and asked it for --help); it is now the typed live-route result: prepare-dispatch.mjs design-review, the native readiness reviewer, then
// design-review-receipt.mjs create. No producer is named, the Codex descriptor is not asked for, and the result is the same for every runner. The retired script itself is unchanged (ground 2 above).
test("typed readiness route: codex readiness resolves to the live review route, not to the retired Codex bootstrap", async () => {
  const { buildDesignCourseProducerAction } = await import("../../scripts/design-course-session.mjs");
  mkdirSync(SCRATCH, { recursive: true });
  try {
    const sha = (c) => c.repeat(64);
    const sources = Object.fromEntries(["input", "prd", "spec", "design", "traceability"]
      .map((name, i) => [name, { path: `specs/f1/${name}.md`, sha256: sha("abcde"[i]) }]));
    const base = {
      root: SCRATCH, pluginRoot: PLUGIN_ROOT, stage: "readiness", featureId: "f1", authoringDispatchId: "auth-1",
      candidate: { commit: "1".repeat(40), tree: "2".repeat(40) }, sources, outputPrefix: "specs/f1/evidence/advisor",
      readinessDispatchId: "ready-1", queueRevision: 0, receiptPath: "specs/f1/evidence/receipt.json",
      preparationPath: "specs/f1/evidence/prep.json",
    };
    const route = buildDesignCourseProducerAction({ ...base, runner: "codex", sessionId: "sess-1", descriptorSha256: sha("f") });
    assert.equal(route.schema, "pipeline.design-course-readiness-route.v1");
    assert.equal(route.status, "readiness-route-live");
    assert.equal(route.runner, "codex");
    assert.equal(route.producer, undefined, "the retired Codex bootstrap is not named as a producer");
    assert.equal(route.argv, undefined);
    assert.equal(route.mutation, false);
    assert.equal(route.implementationAuthority, false);
    assert.match(route.route.prepare, /prepare-dispatch\.mjs design-review /u);
    assert.match(route.route.receipt, /design-review-receipt\.mjs create /u);
    assert.ok(!JSON.stringify(route).includes(SCRIPT));
    // No Codex descriptor is needed any more: the review is a native child, not the retired host bootstrap.
    assert.equal(buildDesignCourseProducerAction({ ...base, runner: "codex" }).status, "readiness-route-live");
  } finally {
    rmSync(SCRATCH, { recursive: true, force: true });
  }
});

test("refuted premise: the fresh-host bootstrap typed next action does not fold in the Codex bootstrap", () => {
  const mentions = sourcesMentioning(PLUGIN_ROOT, SCRIPT);
  assert.deepEqual(mentions, [
    "lib/guard-maintenance-window-kernel-paths-b.mjs",
    `scripts/${SCRIPT}`,
    // Restated by C75 Z (QG-04, Codex report #268): the design-course coordinator and session no longer name the retired script
    // (their readiness route is the live review route), so only the script itself and the maintenance-window allowlist do.
  ], "only the script itself and the maintenance-window allowlist may name it: no live route does");
  const preflight = readFileSync(join(PLUGIN_ROOT, "scripts", "pipeline-start-preflight.mjs"), "utf8");
  assert.ok(!preflight.includes(SCRIPT), "the preflight typed next action must not name the retired, per-package Codex bootstrap");
});

test("detector self-check: the deferral scan reports a planted mention (the pin can fail)", () => {
  const dir = join(SCRATCH, "detector");
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(join(dir, "planted.mjs"), `export const x = "${SCRIPT}";\n`);
    writeFileSync(join(dir, "clean.mjs"), "export const y = 1;\n");
    assert.deepEqual(sourcesMentioning(dir, SCRIPT), ["planted.mjs"]);
  } finally {
    rmSync(SCRATCH, { recursive: true, force: true });
  }
});
