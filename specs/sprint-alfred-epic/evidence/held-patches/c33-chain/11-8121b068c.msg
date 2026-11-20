feat(architecture): the boundary check reports imports that reach a file outside the public contracts of an allowed dependency

For each importing module the check now counts the relative imports of an allowed dependency whose target is not one of the target module's public contract files, and lists the first few. It is a report only: no rule, exit code, policy format or concept-file schema changes, the report is not part of the stored verdict, a module without usable contract entries is not reported, and an unresolved target is skipped.

AI-Assisted: true
Dispatch: C33-AFB (goldfish)
