# Codex sandbox measurement (2026-11-28, candidate 70, intake X3)

The Codex greenfield report (X3) named EPERM failures of nested `node`/`git` processes inside the Codex sandbox; the triage asked for a measurement before any fix. This page records it.

## Method

`codex sandbox` runs one command inside the Codex Linux sandbox with no model, no tokens and a run time of seconds:

```
codex sandbox -P :workspace -C <repo> -- <command>
codex -c permissions.<name>.extends=":workspace" -c permissions.<name>.network.enabled=true sandbox --permission-profile <name> -C <repo> -- <command>
```

`:workspace` is the built-in default profile (workspace writable, network off). The probes were throwaway Node scripts that call `spawnSync` with different stdio shapes and print one JSON line each.

## Results

| Probe (inside the sandbox) | `:workspace` | network on | unix sockets on, network off |
|---|---|---|---|
| `spawnSync` with the default stdin pipe (also for `true`) | `error.code = EPERM`, child exits 0, stdout delivered | no error | `EPERM` |
| `spawnSync` with `input:` | `EPERM`; the input is not delivered (`git hash-object --stdin` hung past 120 s) | no error | `EPERM` |
| `spawnSync` with stdin `ignore`, `inherit` or a file descriptor | no error | no error | no error |
| async `spawn` with pipes | no error | no error | no error |
| write under `.git/` (index lock, `mkdir`) | `EROFS` | not measured | not measured |

The earlier interim profile `pipeline-wsl-ipc-compat` (`lib/wsl-ipc-compatibility*.mjs`: extends `:workspace`, network on, all unix sockets) removes the EPERM, because it turns the network on. It is not a happy-path option for a user repository.

## Effect on the bootstrap

`pipeline-start-preflight.mjs` run inside `:workspace` against the same tree as with network on:

| Field | `:workspace` | network on |
|---|---|---|
| installed plugin version | not observed (`installedSource: unknown`) | observed |
| `nextAction` | `onboarding-init.mjs` (wrong) | advisory |
| gitleaks / osv-scanner / semgrep | `unknown` (execution environment, probe timeout) | ready |
| node sandbox probe | `unknown` | ready |
| signing toolchain | "openssl not on PATH" (wrong) | probe environment `EROFS` |

## Extent

A heuristic count over the production sources of the candidate 70 tree found 579 synchronous spawn calls. Of these, 133 already pass stdin `ignore` or `inherit`, 9 pass `input:`, and 437 keep the default stdin pipe, spread over 223 files.

## Route

The fix belongs in the product, with no extra profile:
- A synchronous spawn that needs no input closes stdin (`ignore`).
- A spawn that needs input passes it through a file descriptor or uses async `spawn`.
- A shared helper and a ratchet keep the count of raw default-pipe calls from growing.
- A replay check runs the bootstrap path inside `codex sandbox -P :workspace` wherever `codex` is on the PATH.

`.git` stays read-only inside the Codex sandbox by design. Commits remain a host-route step.
