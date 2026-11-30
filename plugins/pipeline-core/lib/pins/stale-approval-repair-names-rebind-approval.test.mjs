// SPDX-License-Identifier: SUL-1.0
// Pin for backlog 2026-10-26-transfer-invalidates-plan-approval (repair text).
//
// After a repository is cloned or transferred to another device, the plan approval still holds but its device-local
// values differ, and the readers answer CVCT-AUTHORITY-STALE / CVCT-PROFILE-STALE. The repair used to say only
// "approve the plan again" and never named `rebind-approval`, the route that re-checks every bound digest and
// takes no new approval. Both repair texts (item-course refusal and configure-verify refusal) must name it, and
// must keep the re-approval route for the case where the approved bytes really changed.
import assert from "node:assert/strict";
import { test } from "node:test";

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configureVerifyRepair } from "../calibration-verify-commit-transition.mjs";
import { staleApprovalRepair } from "../native-goldfish-host-state.mjs";

for (const code of ["CVCT-AUTHORITY-STALE", "CVCT-PROFILE-STALE"]) {
  test(`SAR01 ${code}: the item-course repair names rebind-approval and keeps re-approval`, () => {
    const text = staleApprovalRepair(code);
    assert.match(text, /rebind-approval/u);
    assert.match(text, /submit-plan/u);
    assert.match(text, /approve it again/u);
  });

  test(`SAR02 ${code}: the configure-verify repair names rebind-approval and keeps re-approval`, () => {
    const text = configureVerifyRepair(code);
    assert.match(text, /rebind-approval/u);
    assert.match(text, /approve/u);
  });
}

test("SAR04 CVCT-FILE: the item-course repair names the State-file mode repair of a transferred clone, not the generic inspect", () => {
  // C72 W3-S2 (SAR04): the State file is wherever the project's authority puts it, so the repair is read for the ROOT the caller names and pinned to the literal real path of
  // that root; it used to pin the legacy `.claude/pipeline-state.json` for a call without a root, which is not the path of a current project. The two call sites of the
  // item-course refusal (lib/native-goldfish-host-state.mjs, scripts/dispatch-briefing.mjs) pass their root; they are not pinned separately.
  const fresh = mkdtempSync(join(tmpdir(), "sar04-"));
  const legacy = mkdtempSync(join(tmpdir(), "sar04-"));
  try {
    mkdirSync(join(legacy, ".claude"), { recursive: true });
    writeFileSync(join(legacy, ".claude", "pipeline-state.json"), "{}\n");
    for (const [root, state] of [[fresh, "project/pipeline-state.json"], [legacy, ".claude/pipeline-state.json"]]) {
      const text = staleApprovalRepair("CVCT-FILE", root);
      assert.ok(text.includes(`the State file ${state} is not a private regular file`), text);
      assert.ok(text.includes(`chmod 600 ${state} in the repository root`), text);
      assert.match(text, /owner-only ACL/u);
      assert.doesNotMatch(text, /rebind-approval|approve it again/u);
    }
  } finally { rmSync(fresh, { recursive: true, force: true }); rmSync(legacy, { recursive: true, force: true }); }
});

test("SAR03 other codes do not name rebind-approval", () => {
  assert.doesNotMatch(staleApprovalRepair("CVCT-APPROVAL-UNAVAILABLE"), /rebind-approval/u);
  assert.doesNotMatch(configureVerifyRepair("CVCT-FILE"), /rebind-approval/u);
});

// C72b D1 (C45, AC-264): when `rebind-approval` itself refuses DWP-REBIND-AUTHORITY-UNAVAILABLE the cause is the local PO profile receipt, and the repair for THAT is
// `po-gate-profile-repair.mjs plan --root <root>` followed by the apply action its plan prints (a host-boundary step that asks for confirmation).
// Both stale codes share both repair texts (the item-course repair and the configure-verify repair), so all four are pinned.
const PROFILE_REPAIR_PLAN = /scripts\/po-gate-profile-repair\.mjs plan --root /u;
const PROFILE_REPAIR_APPLY = /po-gate-profile-repair\.mjs apply --root \S+ --plan-sha256 <\S+> --activate/u;
for (const code of ["CVCT-AUTHORITY-STALE", "CVCT-PROFILE-STALE"]) {
  test(`SAR05 ${code}: both repairs name po-gate-profile-repair plan and its host-boundary apply, for a stale PO profile receipt`, () => {
    const root = "/project/root-under-repair";
    for (const text of [staleApprovalRepair(code, root), configureVerifyRepair(code)]) {
      assert.match(text, PROFILE_REPAIR_PLAN);
      assert.match(text, PROFILE_REPAIR_APPLY);
      assert.match(text, /DWP-REBIND-AUTHORITY-UNAVAILABLE/u, "the sentence names the cause it applies to");
      assert.match(text, /host boundary/u);
      assert.match(text, /rebind-approval/u, "the rebind route stays the first repair");
    }
    assert.ok(staleApprovalRepair(code, root).includes(`plan --root ${root}`), "the item-course repair names the project root it was asked about");
  });
}

test("SAR06 other codes never name po-gate-profile-repair", () => {
  for (const code of ["CVCT-APPROVAL-UNAVAILABLE", "CVCT-FILE", "CAC-REGISTRATION-INVALID", "CVCT-HEAD"]) {
    assert.doesNotMatch(staleApprovalRepair(code), /po-gate-profile-repair/u, code);
    assert.doesNotMatch(configureVerifyRepair(code), /po-gate-profile-repair/u, code);
  }
});
