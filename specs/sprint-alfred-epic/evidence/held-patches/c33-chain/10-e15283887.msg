feat(architecture): the boundary check reports bytes, a size distribution, a context-cost class and a module report beside the line bound

The check now measures UTF-8 bytes next to lines, adds the size distribution (percentiles) of the hand-written source, lists files and map files that are costly to read in one new report-only class `context-cost`, adds a per-module report with the outlier share, and prints a summary first (counts, rule tally, first findings, pointer to the full list). Everything is additive: the line bound, the enforced rules, the exit code, the policy format and the concept-file schema are unchanged, and no stored verdict, close or push-currency check reads the new class.

AI-Assisted: true
Dispatch: C33-AFA (goldfish)
