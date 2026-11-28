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
| `spawnSync` with `input:` (child `cat`) | the input arrives, but stdin is never closed: the call hangs until its timeout (`ETIMEDOUT`, `SIGTERM`); `git hash-object --stdin` hung past 120 s | no error | `EPERM` |
| `spawnSync` with stdin `ignore` or `inherit` | no error | no error | no error |
| `spawnSync` with stdin from a file descriptor (child `cat`) | no error, the input arrives (`abc`) | not measured | not measured |
| async `spawn` with pipes and `child.stdin.end(input)` (child `cat`) | no error, the input arrives (`abc`) | not measured | not measured |

A further row comes from slice Q, measured in its clone: a **Node** child that writes to a stdout pipe delivers 0 bytes under `:workspace` and still exits 0. Examples are `claude plugin list --json` and the state writer called by `lib/governance-scope.mjs`. With a file as stdout, the same child returns all of its bytes. Native programs such as git are unaffected. The row "stdout delivered" above therefore holds for native programs only.

The input rows were checked against a control run outside the sandbox, where all three input routes print `abc` with no error. The pattern fits a refused close of the synchronous stdin pipe under the network-off filter. That cause is inferred from the rows, not traced.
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

A default-pipe `spawnSync` whose caller reads only `.status` or `.stdout` is unaffected. A call breaks only in three cases:
- `execFileSync` or `execSync` with the default stdin pipe, because they throw.
- `spawnSync` with `input:`, because it hangs.
- A default-pipe `spawnSync` whose caller checks `.error`.

A heuristic count over the production sources of the candidate 70 tree (plugin, harness and repository scripts; tests and fixtures excluded) found these calls:

| Class | Calls |
|---|---|
| `execFileSync`/`execSync`, default stdin (throw) | 63 |
| `spawnSync` with `input:` (hangs) | 10 |
| default-pipe `spawnSync` in a file that reads `.error` (upper bound) | 262 |
| default-pipe `spawnSync` in a file that never reads `.error` (unaffected) | 164 |
| already stdin `ignore`/`inherit` | 147 |

The breaking calls sit in 167 files, by area: plugin lib 139 calls, plugin scripts 83, guard and hooks 32, and repository development scripts 81. Whether the Codex host runs the hooks inside its sandbox has not been measured.

## Route

The fix belongs in the product, with no extra profile:
- A synchronous spawn that needs no input closes stdin (`ignore`).
- A spawn that needs input passes it through a file descriptor (measured) or uses async `spawn` with `stdin.end` (measured).
- A shared helper comes first, together with the bootstrap and preflight path. The two-column preflight comparison above is its red/green check.
- A ratchet keeps the count of breaking calls from growing, and the remaining calls migrate behind it.
- A replay check runs the bootstrap path inside `codex sandbox -P :workspace` wherever `codex` is on the PATH.

`.git` stays read-only inside the Codex sandbox by design. Commits remain a host-route step.
