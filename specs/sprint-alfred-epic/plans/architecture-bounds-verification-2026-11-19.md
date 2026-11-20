# Verification of the module and file bounds the Pipeline enforces

Dispatch C33-AF0, criterion AC-108, requested by the PO on 2026-11-19. Analysis only: this document changes no product file. It is the first step before the remediation of the Pipeline's own source (`backlog/items/2026-11-19-the-pipeline-does-not-meet-the-module-and-size-rules-it-imposes-on-projects.md`).

**How to read it.** Three kinds of statement are kept apart.

- **[measured]**: counted in this checkout at commit `f0e0c21ed` on 2026-11-20 with the product's own functions (`checkArchitectureBoundaries`, `measureArchitecture`, `loadMapBundle`, `extractJsImports`) and one population rule: files of `git ls-files` whose extension is in `DEFAULT_SOURCE_EXTENSIONS`, not generated, not under the policy's `excludedPaths` or the managed exclusions. "Product code" is that population under `plugins/`, `harness/` and the top-level `scripts/` without test files (the check's own `isTestFile` rule). A temporary harness under `scratch/` did the counting; it is not delivered. The tracked scripts `scripts/arch-measure-size.mjs` and `scripts/arch-measure-summary.mjs` (`docs/operating-tools.md`) were run as a cross-check; G.2 says where they differ.
- **Evidence** is named by the source id of the digest `specs/sprint-alfred-epic/plans/c33/external-research-digest-2026-11-19.md` (S1 to S10; "digest §2" for items seen only in search results; "digest §4" for what the Elephant measured). An opened source is "as reported by a fetch with a small summarising model". Nothing was opened again here: this dispatch has no web tools.
- **[judgement]**: a number or rule that no evidence fixes. The reasoning and the way to calibrate it are given. "From memory, unverified" marks a statement that rests on recollection only; no recommended default rests on one.

**Units.** 1 KiB is 1,024 bytes. A **read page** is what one file-read call of the Claude runner returns: at most 2,000 lines by default (this dispatch's own tool description) and at most 25,000 tokens (digest §4). The only measured bytes-to-tokens figure is digest §4: 75,441 bytes read as 27,975 tokens, 2.70 bytes per token, for a Markdown file full of paths. Token figures below use that ratio. It comes from a single reading, of prose and paths and not of source code, and a read also numbers every line, which weighs more on files with short lines. Other runners were not measured.

**Result in five sentences.**

1. No source supports a specific line limit, module size or module count; what is supported is the direction: keep what an agent must read small and focused, avoid giant files, control dependencies.
2. The product enforces the least supported instrument most widely (a line count, for 23 file extensions) and the best supported one most narrowly (declared dependencies, seen only as relative JavaScript or TypeScript imports and HTML script tags).
3. At this repository's 61.5 bytes per line the inherited pair of 1000 and 500 lines is about one read page and half a page (64 KiB is 1,066 lines here); as line counts they do not transfer to code with other line lengths. The 2,500-line module budget cannot hold for a large system: with the product's own cap of 64 modules it bounds a system at 160,000 lines.
4. Recommendation: define the file ceiling as one read page (64 KiB or 2,000 lines), report at half a page, treat file kinds differently, replace the absolute module budget by dependency, interface and entry-cost rules, and introduce all of it report-first.
5. Every change proposed for now is additive. The existing formats are closed, so nothing can be added to an existing policy, concept file or design block without breaking an older plugin version; the one change that would need that, an enforced byte ceiling, is left as a decision.

## A. Evidence

### A.1 What the digest supports

| # | Claim | Class | Source | Limits |
| --- | --- | --- | --- | --- |
| 1 | More unfocused context lowers model reliability; focused context beats full context | established (direction only) | S4, S3, S1 | S4 is a vendor report on synthetic tasks, S3 is on 2023 models and not on code, S1 is a vendor statement; no source measures code editing or gives a rate |
| 2 | In a large codebase the agent is scoped to the part a task touches: layered lean instruction files, a start directory, deny rules for generated and vendored code, symbol search, a map | established as vendor guidance | S1, S2 | guidance, not measurement; no numbers |
| 3 | One very large file is worse for an agent than the same content in addressable files | plausible | S5 | 89.0 vs 83.0 without a retriever, 90.0 vs 86.0 with an embedding retriever, a tie at 82.0 with BM25; one agent, one benchmark, 100 examples, documents and not source code, mechanism inferred. It compares one giant file with a folder, never 1000 with 3000 lines |
| 4 | Enforcing dependency direction on a base layer works; a list of tolerated violations for domain boundaries grows faster than it is worked off; a static check cannot see runtime dependencies | plausible | S9 | one company's retrospective |
| 5 | Modules follow domain seams and are owned by small teams; controlling the boundary matters as much as the cut | plausible | S10 | experience report; its figures are not used (the digest found them inconsistent) |
| 6 | A modular monolith of "millions of lines" can be organised in "a couple dozen" top-level components | plausible | S9 | two phrases, no counts; "about 100,000 lines per component" is arithmetic on them, not a reported figure |
| 7 | Whether size matters differs by system, so it is calibrated per system | plausible | S7 | about defect prediction in Java (size mediates consistently only for coupling, in 13 of 23 systems), not about agents |
| 8 | A universal optimal component size | contested | digest §2 (search only) | disputed by re-analyses |
| 9 | Size as a universal confounder of code metrics | contested | digest §2 (search only) against S7 | |
| 10 | Cognitive complexity as a validated measure of understandability | contested | digest §2 (search only) | an independent paper calls the validation incomplete |
| 11 | Agent success measured against file length in lines, bytes or tokens | absent | none | |
| 12 | A number for module size or module count | absent | none | |
| 13 | A measurement that splitting below some size hurts an agent (more files, imports, navigation) | absent | none | plausible and unmeasured |
| 14 | Different size numbers for entry points and libraries | absent | none | |
| 15 | Function-level limits measured with agents | absent | none | |

The digest lists claim 3 under "established enough to design on". It is classed as plausible here: the result is a tie under one of three settings and the material is not source code.

The only file-length numbers in the digest are linter conventions for human readers: the ESLint `max-lines` default of 300 and "recommendations usually range from 100 to 500 lines" (S8). They are opinions about readability, not measurements.

### A.2 Is a single numeric line limit supported?

No. No source gives a number, and none measures an agent against file length (claim 11). What is supported is a backstop against giant files (claim 3) and small, focused context (claims 1 and 2).

Two first-party incidents show that one number for all files does harm. The comment above `GENERATED_ARTIFACT` in `plugins/pipeline-core/scripts/architecture-boundary-check.mjs` records that a generated bundle of 3,375 lines "forced a compaction dispatch that squeezed it to 166 lines to pass the bound", and that a test file that grew past the bound "forced a whole extra correction and review round". Both kinds were exempted afterwards. The first incident also shows how a line bound is met without reducing what must be read: with longer lines.

### A.3 The alternative instruments

| Instrument | Support | Verdict |
| --- | --- | --- |
| Kind-aware treatment (generated, vendored, test and data files apart from hand-written source) | claim 2 (deny reads of generated and vendored code), the two incidents in A.2 | supported for generated, vendored and test files; a separate number for entry points has no support (claim 14) |
| Context cost in bytes or tokens instead of lines | follows from claims 1 and 2; the read page is a mechanical fact of the runner; **[measured]** lines and bytes disagree in this repository (C.1) | the better measure; its threshold is a judgement |
| Function-level or cognitive-complexity limits | contested (claim 10), absent for agents (claim 15); needs a parser per language, which the check does not have | leave to the project's own linter; not a Pipeline default |
| Coupling and dependency rules at module level | claims 4 and 5, the strongest experience evidence in the digest | enforce |
| Report at file level, enforce at module and dependency level | consistent with claims 11, 12 and 4; claim 3 still argues for one high backstop per file | report a target, enforce only a backstop |

### A.4 Own knowledge, unverified

These rest on recollection only ("from memory, unverified"). They add context and carry no recommended number.

- Conventionally formatted code keeps lines to roughly 80 to 120 characters, so its average line is shorter than the 61.5 bytes measured here; the same line count then costs less context than in this repository.
- Most language ecosystems have a build-tool plugin or an architecture-test library that can list or check dependencies between packages or namespaces. Change 6 in F relies on a project having such a tool.
- Generated code is commonly marked by a file suffix or a header comment and not kept in one directory.
- Linters commonly offer function-length and complexity rules next to a file-length rule; a project that wants them has them without the Pipeline.

## B. Module cut and file-size principles

All of B is **[judgement]** built on A. Where a principle restates what the product does, section C names the file.

1. **Bound what an agent must read, not what exists.** Three quantities count: the entry cost of a module (map index, its concept file, the interfaces of the modules it may depend on), the largest file it must open (one read page or less), and the number of files it must open (each open is a tool use, and a dispatch has a hard tool budget: 160 tool uses in this dispatch's own briefing). The total size of a module is not among them: an agent never reads a module whole, it traverses and searches (S2).
2. **What makes a module.** One responsibility along a domain seam (S10); exclusive ownership of directories; a small declared interface that others use and internals that others do not; declared, acyclic dependencies; checks of its own that run without the rest of the system (S2); one owner, a team at scale (S10). A cut is justified by separability, in the words of the product's own skeleton comment "a part that two people could build without talking to each other" (`plugins/pipeline-core/lib/design-authoring.mjs`), never by a size target. More modules than responsibilities is a cost; the readiness reviewer already says so.
3. **File size has a target and a backstop.** Target: half a read page, so that a file, its test and one neighbour fit in two pages. Backstop: one read page, beyond which no single call returns the file and the agent works by search and line ranges only, the regime S5 associates with search loops. Measure bytes, show lines to people.
4. **Too low a bound has a cost.** A bound multiplies files only when it sits inside the body of a project's own distribution; D.4 counts this for the Pipeline's source. The backstop therefore belongs at the tail (the 95th percentile or above), the target is only reported.
5. **Module size has no target in lines.** In agent context the size of a module is its entry cost, and that is the quantity to budget: half a read page (32 KiB, about 12,000 tokens) for the index, the concept file and the interface views of its dependencies. A system's module sizes follow from its domain: 0.5 to 2 million lines in 20 to 40 modules is 12,500 to 100,000 lines per module.
6. **Dependencies form a layered graph without cycles.** Base modules depend on nothing (S9). Domain modules depend on base modules and on few other domain modules, through their interfaces. Edge modules (public API, user-interface shell, importers) depend inward, and nothing depends on them. A module that needs many dependencies is reported, not refused (D.2).
7. **Public interface versus internals.** Other modules import only what a module publishes. The interface is what a consuming agent reads; internals are read only by a dispatch that owns the module.
8. **How many modules the map holds.** An agent reads the index (one line per module) and then only the touched module and its dependencies. It does not need to hold all modules. The limits are the index size and the product's cap of 64 modules per design (C.6), not the agent.
9. **A feature that crosses modules** is cut into one dispatch per touched module, provider before consumer (the interface change first), modules at the same depth in parallel, an integration check last.
10. **A very large module** is first given narrower dispatches (declared paths inside the module); a part with its own responsibility and a one-way dependency is then carved out as its own module.
11. **Ownership.** Every source file belongs to exactly one module; the write scope of a dispatch is one module or a declared part of it; a path that reaches another module is refused with the repair "dispatch it to that module".

## C. The product as implemented

All paths are repository-relative.

### C.1 The blocking 1000-line rule

Evidence: `plugins/pipeline-core/scripts/architecture-boundary-check.mjs`: `DEFAULT_LINE_BOUND = 1000`; rule `over-line-bound` in `observe()` (`lines > policy.lineBound && !isTestFile(file)`); `lineCount()` counts physical lines, blank and comment lines included; `DEFAULT_SOURCE_EXTENSIONS` (23 extensions); `isGeneratedArtifact()` (bundle and minified JavaScript files, any `dist` directory); `MANAGED_EXCLUSIONS`; `exitCodeForBoundaryCheck()` returns 1 on findings, and Verify calls the check through `runConsumerVerifyCheck("architecture")`.

- **Works.** Cheap, deterministic, language-independent; configurable per project (`lineBound` in `architecture/boundary-policy.json`); test files and generated output are exempt since candidate 32; a project without a map is `not-applicable`.
- **Breaks at scale.**
  - One number for every line length. **[measured]** Of the product code files, 12 are over 1000 lines yet under 64 KiB, 4 are under 1000 lines yet over 64 KiB, and 41 files under 2,000 lines are over 64 KiB; 13,200 lines (3.5 per cent) are longer than 160 bytes. The bound can be met by longer lines (A.2).
  - Generated code is recognised by three built-in shapes only. Anything else needs `excludedPaths`, whose matcher (`pathMatchesPattern()` in `plugins/pipeline-core/scripts/module-inventory.mjs`) knows an exact path, `dir/*` and `dir/**`. Generated files that are spread through a tree and marked by a suffix (a common convention; from memory, unverified) need one entry per file or directory.
  - The extension list is fixed: `runCli()` passes no `sourceExtensions` and `POLICY_KEYS` has no key for it. A file of another kind (SQL, templates, style sheets, shell, component markup) is neither owned nor bounded, and nothing says so.
- **Inconsistent.** The number stands in three places: the constant, the literal `lineBound: 1000` in `baselineBoundaryPolicy()` (`plugins/pipeline-core/lib/architecture-design.mjs`) and the prose of `plugins/pipeline-core/skills/pipeline-start/references/happy-path.md` (the design-preview step). `docs/usage.md` does not state it (no line with "1000" or "line bound"), although the backlog item names the user documentation as stating it.

### C.2 The advisory 500-line and 2,500-line budgets

Evidence: `plugins/pipeline-core/scripts/architecture-fitness.mjs`: `DEFAULT_MAX_FILE_LINES = 500`, `DEFAULT_MAX_MODULE_LINES = 2500`, `evaluateSizeBudgets()`, `listFiles()`, `countTextLines()`. The result appears as `sizeBudgetAdvisory` in the fitness evidence and, through `measureArchitecture()`, as the report-only class `size-budget`.

- **Works.** It never blocks ("never an outcome, finding or part of overallStatus"); a project can override both numbers with `sizeBudgets` in `architecture/fitness-model.json`.
- **Breaks at scale.** **[measured]** In this repository the report has 441 open entries: 436 files and all 5 modules. Module totals against the budget of 2,500: `pipeline-core` 812,264, `backlog` 199,817, `harness` 62,007, `schemas` 5,640, `governance` 4,359. With `MAX_MODULES = 64` (C.6) the largest system whose modules could all meet 2,500 lines has 160,000 lines, tests and documents included. A report that is always fully open carries no signal.
- **Inconsistent.**
  - A second file number (500 against 1000) with no stated relation between the two.
  - A second population. `evaluateSizeBudgets()` walks the disk under each `ownedPaths` base and counts every non-binary file: documents, JSON, tests, untracked and ignored files, a `dist` directory. It skips only `.git` and `node_modules` and does not read the policy's `excludedPaths`. The blocking check reads tracked source files. **[measured]** One report therefore shows two totals for one module: `pipeline-core` 768,013 `sourceLines` and 812,264 budget lines; `backlog` 0 and 199,817.
  - The origin. The numbers come from `docs/adr/draft-modular-design-by-default-with-size-budgets.md` (status Proposed, 2026-11-03), which calls them a "proposed starting point", says "defaults to be set from measurement" and lists that measurement as its first open question. The draft's rule "a new file above its budget blocks" is not what was built.
  - The counterweight against needless splits named in that draft, `isMisleadingTinyModuleOptimization()` in `plugins/pipeline-core/scripts/architecture-remedy.mjs`, matches words such as "tiny-module" in an id, name or description (the part read). It measures no size.

### C.3 Exceptions and ratchets

Evidence: `plugins/pipeline-core/scripts/architecture-boundary-check.mjs`: `EXCEPTION_KEYS`, `exceptionKey()`, the `maxLines` comparison in `checkArchitectureBoundaries()`, `proposeBoundaryPolicy()`, `--write-policy`, and the header comment on permanence.

- **Works.** An accepted state is recorded once with a reason; a file that grows past its accepted size is a finding again; an exception that is no longer used is reported as stale and never fails.
- **Breaks at scale.** An exception is keyed by the exact path, and `maxLines` is the exact size at adoption, so one added line or a rename reopens a blocking finding. A ratchet never tightens by itself: a file that shrinks keeps its old `maxLines`.
  - **[measured]** The policy holds 117 exceptions: 103 `over-line-bound`, 11 `forbidden-dependency`, 3 `unowned-path`. Of the 103, 54 name test files and are stale since tests became exempt. Of the other 49, 34 have grown past their accepted size, 13 sit exactly at it, 1 is smaller but still over the bound and 1 is under the bound. 101 of the 103 reasons date the acceptance to 2026-10-20, a month before this count, so at least 32 of the 34 were outgrown within that month. 16 more files are over the bound with no exception. The check reports 127 findings: 76 `unowned-path` (all under the top-level `scripts/`), 50 `over-line-bound`, 1 `forbidden-dependency`.
  - S9 reports the same course for its lists of tolerated violations.
  - **[measured]** The policy file is 33,051 bytes for 117 exceptions, 282 bytes each. A system of 5,000 source files with this repository's share of oversize files (64 of 1,181, 5.4 per cent) would start with about 270 line exceptions, a policy of about 76 KB that no single read returns. The check's header says a later edit is a gate-protected change; that gate was not read here.
- **Inconsistent.** `--write-policy` runs only while no policy exists. `baselineBoundaryPolicy()` writes a policy when a new project is materialised, unless module paths reach all four of `docs`, `public`, `static` and `assets`. So the one-step adoption route appears closed for most projects the product itself sets up (inferred from the two functions, not exercised).

### C.4 The dependency rule

Evidence: `plugins/pipeline-core/scripts/architecture-boundary-check.mjs`: `IMPORT_EXTENSIONS` (8 JavaScript and TypeScript extensions), the `./` and `../` filter in `observe()`, `extractScriptSources()`, `BOUNDARY_COVERAGE`. Cycles: `findCycle()` in `plugins/pipeline-core/lib/module-slice-proposal.mjs`, `hasDependencyCycle()` in `plugins/pipeline-core/lib/architecture-design.mjs`.

- **Works.** Relative imports in JavaScript and TypeScript and local script tags in HTML are checked against `allowedDependencies`; a cycle between declared dependencies is refused (`MSP-CYCLE`); the coverage sentence printed with every result says what a pass does not mean.
- **Breaks at scale.** A business system in Java, C#, Python, Go or Kotlin gets the ownership and line rules and no dependency check at all. A TypeScript monorepo that imports its modules by package name or path alias is not seen either: a specifier that does not start with `./` or `../` is skipped. Any file of an allowed module may be imported: `publicContracts` are not enforced as the interface (the coverage sentence lists "whether code honours a module's contract" as not seen).
- **[measured]** Here: 1 finding and 11 accepted exceptions; `pipeline-core` really imports `harness` while only `schemas` is allowed. Inside the one module the rule cannot see, 61 non-test files under `plugins/pipeline-core/lib/` have a relative import that resolves under `plugins/pipeline-core/scripts/` and 22 one that resolves under `plugins/pipeline-core/hooks/` (the backlog item says 38 and states no counting rule).

### C.5 The map

Evidence: `plugins/pipeline-core/scripts/module-inventory.mjs`: `loadMapBundle()`, `loadConceptFile()`, `getReentryReadingOrder()`; `plugins/pipeline-core/schemas/pipeline.module-inventory.v1.json` (`additionalProperties: false`, enforced by `plugins/pipeline-core/lib/schema-lite.mjs`); `architectureDesignTargets()` in `plugins/pipeline-core/lib/architecture-design.mjs`.

- **Works.** The index is cheap. **[measured]** `architecture/map/index.md` is 1,916 bytes for 5 modules, 107 bytes per module line. In the generated form (a header of about 0.2 KB and one line per module) 20, 40 and 60 modules cost about 2.3, 4.5 and 6.6 KB, about 870, 1,660 and 2,450 tokens; the cap of 64 modules is about 7 KB. A concept file costs the same at any module count, because it grows with the module's own lists. A generated concept file is frontmatter only; a list entry costs about 63 bytes (**[measured]** 15,763 bytes of frontmatter for 250 entries in `architecture/map/pipeline-core.md`), so a module with 45 entries is about 3 KB.
- **Breaks at scale.**
  - Concept files only grow. A follow-up design may add to `allowedDependencies`, `publicContracts` and `verificationEntryPoints` and may remove nothing (`GROWING_MODULE_LISTS`, `predecessorModuleKept()`).
  - **[measured]** `architecture/map/pipeline-core.md`: 75,441 bytes, 491 lines, 132 public contracts, 108 verification entry points; frontmatter 15,763 bytes, body 59,669, of which the section "Public Contracts" is 48,690 (369 bytes per contract). It is larger than one read page (digest §4). The size is the price of one module absorbing every feature, not of the format: `schemas.md` is 3,934 bytes with 12 contracts.
  - **[measured]** The re-entry reading order adds `project/architecture-decisions.compiled.json` as step 4: 51,569 bytes here. Entering `pipeline-core` costs 130,360 bytes (`AGENTS.md`, index, concept file, compiled decisions), about 48,000 tokens, before any source file. Entering `schemas` costs 58,853 bytes, of which the compiled decisions are 88 per cent. Whether an agent reads that file whole or filtered was not traced.
  - The map is flat (`loadMapBundle()` reads the `.md` files directly inside `architecture/map`), and it has no interface-only view: to learn what it may import from an allowed dependency, an agent opens that module's whole concept file.
- **Inconsistent.** **[measured]** `architecture/fitness-model.json` lists 4 modules (no `governance`), the map 5. The concept files of this repository describe each contract twice, in the frontmatter and in the body; the generated form has no body, and a recorded target must keep its recorded bytes (`replaceOverRecorded()` raises `ARCHITECTURE-DESIGN-ARTIFACT-DRIFT`), so whether a project may enrich a concept file by hand is open (G.2).

### C.6 The design-time module proposal

Evidence: `plugins/pipeline-core/lib/architecture-design.mjs`: `parseArchitectureDesign()`, `moduleProblems()`, `additiveExtensionOf()`, `predecessorModuleKept()`; the skeleton in `plugins/pipeline-core/lib/design-authoring.mjs`; `plugins/pipeline-core/agents/readiness-reviewer.md` ("Decomposition"); `plugins/pipeline-core/lib/module-slice-proposal.mjs`: `MAX_MODULES = 64`, `MAX_OWNED_PATHS = 32`.

- **Works.** Every module owns paths, publishes at least one contract and names a check; every implementation file belongs to exactly one module; `--preview-prd` shows the check's verdict before the signature; the reviewer asks the decomposition question without blocking.
- **Breaks at scale.**
  - `repositoryKind` must be `greenfield`. An existing system enters through `plugins/pipeline-core/scripts/architecture-adoption.mjs`, whose `generateAdoptionProposal()` (first part read) prices stages from a map that already exists and derives no cut from the tree.
  - The design is one JSON block in the PRD, and a follow-up design that extends the architecture carries every earlier module unchanged except for the three growing lists (`additiveExtensionOf()`). At 30 modules such a PRD repeats the whole system map. Whether a feature that changes no module must restate the block was not traced (G.2).
  - The `ownedPaths` of an existing module are frozen for a follow-up design, so a module cannot be split by extension. A new module with a longer path prefix inside an old one is not refused by the functions read (`owningModules()` gives a file to the longest match; `proposeSlicesFromModules()` serialises overlapping modules), but that route was not exercised.
  - The cap of 64 modules sits in the slice proposal. The design parser has none, and neither it, `plugins/pipeline-core/lib/design-authoring.mjs` nor `plugins/pipeline-core/scripts/pipeline-state.mjs` refers to it. A design with 65 modules would be refused at dispatch (`DBG-MODULE-CUT-INVALID`), after the signature, unless another step applies the cap earlier (G.2).
- **Inconsistent.** The skeleton still proposes one module `application` that owns `src/**` and `tests/**`. `plugins/pipeline-core/skills/pipeline-start/references/design-course.md` and `templates/prd.md` do not contain the word "module" (**[measured]** 0 lines, case-insensitive). `docs/operating-model.md` and `templates/prompts/goldfish-task.md` do not speak about architecture modules, the map or a size bound either (**[measured]** 8 lines contain "module", all in another sense). The cut rule lives in a template comment, in the reviewer's prompt and in `docs/usage.md` (steps 1 and 5), and nothing at design time speaks about size.

### C.7 The module write scope per dispatch

Evidence: `plugins/pipeline-core/lib/module-dispatch-scope.mjs`: `moduleDispatchScope()`; `plugins/pipeline-core/lib/module-slice-proposal.mjs`: `proposeSlicesFromModules()`; `plugins/pipeline-core/scripts/dispatch-briefing.mjs`: `resolveModulePackage()`, `expandModuleScope()` with `MODULE_EXPANSION_LIMIT = 4096`, `architectureContextLines()`; `docs/usage.md`, step 5.

- **Works.** One slice per module; waves from the dependency edges, provider first; overlapping modules serialised; a path that reaches another module refused with its repair (`DBG-MODULE-SCOPE-CROSSES`); a dispatch may declare narrower paths inside its module; the briefing names the module in one line with at most 8 contracts.
- **Breaks at scale.**
  - A derived scope is the whole module, expanded to exact files, up to 4,096 of them. A module of 150 files prints 150 paths, and a briefing prints its write scope in several fields (at least five in this dispatch's own briefing).
  - The proposal knows one slice per module, and a further attempt as `-r2`, `-r3`. Two parallel dispatches inside one large module are not modelled.
  - A module is runnable only when the slices of all its allowed dependencies have an accepted result (`DBG-MODULE-NOT-RUNNABLE`). Whether dependencies that a feature does not touch count as accepted was not traced (G.2).
  - The briefing line names the allowed dependencies by id only; it does not carry their interfaces.

### C.8 The generated overview

Evidence: `architecture/map/overview.html`, written as a design target by `architectureDesignTargets()`; `docs/usage.md` (the overview commands).

- **Works.** It is derived, never an authority, and not part of an agent's reading order.
- **At scale.** **[measured]** 2,208,596 bytes for 5 modules. What drives the size was not traced (G.2). It is a recorded design target, so the drift question of C.5 applies to it as well.

## D. Recommendation

Every number in D is a **[judgement]**. Each is derived from the read page, from a measured unit cost or from a stated share, and D.3 says how a project replaces it by its own measurement.

### D.1 Files

| Kind | Recognised by | Report | Enforce |
| --- | --- | --- | --- |
| Hand-written source, library and entry point alike | source extension, not a test, not generated | over 32 KiB (half a read page): distribution, count and the 20 largest | over 64 KiB or over 2,000 lines (one read page). Today: over `lineBound` lines, default 1000 |
| Test | the check's `isTestFile` rule | over 64 KiB | never (incident in A.2) |
| Generated and vendored | built-in shapes and declared patterns | count and bytes excluded | never; they are kept out of size, ownership and import checks (S1) |
| Data, fixtures, configuration | other extensions under a module's `ownedPaths` | over 64 KiB, as a hint to read by range | never |
| Map concept file and map index | fixed paths | concept file over 8 KiB; index over 8 KiB | never |

Reasons.

- **Bytes instead of lines** because bytes follow what is read and cannot be lowered by joining lines. **64 KiB** is the largest round size that still fits one read page at the one measured ratio (65,536 bytes at 2.70 bytes per token is about 24,300 tokens, under 25,000). The margin is 3 per cent on one reading, so the figure needs the confirming test named in G.2 before it is enforced anywhere. **2,000 lines** is the default length of one read. **32 KiB** is half of that: a file, its test and one neighbour then fit in two pages.
- **No separate number for entry points**: no evidence separates them (A.1, claim 14). What matters for an entry point is the direction of dependencies, which is a module rule.
- **Until a project opts in, the enforced rule stays what it is today**, `lineBound` lines with the shipped default of 1000. At this repository's line density the two rules nearly coincide (D.4), so nothing is lost by reporting first. Whether and when the one-page ceiling becomes the enforced default is decision 1 in G.1.

### D.2 Modules

| Rule | Level | Number | Derivation |
| --- | --- | --- | --- |
| Every source file belongs to exactly one module | enforce (exists) | | |
| Cross-module dependencies are declared; no cycles | enforce (exists for relative JavaScript and TypeScript imports and at the cut); for other languages and package-name imports report first, from an edge list the project's own tool writes | | claims 4 and 5 |
| Imports from another module target its published interface | report first | | principle 7 |
| Entry cost of a module: index, concept file and interface views of its dependencies | report | 32 KiB (half a read page) | principle 5 |
| Concept file size | report | 8 KiB (about 125 list entries at 63 bytes) | a quarter of the entry cost |
| Allowed dependencies per module | report | more than 8 | at 2 KiB per interface view, 8 dependencies use half of the entry cost |
| Source files directly inside one directory | report | more than 250 | a listing at an assumed 60 bytes per path then stays near a quarter of a read page |
| Module size (files, lines, bytes) | report, no absolute budget | flagged when a module holds more than twice its even share and at least 15 per cent of the hand-written source | absent evidence for any absolute size (claim 12) |
| Modules per design | cap (exists) | 64 | `MAX_MODULES`; 20 to 40 is comfortable for the index |

The entry cost adds up like this: an index of up to 7 KiB (64 modules), a concept file of up to 8 KiB and eight interface views of 2 KiB are 31 KiB.

The 2,500-line module budget and the 500-line file budget are not kept as defaults; a project that configured `sizeBudgets` keeps exactly its behaviour (F, change 3).

### D.3 What stays configurable, and how to calibrate

- Per project: the enforced line bound (exists: `lineBound`), exclusions (exists: `excludedPaths`), exceptions (exist), and new: the report thresholds per kind, the source extensions a project adds, the patterns for generated files, the edge list for dependencies.
- Calibration from the project's own numbers, in this order. (1) Measure the distribution of hand-written source at adoption: the 50th, 90th, 95th and 99th percentile in lines and bytes. (2) A ceiling belongs at or above the 95th percentile and never above one read page; where the 95th percentile is already above one page, the project adopts with exceptions and a remediation list, not with a higher ceiling. (3) The report threshold belongs near the 90th percentile. (4) After each release, compare the dispatches that touched files over the report threshold with those that did not (tool uses, correction rounds, Critic findings) and move the numbers on that evidence. The dispatch records and review reports are where these figures would come from (whether they hold them in a comparable form was not checked); that comparison is the missing measurement named in A.1, claim 11.

### D.4 The Pipeline's own source against these numbers

**[measured]** Product code: 1,179 files, 374,616 lines, 23,036,398 bytes, 61.5 bytes per line. Percentiles in lines: 149 (50th), 329 (75th), 665 (90th), 1,040 (95th), 2,235 (99th), 16,029 (largest). In bytes: 9,312, 20,165, 39,494, 60,152, 152,694, 1,025,907.

| Bound | Files over it | Lines they hold | Share of the code |
| --- | --- | --- | --- |
| 32 KiB (recommended report) | 154 | 201,378 | 53.8 % |
| 64 KiB or 2,000 lines (recommended ceiling) | 55 | 127,891 | 34.1 % |
| 1000 lines (today's rule) | 63 | 138,221 | 36.9 % |
| 500 lines (today's advisory) | 181 | 218,996 | 58.5 % |
| 2,000 lines alone | 14 | 71,410 | 19.1 % |
| 96 KiB | 28 | 93,668 | 25.0 % |

- The recommended ceiling and today's rule name nearly the same files: 51 are over both, 12 only over 1000 lines, 4 only over 64 KiB. All 28 files over 96 KiB and all 14 files over 2,000 lines are over both. The remediation list therefore does not depend on decision 1; its top is identical.
- The four largest files are `plugins/pipeline-core/scripts/pipeline-state.mjs` (16,029 lines, 1,025,907 bytes, about 16 read pages), `plugins/pipeline-core/lib/onboarding-continuity.mjs` (13,238 lines), `plugins/pipeline-core/lib/project-onboarding-v3.mjs` (8,317) and `plugins/pipeline-core/lib/human-guard-override.mjs` (7,255).
- How many more files a bound forces, if every file over it were split down to it (bounds from the totals above): 1000 lines, 76 to 138 more files (6 to 12 per cent); 500 lines, 257 to 437 more (22 to 37 per cent); 300 lines, the ESLint default (320 files holding 272,751 lines are over it), 590 to 909 more (50 to 77 per cent); 2,000 lines, 22 to 35 more (2 to 3 per cent). A bound at the 95th percentile adds few files; a bound in the body of the distribution adds many. This is one repository with long lines, not a business system.
- Tests: 1,201 files, 446,545 lines; 72 files over 64 KiB (160,750 lines), reported only.
- Modules: `plugins/`, which the map gives to the one module `pipeline-core`, holds 348,543 of the 374,616 lines of product code, 93 per cent, and is flagged by the share rule; `plugins/pipeline-core/lib/` has 1,091 source files directly inside and `plugins/pipeline-core/scripts/` 644 (tests included), both over 250; the concept file of `pipeline-core` is 75,441 bytes against 8 KiB; 76 files under the top-level `scripts/` have no module.
- Importers, from the tracked script `scripts/arch-measure-size.mjs` at this commit: `plugins/pipeline-core/lib/worktree-lifecycle.mjs` 71, `plugins/pipeline-core/lib/project-authority.mjs` 70, `plugins/pipeline-core/lib/onboarding-continuity.mjs` 42, `plugins/pipeline-core/scripts/pipeline-state.mjs` 29; nine pairs of folders import each other.
- For the remediation this orders the work: the module cut and the dependency direction first (they decide what a dispatch can be given), the files over one read page second, by size and number of importers.

## E. CRM-scale worked example

Nothing here is measured on a CRM. It is arithmetic: unit costs measured in this repository times stated assumptions.

**Assumptions.** 1,000,000 lines of hand-written source without tests, several teams, 32 modules. A1: 40 bytes per line (this repository measures 61.5; conventional formatting is shorter; from memory, unverified). A2: 200 lines per file on average (this repository: mean 318, median 149). That gives 5,000 files and 40 MB; the average module has 31,250 lines, 156 files and 1.25 MB, about 19 read pages. At A1 the ceiling of 64 KiB is 1,638 lines and the report threshold 819 lines.

**The cut (32 modules, four layers).**

- Base, 2: `shared-kernel` (types, money, time, identifiers) and `platform` (persistence, messaging, configuration). No dependencies.
- Core, 4: `identity-access`, `accounts`, `contacts`, `audit`. They depend on base only.
- Domain, 20: `leads`, `opportunities`, `quotes`, `pricing`, `orders`, `invoices`, `payments`, `cases`, `knowledge`, `campaigns`, `segments`, `email`, `activities`, `calendar`, `documents`, `workflows`, `territories`, `forecasting`, `reporting`, `notifications`. Each depends on base, on core and on at most a few other domain modules.
- Edge, 6: `public-api`, `web-shell`, `mobile-api`, `importers`, `connectors`, `admin-console`. They depend inward; nothing depends on them.

Each module is one bounded context with one owning team; a team owns several modules. Sizes will be uneven, perhaps 8,000 lines for `calendar` and 90,000 for `opportunities`; the share rule of D.2 flags a module only above 15 per cent of the system (150,000 lines here).

**The graph.** Layered and acyclic. With the fan-out threshold of 8, `orders` may declare `shared-kernel`, `platform`, `accounts`, `contacts`, `quotes`, `pricing` and `documents`. An edge module such as `public-api` legitimately exceeds 8; it is reported and its declaration says why.

**The map the agent reads.** The index: about 192 bytes of header plus 32 lines of 107 bytes, 3,616 bytes, about 1,340 tokens. A concept file in generated form with 45 list entries (12 contracts, 15 checks, 6 owned paths, 5 dependencies and the rest): about 3,135 bytes, about 1,160 tokens. If each feature adds one contract and two checks to three modules, a module gains about 11 entries a year at 40 features a year, 0.7 KB; the 8 KiB report threshold is years away. The 75 KB file of C.5 comes from one module absorbing everything.

**The context of one dispatch.** Feature-a changes the module `quotes`, which may depend on 5 modules.

| Part | Bytes | Basis |
| --- | --- | --- |
| Role prompt | 10,459 | `plugins/pipeline-core/agents/goldfish-implementor.md`, measured |
| Obligations file | 15,658 | `templates/prompts/agent-obligations.md`, measured |
| Briefing | 20,000 | assumption, not measured |
| Project entry file | 1,434 | `AGENTS.md` of this repository, measured |
| Map index | 3,616 | arithmetic above |
| Concept file of `quotes` | 3,135 | arithmetic above |
| Concept files of the 5 dependencies | 15,675 | today the only way to learn their interfaces |
| 4 source files to change | 80,660 | 4 times the 75th percentile of this repository (20,165) |
| 2 test files | 46,406 | 2 times the 75th percentile of its tests (23,203) |
| Total | 197,043 | about 73,000 tokens |

The product's own first context checkpoint for the Claude runner is about 180,000 tokens (`guardrails/token-budget.md`, "plan the cut"); this dispatch uses about 41 per cent of it before it runs a test. Not counted: the compiled decisions file of the reading order (51,569 bytes in this repository, C.5) and a project's own instruction file; both come on top. The map is 11 per cent of the total (22,426 bytes); the source and test files are 64 per cent. If the four source files sat at the ceiling of 64 KiB, the total would be 378,527 bytes, about 140,000 tokens and 78 per cent of the checkpoint; at the report threshold of 32 KiB it would be 247,455 bytes, about 92,000 tokens. So the file bound, not the module size, decides the context of a dispatch, and one read page is a ceiling, not a comfortable size. With interface views of 2 KiB instead of whole concept files the map part falls to about 17 KB.

If the dispatch declares no paths, its scope is the whole module: 156 exact paths of an assumed 55 bytes each, 8.6 KB, printed in at least five briefing fields, about 43 KB. A dispatch in a module of this size should declare its paths.

**A feature that crosses modules.** Feature-b: a customer-specific discount shown on quote, order and invoice and exposed by the API. Declared dependencies: `quotes` on `pricing`; `orders` on `quotes` and `pricing`; `invoices` on `orders` and `pricing`; `public-api` on all four. The cut gives five dispatches in dependency order: `pricing` (the new contract and its implementation), `quotes`, `orders`, `invoices`, `public-api`, then the integration check. Because the declared chain is a chain, they run one after another; parallel work exists only between modules at the same depth, for instance `cases` and `campaigns` in another feature. Each dispatch writes one module and reads only the interface of `pricing`.

**What the boundary check would report.** For a system written in a language other than JavaScript or TypeScript: ownership and the line rule for every file with a listed extension, and no dependency finding at all, because none is seen (C.4). On adoption of an existing system `--write-policy` would write one exception per finding, about 270 for the line rule alone at this repository's share. `runCli()` prints one line per finding and `runConsumerVerifyCheck()` prints the whole result and one line per finding into the Verify log.

**Keeping it readable.** A summary first: findings by module and rule, the 20 largest, what is new since the last accepted state; the full list only with `--json`. Dependencies from an edge list the project's build tool writes (F, change 6), so that the rule that matters most is seen at all. The policy keeps its format; a grouped reading of it is a report, not a second file.

## F. Product changes and compatibility

**Three constraints found in the code decide what "additive" can mean.**

- **The formats are closed.** `readBoundaryPolicy()` refuses an unknown policy key and an unknown exception key (`POLICY_KEYS`, `EXCEPTION_KEYS`, status `policy-invalid`, exit 1). The concept-file schema has `additionalProperties: false`. `parseArchitectureDesign()` admits only `maxFileLines` and `maxModuleLines` in `sizeBudgets` and a fixed key set in the design block. A new field in an existing file is therefore refused by an older plugin, and a refused policy or map blocks.
- **Every `.md` file directly inside `architecture/map` is read as a concept file** (`loadMapBundle()`); a new Markdown file there breaks the map for every plugin version. Subdirectories and other extensions are not read.
- **Some bytes are derived and recorded.** `architectureDesignTargets()` produces the index, the concept files, the overview, the fitness model and the baseline of a design, and `baselineBoundaryPolicy()` produces the first policy with the literal `lineBound: 1000`; a recorded target must keep its recorded bytes. What exactly binds the policy bytes was not traced (G.2), so both derivations are treated as frozen: no change below alters what they emit.

What remains additive: a new optional file that older versions do not read, a new report-only class beside `size-budget`, new fields in a tool's output, and the existing keys (`lineBound`, `excludedPaths`, `exceptions`).

**Rule for new configuration.** A new optional file may only add reports or tighten a check relative to the built-in baseline. Anything that relaxes an enforced rule stays in the existing, gate-protected policy. No change proposes an automatic acceptance of an exception, an automatic raise of a ratchet, or a change to any signature, approval or review step. A project that depends on a tightening in an optional file may want that file protected like the policy; that would be a guard change and is not designed here.

No existing schema, policy, concept file or design block changes, and the map format stays as it is. Two new schema files describe the two optional files of changes 5 and 6.

| # | Change | Where | Bytes a repository already has | Older plugin on a repository that uses it | Design approved before, materialised after |
| --- | --- | --- | --- | --- | --- |
| 1 | Report bytes beside lines for every file and module; print percentiles | `observe()` and `measureArchitecture()` in `plugins/pipeline-core/scripts/architecture-boundary-check.mjs` | none | not involved | not involved |
| 2 | New report-only class `context-cost` with the kinds and thresholds of D.1, on the check's own population | `measureArchitecture()`; listed in `verdict.reportOnlyOpen` | none | not involved; older versions do not print it | not involved |
| 3 | The default numbers 500 and 2,500 no longer open the `size-budget` class; it reports only where a project configured `sizeBudgets` | `evaluateSizeBudgets()` callers | none; new fitness evidence carries an empty advisory where none was configured, no status changes | unchanged behaviour on older versions | not involved |
| 4 | Module report: size and share, fan-out, files per directory, concept-file size, entry cost | `measureArchitecture()` | none | not involved | not involved |
| 5 | Optional file `architecture/check-profile.json`: extra source extensions, report thresholds, patterns that mark generated files for the reports | new reader beside `readBoundaryPolicy()`; a new schema file | none; the file is new and optional | ignores the file and checks its built-in extension list as today | not involved; the file is not a design target |
| 6 | Optional file `architecture/dependency-edges.json`, written by the project's own tool: module-to-module edges with one file as evidence; reported against `allowedDependencies`, enforced only when the project turns that on | new reader; `BOUNDARY_COVERAGE` names it | none | ignores the file; sees what it sees today | not involved |
| 7 | Report imports that target a file outside the target module's `publicContracts` | `observe()` | none | not involved | not involved |
| 8 | The briefing prints, for each allowed dependency, its responsibility and first contracts (an interface view computed at dispatch time, no file) | `architectureContextLines()` in `plugins/pipeline-core/scripts/dispatch-briefing.mjs` | none; only new briefings differ | builds briefings as today | not involved |
| 9 | Summary-first text output for people; `--json` and the JSON line that `runConsumerVerifyCheck()` prints stay exactly as they are | the text branch of `runCli()` and the per-finding lines of `runConsumerVerifyCheck()` | none | not involved | not involved |
| 10 | Guidance: the cut rule and the size facts in the design course, the PRD template and the skeleton comment; "the project's line bound (default 1000)" in the happy path; a short section on bounds in the user documentation | `plugins/pipeline-core/skills/pipeline-start/references/design-course.md`, `templates/prd.md`, `plugins/pipeline-core/lib/design-authoring.mjs`, `plugins/pipeline-core/skills/pipeline-start/references/happy-path.md`, `docs/usage.md` | none; a draft written from the old skeleton stays valid because the parser is unchanged | not involved | unchanged: the design block and its derivations are not touched |
| 11 | Suffix patterns in `excludedPaths`, so that generated files spread through a tree are excluded by one entry | a matcher of its own for `excludedPaths`; `pathMatchesPattern()` also decides ownership and stays as it is | none, until a project adds such a pattern, which is a policy edit as today | reads the pattern as an exact path that matches nothing and keeps reporting those files: stricter than the newer version, never looser. Repair: keep the per-file entries until every machine is updated | not involved |
| 12 | Only if the PO decides to enforce the one-page ceiling (G.1, decision 1): the byte ceiling for hand-written source | needs a place in the protected policy; the closed v1 format cannot carry it | a new policy version would be refused by an older plugin | **breaks without a version step**: to be designed only after that decision, with a stated minimum plugin version and a migration the agent runs and the PO approves | the literal in `baselineBoundaryPolicy()` stays; a different default needs a new design version |

**What a user repository sees.**

- **A repository that is green today and changes nothing** stays green after an update: changes 1 to 11 add reports, output and options, relax nothing and tighten nothing by default. Its policy with `lineBound` (written explicitly by both `--write-policy` and `baselineBoundaryPolicy()`) keeps deciding what blocks.
- **A repository on an older plugin** sees no new report and no new refusal. If a teammate on a newer version adds `check-profile.json` or `dependency-edges.json`, the older plugin ignores them and stays exactly as strict as today. Two machines on two versions can then show different reports. They show a different blocking verdict only where the project itself used a new option: extra source extensions (change 5) or enforced edges (change 6), where the older plugin is looser, and a suffix pattern (change 11), where it is stricter. The repair is the same each time: update the plugin, or do without the option until every machine is updated.
- **New refusals.** The only one a project can switch on is an enforced edge of change 6. Its repairs are those of `forbidden-dependency` today: fix the import, declare the dependency in the design, or accept it in the policy with a reason.
- **New status problems.** None of the new files is a design target and none is bound by a digest, so none can become stale evidence. An interface view is computed, not stored. The one file whose absence or damage could refuse a run is a malformed optional file; the reader must then report it, name the line, fall back to the built-in baseline and not block.
- **A changed published default** appears only in change 3 (two advisory numbers stop reporting) and, if decided, in change 12. `DEFAULT_LINE_BOUND` is not changed by anything here.

Agent instructions change in three places: the briefing (change 8), the design course and the PRD template (change 10). This repository pins some of these texts in tests and ships copies of them; which tests and copies follow was not traced (G.2). A change to the readiness reviewer's prompt goes through that agent definition's own pinning route and is not part of this list.

## G. Decisions and unverified items

### G.1 Decisions only the PO can take

1. **What the blocking file rule means.** (a) Keep 1000 lines as it is. (b) One read page: 64 KiB or 2,000 lines, report-first, enforced later through change 12. (c) No blocking at file level. *Recommendation: (b) in two steps.* Now: report bytes (changes 1 and 2), keep `lineBound` 1000 as the shipped and enforced default, and use the one-page definition as the planning target for the Pipeline's own source (55 files instead of 63; the top of the list is the same). After one release of reported data: decide change 12. (c) is not recommended: claim 3 supports a backstop.
2. **Retire the default numbers 500 and 2,500** from the readback (change 3). *Recommendation: yes.* They were a proposed starting point that was never measured, they report on another population than the check, and the module number contradicts the product's own cap of 64 modules above 160,000 lines.
3. **Module size.** No absolute budget; report size and share and flag the outlier. *Recommendation: yes.*
4. **The module cap of 64.** Keep it and state it in the design guidance, or design a second level for larger systems. *Recommendation: keep; decide a second level only when a real project needs more than 64. Check before that whether the cap is applied before the signature (G.2).*
5. **Dependencies for other languages and package-name imports** (change 6). *Recommendation: yes, report-first.* It is the best-supported instrument and the narrowest in the product; without it the documentation should say plainly that the dependency rule covers relative JavaScript and TypeScript imports and HTML script tags.
6. **Ratchets.** 34 of 49 accepted sizes were outgrown within a month. Options: keep the rule and enforce it through the remediation plan; or change how an adoption records sizes. *Recommendation: keep the rule strict, no headroom and no automatic raise; treat every outgrown ratchet as an entry of the remediation list, and let the report say which ones.*
7. **Order of the Pipeline's own remediation.** *Recommendation: the module cut and the dependency direction first, the files over one read page second, ordered by size and number of importers; the numbers of D.4 are the baseline.*
8. **Existing large systems.** The module design is greenfield-only and a follow-up design repeats every module. *Recommendation: do not present the product as verified for an existing system of CRM size until the adoption route has been exercised on one; name it as open in the release notes.*

### G.2 What could not be verified

- No external source was opened; all evidence is the digest as written. Search-only items (digest §2) support nothing here.
- No measurement of agents against file size exists, in the digest or in this repository. D.3 names the comparison that would produce one.
- The bytes-to-tokens ratio rests on one reading (digest §4). The read page (2,000 lines, 25,000 tokens) is the Claude runner's; other runners were not measured. The context checkpoint of 180,000 tokens is the product's own projection for that runner.
- Section E is arithmetic. No CRM-size project was measured; assumptions A1 and A2 and the briefing size of 20,000 bytes are assumptions.
- What binds the bytes of `baselineBoundaryPolicy()` and of the design targets in a seal or receipt, and therefore what an edited policy, concept file or regenerated overview does to a later design step.
- What the gate on policy edits (named GS-16 and ADR-0096 in the check's header) requires; a search of `guardrails/` and `docs/adr/README.md` for that rule id found no line.
- Whether a design-time step applies the cap of 64 modules before the signature; only three files were searched.
- How `defaultIntegratedSliceIds()` treats dependency modules that a feature does not touch; whether `MAX_ALLOWED_PATHS` refuses a long expanded scope.
- Whether a module can be subdivided by a new module with a longer path prefix; the functions read do not refuse it, the route was not run.
- What makes the overview 2,208,596 bytes, and how it grows.
- Whether an agent reads `project/architecture-decisions.compiled.json` whole.
- Whether any consumer validates the check's JSON output against a closed schema, which changes 1, 2 and 4 would have to respect; whether a briefing built by one plugin version is validated by another during an update.
- `plugins/pipeline-core/scripts/architecture-adoption.mjs` was read only to the middle of `generateAdoptionProposal()`; `isMisleadingTinyModuleOptimization()` only in its first lines.
- The confirming test for the 64 KiB figure was not run: one read without a line range of a source file just under it, for example `plugins/pipeline-core/lib/architecture-design.mjs` (63,046 bytes, 858 lines), must return the whole file, on each runner. In this dispatch the largest file read whole in one call was `plugins/pipeline-core/scripts/architecture-boundary-check.mjs` (33,589 bytes).
- Whether an accepted ADR fixes any of the numbers: a case-insensitive search of `docs/adr/README.md` for "modul", "fitness", "boundary check", "size budget" and "line bound" found no line; the only record found is the draft named in C.2.
- Differences from earlier counts. The backlog item gives 1,160 files, 374,000 lines, 64 files over 1000 lines, 125 findings and 38 `lib` files that import `scripts`, on a clone of candidate 32. Here the check's population gives 1,179 files, 374,616 lines and 63 product files over 1000 lines (64 in the whole tracked tree). The tracked script `scripts/arch-measure-size.mjs` reads `.mjs` files only and counts one line more per file than the check's `lineCount()`: 1,162 files, 374,560 lines, 64 files over 1000 lines holding 139,285; its surplus of 1,064 lines over the check's 138,221 matches one file that has exactly 1000 lines by the check's count (1,001 by the script's) plus one line for each of the other 63. The check reports 127 findings, two more than the item; the two measurement scripts are among the 76 unowned files. The 61 against 38 `lib` files is not explained; the item states no counting rule. The digest gives 130 public contracts for `pipeline-core`; the map holds 132. `scripts/arch-measure-summary.mjs` prints `undefined` for the files and lines of every module at this commit.
- Whether a feature that changes no module must restate the design block in its PRD; which pinned tests and shipped copies follow a change to the design course, the PRD template or the skeleton.
- Path lengths (60 and 55 bytes per path in D.2 and E) are assumptions, not counts.
- The CLI form `architecture-boundary-check.mjs --root . --json` and the functions it calls were both run and gave the same status and counts (findings; 2,383 source files, 127 findings, 28 accepted, 117 exceptions); the other figures in this document come from the functions.
