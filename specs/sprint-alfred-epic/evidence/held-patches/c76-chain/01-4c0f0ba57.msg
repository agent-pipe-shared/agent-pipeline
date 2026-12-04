fix(onboarding): C76 CI-B the initial-answers journal accepts its own marker on Windows

On win32 the marker check skips the POSIX 0o077 mode test and requires the
existing Windows private-state assessment to be secure. The byte comparison
skips mode equality on win32 only. POSIX enforcement and the file-type,
symlink, link-count and size checks are unchanged. Found by the all-steps
cross-platform-smoke run (CI-G6).

AI-Assisted: true
Dispatch: C76-CI-B-THE-INITIAL-ANSWERS-JOURNAL-ACCEPTS-ITS-OWN-MARKER-ON-WINDOWS (goldfish)
