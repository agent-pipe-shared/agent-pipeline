# c70-h — a source finding's refusal names its remedy (C70 H, slice S1 items 2 and 3 only; the early scan before the first Critic round is NOT built)

**Apply order: this patch is a delta on the held patch of C70 waves 1 and 2 (A, B, C, G, D, E, A3 and their registration commits).** It does NOT apply to the real checkout until those are applied first
(`git apply --check` against the real HEAD is expected to fail; against the integration clone it passes: `apply --check on scratch/agent-out/c70-int: exit 0`).
Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
Source: `specs/sprint-alfred-epic/plans/c70/designs/design-x5-public-identifier.md` (slice S1; Codex greenfield finding X5, 2026-11-28).

## STOP: item 1 (the early scan) was not delivered — briefing stop condition

The briefing says: if spawning the scan from the preflight would make the write-free claim of the gate-strength lane break, stop before editing the preflight, deliver items 2 and 3 only, and report where the scan writes and which guard text would change. That is the case.

Where `security-scan.mjs --root <root> --scan-mode snapshot` writes (all read from source in the clone):

- **A detached git worktree**: `materializeCandidate` (`scripts/security-scan-cli-support.mjs`, about lines 450-463) runs `mkdtempSync` under the OS temp directory and `git worktree add --detach`, which registers the worktree in the repository's `.git` (worktree metadata); removed afterwards with `git worktree remove --force`. Neither the temp directory nor `.git` is `scratch/` or `specs/<feature>/evidence`. `--out-dir scratch/<dir>` does not change this. Semgrep/Trivy baseline passes create further temporary worktrees the same way.
- **The evidence files**: without `--out-dir`, `evidence/security-latest.json`, `security-latest.v2.json` and `security-latest.v2.verdict.json` under `resolveEvidenceRoot(rootDir)`, which for a linked worktree is the PRIMARY worktree's root, not the root given. With `--out-dir scratch/<dir>` they land under `scratch/<dir>/evidence/` (admitted by the lane claim), but the worktree writes above remain.

Why this breaks the lane's claim: `GATE_STRENGTH_SHELL_READ_ONLY_SCRIPTS` (`lib/guard/gate-strength-lane.mjs`, about lines 205-233) admits `scripts/critic-dispatch-preflight.mjs` on the stated reason "`preflightCriticDispatch()` has zero filesystem-write calls: it only parses and reports", and GST33 in `hooks/guard-gate-strength.test.mjs` (about lines 826-843) walks the preflight and its plugin-local imports for write-API NAMES only. A spawned scan would keep GST33 green (it follows no child process) while the admitted command wrote into `.git` and the temp directory: the guard would not catch it. The `prepare-dispatch.mjs critic` admission (about lines 333-374) is the weaker claim (writes only to `scratch/` and `specs/<feature>/evidence/`) and is also broken by the worktree.

Guard text that would have to change for the early scan to be built in the preflight: the exemption reason and its doc comment in `gate-strength-lane.mjs` (about 205-233) and the `prepare-dispatch.mjs critic` comment (about 333-341); the preflight's own doc comment ("without creating any durable or external state") and its result field `stateMutated: false`; the CDPF086 closure pin; and `templates/prompts/agent-obligations.md` section 4 (generated). The lane file and its test (TP-6) are protected paths. Alternatives for the Elephant to decide: run the scan from the Critic session step that already writes state (`prepare-dispatch.mjs`/`session-critic-dispatch`), or from the preflight's CLI wrapper outside the exempt closure.
Unverified: the finalizer binds the library preflight result by digest at admit and at finalize (preflight comments near `preflightCriticDispatchWithCoverage`), so a scan hung on the library function could run several times per round; the scan time and the gitleaks-not-installed behaviour of the early scan were not measured.

## What it changes (items 2 and 3; four files)

