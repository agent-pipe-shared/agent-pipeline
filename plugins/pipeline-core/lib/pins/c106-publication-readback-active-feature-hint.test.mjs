// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { recordPublicationReadback } from "../../scripts/publication-readback.mjs";

const DESTINATION = "refs/heads/main";

function fixture(run) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "c106-prb-hint-")));
  const root = join(base, "work");
  const bare = join(base, "remote.git");
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
  try {
    execFileSync("git", ["init", "-q", "--bare", bare]);
    execFileSync("git", ["init", "-q", root]);
    git("config", "user.name", "Fixture");
    git("config", "user.email", "fixture@example.invalid");
    const commit = (name) => {
      writeFileSync(join(root, name), `${name}\n`);
      git("add", name);
      git("commit", "-qm", name);
      return git("rev-parse", "HEAD");
    };
    const head = commit("one.txt");
    git("remote", "add", "publish", bare);
    git("push", "-q", "publish", `HEAD:${DESTINATION}`);
    run({ root, git, commit, head });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

test("C106-S2 (CX-13a): confirmed readback attaches activeFeatureCloseHint from project/pipeline-state.json or .claude/pipeline-state.json", () => {
  fixture((ctx) => {
    mkdirSync(join(ctx.root, "project"), { recursive: true });
    writeFileSync(join(ctx.root, "project/pipeline-state.json"), JSON.stringify({
      schema: "pipeline.state.v1",
      activeFeature: { id: "feat-open", phase: "implementation" },
    }));
    const res = recordPublicationReadback({ root: ctx.root, remote: "publish", destination: DESTINATION });
    assert.equal(res.exitCode, 0);
    assert.equal(res.result.status, "confirmed");
    assert.deepEqual(res.result.activeFeatureCloseHint, {
      active: true,
      featureId: "feat-open",
      phase: "implementation",
      nextStep: 'Active feature "feat-open" is still open in Pipeline State after remote publication readback; close it with finish-feature.mjs --one-shot before starting a new feature or mini plan (otherwise prepare-mini-plan/set-feature refuses with MINI-PLAN-ACTIVE-FEATURE-CONFLICT).',
    });
  });

  fixture((ctx) => {
    mkdirSync(join(ctx.root, ".claude"), { recursive: true });
    writeFileSync(join(ctx.root, ".claude/pipeline-state.json"), JSON.stringify({
      schema: "pipeline.state.v0",
      activeFeature: { id: "feat-legacy" },
    }));
    const res = recordPublicationReadback({ root: ctx.root, remote: "publish", destination: DESTINATION });
    assert.equal(res.exitCode, 0);
    assert.equal(res.result.status, "confirmed");
    assert.equal(res.result.activeFeatureCloseHint?.active, true);
    assert.equal(res.result.activeFeatureCloseHint?.featureId, "feat-legacy");
    assert.equal(res.result.activeFeatureCloseHint?.phase, null);
    assert.match(res.result.activeFeatureCloseHint?.nextStep ?? "", /MINI-PLAN-ACTIVE-FEATURE-CONFLICT/u);
  });
});

test("C106-S2 (CX-13a): activeFeatureCloseHint is omitted when closed, non-confirmed, failed, or state is unreadable", () => {
  fixture((ctx) => {
    mkdirSync(join(ctx.root, "project"), { recursive: true });
    writeFileSync(join(ctx.root, "project/pipeline-state.json"), JSON.stringify({ activeFeature: null }));
    const closed = recordPublicationReadback({ root: ctx.root, remote: "publish", destination: DESTINATION });
    assert.equal(closed.exitCode, 0);
    assert.equal(Object.hasOwn(closed.result, "activeFeatureCloseHint"), false);

    writeFileSync(join(ctx.root, "project/pipeline-state.json"), "{bad json");
    const malformed = recordPublicationReadback({ root: ctx.root, remote: "publish", destination: DESTINATION });
    assert.equal(malformed.exitCode, 0);
    assert.equal(malformed.result.status, "confirmed");
    assert.equal(Object.hasOwn(malformed.result, "activeFeatureCloseHint"), false);

    writeFileSync(join(ctx.root, "project/pipeline-state.json"), JSON.stringify({ activeFeature: { id: "feat-open", phase: "implementation" } }));
    ctx.commit("two.txt");
    const ahead = recordPublicationReadback({ root: ctx.root, remote: "publish", destination: DESTINATION });
    assert.equal(ahead.exitCode, 0);
    assert.equal(ahead.result.status, "local-ahead");
    assert.equal(Object.hasOwn(ahead.result, "activeFeatureCloseHint"), false);

    const failed = recordPublicationReadback({ root: ctx.root, remote: "nope", destination: DESTINATION });
    assert.equal(failed.exitCode, 1);
    assert.equal(Object.hasOwn(failed.result, "activeFeatureCloseHint"), false);
  });
});
