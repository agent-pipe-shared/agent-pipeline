feat: C75 W every run has a versioned audit manifest, exported to an independent store and read back at the release

Codex report P1, PO tile 2026-12-03 (complete in C75): the bundle step writes
pipeline.run-audit-manifest.v1 (run identity, phases, roles with model and
token counters or a typed unobserved reason, valid receipts with digests;
data-minimised, self-digested, byte-stable); audit-bundle.mjs export copies
it and its receipts content-addressed into a store outside the working tree;
audit-bundle.mjs readback recomputes every digest; the release preflight shows
the verdict and names an unrun or failed readback as an open item. Held patch
c75-w by Goldfish
C75-W-EVERY-RUN-HAS-A-VERSIONED-AUDIT-MANIFEST-EXPORTED-TO-AN-INDEPENDENT-STORE-AND-READ-BACK.

AI-Assisted: true
Dispatch: stage-0 (elephant)
