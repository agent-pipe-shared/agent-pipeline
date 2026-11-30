# c73 G6 — the Antigravity adapter keeps its override proof and prints Windows forms

Applies AFTER the held patch c73-int2 (head 26d79f26d): it is the delta `26d79f26d..d76395e47` of a slice clone that started on that head, and `git apply --check` against a checkout without it fails by design.
Checked against the integration clone: `apply --check on scratch/agent-out/c73-int2: exit 0`. Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- **AG2 — the signed override's public proof is kept and carried (audit integrity).**
  - `human-guard-override-c34-7-core.mjs` (`authorizeHumanGuardOverrideBySignature`): after the proof has been verified, the five public fields (`schema`, `intentSha256`, `keyReference`, `publicKey`, `signatureBase64`) are written as `signatureProof` into the MAC-chained `authorized` ledger event (both the first write and the replay write). Never a key. It is NOT in the capability file: `human-guard-override-c34-5-core.mjs:143-156` pins that file's exact key set, and `:205-215` compares `humanApproval` with the event.
  - `human-approval-trace.mjs`: new `readRetainedOverrideProofs(common)` (plan digest to proof, oldest first; reads the ledger without the MAC key on purpose, a proof is checked against the committed trust anchors by its user; a line that is not JSON, a non-authorization event, a proof that is not exactly the five fields or holds key material retains nothing). The trace rebuilds the guard-override intent from the capability's own `repository` and `selectionSha256` (the recipe `buildHumanGuardOverrideSignatureIntent` signs), compares it with the proof's `intentSha256` (`INTENT-MISMATCH`), then runs the same signature, trust-anchor and digest chain as a push proof. A signed capability with no retained proof keeps `PROOF-NOT-RETAINED-IN-CAPABILITY`; a chat one stays attribution-only.
  - `audit-proof-collection.mjs` (`collectAuditProofs`): a retained proof is carried as kind `human-guard-override` like plan-approval and push. Scoping rule: the latest 8 retained proofs of the ledger (`MAX_OVERRIDE_PROOFS`), so the 16-proof bound never evicts a plan or push proof (`human-guard-override` sorts first); the overflow is named `PROOF-NOT-CARRIABLE:override-limit`. A signed capability without a retained proof still yields the typed gap, which outranks a chat attribution; a fully retained store yields no gap.
  - `audit-bundle.mjs`: one README sentence says where a signed override's proof is carried and that the gap item now means one WITHOUT such a proof.
- **AG1b — Windows PowerShell forms.** `copy-safe-command.mjs`: `inSessionShellPlatform({ toolName, hostPlatform })` returns "powershell" for a PowerShell tool on any host and for any other shell tool on a Windows host (Antigravity `run_command`, Codex shell), "posix" for a Bash tool (Git Bash included) and for a POSIX host. The caller that picked bash is `lib/guard/denial-route.mjs:231` (`toolName === "PowerShell" ? "powershell" : "posix"`), owned by slice S7c: see follow-up 1.
- **AG7e — Critic template.** `templates/prompts/critic-review.md` and the vendored copy (byte-identical, the vendored-sync pin is green): report-format item 7 names the verdict block with the six keys the Antigravity return check demands (`findings`, `deliberately_not_flagged`, `trajectory_verdict`, `trajectory_evidence`, `briefing_violations`, `pass`), says `pass` is derived, not a score, and that a partial review sets it false and says so in `trajectory_evidence`.
- **AG8 — fitness class 1.** `architecture-fitness-evaluators.mjs`: `pipeline.user.yaml`, `pipeline.yaml` and `project/<file>.json|yaml|yml` (one level) are no unowned finding. `project/src/app.js`, `project/nested/x.json`, `projects/x.json` and a root-foreign `pipeline.user.yaml` still are (negative case).

## Checks (in the slice clone, one suite at a time)

