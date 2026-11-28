test(hooks): the commit-msg hook install suite removes the temporary repositories it creates

C69-I8. Every freshRepo directory and the shim-path fixture are recorded and
removed in one after() hook (PIPELINE_KEEP_TEST_HOMES=1 keeps them). One run
left about 35 directories, about 1 GB, in the OS temp folder; on 2026-11-28
they had filled a 16 GB tmpfs. No case or assertion changes.

AI-Assisted: true
Dispatch: C69-I8-COMMIT-MSG-HOOK-SUITE-REMOVES-ITS-FIXTURES (goldfish)
