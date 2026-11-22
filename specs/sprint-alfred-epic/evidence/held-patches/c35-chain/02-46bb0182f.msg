feat(architecture,setup): achieve 0/0 boundary exceptions and 10/10 fitness-model parity (D35-2)

- Move setup projection/manifest validators into harness/scripts/setup-support-part-2.mjs behind setup.mjs re-exports (ADR-0107 Decision 2) and point harness projection/adapter checks to their intra-harness support modules so no non-test file in harness imports root setup.mjs.
- Assign install-agy.mjs, setup.mjs and setup.test.mjs to repo-tools, add governance as the 10th module in architecture/fitness-model.json (10 / 10 parity), and clear exceptions in architecture/boundary-policy.json (0 / 0 exceptions).
- Record ADR-0108..0116 references and Candidate-34 facade/part conventions in architecture/map/*.md, recompile project/architecture-decisions.compiled.json (143 decisions), and regenerate architecture/map/overview.html.

AI-Assisted: true
Dispatch: stage-0 (elephant)
