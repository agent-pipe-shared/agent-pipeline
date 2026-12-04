feat(onboarding): C75 X the first run asks one prefilled form after a writability probe

PO tile 2026-12-03: before the first form the driver probes that .git/agent-pipeline,
project/ and scratch/ are writable (host-managed repositories skip .git) and
stops with a typed writability-required result naming the cause instead of
failing later with EPERM; the one form carries intake, author and an actor
that is always present, with git-config values proposed for confirmation
(EL-36 kept). Consent stays the preflight's chat question. Held patch c75-x by
Goldfish C75-X-ONBOARDING-ASKS-ONE-FORM-AFTER-A-WRITABILITY-PROBE.

AI-Assisted: true
Dispatch: stage-0 (elephant)
