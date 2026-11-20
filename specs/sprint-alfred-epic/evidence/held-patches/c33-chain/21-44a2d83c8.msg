refactor(layering): the vendored-template pair derivation moves into a plugin lib file so the plugin check no longer imports from the source checkout

The boundary check reported one forbidden dependency: a plugin script importing harness code. The pure pair derivation now lives in a lib file that both the script and the vendored-canon generator import; the generator keeps its export name, the script derives the pairs from the lib when the template directory exists and uses its static list otherwise. The two allowlist entries of the consumer-safe-paths check that named the removed import are dropped.

AI-Assisted: true
Dispatch: C33-L1 (goldfish)
