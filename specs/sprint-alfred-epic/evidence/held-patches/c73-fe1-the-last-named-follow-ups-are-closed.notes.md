# c73-fe1 — the last named follow-ups of the C73 slices are closed

Order: this patch is the delta on top of the integration head ca5f0e3e5 (held patch c73-int2). It does not apply to a checkout that lacks c73-int2; apply c73-int2 first, then this patch.
Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it does

- Unused helper: the private `onboardingConsentMarkerPath` of `lib/guard/write-scope.mjs` (nothing called it; the live one is exported by `scripts/onboarding-consent-mark.mjs`) and its entry in `harness/guard-split-map.json` are removed.
- Narrower prepare lock (`scripts/critic-round-cli.mjs`): a plain range prepare (full-commit base and candidate, no diagnostic label, no delta) takes only the lock of its own folder (`<base12>-<candidate12>`) through its preflight and briefing work,
  so rounds on different folders prepare side by side; two prepares of the same folder still serialize (CRR-ROUND-BUSY). The repository-wide lock is taken only when the packet-id hook fires, which is right before the shared
  `scratch/session-critic-finalization-request.json` is written, and is held through the admit. Every other prepare (folder not known up front: symbolic base, label, delta) keeps the repository-wide lock for the whole run, as before.
- Round state rename (`lib/critic-round.mjs`): on the real file system the rename onto `round.json` goes through the existing bounded EPERM/EBUSY/EACCES retry (`moveFile` of the session authority registry); an injected `fs` keeps its own rename. No second helper.
- NGPS1 (`lib/native-goldfish-host-parallel-stops.test.mjs`): the stops that do not lose their release now get an explicit 60 s lock-wait budget like the lost one, instead of a share of the registered stop timeout.
- New cases in `lib/critic-round.test.mjs`: different folders do not wait on each other and the same folder serializes; the shared request window keeps the repository-wide lock; one injected transient EPERM on the round.json rename is retried, a non-transient code still fails and leaves no temp file.

## Checks (in the clone, one suite at a time)

- `critic-round.test.mjs` 23 of 23 (the two new lock and rename cases were red before the change); `prepare-dispatch.test.mjs` 93 of 93; `onboarding-consent-mark.test.mjs` 27 of 27; `guard-split-map.test.mjs` 26 of 26; `guard-split-contract.test.mjs` 6 of 6.
- `native-goldfish-host-parallel-stops.test.mjs` 6 of 6, five runs in a row after the change.

## Not changed / not proven

- The shared admit request path is still the one repository-wide file (many guards and consumers pin it); only the time the repository-wide lock is held shrank. Prepare of a delta round, a labelled round and a symbolic base still serialize repository-wide.
- The NGPS1 cause was not reproduced: the flake never failed in the clone, and a stress run under CPU load was not possible here. The fix removes the one wall-clock bound the siblings had (a share of the stop timeout) by reading; that it is the cause is a hypothesis.
- The Windows EPERM itself is still unmeasured on Windows; the case injects it through the registry's test seam.
- `critic-round.mjs` now imports `moveFile` from `session-authority-registry-part-1.mjs`; no layering or architecture suite was run against that import.
- The full Verify was not run.
