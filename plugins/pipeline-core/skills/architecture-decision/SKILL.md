---
name: architecture-decision
description: Assess architecture decision significance, draft ADRs, identify inherited decisions, and validate decision continuity.
argument-hint: "[assess|draft|inherit|waiver|supersede|summary|validate] [args]"
---

# Architecture Decision Continuity (WP-D1 / Issue #99)

The Architecture Decision skill provides project-neutral, explicitly invokable
architecture continuity for the Agent-Pipeline. It implements the five deterministic
significance axes, the seven conflict semantics, decision record schema governance,
and the living decision summary.

## Non-goals and Authority Boundaries

- **No ADR for every implementation detail:** Routine code edits, localized refactors,
  internal helper changes, and test updates do not trigger an architectural decision.
- **Agent never approves its own decision or exception:** Agents propose choices
  and evidence. The PO selects normal architecture/design choices through chat
  tiles; the agent includes those selections in the common design package.
  Efficacy follows the required approval of that exact aggregate package, not an
  agent-written status or a separate ADR approval ceremony.
- **Prose is not a control:** Architectural decisions exist as versioned machine-readable
  records (`pipeline.architecture-decision.v1` or `.v2`) with bound SHA-256 digests.
  V1 is used for project/global scope. V2 names exact OKF module IDs; its module
  mapping is not effective authority merely because the record says `accepted`.
  Where design approval is required, its records and source digests must be bound
  to the approved common design package.

## Normal Design Decision Flow

1. **Propose:** Present concise chat tiles with the material choice, concrete
   options, tradeoffs and a recommendation. Routine implementation fixes do not
   need new PO choices. Draft records remain proposed while approval is pending.
2. **Select:** Preserve the PO's actual chat selection and its scope. Include the
   selected option, affected contracts and digest-bound decision records in the
   common design package; do not reopen a selected direction as an adoption question.
3. **Approve the aggregate:** Use the existing configured design approval mode
   for the exact fixed package. When a design signature is required, obtain one
   signature over the complete design package, including its selected decisions.
   There is no separate normal ADR terminal, signature or adoption ceremony.
4. **Materialize:** After the required aggregate approval is verified, the
   sanctioned source consumer materializes the approved records and their lineage.
   Chat direction alone does not prove an approved design or implementation
   authority where that proof is required. The agent never self-approves records.

Exceptional recovery, HGO overrides and inherited scoped exceptions keep their
own applicable authority checks. They are not extra steps in the normal design
happy path and must not be introduced for each ordinary architectural choice.

---

## The 7 Skill Capabilities (§7.1)

### 1. Assess Significance (Rubric)
Evaluate whether planned or actual changes trigger any of the 5 deterministic significance axes:
1. **System structure or component boundaries:** Changes to component layout, exported module boundaries, inter-module dependency graph, public APIs, or architecture profiles.
2. **Runtime, framework, dependency, storage, or integration strategy:** Changes to language runtimes, package dependencies, storage persistence, database schemas/migrations, or integration adapters.
3. **Deployment and execution environment:** Changes to execution runners, host requirements, external adapters, container specifications, or CI/CD pipelines.
4. **Quality attributes:** Changes impacting security, privacy, reliability, portability, or performance policies and infrastructure.
5. **Choices that are costly, risky, or hard to reverse:** Public contract freezes, wire protocols, breaking schema migrations, licenses, or irreversible architectural commitments.

**Command:**
```bash
node plugins/pipeline-core/scripts/architecture-baseline.mjs --root "$PWD" [--diff <ref> | --from <sha> --through <sha>] [--format json|text]
```

**Outcomes:**
- `initial-adr-required`: One or more material axes fired and no baseline ADR exists in the repository.
- `architecture-baseline-sufficient`: Material axes fired and accepted baseline ADRs cover the architectural scope.
- `no-material-architecture-decision`: Changes are purely routine or localized implementation details.

