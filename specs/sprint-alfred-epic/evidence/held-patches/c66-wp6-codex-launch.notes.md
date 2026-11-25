# c66-wp6 — Codex launch: serial handshake, typed route refusal, briefing by reference (off by default)

Apply order: this patch is the delta on top of the held patch c66b (it edits the same files). It does NOT apply to a checkout without c66b; apply c66b first, then this one. It touches only
`scripts/codex-native-dispatch-prepare.mjs`, `hooks/guard-dispatch-native-worker.test.mjs`, `lib/native-goldfish-host-state-part-1.mjs`, `lib/native-goldfish-host-state.test.mjs`,
`hooks/native-goldfish-host.mjs` and `lib/briefing-file-reference.mjs` under `plugins/pipeline-core/` (no change to `native-goldfish-host-state-part-2.mjs`, the facade or the profile registry).
Criterion binding: AC-175 is the closest existing accepted criterion (a fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.
Plan: S2 changes A and B, S3 Codex half, WP-6. PO decision 3 (briefing by verified file plus digest) and decision 6 (the Codex handshake is serial) are answered yes.

## What it changes

- **Handshake (S2 A).** `prepareCodexNativeDispatch` refuses a prepare while this session holds an unclaimed prepared state of ANOTHER dispatch inside its bind window:
  `CODEX-PREPARE-UNCLAIMED-PENDING`, naming that dispatch, with the repair "spawn the prepared dispatch first ... workers still run in parallel, only the launch handshake is one at a time".
  The check runs before the guard admission, so a refusal leaves no state (pending state, association, queue row, route record). The same dispatch prepared again stays idempotent; a state whose
  window passed (120 s for a hook-admitted token, 300 s for a prepared token) and a state already claimed by a started child do not block; another session never blocks.
  `findUnclaimedCodexPending` (part 1, already exported by the facade) gained an optional `exceptDispatchId` / `nowEpochMs` and returns `dispatchId`; the bind rule is untouched (two unclaimed
  states of one session and type are still ambiguous).
- **Route check (S2 B), step 0 result.** The configured-route comparison already runs at preparation: the guard's admission calls `configuredNativeCodexRoute` inside the registry boundary
  (`native-goldfish-host-state.mjs`) and refuses a difference before any spawn, but under the generic `SDC-AUTHORITY-UNAVAILABLE`. The plan's reading that the mismatch is only found after the
  spawn is not what the source shows for a prepared dispatch (the stop recheck, `recheckConfiguredNativeRoute`, is a second check of the same facts). The prepare step now names that
  refusal `CODEX-PREPARE-ROUTE-MISMATCH` with the model and effort of the briefing and the repair (regenerate with `dispatch-briefing.mjs build`, be on a branch; a route change is the PO's).
  The same fault covers a route not in its default state and a detached HEAD, so the text names all three. No change to the profile registry was needed.
- **Briefing by reference (S3), default off.** No "route switch" for a Codex pointer exists in the checkout (searched `config/runner-capabilities.json`, the profile registry, `guard-dispatch.mjs`,
  `prepare-dispatch.mjs`): the switch is therefore a closed environment value, `PIPELINE_CODEX_BRIEFING_BY_REFERENCE=supported`; any other value keeps the full text. When on, the prepared answer's
  `spawn_agent.message` is the generator marker line, the `pipeline-briefing-file: <path> sha256=<digest>` line and one fixed sentence (under 400 characters); `briefingDelivery` says `pointer` or `full-text`
  (always present) and `briefingSha256` carries the digest. The pointer is verified with `loadReferencedBriefing` BEFORE the admission (`CODEX-PREPARE-POINTER-UNVERIFIED`, no state left).
  A private record `{dispatchId, sessionId, path, sha256}`, keyed by the prepared token, is kept in `agent-pipeline/run/codex-briefing-by-reference/` (NOT in `native-goldfish-host-commit/`: that
  directory is inventoried against a closed list of entry names and an extra file made every start fail `NGHS-CODEX-ASSOCIATION-WRITE`, found while testing). If the record cannot be kept the full text is
  returned with a warning. At the child's SubagentStop (`hooks/native-goldfish-host.mjs`) a file that no longer matches the record is refused: `NGHF-BRIEFING-FILE-CHANGED`, no host commit, the message names the
  file and the recovery route; an unchanged file commits exactly as before. The dispatch guard is not changed: it still sees the full text in the prepare step.

## Checks

RED (before the production edit, in the clone): `native-goldfish-host-state.test.mjs` 91 of 92 passed (NGHS05B failed: no `exceptDispatchId`); `guard-dispatch-native-worker.test.mjs` 9 of 13 passed
(GDW10 handshake, GDW11 route code `SDC-AUTHORITY-UNAVAILABLE` instead of `CODEX-PREPARE-ROUTE-MISMATCH`, GDW12 no `briefingDelivery`, GDW13 no pointer).
GREEN: `guard-dispatch-native-worker.test.mjs` 13 of 13 (GDW10-GDW13 new; the corpus count assertion went 9 to 13); `native-goldfish-host-state.test.mjs` 92 of 92 (NGHS05B new). Both ran in the clone at its committed HEAD, which is the patch.
Case change with justification: GDW10 first asserted that the second dispatch is `prepared` once the first child started; the fixture's second slice depends on the first (same item), so the guard itself
holds it (`NGHS-ITEM-INTEGRATION-DEPENDENCY-HELD`). The assertion now pins that the guard, not the handshake, judges it; the "prepared after claim" path is the unit case NGHS05B.

## Not changed / not proven

- Step 0 probe: whether the Codex SubagentStart hook can hand the child the file text as start context, and its size limit, was NOT probed (no Codex host here). Route 1 (start context) is not built; the child reads
  the file itself (route 2), which is why the stop-side digest check exists. The route stays off until a Codex run shows a child reading its pointer and following it.
- The switch is an invention of this patch (no existing one); its owner should decide whether it belongs in the runner capability table instead (outside this write scope).
- `prepare-dispatch.mjs` / `happy-path.md` still describe the full-text spawn for Codex (WP-10 owns them). Wave builds (S2 C) are WP-10.
- A re-prepare of the same prepared state with a changed briefing file keeps the old digest record; the stop then refuses it (intended); no repair beyond rebuilding the file is offered.
- Full Verify and the Critic round were not run. No new test file; the cases are in the registered files.
