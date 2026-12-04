// SPDX-License-Identifier: SUL-1.0
// Public consumer qualification with the Source aggregate approval and State writer.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import * as fixture from './architecture-prospective-materialization.fixture.mjs';
import { inspectArchitectureEntryReadiness } from './architecture-entry-readiness.mjs';
import { architectureCommitStep, inspectArchitectureDesign, inspectClosedFeatureArchitecture } from './architecture-design.mjs';
import * as writerCommit from './writer-commit-capability.mjs';
import { observeArchitectureAdoptionOrientation } from './architecture-adoption-orientation.mjs';
import { checkPlanningAdoptionDisposition, resolveAdoptionState } from '../scripts/architecture-adoption.mjs';

const readiness = f => inspectArchitectureEntryReadiness({ rootDir: f.dir, taskScope: fixture.PLAN,
  deps: { readCheckpointArchitectureDebt: () => ({ ok: true, debt: [], resolvedDebt: [] }) } });
// The fixture joins every console channel into `text`, and the State writer prints its "next step" commit guidance on a second line
// after the JSON result (the writer commit capability); the JSON result is the one line that starts with a brace.
const jsonOutput = result => JSON.parse(result.text.split('\n').find(line => line.startsWith('{')));
const actionIsMaterializer = value => value?.kind === 'command'
  && value.argv?.at(-1) === 'materialize-architecture'
  && value.expected?.schema === 'pipeline.architecture-design-materialization.v1';

test('G27-PUBLIC-001 approved original Greenfield package routes through public readiness and State materializer', () => {
  const f = fixture.makeAggregateFixture({ stage: 'approved-unmaterialized' });
  const before = readiness(f);
  assert.equal(before.status, 'blocked', JSON.stringify(before));
  assert.equal(before.code, 'ARCHITECTURE-MATERIALIZATION-REQUIRED');
  assert(actionIsMaterializer(before.nextAction), JSON.stringify(before.nextAction));
  assert.equal(before.nextAction.mutation, true);
  assert.equal(before.nextAction.requiresConfirmation, false);
  const publicInspect = fixture.invoke(f, ['inspect']);
  assert.equal(publicInspect.status, 0, publicInspect.text);
  const projectedAction = JSON.parse(publicInspect.text).nextAction;
  assert(actionIsMaterializer(projectedAction), JSON.stringify(projectedAction));
  assert.equal(existsSync(join(f.dir, 'architecture/design-materialization.json')), false);
  const executed = fixture.invoke(f, before.nextAction.argv.slice(1));
  assert.equal(executed.status, 0, executed.text);
  assert.equal(jsonOutput(executed).status, 'materialized');
  const design = inspectArchitectureDesign(f.dir);
  assert.equal(design.ok, true, JSON.stringify(design));
  assert.equal(design.status, 'materialized');
  assert.equal(readiness(f).artifacts.map.status, 'current');
  assert(existsSync(join(f.dir, 'architecture/design-materialization.json')));
  assert(existsSync(join(f.dir, f.outputPaths[0])));
});

test('G27-PUBLIC-002 presented but unapproved package cannot route to materialization or write outputs', () => {
  const f = fixture.makeAggregateFixture({ stage: 'presented' });
  const before = readiness(f);
  assert.equal(before.status, 'blocked');
  assert.equal(actionIsMaterializer(before.nextAction), false);
  const invoked = fixture.invoke(f, ['materialize-architecture']);
  assert.notEqual(invoked.status, 0);
  assert.equal(existsSync(join(f.dir, 'architecture/design-materialization.json')), false);
  assert(f.outputPaths.every(path => !existsSync(join(f.dir, path))));
});

test('G27-PUBLIC-003 approved package with stale PRD bytes refuses materialization and leaves scaffold intact', () => {
  const f = fixture.makeAggregateFixture({ stage: 'approved-unmaterialized' });
  // W3-P2: approve-plan already published the chosen ADR outputs; the refused materialization leaves them exactly as published and writes no map or receipt.
  const published = f.outputPaths.map(path => readFileSync(join(f.dir, path)));
  writeFileSync(join(f.dir, fixture.PLAN), Buffer.concat([readFileSync(join(f.dir, fixture.PLAN)), Buffer.from('\nDrift.\n')]));
  const before = readiness(f);
  assert.equal(before.status, 'blocked');
  assert.equal(actionIsMaterializer(before.nextAction), false);
  assert.notEqual(fixture.invoke(f, ['materialize-architecture']).status, 0);
  assert.equal(existsSync(join(f.dir, 'architecture/design-materialization.json')), false);
  assert.deepEqual(f.outputPaths.map(path => readFileSync(join(f.dir, path))), published);
});

