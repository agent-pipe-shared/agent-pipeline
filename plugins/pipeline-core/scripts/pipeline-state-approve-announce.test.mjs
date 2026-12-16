#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * pipeline-state-approve-announce.test.mjs — NVA-BL-77: the approve-plan success
 * output must announce the required `set-phase --phase implementation` step,
 * rather than leaving that discoverable only via guard-devplan.mjs's refusal.
 *
 * Run: node --test plugins/pipeline-core/scripts/pipeline-state-approve-announce.test.mjs
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { run } from "./pipeline-state.mjs";
import { statePath } from "../lib/pipeline-state-core.mjs";
import { sha256CanonicalJson } from "../lib/plan-spec-state-v2.mjs";
import {
  PO_GATE_AUTHORITY_EVIDENCE_SCHEMA,
  PO_GATE_AUTHORITY_EVIDENCE_V2_SCHEMA,
} from "../lib/po-gate-authority.mjs";

const FIXED_NOW = () => "2026-08-12T09:00:00.000Z";
const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);
const D = "d".repeat(64);

function freshDir() {
  const dir = mkdtempSync(join(tmpdir(), "pipeline-state-approve-announce-"));
  execFileSync("git", ["init", "-q"], { cwd: dir, windowsHide: true });
  return dir;
}

const PLAN_TEXT = "# PRD\nRequirements here.\n";
const SPEC_TEXT = "# Spec\nSpecification details.\n\n## Acceptance criteria\n\n| # | Criterion |\n| --- | --- |\n| 1 | The approve-plan output names the next step. |\n";

// submit-plan binds the physical plan and spec bytes at a real Git candidate, so the fixture authors and commits both.
function authorPlanSources(dir, planPath) {
  const specPath = `${planPath.slice(0, planPath.lastIndexOf("/") + 1)}spec.md`;
  mkdirSync(join(dir, planPath.slice(0, planPath.lastIndexOf("/"))), { recursive: true });
  writeFileSync(join(dir, planPath), PLAN_TEXT, "utf8");
  writeFileSync(join(dir, specPath), SPEC_TEXT, "utf8");
  const git = (...args) => execFileSync("git", ["-C", dir, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args], { windowsHide: true });
  git("add", "--", planPath, specPath);
  git("commit", "-q", "--no-verify", "-m", "author the plan sources");
}

function injectedPoGateAuthority(planPath) {
  const planSha256 = createHash("sha256").update(PLAN_TEXT).digest("hex");
  const specPath = `${planPath.slice(0, planPath.lastIndexOf("/") + 1)}spec.md`;
  const specSha256 = createHash("sha256").update(SPEC_TEXT).digest("hex");
  const value = {
    schema: PO_GATE_AUTHORITY_EVIDENCE_V2_SCHEMA,
    humanFacing: "en",
    sourceSha256: A,
    runtimeSha256: B,
    receiptSha256: C,
    repositoryFingerprint: D,
    planPath,
    planSha256,
    specPath,
    specSha256,
  };
  return ({ expectedPlanSha256, expectedSpecSha256 } = {}) =>
    (expectedPlanSha256 === undefined || expectedPlanSha256 === planSha256)
      && (expectedSpecSha256 === undefined || expectedSpecSha256 === specSha256)
      ? { ok: true, code: "PO-GATE-AUTHORITY-VALID", value }
      : { ok: false, code: "PO-GATE-AUTHORITY-STALE" };
}

function injectedPoGateProfile() {
  return () => ({
    ok: true,
    code: "PO-PROFILE-AUTHORITY-VALID",
    value: {
      schema: PO_GATE_AUTHORITY_EVIDENCE_SCHEMA,
      humanFacing: "en",
      sourceSha256: A,
      runtimeSha256: B,
      receiptSha256: C,
      repositoryFingerprint: D,
    },
  });
}

function lifecycleDeps(dir, planPath) {
  return {
    dir,
    now: FIXED_NOW,
    poGateAuthority: injectedPoGateAuthority(planPath),
    poGateProfile: injectedPoGateProfile(),
    designAdvisoryAdmission: () => ({ ok: true, id: "a".repeat(64) }),
    // The announce text is the subject here, not the architecture gate: the readiness reader is injected as ready.
    architectureEntryReadiness: () => ({ status: "ready" }),
  };
}

