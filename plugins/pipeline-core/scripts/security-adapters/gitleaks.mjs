#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * gitleaks.mjs -- security-scan adapter for gitleaks (secret detection), AP1-P4 "FUNDIN".
 *
 * NEW FILE. Dependency-free (node:fs/os/path/child_process only), same adapter interface
 * as its siblings in this directory: `name`, `isInstalled(env)`, `run({rootDir, config,
 * spawnFn, timeoutMs, env})` -> `{status, findings, raw, reason?}`.
 *
 * BINARY RESOLUTION (isInstalled / run, shared `resolveBinary()` below): env override
 * `PIPELINE_GITLEAKS_PATH` first (must point at an existing file); else a plain PATH walk
 * for `gitleaks` (Windows: also tries `.exe`/`.cmd`/`.bat` suffixes). `run()` accepts an
 * already-resolved path via `config.binaryPath` (set by the runner after it already called
 * `isInstalled()` -- avoids re-walking PATH and guarantees run() executes the exact binary
 * isInstalled() found); if `config.binaryPath` is absent, `run()` resolves for itself via
 * the optional `env` param (defaults to `process.env`) -- this lets a unit test call run()
 * in isolation with a fixture env object, without needing the runner's glue.
 *
 * INVOCATION: `gitleaks detect --source <root> --no-git --config <resolved-config-path>
 * --report-format json --report-path <tmp> --no-banner --exit-code 0`. `--config` (PHX-WP-
 * GITLEAKS-RULE-SCOPE) points at a config resolved from THIS MODULE's own on-disk location,
 * never from `rootDir`: the repo-root `.gitleaks.toml` when this module runs from inside the
 * Agent-Pipeline repo's own checkout (self-application scope), else the plugin-shipped default
 * at `config/security/gitleaks-default.toml` (NVA-J-GITLEAKSCONFIG; see
 * `resolveGitleaksConfigPath()` below) -- an installed-plugin deployment ships that file but not
 * the repo root, so it now finds a real config instead of degrading to a blocking ERROR. That
 * config `[extend]`s gitleaks' full built-in ruleset (`useDefault = true`) and adds a narrow,
 * path-scoped allowlist that disables ONLY `sentry-access-token`/`generic-api-key` for
 * `backlog/transitions.ndjson` and `backlog/transitions-phoenix-history.ndjson` (both hash-chained
 * ledgers' bare-hex-digest false positives --
 * backlog/2026-08-08-the-hash-chained-ledger-collides-permanently-with-the-secret-scanner.md;
 * second path added by the Nova/Phoenix merge, VFX3-SECURITY 2026-08-26);
 * every rule stays fully armed, unchanged, everywhere else. `--no-git` makes gitleaks "treat git repo as a regular directory
 * and scan those files" (its own --help wording): a pure filesystem content scan of <root> with
 * ZERO git object/ref/history traversal. This is the architecturally correct scope, not a
 * workaround -- <root> is already an immutable, identity-verified detached snapshot of ONE exact
 * commit's tree (security-scan.mjs's materializeCandidate + candidate.snapshot
 * "git-detached-worktree.v1", verifiedBeforeAfter), so a file-content scan is the literal
 * implementation of the security-evidence schema's `coverage.subject: "candidate-tree"` claim.
 * WITHOUT --no-git, `detect` defaults to mining git HISTORY; because a git worktree shares the
 * main clone's `.git` object database, that traversal reaches EVERY locally fetched branch's
 * commits -- not just the candidate's own ancestry -- producing cross-branch false positives that
 * blocked unrelated branches (root-caused + closed by backlog item
 * 2026-07-25-security-scan-cross-branch-gitleaks-findings, hypothesis 1). Historical /
 * deleted-secret / cross-ancestry mining was never a documented capability of this adapter; it
 * was an accidental default of the bare `detect` invocation, and --no-git removes only that
 * accident (no designed capability is lost). The report is written to a temp JSON file (a fresh
 * `mkdtempSync` dir per run, removed again after parsing) rather than parsed from stdout --
 * gitleaks does not print a stable, parseable JSON stream to stdout across versions, but its
 * `--report-path` file is the documented, stable contract. `--exit-code 0` forces gitleaks
 * to always exit 0 regardless of findings, so a NON-zero exit here is a genuine crash (bad
 * args, internal error) -- never "findings present". This is the load-bearing mechanism that
 * keeps FINDINGS and ERROR from ever being conflated (briefing requirement): status comes
 * exclusively from the parsed report content, never from the exit code.
 *
 * SEVERITY MAPPING (documented per briefing -- gitleaks findings have no native severity):
 *   every finding -> fixed "high" (a detected secret is always treated as high-impact;
 *   there is no gitleaks field this could instead be derived from).
 *
 * TIMEOUT: enforced via node:child_process spawnSync's own `timeout` option (empirically
 * verified in this environment: on timeout, `res.error.code === "ETIMEDOUT"`, `res.status
 * === null`, `res.signal === "SIGTERM"` -- Node kills the child itself, no manual watchdog
 * needed for a one-shot report-and-exit tool like gitleaks).
 *
 * CAPABILITY_CONTRACT_V2 (CYB-2D, additive): a frozen, machine-readable transcription of the
 * behavior documented above, exported for CYB-2E's later aggregator work to read a uniform
 * capability contract across all four scanner adapters without re-deriving it from prose
 * comments. Purely additive data -- does not change any existing behavior in this file.
 *
 * NEAR-MISS DIAGNOSTIC (NVA-GLFP-1): the `.gitleaksignore` content-v1 authority deliberately binds
 * the exact line (backlog: pipeline.gitleaks-content-fingerprint-breaks-on-any-line-insertion-
 * above-it) -- a digest that ignored position would keep suppressing a rule at a location that no
 * longer holds what was reviewed, so going inert when the line moves is the correct, SAFE
 * direction and stays unchanged here. What changes is legibility only: a blocked finding whose
 * path+rule+column matches an entry recorded at a DIFFERENT line gets an appended, human-readable
 * note in its `msg` naming both lines and the exact `gitleaks-repair-ignore.mjs` command that
 * recomputes the entry in place -- never run automatically, never touching detection. A finding
 * with no entry at that location at all is untouched (still a genuine new finding, exactly as
 * loud as before).
 *
 * GENERATED-DIGEST FIELD EXCEPTION (C22B, CGF-06, AC-108): the Pipeline's own generated JSON carries bare digests under key-shaped
 * field names (`idempotencyKey`, `scopeKey`, ...), which the generic key rules read as secrets. After the exact-match suppression
 * above, a retained finding is DISCOUNTED only when ALL hold: the rule is one of the two measured digest-reading rules, the finding
 * is one line and its Secret is a bare lower-case hex digest, its file (in-root, regular, bounded) parses as a JSON object that
 * `classifyGeneratedArtefact` accepts as a Pipeline schema file, and exactly one string field the classifier names as a digest field
 * holds that digest on the finding's own line (the field is located from the finding, never from a digest merely being somewhere in
 * the file). Anything else stays a finding. A discounted finding is counted in the result's `discounted` block (its own policy id,
 * next to `ignored`) and the printed security line names the count. Neither `.gitleaks.toml` nor its plugin mirror is involved.
 */
import { mkdtempSync } from "node:fs";
import { classifyGeneratedArtefact } from "../../lib/generated-artefact-schema.mjs";
import { name, resolveGitleaksConfigPath, resolveBinary, isInstalled, run, CAPABILITY_CONTRACT_V2 } from "../../lib/gitleaks-core.mjs";
export { name, resolveGitleaksConfigPath, gitleaksContentAuthorityLine, parseContentAuthorityLine, normalizeCandidateFindingPath, isInstalled, gitleaksConfigMissingResult, run, CAPABILITY_CONTRACT_V2 } from "../../lib/gitleaks-core.mjs";

const WIN_EXTS = [".exe", ".cmd", ".bat"];