test('G27-PUBLIC-004 existing estate keeps ADR only course and does not synthesize a Greenfield map', () => {
  const f = fixture.makeAggregateFixture({ stage: 'approved-unmaterialized' });
  for (const path of ['architecture/map/index.md', 'architecture/map/inventory.json']) unlinkSync(join(f.dir, path));
  const design = inspectArchitectureDesign(f.dir);
  assert.equal(design.materializationKind, 'prospective-adr-only');
  const before = readiness(f);
  assert.equal(before.status, 'blocked');
  assert(actionIsMaterializer(before.nextAction));
  const executed = fixture.invoke(f, ['materialize-architecture']);
  assert.equal(executed.status, 0, executed.text);
  assert.equal(inspectArchitectureDesign(f.dir).status, 'not-required');
  assert.equal(existsSync(join(f.dir, 'architecture/design-materialization.json')), false);
  assert.equal(existsSync(join(f.dir, 'architecture/map/index.md')), false);
});

test('G27-PUBLIC-005 malformed prospective package is refused by the public route without output', () => {
  const f = fixture.makeAggregateFixture({ stage: 'approved-unmaterialized' });
  const path = f.descriptor.prospectiveArchitecture.path;
  writeFileSync(join(f.dir, path), '{"schema":"pipeline.architecture-prospective-materialization.v1","decisions":"invalid"}\n');
  const before = readiness(f);
  assert.equal(before.status, 'blocked');
  assert.equal(actionIsMaterializer(before.nextAction), false);
  assert.notEqual(fixture.invoke(f, ['materialize-architecture']).status, 0);
  assert.equal(existsSync(join(f.dir, 'architecture/design-materialization.json')), false);
});

test('G27-PUBLIC-006 rebinding approved State to a different physical root is refused', () => {
  const source = fixture.makeAggregateFixture({ stage: 'approved-unmaterialized' });
  const target = fixture.makeAggregateFixture({ stage: 'approved-unmaterialized' });
  writeFileSync(join(target.dir, fixture.stateRelative(target)), fixture.rawState(source));
  const before = readiness(target);
  assert.equal(before.status, 'blocked');
  assert.equal(actionIsMaterializer(before.nextAction), false);
  assert.notEqual(fixture.invoke(target, ['materialize-architecture']).status, 0);
  assert.equal(existsSync(join(target.dir, 'architecture/design-materialization.json')), false);
});

test('G20-36 materialize-architecture names the exact commit step while the materialized architecture is uncommitted', () => {
  const f = fixture.makeAggregateFixture({ stage: 'approved-unmaterialized' });
  const executed = fixture.invoke(f, ['materialize-architecture']);
  assert.equal(executed.status, 0, executed.text);
  const output = jsonOutput(executed);
  assert.equal(output.status, 'materialized');
  assert(output.uncommittedPaths.includes('architecture/design-materialization.json'), JSON.stringify(output.uncommittedPaths));
  assert(output.uncommittedPaths.every(path => !path.includes('\\')), 'repository-relative paths');
  // The prose commit step is `commitStep`; `nextAction` stays reserved for the structured action guided drivers execute.
  // C75 O1 R-8 (QG-04, restated in place: since C75 L2 the step is the pipeline-owned commit route, `commit-pipeline-owned.mjs --root <root> --agent`, which commits exactly the files the writer recorded;
  // the former hand route `git add` / `git commit -F ...writer-output.txt` and its stage-0 trailer text are gone from the step, and the command is still a full ready route, not "the project's commit route").
  assert.match(output.commitStep, /commit-pipeline-owned\.mjs --root \S+ --agent/u);
  assert.match(output.commitStep, /commit/u);
  assert.equal(/git add --|git commit -F/u.test(output.commitStep), false, output.commitStep);
  assert.equal(output.commitStep.includes("project's commit route"), false, output.commitStep);
  assert.equal(output.commitStep.includes('"Dispatch: stage-0 (elephant)"') || output.commitStep.includes('"Dispatch: design (elephant)"'), false, output.commitStep);
  assert.equal(output.nextAction, undefined, 'no prose nextAction for a guided driver to stop on');
  fixture.git(f, 'add', '--', ...output.uncommittedPaths);
  fixture.git(f, 'commit', '-q', '-m', 'docs(architecture): commit the materialized architecture\n\nDispatch: stage-0 (elephant)\nAI-Assisted: true');
  assert.deepEqual(architectureCommitStep(f.dir), { uncommittedPaths: [], commitStep: null });
});

// C75 Z (PO tile 2026-12-03): the C73 S5d case that measured the hand `git add` / `git commit` route `writerCommitRoute` is retired with the export it measured. Since C75 L2 the architecture
// commit step is the one command `commit-pipeline-owned.mjs --agent` (pinned above), nothing called `writerCommitRoute`, and the stage-0 bound itself (lib/stage0-commit-footprint.mjs) is unchanged.
// What stays pinned: the dead export is gone, and the two commit routes that have callers are still exported.
test('C75 Z the unused writerCommitRoute export is gone; pipelineOwnedCommitRoute and writerCommitSteps remain', () => {
  assert.equal(writerCommit.writerCommitRoute, undefined, 'no caller since C75 L2: the export is removed');
  assert.equal(typeof writerCommit.pipelineOwnedCommitRoute, 'function');
  assert.equal(typeof writerCommit.writerCommitSteps, 'function');
  assert.match(writerCommit.pipelineOwnedCommitRoute({ script: 'commit-pipeline-owned.mjs', rootDir: '/root' }), /commit-pipeline-owned\.mjs --root \/root --agent/u);
  assert.equal(writerCommit.writerCommitSteps(['a.md'], 'docs: x').length, 3);
});