### 2. Draft Concise ADR from Governed Evidence
When an architectural decision is required, create the proposal with the one sanctioned script, never by hand:
```bash
node <plugin-root>/scripts/create-adr.mjs --root "$PWD" --slug <slug> --title "<title>" [--scope global | --modules <id[,id...]>] [--supersedes <adr-id>] [--date YYYY-MM-DD]
```
- It writes `docs/adr/draft-<slug>.md` and the sidecar `docs/adr/draft-<slug>.json` (`pipeline.architecture-decision.v1` for
  project/global scope, `.v2` with `--modules`; module IDs must exist in the physical OKF map), status `proposed`, the digest already
  computed. It prints the next free ADR number: the accepted record will be `docs/adr/NNNN-<slug>`.
- The file is `draft-<slug>`, not `NNNN-<slug>`, on purpose: the sanctioned materializer writes the ACCEPTED record to a different
  file whose bytes the signed design package pre-binds, so approval never changes a digest it covers. Never rename a draft, never
  write `accepted`, `superseded` or `waived` yourself, and do not request a separate activation signature.
- Fill each `REPLACE:` section of the Markdown (Context, Decision, Consequences, Affected Contracts), then run the same script with
  `--root "$PWD" --slug <slug> --refresh` to recompute the digest; never hash by hand. The status and date live in the sidecar only,
  the Markdown carries no status line.
- Check one sidecar with `node <plugin-root>/scripts/architecture-baseline.mjs --validate docs/adr/draft-<slug>.json` (both sidecar
  schemas ship in the plugin; the digest is compared with the sibling Markdown). `submit-plan` runs the same structural check.
- For every greenfield `feature`/`epic` design with significant architectural decisions, the agent MUST author ADR drafts with `create-adr.mjs` and bind them to the common design approval with `bind-adr-proposals.mjs` (without `--selection` when no pre-design PO selection file exists) BEFORE readiness review and `submit-plan`, so `present-plan` links them beside PRD & Spec and the single design approval (`signature` or `chat`) accepts them for `materialize-architecture`. Do not run `bind-adr-proposals.mjs` under the `mini` profile (`mini` creates no `designApprovalBinding` and refuses `pipeline-design-decision-bindings` blocks at `submit-plan`/`materialize-architecture`; record concise decision notes directly in the PRD/Spec and keep `adrReferences: []`, or switch to `feature` for formal ADR materialization). Never hand-build the
  manifest, the chat selections or the `pipeline-design-decision-bindings` block, and do not treat `status: "accepted"` as that proof:
  ```bash
  node <plugin-root>/scripts/bind-adr-proposals.mjs --root "$PWD" --feature <feature-id> --carrier <design-companion>.md [--selection <po-selection>.json] --draft <slug> [--draft <slug>...]
  ```
  `--selection` is optional. When omitted, drafts bind as `pending-design-approval` proposals with no fabricated PO words; `present-plan` lists them alongside PRD & Spec and the single design approval (`approve-plan` in signature or chat mode) approves and materializes them with zero extra approval gates. When `--selection` is provided, it is a JSON file next to the design file in the feature folder (committed with the package, never under `scratch/`), holding the PO's own selection saved verbatim except that a private identifier is replaced:
  `{"attributedTo": "PO chat selection <date>", "selections": [{"topic": "...", "text": "<the PO's words>", "adr": "<optional slug>"}]}`.
  The script copies `--selection` verbatim when given and never invents selection text. It
  refuses a draft that still has `REPLACE:` lines or a stale digest and names the repair. On success it writes the manifest and one
  chat selection per draft next to the carrier, puts the v2 bindings block into the carrier (re-running replaces it in place), numbers
  the future records consecutively, and prints `companions`: pass every one of them as `--companion <path>` to
  `design-review-receipt.mjs create` (or omit `--companion` to auto-attach), commit the written files, then `submit-plan`, `present-plan`, `approve-plan` and
  `materialize-architecture` as usual. A later edit of a draft needs `create-adr.mjs --refresh` and this step again.

### 3. Identify Applicable Inherited Decisions
Resolve effective architecture decisions through authority layering:
1. **Organization / Team Policies:** Consumed through #9 interface when configured (`id`, `digest`, `layer`, `applicability`, `authorityClass`, `freshness`). Unconfigured defaults to `org-source: none`.
2. **Pipeline Core:** Governed pipeline architecture and guardrails.
3. **Project Layer:** Repo-local ADRs in `docs/adr/`.

