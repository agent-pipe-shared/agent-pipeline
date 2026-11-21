// SPDX-License-Identifier: SUL-1.0
/**
 * NVA-INTAKEARGV-1: the single declaration of the argv shape every mutating onboarding
 * subcommand accepts, plus the two renderers built from it.
 *
 * History, because it explains why this lives in `lib/` rather than staying in
 * `scripts/project-onboarding-v3.mjs` where NVA-CODEXARGV-1 first centralised it. That
 * pass closed the drift between the CLI's emitted argv and guard-lifecycle-ready.mjs's
 * admission -- two machine components -- and pinned it with a test that fed one into the
 * other. It did NOT reach the third consumer: the `nextAction.guidance` string that
 * `lib/project-onboarding-v3.mjs` hands the agent, which is the only one of the three an
 * agent actually reads. That string was hand-written prose and named no `--activate`,
 * while every one of these shapes requires it. Measured consequence, 2026-08-27: a Codex
 * greenfield session followed the guidance exactly, the guard refused the result as
 * `GUARD-LIFECYCLE-NOT-READY`, the guard's own recovery pointed back at the inspection
 * that produced the same guidance again, and onboarding could not be completed at all.
 * `scripts/` cannot be the home for the declaration because `scripts/project-onboarding-
 * v3.mjs` imports `lib/project-onboarding-v3.mjs`, so the guidance side importing back
 * would be a cycle.
 *
 *   required            -- flags that consume only themselves and MUST be present.
 *   requiredValue       -- flags that consume themselves plus one value and MUST be present.
 *   requiredValueOneOf  -- value flags of which EXACTLY ONE must be present.
 *   optionalValue       -- flags that consume themselves plus one value and MAY be present.
 *
 * `--root` is always requiredValue and is always validated against the caller's own
 * resolved root, so it never needs a separate value-shape declaration here.
 *
 * Per-flag VALUE validation deliberately stays guard-side (is this a real hex digest, a
 * real language code, a real project root): what this table closes is drift in the flag
 * SET, not a second copy of the validators.
 */

