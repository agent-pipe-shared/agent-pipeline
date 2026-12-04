feat: C75 M2 the push step names the recorded SSH identity and checks the target and the readback in the same step

R-20 (PO tile 2026-12-02: SSH identity as a named push parameter): push-init
prints the push with -c core.sshCommand bound to the identity recorded for the
remote, guard-push admits only exactly that identity, and publication-readback
checks the target digest and the candidate on the remote. The guard-git GG-03
half lands with C75 M3; this commit alone must not ship without it. Held patch
c75-m2 by Goldfish C75-M2-THE-PUSH-STEP-TAKES-THE-RECORDED-SSH-IDENTITY-AS-A-NAMED-PARAMETER.

AI-Assisted: true
Dispatch: stage-0 (elephant)
