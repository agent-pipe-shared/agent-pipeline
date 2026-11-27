# ADR draft: the strong Codex sandbox reads the platform runtime through Codex's own `minimal` entry

- **Status:** draft (numbered at acceptance, ADR-0069 D2)
- **Date:** 2026-11-27
- **Context file:** `specs/sprint-alfred-epic/plans/c68/codex-wsl-critic-route-root-cause-2026-11-27.md`

## Context

The strong profile `codex-critic-strong.v1` promises:
- reads limited to the input root and an exact runtime read set;
- one writable output root;
- denied control roots;
- no network.

On this WSL host (merged `/usr`, Codex CLI 0.172.0) the strong preflight never passes, for three measured reasons.

1. **No dynamically linked program starts.** The read set lists the realpaths of Node's ldd dependencies. The ELF interpreter path `/lib64/ld-linux-x86-64.so.2` and SONAME names such as `libstdc++.so.6` are symlinks, and the sandbox does not recreate them. So `execvp` fails with ENOENT for Node and also for `sh`, `cat`, `git`, `rg` and `echo`. Starting Node through its canonical loader fixes only the first process, because each child fails the same way.
2. **Node loses its stream output under the restricted network.** A Node process whose stdio is its parent's libuv socketpair gets a discarding `process.stdout` and `process.stderr`. `fs.writeSync` on the descriptor works, and so does a real pipe.
3. **Node's stream stdin delivers nothing either (measured in bundle D4, after the first two fixes).** The payload read its stdin with the stream `process.stdin`, which delivers nothing in the strong sandbox for the same reason as point 2. So `stdinEofEquivalent` stayed false. `childStdioEquivalent` and `childExitEquivalent` share that semantic equality, so they stayed false too, although the grandchild itself behaved the same on both sides. Reading descriptor 0 with `fs.readSync(0, …)` works. After this fix the real strong preflight on this host reports `eligibility strong, terminalCode ok`, with every vector true.

## Decision

1. **Runtime read access.** The strong state carries exactly one special entry: `{"type":"special","value":{"kind":"minimal"}}` with `read` access. That is Codex's own platform-runtime set. It replaces the attempt to list every loader path by hand.
2. **`/dev/null`.** The explicit `/dev/null` read entry is removed, because it overrides the platform entry's writable `/dev/null` and breaks `git`. A `write` path entry for `/dev/null` is not an option: bwrap treats it as a directory and aborts.
3. **Validator.**
   - `validateRuntimeStateAgainstIntent` admits that one special entry in the strong state and refuses any other special entry. In particular it refuses `root`.
   - The profile intent and the compatibility configs name it.
4. **Payload output and input.** The preflight payload writes its result with `fs.writeSync(1, …)` and reads its stdin with `fs.readSync(0, …)`, never through the Node streams.
5. **The grandchild check stays.** The payload's check of a Node grandchild (`childStdioEquivalent`, `childExitEquivalent`, `stdinEofEquivalent`) is kept as a real check. The grandchild's stdout and stderr are carried through files in the output root, and its exit status through `spawnSync`. The vector is never dropped.

## What `minimal` exposes (measured on this host)

**Readable:**
- `/bin`, `/sbin`, `/lib`, `/lib64`, `/usr`;
- `/etc` (including `/etc/passwd` and `/etc/hostname`);
- `/run/WSL`, `/mnt/wslg`;
- the ancestor chain of listed entries. Under `/home/<user>`, only `src` is visible.

**Not visible:**
- `/mnt/c`, the Windows drives;
- `/tmp`, `/root`;
- files in the home directory, such as the git config.

**Unchanged:** the denied and sensitive control roots stay denied, and writes outside the output root are refused (read-only file system).

## Consequences

- **What this enables.** The strong level becomes reachable on merged-`/usr` Linux and WSL, and with it the class `technically-isolated` (`lib/codex-sandbox-compatibility.mjs:175`). Until then, the intermediate level gives `sandbox-read-only-except-coordinator-scratch-network-open`.
- **What it costs.** The strong read set is no longer an exact list: it includes the platform's system directories and `/etc`. The isolation claim stays: no user data, no Windows drives, no network, one writable root. The `technically-isolated` wording keeps that meaning.
- **Node children.** Any Node child process inside the strong sandbox needs file- or pipe-backed stdio, or descriptor reads and writes instead of the streams, for input as well as output. A Critic that runs Node tools inside the strong sandbox inherits this limit.
- **Dependency on Codex.** The platform entry is defined by the Codex CLI. A future CLI that changes `minimal` changes the read set. The compatibility entry binds the CLI digest, so a changed CLI is re-proven by the preflight.

## Alternatives considered

- **Hand-list the unresolved ldd names plus the loader launch.** Measured: it fixes Node alone, but not its children. A list per binary also drifts with every distribution.
- **Special `root` read.** That is the intermediate level, and it reads the whole host, home included.
- **Drop the grandchild vector.** Rejected. It would hide a real property of the sandbox.
