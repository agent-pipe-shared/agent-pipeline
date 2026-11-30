// SPDX-License-Identifier: SUL-1.0
// The ONE module that holds the hardened read-only, no-follow file open (C72 W6-DC2). `launchRead` moved here byte-identically from
// lib/guard-dispatch-budget-core.mjs, together with the three helpers only it and the core's physical-path walk share. hooks/guard-gate-strength.test.mjs
// GST33c proves this file holds exactly one open call whose flag is built from O_RDONLY and O_NOFOLLOW only; only this exact file is let past the
// textual write-API rule of GST33. Keep that single call and its flag shape: a wider flag, a second call or another write API fails the proof.
import { constants, closeSync, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { isAbsolute, join, parse, resolve, sep } from "node:path";

export function launchError(code) { const error = new Error(code); error.code = code; return error; }
export function launchCanonical(value) {
  if (Array.isArray(value)) return `[${value.map(launchCanonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${launchCanonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
export function launchPhysical(path, directory = false) {
  if (typeof path !== "string" || !isAbsolute(path) || resolve(path) !== path) throw launchError("DBLO-ROOT-BINDING");
  let cursor = parse(path).root;
  for (const name of path.slice(cursor.length).split(sep).filter(Boolean)) {
    cursor = join(cursor, name);
    const stat = lstatSync(cursor);
    if (stat.isSymbolicLink() || (cursor !== path && !stat.isDirectory())) throw launchError("DBLO-ROOT-BINDING");
  }
  const stat = lstatSync(path);
  if (directory ? !stat.isDirectory() : !stat.isFile()) throw launchError("DBLO-ROOT-BINDING");
  return stat;
}
function launchIdentity(stat) {
  return { dev: stat.dev, ino: stat.ino, mode: stat.mode, size: stat.size, nlink: stat.nlink, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs };
}
export function launchRead(path, limit = 65536) {
  let before;
  try { before = launchPhysical(path); }
  catch (error) { if (error?.code === "ENOENT") return null; throw error; }
  if (before.nlink !== 1 || before.size > limit || before.size < 0) throw launchError("DBLO-SNAPSHOT-DRIFT");
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || launchCanonical(launchIdentity(before)) !== launchCanonical(launchIdentity(opened))) throw launchError("DBLO-SNAPSHOT-DRIFT");
    const bytes = readFileSync(fd);
    const after = launchPhysical(path);
    if (bytes.length !== before.size || launchCanonical(launchIdentity(before)) !== launchCanonical(launchIdentity(after))) throw launchError("DBLO-SNAPSHOT-DRIFT");
    return { bytes, identity: launchIdentity(after) };
  } finally { closeSync(fd); }
}
