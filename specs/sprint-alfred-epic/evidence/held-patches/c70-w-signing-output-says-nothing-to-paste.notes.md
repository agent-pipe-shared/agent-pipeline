# c70-w — the PO-terminal success output says nothing needs to be pasted back (candidate 70, X11; X6 and X10 read)

Applies ONLY on top of C70 waves 1 to 7 and the ADR-0056 T1 addendum (the patch is the delta 86b0e0a98..HEAD of the clone; it does not apply to the real checkout before them; `apply --check` on the C70 integration clone: exit 0). Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
Origin: Codex greenfield finding X11 (2026-11-28): after three signatures the PO pasted a JSON success line into the chat although the agent's proof wait had already seen the record.

## What it adds

- `scripts/po-human-approval-part-1.mjs`: `signatureRecordedLine(result, { humanFacing, language })` (exported also through `po-human-approval.mjs`). It returns one plain line, `Your signature is recorded. The agent sees it on its own; nothing needs to be pasted into the chat.` (German: `Ihre Signatur ist erfasst. Der Agent sieht sie selbst; es muss nichts in den Chat eingefügt werden.`), only for a human-facing (TTY) successful `PO-HUMAN-SIGN-INTENT-READY` or `PO-HUMAN-CRITICAL-AUTHORIZATION-READY` result; otherwise the empty string.
- `scripts/po-human-approval.mjs` (CLI block): after the unchanged JSON, writes that line. The language is the ceremony's own: `resolveHumanFacingLanguage(repo)` (State `continuity.runtime.humanFacingLanguage`, `de`/`en`, anything else or unreadable resolves to English).
- The JSON line is untouched (`formatHumanApprovalCliResult` is unchanged; a non-TTY run prints pure JSON as before). Nothing a signature binds, no digest and no JSON field changed.

Commands that carry the line (an agent wait observes their proof): `po-human-approval sign-intent` (proof at the scratch sibling of the request; wait via `proof-wait.mjs`) and `po-human-approval authorize-critical` / push approval by signature (the scratch mirror, the wait of `signed-proof-wait.mjs`, C20e G20-76).

## Commands that do NOT carry the line (no agent-side wait for their record)

- `po-human-approval sign` -> `PO-HUMAN-PROOF-READY` (`po-human-approval.mjs` about line 803): writes the proof into the key directory; no wait or readback is wired to it.
- `signing-ceremony.mjs maintenance-window` (about lines 154-186): signs in-process and installs and verifies the window itself in the same run; no agent wait exists, and it already ends in `MAINTENANCE WINDOW OPEN`. Not changed.
- `guard-human-override.mjs authorize-by-signature` (about line 595) is not a PO-terminal command (the agent runs it after the PO signed; the guard-override signature itself is `po-human-approval sign-intent`, covered above). Not changed.
- `po-approval-gate.mjs` (line 50) prints a JSON verdict; it is an agent-side check, not a signing command.

## X6 (read only, nothing changed)

The repository-mode switch from `local-only` to `remote-tracked` is `scripts/repository-mode-promote.mjs` (header lines 4-20): it writes both calibration twins (`project/pipeline.json` and `.claude/pipeline.json`) in one run and prints `next: stage exactly these paths ... commit them as their own commit; the pre-commit hook admits this one-token change without a signature` (line 116). It is offered by `scripts/push-prepare.mjs` (lines 104-130) at the first push request against a project that says `local-only`. In this tree it signs NOTHING: it is a commit-boundary-admitted, unsigned, byte-exact one-token change (CGR-19). The signature the Codex run needed for the two mirrors is therefore not part of this route as it stands; any other change to the calibration stays on the signed guard-override route (line 34). If the run signed it anyway it went through the guard-override route, not through this command.

## X10 (read only)

`lib/critic-round.mjs` (header line 8) already parses a saved runner message with the shared extractor when the return file is missing and labels the result caller-authored. Existing test: `C70-I collect (no record, the Codex default route): refused without a saved message; with one the verdict is parsed by the shared extractor and labelled caller-authored` (`lib/critic-round.test.mjs` line 170). No work needed.

## RED and checks

RED (before the production edit), in the clone: `po-human-approval.test.mjs --test-name-pattern=C70-W` gave 3 of 4 failing on missing behaviour (`signatureRecordedLine` not exported); C70-W4 (JSON unchanged) is a control that passes before and after.
GREEN: `po-human-approval.test.mjs` 266 of 266 (after one correction: the German regex in C70-W2 first expected `nicht in den Chat` while the criterion only requires that the line says nothing needs pasting; the regex now follows the wording `nichts in den Chat`); `signing-ceremony.test.mjs` 5 of 5 (unchanged, no edit there); this check test.
New cases in suite `po-human-approval.test.mjs` (plain `node:test` cases, no case-completion row found; the Elephant confirms): `C70-W1` (sign-intent English line), `C70-W2` (critical authorization, German and unknown-language fallback), `C70-W3` (no line for PROOF-READY, a refusal or non-TTY), `C70-W4` (JSON unchanged).
Line counts: `po-human-approval.mjs` 980, `po-human-approval-part-1.mjs` 873.

## Not changed / not proven

- No end-to-end TTY run of the CLI block (the line builder is tested; the CLI block that calls it is three lines and was not exercised through a real terminal). The `--repo-root` flag is read from argv; without it the language resolves against the working directory.
- `po-human-approval-part-2.mjs`, `signing-ceremony.mjs` and `signing-ceremony.test.mjs` are unchanged.
- Full Verify, boundary and ratchet checks were not run in the clone.
