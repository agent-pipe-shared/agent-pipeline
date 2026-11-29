# c71-e — the boundary check reports `unverified`, not `pass`, when modules couple through a shared browser global (candidate 71, finding W12)

Applies after the applied and stamped candidate 70 (the patch is the delta on top of it and edits the same two files). `git apply --check` against the integration clone of candidate 70 exits 0; against a checkout without candidate 70 it is expected to fail.
Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- `plugins/pipeline-core/scripts/architecture-boundary-check.mjs`:
  - `extractGlobalAccesses(text)`: static and bounded. Member accesses `window|globalThis|self|document . name` are found; a plain or compound assignment (`=`, `||=`, `??=`, `+=` ...) is a write, every other access (including `==`/`===`) a read. Comments are ignored; a lookalike such as `this.window.x` or `mywindow.x` is not matched; no bracket access, no aliasing, no data flow.
  - Over the non-test source files that one module owns: a property that a file of one module writes and a file of another module reads is a coupling. The result then carries `sharedGlobals: [{ root, property, writers, readers }]` naming both files and the property, and `status` is `unverified` when there is no real violation.
  - `unverified` exits 0 (never a fail); the CLI text and the Verify stderr print one `unverified coupling: window.familyStore is written in ... and read in ...` line per property. A real violation keeps `status: "findings"` (the shared globals are still listed). Import-edge semantics are unchanged; a property only one module touches, or touched inside one module, stays `pass`.
  - File length 953 -> about 990 lines, under the 1000 bound.
- `architecture-boundary-check.test.mjs` (existing registered suite): four new cases C71E-01 (the `window.familyStore` fixture, names both files and the property, exit 0, CLI text), C71E-02 (globalThis/self/document, `==` is a read), C71E-03 (single module, same module, lookalikes stay pass), C71E-04 (findings win, globals still listed). Case-completion row: suite `architecture-boundary-check.test.mjs`, new ids C71E-01..C71E-04.

## Checks

- RED before the production edit (inside the clone): `tests 94, pass 91, fail 3` — C71E-01 (`actual 'pass', expected 'unverified'`), C71E-02, C71E-04 (`sharedGlobals` undefined); C71E-03 passed vacuously as it asserts the unchanged pass.
- GREEN after: `node scratch/agent-out/test-in.mjs scratch/agent-out/c71-e --test-timeout=600000 plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs` — tests 94, pass 94, fail 0, exit 0.
- `node --test specs/sprint-alfred-epic/evidence/held-patches/c71-e-boundary-check-unverified-on-a-shared-global.check.test.mjs` — the patch exists and touches only the two files.

## Not changed / not proven

- `BOUNDARY_COVERAGE` text is unchanged (ABC13 pins it); it still says runtime or browser globals are not seen, which stays true beyond the four roots.
- Not detected: bracket access (`window["x"]`), aliasing (`const w = window`), globals set by inline scripts or HTML, files of the same module, test files, `var`/function declarations that become globals implicitly.
- Whether an `unverified` verdict is shown differently by the Verify projection was not examined; the Verify adapter treats exit 0 as before. The full Verify run was not made.
