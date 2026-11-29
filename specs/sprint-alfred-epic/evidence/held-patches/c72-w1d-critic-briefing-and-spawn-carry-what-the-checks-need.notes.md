# c72-w1d — the Critic spawn and briefing carry what the checks need (candidate 72, slice W1-D)

Developed and tested in a shared clone of the applied chain at 76c3679a0f21ab01eb6cc46b9703238b03066f7e (clone-slice route). Criterion binding: AC-264 is the closest existing accepted criterion
(fresh bounded attempt); the PRD and the Spec are unchanged.

## What it changes

- B5 spawn: `critic-round prepare` on Claude prints `model` in every spawn entry (the fill result's `next.model` when it names one, else the `--model-id` the briefing's MODEL_ID slot was filled with), and its note says to issue ALL launches in ONE message (C24).
- B5 tier: the printed admit request keeps `route.modelTier` an open slot (a placeholder pin requires it) but its hint now names the tier that follows the signed Spec, the same zone decision as `criticDutyForPreflight`: `sonnet at effort high` by default, `opus` only for a signed critical zone the diff touches. `criticZoneSelection` moved above the request build (no logic change).
- B27 / C29 / C30 (briefing): `lib/critic-briefing-build.mjs` names commits, the delta range, the diff command and the ruleset by their 12 character id on Claude/Codex and in the Antigravity envelope (`shortId`; git resolves it, `guard-dispatch` reads 7-40 hex). The template (root and vendored copy, byte-identical, sha256 cb1aad6b4bce025066c6aa1b9fdd34b84a3e66c7cdb880a009d42ffa65473393) gains a `Compact bootstrap` line (two files, preflight exactly once), an `Admitted commands` line (`git log -1 --format=%H%x20%T <commit>`, `sha256sum <file>`, the `critic-correction-input-bindings.mjs derive` command) and "print the confirmation line only after an exit-0 preflight in this session"; `agents/critic.md` and `agents/critic-high-risk.md` carry the same sentence (frontmatter untouched).
- C14: `skills/critic-review/SKILL.md` states one route per review.
- C40: `dispatch-authorship-verify` marks an orchestrator-attested delivery `informational: true` (verdict stays UNVERIFIABLE, classification unchanged, line says `(informational)`); `exitCodeFor` exits 0 for it; `--strict` keeps exit 1; any other UNVERIFIABLE still exits 2, FAIL 1.
- New pin `lib/pins/critic-briefing-commands-are-admitted.test.mjs`: every `git`/`sha256sum` span of the rendered briefing and of `agents/critic.md` goes through `isReadOnlyDiagnosticCommand`; the `critic-round` spawn model/note cases; the C14 sentence.

## RED first (quoted from the clone, before the first production edit)

- critic-round spawn: `actual: undefined, expected: 'claude-sonnet-5-5'` (and `'sonnet'`).
- preflight: `the review tier is named: actual '<FILL route.modelTier: model tier of the Critic route>', expected /sonnet/`.
- briefing build: `claude: no 40-64 hex run` (8 runs found), the exit-0 sentence missing, `a Compact bootstrap line` false, `git log -1 --format=%H%x20%T <commit>` missing.
- authorship: `informational: actual undefined, expected true`.
- pin C30: `the briefing suggests git log -1 --format=%H%x20%T ...` (the three required spans missing).

## Checks (clone, one suite at a time, final state)

- critic-dispatch-preflight.test.mjs 149/149, critic-briefing-build.test.mjs 23/23, dispatch-authorship-verify.test.mjs 80/80, the new pin 5/5.
- prepare-dispatch.test.mjs (not editable): full run 68/73 before a lost space in the diff command was fixed; the filtered rerun of the five affected cases then showed 4 red (the pins below), so the expected full result is 69/73 with the four follow-up reds.

## Changed existing case (justified)

- `critic-briefing-build.test.mjs` C37-ENFORCE-AGY-PARITY: the `delta-range:` assertion now expects the 12 character ids (B27); it pinned the two 40 character values this finding removes.

## Follow-ups (red only because a file outside the write scope pins the old behaviour)

- `plugins/pipeline-core/scripts/prepare-dispatch.test.mjs` line 1106 pins the exact spawn keys (`entryId, prompt, subagent_type, tool`): it must list `model`.
- same file line 353 (`Re-critic (MP-07)` with full ids), line 386 (`commit: <full id>` rows of the envelope), line 554 (diff command with full ids): they must expect the 12 character ids.
- the new pin file needs registration in `harness/verify-suites.json` and the capability inventory; `critic-briefing-build.test.mjs` and `dispatch-authorship-verify.test.mjs` each gained cases (case-completion rows).

## Not changed / not proven

- `session-critic-finalizer.mjs` (read only), `prepare-dispatch.mjs`, the guard files, the agent frontmatter, `references/critic-protocol.md` (its `git rev-parse HEAD^` sentence belongs to a file outside this slice).
- `critic-round-cli.mjs` keeps `modelTier: options.modelId` (the flag the caller gives); only the hint of the preflight request and the spawn model changed. A caller passing `--model-id opus` without a zone is still refused downstream by the existing C71 F check.
- The "plugin view hash" of the Antigravity native request is built outside the briefing builder; only the envelope lines were shortened. C30's `git -C` and push-guard parts need guard files (other slices).
- Two commits sharing a 12 character prefix are not handled (probability negligible); `node` command spans of the briefing are not run through the grammar in the pin.
- The full Verify run was not made. `critic-dispatch-preflight.mjs` is at 996 lines.
