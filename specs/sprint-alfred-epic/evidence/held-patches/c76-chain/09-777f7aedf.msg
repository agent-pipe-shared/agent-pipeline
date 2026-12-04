fix(verify): C76 FV-C the Verify-suite history walk accepts the recorded C75 squash and the Critic preimage is re-pinned

- The squash 80cc5ca34 carries one in-place change to the suite registry:
  a clause inserted into the verdict-receipt-tests invariant. It is now
  recorded as one invariantRewrites entry bound to the commit, its parent
  and both registry digests. The history check passes (137 commits), and a
  new case pins the entry.
- The Critic protected preimage re-pins skills/critic-review/SKILL.md. Its
  only change in C75 is the `--confirm-full-round` hint; no other digest
  changed.

Both files are protected, so the PO applies them.

AI-Assisted: true
Dispatch: C76-FV-C-THE-VERIFY-SUITE-HISTORY-WALK-ACCEPTS-THE-RECORDED-C75-SQUASH-AND-THE-CRITIC-PREIMAGE-IS-REPINNED (goldfish)
