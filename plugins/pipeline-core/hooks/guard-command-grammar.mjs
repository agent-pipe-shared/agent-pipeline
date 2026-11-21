// SPDX-License-Identifier: SUL-1.0

/**
 * Closed command grammar for the lifecycle guard (facade).
 *
 * The implementation lives in ../lib/guard-command-grammar-core.mjs so that lib files do not
 * import a hook. This file keeps the path and every export name of the hook, and re-exports them.
 */
export {
  expandBooleanShortClusters,
  isBoundedFilenameFilter,
  parseGuardCommand,
  isRealpathedWithinBoundary,
  isBoundedSingleRg,
  gitShowObjectOperand,
  isContainedGitObjectSpec,
  isBoundedReadOnlyPipeline,
  isGitIndexOnlyInvocation,
  sedWriteTargets,
} from "../lib/guard-command-grammar-core.mjs";
