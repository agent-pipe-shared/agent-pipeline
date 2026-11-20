docs(policy): parallelism follows the Operating Model, with no fixed agent ceiling and no opt-in wording

MP-11 no longer sets a default of three to five parallel agents and tooling-policy T6 no longer calls parallel execution opt-in. Both now say that independent packages run in parallel by default, that serial work needs a stated reason, and that the wave size follows disjoint write scopes, integration capacity and budget. The German reference of the model policy changes with its English text, and ADR-0102 records the alignment.

AI-Assisted: true
Dispatch: stage-0 (elephant)
