// SPDX-License-Identifier: SUL-1.0
// C74 W7b CX9 (AC-264 is the closest existing accepted criterion; PRD and Spec unchanged): the close drops a named open check that says nothing but "the Verify is still pending" because its own candidate Verify has passed.
// The audit said the drop recognised only one wording shape. The producer wordings were enumerated from their sources, one case per shape (the source is named on each); every one of them is already dropped, and no other wording
// was found, so the expression is unchanged: a line a human signs is never dropped on a guessed spelling. A mixed check and every manual check stays.
import assert from "node:assert/strict";
import { test } from "node:test";

import { refreshOpenChecks } from "./close-acceptance-record.mjs";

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
