# ADR-0106: product acceptance in signature mode is a signed proof (stage 1, local)

> Agent-Pipeline · Sprint Alfred · 2026-11-20

**Status:** accepted (2026-11-20, PO tile: release the ADR). Drafted while the PO was away (candidate 33 topic list, T4). Nothing is built: the build of stage 1 is a separate protected-route work item, and stage 2 stays undecided (the four questions at the end).

**Context source (PO, 2026-11-19):** the PO asked whether the acceptance of a feature can be a signature instead of a chat sentence, tied to the push signature. The read-from-code analysis is [`specs/sprint-alfred-epic/plans/c33/acceptance-by-signature-analysis-2026-11-19.md`](../../specs/sprint-alfred-epic/plans/c33/acceptance-by-signature-analysis-2026-11-19.md).

## Context

The acceptance question of the one-shot close comes after the candidate Verify and before the irreversible state close (stop `ONESHOT-ACCEPTANCE-REQUIRED` in `finish-feature.mjs`). The answer is a fixed affirmative form and becomes `acceptance.md`, an attribution record: nothing is signed, and an agent could pass `--human-acceptance` with an invented answer. The push signature comes later, after the close, and binds only the last closed feature. The signature infrastructure (key outside the repository, `po-human-approval.mjs`, stop-and-rerun with a proof as in the SBOM override) already exists in every project, and `gates.push_approval: signature|chat` ([ADR-0056](0056-push-approval-mode.md)) is already the one switch for how a human clears a gate.

## Decision

1. **In `signature` mode the product acceptance of the one-shot close is a signed proof** of a new critical-action kind `feature-acceptance` (the pattern of the existing kinds in `po-human-approval.mjs`). The close stops with a signature card (the feature, the candidate commit, the Verify result, the open checks, and the line "how I really started it") and one ready command; the PO signs in the terminal; the close is rerun with `--acceptance-proof`; the proof is checked against the candidate HEAD, the feature id and the digest of the open checks, and the tree must not change in between.
2. **`acceptance.md` then says "by signature".** A rejection stays free chat text without a proof and starts a correction round as today; the design stays closed.
3. **In `chat` mode nothing changes:** the fixed affirmative question stays, and so does its attribution label.
4. **Stage 2 is not decided here:** coupling the acceptance to the push signature of a remote repository needs the decisions listed below.

## Consequences

- The affirmative forms (English and German), the "first sentence" rule and `ONESHOT-ACCEPTANCE-NOT-YES` disappear in signature mode; acceptance becomes proof instead of attribution.
- Cost for the PO: three steps (copy the command, `approve`, the passphrase) instead of one sentence, and the terminal of the machine that holds the key (no answer from a phone or the web).
- It amends the C28 decision "one fixed affirmative form" for signature mode only, and adds a kind to a trust-boundary file (protected plugin source; the PO commits). Many acceptance tests (C22, C28, C30G) would be restated for the changed requirement (QG-04, legitimate). Windows and WSL signing parity has to be checked.
- The chat path stays, so the code grows by one path.

## Decisions the PO has to take

- **Stage 1** (local, signature mode only): released by this ADR; it is built as its own protected-route work item.
- **Decided 2026-11-20 (PO tile) for question (3) of stage 2:** acceptance belongs to merge or release, not to every push. A push to a review branch stays possible without acceptance, and checkpoint pushes never accept. Nothing is built for it; questions (1), (2) and (4) stay open.
- **Stage 2 (remote), only after these:** (1) order: acceptance after the irreversible close needs "closed, not accepted" as a first-class status, never called "done"; (2) storage: acceptance may live only in the signed push proof and the state, never as a tree file after the signature; (3) semantics: a push is not always acceptance (backup, review branch, pull request), so the coupling must be visible on the push card and in the signed subject, checkpoint pushes never accept, and a push to a review branch without acceptance must stay possible, or acceptance belongs to merge or release; (4) several closed features per push: list and accept each, or one push per feature.
