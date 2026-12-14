# Epic/feature design approval

Load this before the first `submit-plan` for an `epic` or `feature`. The
Coordinator owns the sequence; routine preparation is agent work. ADR-0085
governs the receipt-based flow: one independent design review, delta follow-ups
until it passes, and one final PO decision. Do not assemble a design-workflow package
or register an authoring dispatch as an approval input.

Normal architecture/design choices use Chat tiles with concrete options,
tradeoffs and a recommendation. Preserve the PO's actual selections, affected
contracts and digest-bound decision lineage in this same fixed design submission.
The configured final design approval covers those selected decisions together
with the design; when a signature is required, obtain one bundled design
signature. No separate normal ADR terminal, activation or adoption signature is
added. After genuine aggregate approval, the sanctioned source consumer verifies
the binding and materializes the approved records internally. Chat selections
alone do not grant implementation authority or let an agent self-approve records.
Exceptional recovery and higher-layer exceptions retain their applicable checks.

Advisor capability preflight is model-free for these profiles. Consultation is
on demand for one concrete question, reason and digest-bound evidence, under
the existing Advisor-consult contract. Bootstrap, resume, Compact, a configured
route or export consent does not by itself trigger consultation. There is no
mandatory initial Advisor course or exception rationale when no consultation
was needed; capability evidence is not an Advisor answer.

1. Complete the material input, PRD, Spec and bound companions in draft. Any ADR
   drafts (`create-adr.mjs` + `--refresh`) MUST be bound with
   `bind-adr-proposals.mjs` BEFORE dispatching the design review
   (`prepare-dispatch.mjs design-review` refuses unbound drafts with
   `ADR-DRAFT-UNBOUND`, and `design-review-receipt.mjs create` auto-attaches
   bound companions when `--companion` is omitted). Finish relevant document
   corrections before binding the final source hashes.
   Run deterministic checks for paths, hashes, references and configured
   verification. A project check script runs in draft from `tools/checks/`
   (`node tools/checks/<name>.mjs [args]`) when it is committed and unchanged
   against HEAD (ADR-0098); in draft you cannot write there yourself, so a new
   check is added during implementation or by a human, and a one-off probe
   stays `node scratch/<name>.mjs` with no argument. Check explicit machine-checkable rules; do not invent
   arithmetic from prose. Preserve the separately adopted Reader-review course
   and evidence; it is not the independent technical design review.
   Spec acceptance criteria (shape of `templates/spec.md` §5; `submit-plan`
   refuses otherwise with `PLR-HANDOFF-NO-CRITERION` / `PLR-HANDOFF-CRITERION-UNSUPPORTED` /
   `PLR-HANDOFF-NO-JOURNEY`):
   a normative table with a header row and rows like
   `| AC-1 | WHEN <trigger>, THE system <behaviour> | <test file> |` (or numbered
   `1` / `R-2` rows under an acceptance-criteria heading). Each user-facing
   criterion carries `Journeys:` and `Asserts:` in its own text (a table cell or
   an indented continuation line), e.g. `... Journeys: entry by link and by
   form; reload mid-save; second submit after an error. Asserts: the stored
   record holds the new title.` A criterion no user sees is tagged
   `[not user-facing: <reason>]`; `[user-facing]` forces the duty.
