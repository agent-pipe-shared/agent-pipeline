#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * critic-delta-round.mjs -- C68 D11 (R3/A2): the ONE route for a Critic delta round (round 2 and later).
 *
 * It orchestrates the verbs the route already has, in their order, and stops where a person must act:
 *   1. critic-diagnostic-evidence.mjs     (skipped when the diagnostic file exists)
 *   2. register-feature-package.mjs --add-diagnostic-evidence
 *   3. the evidence commit                 PRINTED, never run
 *   4. register-feature-package.mjs --write-delta-skeleton   (only when the input file is missing)
 *   5. the two judgment fields             the Coordinator's: this driver never fills coordinatorImpactConfirmed or impactAmbiguous
 *   6. register-feature-package.mjs --add-delta-request       (the verb names the invariant ids still missing; this driver never invents one)
 *   7. the request commit                  PRINTED, never run
 *   8. critic-dispatch-preflight.mjs with the arguments the verb printed
 *
 * Resumable: the state is observed, not stored. A rerun with the same command line skips what exists and is committed and stops at the next
 * missing fact. `--confirm-full-round` is passed to the verb only when the caller gave it. Exit 0 = the preflight ran, 2 = unusable command
 * line, 3 = stopped with the next step named, otherwise the preflight's own exit code.
 *
 * Usage: critic-delta-round.mjs --root <root> --spec <spec path> --log <specs/<feature>/evidence/NAME.log> --out <specs/<feature>/evidence/NAME.json>
 *          --input <delta input.json> [--candidate <ref>] [--base <ref>] [--feature <id>] [--confirm-full-round] -- <diagnostic command ...>
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isDirectInvocation } from "../lib/entrypoint.mjs";

export const DELTA_ROUND_SCHEMA = "pipeline.critic-delta-round.v1";
const HERE = import.meta.dirname;
const JUDGMENT_FIELDS = ["coordinatorImpactConfirmed", "impactAmbiguous"];
const TRAILERS = ["AI-Assisted: true", "Dispatch: stage-0 (elephant)"];
const USAGE = "critic-delta-round.mjs --root <root> --spec <spec path> --log <evidence .log> --out <evidence .json> --input <delta input.json> [--candidate <ref>] [--base <ref>] [--feature <id>] [--confirm-full-round] -- <diagnostic command ...>";

function parseArgv(argv) {
  const values = new Map();
  const names = new Set(["root", "spec", "log", "out", "input", "candidate", "base", "feature"]);
  const split = argv.indexOf("--");
  const head = split < 0 ? argv : argv.slice(0, split);
  const command = split < 0 ? [] : argv.slice(split + 1);
  let confirm = false;
  for (let i = 0; i < head.length; i++) {
    const token = head[i];
    if (token === "--confirm-full-round") { confirm = true; continue; }
    const name = typeof token === "string" && token.startsWith("--") ? token.slice(2) : "";
    if (!names.has(name) || values.has(name)) return { error: `unknown or duplicate argument ${token}` };
    const value = head[++i];
    if (typeof value !== "string" || value === "" || value.startsWith("--")) return { error: `${token} needs a value` };
    values.set(name, value);
  }
  const missing = ["root", "spec", "log", "out", "input"].filter((name) => !values.has(name)).map((name) => `--${name}`);
  if (command.length === 0) missing.push("-- <diagnostic command>");
  if (missing.length > 0) return { error: `missing ${missing.join(", ")}` };
  return { root: values.get("root"), spec: values.get("spec"), log: values.get("log"), out: values.get("out"), input: values.get("input"), candidate: values.get("candidate") ?? null, base: values.get("base") ?? null, feature: values.get("feature") ?? null, confirm, command };
}

