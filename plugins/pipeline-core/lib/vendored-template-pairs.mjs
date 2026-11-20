// SPDX-License-Identifier: SUL-1.0
/**
 * The vendored dispatch-template pairs (canonical -> vendored), one per file in
 * `templates/prompts`, exactly as the source checkout's vendored-canon generator writes them.
 * Pure: a directory listing under `rootDir`, no other input. It lives in the plugin lib so that
 * both the generator (which may depend on the plugin) and the plugin's own
 * `scripts/check-vendored-template-sync.mjs` can use it without the plugin importing source-checkout code.
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";

export const TEMPLATE_PROMPTS_DIR = "templates/prompts";
const VENDOR_PREFIX = "plugins/pipeline-core/";

export function vendoredTemplatePairs(rootDir) {
  return readdirSync(join(rootDir, ...TEMPLATE_PROMPTS_DIR.split("/")), { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => `${TEMPLATE_PROMPTS_DIR}/${entry.name}`)
    .sort()
    .map((origin) => ({ name: origin.split("/").pop(), canonical: origin, vendored: `${VENDOR_PREFIX}${origin}` }));
}
