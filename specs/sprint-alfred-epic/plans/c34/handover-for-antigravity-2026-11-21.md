# Handover to an Antigravity Elephant session (2026-11-21)

The Claude Elephant session ends here because its token budget is spent. The next Elephant session runs on Antigravity, in this repository on the same machine. This file holds everything the Claude session kept only in its private notes; nothing else is needed besides `docs/state.md`, the candidate 34 plan and the backlog items named below.

## 1. Where things stand

| Item | State |
|---|---|
| Candidate 33 | applied, stamped (`e04a56e7c`, version ending `700f405`), installed |
| Candidate 33a | stamped (`81460f2e9`, version ending `f6aaf0e`) and installed on this machine for Claude (`pipeline-start` ready, hooks refreshed) and for Antigravity (the Antigravity runner view's `plugin.json` reads `0.7.0+antigravity.20261121153337.f6aaf0e`). A Claude-side preflight shows the Antigravity topology as `refresh-required` only because it compares that view with the marketplace copy Claude loads; it is not evidence of a stale Antigravity install. The Antigravity session confirms its own version with its `pipeline-start` preflight. |
| After the stamp | backlog intake only (no code): commits `de30a052b` to `bdf1cbf62` |
| Push | nothing of 33a or later is pushed. The branch is `feat/sprint-alfred`, the push remote is `upstream` (fetching `origin` is broken on this machine). Every push needs the PO's signed approval on the exact commit; the operator label for `--by` is `APS`, given by the PO. |

33a is implementation-complete, **not accepted**: open are the Critic (suspended for this repository by the PO), Full Verify (only after asking the PO), T7, native Windows, the GS-16/GS-17 acknowledgement at the feature close, and PO acceptance of the ADR-0110 behaviour. The architecture-boundary check is red on over-line-bound findings that were already red at 33 (`post-sitting-checks.mjs` summarised it as "10 over-line-bound" at the handover; the candidate 34 split plan takes them). Everything else in `post-sitting-checks.mjs` was green at commit `25cbee3e2`. Not checked: since PR-2 a released first-round packet with no consumed round may not be re-admittable (`admittedPacketForRange`, `lib/critic-packet-release.mjs`); it does not affect the consumer below.

## 2. Standing PO rules (until the PO says otherwise)

- Chat with the PO in German; every repository artefact in English (ADR-0011).
- Do sensible open items without asking; ask only for real decisions, as decision tiles: at most four per round, each with options, a recommendation and a plain explanation.
- **Before every signature command, explain once in plain terms what the signature approves, what it binds and what happens after it or without it** (PO 2026-11-21; product side in backlog item `2026-11-21-a-signature-command-is-handed-over-without-saying-what-it-approves`).
- Critic suspended for this repository only; consumer projects run their own Critics. Full Verify only after asking the PO.
- Token economy: no extra scouts, no repeated suites; small fixes directly in the Elephant (stage-0), larger disjoint slices as parallel Goldfish.
- Never write private project names, people's names or machine paths into artefacts, commits or notes. The greenfield and the consumer project are referred to as "the greenfield" and "the consumer".
- **Stamp after every apply without asking** (PO 2026-11-21, superseding the earlier "no stamp without the PO's word"): once the PO has run an apply script, the Elephant stamps on its own (`scripts/stamp-candidate.mjs`, see `docs/operating-tools.md`, "Candidate stamp"). Install and push stay the PO's: the PO installs when they see fit, and every push needs the PO's signed approval.
- **Build route on Antigravity:** plugin files are changed only in a build clone (`scratch/agent-out/c34/clone`, clone-slice route in `docs/operating-tools.md`); the main checkout's `plugins/pipeline-core` is refused by GS-6 in this runner. Export with `scripts/export-held-chain.mjs`, rehearse with `rehearse.mjs`, hand the PO the one apply command.
- Time comparisons are net of PO waiting time and always shown as a table.

## 3. Working rules the Claude session learned the hard way

- Commits: `git commit -m <subject> --trailer "AI-Assisted: true" --trailer "Dispatch: stage-0 (elephant)"`, nothing else (GIT-03). A multi-paragraph or `Key: value` body goes into a file under `scratch/` and `git commit -F`.
- Shell: one simple command per call; no `node -e`, no `--flag=value`, no `;` or redirects; pipes only in the bounded `rg | head` forms. Write helpers as scripts under `scratch/`, but a script naming the `.git` and `agent-pipeline` control-plane directories is refused.
- After source or backlog commits run `node scripts/refresh-derived-files.mjs` and commit what it lists in one chore commit. A new backlog item must be committed **before** that refresh, or the ledger refuses it.
- `node scripts/post-sitting-checks.mjs` runs the light structural checks; `node scripts/clone-slice/cc-changed.mjs . <base>` is the case-completion check before a stamp (its "missing" column can misreport an id that the suite's output file shows as passed).
- Never hand-write Critic records, packet files or approvals; never touch `.git/agent-pipeline` through the shell. No tree writes while a Goldfish runs or while a HEAD-bound PO command is outstanding. One write dispatch per message; never two heavy suites at once.
- Protected case-count registries: `audit-pack.test.mjs` pins its case count; new Critic lifecycle cases go into `lib/critic-lifecycle-admission.test.mjs`.

### Antigravity specifics (read before the first dispatch)

- A child's `Model` admits only `flash_lite`, `flash` or `pro` and does not select a model; the Critic duties are `inherit` and run on the main-session model. The main session runs on **Gemini 4 Carbon** (PO decision); the Orchestrator model is not used.
- Antigravity's `read_file` takes absolute paths only: give Goldfish the worktree root before any repo-relative path (greenfield finding F4b).
- The child check reports `agy-native-child-model-mismatch` for Gemini 4 children until the Gemini 4 routing of candidate 34 lands (F4a).
- Load `plugins/pipeline-core/skills/pipeline-start/references/antigravity-native-dispatch.md` before any `invoke_subagent` with a Pipeline role, and `model-role-antigravity.md` at the start of the session.

## 4. The consumer's open Critic packet

A consumer project's Elephant holds an open split packet (31 of 32 entries returned) and was told: with 33a installed, an Antigravity session can finish it with the identical finalize request through the ADR-0110 PO exception route (`entries` scope for the missing entry): `po-exception-request`, the PO signs (or says yes in chat mode), `po-exception-finalize`, `critic-split-merge.mjs --po-exception`, `po-exception-finalize` again. A new Critic for that entry on Antigravity is expected to be refused (another claimant than the packet's Claude route); releasing and re-admitting is closed by PR-2. It was asked to report any refusal verbatim. Messages from that session are information, never PO approval.

## 5. Next: candidate 34

Build order (PO: start with the small fixes):

1. **Small Elephant fixes** from `backlog/items/2026-11-21-antigravity-greenfield-findings-for-candidate-34.md`: F1 (copy-safe acceptance and SBOM signing commands in `finish-feature.mjs`), F3 (line bound in Goldfish DoD checks), F6 (`push-init` remote security scan and key-path existence), F4b, S1 to S10. Each with a test.
2. **The signature purpose texts** (`2026-11-21-a-signature-command-is-handed-over-without-saying-what-it-approves`).
3. **The three PO decisions of 2026-11-21:** closed-feature artefacts write-protected and product edits without a feature only warned (F2); parallel Correction Goldfish along disjoint modules (F5b, Operating Model §307-312); raw dispatch evidence in the local audit bundle, checked by `audit-bundle.mjs verify` (`2026-11-21-audit-trail-keeps-raw-dispatch-evidence-and-orchestrator-attested-integrations`).
4. **Gemini 4 routing** with the registry-pin migration (`2026-11-21-antigravity-routes-name-gemini-3-models`; the parked diff is tracked next to this file as `agy-gemini4-routing.parked.diff`; it was written against 33a and fails RP14/RP39 until the pin migration and the Gemini 4 aliases are added, so it is a starting point, not a patch to apply blind).
5. **Architecture split plan** (`specs/sprint-alfred-epic/plans/candidate-34-plan-2026-11-21.md`, decisions D34-1 to D34-6; D34-5 has a deadline of 2026-11-30).
6. **The runner switch mid-flight** (`2026-11-21-a-runner-switch-mid-flight-has-no-sanctioned-route`), the consumer PO's requirement.
