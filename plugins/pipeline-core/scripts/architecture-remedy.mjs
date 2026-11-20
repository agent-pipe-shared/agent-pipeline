#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * architecture-remedy.mjs -- Remedy comparison generator with anti-fragmentation enforcement.
 * Proposes conformant architectural remedies with trade-off comparisons (AC-21, AC-22, WP-D2, Doctrine §5.3).
 */

export { REMEDY_PENALTY_FRAGMENTATION, isMisleadingTinyModuleOptimization, compareRemedies } from "../lib/architecture-remedy.mjs";
