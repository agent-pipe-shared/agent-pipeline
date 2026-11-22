feat(audit,agy): carry local raw dispatch evidence in audit bundles and preserve parallel wave authorship (C34-AUD)

- Carry git-ignored `local-raw/` (`dispatch-record-*.json` and `*-red-evidence.txt`, plus `index.json` and `.gitignore` `*`) in local audit bundles and verify `dispatch-projection.json` against the raw records in `audit-bundle.mjs verify`, while keeping pushed bundles strictly redacted and standalone-verifiable.
- Add `replayAuthorship` (`mode: "rebased-commits"`) in `scripts/agy-native-integrate.mjs` so parallel Antigravity wave branches cut from a prior HEAD land via `--keep-authorship` with each worker's original commit authorship, timestamp, message, and `Dispatch:` trailer, and record explicit fallback reasons in `scripts/dispatch-record-write.mjs` when metadata cannot be kept.

AI-Assisted: true
Dispatch: stage-0 (elephant)
