# c72 w2-rt2 — runtime repairs print compact plans and every fallback is named

Applies AFTER the C72 wave-1 chain (the 11 held patches `c72-w1*`) and the W2-R0 patch: it is a delta on that state and does not apply to a checkout without it (`apply --check` on the chain-applied integration clone: exit 0; against the plain repository it is expected to fail).

## What it changes

- B15 `scripts/session-power-address-repair.mjs`, `lib/session-power-address-repair.mjs`: `plan` and `apply` print counts, the first 5 entries and the digest; the full plan or result is written to a private file in the temp directory (named by digest) and the path is printed. New library functions `summarizeAddressPlan`, `summarizeAddressResult`, `observeAddressRootBound` (read-only count of `<home>/.apsp`, linux only, status ok / near-bound at 90 % / over-bound, names the `plan` command; prunes nothing).
- B15/B2 `lib/pipeline-start-preflight-observe-core.mjs`: the preflight result carries `addressRoot` (only when near or over the bound) and, when a mandatory hook snapshot is stale, `statusLine` saying "refresh hooks / initialize runtime: the installed plugin is newer than the hook snapshot ..." (exported `staleHookStatusLine`; it does not repeat the refresh command, which `scopePreflightToRole` withholds from a Goldfish).
- C12/C19 `scripts/browser-evidence-preflight.mjs`: an unavailable result carries `fallbackGuidance` (evidence class `static`, how to declare it, the form to record, the local server). New `startStaticEvidenceServer({ dir })` serves only files below `dir` on 127.0.0.1 with a free port; `stop()` releases it. `fallbackEvidence` stays `null` (the caller still declares it; the result stays non-zero).
- B16 `lib/native-goldfish-host-state.mjs`: both `native-item-targeted-evidence-required` throws use `targetedEvidenceRequiredFault()`: same `reason`, a `repair` text names the needed authority-check record (verdict passed, every targeted check status 0, at the delivery commit and tree) and `slice-queue.mjs report`.
- C9 `skills/pipeline-start/references/onboarding-recovery.md`: one covered-actions grant for host-owned Pipeline scripts in the Codex host guidance, plus the EPERM-is-the-sandbox-boundary sentence; text only, no new authority.
- New pin `lib/pins/runtime-repairs-print-compact-plans.test.mjs` (8 cases).

## Why

Intake rows B15, B2, C9, C12, C19, B16 (`specs/sprint-alfred-epic/plans/c72/intake-findings.md`).

## Not changed / not proven

- C8 wiring and the capture-evidence usage line: `invocation-preflight.mjs` and `machine-plane.mjs` hold no home-directory printer (the cited lines are admission logic and a comment); not wired, follow-up.
- C26/C42 progress readback: no briefed file is a suitable verb host (`slice-queue.mjs` is not in scope); follow-up.
- SAR-ARGS naming of the arguments was already delivered in W1-I (`scripts/session-authority-repair.mjs` ~107, ~530); `session-authority-registry-part-1.mjs` untouched (no seam was needed: the library functions take the home and bound as parameters).
- B16: the integration wrapper prints `reason` (wins over `message`) and a string `repair`, so the evidence text is carried on `repair`, `reason` unchanged. No CLI re-runs the item qualification in this tree (`requalifyNativeGoldfishItemDelivery` has no script): the text names `slice-queue.mjs report` and says the host writes the record at the Goldfish stop.
- The pin's B2 case was edited after its first RED run: it first expected the refresh command inside `statusLine`; it now asserts the command is absent, because `scopePreflightToRole` withholds `refreshCommand` from a Goldfish/Critic and the status line is read by both.
- The new pin file needs registration in `harness/verify-suites.json` and the capability inventory (follow-up).
- Criterion binding AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
- Full Verify and integrated review were not run (Coordinator).
