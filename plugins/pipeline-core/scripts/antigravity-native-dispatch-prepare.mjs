#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { prepareAntigravityNativeDispatch } from "../lib/antigravity-native-dispatch-coordinator.mjs";
import { ANTIGRAVITY_NATIVE_MODELS, evaluateDispatchModel } from "../lib/dispatch-model-enforcement.mjs";

const UNTRACKED_LISTED = 5;

/**
 * LOOP-A4. `Workspace: "branch"` cuts the child's worktree from the committed HEAD, so the parent's untracked files are not in it, and a
 * greenfield run lost a PO turn to them. Untracked and not ignored files, named before `prepared` with the step that resolves it. Information
 * only: the guard's own check ignores untracked files on purpose, so this never refuses. [] when git cannot say. `-z` keeps a path with a space,
 * a newline or a non-ASCII byte whole on every platform.
 */
function untrackedBeforeBranch(root, nativeSubagents, exceptRelativePath) {
  if (!nativeSubagents.some((entry) => entry?.Workspace === "branch")) return null;
  const listed = spawnSync("git", ["ls-files", "--others", "--exclude-standard", "-z"], { cwd: root, encoding: "utf8", shell: false, timeout: 4_000, maxBuffer: 1024 * 1024 });
  if (listed.error || listed.status !== 0) return null;
  const files = String(listed.stdout).split("\0").filter((file) => file !== "" && file !== exceptRelativePath).sort();
  if (files.length === 0) return null;
  return {
    count: files.length,
    files: files.slice(0, UNTRACKED_LISTED),
    step: `the branch worktree is cut from the committed HEAD and will not contain these ${files.length} untracked file(s)${files.length > UNTRACKED_LISTED ? ` (${UNTRACKED_LISTED} named)` : ""}. If the host refuses Workspace: "branch" or the child needs one of them: commit them (the ordinary commit route), add scratch-only paths to .gitignore, or move them out of the repository, then prepare again. Nothing was refused here.`,
  };
}

const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const rejection = (code, extra = {}) => ({ status: "rejected", code, ...extra, modelCalls: 0, launcherCalls: 0 });

/**
 * C66 WP-12 (S4 change C, Antigravity half). A flat request may name `promptFile`, a repository-relative regular file: its bytes become the
 * `Prompt` of the call and the `prompt` of its packet, so nobody retypes a briefing. A `Prompt` or packet `prompt` typed next to it that differs
 * is refused with both digests, before any child starts. Contained exactly like the request file (inside the root, no symlink, at most 1 MiB).
 */
function applyPromptFile(value, root) {
  const spelled = value.promptFile;
  let text;
  try {
    const physicalRoot = realpathSync(resolve(root));
    const lexical = resolve(physicalRoot, spelled);
    const rel = relative(physicalRoot, lexical);
    if (typeof spelled !== "string" || spelled === "" || isAbsolute(spelled) || rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error("outside");
    const stat = lstatSync(lexical);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024 || realpathSync(lexical) !== lexical) throw new Error("not a plain file");
    const bytes = readFileSync(lexical);
    text = bytes.toString("utf8");
    // The digest is of the file's bytes (it equals `sha256sum`), so the bytes must survive the round trip through a string unchanged.
    if (!Buffer.from(text, "utf8").equals(bytes)) throw new Error("not UTF-8");
  } catch {
    return rejection("AGY-NATIVE-PROMPT-FILE", { field: "promptFile", repair: "name a repository-relative regular file (no symlink, at most 1 MiB, inside the root) that holds the exact prompt, e.g. the briefing file the generator wrote under scratch/" });
  }
  const expectedSha256 = sha256(text);
  const typed = [value.Prompt, ...(Array.isArray(value.packets) ? value.packets.map((packet) => packet?.prompt) : [])].filter((prompt) => prompt !== undefined);
  const differing = typed.find((prompt) => prompt !== text);
  if (differing !== undefined) {
    return rejection("AGY-NATIVE-PROMPT-FILE-MISMATCH", {
      field: value.Prompt !== undefined && value.Prompt !== text ? "Prompt" : "packets.prompt",
      expectedSha256,
      gotSha256: typeof differing === "string" ? sha256(differing) : null,
      repair: "delete `Prompt` and every packet `prompt` from the request and keep only `promptFile`: the prepare step then takes the prompt from that file byte for byte, so nothing is retyped",
    });
  }
  const { promptFile, ...rest } = value;
  return {
    value: { ...rest, Prompt: text, ...(Array.isArray(value.packets) ? { packets: value.packets.map((packet) => (packet !== null && typeof packet === "object" && !Array.isArray(packet) ? { ...packet, prompt: text } : packet)) } : {}) },
    promptFile: spelled,
    promptSha256: expectedSha256,
  };
}

