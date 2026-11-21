# w574 — a refused State-writer owner claim names its cause and a runnable repair (candidate 33, C33-OWNER-REPAIR)

Stacked on the candidate 33 chain (base `3e9cafea5f74fcf039b5a34b7be099871ee3b470`); it does not apply to a plain checkout, so the apply case of its check file is SKIPPED. PO tile 2026-11-21 "strict + typed repair".
Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- `describeStateAuthorityRefusal` in `scripts/pipeline-state.mjs` gets one branch for the four owner codes (`PS-AUTHORITY-OWNER-INVALID`, `-FOREIGN`, `-CONFLICT`, `-UNREGISTERED`). Before, the line ended in "Repair: ... session-authority-repair.mjs inspect ... names the cause", and that command reports a healthy registry for these refusals, so it cleared nothing.
- The line keeps the shape of the other typed refusals with a cause (`Cause: ... Repair: ...`) and gains "nothing was written". The cause is the code of the remembered claim refusal (`error.cause.code`), or `not-loaded` when the error carries none.
- `lib/pipeline-state-authority-core.mjs`: the push run that finds no registered callbacks (a lib caller in a process that never loaded the script) throws the same code with a message that names the `not-loaded` cause, the sanctioned entry and the zero write. `ownerRefusal` gains an optional third argument, the message; code and fixed reason are unchanged.
- Behaviour stays strict: the dispatcher, the port, the exit code (2), the read routes and the refusal before any side effect are untouched; no new schema, field or policy key.
- ADR-0108 decision 5 states the cause and the repair per cause and that the text lives in the script, never in the slot.

### The four causes, repair lines verbatim

Prefix of every line: `Error: State authority route unavailable (<code>: <reason>); no success is reported, nothing was written. ` and, at the end, ` Elapsed: <n> ms.`

- INVALID: `Cause: PS-AUTHORITY-OWNER-INVALID: the claim of the State writer's owner slot had the wrong shape, so this plugin installation or runtime loaded the State writer in an unsupported way (a second copy, a custom loader or preload) and it takes no State route. Repair: refresh the plugin installation with `claude plugin update pipeline-core@agent-pipeline-local --scope user` (the Claude local-marketplace install; other installs and the steps: docs/claude-local-plugin-development.md, "Update an existing local build"), restart the session, and run the command again without a second copy, a custom loader or preload. Nothing was written.`
- FOREIGN: the same text; the cause clause reads `the claim of the State writer's owner slot came from another file than this plugin's State writer`.
- CONFLICT: the same text; the cause clause reads `a different State writer had already claimed the owner slot in this process`.
- UNREGISTERED with cause not-loaded (print): `Cause: not-loaded: the State writer (scripts/pipeline-state.mjs) never loaded in this process, so no owner is registered for a State route. Repair: run the State route through its sanctioned entry, `node <plugin-root>/scripts/pipeline-state.mjs <command> [flags]` (`node <plugin-root>/scripts/pipeline-state.mjs --help` lists the commands), or through the owner route the command belongs to; do not call the lib/ modules of the State writer directly. Nothing was written.` (the real path of the running script stands for `<plugin-root>/scripts/pipeline-state.mjs`).
- UNREGISTERED with cause not-loaded (owner core push run, message): `state-authority-owner-unregistered (not-loaded): the State writer never loaded in this process, so no owner is registered for the push run. Run the State route through its sanctioned entry, node <plugin-root>/scripts/pipeline-state.mjs <command> [flags] (--help lists the commands). Nothing was written.`

The refresh route is the one of `docs/claude-local-plugin-development.md` ("Update an existing local build"). The pipeline-start preflight names no plugin-install command: its `plugin-refresh-required` status is advisory only (`onboarding-recovery.md`, "Advisory and restart"), and its one typed action is the hook refresh, which does not reinstall the plugin. The command is the Claude local-marketplace one; for another install scope or runner the line points at the same document and no other command is named.

### Help rule

