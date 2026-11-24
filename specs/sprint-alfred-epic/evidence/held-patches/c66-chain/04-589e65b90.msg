test(po-approval): C66 read the authorize-critical disclosure from stdout in the round-trip suite

- runPrintedArgv (critical-action-signature-round-trip.test.mjs) hands each
  stdout chunk written during the call to the case's readConfirmation, since
  the passphrase-protected fixture key now gets a printed disclosure and no
  typed-word prompt (C66-SIGNONCE); the verb leg also pins that no typed word
  is asked for.

AI-Assisted: true
Dispatch: stage-0 (elephant)
