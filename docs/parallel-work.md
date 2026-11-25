# Parallel work

Agent-Pipeline can use native subagent facilities when a batch contains at
least three independent work packages. Parallel work can shorten independent
review, documentation, or implementation work. It also adds coordination and
integration work, so small, overlapping, or dependent work is often better kept
sequential. No cross-runner speed or cost estimate is currently available.

Whether to fan out is an advisory default: a sequential plan remains valid and
needs no special justification, and the slicing hints that suggest a fan-out
are advisory too (see [Enforcement registrations](enforcement.md)). Write-scope
overlap is different: once you do dispatch in parallel, the dispatch guard
enforces it by default.

## When parallel work helps

Consider a native fan-out when there are three or more remaining packages and
all of the following are true:

- Each package has an explicit, disjoint write scope. Keep shared tracking,
  handover, and other common files with one owner. Two slices of the same item
  or criterion may run at the same time when their write scopes do not
  overlap; the dispatch check then raises no `DBG-CHECKPOINTED-OWNER` for the
  running one. An overlap keeps the scope refusal, and a running slice with no
  recorded scope keeps the warning.
- No package needs a file another package will change. A dependency means
  sequence the work.
- The commit surface is safe: use separate worktrees, allow only one slice to
  commit, or sequence commits in a shared checkout.

The dispatch guard enforces the first condition by default. It refuses a
Goldfish dispatch whose declared write scope overlaps another dispatch in the
same call or one that may still be writing in the project's working tree (an open dispatch
record whose owner is not provably gone). Read-only dispatches are not judged,
and a scope that cannot be read only warns. The refusal names the overlapping
paths and the repairs:

- send the dispatch in a later call;
- narrow one `Write scope:` list;
- finalize the record of an abandoned dispatch;
- on Claude Code only: run it in its own worktree (`isolation: "worktree"`;
  such a call is not checked), or set the hook environment variable
  `PIPELINE_FANOUT_SCOPE_MODE=shadow` to turn the refusal into a warning.

The step that writes each dispatch briefing applies the same check
(`DBG-SCOPE-OVERLAP`).

## Item ownership and review batches

Parallelism is scheduled across complete, independently verifiable outcomes,
not across analysis, test authorship and code for the same item. The
Coordinator (see the [Terms](README.md#terms-used-across-these-documents))
declares file owners before dispatch; an item that collides with an
active owner waits. The per-item steps and their trade-off are in the
[delivery step table](../PIPELINE_FLOW.md#3-deliver-in-independently-checkable-packages).

Declare a coherent review batch before its items start. The review budget, the
rule about single-item batches and the evidence kept between rounds are in
[Usage](usage.md#review-rounds).

## After a cancelled slice

If a slice was cancelled because its premise turned out to be wrong, the step
that writes dispatch briefings refuses a new dispatch for the same item
(`DBG-RECON-REQUIRED`). Repair: write a short, non-empty note under `scratch/`
or `specs/` that says what was learned, and reference it as the briefing's
recon note (`--recon-note` on the binding route).

## Runner boundary

Parallelism uses each runner's native subagent surface; it does not create a
portable workflow command or require the same mechanism on every host. A
registered hook or observed lifecycle event is not proof that a model received
or acted on an advisory, and no advisory launches children or changes
permissions by itself. Read [runner support](runner-support.md) and the
[runtime boundary](runtime-boundary.md) for supported surfaces, assurance, and
host-specific limits.
