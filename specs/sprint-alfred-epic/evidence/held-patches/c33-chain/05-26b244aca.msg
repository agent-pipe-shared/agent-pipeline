fix(verify): the consumer-safe-paths check allows the optional source-checkout derivation of the vendored-template sync, with its reasons

Case AC-11 of the consumer-safe-paths check was red on the base: check-vendored-template-sync.mjs names harness/ in an optional import behind a try/catch (a source checkout derives its template pairs from its generator, an installed plugin has no harness/ and falls back to the static list) and in the comment that says so. Two allowlist entries with their stated reason close it; the check itself is not weakened.

AI-Assisted: true
Dispatch: stage-0 (elephant)
