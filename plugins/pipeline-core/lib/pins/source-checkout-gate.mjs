// SPDX-License-Identifier: SUL-1.0
// Gate for pins that read repository-root files only a source checkout has (the templates, docs,
// harness and specs folders ...). In an installed plugin copy those files are absent; the pin then skips
// with a stated reason instead of failing with ENOENT. Usage in a pin:
//   const gate = sourceCheckoutGate(repoRoot, ["docs/runner-support.md"]);
//   describe("...", { skip: gate.skip }, () => { ... });   // gate.skip is false in a source checkout
//   const text = gate.ok ? readFileSync(join(repoRoot, "docs/runner-support.md"), "utf8") : "";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Repository root a pin under lib/pins/ derives (four levels up); pass import.meta.url.
export const sourceRootOf = (importMetaUrl) => resolve(dirname(fileURLToPath(importMetaUrl)), "..", "..", "..", "..");

export const SOURCE_CHECKOUT_ONLY_REASON = "source-checkout-only pin; not runnable in an installed plugin copy";

// Wraps node:test's test/describe/it so a file with many top-level cases is gated by one line:
//   const test = gatedTestFunction(gate, rawTest);
// Calls pass through unchanged when the gate is ok; otherwise each gets { skip: reason } (other options kept).
export function gatedTestFunction(gate, fn) {
  if (gate.ok) return fn;
  // Object.assign keeps test.after / test.before and friends available on the wrapper.
  return Object.assign((name, a, b) => (typeof a === "function" || a === undefined
    ? fn(name, { skip: gate.skip }, a)
    : fn(name, { ...a, skip: gate.skip }, b)), fn);
}

export function sourceCheckoutGate(root, relPaths) {
  const missing = relPaths.filter((p) => !existsSync(join(root, p)));
  const ok = missing.length === 0;
  return {
    ok,
    missing,
    skip: ok ? false : `${SOURCE_CHECKOUT_ONLY_REASON} (missing: ${missing.join(", ")})`,
  };
}
