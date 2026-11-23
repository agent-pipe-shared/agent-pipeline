---
schema: pipeline.backlog-item.v1
id: pipeline.guard-override-request-digest-drifts-after-arming
type: defect
owner: pipeline
status: closed
created: 2026-10-03
source: "Claude/Windows greenfield analysis 2026-10-03 (Claude test repo docs/pipeline-analyse-greenfield.md, finding V-3, T:1151/T:1168/T:1171)."
sprint: alfred
done_when: manual
closed_at: 2026-11-23
closure_repository: self
closure_commit: 8f10fb9025e13d35a426f801d9de1fb5e5d0a561
closure_evidence: plugins/pipeline-core/lib/pins/guard-override-request-digest-drifts-after-arming.test.mjs
---

# A signed guard override is burnt because the request digest changes after arming

## Description

The signed human-guard override reached `armed` (T:1168). The byte-identical
retried command was then refused with a **new** request digest (`4374f3…` →
`97b765…`, T:1171), so the PO's signature was consumed without effect. The
digest appears to include volatile state, for example the untracked `project/`
files or the override store itself, which the arming step changes.

**Live reproduction, Agent-Pipeline Claude/Windows session 2026-10-03:** a
signed and armed override for a byte-identical Bash `command` was not consumed.
The retried call carried a different Claude tool `description` text,
`toolInputSha256` is computed over the whole `tool_input` including that
cosmetic field (`7b6920c9…` vs `0486dd4a…`), and the retry was refused as if it
were a fresh denial. Repeating the call with the original description text
consumed the capability (`CS-CAS-APPLIED`). The governed digest must cover only
semantically effective inputs (`command`, write target, content), never
runner-cosmetic fields like `description`. A mismatch against an armed
capability must say so explicitly.

## Acceptance

- The request digest is computed only from the tool call and the stable
  authority inputs it actually governs. Arming an override never changes the
  digest of the identical retry.
- A regression test covers the sequence seed, sign, arm, and identical retry
  consuming the capability, on Windows and POSIX.
- If a mismatch still happens, the denial names the differing digest inputs
  instead of looking like a fresh denial.

## Triage (filled in by the Elephant of the next Pipeline session)

- **Decision:**
- **Rationale:**
- **Assignment (if accepted):**
- **Date:**

### Blocker analysis 2026-10-22

Read-only survey of the open clauses that the delivery remeasure assigned to native-host, verify-wsl, po-decision or po-signature (evidence: `specs/sprint-alfred-epic/evidence/blocker-analysis-2026-10-22/`). Status key: LINUX-RUN and WINDOWS-INTEROP-RUN are runs an agent can do from the WSL host; HOST-SESSION-NEEDED, PO-DECISION and PO-SIGNATURE are not agent work.

- **WINDOWS-INTEROP-RUN** — Run the seed-sign-arm-retry sequence on a native Windows host; the acceptance names Windows and POSIX and the counted run is POSIX
  The pin (pins/guard-override-request-digest-drifts-after-arming.test.mjs) signs with a generated throwaway ed25519 key (generateKeyPairSync), so it needs no PO signature and no skip on win32. Run it with Windows node via cmd.exe on a Windows-drive clone; expected minutes. Closes when seed, sign, arm and identical retry consume the capability on win32.
