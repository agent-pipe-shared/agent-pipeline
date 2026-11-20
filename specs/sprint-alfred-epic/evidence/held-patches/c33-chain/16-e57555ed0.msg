feat(architecture): two optional files feed the boundary check reports only: a check profile and a dependency edge list

An optional architecture/check-profile.json overrides the report thresholds and marks generated files for the two size reports; an optional architecture/dependency-edges.json, written by the project's own tool, lists module edges that the check reports when they are not in the importing module's allowed dependencies. Nothing blocks: neither file enters the enforced source population, a malformed, oversized or unknown file is named and ignored, a missing file changes nothing, and an older plugin simply prints no such report.

AI-Assisted: true
Dispatch: C33-AFF (goldfish)
