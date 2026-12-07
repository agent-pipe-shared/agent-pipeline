// SPDX-License-Identifier: SUL-1.0
/** Pure portable seed: caller owns authenticated create-only publication. */
export function initialGreenfieldMapTargets(classification) {
  if (!["fresh", "fresh-host-managed"].includes(classification)) return [];
  return [
    { path: "architecture/map/index.md", bytes: "# Architecture Map\n\nStatus: design-pending. Coverage: unknown.\n\nThe project has no designed modules yet. Define bounded module responsibilities,\nowned paths and contracts in the initial design before implementation.\n\n[Machine inventory](inventory.json)\n\nThis scaffold is neither architecture adoption nor measured fitness evidence.\n" },
    { path: "architecture/map/inventory.json", bytes: `${JSON.stringify({ schema: "pipeline.architecture-map-scaffold.v1", origin: "greenfield-bootstrap", status: "design-pending", coverage: "unknown", modules: [], designSource: null }, null, 2)}\n` },
  ];
}

/** Separate create-only root pointer: it is never part of the map's byte-bound
 * scaffold, so later project-owned AGENTS.md edits do not stale materialization. */
export function initialGreenfieldAgentEntryTarget(classification) {
  if (!["fresh", "fresh-host-managed"].includes(classification)) return null;
  return {
    path: "AGENTS.md",
    bytes: "# Agent-Pipeline project entry\n\nThis file is a pointer, not a second ruleset. At a real session start or runtime re-entry, invoke `pipeline-core:pipeline-start`.\n\nRead the [architecture map](architecture/map/index.md) before planning or changing owned implementation. Keep this project's architecture decisions in `docs/adr/` (see `docs/adr/README.txt`). The root `README.md` says how to start and test the project and `backlog/README.md` says where open work is kept; keep both current. Preserve this project-owned file when updating the plugin.\n",
  };
}

const DECISION_RECORD_HINT = `Architecture decisions of this project live in this directory.

The agent working on this project keeps them here actively: when a change makes a
choice that is costly to reverse, shapes a public contract, or sets a quality
attribute, record it as an ADR before implementing it. Do not leave such
decisions only in chat, commit messages or code comments.

How: use the skill \`pipeline-core:architecture-decision\`. It assesses whether a
decision is architecturally significant and drafts the record.
- Create the draft with create-adr.mjs (in the scripts directory of the Pipeline
  plugin): create-adr.mjs --root <project root> --slug <slug> --title "<title>".
  It writes docs/adr/draft-<slug>.md and docs/adr/draft-<slug>.json with the digest
  already computed. Do not write a draft by hand.
- The design step binds the draft with bind-adr-proposals.mjs; the accepted record
  below appears only after the PO's design approval.
- Markdown record: docs/adr/XXXX-<slug>.md (four-digit number, next free one).
- Companion sidecar: docs/adr/XXXX-<slug>.json (the skill states the schema and
  the digest of the Markdown bytes).
- Start from docs/adr/templates/adr-template.md.

This hint and the template are not decision records: they are .txt and sit in a
subdirectory on purpose, so the decision reader ignores them. Do not add any other
.md or .json file directly in this directory without its pair.

The directory must exist and stay tracked: a missing docs/adr/ stops the move to
implementation (ARCH-DECISION-SOURCE-UNAVAILABLE).
`;

const DECISION_RECORD_TEMPLATE = `# XXXX: <Decision title>

Status: proposed
Date: YYYY-MM-DD

## Context

What forces the decision: requirements, constraints, the quality attribute at stake.

## Decision

The choice, in one or two sentences, stated as a commitment.

## Consequences

What becomes easier, what becomes harder, what must be kept true afterwards.

## Affected Contracts

Public interfaces, data formats or modules (by architecture map module id) bound by this decision.
`;

/** Separate create-only decision-record directory seed (D80). Like the agent entry
 * it is outside the map's byte-bound scaffold. The hint is .txt and the template sits
 * in a subdirectory so neither enters the ADR *.md/*.json namespace the reader scans. */
export function initialGreenfieldDecisionRecordTargets(classification) {
  if (!["fresh", "fresh-host-managed"].includes(classification)) return [];
  return [
    { path: "docs/adr/README.txt", bytes: DECISION_RECORD_HINT },
    { path: "docs/adr/templates/adr-template.md", bytes: DECISION_RECORD_TEMPLATE },
  ];
}

const PROJECT_README_SEED = `# Project README

This file is the front door of the project. It starts as a skeleton: fill in the two
sections below when the first deliverable runs, so that anyone can start and test the
project without asking.

## How to start

Not filled yet. State the exact command that starts the product and what to expect
when it runs. Fill this in when the first deliverable runs.

## How to test

Not filled yet. State the exact command that runs the tests. Fill this in when the
first deliverable runs.

## Where things live

- \`AGENTS.md\`: the entry for agents working on this project.
- \`architecture/map/index.md\`: the architecture map.
- \`docs/adr/README.txt\`: how architecture decisions are recorded.
- \`backlog/README.md\`: where open work and ideas are kept.
`;

const PROJECT_BACKLOG_SEED = `# Backlog

Open work and ideas of this project live here, one file per item. This is a plain
list of files, not a ledger: no index or status file has to be kept in step.

## How to add an item

- One file per item: \`backlog/items/YYYY-MM-DD-slug.md\` (the date it was written).
- Start the file with this frontmatter (\`pipeline.backlog-item.v1\`), then describe the item in plain words:

\`\`\`
---
schema: pipeline.backlog-item.v1
id: project.<slug>
type: defect | idea | requirement | workflow-improvement
owner: project:<name>
status: open
created: YYYY-MM-DD
source: where the idea came from
sprint: none
done_when: manual
---
\`\`\`

## Status words

- \`open\`: written down, not started.
- \`in_progress\`: someone is working on it.
- \`closed\`: implemented with closure rationale.
- \`rejected\`: triaged and declined; say why in the item's last lines.
- \`deferred\`: triaged and postponed; state the revisit condition.

Never delete an item. Close, reject, or defer it, so the reason stays readable.
`;

/** Separate create-only root documents: a README skeleton and the backlog skeleton. Like the agent
 * entry they are outside the map's byte-bound scaffold. Static bytes: no project name, no
 * placeholder token, no stored status. The caller skips a target whose root entry already exists. */
export function initialGreenfieldProjectDocTargets(classification) {
  if (!["fresh", "fresh-host-managed"].includes(classification)) return [];
  return [
    { path: "README.md", bytes: PROJECT_README_SEED },
    { path: "backlog/README.md", bytes: PROJECT_BACKLOG_SEED },
  ];
}
