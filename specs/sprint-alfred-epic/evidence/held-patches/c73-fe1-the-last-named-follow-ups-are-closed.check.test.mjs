// C73 FE1 (closest accepted criterion AC-264): the held patch exists and touches only the named files. It is a delta on the c73-int2 head, so it is not applied to this checkout here.
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c73-fe1-the-last-named-follow-ups-are-closed.patch");
const ALLOWED = [
  /^plugins\/pipeline-core\/lib\/guard\/write-scope\.mjs$/u,
  /^harness\/guard-split-map\.json$/u,
  /^plugins\/pipeline-core\/scripts\/critic-dispatch-preflight\.mjs$/u,
  /^plugins\/pipeline-core\/lib\/[A-Za-z0-9._-]+\.mjs$/u,
  /^plugins\/pipeline-core\/scripts\/[A-Za-z0-9._-]+\.mjs$/u,
  /^harness\/config\/verify-case-completion-augmentations\.v1\.json$/u,
];

test("C73-FE1 the held patch exists and is not empty", () => {
  assert.equal(existsSync(PATCH), true);
  assert.ok(statSync(PATCH).size > 0);
});

test("C73-FE1 the held patch touches only the named files and never the pins folder", () => {
  const files = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].map((match) => match[2]);
  assert.ok(files.length > 0, "the patch names at least one file");
  for (const file of files) {
    assert.ok(ALLOWED.some((pattern) => pattern.test(file)), `${file} is inside the named scope`);
    assert.ok(!file.startsWith("plugins/pipeline-core/lib/pins/"), `${file} is not in the pins folder`);
  }
  for (const needed of ["plugins/pipeline-core/lib/guard/write-scope.mjs", "harness/guard-split-map.json", "plugins/pipeline-core/scripts/critic-round-cli.mjs", "plugins/pipeline-core/lib/critic-round.mjs", "plugins/pipeline-core/lib/native-goldfish-host-parallel-stops.test.mjs"]) {
    assert.ok(files.includes(needed), `${needed} is part of the patch`);
  }
});