export const MUTATING_ONBOARDING_ARGV_SHAPES = Object.freeze({
  "materialize-existing-trust-anchor": Object.freeze({
    required: Object.freeze(["--activate"]),
    requiredValue: Object.freeze(["--root", "--plan-sha256"]),
    requiredValueOneOf: Object.freeze([]),
    optionalValue: Object.freeze([]),
  }),
  // NVA-V10B-INTAKEONEROUND: `--text`/`--text-file` are additionally admitted here, both
  // individually optional (never `requiredValueOneOf` -- that shape demands exactly one be
  // PRESENT, which is wrong for a flag pair that may legitimately be omitted entirely on this
  // command). A PO who answers the consent/identity questions AND supplies their first chunk of
  // project material in the same reply can have both recorded by this ONE call instead of two;
  // omitting both leaves behaviour identical to before this change. Supplying both --text and
  // --text-file at once is a caller error exactly as it is for intake-capture-apply, but that
  // rejection is enforced CLI-side (resolveIntakeCaptureText() in
  // scripts/project-onboarding-v3.mjs) rather than by this table: `optionalValue` has no
  // cross-flag "at most one" concept, so the guard admits the flag SET and nothing wider than
  // that -- it does not, and structurally cannot, also enforce the pairwise exclusion.
  "intake-consent-apply": Object.freeze({
    required: Object.freeze(["--granted", "--activate"]),
    requiredValue: Object.freeze(["--root"]),
    requiredValueOneOf: Object.freeze([]),
    optionalValue: Object.freeze(["--git-author-name", "--git-author-email", "--language", "--profile", "--text", "--text-file", "--text-file-sha256"]),
  }),
  // NVA-INTAKEARGV-1: `--text-file` is not a convenience alias. The captured value is the
  // PO's own material design input -- `intakeCaptureAction()` declares it `singleLine:
  // false`, "genuinely multi-line prose" -- and the closed Pipeline shell grammar refuses
  // any command text containing a newline (`GUARD-PARSE-UNSUPPORTED`). With `--text` as the
  // only route, a real design document was structurally unpassable: the one input the whole
  // intake exists to collect could never reach it. The file route mirrors the one
  // `resume-hint.mjs capture --card-file` already uses for the same reason.
  "intake-capture-apply": Object.freeze({
    required: Object.freeze(["--activate"]),
    requiredValue: Object.freeze(["--root"]),
    requiredValueOneOf: Object.freeze(["--text", "--text-file", "--text-turn-ref"]),
    optionalValue: Object.freeze(["--text-file-sha256"]),
  }),
  "intake-design-questions-apply": Object.freeze({
    required: Object.freeze(["--activate"]),
    requiredValue: Object.freeze(["--root"]),
    requiredValueOneOf: Object.freeze(["--answers-json", "--answers-file"]),
    optionalValue: Object.freeze(["--answers-file-sha256"]),
  }),
  "intake-design-questions-replace": Object.freeze({
    required: Object.freeze(["--activate"]),
    requiredValue: Object.freeze(["--root"]),
    requiredValueOneOf: Object.freeze(["--answers-json", "--answers-file"]),
    optionalValue: Object.freeze(["--answers-file-sha256"]),
  }),
  "intake-generate-apply": Object.freeze({
    required: Object.freeze(["--activate"]),
    requiredValue: Object.freeze(["--root", "--plan-sha256"]),
    requiredValueOneOf: Object.freeze([]),
    optionalValue: Object.freeze([]),
  }),
  "intake-spec-marker-apply": Object.freeze({
    required: Object.freeze(["--activate"]),
    requiredValue: Object.freeze(["--root", "--plan-sha256"]),
    requiredValueOneOf: Object.freeze([]),
    optionalValue: Object.freeze(["--intent"]),
  }),
  "bootstrap-bind-apply": Object.freeze({
    required: Object.freeze(["--activate"]),
    requiredValue: Object.freeze(["--root", "--plan-sha256"]),
    requiredValueOneOf: Object.freeze([]),
    optionalValue: Object.freeze([]),
  }),
  "bootstrap-acknowledge-plan": Object.freeze({
    required: Object.freeze(["--activate"]),
    requiredValue: Object.freeze(["--root"]),
    requiredValueOneOf: Object.freeze([]),
    optionalValue: Object.freeze(["--intent"]),
  }),
  "bootstrap-acknowledge-apply": Object.freeze({
    required: Object.freeze(["--activate"]),
    requiredValue: Object.freeze(["--root", "--plan-sha256", "--proof"]),
    requiredValueOneOf: Object.freeze([]),
    optionalValue: Object.freeze(["--intent"]),
  }),
  "bootstrap-acknowledge-chat-apply": Object.freeze({
    required: Object.freeze(["--activate"]),
    requiredValue: Object.freeze(["--root", "--plan-sha256"]),
    requiredValueOneOf: Object.freeze([]),
    optionalValue: Object.freeze([]),
  }),
});

/**
 * Build the exact automated apply argv for one declared subcommand. Every required flag
 * (boolean or value) is always emitted; a one-of flag is emitted when `values` carries it,
 * and exactly one of the alternatives must be supplied; an optional value flag is emitted
 * only when present. Nothing outside the declared shape can ever be emitted, structurally
 * rather than by discipline, because the loops below only read flag names off the table.
 * `values` is keyed by the flag's own literal name (e.g. `"--plan-sha256"`). Throws on an
 * unknown subcommand, a missing required value, or a one-of group not satisfied by exactly
 * one alternative -- all caller bugs, never a shape to silently paper over.
 */
