# c73-fb — every C73 test file is registered and every grown suite declares the ids it emits (partial: checkpoint)

Chain slice: the patch is the delta on the c73-int2 head (`998280c51`) and does NOT apply to the plain checkout. Apply c73-int2 head `998280c51` first, then this patch (`save-patch` printed `apply --check on scratch/agent-out/c73-int2: exit 0`; an exit 1 against the real repository is expected). Commit hashes differ between applications, so commits are cited by subject.
Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

## What

1. `harness/verify-suites.json`: the eight unregistered C73 test files are registered (name, file, invariantPinned, nonOverlapNote): `antigravity-pretool-guard-parallel-tests`, `pretool-dispatch-latency-tests`, `c73-wiring-follow-ups-tests`, `c73-guard-follow-ups-tests`, `native-goldfish-host-parallel-stops-tests`, `source-checkout-gate-pin-tests`, `security-triage-receipt-tests`, `pipeline-state-approve-push-proof-path-tests`.
2. `harness/config/verify-case-completion-augmentations.v1.json`: rows grown in place (growth only, `previousPolicySha256` kept) so each policy equals the ids the suite declares on descriptor 3: SSH010 (new row bound to the digest of the inline policy), GDW15, G23C011, DLR058..070, NGHF77..81, WG1-HEAL (stop-pair), RC20C010..011 (browser-evidence-preflight), `C73-G2-a-...`/`C73-G2-b-...` (host-state, inserted at their declared position), CDPF151..152, MRB22..26; new unbound rows for the three suites that had no policy: `c73-guard-follow-ups-tests` (C73GF001..015), `native-goldfish-host-parallel-stops-tests` (NGPS0, NGPS1, NGPS1B, NGPS2..4), `read-option-operands-tests` (ROPT001..022).
3. `harness/config/verify-case-completion.v1.json`: descriptor rows (required) for the two new declaring suites, in name order.
4. The pre-check lines "emitted 0 ... missing ..." for governance-scope, g23-read-help, stop-pair, browser-evidence-preflight, host-state and finalizer were partly a reading artefact: `run-cc.mjs` collects emitted ids with `[A-Z]{2,6}\d{2,3}`, which cannot see ids such as `RC14C001`, `NGSP1`, `NGHF-GL1`, `C27-...`. The parser verdict is the truth: governance-scope is accepted unchanged (suite emits all 29 ids); the other five did declare new ids (G23C011, WG1-HEAL, RC20C010..011, two C73-G2 ids, NGHF77..81). No declared id was removed or renamed; every "missing" id still exists in its test file.

## Measured (clone, `run-cc.mjs` or its saved stream with the parser), accepted

codex-session-start-hint (10), guard-dispatch-native-worker (15), governance-scope (29), devplan-shell-sanctioned-recovery (70), g23-read-help (11), read-option-operands (22), native-goldfish-host-finalizer (101), native-goldfish-host-stop-pair (32), browser-evidence-preflight (11), native-goldfish-host-state (108), c73-guard-follow-ups (15). `check-verify-case-completion.mjs` in the clone: only `VULNERABLE-UNREGISTERED pin-goldfish-bugfix-module-conflicts-with-qg-04-tests` remains (see Open).

## The three exit-1 suites

- `read-command-diagnosis.test.mjs` RCD41: a pin that must follow new C73 code. `lifecycle-gate.mjs` (C73 G7b) deliberately prints the shape of the admitted read for a bare `git config`; the pin still listed `git config` among the no-hint shapes. It is moved to its own assertion that the refusal names `git config --get <key>`; the write and other-shape cases keep the no-hint assertion. 46/46.
- `dispatch-briefing.test.mjs` (dispatch-briefing-binding-tests): the failing case is the happy-path line-bound wording, not DBG-DEEP-TIER. C73 FA trimmed `happy-path.md` to "line bound: the project's, default 1000"; the pin accepts both wordings, the bare-1000 assertion is unchanged. 286/286.
- `capability-inventory-checker-is-red-at-head.test.mjs`: 3 AC-121 cases red because `docs/product-capability-inventory.json` lacks the `runner-transcript-recovery-export-tests` and `-hosts-tests` surfaces (C73 S7b suites) and the baseline is stale. This is the inventory rebaseline step (out of scope); red at base was not measured (no base clone built here). 14 pass, 3 fail.

## Open

- native-goldfish-host-parallel-stops NGPS1 failed once under `run-cc` and passed on the re-run and under `test-in` (timing-sensitive).
- `pin-goldfish-bugfix-module-conflicts-with-qg-04-tests` has no row in `verify-case-completion.v1.json`; the file was touched by C73 G11/G11b; not examined.
- `native-goldfish-host-parallel-stops.test.mjs` case NGPS1 failed once under `run-cc` and passed on the re-run and under `test-in` (timing-sensitive under load).
- The registration checker now reports 0 UNREGISTERED but 8 UNCATEGORIZED-VERIFY-SURFACE until `docs/product-capability-inventory.json` gets the `verify-phase:` surfaces (inventory rebaseline step, out of scope).

## Not changed

- `docs/product-capability-inventory.json`, `docs/enforcement.md`; no test assertion; no production file.
