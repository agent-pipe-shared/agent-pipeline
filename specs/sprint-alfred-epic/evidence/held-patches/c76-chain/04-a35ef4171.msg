fix(windows): C76 CI-C a Windows private-state refusal names its reason and the macOS signing test passes the passphrase first

- PB-WINDOWS-ASSURANCE, the git-hook runtime ACL failure and GS-WRITE-READBACK
  now carry the Windows assessment status and a bounded, path-redacted
  reason, so the next CI run shows why the private-state check refused
  (CI-G9). Two optional assessment seams were added for the tests.
- The openssl key lever in po-human-approval.test.mjs puts -passin right
  after the subcommand, and the workflow prints `openssl version` before
  that step (CI-G10).

AI-Assisted: true
Dispatch: C76-CI-C-A-WINDOWS-PRIVATE-STATE-REFUSAL-NAMES-ITS-REASON-AND-THE-MACOS-SIGNING-TEST-PASSES-THE-PASSPHRASE-FIRST (goldfish)