/**
 * C73 S4a (Antigravity greenfield 2026-11-30, ~8 minutes): prepare accepted the model "inherit" and the dispatch was refused only at bind, without the valid ids.
 * MEASURED at base (evaluateDispatchModel): a governed role of a route that selects a table id already refuses "inherit" with the list (DISPATCH-MODEL-MISSING), but the
 * Critic (route `inherit`: its Model must be omitted) and a role the Pipeline does not govern pass `Model: "inherit"` or "" as "omitted", and the host's own bind then refuses it.
 * An entry that names a `Model` names one id of the routing table (ANTIGRAVITY_NATIVE_MODELS) or is refused here with that list; an entry the role tier check already judges, and an
 * entry without a `Model`, keep the answer they had.
 */
function unknownNativeModel(nativeSubagents) {
  if (!Array.isArray(nativeSubagents)) return null;
  for (const entry of nativeSubagents) {
    if (entry === null || typeof entry !== "object" || typeof entry.Model !== "string" || ANTIGRAVITY_NATIVE_MODELS.includes(entry.Model)) continue;
    const role = typeof entry.TypeName === "string" && entry.TypeName.startsWith("pipeline-core:") ? entry.TypeName.slice("pipeline-core:".length) : entry.TypeName;
    if (!evaluateDispatchModel({ runner: "antigravity", subagentType: role, model: entry.Model }).ok) continue;
    return rejection("AGY-NATIVE-MODEL-UNKNOWN", { field: "nativeSubagents.Model", validModels: [...ANTIGRAVITY_NATIVE_MODELS],
      repair: `Model ${JSON.stringify(entry.Model.slice(0, 64))} is not an Antigravity routing-table id; set "Model" to one of ${ANTIGRAVITY_NATIVE_MODELS.join(", ")} (the alias the route of the role selects, never "inherit"), or leave "Model" out, then prepare again` });
  }
  return null;
}

export function prepareFromRequest(requested, root = requested?.root, { requestPath = null } = {}) {
  if (requested === null || typeof requested !== "object" || Array.isArray(requested)) {
    return { status: "rejected", code: "AGY-NATIVE-REQUEST-SHAPE", modelCalls: 0, launcherCalls: 0 };
  }
  let value = requested;
  let promptEvidence = null;
  if (Object.hasOwn(requested, "promptFile") && !Object.hasOwn(requested, "Subagents")) {
    const applied = applyPromptFile(requested, root);
    if (applied.status === "rejected") return applied;
    ({ value } = applied);
    promptEvidence = { promptFile: applied.promptFile, promptSha256: applied.promptSha256 };
  }
  const prepared = prepareFromShape(value, root, requestPath);
  return promptEvidence !== null && prepared.status === "prepared" ? { ...prepared, ...promptEvidence } : prepared;
}