function lifecycleContinuity(featureId, authority) {
  return {
    schema: "pipeline.continuity.v0",
    featureId,
    revision: 0,
    runtime: { humanFacingLanguage: authority.humanFacing, activeDuty: "Coordinator", sessionCleanup: null },
    authority: {
      prd: { path: authority.planPath, sha256: authority.planSha256 },
      spec: { path: authority.specPath, sha256: authority.specSha256 },
      result: null,
    },
    queueHead: {
      packageId: "initial-planning", actionId: "review-plan", nextAction: "review",
      productRetryCount: 0, environmentRerouteCount: 0, dispatch: null,
    },
    blocker: null,
    acknowledgedFinal: null,
    resume: { mode: "immediate", sourceRevision: 0, reasonCode: "active-turn" },
    recovery: null,
    decisionTxn: null,
    capacity: { concurrencyLimit: 4, reservedCriticSlots: 1, reservedRecoverySlots: 1, fallbackPolicy: "defer" },
  };
}

function writeRequest(dir, name, value) {
  const rel = `${name}.json`;
  writeFileSync(join(dir, rel), JSON.stringify(value, null, 2) + "\n");
  return rel;
}

function continuityArgs(sub, revision, requestFile, token = "token-00000001") {
  return [sub, "--expected-revision", String(revision), "--request-file", requestFile, "--lock-token", token];
}

let nonceSequence = 0;
function continuityDeps(dir) {
  return {
    dir,
    now: FIXED_NOW,
    nowMs: () => 60_000,
    ownerNonce: () => `nonce-${String(++nonceSequence).padStart(8, "0")}`,
    lockStaleMs: 30_000,
  };
}

function initializeLifecycleContinuity(dir, featureId, planPath) {
  const observed = injectedPoGateAuthority(planPath)();
  assert.equal(observed.ok, true);
  const requestFile = writeRequest(dir, `lifecycle-continuity-${featureId}`, lifecycleContinuity(featureId, observed.value));
  return run(continuityArgs("continuity-init", "absent", requestFile), continuityDeps(dir));
}

function captureConsole(action) {
  const original = console.log;
  const messages = [];
  console.log = (...args) => messages.push(args.join(" "));
  try {
    return { value: action(), text: messages.join("\n") };
  } finally {
    console.log = original;
  }
}