2. Obtain one independent review of the final design sources. Resolve its
   findings; while a round leaves findings open, run a delta follow-up (fresh
   reviewer, only the open findings and what changed) until a round passes, and
   bind the final receipt to the current sources. Do not add a separate readiness child
   that repeats the content review. Preserve the report and canonical review
   receipt, including the receipt chain when a delta is used. Produce each
   receipt with `node <plugin-root>/scripts/design-review-receipt.mjs create`
   (`--repo`, `--feature`, `--report`, `--prd`, `--spec`, `--out`; `--companion`,
   `--previous` for the delta and `--open-finding` as needed; an `--open-finding`
   id is upper-case letters and digits starting with a letter, in 2 to 8
   hyphen-joined parts such as `AC-155` or `DESIGN-REVIEW-3`, so `F1` is refused
   as `DRR-FINDING-IDS` and the refusal names the id). It reads the
   sources and the report from disk and stamps the review time, runner and
   reviewer model itself. Never write or edit a receipt by hand: a hand-written
   receipt is not admissible evidence. Never pass `--requested-route` or
   `--observed-identity`: a self-asserted value is refused with
   `DRC-OBSERVATION-UNATTESTED` (only the typed fallback record,
   `--fallback-reason-code`, may carry a route). On Claude the plugin hooks
   record the end of each `readiness-reviewer` dispatch with the host's model;
   write the report with `node <plugin-root>/scripts/design-review-receipt.mjs
   export-report --repo <root> --out specs/<feature>/evidence/design-review-report-<N>.md`
   (it automatically redacts absolute host paths when writing `--out` and prints
   one line; `create` verifies cleanly against that exported redacted report
   without requiring `--original-report` on the happy path; if an unpublished
   original is also kept separately under `evidence/` or `scratch/`, pass it
   with `--original-report`), and `create` stamps
   the observed model into the receipt itself. A Claude round without that
   observation (a report written by hand, a session started before the hooks
   were loaded) says `unobserved`, and `present-plan` refuses it
   (`PLAN-DESIGN-REVIEW-UNOBSERVED`): dispatch the review again and start a new
   initial receipt. On Codex and Antigravity there is no observation route yet;
   their receipts say `unobserved` visibly and are presented.
   **Before `create`:** run `export-report` (above) so the report exists on disk
   and its observation is bound; a `create` without the exported report has
   nothing to bind. Order per round: review returns, `export-report`, `create`, commit.
   The step between the returned review and `create`, per runner (`design-review-receipt.mjs` has the
   subcommands `create` and `export-report` only; there is no `finalize` step for a design review):

   | Runner | Step before `create` |
   |---|---|
   | Claude | `design-review-receipt.mjs export-report --repo <root> --out specs/<feature>/evidence/design-review-report-<N>.md` |
   | Codex | no `export-report` (it needs a Claude observation); write the returned text to the report file as returned, then `create --report` (receipt says `unobserved`) |
   | Antigravity | no `export-report` (it needs a Claude observation); write the returned text to the report file as returned, then `create --report` (receipt says `unobserved`) |
   Dispatching the design review: the `critic-review` skill is for implementation
   batches (diff range, batch preflight) and does not fit uncommitted design
   sources. Dispatch the agent type `pipeline-core:readiness-reviewer` instead.
   On Codex (where plugins do not register custom `agent_type` names), follow the
   exact `spawn_agent` call printed by `prepare-dispatch.mjs design-review`
   (`agent_type: "explorer"`, `fork_turns: "none"`, read-only shell file
   inspection on the bound paths).
   **Preferred zero-override generator (admitted in `draft` on every runner):**
   run `node <plugin-root>/scripts/prepare-dispatch.mjs design-review --root <root> --feature <id> --prd <prd> --spec <spec> [--previous <receipt>] [--model-id <model>]` — it auto-fills `Ruleset-SHA:` from the loaded plugin version, stamps the briefing, and requires no PO override and no `dispatch-briefing.mjs binding` call.
   Its briefing needs a line `Ruleset SHA: <sha>` (`ruleset-sha` or `=` also
   read; without it `DISPATCH-NO-RULESET-SHA`) and a `Requested route:` line
   naming a model of the runner you are on, as your model-role readback gives
   it (a `claude-` name on Claude, a `gpt-` or `codex-` name on Codex, a
   `gemini-` name on Antigravity; without one `DISPATCH-NO-MODEL`), and
   none of the contamination phrases (claims-to-verify, hunt list, expected
   verdict). Naming Opus additionally needs `Batch scope (MP-07):` and a
   rationale line (`DISPATCH-OPUS-NO-BATCH-RATIONALE`). The dispatch call itself
   also names the model: on Claude the tool-layer `model` parameter, on
   Antigravity the `Model` field of every native subagent entry; without it the
   dispatch is refused (`DISPATCH-MODEL-MISSING`) and the refusal prints the
   selectors the configured route admits. Then create the receipt.
   Every finding the report leaves open goes into the receipt as one
   `--open-finding <id>`: a report that says ready while it still lists findings
   is `open-findings`, not `pass`, and the PO sees that when signing.
   After a delta round that still reports open findings: correct the sources
   and run the next delta round (`--previous` the last receipt), while one is left.
   **The review is one full round and at most two delta rounds (C30-6, PO
   2026-11-16).** Round 1 is the one full review. Rounds 2 and 3 are delta rounds
   (`--previous` the last receipt; a fresh reviewer that reads only the open
   blocking findings and what the correction changed). There is no round 4:
   `create` refuses it (`DRR-ROUND-CAP`). **Order matters:** after every review
   round, BEFORE you correct anything, write the report (`export-report`), create
   the receipt over the unchanged sources (a receipt binds the bytes the review
   read) and commit it; only then correct the sources and dispatch the next
   delta. A fresh full review after round 1 is never the route: the dispatch of
   the next `readiness-reviewer` is refused while an observed round has no receipt
   (`DISPATCH-DESIGN-REVIEW-NO-RECEIPT`, Claude's host observation; a round
   older than 48 hours counts as abandoned). If a correction was already committed
   before the round had its receipt, do not restore the old bytes in the tree:
   create the receipt with `--sources-at <the commit the reviewer read>` (an
   ancestor of HEAD); the PRD, Spec and companion bytes then come from that commit
   and the next round is a delta over the corrected tree. The reviewer separates
   **blocking findings** from **questions** (`agents/readiness-reviewer.md`); the
   receipt's `--open-finding` ids are exactly the report's `Blocking findings:`
   ids, checked against the bound report text (`DRC-FINDINGS-SPLIT`), and a
   question never holds the design. A report with only questions is ready.
   An answer to a question written to its own file next to the Spec leaves the
   reviewed bytes unchanged; an edit of the PRD, the Spec or an ADR draft after a
   receipt makes the next round a delta (`present-plan` refuses
   `DCC-REVIEW-RECEIPT-BINDING` until it has one), so choose that knowingly.
   **The course is complete after a pass (C66-DR, PO 2026-11-25).** When a round's
   receipt says `pass`, do not dispatch another reviewer: a further round over the
   same PRD, Spec and companions is refused (`DRR-COURSE-COMPLETE`, from `create` and
   from `prepare-dispatch.mjs design-review`), and the next step is `submit-plan`
   (which refuses `PLAN-SUBMIT-REVIEW-MISSING` until a receipt over the current PRD and Spec exists, C75 G GW-12),
   then `present-plan` with every receipt so far, initial first. Only a change to
   the PRD, the Spec or a bound companion since the pass (an answer written into
   one of them counts; a separate answers file next to the Spec does not) keeps a
   further delta round admissible, within the cap of 3.
   **One call after a reviewer returns (C66-DR, toil sweep T3):** add `--stage` to
   `design-review-receipt.mjs create` (and `--answer <path>` once per answer file
   written for the round). It writes the receipt, runs `git add --` on exactly the
   receipt, its bound report and the named answer files (nothing else, never
   `git add -A`), and prints `staged` and `commitCommand`: the one plain
   `git commit ... -- <those paths>` to run next, as its own call. The script itself
   commits nothing; the commit stays your single command. Without `--stage` nothing
   is staged, as before.
   Before `submit-plan` a correction
   is an ordinary edit and commit; `reopen-design` exists only for a package
   that was already submitted. A delta over unchanged documents may only withdraw findings of the round before.
   `present-plan` refuses while the last receipt is `open-findings` and a delta
   round is left (`PLAN-DESIGN-REVIEW-OPEN`, it names the next delta round); after
   round 3 it no longer refuses: the findings still open are carried in the
   design binding, stated in the signing text, and the PO signs them knowingly or
   sends the design back. Pass every receipt of the chain, initial first. A source
   change after a passing delta round is carried as `unreviewedSourceDelta`, which
   the PO signs knowingly. For `Ruleset SHA:`, prefer `prepare-dispatch.mjs design-review` above (auto-filled in `draft` without a PO override; never run `dispatch-briefing.mjs binding` during `draft`). If writing a round-1 briefing directly, the `Ruleset SHA:` value is the
   `rulesetSha` that `node <plugin-root>/scripts/dispatch-briefing.mjs binding ...`
   prints (the preflight's loaded content identity, else the installed identity,
   else a hash of the plugin root); the dispatch guard only checks its format.
   While the feature is still a draft the development-plan gate can refuse that
   call (`GUARD-DEVPLAN-SHELL`, lane `opaque-script-execution`): then use the
   seven-character suffix of the preflight `version` as the `Ruleset SHA:`; a
   PO override is not needed for this.