export function defaultDeps(rootInput) {
  const root = resolve(rootInput);
  const git = (args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8", timeout: 30000 });
  return {
    run: (script, args) => { const r = spawnSync(process.execPath, [join(HERE, script), ...args], { encoding: "utf8", timeout: 600000, maxBuffer: 16 * 1024 * 1024 }); return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" }; },
    exists: (path) => existsSync(join(root, path)),
    readText: (path) => readFileSync(join(root, path), "utf8"),
    dirtyPaths: (_root, paths) => {
      const r = git(["status", "--porcelain", "--untracked-files=all", "--", ...paths]);
      if (r.status !== 0) throw new Error("git status failed");
      const changed = new Set(r.stdout.split("\n").filter(Boolean).map((line) => line.slice(3).replace(/^"|"$/gu, "")));
      return paths.filter((path) => changed.has(path));
    },
    head: () => { const r = git(["rev-parse", "HEAD"]); return r.status === 0 ? r.stdout.trim() : null; },
    resolveCommit: (_root, ref) => { const r = git(["rev-parse", "--verify", `${ref}^{commit}`]); return r.status === 0 ? r.stdout.trim() : null; },
  };
}

const lastJson = (text) => {
  for (const line of String(text ?? "").split("\n").map((entry) => entry.trim()).filter(Boolean).reverse()) {
    try { const value = JSON.parse(line); if (value !== null && typeof value === "object") return value; } catch { /* not the JSON line */ }
  }
  return null;
};
const unique = (list) => [...new Set(list.filter((entry) => typeof entry === "string" && entry !== ""))];

export async function runCriticDeltaRound({ argv, deps } = {}) {
  const args = parseArgv(argv ?? []);
  const result = (fields) => ({ schema: DELTA_ROUND_SCHEMA, ...fields });
  if (args.error) return result({ status: "refused", step: "arguments", exitCode: 2, detail: `${args.error}; usage: ${USAGE}`, next: [] });
  const { root, spec, log, out, input, candidate, base, feature, confirm, command } = args;
  const d = deps ?? defaultDeps(root);
  const stop = (step, fields) => result({ status: "stopped", step, exitCode: 3, ...fields });
  const commitStep = (paths, message) => ({
    paths, message, trailers: TRAILERS,
    commands: [
      `git add -f -- ${paths.join(" ")}`,
      `git commit -F scratch/critic-delta-round-commit.txt -- ${paths.join(" ")}   (message file: the subject "${message}", a blank line, then the trailers ${TRAILERS.join(" and ")})`,
    ],
  });
  const featureArgs = feature === null ? [] : ["--feature", feature];

  // 1. the diagnostic
  if (!d.exists(out)) {
    const produced = d.run("critic-diagnostic-evidence.mjs", ["--root", root, "--spec", spec, "--log", log, "--out", out, ...(candidate ? ["--candidate", candidate] : []), ...(base ? ["--base", base] : []), "--", ...command]);
    if (produced.status !== 0) {
      const text = `${produced.stderr}\n${produced.stdout}`.trim();
      if (/CDI-DIRTY-CANDIDATE/u.test(text)) {
        const sha = (candidate && d.resolveCommit(root, candidate)) || candidate || "<the candidate commit>";
        const checkout = `scratch/critic-candidate-${String(sha).replace(/[^a-z0-9]/giu, "").slice(0, 12)}`;
        return stop("diagnostic", {
          code: "CDI-DIRTY-CANDIDATE", detail: text.split("\n")[0],
          next: [
            `git worktree add --detach ${checkout} ${sha}`,
            `node <plugin-root>/scripts/critic-diagnostic-evidence.mjs --root ${checkout} --spec ${spec} --log ${log} --out ${out} --candidate ${sha}${base ? ` --base ${base}` : ""} -- ${command.join(" ")}`,
            `copy ${log} and ${out} from ${checkout} into this checkout under the same paths (do not edit them), remove the checkout with git worktree remove ${checkout}, then run this command again: it resumes at the registration`,
          ],
        });
      }
      return stop("diagnostic", { code: /^([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+)/u.exec(text)?.[1] ?? "CDR-DIAGNOSTIC", detail: text.slice(0, 600), next: ["fix the cause named above and run this command again"] });
    }
  }

  // 2/3. the registration and its evidence commit
  const registered = d.run("register-feature-package.mjs", ["--root", root, "--add-diagnostic-evidence", out]);
  const reg = lastJson(registered.stdout);
  if (reg === null || reg.status === "refused" || registered.status !== 0) {
    return stop("register-diagnostic", { code: reg?.code ?? "CDR-REGISTER", detail: String(reg?.reason ?? registered.stderr ?? "").slice(0, 600), next: ["fix the cause named above and run this command again"] });
  }
  // Just registered: the manifest, the artifact and the log are all uncommitted by definition. On a rerun only the artifact and the log decide:
  // the manifest is dirty again after a later delta request, which belongs to the request commit and not to this one.
  const evidenceDirty = reg.status === "diagnostic-added" ? [] : d.dirtyPaths(root, [out, log]);
  const diagnosticPending = reg.status === "diagnostic-added" ? unique(reg.commitPaths) : unique(evidenceDirty.length > 0 ? [reg.manifestPath, ...evidenceDirty] : []);
  if (diagnosticPending.length > 0) {
    const step = commitStep(diagnosticPending, "chore(evidence): register the Critic diagnostic of the correction commit");
    return stop("commit-diagnostic", { commitStep: step, next: [...step.commands, "then run this command again (the commit is yours: this driver never commits)"] });
  }

  // 4/5. the input file and the Coordinator's two judgments
  if (!d.exists(input)) {
    const written = lastJson(d.run("register-feature-package.mjs", ["--root", root, "--write-delta-skeleton", input, ...featureArgs]).stdout);
    if (written?.status !== "delta-skeleton-written") {
      return stop("skeleton", { code: written?.code ?? "CDR-SKELETON", detail: String(written?.reason ?? "the delta input skeleton could not be written").slice(0, 600), next: ["fix the cause named above and run this command again"] });
    }
  }
  let values;
  try { values = JSON.parse(d.readText(input)); } catch { values = null; }
  if (values === null || typeof values !== "object" || Array.isArray(values)) {
    return stop("judgment", { code: "CDR-INPUT-UNREADABLE", detail: `${input} is not a JSON object`, missing: [...JUDGMENT_FIELDS], next: [`repair ${input}`] });
  }
  const missingJudgment = JUDGMENT_FIELDS.filter((field) => typeof values[field] !== "boolean");
  if (missingJudgment.length > 0) {
    return stop("judgment", {
      code: "CDR-JUDGMENT-MISSING", missing: missingJudgment,
      detail: `${input} has no boolean value for ${missingJudgment.join(", ")}`,
      next: [`set ${missingJudgment.join(" and ")} in ${input} yourself: they are the Coordinator's judgment and this driver never fills or defaults them`, "impactAmbiguous true makes the next round a FULL round over the whole feature range (the verb asks for --confirm-full-round)", "give every changed behaviour path its invariant ids in pathInvariantMap (the verb names the ones still missing in the next run), then run this command again"],
    });
  }

  // 6/7. the delta request and its evidence commit
  const added = d.run("register-feature-package.mjs", ["--root", root, "--add-delta-request", input, ...(confirm ? ["--confirm-full-round"] : []), ...featureArgs]);
  const request = lastJson(added.stdout);
  if (request === null || request.status === "refused") {
    const code = request?.code ?? "CDR-DELTA-REQUEST";
    if (code === "FPR-DELTA-INVARIANT-UNKNOWN") {
      const missing = unique(request.missingPaths);
      return stop("invariant-ids", { code, missing, detail: String(request.reason ?? "").slice(0, 600), next: [`add an invariant id for each of these paths to pathInvariantMap in ${input}, each as "<path>": ["<id>"] (letters, digits, dot, underscore, hyphen); this driver never invents one: ${missing.join(", ")}`, "then run this command again"] });
    }
    if (code === "FPR-DELTA-FULL-ROUND-UNCONFIRMED") {
      return stop("full-round-unconfirmed", { code, detail: String(request.reason ?? "").slice(0, 600), next: [`impactAmbiguous is true in ${input}: the next round is a FULL round and the value cannot be taken back`, "if that is meant, run this command again with --confirm-full-round; otherwise set impactAmbiguous to false in the input"] });
    }
    return stop("delta-request", { code, detail: String(request?.reason ?? added.stderr ?? "").slice(0, 600), missing: unique(request?.missingPaths), next: ["fix the cause named above and run this command again"] });
  }
  const requestPaths = request.status === "delta-request-added" ? unique(request.commitPaths) : unique([request.manifestPath, request.deltaRequestPath]);
  const requestPending = request.status === "delta-request-added" ? requestPaths : d.dirtyPaths(root, requestPaths);
  if (requestPending.length > 0) {
    const step = commitStep(requestPending, request.commitMessageHint ?? "chore(evidence): register the Critic delta request");
    return stop("commit-delta-request", { commitStep: step, next: [...step.commands, "then run this command again (the commit is yours: this driver never commits)"] });
  }

  // 8. the dispatch preflight, with the arguments the verb printed and the real registration commit
  const printed = Array.isArray(request.preflight?.arguments) ? request.preflight.arguments : [];
  const head = d.head(root);
  if (printed.length === 0 || !head) {
    return stop("preflight", { code: "CDR-PREFLIGHT-ARGUMENTS", detail: "the registered request printed no preflight arguments, or HEAD is unreadable", next: [`run critic-dispatch-preflight.mjs --root ${root} --spec ${spec} --evidence ${out} --delta-request ${request.deltaRequestPath ?? "<the request path>"} --registration-commit <the request commit> with --base and --candidate of the request`] });
  }
  const filled = printed.map((arg) => (arg === "<root>" ? root : /^<the registered diagnostic evidence path/u.test(arg) ? out : /^<the commit that contains/u.test(arg) ? head : arg));
  const preflight = d.run("critic-dispatch-preflight.mjs", filled);
  const body = lastJson(preflight.stdout);
  return result({ status: preflight.status === 0 ? "complete" : "stopped", step: "preflight", exitCode: preflight.status === 0 ? 0 : preflight.status, preflight: body, detail: preflight.status === 0 ? null : String(preflight.stderr || preflight.stdout).slice(0, 600), next: [] });
}

if (isDirectInvocation(import.meta.url)) {
  const outcome = await runCriticDeltaRound({ argv: process.argv.slice(2) });
  for (const line of outcome.next ?? []) console.error(`NEXT: ${line}`);
  console.log(JSON.stringify(outcome));
  process.exitCode = outcome.exitCode;
}
