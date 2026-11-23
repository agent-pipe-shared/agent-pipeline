// SPDX-License-Identifier: SUL-1.0
// The lifecycle guard imports this semantic subset rather than restating it.
// Keep it distinct from KNOWN_COMMANDS: prepare/verify commands are deliberately
// agent work, while these commands cross the attended human signing boundary.
export const HUMAN_PO_SIGNING_COMMANDS = Object.freeze([
  "setup",
  "approve",
  "approve-all",
  "approve-critical",
  "authorize-critical",
  "sign-intent",
  "approve-fork-disposition",
  "rotate-trust-anchor",
]);
