// SPDX-License-Identifier: SUL-1.0
/**
 * C115 Driver 1: in-process execution of sibling preparation scripts invoked by `prepare-dispatch.mjs`.
 * Eliminates 3-7 nested Node.js ESM startups per dispatch (and up to 64+ per wave), saving ~20-25 min on
 * Windows (Defender/NTFS ESM load overhead) and ~5-7 min on WSL while preserving exact CLI JSON stdout,
 * stderr, exit codes, and `CLAUDE_PROJECT_DIR` scoping. Set `PIPELINE_PREPARE_DISPATCH_SUBPROCESS=1` to
 * force subprocess fallback for parity checks or debugging.
 */
import { CriticCorrectionInputBindingsError } from "../lib/critic-correction-input-bindings.mjs";
import { runCodexNativeDispatchPrepareCli } from "./codex-native-dispatch-prepare.mjs";
import { COMMIT_PIPELINE_OWNED_SCHEMA, commitPipelineOwned } from "./commit-pipeline-owned.mjs";
import { CRITIC_CORRECTION_INPUT_BINDINGS_REFUSAL_SCHEMA, runCriticCorrectionInputBindingsCli } from "./critic-correction-input-bindings.mjs";
import { runCriticDiagnosticCli } from "./critic-diagnostic-evidence.mjs";
import {
  criticDispatchPreflightRefusalLine,
  enumerateEvidenceArtifacts,
  parseCriticDispatchPreflightArgs,
  preflightCriticDispatchWithAdmitRequest,
} from "./critic-dispatch-preflight.mjs";
import { formatDispatchBriefingStdout, runDispatchBriefing } from "./dispatch-briefing.mjs";
import { runRegisterFeaturePackage } from "./register-feature-package.mjs";

export const INPROCESS_PREPARED_SCRIPTS = Object.freeze(new Set([
  "dispatch-briefing.mjs",
  "codex-native-dispatch-prepare.mjs",
  "register-feature-package.mjs",
  "commit-pipeline-owned.mjs",
  "critic-dispatch-preflight.mjs",
  "critic-diagnostic-evidence.mjs",
  "critic-correction-input-bindings.mjs",
]));

function withProjectDirEnv(root, fn) {
  const had = Object.hasOwn(process.env, "CLAUDE_PROJECT_DIR");
  const prev = process.env.CLAUDE_PROJECT_DIR;
  if (typeof root === "string" && root !== "") process.env.CLAUDE_PROJECT_DIR = root;
  try {
    return fn();
  } finally {
    if (had) process.env.CLAUDE_PROJECT_DIR = prev;
    else delete process.env.CLAUDE_PROJECT_DIR;
  }
}

/**
 * Runs a supported sibling preparation script in-process and returns `{ status, stdout, stderr }`
 * matching `spawnSync`, or `null` to fall back to spawning a child Node process.
 */
export function runPreparedScriptInProcess(name, argv, root) {
  if (process.env.PIPELINE_PREPARE_DISPATCH_SUBPROCESS === "1") return null;
  if (!INPROCESS_PREPARED_SCRIPTS.has(name)) return null;
  if (!Array.isArray(argv) || argv.includes("--help") || argv.includes("-h") || !argv.includes("--root")) return null;
  if (name === "register-feature-package.mjs" && argv.includes("--commit")) return null;

  return withProjectDirEnv(root, () => {
    if (name === "dispatch-briefing.mjs") {
      const fullOutput = argv.includes("--full-output");
      const rootAt = argv.indexOf("--root");
      const cliRoot = rootAt >= 0 && typeof argv[rootAt + 1] === "string" ? argv[rootAt + 1] : root;
      const result = runDispatchBriefing(argv);
      const printed = formatDispatchBriefingStdout(result, { root: cliRoot, fullOutput });
      return { status: result.ok ? 0 : 2, stdout: `${JSON.stringify(printed)}\n`, stderr: "" };
    }
    if (name === "codex-native-dispatch-prepare.mjs") {
      const { status, result } = runCodexNativeDispatchPrepareCli(argv);
      return { status, stdout: `${JSON.stringify(result)}\n`, stderr: "" };
    }
    if (name === "register-feature-package.mjs") {
      let stdout = "";
      const status = runRegisterFeaturePackage(argv, (chunk) => { stdout += String(chunk); });
      return { status, stdout, stderr: "" };
    }
    if (name === "commit-pipeline-owned.mjs") {
      const result = commitPipelineOwned(argv);
      return {
        status: result.status === "refused" ? 2 : 0,
        stdout: `${JSON.stringify({ schema: COMMIT_PIPELINE_OWNED_SCHEMA, ...result })}\n`,
        stderr: "",
      };
    }
    if (name === "critic-dispatch-preflight.mjs") {
      try {
        const args = parseCriticDispatchPreflightArgs(argv);
        if (args.sweepEvidenceTaskId !== null) {
          const result = enumerateEvidenceArtifacts({ root: args.root, taskId: args.sweepEvidenceTaskId });
          return { status: 0, stdout: `${JSON.stringify(result)}\n`, stderr: "" };
        }
        const result = preflightCriticDispatchWithAdmitRequest(args);
        return { status: result.status === "packet-ready" ? 0 : 1, stdout: `${JSON.stringify(result)}\n`, stderr: "" };
      } catch (error) {
        return {
          status: 1,
          stdout: "",
          stderr: criticDispatchPreflightRefusalLine(error, { sweep: argv.includes("--sweep-evidence") }),
        };
      }
    }
    if (name === "critic-diagnostic-evidence.mjs") {
      try {
        const result = runCriticDiagnosticCli(argv);
        return { status: 0, stdout: `${JSON.stringify(result)}\n`, stderr: "" };
      } catch (error) {
        return { status: 1, stdout: "", stderr: `${error?.message || error?.code || String(error)}\n` };
      }
    }
    if (name === "critic-correction-input-bindings.mjs") {
      try {
        const result = runCriticCorrectionInputBindingsCli(argv);
        return { status: 0, stdout: `${JSON.stringify(result)}\n`, stderr: "" };
      } catch (error) {
        const typed = error instanceof CriticCorrectionInputBindingsError
          ? error
          : new CriticCorrectionInputBindingsError("CCI-UNEXPECTED", "unexpected failure");
        return {
          status: 2,
          stdout: `${JSON.stringify({ schema: CRITIC_CORRECTION_INPUT_BINDINGS_REFUSAL_SCHEMA, code: typed.code, detail: typed.detail })}\n`,
          stderr: "",
        };
      }
    }
    return null;
  });
}