export function automatedMutatingApplyArgv(name, root, values = {}) {
  const shape = MUTATING_ONBOARDING_ARGV_SHAPES[name];
  if (!shape) throw new TypeError(`${name} has no declared mutating apply argv shape`);
  const argv = [name];
  for (const flag of shape.requiredValue) {
    const value = flag === "--root" ? root : values[flag];
    if (value === undefined) throw new TypeError(`${name} requires ${flag}`);
    argv.push(flag, value);
  }
  const oneOf = shape.requiredValueOneOf ?? [];
  if (oneOf.length > 0) {
    const supplied = oneOf.filter((flag) => values[flag] !== undefined);
    if (supplied.length !== 1) {
      throw new TypeError(`${name} requires exactly one of ${oneOf.join(", ")}`);
    }
    argv.push(supplied[0], values[supplied[0]]);
  }
  for (const flag of shape.optionalValue) {
    if (values[flag] !== undefined) argv.push(flag, values[flag]);
  }
  for (const flag of shape.required) argv.push(flag);
  return argv;
}

/**
 * NVA-INTAKEARGV-1: render one subcommand's admitted form as the human/agent-facing command
 * hint embedded in a `nextAction.guidance` string. Derived from the same table the CLI emits
 * from and the guard admits by, so a guidance string can no longer describe a command the
 * guard refuses -- the exact failure this module was created for. Placeholders are the flag's
 * own name in angle brackets unless `placeholders` names one.
 */
export function mutatingApplyCommandHint(name, placeholders = {}) {
  const shape = MUTATING_ONBOARDING_ARGV_SHAPES[name];
  if (!shape) throw new TypeError(`${name} has no declared mutating apply argv shape`);
  const slot = (flag) => placeholders[flag] ?? `<${flag.replace(/^--/u, "")}>`;
  const parts = [name];
  for (const flag of shape.requiredValue) parts.push(`${flag} ${slot(flag)}`);
  const oneOf = shape.requiredValueOneOf ?? [];
  if (oneOf.length > 0) parts.push(oneOf.map((flag) => `${flag} ${slot(flag)}`).join(" | "));
  for (const flag of shape.optionalValue) parts.push(`[${flag} ${slot(flag)}]`);
  for (const flag of shape.required) parts.push(flag);
  return parts.join(" ");
}

