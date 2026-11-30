# c73-s6 — briefings name each runner's shell and tools, the consumer's paths, and the edit and evidence routes

Applies AFTER `c72b-x2-a-closed-feature-residual-acceptance-binds-its-own-feature-and-its-consumption-time` (the patch is the delta on top of it and edits files near it); it does not apply to the real checkout before that one.
Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- Generator `harness/scripts/generate-agent-obligations.mjs` gets a hand-maintained section 11 (marked as such); `templates/prompts/agent-obligations.md` and its plugin copy are regenerated and byte-equal:
  - per-runner shell: Antigravity on Windows is Windows PowerShell 5 (no `&&`, one command per call, `Get-ChildItem`/`Select-String`/`Get-Content`, `rg` absent unless probed); Claude and Codex on WSL or Linux use the closed POSIX grammar; a worker reads its own briefing with the native Read tool or the admitted form, never an opening `ls && git rev-parse`;
  - consumer paths: Pipeline scripts by the printed `<plugin-root>`, never `plugins/pipeline-core/...` relative to a consumer; no plugin-internal ADR or doc paths in consumer briefings;
  - edit and evidence routes: Edit or Write instead of heredoc appends; no `grep --include`, `tail -c`, `node -e`; `capture-evidence.mjs --out` is the repo-relative evidence path the briefing names, one `--out` per capture.
- `critic-review.md` (and plugin copy): a new usage item 1a says `critic-round prepare` stops on `commit-required` (`full-test-suite.json`, `full-test-suite.log`, `lifecycle.json`) and which commit step comes before the rerun; the Critic bootstrap and the correction-bindings command use `<plugin-root>`.
- `goldfish-task.md` (and plugin copy): one line pointing at section 11. References: `antigravity-native-dispatch.md` (child shell) and `implementation-continuation.md` (commit-required step).
- Four cases added to `generate-agent-obligations.test.mjs` (no case changed or removed).

## Rebaseline (the PO apply explanation names it)

Editing `templates/prompts/critic-review.md` changes the bytes bound in `plugins/pipeline-core/scripts/codex-isolated-critic-protected-preimage.v1.json`: only that file's `rawSha256` is updated (`0d8dd888...1447`); `roles/critic.md` and `agents/critic.md` are untouched.

## Checks (clone, one at a time)

`generate-agent-obligations.test.mjs` 27/27; `agent-obligations-synopses-match-the-scripts` 4/4; `agent-obligations-says-no-and-and-...` 9/9; `codex-isolated-critic-protected-preimage` 1/1; `check-vendored-template-sync` 6/6; `critic-briefing-build` 28/28; `check-critic-fail-closed` 1/1; `dispatch-briefing` 281/281; `greenfield-machine-output-and-skill-budget` 15/15.
RED run before the first production edit: 4 new cases failed on missing behaviour.

## Not changed / not proven

- No guard code and no briefing builder (`dispatch-briefing-build.mjs`, owned by C73 S4): the builder does not yet inject runner-specific lines; section 11 reaches the agent through the obligations file.
- Elephant-side plugin-relative commands in `critic-review.md` usage text (backlog strip, record strip) are left; they run in this repository.
- Not proven: that Antigravity flash workers follow the section; no live run and no full Verify were made.
