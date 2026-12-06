// SPDX-License-Identifier: SUL-1.0
// Test-support only (not a product module): the directory test fixtures are created under.
// On native Windows the OS temp root sits under %LOCALAPPDATA%, which the recursive tree screens of
// passive-read-policy.mjs refuse by design, so fixtures there cannot exercise the cases they were
// written for. On win32 the base moves to a sibling of the checkout; everywhere else it is exactly
// os.tmpdir(). The comparison is canonical: the 8.3 short spelling of TEMP (RUNNER~1) and the long
// spelling of LOCALAPPDATA (runneradmin) name the same directory and must compare equal.
import { mkdirSync, realpathSync } from "node:fs";
import { tmpdir as osTmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

function canonical(path, realpath) {
  try { return realpath(path); } catch { return resolve(path); }
}

function sameOrInside(child, parent, platform) {
  const fold = (value) => (platform === "win32" ? value.toLowerCase() : value);
  const c = fold(child);
  const p = fold(parent);
  const trimmed = p.replace(/[\\/]+$/, "");
  return c === trimmed || c.startsWith(`${trimmed}/`) || c.startsWith(`${trimmed}\\`);
}

/**
 * @param {object} [options] injectable for tests: platform, tmp, localAppData, repoRoot, realpath, mkdir
 * @returns {string} the fixture base directory
 */
export function fixtureTmpBase(options = {}) {
  const platform = options.platform ?? process.platform;
  const tmp = options.tmp ?? osTmpdir();
  if (platform !== "win32") return tmp;
  const localAppData = options.localAppData ?? process.env.LOCALAPPDATA ?? "";
  const realpath = options.realpath ?? realpathSync.native;
  if (localAppData !== "" && !sameOrInside(canonical(tmp, realpath), canonical(localAppData, realpath), platform)) return tmp;
  // A sibling of the checkout: as private as the checkout's own ancestors, which the guard already accepts.
  // Never the repository's scratch/: it is gitignored and skipped by `rg --files`.
  const root = join(dirname(resolve(options.repoRoot ?? REPO_ROOT)), ".pipeline-fixture-tmp");
  (options.mkdir ?? ((dir) => mkdirSync(dir, { recursive: true })))(root);
  return root;
}
