feat(guard): C75 M3 guard-git admits a signed push that carries exactly the recorded SSH identity

R-20, GG-03 half of C75 M2: parseAttestablePush accepts one
-c core.sshCommand beside -C and admitSignedPush admits only when
namedSshIdentityRefusal finds no objection; every other -c, a second one, a
prefix assignment, an environment override and any other identity keep the
refusal. Spawn, Codex and Antigravity routes give one answer. Held patch c75-m3
by Goldfish C75-M3-GUARD-GIT-ADMITS-THE-SIGNED-PUSH-WITH-THE-RECORDED-SSH-IDENTITY.

AI-Assisted: true
Dispatch: stage-0 (elephant)