- `audit-bundle.test.mjs` 71 of 71 (RED before: 69 of 71, the two new collector cases; evidence file `evidence/C73-G6-...-red-evidence.txt`); `human-approval-trace.test.mjs` 16 of 16 including an end-to-end case through the real `recordHumanGuardDenial` to `authorizeHumanGuardOverrideBySignature` and the trace; `copy-safe-command.test.mjs` 37 of 37; `architecture-fitness.test.mjs` 82 of 82.
- Regressions: `human-guard-override.test.mjs` 202 pass, 1 skipped, 0 fail; `guard-human-override.test.mjs` 41 of 41; `check-vendored-template-sync` 6 of 6; `generate-vendored-canon` 9 of 9; `critic-briefing-build` 28 of 28; `architecture-boundary-check.test` 103 of 103.
- `...check.test.mjs` (4 cases): patch exists and is non-empty, touches only the allowed files, both template copies carry the same added lines naming the six keys, no guard or `record-only-paths` file touched.

## Follow-ups (outside the write scope)

1. `plugins/pipeline-core/lib/guard/denial-route.mjs:231` (slice S7c): replace the selector with `const inSessionPlatform = inSessionShellPlatform({ toolName });` (import from `../copy-safe-command.mjs`). Until then AG1b is delivered as the helper only; the footer of a Windows Antigravity host is still POSIX. `human-guard-override-c34-3-core.mjs:151/452/478` hand out `boundedOpaqueCopyCommand` blocks with every shell (not selected by tool), left as is.
2. `docs/audit-bundles-technical.md:104` and `:127` still say an override capability keeps no proof; they need the carried case.
3. AG7e hook side: `hooks/antigravity-pretool-guard.mjs:202` (`CRITIC_VERDICT_REQUIRED_DENIAL`) already names the same six keys; no change needed, the template now says it before the refusal.
4. B17 AGY verdict capture (measured, no change made): capture exists on the `send_message` path (`issueAntigravityCriticReturn`, `antigravity-pretool-guard.mjs:175-196`, refusal once per child at `:280-290`). The file has no stop-event handler, so a Critic that ends without a `send_message` to its parent is never captured and no verdict file at `verdictPath` is read there. The AGY transcript behind the report is outside the repository and was not available; the exact change cannot be named without it. Candidate: at `:176`, also treat the child's write of its round `verdictPath` as the return.
5. Registration: no new test file in the clone. The deliverable `...check.test.mjs` is a new file and needs registering by the Coordinator.

## Measured, not changed

- AG1 shell: the Antigravity host runs Windows PowerShell 5.1, not 7. Basis: the coordinator's `scratch/c73/s6.briefing.md` (5 of 5 wave-2 workers and two Critic children: `&&` rejected, `ls -la` parameter errors, `rg` absent) and the triage line of the AGY report; I did not run anything on that host. Input for G7's `&&` rule: refuse `&&` with "separate calls" on that host.

## Not changed / not proven

- AG8 `specs/*` is deliberately NOT excluded although the briefing names it: the existing case `architecture-fitness.test.mjs:350-352` pins `specs/f/plan.json` as an unresolved-module finding and an existing case may not be weakened. (`lifecycle.json`, `result.md`, `evidence/**` and every `.md` were already skipped.) Decision needed from the PO if more `specs/` files should count as Pipeline-owned.
- `record-only-paths.mjs` is shared with the push gate and was not touched.
- A legacy capability armed before this patch has no retained proof and stays the typed gap; nothing is back-filled.
- The ledger read does not verify the MAC chain; a forged line could only add a public proof that fails the trust-anchor check in the trace (the bundle carries it as a public object, never as a verdict).
- `audit-bundle.test.mjs` was already 1012 lines and is now longer (about 1055); no new file was made because the targeted check names this suite. The repository's `architecture-boundary-check.mjs` could not be run on the clone under the guard (`GUARD-DEVPLAN-SCRATCH-SCRIPT-PRODUCT-WRITE`); only its unit suite ran. The full Verify was not run.
