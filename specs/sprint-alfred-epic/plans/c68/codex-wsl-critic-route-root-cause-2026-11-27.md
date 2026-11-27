# Codex sandbox route on WSL: root causes (C68 D7, folded into D4)

> Agent-Pipeline · Sprint Alfred · measured 2026-11-27 on the WSL machine, Codex CLI 0.172.0, Node v24.22.3 (fnm), Ubuntu (merged /usr)

Built in bundle D4, item 1 (`slices/c68-d4-critic-lane-and-codex-route.slice.json`); the strong-level shape is the ADR draft `docs/adr/draft-codex-strong-sandbox-runtime.md`. This version replaces the first write-up of the same day: that one named one cause (the loader path) and claimed the real launch routes share it. They do not. The real routes use the intermediate profile, which has a different and simpler blocker.

## What gates the route

- **Profiles:**
  - The Critic, readiness and Advisor routes compile the **intermediate** profile (`scripts/codex-sandbox-runtime.mjs:101`). It reads `/` (special `root`), writes the coordinator scratch, and keeps the network enabled.
  - The **strong** profile only appears in `scripts/codex-sandbox-preflight.mjs`. It lists exact read paths, sets the network to `restricted`, and denies the control roots.
- **Selection:** `scripts/codex-sandbox-select.mjs:91,145` selects the sandbox route only when an intermediate preflight receipt says `eligibility: intermediate, terminalCode: ok`. Without one, the route stays `diagnostic-only` and the Critic falls back: "functionally read-only, OS isolation not attested" (X1).
- **The classes** come from `lib/codex-sandbox-compatibility.mjs:175-178`:
  - `technically-isolated` needs a strong receipt;
  - `sandbox-read-only-except-coordinator-scratch-network-open` needs an intermediate receipt.

## Measured: the preflight on this host, as committed

```text
--kind intermediate → {"eligibility":"none","terminalCode":"child-stdio-error"}   sandbox appServerErrorClass: initialization-error
--kind strong       → {"eligibility":"none","terminalCode":"child-stdio-error"}   sandbox appServerErrorClass: no-result
```

## Cause 1 (blocks BOTH levels, and alone blocks the intermediate route)

**Codex app-server cannot migrate its SQLite state DB inside the sandbox, because it has no writable temp directory.**

- Inside the sandbox, `codex app-server --stdio --strict-config` with a fresh writable `CODEX_HOME` fails:
  `failed to migrate state DB at <home>/state_5.sqlite: ... no such savepoint: _sqlx_savepoint_1`.
- Outside the sandbox, the same command with the same kind of home initializes.
- Inside the sandbox, the same command initializes in either of two variants:
  - with `TMPDIR` (and `SQLITE_TMPDIR`) pointed at a directory under the writable scratch;
  - with a home that was migrated once outside the sandbox.
- Plain SQLite from Node (WAL, DELETE, mmap, exclusive locking, savepoints, a 1 MiB blob) works in the same sandbox. So it is the temp directory, not file locking.
- **The real route children already set `TMPDIR`:**
  - `scripts/codex-critic-app-server-child.mjs:192-193`
  - `scripts/codex-readiness-app-server-child.mjs:69`
  - `scripts/codex-advisory-app-server-child.mjs:50-51`

  **Only the preflight payload does not:** `scripts/fixtures/codex-sandbox-preflight-payload.mjs:37-41` sets `HOME`, `CODEX_HOME` and `CODEX_SQLITE_HOME`, but no `TMPDIR`. So the gate fails while the route it gates would have worked.
- **Proof.** I used a scratch copy of the plugin (`scratch/c68/d7-copy-plugin.mjs`) whose payload also sets `TMPDIR`, `TMP` and `TEMP` to the payload's Codex home. On it:

  ```text
  --kind intermediate → {"eligibility":"intermediate","terminalCode":"ok"}
  ```

## Cause 2 (strong level only): no dynamically linked program starts

**Under the strong state, `execvp` of every dynamically linked binary fails with ENOENT.** Measured for `/usr/bin/echo`, `/bin/sh`, `/usr/bin/cat`, `/usr/bin/git`, `/usr/bin/rg` and Node.

