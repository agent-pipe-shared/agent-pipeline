// SPDX-License-Identifier: SUL-1.0
// Moved verbatim from scripts/check-spec-retention.mjs (candidate 33, slice C33-L3PB2); the script re-exports it so that every export name keeps its home.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = new URL(".", import.meta.url);

export const DEFAULT_ROOT = resolve(fileURLToPath(new URL("../../../", HERE)));

export const INVENTORY_SCHEMA = "pipeline.spec-retention.v2";

export const ARCHIVE_SCHEMA = "pipeline.spec-retention-archive.v2";

export const LEGACY_INVENTORY_SCHEMA = "pipeline.spec-retention.v1";

export const LEGACY_ARCHIVE_SCHEMA = "pipeline.spec-retention-archive.v1";