function closeFeatureInState(f) {
  const statePath = join(f.dir, fixture.stateRelative(f));
  const { activeFeature, planApproval, ...rest } = JSON.parse(readFileSync(statePath, 'utf8'));
  assert(activeFeature?.id && planApproval);
  writeFileSync(statePath, JSON.stringify({ ...rest, planApproved: false, closedFeatures: [{ id: activeFeature.id, planPath: activeFeature.planPath }] }, null, 2));
}

test('CGF-30 a feature close does not turn the accepted architecture into adoption-required, and grants no new authority', () => {
  const f = fixture.makeAggregateFixture({ stage: 'approved-unmaterialized' });
  const executed = fixture.invoke(f, ['materialize-architecture']);
  assert.equal(executed.status, 0, executed.text);
  closeFeatureInState(f);
  const receipt = JSON.parse(readFileSync(join(f.dir, 'architecture/design-materialization.json'), 'utf8'));
  const adoption = resolveAdoptionState(f.dir);
  assert.equal(adoption.state, 'approved-scoped', JSON.stringify(adoption));
  assert.equal(adoption.decisionRef, `approved-design-package:${receipt.designSha256}`);
  assert.equal(adoption.closedFeature, receipt.featureId);
  assert.equal(observeArchitectureAdoptionOrientation({ rootDir: f.dir }).status, 'decision-recorded');
  assert.equal(checkPlanningAdoptionDisposition(f.dir, fixture.PLAN).ok, false, 'the planning gate still needs an approval in force');
  writeFileSync(join(f.dir, fixture.PLAN), Buffer.concat([readFileSync(join(f.dir, fixture.PLAN)), Buffer.from('\nDrift.\n')]));
  assert.equal(resolveAdoptionState(f.dir).state, 'adoption-required', 'an edited plan no longer names the accepted design');
});

test('CGF-30 a drifted target or an unclosed receipt keeps adoption-required after the approval is gone', () => {
  const drifted = fixture.makeAggregateFixture({ stage: 'approved-unmaterialized' });
  assert.equal(fixture.invoke(drifted, ['materialize-architecture']).status, 0);
  const receipt = JSON.parse(readFileSync(join(drifted.dir, 'architecture/design-materialization.json'), 'utf8'));
  closeFeatureInState(drifted);
  writeFileSync(join(drifted.dir, receipt.targets[0].path), Buffer.concat([readFileSync(join(drifted.dir, receipt.targets[0].path)), Buffer.from('\ndrift\n')]));
  assert.equal(inspectClosedFeatureArchitecture(drifted.dir).code, 'ARCHITECTURE-DESIGN-ARTIFACT-DRIFT');
  assert.deepEqual(inspectClosedFeatureArchitecture(drifted.dir).driftedTargets.map((target) => target.path), [receipt.targets[0].path], 'only the file that really drifted is named');
  assert.equal(resolveAdoptionState(drifted.dir).state, 'adoption-required');
  assert.match(resolveAdoptionState(drifted.dir).rationale, /no longer matches the closed feature's approved design/u, 'a drifted map must not read as no architecture at all');

  const unclosed = fixture.makeAggregateFixture({ stage: 'approved-unmaterialized' });
  assert.equal(fixture.invoke(unclosed, ['materialize-architecture']).status, 0);
  assert.equal(inspectClosedFeatureArchitecture(unclosed.dir).code, 'ARCHITECTURE-DESIGN-APPROVAL-IN-FORCE');
  closeFeatureInState(unclosed);
  const statePath = join(unclosed.dir, fixture.stateRelative(unclosed));
  writeFileSync(statePath, JSON.stringify({ ...JSON.parse(readFileSync(statePath, 'utf8')), closedFeatures: [] }, null, 2));
  assert.equal(inspectClosedFeatureArchitecture(unclosed.dir).code, 'ARCHITECTURE-DESIGN-RECEIPT-STALE');
});

test('G27-PUBLIC-007 wrong source root has no Greenfield materialization authority', () => {
  const f = fixture.makeAggregateFixture({ stage: 'approved-unmaterialized' });
  const wrongRoot = join(f.dir, 'scratch', 'wrong-root');
  const result = inspectArchitectureEntryReadiness({ rootDir: wrongRoot, taskScope: fixture.PLAN });
  assert.equal(result.status, 'blocked');
  assert.equal(actionIsMaterializer(result.nextAction), false);
  assert.equal(existsSync(join(f.dir, 'architecture/design-materialization.json')), false);
});
