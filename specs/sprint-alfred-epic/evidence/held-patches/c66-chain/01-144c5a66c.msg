fix(po-approval): C66 one human act at the push gate, no typed approve before a passphrase

- Add confirmBeforeSigning (po-human-approval-part-3.mjs): when the key about
  to sign is passphrase-protected, print the full disclosure and leave the
  human act to OpenSSL's passphrase prompt; a key without a passphrase keeps
  the typed token. signIntentIntoProof already refuses a passphrase key
  without an attended terminal, so a passphrase never arrives unattended.
- Route authorize-critical (push/release/critical kinds), approve,
  approve-critical (and approve-fork-disposition through it) and the signed
  rotate-trust-anchor through it; sign-intent keeps its pinned inline
  NVA-SIGNONCE-1 branch, which applies the identical rule (commit 02). The
  lost-key recovery, which signs nothing, keeps the typed token.
- Restate the po-human-approval.test.mjs cases that read the disclosure
  through readConfirmation onto the existing disclosureChannel adapter
  (QG-04); the two "literal word approve" cases become C66-SIGNONCE pins
  (no typed word, disclosure before OpenSSL, no proof without a passphrase).
- Update docs/po-human-approval.md, docs/push-release-flow.md and the
  pipeline-start push-approval reference.

AI-Assisted: true
Dispatch: stage-0 (elephant)