3. Use the sanctioned source-binding and document-integration routes. Update
   digests once, after the last edit: `create-adr.mjs --root <root> --refresh`
   without `--slug` recomputes every ADR draft, and the PRD's
   `technical-spec-sha256` line takes the digest of the final `spec.md`. Commit
   the finalized sources, bound companions,
   review reports and receipts. Before presentation every bound path must be
   a tracked, unmodified regular file. If bound or submitted sources require
   material edits, use the current inspector's sanctioned draft recovery;
   never edit authority markers manually or invent a rebind command.
4. Author the architecture design package in the draft PRD (physical map,
   fitness model, baseline and the declared implementation surface, committed
   in draft) before `submit-plan`; without it `submit-plan` refuses with
   `ARCHITECTURE-DESIGN-PACKAGE-REQUIRED`. Source files stay out of the draft
   commit until `set-phase implementation`.
   Cut rule and size facts for that package. These are judgements, not
   measurements of your project: calibrate them as the last sentence says.
   A module is one responsibility along a domain seam, a part that two people
   could build without talking to each other: it owns its directories
   exclusively, publishes a small interface (`publicContracts`) that other
   modules use while its internals stay private, declares acyclic
   `allowedDependencies`, and has `verificationEntryPoints` that run without
   the rest of the system. Justify a cut by that separability, never by a size
   target; more modules than responsibilities is a cost. An agent reads the
   index (one line per module), then only the touched module and the
   interfaces of its allowed dependencies, so the limit on modules is the index
   and the cap of 64 modules per design (`MAX_MODULES` in
   `lib/module-slice-proposal.mjs`); 20 to 40 is a comfortable judgement. A
   feature that crosses modules is cut into one dispatch per touched module,
   provider before consumer (the interface change first), modules at the same
   depth in parallel, an integration check last; a very large module first
   gets narrower dispatches by declared paths, and a part with its own
   responsibility and a one-way dependency is then carved out as its own
   module. Files: one read page of the Claude runner is about 64 KiB or 2,000
   lines (one measured bytes-per-token ratio from one reading, so a judgement);
   a hand-written source file over the project's line bound (default 1000 lines,
   test files excepted; rule `over-line-bound` of
   `scripts/architecture-boundary-check.mjs`) is a finding of the check, and bytes and context cost are reported and never
   block. Calibrate: measure the project's own hand-written source at adoption
   (50th, 90th, 95th and 99th percentile in lines and bytes); a ceiling belongs
   at or above the 95th percentile and never above one read page, and where
   the 95th percentile is already above a page the project adopts with
   exceptions and a remediation list, not with a higher ceiling; after each
   release compare the dispatches that touched large files with those that did
   not (tool uses, correction rounds, Critic findings) and move the numbers on
   that evidence.
   Parallel-wave slicing guideline (soft, non-blocking): when a feature or
   greenfield design delivers three or more distinct domain responsibilities
   (for example independent screens, workflows, or services above a shared
   core/store), prefer cutting a thin shared foundation module, disjoint domain
   modules with explicit `publicContracts`, and a thin integration/shell module
   so `slice-queue.mjs wave` can fan out independent slices in parallel
   worktrees and keep Critic diffs compact. Keep this as a soft design
   guideline: never split a small single-responsibility feature artificially.
   Modules that write the same file are one module, and the proposal bundles
   them into one slice. Before the first dispatch read `serialDepth` from
   `module-slice-proposal.mjs` or `slice-queue.mjs wave`: the advisory threshold
   is 3. A real provider-before-consumer order deeper than 3 emits a
   non-blocking advisory warning (`MSP-SERIAL-DEPTH` / `SQ-SERIAL-DEPTH`) and
   proceeds with no extra PO confirmation (`--max-serial-depth <n>` adjusts the
   warning threshold).
   Cut an early shell (C75 G, R-19): a thin shell plus one module (reload, one error
   state) right after the foundation, with its own automatic acceptance test and no
   own PO gate; `module-slice-proposal.mjs` prints `earlyShell` and a late shell is a
   notice, never a refusal. The queue and the proposal count serial depth by one
   definition (`serialDepthDefinition`: slices not done or cancelled).
   Vertical-Slice-Gate (`DBG-VERTICAL-SLICE-FIRST`, aligned identically across
   all runners — Claude, Codex, Antigravity): a technical first-slice
   sequencing rule requiring the first thin vertical slice (foundation + early
   shell with an executable check) to land before parallel module fan-out. It is
   not a separate human PO approval gate unless the project's Spec explicitly
   declares one, and creates no extra signature or confirmation detour.
   For buildable deliverables (standalone HTML, ZIP archives, or binaries), record in the Spec/delivery contract whether the built output is committed and distributed or generated on demand.
   Architecture Decision Records (ADRs) in draft: before `submit-plan`, author
   a numbered ADR via `node <plugin-root>/scripts/create-adr.mjs --root <root>
   --slug <slug> --title "<title>"` (or `--from-design` after declaring the
   path in `adrReferences`) for every significant, hard-to-reverse choice in
   the design (technology stack, persistence/offline strategy, security/auth
   boundary, cross-module contract, or module cut), link each ADR path in the
   affected module's `adrReferences`, refresh digests once with
   `create-adr.mjs --root <root> --refresh`, and bind every proposal with
   `node <plugin-root>/scripts/bind-adr-proposals.mjs --root <root> --feature <id> --carrier <design.md> [--selection <po-selection.json>] --draft <slug>`
   before dispatching the design review (`--selection` is optional: when omitted, drafts bind as `pending-design-approval` proposals covered by the single design approval in signature or chat mode, with zero extra approval gates; `present-plan` lists every bound ADR alongside PRD & Spec). PRD `adrReferences` must cite
   `docs/adr/000N-<slug>.md`, never `docs/adr/draft-*.md`. Do not leave `docs/adr/` empty
   when an epic or greenfield design establishes foundational architecture
   choices; draft ADRs travel inside the same bundled design approval with no
   extra PO signature or chat confirmation detour.
