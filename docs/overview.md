# Overview

This page is the status of the next release line. For what Agent-Pipeline is
and what you get, read the top-level [README](../README.md).

## The next release line: 0.7.0

`0.7.0` adds a guided path from an empty directory to a signed design and into
implementation, a machine-readable architecture map with boundary checks, a
quality readback at the close, and a staged route for adopting the architecture
controls in an existing repository. What it contains is listed in
[what's new in 0.7.0](whats-new-0.7.0.md).

**Status.** `0.7.0` is not released: no `v0.7.0` tag exists yet. `main` carries
the unreleased `0.7.0` line, a pre-release. Claude Code and Codex follow `main`
(the `alpha` channel; see [update channels](../SETUP.md#update-channels)).
Antigravity installs only from a final release tag, so it has no approved route
until `v0.7.0` is tagged. Full verification, the security checks, the
independent review and the final human acceptance of `0.7.0` are still
outstanding. The new path has been run end to end on all three runners, but
those runs are not a release proof.

## Where to start

1. Read the top-level [README](../README.md), then [Setup](../SETUP.md).
2. Follow [Usage](usage.md); for a new project start with
   [from an idea to the implementation phase](usage.md#from-an-idea-to-the-implementation-phase),
   for an existing one with the
   [adoption assessment](usage.md#assess-architecture-adoption-in-an-existing-project).
3. Use the [flow guide](../PIPELINE_FLOW.md) as the reference for the lifecycle
   tables.
4. The limits you may meet are in [known issues](known-issues.md); everything
   else is in the [documentation map](README.md). The
   [Operating Model](operating-model.md) is the normative process contract.

Missing, stale or mismatching evidence is always reported as a typed
non-success, never counted as a pass.