function prepareFromShape(value, root, requestPath) {
  const flatFields = ["TypeName", "Role", "Prompt", "Model", "Workspace"];
  const hasBatch = Object.hasOwn(value, "Subagents");
  const hasFlat = flatFields.some((field) => Object.hasOwn(value, field));
  const shapeKeys = Object.keys(value).sort();
  const baseKeys = ["packets", ...(Object.hasOwn(value, "root") ? ["root"] : [])].sort();
  let nativeSubagents;
  let callShape;
  if (hasBatch && !hasFlat
    && [JSON.stringify([...baseKeys, "Subagents"].sort())].includes(JSON.stringify(shapeKeys))) {
    nativeSubagents = value.Subagents;
    callShape = "batch";
  } else if (!hasBatch && ["TypeName", "Role", "Prompt"].every((field) => Object.hasOwn(value, field))
    && shapeKeys.length === baseKeys.length + flatFields.filter((field) => Object.hasOwn(value, field)).length
    && baseKeys.every((key) => shapeKeys.includes(key))
    && flatFields.every((field) => !Object.hasOwn(value, field) || shapeKeys.includes(field))) {
    nativeSubagents = [Object.fromEntries(flatFields.filter((field) => Object.hasOwn(value, field)).map((field) => [field, value[field]]))];
    callShape = "flat";
  } else {
    return { status: "rejected", code: hasBatch && hasFlat ? "AGY-NATIVE-SHAPE-MIXED" : "AGY-NATIVE-REQUEST-SHAPE", modelCalls: 0, launcherCalls: 0 };
  }
  const unknownModel = unknownNativeModel(nativeSubagents);
  if (unknownModel !== null) return unknownModel;
  const prepared = prepareAntigravityNativeDispatch({ root, packets: value.packets, nativeSubagents, callShape, requireCriticEnvelopeStamp: true });
  if (prepared.status !== "prepared" || !Array.isArray(nativeSubagents)) return prepared;
  const exceptRelativePath = requestPath === null ? null : relative(root, requestPath).split(sep).join("/");
  const untracked = untrackedBeforeBranch(root, nativeSubagents, exceptRelativePath);
  return untracked === null ? prepared : { ...prepared, untrackedBeforeBranch: untracked };
}

function requestFromArgv(argv) {
  if (argv.length !== 5 || argv[0] !== "prepare" || argv[1] !== "--root" || argv[3] !== "--request") return null;
  let root;
  let path;
  try {
    root = realpathSync(resolve(argv[2]));
    const lexical = resolve(root, argv[4]);
    const rel = relative(root, lexical);
    if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
    const stat = lstatSync(lexical);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 2 || stat.size > 1024 * 1024 || realpathSync(lexical) !== lexical) return null;
    path = lexical;
  } catch { return null; }
  try { return { root, requestPath: path, value: JSON.parse(readFileSync(path, "utf8")) }; }
  catch { return null; }
}

const USAGE = `Usage: antigravity-native-dispatch-prepare.mjs prepare --root <repository root> --request <scratch/ or evidence/ relative .json file>

Checks one native Antigravity dispatch and records its single-use preparation before invoke_subagent is called. Starts no child.

The request file holds one JSON object: "packets" (one per child), optional "root", and either "Subagents" (a batch of children)
or the flat fields "TypeName", "Role", "Prompt" and optional "Model" and "Workspace". The two shapes cannot be mixed.
Each packet: "schema" (pipeline.role-dispatch-request.v1), "dispatchId", "transport" ("antigravity"), "role", "prompt",
"candidate" {"commit","tree"}, "requiredPaths", "requiredPathSha256", "resultDestination" ({"kind":"return"}).

Optional "promptFile" (flat shape only): a repository-relative regular file whose bytes become "Prompt" and every packet "prompt", so nothing
is retyped. Leave "Prompt" and the packet "prompt" out; one that differs from the file is refused with both digests (AGY-NATIVE-PROMPT-FILE-MISMATCH).
The prepared answer then names "promptFile" and "promptSha256".

The whole route, with an example packet: skills/pipeline-start/references/antigravity-native-dispatch.md
`;

if (isDirectInvocation(import.meta.url)) {
  if (process.argv.length === 3 && ["--help", "-h"].includes(process.argv[2])) {
    process.stdout.write(USAGE);
    process.exit(0);
  }
  const selected = requestFromArgv(process.argv.slice(2));
  if (selected === null) {
    process.stdout.write(`${JSON.stringify({ status: "rejected", code: "AGY-NATIVE-REQUEST-JSON", modelCalls: 0, launcherCalls: 0 })}\n`);
    process.exit(2);
  }
  const result = prepareFromRequest(selected.value, selected.root, { requestPath: selected.requestPath });
  process.stdout.write(`${JSON.stringify(result)}\n`);
  process.exit(result.status === "prepared" ? 0 : 2);
}