test("approve-plan success output announces the required set-phase --phase implementation step", () => {
  const dir = freshDir();
  try {
    const planPath = ".claude/plans/approve-announce.md";
    authorPlanSources(dir, planPath);
    const initCode =run(["set-feature", "--id", "approve-announce", "--plan-path", planPath], { dir, now: FIXED_NOW });
    assert.equal(initCode, 0);
    const continuityInit = initializeLifecycleContinuity(dir, "approve-announce", planPath);
    assert.equal(continuityInit, 0);
    const submitted = run(["submit-plan", "--by", "coordinator", "--profile", "mini"], lifecycleDeps(dir, planPath));
    assert.equal(submitted, 0);
    const presented = run(["present-plan", "--by", "coordinator"], lifecycleDeps(dir, planPath));
    assert.equal(presented, 0);

    const approved = captureConsole(() => run(["approve-plan", "--by", "po-test"], lifecycleDeps(dir, planPath)));
    assert.equal(approved.value, 0);
    assert.match(approved.text, /Plan approved by "po-test"/);
    assert.match(
      approved.text,
      /set-phase --phase implementation/,
      `approve-plan success output must name the required next command; got: ${approved.text}`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function approveWithDesignStatus(featureId, status) {
  const dir = freshDir();
  try {
    const planPath = `.claude/plans/${featureId}.md`;
    authorPlanSources(dir, planPath);
    assert.equal(run(["set-feature", "--id", featureId, "--plan-path", planPath], { dir, now: FIXED_NOW }), 0);
    assert.equal(initializeLifecycleContinuity(dir, featureId, planPath), 0);
    assert.equal(run(["submit-plan", "--by", "coordinator", "--profile", "mini"], lifecycleDeps(dir, planPath)), 0);
    assert.equal(run(["present-plan", "--by", "coordinator"], lifecycleDeps(dir, planPath)), 0);
    const deps = { ...lifecycleDeps(dir, planPath), architectureDesignAfterApproval: () => ({ ok: true, status }) };
    const approved = captureConsole(() => run(["approve-plan", "--by", "po-test"], deps));
    assert.equal(approved.value, 0);
    return approved.text;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("G20-32: an approved greenfield design names materialize-architecture first, with no PO step and no adoption route", () => {
  const text = approveWithDesignStatus("approve-materialize", "materialization-required");
  const next = text.split("\n").find((line) => line.startsWith("Next"));
  assert.match(next, /^Next \(agent, no PO step\): run `pipeline-state\.mjs materialize-architecture`, then `set-phase --phase implementation`\./u);
  assert.match(next, /never take the architecture-adoption route/u);
});

test("G20-32 control: a design that needs no materialization keeps the plain set-phase line", () => {
  const text = approveWithDesignStatus("approve-materialized", "materialized");
  assert.match(text, /^Next: implementation writes remain refused until you run `set-phase --phase implementation`/mu);
  assert.doesNotMatch(text, /materialize-architecture/u);
});

test("C112 (CX111-5): approve-plan --enter-implementation suppresses stale Next set-phase refusal text", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("./pipeline-state-c34-14.mjs", import.meta.url), "utf8");
  assert.match(src, /if \(!enterParsed\.enterImplementation\)/u);
});

test("C114 Wave 2b: set-phase --phase implementation prints Next (slicing) module-slice-proposal pointer for non-mini profiles and omits it for mini", () => {
  for (const [profile, expectPointer] of [["feature", true], ["epic", true], ["mini", false]]) {
    const dir = freshDir();
    try {
      const planPath = `.claude/plans/slicing-${profile}.md`;
      authorPlanSources(dir, planPath);
      const calibration = `${JSON.stringify({ project: "slicing-test", verify: "node --test", handover: "docs/state.md" }, null, 2)}\n`;
      mkdirSync(join(dir, "project"), { recursive: true });
      writeFileSync(join(dir, "project", "pipeline.json"), calibration, "utf8");
      writeFileSync(join(dir, ".claude", "pipeline.json"), calibration, "utf8");
      assert.equal(run(["set-feature", "--id", `slicing-${profile}`, "--plan-path", planPath], { dir, now: FIXED_NOW }), 0);
      assert.equal(initializeLifecycleContinuity(dir, `slicing-${profile}`, planPath), 0);
      const baseDeps = {
        ...lifecycleDeps(dir, planPath),
        architectureEntryReadiness: () => ({ status: "ready", artifacts: {} }),
        toolchainPreflight: () => ({ results: [] }),
      };
      assert.equal(run(["submit-plan", "--by", "coordinator", "--profile", "mini"], baseDeps), 0);
      assert.equal(run(["present-plan", "--by", "coordinator"], baseDeps), 0);
      assert.equal(run(["approve-plan", "--by", "po-test"], baseDeps), 0);
      if (profile !== "mini") {
        const state = JSON.parse(readFileSync(statePath(dir), "utf8"));
        state.planSubmission.profile = profile;
        const subSha = sha256CanonicalJson(state.planSubmission);
        state.planPresentation.submissionSha256 = subSha;
        const { designApprovalBinding: _b, designApproval: _a, ...restApproval } = state.planApproval;
        state.planApproval = { ...restApproval, schema: "pipeline.plan-approval.v5", submissionSha256: subSha, designAdvisorAdmissionSha256: A };
        state.selectedProfile = profile;
        writeFileSync(statePath(dir), `${JSON.stringify(state, null, 2)}\n`, "utf8");
      }
      const entered = captureConsole(() => run(["set-phase", "--phase", "implementation"], baseDeps));
      assert.equal(entered.value, 0, `${profile}: ${entered.text}`);
      if (expectPointer) {
        assert.match(entered.text, new RegExp(`^Next \\(slicing\\): run \`node <plugin-root>/scripts/module-slice-proposal\\.mjs --prd ${planPath.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")} --root <root>\``, "mu"));
        assert.match(entered.text, /prepare-dispatch\.mjs wave/u);
        assert.match(entered.text, /goldfish-implementor/u);
      } else {
        assert.doesNotMatch(entered.text, /^Next \(slicing\):/mu);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});