- The ELF interpreter path `/lib64/ld-linux-x86-64.so.2` is a symlink chain on merged-/usr Linux. `resolveNodeRuntimeReadSet` (`scripts/codex-sandbox-preflight.mjs:616-628`) lists only realpaths, and the sandbox does not recreate the symlinks.
- Started through its canonical loader, Node then misses the SONAME `libstdc++.so.6`, because only `libstdc++.so.6.0.35` is listed.
- The Codex binary is a static musl build, which is why it alone runs.
- **Fix, measured:** add Codex's own platform entry `{"type":"special","value":{"kind":"minimal"}}` with read access. With it, every listed program starts, and:
  - home files stay hidden;
  - the denied and sensitive roots stay denied;
  - writes outside the output root stay refused.

  Launching Node through the loader is not enough on its own: any child the payload starts would hit the same ENOENT.
- **The explicit `/dev/null` read entry must go.** It overrides the platform entry's writable `/dev/null`, and then `git` fails with `could not open '/dev/null' for reading and writing`. A `write` entry for `/dev/null` crashes bwrap (`Can't mkdir parents for /dev/null/.git`).
- `validateRuntimeStateAgainstIntent` (`:218-224`) refuses any special entry in the strong state today, so the validator must admit exactly this one read entry.

## Cause 3 (strong level only): Node's stdout and stderr become a black hole under the restricted network

- **What happens.** Inside the strong sandbox, a Node process whose stdio is the libuv socketpair from its parent gets `process.stdout` as a plain `Writable`, Node's discarding fallback for an unknown handle type:
  - `node -p` prints nothing and exits 0;
  - `fs.writeSync(1, ...)` works;
  - a real pipe made by `sh` inside the sandbox works;
  - with the network enabled, everything works.

  Measured: `{"ctor":"Writable","fdType":null}`. A Node grandchild that writes `OUT`/`ERR` and exits 7 returns status 7, empty stdout and empty stderr, and `spawnSync` reports `EPERM`.
- **Likely mechanism (inferred, not proven):** the restricted-network seccomp filter refuses the socket syscalls libuv uses to identify the descriptor.
- **The payload's result:** its `emit` uses `process.stdout.write`, so the preflight reads `no-result`.
  - With `emit` on `fs.writeSync(1)` (plus causes 1 and 2 fixed on the copy), the strong receipt shows: payload runs, app-server initialized, `networkDenied`, `externalReadDenied`, `sensitiveReadDenied`, `scratchWriteAllowed` and `writeDenied` all true.
  - Only the child-stdio vectors stay false (`childStdioEquivalent`, `childExitEquivalent`, `stdinEofEquivalent`), because the payload's own Node grandchild loses its output.
- **This is a real property of the strong sandbox, not a test artifact.** Any Node process started from Node inside it loses its stream output. Whether the strong level is usable for the Critic therefore needs a design decision: grandchild stdio through files in the scratch, or a typed limitation. The preflight must not simply drop the vector.

## Scope

- **Not WSL-specific:**
  - Cause 2 hits any merged-/usr Linux.
  - Causes 1 and 3 come from the Codex sandbox itself.
- **What each fix reaches:**
  - Cause 1 alone makes the intermediate route selectable on this host, which is the level the Critic, readiness and Advisor routes use.
  - The strong level needs all three fixes, and cause 3 needs the design decision above.
- **Still to check in D4:**
  - The Advisor route types WSL as unavailable before launch (`lib/pins/codex-wsl-required-advisor-has-no-completable-route.test.mjs`, AC-135). Whether that is a separate hard block or another consequence of cause 1.
  - `scripts/codex-critic-isolation.mjs:411` and `codex-isolation-control-decomposition.mjs:179`, which start Node under a named `-P` profile.
- **Evidence gap that hid all of this:** the receipt keeps no stderr of the sandbox side. Every cause above was found only by re-running the invocation by hand.

## Evidence files (scratch, untracked)

- **Probe harness:** `scratch/c68/d7-sandbox-probe.mjs`, with its child scripts `d7-appserver-child.mjs`, `d7-sqlite-child.mjs` and `d7-roundtrip-child.mjs`.
- **Receipts of the committed preflight:** `d7-preflight-intermediate.json` and `d7-preflight-strong.json`.
- **Receipts of the patched copy:** `d7-preflight-intermediate-tmpdir.json` (eligible) and `d7-preflight-strong-variant.json` (only the child-stdio vectors false).
- **Patch scripts for the copy:** `d7-copy-plugin.mjs` and `d7-patch-strong.mjs`.