Both named commands were run once with `--help` inside the clone: `claude plugin update --help` printed its usage (exit 0, no side effect); `node plugins/pipeline-core/scripts/pipeline-state.mjs --help` printed the command list (exit 0, no side effect). No "help missing".

## Cases (suite `plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs`, which already holds N1 to N6)

- OR1, one live case per claim refusal. Each runs `set-feature`, `set-phase` and `approve-push` on the refused facade and asserts: exit 2, one printed line with the typed code and reason, `Cause: <code>`, the exact refresh command, the zero-write ending, the State file placed before the run byte-identical after, and a read verb (`--help`) still answering 0.
  - FOREIGN: a second instance of the script (its calling frame is not the sanctioned file).
  - CONFLICT: a different `run` is registered in the slot before the script loads, with a fabricated calling frame (`Error.captureStackTrace` replaced around that one call and put back; the slot header names this limit).
  - INVALID: while the script loads, `Reflect.ownKeys` answers `[]` for a one-key `{ run }` object only, then is put back.
- OR2: the print per cause (INVALID, FOREIGN, CONFLICT each with its own clause; the cause-less UNREGISTERED prints `not-loaded`, the sanctioned entry and no refresh command; a direct refusal of the open prints its own code as the cause; a refusal of another class prints as before) and, as source text, the not-loaded message of the owner core push run (it needs a bound push operation to run).
- The old pin of "after a refused claim every State route ... prints the typed refusal and exits 2" named the old line (`no success is reported. Repair: `); it now names the new shape (`no success is reported, nothing was written. Cause: PS-AUTHORITY-OWNER-...: ... Repair: `). Everything else it asserts is unchanged.
- RED before the production edit: the first versions of OR1 and OR2 failed against the unchanged print (no cause; it pointed at `session-authority-repair.mjs inspect`). GREEN after: `architecture-boundary-check.test.mjs` 82 of 82 pass, including N1 to N6, the three OR1 cases, OR2 and the carried refused-claim case.
- A regex of OR2 written before the edit listed the repair phrases in the wrong order; it was corrected to the order of the text and one assertion on the cause sentence was added. Nothing was loosened. The live CONFLICT and INVALID cases were added after the first GREEN.

## Not changed / not proven

- No registry that must list these codes exists. `lib/recovery-refusal-registry.mjs` covers the `WT-ORPHAN-*` and `LOC-*` codes of its two producers (its test scans those producers); `scripts/repair-map.mjs` maps guard denials; `session-authority-registry.mjs` maps the `SDC-AUTHORITY-*` codes. A search of `harness/`, `scripts/` and `lib/` for `PS-AUTHORITY` finds the owner slot, the owner core and the facade only. Nothing was registered; `repair-map.mjs` and `repair-map.test.mjs` are untouched (known red AC-9 is not this slice's).
- `lib/pipeline-state-authority-owner-slot.mjs` is untouched. A lib caller that runs `runSanctionedPipelineState` in a process without the facade still gets the slot's bare `UNREGISTERED` error (code and reason only): giving it the sanctioned entry needs the slot (a leaf outside the write list) or a change in that caller.
- The not-loaded message of the owner core push run is pinned as source text, not run: reaching it needs a bound push operation.
- The INVALID and CONFLICT cases fabricate the condition (a replaced `Error.captureStackTrace`, a replaced `Reflect.ownKeys`, each restored in a `finally`); the unmodified script cannot reach them.
- Windows native: not measured; the print uses `fileURLToPath` of the running script, so the entry path is host-native.
- Not run because of the load rule (a Full Verify runs at the same time): `plugins/pipeline-core/scripts/pipeline-state.test.mjs`, `harness/scripts/pipeline-state.test.mjs`, the result-bootstrap suite and every e2e or native-host suite; `scripts/repair-map.test.mjs` (not touched). Outside the named light suites, `session-authority-repair.test.mjs` filtered to its refusal-print cases ran once before the live cases and the core change were added: 4 of 4 pass.
- Not proven: that a refresh of the plugin installation clears every cause (a custom loader or preload is a runtime setting the refresh does not change; the text says to run without one).
