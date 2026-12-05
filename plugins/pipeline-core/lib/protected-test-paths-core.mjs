// SPDX-License-Identifier: SUL-1.0
// Guard module "protected-test-paths-core" (layer 0), split out of protected-test-paths.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { isPhysicalScratchTarget } from "./physical-scratch-boundary.mjs";
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LEGACY_GUARD_CONFIG, NEUTRAL_GUARD_CONFIG, resolveProjectAuthorityPaths } from "./project-authority.mjs";
import { closedContinuityBoundSha256, resolveProtectedBaseline } from "./protected-baseline.mjs";
import { spawnSync } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { MODULE_PAIR_ORIGIN, activeApprovedDesign } from "./architecture-boundary-module-pairs.mjs";

// ---------------------------------------------------------------------------------
// G20-66 (live Antigravity greenfield 2026-11-08): the commit capability of a sanctioned writer.
// ---------------------------------------------------------------------------------
// pipeline-state.mjs approve-plan / close-feature and finish-feature.mjs write protected files (state, lifecycle, audit
// bundle, result) and the very commit that publishes them was refused at the commit boundary, which cost the PO extra
// human-guard-override signatures for the Pipeline's own state files. lib/writer-commit-capability.mjs (the writer side)
// records, after a successful write, the exact paths and sha256 digests it wrote in a record store under the git common
// directory, authenticated with an HMAC key in the same store. This is the hook side, in the shape of the G20-55 admission
// above: per staged finding, the STAGED blob must hash to a recorded digest, so an extra protected path, one changed byte
// or a file the writer never wrote stays a finding. Unprotected files staged beside the writer's bytes do not matter
// (nothing is bound to the index tree). Expiry is by bytes, never by a clock: the capability is spent when the commit
// that used it exists (an entry used at HEAD X is admitted again only while HEAD is still X, so a commit-msg failure and
// retry at the same HEAD is not stranded). Fail-closed: any fault, an unreadable store or a bad MAC is "no verdict".
export const WRITER_COMMIT_SCHEMA = "pipeline.writer-commit-capability.v1";

export const WRITER_COMMIT_STORE_SEGMENTS = Object.freeze(["agent-pipeline", "writer-commit"]);

const WRITER_COMMIT_KEY_FILE = "mac.key";

