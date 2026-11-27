# An OS-level boundary for agent scripts under `stakes: critical`

> Agent-Pipeline · Sprint Alfred · as of 2026-11-27

**Status:** draft. The PO decided on 2026-11-27 to draft it in C68 and build it in C69. Numbered at
acceptance per ADR-0069 D2.

## Context

The tool hooks refuse `node -e`, redirects and credential reads, but a written `scratch/*.mjs`
followed by `node scratch/<file>.mjs` runs with the user's full rights. That route can read outside
the repository and write product files (greenfield reports of 2026-11-27, rows R1, R8 and A6).
`happy-path.md` already says the observation boundary is tool-level only. C68 closes the write side
at commit time: the commit hook checks a stage-0 diff. The read side, and any write that never gets
committed, stay open.

## Decision (proposed)

1. For `stakes: critical`, every agent-started Node process runs under the Node permission model:
   - reads are allowed in the repository and the plugin root (`--allow-fs-read=<repo>`);
   - writes are allowed only in `scratch/` (`--allow-fs-write=<repo>/scratch`);
   - child processes are allowed only where a Pipeline script needs them.
2. A runner or host that cannot enforce that boundary reports `os-boundary-unavailable`. A
   critical-stakes run then shows the gap in its acceptance request; it never claims the boundary
   held.
3. Below `stakes: critical` nothing changes. The boundary stays tool-level and documented as such.

## Open for C69

- How each runner launches agent shell commands, and where the flag can be injected (wrapper,
  `NODE_OPTIONS` or a shim).
- Which Pipeline scripts need wider read rights (transcripts, `$HOME` signer configuration).
- Windows parity.
