# w559 — final design and independent control of the seam for the state-authority write and push-challenge block of `scripts/pipeline-state.mjs` (candidate 33) — DESIGN ONLY, NO CODE

There is no patch for this slice. The design document is a new file written directly into the repository; the host commits it. The file beside this one, `w559-trust-anchor-seam-design-final.check.test.mjs`, reads that document and checks its shape. The design concerns kernel code (the trust anchor of the State write) that no Critic has read; nothing delivered here changes that code.

## What it changes

- Adds `specs/sprint-alfred-epic/plans/c33/trust-anchor-seam-design.md` and nothing else in the product tree. Seven numbered sections and one appendix:
  1. the inventory of the block, derived from the facade and its five importing `lib/` files: the members each importer takes with its use sites, every module-level piece of owner state (thirteen cells) with its writers and readers, the frame object and its fields, every function and constant with its callers, what the block calls in the rest of the facade, and every list, binding and pin that names the facade;
  2. the trust properties of today's code as invariants T1 to T22, each with its enforcing lines;
  3. the seam: why module privacy cannot be carried across the layer cut, six designs compared, one chosen (a leaf owner slot with a call-site-checked, set-once claim; one owner core that holds all owner state; an owner port opened with the claimed key; the dispatcher and the frames unchanged), the six mandatory negative tests N1 to N6 with attempt and assertion, the answer for the human-guard override identity and the participant binding, and the behaviour of a process that never loads the facade;
  4. the fate of each invariant: fifteen preserved, seven deliberately changed, each change with its rationale and its compensating control;
  5. the ordered slice list: slice 0 to slice 8 with members, files, companion edits, dependencies, the R1 entries each frees, estimated lines, the recommended builder, and seven control slices with the invariants and questions each one checks;
  6. the draft text of ADR-0108 (State-authority write seam between facade and cores);
  7. risks and what no test in the repository can show, including what was not verified.
  - Appendix A: seventeen claims of the first draft (dispatch C33-TA-DESIGN) found wrong, unprovable, unsafe or inconsistent, each with the line that shows it.
- Adds the check file. It asserts that the document exists, carries the seven headings in order, names every piece of owner state, answers every numbered invariant, compares at least three designs and chooses one, specifies N1 to N6 with an attempt and an assertion, holds slice 0 and at least four further slices each with a builder and a described control slice, contains the ADR draft and the appendix of draft defects, and carries no machine path. It runs no product code.

## Why

The interim layering list `LIB_INVERSION_OFFENDERS` must reach zero (PO decision of 2026-11-20, option A). Four of its five files import the facade for a block that is not a movable unit: it calls back into facade functions that stay, facade code assigns its invocation cell and writes its records, and one `lib/` file starts the facade's `run`. A first design draft chose a set-once registrar whose first caller wins. That design cannot pass the first mandatory negative test (in a process that never loads the facade any importer can register), it calls into an import cycle while modules are still loading, and it hands out a cell installer for three slices. This document replaces it with a design that passes the six tests at every slice and says exactly which properties change.

## Not changed / not proven

- No code, test, map, gate, guard, policy, kernel list or baseline is changed. The clone used for reading was not edited.
- Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged. The text of AC-108 does not describe a design document, so the check cases are derived from the dispatch's stated content of the document, not from the criterion's wording.
- Measured: two runtime facts with a throwaway probe on one Node version on Linux (an eager call into a module that is mid-evaluation in an import cycle fails, a call into a module without imports does not; a call-site check of the claimant refuses another module, a missing frame and a second facade instance). Not measured: native Windows, a custom module loader, source-map mode, coverage instrumentation.
- Not verified, and named in section 7 of the document: which hooks and scripts reach an executing route without loading the facade after the last repoint; which suites pin facade text; the origin of four helper names; the catalogue rebind was read, not run; sizes are estimates.
- A defect of today's code was confirmed by reading and not repaired: `statePushValidateInput` (facade line 14665) calls `gitCandidate(...)`, and the facade has no binding of that name in module scope. Slice 5 of the design repairs it first, in its own commit.
- Seven invariants change deliberately. Whether the call-site check is an acceptable replacement for module privacy is a PO decision that this document prepares and cannot take.
- The check file is a new test file and is not registered in the Verify suite list; it is run by its own command.
- Not read by any independent reviewer; review and PO acceptance are pending.