- `scripts/security-adapters/gitleaks-reproduction-gate.mjs`: `REVIEWED_VALUE_REFUSAL` keeps its whole text and gains one clause: `; a finding in product source: rename the binding or move the value out of the source, then scan again`. No class, no check and no suppression authority changed; `gitleaks-repair-ignore.mjs` is untouched and still refuses source findings (`reviewedValueClass` returns null for a source path, pinned).
- `lib/gitleaks-core.mjs`: the possibly-stale hint said "Put only the reviewed plain domain in scratch/reviewed-domain.txt" for every value. It now keeps that exact sentence when the finding's secret is a plain domain (same shape as the gate's `domain`; the regex is a documented copy because `lib/` cannot import from `scripts/`), and otherwise says "Put only the reviewed value in scratch/reviewed-domain.txt (the file name is historical; ...; a finding in product source: rename the binding or move the value out of the source, then scan again)".
- `skills/close-feature/references/close-feature-detail.md`: names what a source finding needs (rename or move the value, then scan again, before the first Critic round, because a rename after acceptance repeats the round). It deliberately does NOT say that the scan runs before the first Critic round: in this patch it does not.
- `scripts/security-adapters/gitleaks-reproduction-gate.test.mjs`: the pinned text case gains the new clause (never weaker; every old assertion stays), and two new cases (C70 H X5): the source-finding refusal names the remedy and the class stays closed for source paths; the stale hint names a plain domain only for a domain value.

## Checks (clone, one suite at a time)

RED before the first production edit (clone, `gitleaks-reproduction-gate.test.mjs`): tests 11, pass 8, fail 3 — the extended text case (`the public-value class is closed ...`: refusal text lacked `a finding in product source: rename the binding ...`), the new refusal case (same missing clause) and the new hint case (`a non-domain value is not called a plain domain`: the hint still printed `reviewed plain domain`).
GREEN: `gitleaks-reproduction-gate.test.mjs` tests 11 / pass 11; `gitleaks.test.mjs` 41/41; `gitleaks-reproduction-gate.cli.test.mjs` 5/5; `lib/pins/security-close-chain-is-hard-per-calibration.test.mjs` 33/33; `scripts/critic-dispatch-preflight.test.mjs` 139/139 (the last two are unchanged files, run as regression only).
`c70-h-...check.test.mjs`: 2/2 (the patch exists, is non-empty, touches a subset of the briefed clone scope, includes the four delivered files and not the preflight).
`save-patch.mjs ... scratch/agent-out/c70-int`: `apply --check on scratch/agent-out/c70-int: exit 0`.

## Registration for the Elephant

- New cases in an existing suite: `plugins/pipeline-core/scripts/security-adapters/gitleaks-reproduction-gate.test.mjs`, two new cases (ids by title): `C70 H (X5): a source finding is refused with a reason that names the remedy, and the class stays closed for source paths` and `C70 H (X5): the possibly-stale hint names a plain domain only for a domain value, never for another value`; the suite grows from 9 to 11 cases (its case-completion row needs the two ids).
- No new lib module and no new pin file in this patch (the briefed `lib/critic-first-round-secret-scan.mjs` and `lib/pins/close-secret-scan-runs-before-the-first-critic-round.test.mjs` do not exist), so no architecture-map owner, Verify registration or inventory row is needed for them. The three held-patch files of this dispatch need the map owner the briefing names.

## Not changed / not proven

- The early scan (item 1) and its pin (item 4: refusal on a gitleaks finding in the first round, a later round unscanned, no scanner import) are NOT built; see the stop above. Item 4's pin cannot exist without item 1. AC-264 is therefore only partly covered by this patch: the remedy texts and docs, not the ordering.
- The near-miss command lines still print `--reviewed-value-file scratch/reviewed-domain.txt` for every value: `scripts/security-adapters/gitleaks.test.mjs` (outside the briefed scope) pins that file name for a non-domain secret value. Only the prose around it changed. Renaming the file would need that suite edited.
- The `PLAIN_DOMAIN` regex in `gitleaks-core.mjs` duplicates the gate's `domain` shape and can drift; the hint is advisory only (the gate decides).
- The hint does not check the finding's path, so a non-domain value in a Pipeline record path (where the gate admits a public identifier) gets the same neutral text; the text names the record-path class, so it stays true.
- Not run: the full Verify, `harness` suites other than those listed, the architecture boundary check for the three held-patch files.
