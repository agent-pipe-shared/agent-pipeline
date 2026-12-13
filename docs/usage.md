# Usage

This page shows what you do and what you see when you use Agent-Pipeline in a
project. You decide at a few fixed points. The agent does the preparation in
between. The records it leaves can support a review or an audit; they are not a
compliance certification.

Words you meet here, such as PO or Driver, are explained in the
[documentation map](README.md#terms-used-across-these-documents). The next
release line, `0.7.0`, is not released and not accepted yet; see the
[overview](overview.md). Parts of this page that describe only that line are
marked "In the `0.7.0` line". On an older approved version, skip those parts.

## Start or adopt a project

1. Install the plugin for your runner (Claude Code, Codex or Antigravity) as
   described in [Setup](../SETUP.md).
2. Open the project directory in the runner and start the Pipeline. On Claude
   Code the command is `/pipeline-core:pipeline-start`. On Codex and
   Antigravity you start the runner's `pipeline-start` skill.
3. The first thing you see is one consent question. Its yes lets the agent
   take every preparation step up to presenting the design. It also carries the
   [Advisor and Critic export consent](#private-review-export). Answer it
   before anything else happens.
4. For a new project, an onboarding Driver looks at the directory and returns
   the next step. Follow it as returned and fill in only the placeholders it
   marks for you. Do not build your own sequence of onboarding commands.

You are asked for a few things: project and author details, answers about what
the project is, the approval strength (`signature` or `chat`, see
[below](#choose-the-human-approval-strength-deliberately)), and, where the
chosen profile requires it, a plan decision. The agent proposes the profile of
a task (`epic`, `feature` or `mini`) from its shape (see
[work profiles](#work-profiles-mini-feature-and-epic)), and you confirm it.

Onboarding also creates the project's own `pipeline.user.yaml`, seeded with the
approval strength you chose. Every project has its own copy. Never paste the
Pipeline source's file into your project.

A new project starts with a shipped, clearly labelled baseline check. You must
configure a real full Verify command before a release.

To see which version is installed, read the line `Agent Pipeline start: version
<x.y.z>` that the start command prints.

With `signature`, the default, you create a signing key once, outside the
repository, before the first step that needs your signature. See
[the one-time key setup](../SETUP.md#human-approval-key-one-time-setup). With
`chat` you need no key.

When a step stops, it names the reason and the repair. Use that repair. Do not
edit generated state files by hand to get past a stop.

## Choose the human-approval strength deliberately

The approval strength is set in the project's `pipeline.user.yaml`, which
onboarding seeded for you. The repository-wide setting is
`gates.human_approval`:

```yaml
gates:
  human_approval: "signature" # or "chat"
```

Two older, action-specific settings also exist. `gates.push_approval` sets the
strength for a push. `gates.reconcile_approval` sets it for the action that
reconciles a changed feature package across repositories; it is optional and
defaults to `signature`. Onboarding writes `gates.human_approval` and
`gates.push_approval` with the same answer. If your installed version does not
list `gates.human_approval` in the file, read the version as described under
[Start or adopt a project](#start-or-adopt-a-project) and use
`gates.push_approval`.

- **`signature`** is the default and the only strong option. A key outside the
  repository signs each approval. See the
  [key setup](../SETUP.md#human-approval-key-one-time-setup).
- **`chat`** records an answer you give in the session as
  `chat-attributed-unattested`. It needs no key and no terminal command. It does
  not prove who or what answered. Use it only for a repository you have
  deliberately classified as low-consequence.

Do not use `chat` for security-sensitive, regulated, production-critical or
financially consequential repositories.

In `chat` mode, approving a push from a plain shell instead of the agent session
is refused and records nothing; the refusal names the repair. An agent cannot
raise the strength by editing `pipeline.user.yaml`. A human allows that one edit
with a signed one-time override that uses the same key.

## Work profiles: mini, feature, and epic

In the `0.7.0` line. The PO selects `mini`, `feature`, or `epic` based on scope
and stakes:

- **`mini` stays consistent end to end** through close, push, and consumer
  release: a low-risk `mini` close seals `skipped-mini-low-risk`, which
  `push-prepare`, `guard-push`, and `release-preflight-cli.mjs` honor
  (including across post-close push-setup commits such as `repositoryMode`
  promotion or `project/push-threat-model.md`). Touching architecture,
  guardrails, security, calibrated critical zones, or recording dismissed/triaged
  security findings (`project/security-triage-receipts.json`) triggers an
  independent Critic prompt (bound via `mini-direct-<featureId>` when
  implemented directly without Goldfish slices); on `ONESHOT-CRITIC-PACKET-MISSING`
  for `mini`, the PO can actively choose in chat either to run the independent
  Critic or to waive Critic for that `mini` feature (`--waive-mini-critic`,
  ADR-0129), binding `po-waived-mini` inside the single final acceptance
  signature (`waived-by-po-mini`, also honored end to end at push while
  deterministic Verify, Security-Scan, and SBOM stay mandatory).
- **Express planning and follow-up architecture in `mini` (`ADR-0130`):**
  one-input `prepare-mini-plan` generates compliant PRD/Spec files from a
  compact `scratch/` JSON brief, validates follow-up architecture designs
  before the PO signs, handles automatic architecture inheritance or additive
  `ownedPaths` growth (`planPath` scope inheritance and single-signature
  adopted-repo additive materialization preserving `architecture/baseline.json`),
  and `approve-plan ... --enter-implementation` transitions straight into
  `implementation` after the single approval.
- **Direct implementation vs. slicing in `mini`:** direct Elephant
  implementation is the default (no line or file cap), while optional Goldfish
  slicing and dispatch remain permitted whenever splitting a task is helpful.

| Phase | Function / gate | `mini` | `feature` | `epic` |
| --- | --- | --- | --- | --- |
| Onboarding | Governance consent, git hooks, toolchain/scanner checks, calibration, `pipeline.user.yaml`, scaffold commit | Full | Full | Full |
| Design & planning | PRD & Spec | Compact required (no fixed line/file cap; or generated via one-input `prepare-mini-plan`, ADR-0130) | Full structured PRD & Spec | Full structured PRD & Spec |
| Design & planning | Architecture map & boundary policy | Minimal single-module baseline, automatic inheritance, or additive `ownedPaths` growth + adopted-repo additive materialization (pre-signature validated; non-blocking `MINI-MULTI-MODULE-ADVISORY` if >1 module) | Full module map & fitness model (pre-signature validated; strict K-13 `ownedPaths`) | Full module map & fitness model (pre-signature validated; strict K-13 `ownedPaths`) |
| Design & planning | `readiness-reviewer` & optional `consult-advisor` | Skipped | Required `readiness-reviewer` (+ optional consented Advisor) | Required `readiness-reviewer` (+ optional consented Advisor) |
| Design & planning | ADR drafts & companion binding | Not used (concise decision notes in PRD/Spec; `bind-adr-proposals.mjs` requires `feature`/`epic`) | Required for architecture/design decisions | Full ADR chain |
| Plan approval | `signature` / `chat` mode | 1 single-turn Ed25519 design-approval signature (`mini-plan-approval`; chat confirmation in `chat` mode) + optional `--enter-implementation` to materialize and enter implementation in one command | 1 Ed25519 design signature (`chat` confirmation in `chat` mode) | 1 Ed25519 design signature (`chat` confirmation in `chat` mode) |
| Implementation | Who writes code (`EL-01` / Stage-0 cap) | Elephant directly by default (`M1`, no line/file cap; optional Goldfish slicing/dispatch permitted) | Goldfish workers required from first product edit (Elephant bounded to Stage-0) | Goldfish workers required from first product edit (Elephant bounded to Stage-0) |
| Implementation | Slice queue, `prepare-dispatch`, `wave-check`, overlap guard | Optional (only if Elephant chooses to slice) | Active | Full multi-wave queue & dependencies |
| Implementation | Test-first (RED->GREEN), guardrails, Spec addenda | Full | Full | Full |
| Verify & Security | Calibrated Verify + Security scan (`gitleaks`, `semgrep`, `osv-scanner`, `trivy`, `license-check`) | Always mandatory | Always mandatory | Always mandatory |
| Verify & Security | Web/UI `browser-verifier` (or explicit `--open-check`) | Active when web/UI product files change | Active when web/UI product files change | Active when web/UI product files change |
| Independent Critic | Review & binding | Skipped for low-risk (`skipped-mini-low-risk`); on architecture/guardrails/security/critical zones, PO actively chooses Critic (`mini-direct-<id>`) or one-shot PO waiver (`--waive-mini-critic` → `waived-by-po-mini`, bound in final acceptance signature, ADR-0129) | Always mandatory (split >3000 LOC / >18 files, max 2 delta rounds) | Always mandatory (split >3000 LOC / >18 files, max 2 delta rounds; plus `critic-high-risk` on critical zones) |
| Feature close | `finish-feature.mjs --one-shot` (SBOM, audit bundle, quality-gap readback, PO acceptance, auto-commit through `closed-local` + push-ready evidence refresh) | Active (low-risk `mini` seals `skipped-mini-low-risk`; PO-waived `mini` seals `waived-by-po-mini`; both emit lightweight `audit-bundles/<feature>/<commit>/README.md` without `manifest.json`) | Active | Active |
| Push | `push-init`, `push-prepare`, `guard-push`, `pre-push` hook, threat model (blocks incomplete close lifecycles via `PUSH-FEATURE-CLOSE-INCOMPLETE`) | Consistent end to end (`skipped-mini-low-risk` / `waived-by-po-mini` honored across post-close push-setup and `audit-bundles` commits) | Consistent end to end (`audit-proof-followup`) | Consistent end to end (`audit-proof-followup`) |
| Consumer release | `release-preflight-cli.mjs`, `VERSION`, `RELEASE-NOTES.md`, tag `v<VERSION>` | Consistent end to end (inherits `skipped-mini-low-risk` from `push-prepare`; 1 release signature includes `main` push) | Consistent end to end (1 release signature includes `main` push) | Consistent end to end (1 release signature includes `main` push) |
| Summary | Typical PO signatures (`signature` mode) | 2 (design + close/push or release) | 2-3 | 2-3+ |

## From an idea to the implementation phase

This is the path of one `feature` or `epic` in a new project. In the `0.7.0`
line this guided path is the way to work. The agent runs every preparation
step. You make three decisions per feature. For an application project, a
release adds a fourth, only when you cut a release.

| Step | The agent | You |
| --- | --- | --- |
| 1. Describe the feature | drafts the requirements document (PRD) and the spec from what you say | answer questions, correct the draft |
| 2. Review the design | has an independent read-only design reviewer (the readiness reviewer) read both and fixes the findings | nothing, unless a finding needs your call |
| 3. Present the design | shows it and, in `signature` mode, prints the exact signing command | **decision 1: sign the design once** (in `chat` mode, confirm it in the session) |
| 4. Enter implementation | registers the feature, builds the architecture map, sets the phase | nothing |
| 5. Build, review, close | builds the work module by module, runs the boundary check, the independent review and the Verify | **decision 2: answer the acceptance question** after the Verify passed |
| 6. Push | prepares the push | **decision 3: approve the push** ([Push your work](#push-approval)) |
| 7. Release (only when you cut one) | for an application project, prepares the release notes and the tag | **a fourth decision: approve the release.** A signed release also covers the push of that release commit |

The agent runs the commands behind each step. You do not type them yourself.

**The PRD and the spec.** Each acceptance criterion is one row: when this
happens, the system does that, checked by this test. A criterion a user sees
also names the user journeys it covers, such as entering by link or by form,
reloading in the middle of a save, or submitting twice after an error. The PRD
also holds the architecture design: the modules and the exact files or
directories each one owns. A file that still carries the generated draft
marking is not a design yet, and the start check says which marker is left.

**The design review.** A fresh read-only reviewer, the readiness reviewer, reads
the design before you sign. There is one full review round and at most two
follow-up rounds that read only the open findings. After the third round,
findings that are still open are shown to you when you sign. If the design
changes the architecture rules of code that already exists, you can see
beforehand what the boundary check will say. That preview needs no signature
and writes nothing.

**The signature.** In `signature` mode you sign in your own terminal with the
key that lives outside the repository. In `chat` mode you confirm in the
session; that record says who was asked, it does not prove who answered. Either
way the approval covers the exact design and the exact commit it was shown at.
Do not commit between the presentation and the signature. If a commit happened,
the next presentation is refused and names the one stale scratch file to delete.

**Build, review, close.** The work is split along the modules of the design.
A fresh agent builds each module with only that module's files as its write
scope. When the last module is done, the boundary check runs, and a violation
is fixed before the independent review reads the result. The close is one
command that the agent runs. It collects the Verify result and the records and
prints a quality readback: the acceptance criteria with their journeys, the
risk trace and the scanner results. After a passing Verify it asks you one
acceptance question. The acceptance is always required; no setting skips it. A
plain yes, for example `yes, I accept`, records the acceptance. Anything else,
such as a bug report or a change request, is recorded as declined, and the
close lists the correction steps in order.

**Restarting a session.** If you gave scope, constraints or open questions
since the last update of the PRD or spec, the agent keeps them in a short note
and reads it back when the next session starts.

**Runners.** The path is the same on Claude Code, Codex and Antigravity. The
differences are listed in
[runner support](runner-support.md#what-differs-along-the-feature-path). The
limits you may meet are in [known issues](known-issues.md).

### Push your work

<a id="push-approval"></a>

A push needs an approval for the exact commit, in the strength you configured.
The agent prepares it; you give one signing act:

1. The agent runs `push-init`. It checks that the push can be approved and
   prints the exact signing command. It never signs.
2. You sign. In `signature` mode you run that one printed command in your own
   terminal and enter your passphrase. That is the whole human act; you type no
   separate approve command. In `chat` mode you confirm in the session, which
   is an attribution record, not proof.
3. The agent records the approval with `approve-push`.
4. The agent runs `git push`. It never forces a push.

The push gate is on by default for every project, and a fresh project starts
local-only, which never authorizes a push by itself. A push of a feature
branch checkpoint needs no approval. The maintainer-level detail of every
layer is in [push and release flow](push-release-flow.md); you do not need it
to push.

A release of an application project is one annotated version tag on the pushed,
closed feature, with one release approval. A signed release approval stands in
for the push approval of exactly that release commit.

## Deliver work after readiness

Once the project is ready and any required plan decision is recorded, delivery
continues on its own inside the approved scope. The steps and their owners are
in [Pipeline Flow](../PIPELINE_FLOW.md#3-deliver-in-independently-checkable-packages);
scheduling is in [parallel work](parallel-work.md).

<a id="review-rounds"></a>

**Review rounds.** The agent plans one batch of related items and reviews it
once. One fresh, independent, read-only reviewer (the Critic) reads the whole
batch against the original criteria. The agent starts and follows the review
itself; you do not launch it. If the host denies it, you are told and nothing
is bypassed.

- **Round one is a full review** of the whole batch. Every later round reads
  only the correction diff, the exact range from the last reviewed commit to the
  new one. There is no cap on these correction rounds.
- **Fixers.** One fresh Correction Goldfish fixes all findings of a batch. Several
  run in parallel only when every finding is local to one architecture module
  and the modules' owned paths are disjoint.
- **No new budget by renaming.** Renaming or splitting a batch never buys a
  new full review.
- **Evidence kept between rounds:** the reviewed commit, the exact diff range,
  the receipts and what happened to each finding. Earlier verdict text never
  reaches the fresh reviewer.
- **Design review** is a separate budget: one full round plus at most two
  follow-up rounds, by the readiness reviewer (see the table above).

Two other reviewers exist. The Advisor is an on-demand, consent-gated reader
for one concrete question; it never gates anything.

**Verify.** The full Verify runs once on the integrated, reviewed state. A
failed check needs a repair; it cannot be called an acceptance.

**You decide** on material scope changes, the configured approvals and remote or
irreversible actions. Ordering tasks, fixing tests and collecting evidence are
not extra approval steps. No step changes the approval strength for you.

## Verify a consumer project

Verify runs your one configured product command together with the general
checks of the Pipeline and records the result for the exact commit. Use the
plugin's evidence producer as the Verify command in your project. Running your
product command alone runs your tests but creates no Verify record.

New onboarding sets this up. For an existing project, run this once and commit
the file it creates, `project/consumer-verify.mjs`:

```bash
node <plugin-root>/scripts/verify-evidence-producer.mjs --prepare --root <project-root>
```

`<plugin-root>` is the installed plugin directory, never a source checkout.
`<project-root>` is your project. Your configured verify command is kept.

Run Verify on a clean, committed state. Choose the mode for the point you are
at, with the exact commit you compare against:

| Mode | When | Base |
| --- | --- | --- |
| `work` | while you build a task | the commit the task started from |
| `critic` | before the independent review, to give its range its evidence | the reviewed base |
| `push` | before the push approval, as its evidence | the remote base |
| `candidate` (the default) | the final run for a feature, after the independent review, on the integrated state; the one-shot close runs it | the reviewed base, with `--critic-packet-id` |
| `release` | preparing a release and its tag | the release base, with `--critic-packet-id` |

```bash
node <plugin-root>/scripts/verify-evidence-producer.mjs --root <project-root> --mode work --base <work-base>
node <plugin-root>/scripts/verify-evidence-producer.mjs --root <project-root> --mode critic --base <review-base>
node <plugin-root>/scripts/verify-evidence-producer.mjs --root <project-root> --mode push --base <remote-base>
node <plugin-root>/scripts/verify-evidence-producer.mjs --root <project-root> --mode release --base <release-base> --critic-packet-id <reviewed-packet-id>
```

- `work`, `critic` and `push` run a fixed baseline plus the commands you
  registered for the changed areas. Where the changed paths are unknown or the
  registration is incomplete, they run the full project command.
- `candidate` and `release` always run the full project command.
- The baseline checks project settings, JSON syntax, merge-conflict markers and
  `git diff --check`. If no product command exists yet, the result is marked
  `baseline-only`. That is not test coverage, and `release` refuses it.
- Give a real commit as the base, for example the commit your task started from.
  If there is no reviewed base, leave `--base` out; the producer then runs
  everything.
- One installed runner is enough. Verify does not need the other two.

For the final `candidate` run, add `--critic-packet-id <reviewed-packet-id>`.
Afterwards, this read-only check tells you whether the Verify record still
matches the checkout and the review:

```bash
node <plugin-root>/scripts/check-critic-bound-verify.mjs --root <project-root>
```

A dirty checkout, a diagnostic run or missing review evidence stays unqualified.
This check grants no release or publication right.

### Verify reference

- Add `--no-reuse` to run every selected suite again at the same commit. By
  default, valid earlier results are reused, and the record says so.
- A project can declare commands per area in its calibration (`verifyImpact`).
  The existing `verify` field stays the full command.
- The command id `browser-smoke` is reserved. It runs only if Playwright and
  Chromium can start; otherwise it stops with "browser verification pending" and
  one step for you.
- A changed commit, a failed run or an interrupted run never borrows an old
  green result.

## Private review export

You can let an outside reviewer read review material under one consent that is
bound to the repository: the Advisor and Critic export consent. It is stored as
`advisor_export.consent` in your `pipeline.user.yaml` (`approved` or
`declined`) and is asked inside the first Pipeline consent question at
onboarding. The outside reviewer is the Advisor or the Critic, a fresh
read-only agent. The Critic's export is limited by a separate allowlist policy.
Secrets, credentials, caches, transcripts and other projects stay out. The
provider, the paths, the digests and how to revoke are in
[runtime boundary](runtime-boundary.md#private-review-export-consent). A change
of recipient or data needs a new consent.

## Assess architecture adoption in an existing project

In the `0.7.0` line. Use this only if the installed plugin contains the
adoption tool. Check the installed plugin version in a fresh start session
first.

Two read-only commands show where a repository stands. They create no map, no
baseline and no decision:

```bash
node <plugin-root>/scripts/architecture-adoption.mjs status --root <project-root> --json
node <plugin-root>/scripts/architecture-adoption.mjs propose --root <project-root> --json
```

`adoption-required` means the project has neither a usable architecture
baseline nor a valid adoption decision. The proposal has four stages and is a
planning aid, not an approval. You then choose one of three paths: adopt a
bounded scope, defer with a review or expiry date, or record a partial scope.
Do not write `architecture/adoption-state.json` by hand.

To record the decision, the tool's `prepare` command builds the exact request.
Review it, then run `apply` with the same arguments, the `--request` it printed
and your authority: a `--proof` in `signature` mode, or a `--chat-approval`
record in `chat` mode. A missing, stale or mismatched authority is rejected.
Afterwards, `check --scope` tells you whether the decision covers your task.

A deferral stays valid until its review or expiry date or until it is replaced.
A plain commit does not end it. If a decision is missing, expired, malformed or
out of scope, work that depends on the architecture controls is stopped.

A new repository gets its first architecture map from the guided initial design.
For an existing repository, review the proposal against your real modules,
record the decision and extend the existing architecture files rather than
replacing them. A deferral can be the right answer; do not create a map only to
make `status` look adopted.

Once a map exists, these commands check it. `--check` reads only; `--write`
regenerates the overview page, which you do not edit by hand:

```bash
node <plugin-root>/scripts/module-inventory.mjs --root <project-root> --check
node <plugin-root>/scripts/generate-architecture-overview.mjs --root <project-root> --check
node <plugin-root>/scripts/generate-architecture-overview.mjs --root <project-root> --write
```

The size and dependency rules the boundary check applies are in the
[reference at the end of this page](#architecture-size-rules).

## Know the boundary

- The method targets Claude Code, Codex and Antigravity. What each host can
  enforce natively differs, and no native macOS support is claimed
  ([macOS support](macos-support.md)).
- Before anything is published, Verify, the security checks, the independent
  review, your approval and a readback of the remote must all be done. The
  [overview](overview.md) says where `0.7.0` stands.
- There is no cost or delivery-time estimate across runners. See
  [measurement](cost-and-measurement.md).
- Missing or stale evidence is reported as a failure, never as a pass.
- For a hand-over to an auditor, see [audit and evidence](audit-and-evidence.md).
  An [audit bundle](audit-bundles.md) collects the records of a feature for an
  offline integrity check. It does not prove where the source came from, what
  was deployed, who approved or compliance.
- The [known issues](known-issues.md) list what you may meet on the way, each
  with its repair.

More: the [documentation map](README.md) and the
[Operating Model](operating-model.md), which is the binding contract for roles
and gates.

## Reference: file and module size

<a id="architecture-size-rules"></a>
<a id="file-and-module-size"></a>

In the `0.7.0` line. The architecture boundary check blocks on one size rule: a
hand-written source file longer than the project's line bound (default 1000
lines) is a finding, unless the project accepted it with a reason in its
architecture policy. Beside that rule the check only reports. None of these
reports blocks, changes an exit code or asks you for a decision:

- the size of the hand-written files in lines and bytes, with the median, the
  90th and 99th percentile and the largest file of your project;
- files that are costly for an agent to read in one go, in the report-only class
  `context-cost`: a hand-written source file over 32 KiB, a test file over
  64 KiB, a data or configuration file over 64 KiB, and an architecture map file
  over 8 KiB;
- one row per module: its share of the hand-written source, its allowed
  dependencies, the files directly inside one directory, the size of its map
  file and what an agent reads to enter it, with a flag where a module is far
  larger than its even share;
- imports that reach a file outside the contracts a module declares.

The figures are judgements, not measured limits for your project. Read them as a
hint where to cut a module or a file. The check does not enforce a byte ceiling;
whether it should is still undecided.

The dependency check reads relative imports of JavaScript and TypeScript. For
other languages, and for imports by package name, it checks file ownership and
the line bound but not dependencies. For an existing system with many bounded
contexts the rules are not yet verified; see
[what's new in 0.7.0](whats-new-0.7.0.md#what-remains-open).

Two optional files in `architecture/` shape the reports. Neither can block, and
an older plugin ignores them. A file that is malformed, too large (over 256 KiB)
or carries an unknown key is named in the report and ignored.

- `check-profile.json` has a `version` (1), optional `thresholds` that replace
  the report thresholds you want to change, and optional `generated` lists of
  paths, directories and file-name suffixes that the two size reports leave out.
  A generated file still meets the line bound.
- `dependency-edges.json` has a `version` (1) and a list of `edges`, each with
  `from`, `to` and one `evidence` file. Your own tool writes it; the check
  reports every edge that is not among the importing module's allowed
  dependencies.

Add these files only after the first design is materialized: in a fresh project
whose design is not yet materialized, any extra file in `architecture/` is
refused, as `boundary-policy.json` is.

### Extend the architecture design in a follow-up epic

When a repository already closed an earlier epic with a materialized design
(`architecture/design-materialization.json`), a follow-up epic can extend that
design additively through the normal PRD approval and materialization flow:

1. Keep the closed predecessor epic's PRD and its recorded architecture targets
   unchanged on disk (sanctioned `## Contract Notes` sections appended to module
   concept files are preserved automatically).
2. In the follow-up epic's PRD `pipeline-architecture-design` block, retain
   every predecessor module alongside the new modules you are adding.
3. A predecessor module may grow only in three lists: `allowedDependencies`,
   `publicContracts`, and `verificationEntryPoints`. Every earlier entry stays,
   no other field of a predecessor module changes, and the added dependencies
   must not introduce a cycle.
4. Submit, review, and approve the follow-up epic's plan as usual. Once the new
   plan approval is recorded, running `pipeline-state.mjs materialize-architecture`
   verifies the additive lineage against the closed predecessor receipt, writes
   the new module map files and updated fitness model over their recorded
   preimages, and refreshes `architecture/design-materialization.json`.

Any edit that removes a predecessor module, alters an immutable predecessor
field, introduces a dependency cycle, or rests on an unclosed predecessor is
refused with `ARCHITECTURE-DESIGN-RECEIPT-STALE`.
