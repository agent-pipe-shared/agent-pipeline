// SPDX-License-Identifier: SUL-1.0

// Facade: the update-policy code lives in lib so a hook reaches it without importing scripts/ (candidate 33 layer order).
export * from "../lib/ruleset-update-policy-core.mjs";
