// SPDX-License-Identifier: SUL-1.0
// C66 TE2 check: the held patch exists, is non-empty and touches only the two briefed files.
// It does not apply the patch (it is a delta on c66-te1; see the notes for the apply order).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const patchPath = fileURLToPath(new URL('./c66-te2-unfilled-template-markers.patch', import.meta.url));
const ALLOWED = ['plugins/pipeline-core/lib/plan-handoff-readiness.mjs', 'plugins/pipeline-core/scripts/pipeline-state.test.mjs'];

test('the patch is non-empty and touches only the briefed files', () => {
  const patch = readFileSync(patchPath, 'utf8');
  assert.ok(patch.length > 0, 'patch is empty');
  const touched = [...new Set([...patch.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]))].sort();
  assert.deepEqual(touched, [...ALLOWED].sort());
});