export function writerCommitStoreDir(rootDir, { spawn = spawnSync } = {}) {
  const common = spawn("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: rootDir, encoding: "utf8", timeout: 15000 });
  if (common.status !== 0 || typeof common.stdout !== "string" || common.stdout.trim() === "") return null;
  return join(common.stdout.trim(), ...WRITER_COMMIT_STORE_SEGMENTS);
}

export function writerCommitMac(keyHex, record) {
  const { mac: _ignored, ...core } = record;
  return createHmac("sha256", Buffer.from(keyHex, "hex")).update(JSON.stringify(core)).digest("hex");
}

function writerCommitRecords(store) {
  const keyPath = join(store, WRITER_COMMIT_KEY_FILE);
  if (!existsSync(keyPath)) return [];
  const keyHex = readFileSync(keyPath, "utf8").trim();
  if (!/^[a-f0-9]{64}$/u.test(keyHex)) return [];
  const records = [];
  for (const name of readdirSync(store).filter((entry) => entry.endsWith(".json")).sort()) {
    try {
      const record = JSON.parse(readFileSync(join(store, name), "utf8"));
      if (record?.schema !== WRITER_COMMIT_SCHEMA || !Array.isArray(record.entries) || record.mac !== writerCommitMac(keyHex, record)) continue;
      records.push({ record, file: join(store, name), keyHex });
    } catch { /* a record that cannot be read or authenticated grants nothing */ }
  }
  return records;
}

const headOf = (rootDir, spawn) => {
  const head = spawn("git", ["rev-parse", "--verify", "-q", "HEAD"], { cwd: rootDir, encoding: "utf8", timeout: 15000 });
  return head.status === 0 ? String(head.stdout).trim() : "";
};

/**
 * G20-66: the verdict of the writer-commit store for one STAGED path. null: no writer armed this path (or any fault).
 * { admitted: true, path, recordId }: the staged bytes are exactly bytes a writer armed and the entry is unspent.
 * { admitted: false, stale: { path, writer, rerun } }: a writer armed this path with other bytes (the file changed after the
 * writer wrote it); { admitted: false, spent: true, path, writer, rerun }: those exact bytes were armed and already committed.
 */
/**
 * ADR-0096 (D248): the closed writer -> gate-strength id map. A gate-strength path is otherwise never armed (arming) and never
 * admitted (the hook passes `gateRuleId`). The fitness model (GS-17) has exactly one writer, the materialization of the
 * PO-approved architecture design; that approval is its authority.
 */
export const WRITER_GATE_STRENGTH_IDS = Object.freeze({
  "pipeline-state.mjs materialize-architecture": Object.freeze(["GS-17"]),
  // C72 W5-A: approve-plan rewrites the `modulePairs` of an EXISTING boundary policy (GS-16). Its capability admits that path only together with the design-approval proof (below).
  "pipeline-state.mjs approve-plan": Object.freeze(["GS-16"]),
});

/**
 * C72 W4-P3/W5-A: the digest of the CURRENT approved design when `after` is exactly the boundary policy `before` rewritten by approve-plan from that design, else null.
 * Every member except `modulePairs` is unchanged, and the resulting `modulePairs` are the earlier entries not written by a design approval followed by one
 * `{ from, to, origin: "design-approval", designDigest }` per pair the design declares. `active` is `{ digest, pairs }` (activeApprovedDesign); `before`/`after` are parsed policies.
 * The one definition shared by the close walk (gate-definition-changes.mjs) and the pre-commit admission (writerCommitAdmission): they cannot disagree about a rewrite.
 */
export function designApprovalPolicyDigest(active, before, after) {
  const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  if (!isObject(active) || typeof active.digest !== "string" || !/^[a-f0-9]{64}$/u.test(active.digest) || !Array.isArray(active.pairs)
    || !active.pairs.every((pair) => isObject(pair) && typeof pair.from === "string" && typeof pair.to === "string")) return null;
  if (!isObject(before) || !isObject(after)) return null;
  const { modulePairs: beforePairs, ...beforeRest } = before; const { modulePairs: afterPairs, ...afterRest } = after;
  if (!isDeepStrictEqual(beforeRest, afterRest) || !(beforePairs === undefined || Array.isArray(beforePairs))) return null;
  const expected = [...(beforePairs ?? []).filter((entry) => entry?.origin !== MODULE_PAIR_ORIGIN),
    ...active.pairs.map(({ from, to }) => ({ from, to, origin: MODULE_PAIR_ORIGIN, designDigest: active.digest }))];
  const exact = expected.length === 0 ? afterPairs === undefined : isDeepStrictEqual(afterPairs, expected);
  return exact ? active.digest : null;
}

/** True when the STAGED `relPath` is HEAD's boundary policy rewritten exactly as the current design approval derives it (designApprovalPolicyDigest). Any fault: false. */
function stagedPolicyIsDesignApproved(rootDir, relPath, { spawn, readActiveDesign }) {
  try {
    const jsonAt = (spec) => {
      const shown = spawn("git", ["cat-file", "blob", spec], { cwd: rootDir, encoding: "buffer", timeout: 15000, maxBuffer: 64 * 1024 * 1024 });
      return shown.status === 0 && Buffer.isBuffer(shown.stdout) ? JSON.parse(shown.stdout.toString("utf8")) : null;
    };
    return designApprovalPolicyDigest(readActiveDesign(rootDir), jsonAt(`HEAD:${relPath}`), jsonAt(`:${relPath}`)) !== null;
  } catch { return false; }
}

export function writerCommitAdmission(rootDir, relPath, { spawn = spawnSync, gateRuleId = null, readActiveDesign = activeApprovedDesign } = {}) {
  try {
    const store = writerCommitStoreDir(rootDir, { spawn });
    if (store === null || !existsSync(store)) return null;
    const hits = [];
    for (const { record } of writerCommitRecords(store)) {
      // A gate-strength path is admitted only from a writer the closed map names for exactly that gate id.
      if (gateRuleId !== null && !(WRITER_GATE_STRENGTH_IDS[record.writer] ?? []).includes(gateRuleId)) continue;
      for (const entry of record.entries) if (entry?.path === relPath) hits.push({ record, entry });
    }
    if (hits.length === 0) return null;
    const blob = spawn("git", ["cat-file", "blob", `:${relPath}`], { cwd: rootDir, encoding: "buffer", timeout: 15000, maxBuffer: 64 * 1024 * 1024 });
    if (blob.status !== 0 || !Buffer.isBuffer(blob.stdout)) return null;
    const staged = createHash("sha256").update(blob.stdout).digest("hex");
    const same = hits.filter((hit) => hit.entry.sha256 === staged);
    const last = (list) => list[list.length - 1];
    if (same.length === 0) return { admitted: false, stale: { path: relPath, writer: last(hits).record.writer, rerun: last(hits).record.rerun } };
    const head = headOf(rootDir, spawn);
    const live = same.find((hit) => hit.entry.consumedAtHead == null || hit.entry.consumedAtHead === head);
    if (live) {
      // GS-16 (C72 W5-A): the armed bytes are admitted only when the current signed design approval proves the rewrite against HEAD; anything else keeps the override.
      if (gateRuleId === "GS-16" && !stagedPolicyIsDesignApproved(rootDir, relPath, { spawn, readActiveDesign })) return null;
      return { admitted: true, path: relPath, recordId: live.record.id };
    }
    return { admitted: false, spent: true, path: relPath, writer: last(same).record.writer, rerun: last(same).record.rerun };
  } catch { return null; }
}

/** G20-66: marks the admitted entries used at the current HEAD (best effort: a bookkeeping fault never strands the commit). */
export function writerCommitConsume(rootDir, admissions, { spawn = spawnSync } = {}) {
  try {
    const store = writerCommitStoreDir(rootDir, { spawn });
    if (store === null || !existsSync(store)) return;
    const head = headOf(rootDir, spawn);
    const wanted = new Map();
    for (const admission of admissions ?? []) {
      if (admission?.admitted !== true) continue;
      wanted.set(admission.recordId, [...(wanted.get(admission.recordId) ?? []), admission.path]);
    }
    for (const { record, file, keyHex } of writerCommitRecords(store)) {
      const paths = wanted.get(record.id);
      if (!paths) continue;
      for (const entry of record.entries) if (paths.includes(entry.path) && entry.consumedAtHead == null) entry.consumedAtHead = head;
      record.mac = writerCommitMac(keyHex, record);
      const temporary = `${file}.${process.pid}.tmp`;
      writeFileSync(temporary, `${JSON.stringify(record)}\n`, { encoding: "utf8", mode: 0o600 });
      renameSync(temporary, file);
    }
  } catch { /* the capability stays unspent; the same commit can be retried */ }
}

/**
 * C20b G20-55: true only when the rule is a closed-continuity rule (PB-CONTINUITY-*) and the STAGED bytes of `relPath` are
 * exactly the bytes the close bound (closedContinuityBoundSha256). The pre-commit hook then admits that path: committing the
 * closed evidence the close itself produced is not a change to it. Any fault, any other rule, any other bytes: false.
 */
export function stagedClosedContinuityMatchesBinding(rootDir, rule, relPath, { spawn = spawnSync } = {}) {
  try {
    if (typeof rule?.id !== "string" || !rule.id.startsWith("PB-CONTINUITY-")) return false;
    const bound = closedContinuityBoundSha256(rootDir, relPath);
    if (bound === null) return false;
    const staged = spawn("git", ["cat-file", "blob", `:${relPath}`], { cwd: rootDir, encoding: "buffer", timeout: 15000, maxBuffer: 64 * 1024 * 1024 });
    if (staged.status !== 0 || !Buffer.isBuffer(staged.stdout)) return false;
    return createHash("sha256").update(staged.stdout).digest("hex") === bound;
  } catch { return false; }
}

/** Denial code for the shell lane; the write lane keeps guard-testpath's own message shape. */
export const TESTPATH_SHELL_DENIAL_CODE = "GUARD-TESTPATH-SHELL";

/**
 * Resolve the guard-config file exactly as `guard-testpath.mjs` always has: the authority
 * tier's own path when the project resolves, else the neutral tier if it exists on disk,
 * else the legacy tier. Kept here so both lanes read the same file rather than two
 * independently-drifting copies of this three-way choice.
 */
export function resolveGuardConfigPath(projectDir, { existsSyncFn = existsSync } = {}) {
  const authority = resolveProjectAuthorityPaths({ rootDir: projectDir });
  const relative = authority.status === "ready"
    ? authority.guardConfig
    : (existsSyncFn(join(projectDir, NEUTRAL_GUARD_CONFIG)) ? NEUTRAL_GUARD_CONFIG : LEGACY_GUARD_CONFIG);
  return join(projectDir, relative);
}

/**
 * Parse `protectedTestPaths` out of the resolved guard config.
 *
 * Semantics are byte-for-byte the ones `guard-testpath.mjs` shipped (they are its documented
 * config contract and its suite pins them): config absent -> no rules, silently; unreadable
 * JSON or an entry without a usable `pattern` -> that part skipped with a warning so a
 * broken config surfaces instead of silently losing protection; rule id is the explicit
 * `id` or `TP-<n>` counting skipped entries too; a missing `reason` is tolerated.
 */
export function loadProtectedTestPathRules({ rootDir, readFileSyncFn = readFileSync, existsSyncFn = existsSync } = {}) {
  const configPath = resolveGuardConfigPath(rootDir, { existsSyncFn });
  const baseline = resolveProtectedBaseline({ rootDir, readFileSyncFn, existsSyncFn });
  const rules = baseline.status !== "ready"
    ? [{ id: "PB-BASELINE-UNAVAILABLE", re: /./u, reason: "Shipped protected baseline unavailable; refuse writes fail-closed." }]
    : baseline.entries.flatMap((entry) => {
    try {
      return [{ id: entry.id, re: new RegExp(entry.pathPattern, "i"), reason: entry.rationale }];
    } catch { return []; }
    });
  const warnings = baseline.diagnostics.map((item) => `${item.code}: ${item.message}`);
  return { rules, warnings, configPath, identity: baseline.identity, dynamic: baseline.dynamic.status };
}

/**
 * Pure string separator normalisation shared by both live matchers; mirrors `normal()` in
 * protected-baseline.mjs (fold backslashes, collapse runs of "/", strip a leading "./") and
 * additionally drops interior "/./" segments. `..` is deliberately NOT resolved here.
 */
export function normalizeSeparators(value) {
  return value.replace(/\\/gu, "/").replace(/\/{2,}/gu, "/").replace(/^\.\//u, "").replace(/\/(?:\.\/)+/gu, "/");
}

/** The write-lane match: separators normalised, rules already case-insensitive. */
export function protectedTestPathRuleFor(rules, filePath, { rootDir, liveRoots } = {}) {
  if (rootDir && isPhysicalScratchTarget(filePath, { rootDir, liveRoots })) return null;
  if (typeof filePath !== "string" || filePath === "") return null;
  const normalized = normalizeSeparators(filePath);
  return rules.find((rule) => rule.re.test(normalized)) ?? null;
}

// ---------------------------------------------------------------------------------
// Shell lane
// ---------------------------------------------------------------------------------

/**
 * Executables that can put different bytes at, or remove, a path they name. Deliberately an
 * ALLOWLIST of writers rather than a denylist of readers: an executable nobody listed here
 * is not refused, so an unknown reader keeps working and an unknown WRITER is the named
 * residual above, not a silent hole this list pretends to have closed.
 *
 * QG-04 protects the suite against being "modified, weakened, skipped or DELETED", so the
 * removers belong here alongside the writers.
 */
export const WRITE_EXECUTABLES = Object.freeze(new Set([
  "tee", "cp", "mv", "install", "ln", "rm", "unlink", "rmdir", "truncate", "shred",
  "touch", "dd", "patch", "split", "csplit", "gzip", "gunzip", "zip", "unzip", "tar",
]));

/**
 * C76 FU1b: writers read ONLY from a parsed command (an authoritative argv). They are kept out of `WRITE_EXECUTABLES` on purpose: that set also drives the unparsed-command fallback, where `mkdir`
 * would turn every command that merely names the word beside a protected path into a writer (the C75-AO fallback pin).
 */
export const PARSED_ONLY_WRITE_EXECUTABLES = Object.freeze(new Set(["mkdir"]));

/** `sed`/`perl`/`ruby` only rewrite in place when told to; the flag is what makes them writers. */
export const IN_PLACE_EXECUTABLES = Object.freeze(new Set(["sed", "perl", "ruby"]));

export const IN_PLACE_FLAGS = Object.freeze(new Set(["-i", "--in-place"]));

/**
 * git subcommands that can put different bytes in the working tree. The complement of
 * `GATE_STRENGTH_SHELL_SAFE_GIT_VERBS` in guard-lifecycle-ready.mjs and chosen for the same
 * measured reason: `git add`/`commit`/`diff`/`log`/`show`/`status` on a protected suite are
 * ordinary, necessary work and refusing them pushes agents into `git add -A`, which
 * `templates/prompts/agent-obligations.md` §6 forbids.
 */
export const GIT_WRITE_VERBS = Object.freeze(new Set([
  "checkout", "restore", "switch", "stash", "apply", "reset", "clean", "rm", "mv", "am",
  "cherry-pick", "revert", "merge", "rebase",
]));

/**
 * Global git options that consume a following argv entry as their value (`-c KEY=VALUE`,
 * `-C <path>`, ...) rather than naming a path themselves. Mirrors the exact set `gitVerb()`
 * has always skipped past to find the subcommand -- reused here as the boundary for candidate
 * extraction too, so a global option's VALUE (e.g. `core.editor=true`) can never be mistaken
 * for a path the way it could when candidate extraction ran over the whole, unfiltered argv.
 * A glued form (`-ccore.editor=true`, one argv token) needs no separate entry here: it already
 * starts with `-`, so the generic "single dash-prefixed token, skip one" fallback below
 * consumes it correctly without ever treating it as carrying a following value.
 */
export const GIT_GLOBAL_OPTIONS_WITH_VALUE = Object.freeze(new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace"]));

/**
 * git subcommands whose arguments are refs/commits/flags only -- never a real working-tree
 * pathspec -- so operand extraction must not invent a file candidate out of them at all.
 * `rebase`, `revert`, `cherry-pick` and `merge` take refs/revisions rather
 * than working-tree pathspecs in their own argv. Treating an abbreviated
 * commit as a file would make the guards classify a reversible Git operation
 * as an edit to a fictitious path.
 * `rebase` is the confirmed case (backlog:
 * 2026-09-01-an-authorized-rebase-demands-a-fresh-po-signature-after-every-conflict.md,
 * Requirement 3): every one of its arguments (`--continue`, `--show-current-patch`, `--onto
 * <ref>`, a branch/commit to rebase onto) is a flag or a revision, never a pathspec, so treating
 * the bare `rebase` token (or anything else its argv carries) as a file candidate is inventing
 * one where Git's own grammar has none. B8 extends the same measured rule to
 * `merge`, `cherry-pick` and `revert`; `switch` remains outside it because a
 * branch-switch command can carry a pathspec-like `-- <path>` form.
 *
 * The exclusion covers this subcommand's OWN OPERANDS only -- not every token its argv carries.
 * A shell payload handed to an option (`rebase --exec <cmd>`) is a different token class and
 * keeps its own lane, `GIT_SHELL_PAYLOAD_OPTIONS` below; an earlier wording of this comment
 * claimed the wider exclusion and the code matched the claim, which silently admitted
 * `git rebase --exec "<write to a protected path>"` (round-K finding F2).
 */
export const GIT_NO_PATHSPEC_VERBS = Object.freeze(new Set(["rebase", "revert", "cherry-pick", "merge"]));

/**
 * Options that hand a git subcommand an opaque SHELL COMMAND rather than a path or a revision,
 * per subcommand because the same short flag means different things elsewhere (`git clean -x`
 * is a boolean flag taking no value at all -- treating it as a payload option would invent
 * candidates out of its neighbours). `rebase`'s `--exec`/`-x` is the confirmed case:
 * Requirement 4 of the same backlog item lists `exec` among the shapes that must stay refused,
 * and its argument is arbitrary code that runs against the working tree.
 *
 * The payload's path-shaped runs go on the SAME `opaque-interpreter-code` lane as `node -e` and
 * `python3 -c` payloads, because it is the same class of input -- one opaque word whose inner
 * tokens are the real targets -- rather than a third mechanism for the same job. This is also
 * strictly wider than the pre-NVA-B-GITARGV behaviour, which made the payload a single
 * whole-string candidate and therefore only matched when the payload ENDED in a protected path.
 *
 * These are the CANONICAL spellings, not the accepted ones: git's `parse-options` resolves any
 * unambiguous abbreviation of a long option, so `gitShellPayloads()` matches the long entries
 * by prefix rather than by equality (round-L finding F1).
 */
export const GIT_SHELL_PAYLOAD_OPTIONS = Object.freeze(new Map([
  ["rebase", Object.freeze(["--exec", "-x"])],
]));

/**
 * The long options of a `GIT_NO_PATHSPEC_VERBS` subcommand that are KNOWN to carry no shell
 * code -- a flag, a revision, a strategy name, a number. This table is the INVERSE of
 * `GIT_SHELL_PAYLOAD_OPTIONS`, and the inversion is the whole point of round-L finding F1:
 * behind a verb whose own operands yield no candidates at all, a table keyed on the PAYLOAD
 * options fails OPEN for every spelling it does not enumerate, while a table keyed on the SAFE
 * options fails CLOSED. An omission here costs one spurious candidate on an option nobody
 * passes; an omission there cost the entire gate.
 *
 * Matching is by PREFIX, because git resolves any unambiguous abbreviation and a classifier
 * that only recognises the full spelling is not reading the command git is reading. Measured,
 * not inferred -- real git 2.53.0 in a throwaway fixture repository: `git rebase --exe <cmd>
 * main`, `--ex <cmd>`, `--exe=<cmd>` and `--ex=<cmd>` each exited 0 and EXECUTED the payload;
 * `--e` was refused as ambiguous ("could be --empty or --exec") and `--execute` as unknown.
 *
 * Two deliberate boundaries. `--no-<x>` needs no entry: a parse-options negation is a boolean's
 * off switch and never takes a value. And this is long-option-only -- git abbreviates long
 * options and nothing else, so the bypass class does not exist for short flags, while a
 * fail-closed default for unrecognised SHORT options would invent a candidate out of every
 * `-s <strategy>` and `-X <option>` without closing anything measured.
 *
 * `--exec` is absent on purpose: it is the payload option, and listing it here would restore
 * the finding.
 */
export const GIT_NO_PATHSPEC_VERB_KNOWN_OPTIONS = Object.freeze(new Map([
  ["rebase", Object.freeze([
    "--abort", "--allow-empty-message", "--apply", "--autosquash", "--autostash",
    "--committer-date-is-author-date", "--context", "--continue", "--edit-todo", "--empty",
    "--ff", "--force-rebase", "--fork-point", "--gpg-sign", "--help", "--ignore-date",
    "--ignore-whitespace", "--interactive", "--keep-base", "--keep-empty", "--merge", "--onto",
    "--quiet", "--quit", "--reapply-cherry-picks", "--rebase-merges", "--rerere-autoupdate",
    "--reschedule-failed-exec", "--reset-author-date", "--root", "--show-current-patch",
    "--signoff", "--skip", "--stat", "--strategy", "--strategy-option", "--update-refs",
    "--verbose", "--verify", "--whitespace",
  ])],
]));

/**
 * git subcommands with the `[<tree-ish>] [--] <pathspec>...` grammar, where an explicit `--`
 * unambiguously separates the (excluded) revision/tree-ish from the (included) pathspecs.
 * `checkout` and `restore` are the two Requirement 3 names (positive case 4: `git checkout
 * --ours -- backlog/item.md` must extract only the real pathspec, never `checkout`, `--ours`, or
 * a revision such as `HEAD`). `restore` was missing here at first while its tree-ish spelling
 * `--source <rev>` -- a SEPARATE argv entry, unlike the glued `--source=<rev>` -- still reached
 * the generic walk, so the two spellings of one flag disagreed (round-K finding F1).
 * Deliberately NOT extended to `reset`, which shares the identical grammar shape but is outside
 * this requirement's stated scope and untested here -- left on the generic extraction path
 * below, unchanged from before this fix.
 *
 * Without an explicit `--`, a bare `git checkout <token>` stays on the generic extraction path
 * (every non-flag token is still a candidate): git itself resolves that shape as either a branch
 * switch OR a path restore from HEAD depending on repository state, and treating it as never a
 * pathspec would silently stop detecting the genuine "restore a protected file from HEAD without
 * the safety `--`" bypass shape -- narrowing protection, which this fix must not do.
 */
export const GIT_TREEISH_PATHSPEC_VERBS = Object.freeze(new Set(["checkout", "restore"]));

/**
 * Interpreters whose payload is one opaque word. Token matching sees a single argument, so
 * these get the wider treatment: every path-shaped run inside the payload is tested, and so
 * is the literal-basename lane below. This is the exact shape the reported bypass used
 * ("wrote the same bytes through Bash/Node `fs` instead").
 */
export const OPAQUE_CODE_FLAGS = Object.freeze(new Map([
  ["node", ["-e", "--eval", "-p", "--print"]],
  ["deno", ["eval"]],
  ["bun", ["-e", "--eval"]],
  ["python", ["-c"]],
  ["python3", ["-c"]],
  ["py", ["-c"]],
  ["perl", ["-e", "-E"]],
  ["ruby", ["-e"]],
  ["php", ["-r"]],
  ["sh", ["-c"]],
  ["bash", ["-c"]],
  ["zsh", ["-c"]],
  ["dash", ["-c"]],
  ["ksh", ["-c"]],
  ["pwsh", ["-c", "-command"]],
  ["powershell", ["-c", "-command"]],
]));

export function hit(rule, candidate, lane, classification = undefined) {
  return classification === undefined ? { rule, candidate, lane } : { rule, candidate, lane, classification };
}
