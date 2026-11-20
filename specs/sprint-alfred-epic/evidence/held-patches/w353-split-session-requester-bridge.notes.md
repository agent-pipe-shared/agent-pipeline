# w353 - split session-requester-bridge (candidate 33, slice C33-SPSRB1, plan row D.4 no. 12)

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## Headline: the briefed split cannot be delivered inside this scope; a smaller, green one is delivered instead

The briefing asked for the facade to end at or under 1,000 lines with the continuity verification exchange, the owner-route and
approved-controller runtimes and the child spawn and inspection moved out. Doing that is possible and was built and proven
(see "The full split", clone commit `064094ec4`, patch kept at `scratch/agent-out/w353/full-split-not-delivered.patch`, NOT
delivered), but it turns three existing suites RED that are green at the base, because each of them reads the facade's own TEXT:

| Suite and case | What it pins in `plugins/pipeline-core/lib/session-requester-bridge.mjs` as text |
|---|---|
| `lib/pins/windows-requester-ancestors-above-repository-are-human-controlled.test.mjs`, case B (line 234, `libSource('session-requester-bridge.mjs')`) | the declarations `osvWindowsBoundary`, `osvWindowsAncestors`, `osvWindowsRead` and the exact set of callers of `osvWindowsRead` (`osvWindowsPrivate`, `osvWindowsEvidence`, `osvWindowsPhysical`, `osvWindowsPhysicalRef`, `inspectSourceOwnedContinuityOwnerRouteInvocation`), all in one file |
| `scripts/finish-feature.test.mjs`, case C21D (line 1103) | at least five `ensureNamespace(r),'invocations'\|'transports','<prefix>-'+randomBytes(12)` publish sites in the one file |
| `lib/native-platform-process-observer.test.mjs`, NPO004 and NPO005 (line 36, `between('function osvProgram(actual){','\n/** Readonly original')`) | `osvProgram` followed by the comment that opens `inspectSourceOwnedContinuityVerificationRequesterFloor` |

A declaration those readers pin must stay in the facade file, and a part file may not import the facade (that would be an import
cycle), so everything that calls a pinned declaration must stay too. Measured with the extractor's own scan
(`scratch/agent-out/w353/closure.mjs`, throwaway): the reverse closure of the pinned set is 79 of 170 declaration units,
1,302 of 1,736 declaration lines. Only the lower helper layer (91 units, 434 lines of declarations plus imports) can move
without a test change. The three seams of the briefing sit inside the closure, so the facade cannot reach 1,000 lines and the
three examiners cannot both hold inside this write scope. The test files may not be edited here. Release path for the full
split: the three suites read the facade PLUS the part files (a concatenation helper). That was shown to work on the full split
with throwaway copies of the three suites that read a concatenation of the facade and the four parts: pin B 13 tests (4 pass,
9 skipped on Linux, 0 fail), NPO 5 tests (4 pass, 1 skipped, 0 fail), C21D 3 tests (3 pass). It is a test-side change for the
Coordinator or the PO to authorise, not something this slice may do.

## What is delivered (the patch)

`plugins/pipeline-core/lib/session-requester-bridge.mjs` keeps its path, all 45 export names and every behaviour and becomes the
facade over one new part file. 106 of its 185 top-level declaration names (91 of 170 declaration units) move, byte-identical and not rewritten:

| Layer | File (under `plugins/pipeline-core/lib/`) | Lines | Holds |
|---|---|---|---|
| 0 | `session-requester-bridge-support.mjs` | 576 | the module state (WeakMaps, AsyncLocalStorage and sets), `fail`/`exact`/`opaque` and the hashing helpers, repository and process observation (`repository`, `sameRepository`, `observePosixProcess`, `currentProcess`, `observedPosixArgv`), the private-store helpers (`privateDirectory`, `ensureNamespace`, `identity`, `processIdentity`), the descriptor handle (`createSourceOwnedDescriptorHandle`, `inspectSourceOwnedDescriptorHandle`), the transport-fault pair, the power-controller startup-acknowledgement decoders, the origin-exchange observers, `executableBytesSha256`, the OSV wire/frame/deadline helpers, the Windows private-store helpers (`osvWindowsStorage`, `osvWindowsRemember`, `osvWindowsWire`, `osvWindowsSpawnCurrent`), the owner-route argv helpers (`windowsSameArgvPath`, `ownerRouteExpectedArgv`, `ownerRouteRootArgumentMatches`) and the owner-route constants/refusal helpers, `isSourceOwnedContinuityOwnerRouteRequester`, `ownerRouteProcessStatus` |
| 1 | the facade `session-requester-bridge.mjs` | 1,431 (was 1,833) | the other 79 names, unchanged, in base order: the requester binding and transport, the child spawn and inspection, the continuity verification exchange, the approved-controller and owner-route runtimes, the retired-owner terminal context, the controlled and managed runtimes |

