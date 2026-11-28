# C70 I: the Source return keeps the Critic's verdict beside its record, and one collect function reads it back for every runner

Slice S2 of `specs/sprint-alfred-epic/plans/c70/designs/design-t4-critic-round.md`. Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

## Apply order

The patch is the delta `8fef2a66e..HEAD` of the scratch clone `scratch/agent-out/c70-i`, which starts on the C70 integration clone. It applies only after C70 waves 1 and 2 (A, B, C, G, D, E, A3 and their registration commits) are applied; `apply --check` is exit 0 on the integration clone and expected to fail on the real HEAD before that. The check file does not run `git apply`.

**Blocker before the apply (one existing pin goes red, see "Not proven"): `session-critic-finalizer.test.mjs` line 3285 needs the one-line decision of the Elephant below.**

## What

- `lib/critic-source-return.mjs`: a non-split Source return now also writes `source-return-verdict.json` beside `source-return.json` (mode 0600, `wx`): the delta-constrained verdict whose digest the record binds, as `canonicalJson`. It is written after the record; a failed sidecar write changes nothing about the issued record (collect then refuses typed `CRR-SIDECAR-MISSING`). The record body and its key set are untouched (the G20-39 (c) case pinning the nine keys still passes). New export `CRITIC_SOURCE_RETURN_VERDICT_FILE`.
- New `lib/critic-round.mjs` (140 lines), pure functions over injected `fs`, `spawn` and `mergeFn`:
  - `readRoundState(root, folder)` / `writeRoundState(root, folder, state)` for `scratch/critic-briefing/<folder>/round.json`, closed six-key shape `pipeline.critic-round.v1` (`packetId`, `requestPath`, `briefings`, `runner`, `createdAt`); a malformed state or folder is `CRR-ROUND-INVALID` / `CRR-FOLDER`.
  - `collectRoundVerdict({ root, round, messageFile?, mergeFn? })` returns `{ ok: true, verdict, verdictSha256, origin, callerAuthored }` or a typed refusal `{ ok: false, code, message }`, never a thrown state of the packet:
    - record present: the sidecar is read (private bounded regular file), its `sha256(canonicalJson(verdict))` is re-checked against the record's `verdictSha256` and the record's `packetId` against the round; `origin: "source-return-sidecar"`, `callerAuthored: false`. Refusals: `CRR-RECORD-PACKET-MISMATCH`, `CRR-SIDECAR-MISSING`, `CRR-SIDECAR-UNREADABLE`, `CRR-VERDICT-DIGEST-MISMATCH`.
    - split round (told by the admission's `splitSha256`, or by child records): every child return must bind the verdict it carries, then the injected packet-form merge runs with `--root <root> --packet <id>`; its merged verdict is `origin: "split-merge"`, its typed refusal passes through unchanged (code and message). A split packet without any return reaches the merge's own `CSM-PACKET-NO-RECORDS`, never a hand-fed single verdict.
    - no record at all (the Codex default route): refused `CRR-NO-RECORD` unless `messageFile` (a regular file of at most 4 MiB inside the repository) is given; its content is parsed by the shared `extractCriticVerdict` and the result is `origin: "message-file"`, `callerAuthored: true`.
  - `admitOutcome(outcome, round)`: `SCF-RANGE-ALREADY-ADMITTED` whose message names the round's OWN packet (not a `(released)` one) becomes `{ status: "already-admitted", packetId, next: { step: "finalize", requestPath } }`; every other outcome stays `{ status: "refused", code, message }`.
- `scripts/critic-split-merge.mjs` is NOT changed: `runCriticSplitMergeCli` (the `--packet` form) was already exported; the lib takes it as `mergeFn` because a lib module never imports from scripts/ (the smaller change than moving the merge). `extractCriticVerdict` lives in `lib/critic-source-return.mjs` (not in `prepare-dispatch.mjs`), so it is imported, not injected.
- Tests: new `lib/critic-round.test.mjs` (8 cases) and one case in `scripts/critic-split-merge.test.mjs` (the packet form's typed one-line refusal that collect parses).

## Test-first

RED before the first production edit, only the hook-path case (`--name "the stop hook writes"`), a missing-behaviour assertion, not a harness error:

```
✖ C70-I the stop hook writes the Critic's verdict beside the record (mode 0600, exclusive) and its digest is the record's verdictSha256; the record body is unchanged
  AssertionError [ERR_ASSERTION]: the sidecar exists beside the record
    actual: false, expected: true
ℹ tests 1  ℹ pass 0  ℹ fail 1   exit 1
```

GREEN (clone `scratch/agent-out/c70-i`, one suite at a time, `test-in.mjs`): `lib/critic-round.test.mjs` 8 of 8; `scripts/critic-split-merge.test.mjs` 16 of 16 (15 existing + 1 new); `scripts/session-critic-finalizer.test.mjs` 149 of 150 (the one red case is the pin below, everything else, including the nine-key record case, green); check file 2 of 2.

## For the Elephant to register

- New case ids, suite `critic-round-tests` (new): `C70-I the stop hook writes ...`, `C70-I round state ...`, `C70-I collect (non-split) ...`, `C70-I collect refuses a sidecar ...`, `C70-I collect (split) ...`, `C70-I collect (no record, the Codex default route) ...`, `C70-I admitOutcome ...`, `C70-I collect: a split packet that holds no return yet ...`. Existing suite `critic-split-merge-repair-tests` gains `C70-I the packet form refuses a packet without any return ...`.
- `lib/critic-round.mjs` and `lib/critic-round.test.mjs` need an architecture map owner (the Critic round / source-return module group), a Verify suite registration in `harness/verify-suites.json` and an inventory row.

## Not changed

- The Source-return record body, its key set, the finalizer, the origin gate and the split records. No `critic-round` verb, no guard admission, no docs (slice S3).
- Sidecar for a split child: not written (the child records already carry their verdict and `critic-split-merge --packet` reads them).
- A record issued before this version has no sidecar; collect refuses it (`CRR-SIDECAR-MISSING`) rather than accept a hand-fed verdict. No fallback was built.

## Not proven / deviations

- **Existing pin goes red.** `session-critic-finalizer.test.mjs` line 3285 ("G20-72 ... a packet without a split keeps the single source-return.json") asserts `readdirSync(packetDir).filter((name) => name.startsWith("source-return"))` equals `["source-return.json"]`; the briefed sidecar name starts with `source-return`. That file is outside this slice's scope and an existing case may not be weakened, so this is reported, not repaired. The product reader `readCriticSplitSourceReturns` matches only `source-return-<64 hex>.json` and collides with nothing. Elephant's choice: (a) change that one filter to records only, for example `/^source-return(-[a-f0-9]{64})?\.json$/`, or let the expected list name the sidecar; or (b) amend the briefed sidecar name to one that does not start with `source-return` (two constants: `CRITIC_SOURCE_RETURN_VERDICT_FILE` and the literal in `critic-round.test.mjs`).
- **Hook-path case location.** The case sits in the new `critic-round.test.mjs`, not in an existing registered suite: neither `critic-split-merge.test.mjs` nor `critic-dispatch-preflight.test.mjs` drives `issueCriticSourceReturn`; the one suite that does is `session-critic-finalizer.test.mjs` (out of scope). It drives the real `issueCriticSourceReturn` against a hand-built claimed packet (packet, state, claim and admission files in the shape `openAdmittedPackets` reads), not one produced by the real admit path.
- **`admitOutcome` is not proven end to end.** It reads the packet id out of the message of `session-critic-finalizer.mjs` line 255. `admittedPacketForRange` excludes the packet being admitted, so the mapping applies to the re-run scenario of the design (a fresh preflight mints a new id and the admission names the round's recorded packet as the prior one); that scenario was not run against the real finalizer. A wording change at line 255 turns the mapping into `refused`, never into a wrong `already-admitted`.
- The split path was tested with an injected `mergeFn` and the real merge's refusal shape; a split round through the real merge with real child records was not run here (the packet-route walks live in `session-critic-finalizer.test.mjs`).
- Windows was not measured (modes are 0600 as for the record; `readJson` applies its Windows assurance check).
- The full Verify and the Critic review stay with the Coordinator.
