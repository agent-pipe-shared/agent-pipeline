test: C76 CI-A3 the passive-read fixtures live outside LOCALAPPDATA on Windows

A test-only helper, lib/win32-fixture-base-test-support.mjs, relocates the
fixture base on win32 outside %LOCALAPPDATA%. It compares the canonical,
native-realpath spellings, so the 8.3 temp name no longer defeats the check,
and it uses the sibling of the checkout, never the repository scratch folder.
The helper is a no-op off win32. passive-read-policy.test.mjs and the
guard-lifecycle-ready relocation helper use it, and the hard-coded /var/tmp
fixture is kept off win32 only. The product read policy is unchanged; the PO
tile keeps %TEMP% refused (CI-G3, CI-G5).

AI-Assisted: true
Dispatch: C76-CI-A3-THE-PASSIVE-READ-FIXTURES-LIVE-OUTSIDE-LOCALAPPDATA-ON-WINDOWS (goldfish)
