test: C76 CI-A1 test fixtures take the physical long-spelled temp root on macOS and Windows

Fixture roots in seven suites are now `realpathSync.native` of a temp dir
made under the native realpath of `tmpdir()`, so macOS `/var` ->
`/private/var` and the Windows 8.3 `RUNNER~1` spelling no longer trip the
physical-path checks (CI-G1, CI-G2). One POSIX literal expectation is now
built with `join` (CI-G5). No product change.

AI-Assisted: true
Dispatch: C76-CI-A1-TEST-FIXTURES-TAKE-THE-PHYSICAL-LONG-SPELLED-TEMP-ROOT-ON-MACOS-AND-WINDOWS (goldfish)