// GUARDDERIVE-1 (backlog:
// 2026-08-16-guard-lifecycle-allowlist-should-derive-from-the-onboarding-cli-table.md).
// The ONE registered subcommand table of this CLI. Every consumer of "which
// subcommands exist / which of them write / which of them an automated session
// may be told to run" derives from this literal, so adding a subcommand is a
// single edit that forces an explicit decision per property instead of leaving
// a second, hand-maintained copy somewhere else to drift. Three consumers today:
//
//   1. parse() below -- FLAT_COMMANDS, the argv[0] tokens it recognises.
//   2. APPLY_SHAPED_COMMANDS below -- the --activate validity check and the
//      exit-status decision, which stay derived from ONE `mutates` declaration
//      so they can never silently disagree (RUNNERNEUT-1 mechanism C).
//   3. hooks/guard-lifecycle-ready.mjs -- via automatedLifecycleArgvCommands(),
//      replacing the hand-maintained plan* array that had gone stale three
//      separate times (backlog items 2026-08-08, 2026-08-09, 2026-08-16).
//
// Per entry:
//   name    -- the internal command id. `flat: true` entries are also the exact
//              argv[0] token; `flat: false` entries are synthesized by parse()
//              from a compound form (`kickoff promote apply` -> kickoff-promote-apply).
//   mutates -- the DECLARED write property. `true` means the command may write
//              and therefore accepts --activate. This is what read-only-ness is
//              keyed on: never the `plan` name prefix, so a future WRITING
//              subcommand that happens to be named plan-* is not admitted
//              anywhere merely for matching the naming convention.
//   automatedArgvShape -- "lifecycle" means an AUTOMATED (machine-issued)
//              invocation of this command is exactly the bare
//              lifecycleArgv([SCRIPT, name, "--root", root], runner, intent)
//              argv: `--root <root> [--runner <claude|codex>] [--intent <value>]`
//              and nothing wider -- deliberately NOT the full human-invoked CLI
//              surface, which for some of these commands accepts further flags
//              (plan-partial-authority's --profile/--source). `null` means the
//              command has no such bare automated shape (it carries digests,
//              operands, or arrives through a compound subcommand path); those
//              are admitted, where they are admitted at all, only by the guard's
//              own explicit per-command branches. This distinction is the
//              twice-Critic-reviewed defense-in-depth the guard is built on and
//              is preserved here on purpose, not widened.
const ONBOARDING_SUBCOMMANDS = Object.freeze([
  {name:"plan-enrollment-git-creation",flat:true,mutates:false,automatedArgvShape:"lifecycle"},
  {name:"apply-enrollment-git-creation",flat:true,mutates:true,automatedArgvShape:null},
  { name: "inspect", flat: true, mutates: false, automatedArgvShape: null },
  { name: "plan", flat: true, mutates: false, automatedArgvShape: "lifecycle" },
  { name: "plan-reinstall", flat: true, mutates: false, automatedArgvShape: "lifecycle" },
  { name: "apply-reinstall", flat: true, mutates: true, automatedArgvShape: null },
  { name: "plan-existing-trust-anchor", flat: true, mutates: false, automatedArgvShape: "lifecycle" },
  { name: "materialize-existing-trust-anchor", flat: true, mutates: true, automatedArgvShape: null },
  { name: "plan-partial-authority", flat: true, mutates: false, automatedArgvShape: "lifecycle" },
  { name: "apply-partial-authority", flat: true, mutates: true, automatedArgvShape: null },
  { name: "plan-source-recovery", flat: true, mutates: false, automatedArgvShape: "lifecycle" },
  { name: "plan-manifest-repair", flat: true, mutates: false, automatedArgvShape: "lifecycle" },
  { name: "apply-manifest-repair", flat: true, mutates: true, automatedArgvShape: null },
  { name: "apply-portable-seed", flat: true, mutates: true, automatedArgvShape: null },
  { name: "plan-runtime", flat: true, mutates: false, automatedArgvShape: "lifecycle" },
  { name: "initialize-runtime", flat: true, mutates: true, automatedArgvShape: null },
  { name: "plan-repair", flat: true, mutates: false, automatedArgvShape: "lifecycle" },
  { name: "apply-repair", flat: true, mutates: true, automatedArgvShape: null },
  { name: "plan-readback", flat: true, mutates: false, automatedArgvShape: "lifecycle" },
  { name: "apply-readback", flat: true, mutates: true, automatedArgvShape: null },
  { name: "continuity-inspect", flat: false, mutates: false, automatedArgvShape: null },
  { name: "kickoff-plan", flat: false, mutates: false, automatedArgvShape: null },
  { name: "kickoff-apply", flat: false, mutates: true, automatedArgvShape: null },
  { name: "kickoff-promote-plan", flat: false, mutates: false, automatedArgvShape: null },
  { name: "kickoff-promote-apply", flat: false, mutates: true, automatedArgvShape: null },
  { name: "adopt-remote-plan", flat: false, mutates: false, automatedArgvShape: null },
  { name: "adopt-remote-apply", flat: false, mutates: true, automatedArgvShape: null },
  // Wave 4 onboarding coordinator, Phase 1 (NVA-W4-COORD-1, specs/wave4-onboarding-coordinator/design.md
  // SSa.5 steps 1-3). Apply-only: no separate plan step exists for these three (design SSa.5 lists them
  // as single "-apply" commands, unlike steps 4-5's plan/apply pairs). Like every other `mutates: true`
  // entry above, GUARDDERIVE-1's derived admission never covers these three names -- but
  // guard-lifecycle-ready.mjs's sanctionedOnboardingArgs() DOES have its own admission branch for each,
  // closed by NVA-W5-GUARDADMIT-1 (commit 70bd1fb3, 2026-08-19; backlog:
  // 2026-08-19-guard-lifecycle-ready-has-no-admission-branch-for-the-intake-checkpoint-subcommands.md).
  // This is no longer a KNOWN GAP.
  { name: "intake-consent-apply", flat: true, mutates: true, automatedArgvShape: null },
  { name: "intake-capture-apply", flat: true, mutates: true, automatedArgvShape: null },
  { name: "intake-design-questions-apply", flat: true, mutates: true, automatedArgvShape: null },
  { name: "intake-design-questions-replace", flat: true, mutates: true, automatedArgvShape: null },
  // Wave 4 onboarding coordinator, step 4 (NVA-W4-COORD-2, design.md SSa.5 point 4). Unlike the
  // three apply-only commands above, this IS a plan/apply pair (mirroring every other command in
  // the table, per design): intake-generate-plan needs no operand beyond the bare lifecycle argv
  // (staging content is a pure function of the already-durable checkpoint), so it is
  // `automatedArgvShape: "lifecycle"` and is covered automatically by GUARDDERIVE-1's derived
  // admission -- no guard-lifecycle-ready.mjs change needed for the plan half. intake-generate-apply
  // mutates, so it needed its own sanctionedOnboardingArgs() admission branch -- added in the same
  // closure pass as the three commands above, directly (commit 0b2386fd, 2026-08-19; see the
  // "Closure" note in
  // backlog/items/2026-08-19-guard-lifecycle-ready-has-no-admission-branch-for-the-intake-checkpoint-subcommands.md).
  // This is no longer a KNOWN GAP.
  { name: "intake-generate-plan", flat: true, mutates: false, automatedArgvShape: "lifecycle" },
  { name: "intake-generate-apply", flat: true, mutates: true, automatedArgvShape: null },
  // Wave 4 onboarding coordinator, step 5 (NVA-W5-COORD-STEP5-2, design.md SSa.5 point 5, SSc.3).
  // A plan/apply pair like intake-generate's, same reasoning: bootstrap-bind-plan needs no operand
  // beyond the bare lifecycle argv (every input -- profile/featureId/prdPath/specPath/designInputPath
  // -- is derived from the already-durable intake checkpoint, resolveBootstrapBindInputs() in
  // lib/onboarding-continuity.mjs), so it is `automatedArgvShape: "lifecycle"`, covered automatically
  // by GUARDDERIVE-1's derived admission. bootstrap-bind-apply mutates, so it needed its own
  // sanctionedOnboardingArgs() branch too -- added under this same NVA-W5-COORD-STEP5-2 dispatch,
  // not literally alongside intake-generate-apply's (that one landed earlier, 2026-08-19, under
  // NVA-W5-GUARDADMIT-1's closure). Both branches exist today.
  { name: "intake-spec-marker-plan", flat: true, mutates: false, automatedArgvShape: "lifecycle" },
  { name: "intake-spec-marker-apply", flat: true, mutates: true, automatedArgvShape: null },
  { name: "bootstrap-bind-plan", flat: true, mutates: false, automatedArgvShape: "lifecycle" },
  { name: "bootstrap-bind-apply", flat: true, mutates: true, automatedArgvShape: null },
  { name: "bootstrap-acknowledge-chat-apply", flat: true, mutates: true, automatedArgvShape: null },
  { name: "bootstrap-acknowledge-plan", flat: true, mutates: true, automatedArgvShape: null },
  { name: "bootstrap-acknowledge-apply", flat: true, mutates: true, automatedArgvShape: null },
].map((entry) => Object.freeze(entry)));

export { ONBOARDING_SUBCOMMANDS };

/**
 * GUARDDERIVE-1: the read-only, bare-lifecycleArgv-shaped subcommand names,
 * derived from the two DECLARED properties above -- never from the `plan` name
 * prefix. Both conditions must hold: a mutating command is excluded whatever it
 * is named, and a read-only command whose automated invocation is not the bare
 * lifecycle argv is excluded too. Exported for hooks/guard-lifecycle-ready.mjs;
 * takes the table as a parameter so the derivation itself is unit-testable
 * against synthetic entries without touching the real registration.
 */
export function automatedLifecycleArgvCommands(subcommands = ONBOARDING_SUBCOMMANDS) {
  return Object.freeze(subcommands
    .filter((entry) => entry.mutates === false && entry.automatedArgvShape === "lifecycle")
    .map((entry) => entry.name));
}
