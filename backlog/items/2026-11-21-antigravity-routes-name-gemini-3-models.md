---
schema: pipeline.backlog-item.v1
id: pipeline.antigravity-routes-name-gemini-3-models
type: workflow-improvement
owner: pipeline
status: closed
created: 2026-11-21
source: "PO tiles of 2026-11-21: Gemini 4 routing for Antigravity (balanced option), done in candidate 34 with a registry-pin migration, every Antigravity cell moved"
sprint: alfred
done_when: manual
closed_at: 2026-11-23
closure_repository: self
closure_commit: ef471b03f5115e9cf6317bce3e3f0fd73534402c
closure_evidence: plugins/pipeline-core/lib/model-role-v3-baseline.mjs
---

# The Antigravity routes still name Gemini 3 models

## Description

On 2026-11-21 `agy models` no longer lists `gemini-3.1-pro-*`. Still listed: Gemini 4 Neon and Hydrogen (low to xhigh), Carbon and Argon (low to high), three Orchestrator ids, `gemini-3.8-flash-*`, Claude 5.5 and GPT-OSS. The Antigravity cells of `plugins/pipeline-core/config/runner-profiles-v3.json` and `runner-mappings.json` still name `gemini-3.1-pro-high` (design, advisory) and `gemini-3.8-flash-*` (everything else).

Two facts limit what a cell does on Antigravity, and the build must keep them in view:

- **A cell is an expected value, not a model selector.** A child's `Model` admits only `flash_lite`, `flash` or `pro`, and the host does not select a model by it (measured 2026-11-07, header of `lib/agy-native-goldfish.mjs`). The Critic duties are `inherit` and run on the main-session model. The child's resolved model is only compared with the cell and recorded. `tierOf` there knows only the flash and pro families, so a Gemini 4 cell would turn every child check into a mismatch notice.
- **The registry bytes are pinned per project.** `core_registry_sha256` in a project's `pipeline.user.yaml` must equal the registry digest (`frozen_mapping` in `lib/runner-profiles-v3.mjs`). Changing the registry fails every pinned project until `lib/runner-profile-migration-v3.mjs` rewrites the pin. This repository's own tracked `pipeline.user.yaml` is affected, and so is every consumer.

## Scope (PO decision 2026-11-21)

Move every Antigravity cell:

| Model | Cells |
|---|---|
| `gemini-4-carbon-high` | epic and feature design phases, advisory |
| `gemini-4-neon-high` | execution phases, mini phases, deep, test_author, readiness, the expected review value |
| `gemini-4-hydrogen-high` | implement (effort high) |
| `gemini-4-hydrogen-low` | mechanic |
| `gemini-4-hydrogen-medium` | read |

The same package also covers:

- **The pin migration:** a migration for this repository's and every consumer's `pipeline.user.yaml` pin and route cells.
- **The model-family checks:** `tierOf` and the model-family authority (`lib/model-family-authority.mjs` `nativeTier`) must know the Gemini 4 families. So must the native projection in `lib/model-role-route-source.mjs`.
- **Other places that name a model:** `APPROVED_IMPLEMENT_MODEL` in `scripts/elephant-agy-implementation-dispatch.mjs` and the Gemini 4 rows in `config/model-list-prices.json` (low confidence, marked as estimates).
- **Docs:** the Antigravity docs, including `references/antigravity-native-dispatch.md`.

Decisions recorded with the scope:

- **Main session:** the PO uses Carbon for the main session (the effective lever on Antigravity).
- **Orchestrator:** not used for any Pipeline role, because two mixed models break the role/model attribution. Revisit as a check point.
- **Model ids:** take them only from a fresh `agy models` readback, never from this item.

## Observed in a greenfield run (2026-11-21)

An Antigravity greenfield on candidate 33 reported `agy-native-child-model-mismatch` for `goldfish-implementor` resolved to `gemini-4-hydrogen-tiered-high` on four Goldfish (finding F4a of `2026-11-21-antigravity-greenfield-findings-for-candidate-34`). This is the `tierOf` gap above: the host already runs Gemini 4 children, so the build must teach the child check the Gemini 4 families.

## Done when

Every Antigravity cell names a model that `agy models` lists. A pinned project migrates without a manual edit, including one with an open Critic split packet. A Gemini 4 child is recorded as a match or tier match, not as a mismatch. The PO accepts the behaviour.
