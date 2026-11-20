# w443 — ADR-0106 stage 1, slices S0 and S4: the ADR addendum and the signature-mode acceptance in the close references (candidate 33)

Documentation only. Built in a sibling clone of the candidate 33 build clone (base d7ee9b3960483664aae9531d8b9c35e6bc17694e); the patch is the diff of one clone commit against that base. Plan of record: `specs/sprint-alfred-epic/plans/c33/acceptance-by-signature-stage-1-plan-2026-11-20.md` (sections A to D). Every name below is that plan's.

## What it adds

- **S0, `docs/adr/0106-product-acceptance-in-signature-mode-is-a-signed-proof.md`:** one appended section, "Addendum (2026-11-20): the PO answers for the build of stage 1". It records E1 (a) with the selector order `gates.human_approval` then `gates.push_approval`, E2 route X ("critical-action kind" read as "approval-intent kind", no new member of `CRITICAL_ACTION_KINDS`, no change to `pipeline-state.mjs` or `project/critical-human-proof.json`), E3 (optional `--started-note`), E4 as changed by the PO (commit, tree and the Critic course key, not the round or packet id; fallback commit and tree only with the course field `null`), E5 (no Verify digest), E6 (no audit-bundle item), the "no weaker gate" statement and the honest limits of plan B.4 (what a signature proves and does not). The existing text is untouched.
- **S4, `plugins/pipeline-core/skills/close-feature/references/close-feature-detail.md` (section A):** the acceptance heading says which mode it describes; a new paragraph for signature mode (stop `ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED`, the one `po-human-approval.mjs sign-intent --repo-root <root> --request <request path>` command, the rerun with `--acceptance-proof <proof path>`, what is signed, `--human-acceptance` records nothing, decline unchanged, the evidence files `acceptance-signature-request.json` and `acceptance-signature-proof.json`) and the table of the stop codes of plan B.5 with their repairs.
- **S4, `plugins/pipeline-core/skills/pipeline-start/references/happy-path.md` (acceptance paragraph):** one paragraph after the chat-mode one, with the same facts in shorter form and a pointer to the references file.
- **S4, `plugins/pipeline-core/skills/close-feature/SKILL.md`:** ONE pointer sentence at the end of the existing "Reference" paragraph. File size by `wc -c`: 22924 before, 23124 after (+200 bytes). The Antigravity limit of 22500 bytes applies to the body after the frontmatter, as `install-agy.test.mjs` C30I-S1A measures it; that suite is green on the final state (31 tests, 30 pass, 0 fail as printed), the margin left is small.

## Why

ADR-0106 Decision 1 makes the product acceptance in signature mode a signed proof; the stage 1 build (S1 to S3) changes the close, and an agent reading the references would otherwise keep telling the PO to answer in chat. The text is written against the plan's fixed names so it can be built in parallel with S3.

## Binding

The criterion binding AC-108 is the closest existing accepted criterion (the briefing's own source binding); the code comments cite it for the acceptance work of C22, C28 and C30G, while its Spec text at `specs/sprint-alfred-epic/spec.md` is about another item (the plan's section E.2 names the mismatch). The PRD and the Spec are unchanged.

## Not changed

- No code, no test, no suite registration. Nothing is stamped, installed or pushed. No new mirrored ADR copy under `plugins/pipeline-core/docs/adr`.
- The chat-mode acceptance text (the long paragraph in `close-feature-detail.md`, the chat paragraph in `happy-path.md`) is unchanged except for the heading qualifier in `close-feature-detail.md`; chat mode is documented as unchanged.
- The ADR status line ("Nothing is built") and Decisions 1 to 4 stay as they are; the addendum is the reading to build.

## Not proven

- The documented behaviour does not exist yet: it describes what S1 to S3 build. Until they are applied the close still asks the chat question in every mode.
- E4 (needs a PO decision): whether the close can read the Critic course key, and whether it is stable across a released round, was NOT established. Code observations only, not proven: `resolveRegisteredCriticCourseIdentity` in `lib/critic-course-admission.mjs` builds `courseIdentity.courseKey` from a repository fingerprint, the feature id, the manifest path and digest and the genesis candidate, which it takes from the first retained round when one exists (so a later delta round is plausibly covered); `finish-feature.mjs` has no call into that module, and the resolver needs a registration commit and an accepted reference that the close does not hold today. The addendum states the decision and the fallback condition (commit and tree only, course field `null`) and leaves it to the build to establish availability and stability first.
- The stop-code spellings follow plan table B.5 (six codes, including `ACCEPTANCE-NO-TRUST-ANCHOR`); the abbreviated list in plan B.2 item 2 can be read as `ACCEPTANCE-PROOF-NO-TRUST-ANCHOR`, and the briefing says "five codes". The code slices must use the same spelling as these documents or this patch must be adjusted.
- Windows and WSL signing parity (plan slice S5) and the full Verify run were not made.

## Checks that ran (clone, one at a time, final state unless noted)

- Docs contract check: first run red (a markdown link to the plan, tracked at the real HEAD but not in the clone base, was reported as an untracked target); the link was replaced by a code-span path and `node harness/scripts/check-doc-contracts.mjs --root <clone>` then printed "Documentation contracts valid" (exit 0).
- Green: `install-agy.test.mjs` (31 tests, 30 pass, 0 fail), `lib/pins/happy-path-guide-names-only-existing-scripts.test.mjs` (6/6), `runner-capabilities.test.mjs` (6/6), `generate-runbook.test.mjs` (25/25), `dispatch-briefing.test.mjs` (212/212), `lib/pins/close-feature-names-reconcile-order-and-close-evidence.test.mjs` (5/5), `harness/scripts/generate-elephant-role-prohibitions.test.mjs` (13/13), `lib/pins/critic-round-cap-and-delta-scope-are-not-enforced.test.mjs` (12/12), `onboarding-consent-mark.test.mjs` (16/16), `lib/pins/antigravity-design-phase-scripts-refused-in-draft.test.mjs` (15/15), the held-patch checks w30g4 (2/2) and w30i1 (2/2).
- Kernel closure: `lib/guard-maintenance-window-kernel-closure.test.mjs` 1/1, `scripts/installed-bootstrap-import-closure.test.mjs` 1/1, `lib/git-hook-runtime-snapshot.test.mjs` 8/8 on the patched clone; no "before" run was made, and the diff holds no `.mjs` file, so no import changed. Kernel list entries needed: none.
- Not run: `finish-feature.test.mjs`, `close-path-e2e.test.mjs` (no code changed). The new check file `w443-acceptance-by-signature-docs.check.test.mjs` is not in `harness/verify-suites.json` and needs registration if Verify should run it (TP-13, not done here).
