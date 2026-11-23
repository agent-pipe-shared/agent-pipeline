---
schema: pipeline.backlog-item.v1
id: pipeline.every-runnable-entry-answers-help
type: workflow-improvement
owner: pipeline
status: closed
created: 2026-11-21
source: "PO tile of 2026-11-21 during candidate 33: heal text and the help of the heal routes go into 33; help for every entry goes to 0.7.1"
sprint: alfred
done_when: manual
closed_at: 2026-11-23
closure_repository: self
closure_commit: 48ca10b0a660d9263321de47d110d62b40ef2fc3
closure_evidence: plugins/pipeline-core/scripts/cli-help.test.mjs
---

# Every runnable entry answers --help, and a check keeps it that way

## Description

A user who meets a refusal needs to know what a command does before running it. A text-only count on the integrated candidate 33 (2026-11-21) found about 380 directly runnable entries and about 47 that name a help flag in their source at all:

| Folder | Runnable entries | Name `--help` or `-h` |
|---|---|---|
| `plugins/pipeline-core/scripts` | 281 | 46 |
| `plugins/pipeline-core/hooks` | 32 | 0 |
| `harness/scripts` | 55 | 1 |
| `scripts/` | 15 | 0 |

The count is a lower bound for help support: an entry that prints usage through a shared helper counts as "without". Candidate 33 adds help only to the scripts its own heal routes name.

## Scope

- One help form for every runnable entry: usage line, purpose, flags, exit codes, and the heal routes it is named by. Exit 0, no side effect, also outside a project.
- Hooks answer help when run by hand, without changing what they do when the runner calls them.
- A Verify check that fails on a runnable entry without help, and on a typed refusal that names no runnable repair (the proposal `docs/adr/draft-repair-availability.md` is accepted or replaced first).
- Protected entries (the guard hooks, `lib/guard`, the State writer) go through the protected-source route.

## Done when

The check is registered and green on the source checkout, every runnable entry answers help, and the PO accepts the behaviour.
