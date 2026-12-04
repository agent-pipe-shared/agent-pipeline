# c75 T — the guidance names the serial-depth approval and the derived delivery is proven end to end (candidate 75, T-D1 follow-up)

Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.
Base: the applied C75 chain at `38e97fbc3bd1fe1e383da476e703b5167c3d0506` (clone `scratch/agent-out/c75-t`). The chain is NOT in the real HEAD (NGHSZ01 and the C75 reference text are absent there), so `git apply --check` against the real repository root exits 1 (briefing-vs-repo mismatch, same as C75 N1); against the chain clone `scratch/clones/c75b` (HEAD = the base) it exits 0, and the check test applies it there, the root only where that clone is absent. It applies to the real tree once the chain is applied.

## What

| Item | Result |
|---|---|
| `references/happy-path.md` (step 3 serial-depth sentence), `references/implementation-continuation.md` | No longer say the cap is raised with `--max-serial-depth <n>`. Same words as `design-course.md`: cap stays 3, a real provider-before-consumer order deeper than 3 needs the PO's chat approval of that plan and depth, then `slice-queue.mjs approve-serial-depth --plan-sha256 <digest> --depth <n> --po-confirmed-in-chat` (bound to plan and depth); `--max-serial-depth` alone lifts nothing. |
| `lib/module-slice-proposal.test.mjs` MSP12 | Restated under QG-04, T-D1 named, case id kept, title adjusted: all three references must name `approve-serial-depth` and none may keep the flag as the way to raise the cap; same-file-one-slice, serialDepth, cap is 3 and provider-before-consumer assertions kept. RED before the reference edits (evidence file), GREEN after. |
| `lib/native-goldfish-host-state.test.mjs` NGHSZ01 | NGHSZ01 does build the derived state (unreadable registry, a slice integrated from commits). One assertion added: `readyAndLive(...).slices` entry `ITEM-AC-1` has `delivery === "delivered (derived from commits)"`, for each damage class. |

## Why

PO tile T-D1: a depth over the cap is approved in chat, bound to plan and depth; two references still documented the dead-end flag. The derived label was only proven at the observation level, not in the queue summary.

## Not changed

- `templates/prompts/agent-obligations.md` section 10 does not list `approve-serial-depth`, and is NOT regenerated: the slice-queue synopsis line is a hand-kept constant (`SCRIPT_SYNOPSES`) in `harness/scripts/generate-agent-obligations.mjs`, so regenerating yields the same bytes (`harness/scripts/generate-agent-obligations.test.mjs`, byte equality, 27/27 green in the clone). The vendored copy `plugins/pipeline-core/templates/prompts/agent-obligations.md` exists and is likewise untouched. Adding the verb needs one edit of that generator line (outside this write scope; the pin `pins/agent-obligations-synopses-match-the-scripts.test.mjs` already accepts verbs the script's `VERBS` table has) followed by a regeneration. Follow-up for the coordinator. No vendored plugin copy was touched.
- `guard-devplan.test.mjs` and MSP10 reference `--max-serial-depth` as a real flag, not as the documented route; left as is.

## Not proven

- The full Verify suite was not run. The NGHSZ01 assertion proves existing behaviour (green on first run); it is not test-first. The RED run covers MSP12 only.
- Exact change still needed for the obligations synopsis: line 145 of `harness/scripts/generate-agent-obligations.mjs` (`SCRIPT_SYNOPSES`) must list `approve-serial-depth` in its `verbs:` list, then regenerate both obligation copies.