Ten export names are re-exported by the facade from the support file (`createRequesterTransportMethodFault`,
`createSourceOwnedDescriptorHandle`, `inspectSourceOwnedDescriptorHandle`, `inspectSourceOwnedRequesterChildOriginExchange`,
`isSourceOwnedContinuityOwnerRouteRequester`, `ownerRouteExpectedArgv`, `ownerRouteProcessStatus`,
`ownerRouteRootArgumentMatches`, `windowsSameArgvPath`, `withRequesterTransportMethodFault`); the other 35 export names are still
declared in the facade (45 in total, one export line in the facade). The facade imports the support
file in one direction only (graph: 2 modules, 1 edge, 0 back-edges, 0 cycles).

What stays behind in the facade, and why: the continuity verification exchange, the owner-route/approved-controller runtimes,
the child invocation spawn and inspection, requester binding and transport. The three text pins above hold them there; they are
the seams for the follow-up that adapts the three suites.

## Why

Plan `specs/sprint-alfred-epic/plans/architecture-remediation-plan-2026-11-20.md` D.4 row 12: the file is over its line bound
(1,833 lines, 21 non-test importers, 23 importing suites). The facade now ends under the 1,651 lines its `over-line-bound`
exception in `architecture/boundary-policy.json` accepts (read only), so the finding turns into a satisfied exception. It does
NOT end under 1,000.

## How it was made

