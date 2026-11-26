fix(dispatch): C66 reader-review preparation binds the source checker and refuses an unknown candidate

- A source checkout that also tracks archived copies of
  check-doc-reader-binding.mjs (evidence snapshots) found several matches and
  silently fell back to the consumer plan without a docset snapshot. The
  canonical harness/scripts path now wins; any other ambiguity stops with
  PREP-READER-CHECKER-AMBIGUOUS and names --checker as the repair.
- A 40-hex --candidate that is not a commit of --root was accepted into the
  plan; it now stops with PREP-ARGUMENT before any other step.
- prepare-dispatch.test.mjs: C66-READER-PREP pins both; the C37 delta case
  answers the new commit probe.

AI-Assisted: true
Dispatch: stage-0 (elephant)
