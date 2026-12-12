import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { makeEngine, decision, RUN_TESTS, SOURCE_READ, FIX_EDITS, actor } from './helpers.ts';
import { runTestSuite } from '../src/tools/test-runner.ts';

const PROBLEM = 'Collected cash on the dashboard does not match the finance ledger.';

test('end to end: investigate, propose a fix, approve it, and finish with a passing suite', async () => {
  const hypothesisStatement = 'Collected cash books amount due instead of amount paid and counts reversed rows.';
  const { orchestrator, llm, sandboxRoot, db } = makeEngine([
    decision(RUN_TESTS),
    decision(SOURCE_READ),
    decision(
      { type: 'update_state' },
      {
        evidenceIds: ['E1', 'E2'],
        classification: { label: 'metric definition defect', confidence: 0.9, rationale: 'Code contradicts the collection metrics policy.' },
        facts: [
          { key: 'collected_basis', value: 'amount_due_cents on paid rows', source: 'evidence', stakeholder: null, evidenceIds: ['E2'] },
        ],
        hypotheses: [
          { id: null, statement: hypothesisStatement, status: 'supported', confidence: 0.9, evidenceIds: ['E1', 'E2'] },
        ],
      },
    ),
    decision({ type: 'propose_patch', hypothesisId: 'H1', targetFile: 'src/aggregate.ts', summary: 'Book amount paid on non-reversed rows.', edits: FIX_EDITS }),
    decision({ type: 'finish', summary: 'Collected cash now uses amount paid and excludes reversals; suite passes.' }),
  ]);

  const wf = orchestrator.start(PROBLEM, actor(db, 'requester'));
  let state = await orchestrator.run(wf.id);
  assert.equal(state.status, 'awaiting_approval');

  const approval = orchestrator.store.pendingApproval(wf.id);
  assert.ok(approval, 'a pending approval must exist before anything is applied');
  const before = readFileSync(path.join(sandboxRoot, 'src/aggregate.ts'), 'utf8');
  assert.match(before, /amount_due_cents;\n\s+collectedByRegion/, 'real sandbox is untouched before approval');

  state = await orchestrator.approve(wf.id, approval.id, actor(db, 'finance-ops'), 'looks right');
  assert.equal(state.status, 'running');
  const patch = orchestrator.store.getPatch(wf.id, approval.patchId);
  assert.equal(patch.status, 'applied');

  state = await orchestrator.run(wf.id);
  assert.equal(state.status, 'completed');
  assert.equal(llm.remaining, 0);

  const after = await runTestSuite(sandboxRoot);
  assert.equal(after.ok, true, 'regression suite passes on the patched sandbox');

  const audit = orchestrator.audit.verify();
  assert.equal(audit.ok, true, 'audit chain is intact');
  const types = orchestrator.audit.list(wf.id).map((e) => e.type);
  assert.ok(types.includes('approval.approved') && types.includes('patch.applied') && types.includes('workflow.completed'));
});

test('an invalid decision is rejected with reasons, repaired, and the step succeeds', async () => {
  const { orchestrator, llm, db } = makeEngine([
    decision({ type: 'propose_patch', hypothesisId: 'H9', targetFile: 'src/aggregate.ts', summary: 'Patch against a hypothesis that does not exist.', edits: FIX_EDITS }),
    decision({ type: 'update_state' }, { evidenceIds: ['E7'] }),
    decision({ type: 'escalate', reason: 'Testing the repair path; stopping here.' }),
  ], { maxRepairAttempts: 2 });

  const wf = orchestrator.start(PROBLEM, actor(db, 'requester'));
  const state = await orchestrator.run(wf.id);
  assert.equal(state.status, 'escalated');
  assert.equal(llm.remaining, 0);

  const decisions = orchestrator.store.listDecisions(wf.id);
  assert.deepEqual(
    decisions.map((d) => d.accepted),
    [false, false, true],
    'two rejections (hypothesis missing, evidence unknown) then one accepted decision',
  );
  const rejected = orchestrator.store.listDecisions(wf.id).filter((d) => !d.accepted).map((d) => d.rejectionReason ?? '');
  assert.match(rejected[0]!, /H9/);
  assert.match(rejected[1]!, /unknown evidence id E7/);
});

test('repeated failures escalate instead of looping', async () => {
  const { orchestrator, llm, db } = makeEngine(['not json', 'still not json'], { maxRepairAttempts: 0, maxConsecutiveFailures: 2 });
  const wf = orchestrator.start(PROBLEM, actor(db, 'requester'));
  const state = await orchestrator.run(wf.id);
  assert.equal(state.status, 'escalated');
  assert.match(state.escalationReason ?? '', /2 consecutive failures/);
  assert.equal(llm.remaining, 0);
  assert.equal(orchestrator.audit.verify().ok, true);
});

test('a question pauses the workflow until a human answers, then it resumes', async () => {
  const { orchestrator, db } = makeEngine([
    decision({
      type: 'ask_user',
      questions: [{ field: 'stakeholder_basis', text: 'Should collected cash include partial payments?', purpose: 'Metric definition' }],
    }),
    decision({ type: 'finish', summary: 'Answered by the user; nothing left to change in the dashboard.' }),
  ]);
  const wf = orchestrator.start(PROBLEM, actor(db, 'requester'));
  let state = await orchestrator.run(wf.id);
  assert.equal(state.status, 'awaiting_user');

  state = orchestrator.answer(wf.id, 'Yes, count what was actually received.');
  assert.equal(state.status, 'running');
  state = await orchestrator.run(wf.id);
  assert.equal(state.status, 'completed');
});

test('a validated patch waits for approval and never touches the real sandbox', async () => {
  const { orchestrator, sandboxRoot, db } = makeEngine([
    decision(RUN_TESTS),
    decision(
      { type: 'update_state' },
      { evidenceIds: ['E1'], hypotheses: [{ id: null, statement: 'Reversed rows are counted as collected.', status: 'supported', confidence: 0.8, evidenceIds: ['E1'] }] },
    ),
    decision({ type: 'propose_patch', hypothesisId: 'H1', targetFile: 'src/aggregate.ts', summary: 'Exclude reversed rows and use amount paid.', edits: FIX_EDITS }),
  ]);
  const wf = orchestrator.start(PROBLEM, actor(db, 'requester'));
  const state = await orchestrator.run(wf.id);
  assert.equal(state.status, 'awaiting_approval');
  const source = readFileSync(path.join(sandboxRoot, 'src/aggregate.ts'), 'utf8');
  assert.match(source, /totalCollectedCents \+= t\.amount_due_cents/);
});