**Deterministic Conflict Semantics (all 7 Issue #99 §4 cases):**
1. Governed default without exception → follow default.
2. Explicit scoped exception → follow exception and preserve reference to original.
3. Incompatible inherited decisions → escalate to owning human layer, never pick one.
4. Project ADR against higher authority → rejected without a valid scoped exception.
5. Advisory deviation → allowed with named rationale where acknowledgement is required.
6. Unavailable optional guidance → typed and unsatisfied, never falsely consumed.
7. Unavailable mandatory source → blocks the dependent decision.

### 4. Propose Explicit Human Waiver for Needed Deviation
When a project requires a deliberate deviation from an inherited decision or rule:
- Propose an explicit scoped waiver with intended approved status `waived`.
  Keep it as a proposal until its applicable aggregate or exceptional authority
  is verified; do not publish an effective waiver merely by setting that status.
- Populate `exception`:
  ```json
  {
    "authority": "human-po",
    "rationale": "Detailed explanation of technical necessity and alternative mitigation",
    "scope": "project",
    "expiry": "2026-12-31"
  }
  ```
- A waiver leaves the original authority intact.
- Include an ordinary design-scoped waiver choice in the common design package
  for the same aggregate approval. A genuine exceptional recovery or higher-layer
  exception still requires its applicable authority; a PO chat tile alone cannot
  override an unfulfilled mandatory source or an owning higher authority.

### 5. Supersede Rather than Rewrite
Architecture decisions are immutable history. When reversing or replacing a decision:
- Never overwrite or rewrite the previous ADR file.
- Draft the replacement with `create-adr.mjs ... --supersedes <previous-id>` (status `proposed`, `supersedes` recorded).
- Include the replacement and its historical lineage in the common design
  package with `bind-adr-proposals.mjs` (section 2); a predecessor that already has a sidecar is covered too: the signed manifest
  pre-binds the exact bytes it replaces, and nothing else may change. Only after its required aggregate approval may the sanctioned
  consumer materialize the replacement as `accepted` and the former record as
  `superseded`; the agent must not grant those statuses by itself.
- How the statuses change, and why no digest breaks: `pipeline-state.mjs materialize-architecture` (an agent step, after
  `approve-plan`) publishes the targets the SIGNED prospective-architecture manifest lists: the accepted record
  `docs/adr/NNNN-<slug>.md/.json` (a new file; its Markdown wraps the approved draft verbatim) and, for `supersedes`, the superseded
  predecessor sidecar. The draft files stay `proposed` and untouched. A draft that is not bound in the approved package is never
  accepted.
- Preserve the complete lineage and historical context.

### 6. Update Living Summary and References
To prevent context tax from loading the entire ADR estate at bootstrap, compile the
living summary into `project/architecture-decisions.compiled.json`:
```bash
node plugins/pipeline-core/scripts/architecture-baseline.mjs --root "$PWD" --compile-summary
```
The summary captures IDs, titles, status, scopes, and active exceptions, bounded in size.

### 7. Validate Status, Identity, Applicability, Supersession, and Traceability
Validate the entire decision estate:
- Every sidecar JSON matches its declared schema (`pipeline.architecture-decision.v1`
  or `.v2`).
- V2 module IDs exist in the physical OKF map; v1 module-scoped decisions have
  no safe module identity and remain visibly unresolved rather than being
  assigned from filenames or prose.
- Digest in JSON matches the SHA-256 hash of the Markdown ADR.
- All superseded IDs link to valid, existing ADR records.
- Active exceptions are unexpired and trace to explicit human authority.
- Token ADRs that do not match the implementation are flagged as semantic non-conformance.

---

## Close-Path Impact Reporting

Every lifecycle close reports exactly one typed architecture impact value:
- `architecture-conforms`
- `architecture-decision-added`
- `architecture-decision-superseded`
- `architecture-summary-updated`
- `no-architecture-impact`

Recorded via the existing close-ritual extension point (`ritualExtensions.close.pre`).
