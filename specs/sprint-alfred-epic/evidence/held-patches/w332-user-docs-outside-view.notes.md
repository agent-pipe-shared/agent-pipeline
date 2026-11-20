# w332 — the user documentation is rewritten for an outside reader

Applies on the chain at the base the patch was cut from. It changes only `docs/usage.md` and `README.md`. Binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it changes

- `docs/usage.md`: rewritten in place, English only. The eight level-2 headings are kept with their titles, so existing anchors still resolve. It is shorter, written as what the user does and sees, and states the limits once under "Know the boundary". Removed: internal ids, history of rules, script names the user does not type, the long Verify rationale.
- `README.md`: the English part is rewritten (what it is, what you get, how it works, the three dials, bring your own rules, where to read more, licence, acknowledgments). The German reference below the marker is a translation of the new English part. The marker line is byte-identical to the original; the two capability anchor comments are kept.
- Commands kept in `usage.md` were checked against the scripts in the slice clone (flags `--prepare`, `--root`, `--mode`, `--base`, `--critic-packet-id`, `--no-reuse` of the evidence producer; `status`, `propose`, `prepare`, `apply`, `check`, `--scope`, `--request`, `--proof`, `--chat-approval`, `--json` of the adoption tool; `--check`/`--write` of the two architecture tools; `--root` of the Critic-bound check). The four design-phase scripts the agent runs were dropped from the text, as the user does not type them.

## Checks

- Throwaway check from the clone root: no violation (both files non-empty, one marker line equal to the original, no absolute path or e-mail, none of the forbidden words or id forms, every relative link resolves to an existing file).
- `w332-user-docs-outside-view.check.test.mjs`: patch exists, `git apply --check` exits 0 at the repository root, patch touches only `docs/usage.md` and `README.md`. It was red before the patch existed and green after.

## Not changed / not proven

- The verify mode that runs the full command on an integrated state is not named in the text: the word the throwaway check forbids is also its spelling, so the page points to the producer's own usage text. This is a deliberate gap.
- No section on file and module bounds (the coordinator adds it later).
- Not changed: `docs/overview.md`, `docs/whats-new-0.7.0.md`, `docs/known-issues.md`.
- The German half was written as a translation and not read back for content; anchors into the German pipeline-flow page were kept from the original.
- Link anchors (the part after `#`) were not machine-checked; only the target files were.
- No reader review and no full Verify were run; `0.7.0` is not released and acceptance is open.
