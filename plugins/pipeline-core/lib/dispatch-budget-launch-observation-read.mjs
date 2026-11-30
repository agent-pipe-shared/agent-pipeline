// SPDX-License-Identifier: SUL-1.0
// The guard alone owns activation and branding. Evidence hashes are descriptive.
// C72 W6-DC2: the launch-observation read, moved out of lib/dispatch-budget-launch-observation.mjs (which re-exports it). It composes only
// write-free modules: lib/guard-dispatch-budget-core.mjs now rests on lib/hardened-read-only-fd.mjs (the one proven read-only open),
// lib/dispatch-budget-binding-read.mjs and the pure lib/dispatch-budget-core.mjs helpers.
import { readOwnedDispatchBudgetLaunchObservation } from "./guard-dispatch-budget-core.mjs";

export function readDispatchBudgetLaunchObservation(input = {}) {
  return readOwnedDispatchBudgetLaunchObservation(input);
}
