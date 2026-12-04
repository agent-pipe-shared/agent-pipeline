feat(audit): C75 AD the bundle shows test-first per dispatch and the run manifest is rebuilt after the push

Claude Windows greenfield 070_15 report V3 and PO tile A8. The audit bundle
README gains a Test-first table: one row per dispatch with RED yes/no, the
RED digest from the projection, and for no the recorded no-RED reason or
`no RED and no reason recorded` (also an open item on the build receipt).
After a confirmed publication record, publication-readback rebuilds the run
audit manifest as a new revision with the publication fact, push proof and
final receipts, exports it to the independent store and reads every
revision back; the revisions live in the private git directory and the
store, never in the working tree, and a failed export is a named open item
that never undoes the push. Old bundles still verify.

Cases C75 AD1-AD8.

AI-Assisted: true
Dispatch: stage-0 (elephant)
