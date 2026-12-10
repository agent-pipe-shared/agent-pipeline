#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/** Explicit local CLI for candidate-bound Audit Bundle planning, build and verification. */
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { parseStrictJson } from "../lib/governance-event.mjs";
import { buildAuditBundle, planAuditBundle, verifyAuditBundle } from "../lib/audit-bundle.mjs";
import { renderAuditBundleQualitySection } from "../lib/close-quality-readback.mjs";
import { exportRunAuditManifests, readbackRunAuditManifests } from "../lib/run-audit-manifest.mjs";
import { assessPushHookBackstop as realAssessPushHookBackstop } from "./check-clone-provisioning.mjs";

function fail(code, message) { const error = new Error(message); error.code = code; throw error; }
function values(argv) { const result = new Map(); for (let index = 1; index < argv.length; index += 2) { const key = argv[index]; const value = argv[index + 1]; if (!key?.startsWith("--") || value === undefined || (!key.endsWith("-file") && result.has(key))) fail("ABC-ARGUMENT", "Audit Bundle arguments are invalid."); const list = result.get(key) ?? []; result.set(key, [...list, value]); } return result; }
function one(map, key, required = true) { const found = map.get(key) ?? []; if ((required && found.length !== 1) || (!required && found.length > 1)) fail("ABC-ARGUMENT", `Expected one ${key}.`); return found[0] ?? null; }
// C75 W: `export --root <repo> --to <store>` and `readback --root <repo> --from <store>`: exactly these two flags, nothing else (lib/run-audit-manifest.mjs).
function parseStore(argv, flag) { const flags = values(argv); if (flags.size !== 2 || !flags.has("--root") || !flags.has(flag)) fail("ABC-ARGUMENT", `Usage: audit-bundle.mjs ${argv[0]} --root <repository root> ${flag} <absolute store directory outside the repository>`); return { sub: argv[0], root: one(flags, "--root"), store: one(flags, flag) }; }
function parse(argv) { if (!new Set(["plan", "build", "verify", "export", "readback"]).has(argv[0]) || (argv.length - 1) % 2 !== 0) fail("ABC-ARGUMENT", "Usage: audit-bundle.mjs plan|build|verify …"); if (argv[0] === "export") return parseStore(argv, "--to"); if (argv[0] === "readback") return parseStore(argv, "--from"); const flags = values(argv); const sub = argv[0]; if (sub === "plan") return { sub, repositoryRoot: one(flags, "--repo"), manifestPath: one(flags, "--manifest"), bundleId: one(flags, "--bundle-id"), coreVersion: one(flags, "--core-version"), packFiles: flags.get("--pack-file") ?? [] }; if (sub === "build") return { sub, repositoryRoot: one(flags, "--repo"), planFile: one(flags, "--plan-file"), outputPath: one(flags, "--output") }; return { sub, bundleRoot: one(flags, "--bundle") }; }
async function readJson(path, read = readFile) { try { return parseStrictJson(await read(path)); } catch { fail("ABC-JSON", "A required JSON input is invalid."); } }
export async function main(argv = process.argv.slice(2), deps = {}) {
  const options = parse(argv); const load = deps.readJson ?? readJson;
  if (options.sub === "export") return exportRunAuditManifests({ root: options.root, to: options.store });
  if (options.sub === "readback") return readbackRunAuditManifests({ root: options.root, from: options.store });
  if (options.sub === "plan") {
    const backstop = (deps.assessPushHookBackstop ?? realAssessPushHookBackstop)(options.repositoryRoot);
    if (backstop.blocking && !backstop.backed) fail("ABC-UNBACKED_GATE", `${backstop.message} ${backstop.remedy}`);
    if (options.packFiles.length === 0) fail("ABC-ARGUMENT", "At least one policy pack is required."); const packs = []; for (const path of options.packFiles) packs.push(await load(path)); return (deps.plan ?? planAuditBundle)({ repositoryRoot: options.repositoryRoot, manifestPath: options.manifestPath, bundleId: options.bundleId, coreVersion: options.coreVersion, packs });
  }
  if (options.sub === "build") {
    const plan = await load(options.planFile);
    let extraReadmeSection = "";
    try { extraReadmeSection = renderAuditBundleQualitySection({ root: options.repositoryRoot, featureId: plan?.bundleId, manifest: plan }); } catch { extraReadmeSection = ""; }
    return (deps.build ?? buildAuditBundle)({ repositoryRoot: options.repositoryRoot, outputPath: options.outputPath, plan, ...(extraReadmeSection ? { extraReadmeSection } : {}) });
  }
  return (deps.verify ?? verifyAuditBundle)({ bundleRoot: options.bundleRoot });
}
// C32 (Codex greenfield report): a lone --help prints the usage and exits zero, like the other scripts of the close.
export const HELP = "Usage: audit-bundle.mjs plan --repo <repo> --manifest <repo-relative manifest> --bundle-id <id> --core-version <version> --pack-file <policy pack json> [--pack-file ...]\n       audit-bundle.mjs build --repo <repo> --plan-file <plan json> --output <new bundle directory>\n       audit-bundle.mjs verify --bundle <bundle directory>\n       audit-bundle.mjs export --root <repo> --to <absolute evidence store directory outside the repository>\n       audit-bundle.mjs readback --root <repo> --from <the same store directory>\nEach form prints one JSON object on stdout; verify exits 1 on an invalid bundle; export copies the run audit manifest and the receipts it lists (create-only, content-addressed); readback prints one verdict (match | mismatch | missing) and exits 1 unless it is match.";
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv.length === 3 && ["--help", "-h"].includes(process.argv[2])) process.stdout.write(`${HELP}\n`);
else if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { try { const result = await main(); process.stdout.write(`${JSON.stringify(result)}\n`); if (result?.status === "invalid" || result?.status === "partial" || (result?.verdict !== undefined && result.verdict !== "match")) process.exitCode = 1; } catch (error) { process.stderr.write(`${error.code ?? "ABC-FAILED"}: ${error.message}\n`); process.exitCode = 2; } }