5. Establish an exact current submission with `submit-plan` when needed. This
   is mechanical agent work, not another PO permission. Inspect the resulting
   state. For `epic`/`feature`, use `present-plan --by <presenter>
   --review-receipt <repo-relative-json-path>`, repeating `--review-receipt`
   once per delta follow-up of the current review chain.
   `--by` is an actor attribution, not a substitute for approval.
   Supply every distinct tracked receipt of the chain in chain order. The retired
   `--design-workflow-package` flag is rejected with `DWP-PRESENT-RETIRED`;
   it is not a recovery route.
6. The lifecycle writer checks the current source/receipt binding mechanically:
   PRD/Spec hashes and technical marker, register/traceability consistency,
   tracked unchanged paths, receipt/report provenance and committed candidate.
   Resolve typed inconsistencies through the returned sanctioned actions; this
   check does not judge content or replace the independent review. Present the
   final design, then follow the inspector's exact action for the configured
   single PO approval ceremony. Only that final recorded decision opens
   implementation. No separate package or Advisor-exception approval is added.

`pipeline-state inspect` is the current action authority. Its receipt request
does not dispatch reviewers or waive ordinary authoring/provenance obligations.
The approval binding must be rebuilt after material source or review drift;
an older receipt or approval request is not current evidence. Keep historical
approval evidence intact and use typed migration hints for retired machinery.

### Local/offline web-app design checklist

- Request durable browser storage via `navigator.storage.persist()` where user data is persisted locally.
- Require undo or explicit confirmation before destructive deletes.
- Document in `README.md` that clearing browser data deletes local state and that `file://` origins isolate storage separately from `http://localhost`.
- Finalize `README.md` before Critic Round 1 (avoids ending carry-forward) and run `pipeline-core:browser-verifier` for web/UI features before close.
- Verify browser navigation, offline reload, and reload/process-restart persistence acceptance criteria against a real headless browser process (or real process restart for non-browser stores) from the first vertical slice onward — in-memory, same-process, or title-only checks do not satisfy those criteria.