`harness/scripts/guard-split-map.mjs` (second source after w341): `list` lexed the whole file (185 declaration names, 170 units)
with no failure; a throwaway map (scratch, not delivered) assigned every name to the facade or the one part; `graph` reported
`2 modules, 1 edge, 0 back-edges, 0 cycles`; `extract` wrote the part and the facade; `check --complete` reported
`170 declarations and 0 statements byte-identical, 0 missing, 0 duplicate, 0 different, 0 misplaced, 0 unknown`. Unlike w341 the
facade is the extractor's own output, so its import block is REGENERATED (only the imports the remaining declarations use,
double quotes, the part's names merged into one import line); w341 kept the original import block. The declarations of the facade
are byte-identical (`check`: 79/79). Defect of the extractor found and worked around (harness/* untouched): for a multi-name
`const a=..., b=...` statement it adds `export` only when the FIRST name has a cross-module consumer, so two statements
(`OSV_WIRE_MAX,OSV_FRAME_LIMIT,OSV_TTL_MAX` and `usedChannels,ownedChildren`) were missing the leading `export` and a throwaway
script added it (whitelisted transform (a)); `check` accepts the result. The extractor's `check` could not be given the facade
as a `.mjs` argument in this shell (the closed grammar refuses a script argument that mentions the control-plane directory), so the
facade was checked from a copy.

## Proof (clone `scratch/agent-out/w353/clone`, base f28cb3ab0)

- Export surface, base module versus result module, one throwaway script (`scratch/agent-out/w353/equiv.mjs`) that imports both:
  `export names: 45 identical (sorted); functions: 45 (typeof, name, length, source text equal: 45); non-function exports: 0`.
- Line counts: facade 1,431 (base 1,833), `session-requester-bridge-support.mjs` 576.
- Boundary check on the clone: violations 127 to 126, excepted 29 to 30; by rule `over-line-bound` 49 to 48,
  `unowned-path` 78 to 78; no `forbidden-dependency` before or after; no new rule class; the new part is under 1,000 lines.
- Check test of this patch (4 cases: patch exists, `git apply --check` on the repository root or already applied, only the facade
  and new `session-requester-bridge-*.mjs` files are touched, the facade shrinks and each part is under 1,000 lines): RED before
  the work (patch absent, 4 of 4 failing, exit 1), GREEN after (4/4).
- Suites: see "Suites run" below.

## Kernel list entries needed

`plugins/pipeline-core/lib/session-requester-bridge.mjs` is an entry of `NEVER_LIFTABLE_KERNEL_PATHS`
(`plugins/pipeline-core/lib/guard-maintenance-window.mjs`), so every first-party file it imports must be listed too and named in
`docs/guard-maintenance-window-threat-model.md` (case GMWKC03). New file to add:

- `plugins/pipeline-core/lib/session-requester-bridge-support.mjs`

`lib/guard-maintenance-window-kernel-closure.test.mjs` case GMWKC01 reports 8 violations at the base (routine-repair,
critical-action-approval-card, human-command-render, security-adapters, security-scanner-diagnostics) and 9 with this patch;
the one new violation is `session-requester-bridge.mjs imports ./session-requester-bridge-support.mjs`. That is the Coordinator's
protected-route edit after hand-back, not a stop for this slice. (The full split would have added 8, naming four part files.)

## Suites run

Run one at a time in the clone with `scratch/agent-out/test-in.mjs`, on the delivered (one-part) result. Green:
`scripts/installed-bootstrap-import-closure.test.mjs` 1/1; `lib/git-hook-runtime-snapshot.test.mjs` 8/8;
`lib/git-hook-runtime-snapshot-fast-verify.test.mjs` 13 pass, 6 skipped, 0 fail;
`lib/pins/git-hook-runtime-snapshots-go-stale-after-plugin-changes.test.mjs` 44/44;
`lib/pins/kernel-closure-check-masks-violations-after-the-first.test.mjs` 8/8;
`lib/pins/windows-requester-ancestors-above-repository-are-human-controlled.test.mjs` 13 tests, 4 pass, 9 skipped, 0 fail (the
text pin, case B);
`lib/native-platform-process-observer.test.mjs` 5 tests, 4 pass, 1 skipped, 0 fail (the text pins NPO004/NPO005);
`lib/agy-session-authority.test.mjs` 6/6 (run on the full-split variant only, not re-run on the delivered one);
`lib/codex-host-process-journal.test.mjs` 6/6 (entry through the import cycle partner).
Red, identical at the base (environment, not this change): `scripts/finish-feature.test.mjs` 110 pass, 1 fail, the failing case is
P3 (the CLI case), which fails the same way in the real tree at the base; C21D, the text pin of that file, passes (3/3).
Red on the full split only: pin case B, C21D, NPO004, NPO005 (the headline).
Kernel closure `lib/guard-maintenance-window-kernel-closure.test.mjs` GMWKC01: 8 violations at the base, 9 with this patch (the one
new one is the facade importing the support file; see "Kernel list entries needed").
NOT finished: `hooks/guard-lifecycle-ready.test.mjs` was started and exceeded the 120 s foreground limit; its result was not read.
Importing suites NOT run by this slice: every other importer of the facade, among them `scripts/win-authority-readiness-and-preflight`
(imports the namespace), `scripts/design-approval-route.e2e`, `scripts/pipeline-state-result-bootstrap`,
`scripts/pipeline-state-revocation`, `scripts/session-authority-repair`, `scripts/codex-critic-session-route`,
`scripts/goldfish-antigravity-live-host`, `lib/darwin-requester-integration`, `lib/agy-session-dispatch`, `lib/agy-final-return`,
`lib/agy-item-delivery`, `lib/native-goldfish-host-*` (state, finalizer, finalizer-regression, stop-pair, stop-read-scope,
parallel-admission), `lib/session-authority-registry-*`, `lib/model-family-*`, `lib/architecture-prospective-companion`. The
Coordinator runs the full set. Classification of every test mention of the file: all others are imports or dynamic imports of the
facade; the three text readers are named in the headline.

## Not changed

No export name, signature or behaviour; no map, boundary policy, fitness model, baseline, `harness/verify-suites.json`, test file
or other protected path; no new schema, status, writer or mirrored copy; only `session-requester-bridge.mjs` and one new
`session-requester-bridge-support.mjs`. The three text-reading suites above are untouched (green with this patch). The base's
8 kernel-closure violations are untouched.

## Not proven / open

- There is NO same-stem suite for this file (`rg --files plugins/pipeline-core | rg session-requester-bridge` lists only the
  module). The briefing's first DoD check is a briefing-versus-repo mismatch and was not verifiable as named; importing suites
  were run instead.
- Importing suites not run: see the list under "Suites run". Verify, Critic review and PO acceptance are not run.
- The briefed outcome (facade at or under 1,000 lines, the three seams moved) is NOT met; it needs the three source-text suites
  to read the part files as well (see the headline). A decision for the Coordinator: authorise that test-side change and then
  apply the full split instead (base-identical object, clone commit `064094ec4`).
