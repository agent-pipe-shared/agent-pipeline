// SPDX-License-Identifier: SUL-1.0
// Moved verbatim from scripts/repository-mode-promote.mjs (candidate 33, slice C33-L3PB2); the script re-exports it so that every export name keeps its home.


// The ONE token this command may change. Whitespace between the key and its value is kept exactly as found (captured, not rewritten).
export const TOKEN = /("repositoryMode"[ \t\r\n]*:[ \t\r\n]*)"local-only"/gu;

const strictUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

const plain = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function parseObject(bytes) {
  try {
    const text = strictUtf8.decode(bytes);
    const value = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
    return plain(value) ? value : null;
  } catch { return null; }
}

/**
 * The one rule. `bytes` -> `{ ok: true, bytes }` when the document is valid UTF-8 JSON whose top-level `repositoryMode` is `local-only` and exactly one
 * literal `"repositoryMode": "local-only"` token exists; the result differs from the input in those value bytes only and re-parses to the old value with
 * only that field changed. Otherwise `{ ok: false, code, mode? }` (`mode` is the current top-level value when the document is valid).
 */
export function promoteRepositoryModeBytes(bytes) {
  const old = parseObject(bytes);
  if (old === null) return { ok: false, code: "RMP-CALIBRATION-INVALID" };
  const mode = old.repositoryMode;
  if (mode === "host-managed") return { ok: false, code: "RMP-HOST-MANAGED", mode };
  if (mode === "remote-tracked") return { ok: false, code: "RMP-NOT-LOCAL-ONLY", mode };
  if (mode !== "local-only") return { ok: false, code: "RMP-MODE-INVALID", mode: mode === undefined ? null : mode };
  // latin1 maps every byte to one character and back, so the replacement cannot touch any byte outside the token.
  const text = Buffer.from(bytes).toString("latin1");
  if ([...text.matchAll(TOKEN)].length !== 1) return { ok: false, code: "RMP-TOKEN-NOT-ONE", mode };
  const next = Buffer.from(text.replace(TOKEN, '$1"remote-tracked"'), "latin1");
  const reparsed = parseObject(next);
  if (reparsed === null || JSON.stringify(reparsed) !== JSON.stringify({ ...old, repositoryMode: "remote-tracked" })) return { ok: false, code: "RMP-TOKEN-NOT-ONE", mode };
  return { ok: true, bytes: next };
}
