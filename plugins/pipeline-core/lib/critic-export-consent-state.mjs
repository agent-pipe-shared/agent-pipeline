// SPDX-License-Identifier: SUL-1.0
/**
 * State-directory and private-state reader of scripts/critic-export-consent.mjs (candidate 33, layering slice C33-L3CR1): the consent state
 * location and readCriticExportConsentState, moved here byte-identically so that lib files no longer import the script. The script imports
 * from this file and re-exports every name it exported before.
 */
import { existsSync, lstatSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { join, basename, isAbsolute } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { resolveOnboardingPrivateState } from "./codex-onboarding-runtime.mjs";
import { readPrivateJson } from "./private-boundary.mjs";
import { assessWindowsPrivatePath } from "./windows-private-state.mjs";

// Inspection must not call the onboarding resolver: even create=false can
// harden existing directories. Keep its local Git-common-directory namespace,
// but only observe physical, owner-controlled parents and private state files.
function readOnlyStateDirectory(root) {
  const raw = execFileSync("git", ["-C", root, "rev-parse", "--path-format=absolute", "--git-common-dir"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  if (!isAbsolute(raw)) fail("consent-state-directory-invalid");
  let directory = realpathSync(raw);
  if (!lstatSync(directory).isDirectory()) fail("consent-state-directory-invalid");
  let missing = false;
  for (const part of ["agent-pipeline", "onboarding"]) {
    directory = join(directory, part);
    if (missing) continue;
    let stat;
    try { stat = lstatSync(directory); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      missing = true;
      continue;
    }
    if (!stat.isDirectory() || stat.isSymbolicLink() || realpathSync(directory) !== directory) fail("consent-state-directory-invalid");
    if (process.platform === "win32") {
      if (assessWindowsPrivatePath(directory).status !== "secure") fail("consent-state-directory-invalid");
    } else if ((stat.mode & 0o022) !== 0 || stat.uid !== process.getuid()) fail("consent-state-directory-invalid");
  }
  return directory;
}

export function resolveCriticExportConsentState(root, create = false) {
  const directory = create ? resolveOnboardingPrivateState(root, "local", { create: true }).directory
    : readOnlyStateDirectory(root);
  const name = `critic-export-consent-${digest(JSON.stringify(physicalProject(root)))}.json`;
  return { directory, path: join(directory, name) };
}
export const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
export const fail = (code) => { throw new Error(code); };

// No shell or arbitrary executable input. Reject every symlink component,
// including aliases that resolve back into the project.
export function localPath(root, relative, { createParents = false } = {}) {
  if (typeof relative !== "string" || !relative || relative.includes("\\")
    || /[\x00-\x1f\x7f]/u.test(relative)
    || relative.split("/").some((part) => !part || part === "." || part === "..")
    || relative.startsWith("/") || /^[A-Za-z]:/u.test(relative)) fail("consent-path-invalid");
  const parts = relative.split("/");
  let current = root;
  for (let index = 0; index < parts.length; index++) {
    current = join(current, parts[index]);
    if (!existsSync(current)) {
      // existsSync follows symlinks, so dangling links need their own check.
      try { if (lstatSync(current).isSymbolicLink()) fail("consent-symlink"); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
      if (createParents && index < parts.length - 1) mkdirSync(current, { mode: 0o700 });
      else if (index < parts.length - 1) fail("consent-parent-missing");
    }
    if (existsSync(current)) {
      const stat = lstatSync(current);
      if (stat.isSymbolicLink()) fail("consent-symlink");
      if (index < parts.length - 1 && !stat.isDirectory()) fail("consent-parent-invalid");
    }
  }
  return current;
}

export function physicalProject(root) {
  const stat = statSync(root, { bigint: true });
  return { realPath: root, device: String(stat.dev), inode: String(stat.ino) };
}

export function readCriticExportConsentState(root) {
  const state = resolveCriticExportConsentState(root);
  if (!existsSync(state.directory)) return null;
  const path = localPath(state.directory, basename(state.path));
  return existsSync(path) ? readPrivateJson(path) : null;
}
