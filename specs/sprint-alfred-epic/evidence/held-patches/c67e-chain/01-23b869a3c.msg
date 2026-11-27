fix(security): the osv-scanner adapter bounds its scan output buffer at 64 MiB, so a large JSON report no longer dies with ENOBUFS (consumer report 2026-11-27)

AI-Assisted: true
Dispatch: stage-0 (elephant)
