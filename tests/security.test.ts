import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { makeEngine, decision, RUN_TESTS, SOURCE_READ, FIX_EDITS, actor, ACTOR_TOKENS } from './helpers.ts';
import { authenticate, AuthorizationError } from '../src/security/actors.ts';
import { ownershipFor } from '../src/security/governance.ts';
import { loadGovernance } from '../src/security/governance.ts';

const PROBLEM = 'Collected cash on the dashboard does not match the finance ledger.';

const PATCH_PATH = [
  decision(RUN_TESTS),
  decision(SOURCE_READ),
  decision(
    { type: 'update_state' },
    {
      evidenceIds: ['E1', 'E2'],
      hypotheses: [{ id: null, statement: 'Collected cash books amount due and counts reversed rows.', status: 'supported', confidence: 0.9, evidenceIds: ['E1', 'E2'] }],
    },
  ),
  decision({ type: 'propose_patch', hypothesisId: 'H1', targetFile: 'src/aggregate.ts', summary: 'Book amount paid on non-reversed rows.', edits: FIX_EDITS }),
];

/** Runs a workflow to the point where a finance patch awaits approval. */
async function awaitingApproval(requester = 'requester') {
  const engine = makeEngine([...PATCH_PATH]);
  const { orchestrator: orch, db, sandboxRoot } = engine;
  const wf = orch.start(PROBLEM, actor(db, requester));
  const state = await orch.run(wf.id);
  assert.equal(state.status, 'awaiting_approval', state.escalationReason ?? '');
  const approval = orch.store.pendingApproval(wf.id)!;
  return { ...engine, wf, approval, sandboxRoot };
}

const code = (p: Promise<unknown> | (() => unknown)) =>
  (typeof p === 'function' ? Promise.resolve().then(p) : p).then(
    () => assert.fail('expected an AuthorizationError'),
    (err: unknown) => {
      assert.ok(err instanceof AuthorizationError, `expected AuthorizationError, got ${String(err)}`);
      return err.code;
    },
  );

test('approval requires an authenticated actor', async () => {
  const { orchestrator, wf, approval, db } = await awaitingApproval();
  assert.equal(authenticate(db, 'not-a-token'), null);
  assert.equal(authenticate(db, ''), null);
  assert.equal(await code(orchestrator.approve(wf.id, approval.id, null)), 'unauthenticated');
  assert.equal(orchestrator.store.getApproval(wf.id, approval.id).status, 'pending');
});

test('a role other than the one the ownership domain requires cannot approve a finance metric change', async () => {
  const { orchestrator, wf, approval, db } = await awaitingApproval();
  assert.equal(await code(orchestrator.approve(wf.id, approval.id, actor(db, 'engineer'))), 'forbidden');
  assert.equal(await code(orchestrator.approve(wf.id, approval.id, actor(db, 'compliance'))), 'forbidden');
  assert.equal(orchestrator.store.getApproval(wf.id, approval.id).status, 'pending', 'denied approvals stay pending');
  assert.equal(orchestrator.store.getWorkflow(wf.id).status, 'awaiting_approval');
  const denials = orchestrator.audit.list(wf.id).filter((e) => e.type === 'approval.denied');
  assert.equal(denials.length, 2);
  assert.equal(denials[0]!.payload.code, 'forbidden');
});

test('the requester cannot approve their own workflow, even with the right role', async () => {
  const { orchestrator, wf, approval, db } = await awaitingApproval('finance-ops');
  assert.equal(await code(orchestrator.approve(wf.id, approval.id, actor(db, 'finance-ops'))), 'self_approval');
  assert.equal(orchestrator.store.getApproval(wf.id, approval.id).status, 'pending');
});

test('the correct role approves; the patch is applied and the approval is consumed', async () => {
  const { orchestrator, wf, approval, db, sandboxRoot } = await awaitingApproval();
  const state = await orchestrator.approve(wf.id, approval.id, actor(db, 'finance-ops'), 'ok');
  assert.equal(state.status, 'running');
  const a = orchestrator.store.getApproval(wf.id, approval.id);
  assert.equal(a.status, 'approved');
  assert.equal(a.decidedRole, 'finance_ops');
  assert.ok(a.consumedAt);
  assert.match(readFileSync(path.join(sandboxRoot, 'src/aggregate.ts'), 'utf8'), /totalCollectedCents \+= t\.amount_paid_cents/);
});

test('replay: a second decision on the same approval is refused', async () => {
  const { orchestrator, wf, approval, db } = await awaitingApproval();
  await orchestrator.approve(wf.id, approval.id, actor(db, 'finance-ops'));
  assert.equal(await code(orchestrator.approve(wf.id, approval.id, actor(db, 'finance-ops'))), 'replay');
  assert.equal(await code(() => orchestrator.reject(wf.id, approval.id, actor(db, 'finance-ops'))), 'replay');
});

test('a workflow that changed after the approval was requested makes the approval stale and expired', async () => {
  const { orchestrator, wf, approval, db } = await awaitingApproval();
  orchestrator.store.bumpVersion(wf.id);
  assert.equal(await code(orchestrator.approve(wf.id, approval.id, actor(db, 'finance-ops'))), 'stale');
  assert.equal(orchestrator.store.getApproval(wf.id, approval.id).status, 'expired');
  assert.equal(orchestrator.store.getWorkflow(wf.id).status, 'running');
});

test('the patch is not applied when its hash differs from the approved hash', async () => {
  const { orchestrator, wf, approval, db, sandboxRoot } = await awaitingApproval();
  const patch = orchestrator.store.getPatch(wf.id, approval.patchId);
  orchestrator.store.updatePatch(wf.id, patch.id, { resultSha256: 'f'.repeat(64) });
  assert.equal(await code(orchestrator.approve(wf.id, approval.id, actor(db, 'finance-ops'))), 'hash_mismatch');
  assert.equal(orchestrator.store.getApproval(wf.id, approval.id).status, 'pending');
  assert.doesNotMatch(readFileSync(path.join(sandboxRoot, 'src/aggregate.ts'), 'utf8'), /totalCollectedCents \+= t\.amount_paid_cents/, 'nothing applied');
});

test('a rejected patch is never applied, and the workflow resumes without it', async () => {
  const { orchestrator, wf, approval, db, sandboxRoot } = await awaitingApproval();
  assert.equal(await code(() => orchestrator.reject(wf.id, approval.id, actor(db, 'engineer'))), 'forbidden');
  orchestrator.reject(wf.id, approval.id, actor(db, 'finance-ops'), 'not this way');
  assert.equal(orchestrator.store.getPatch(wf.id, approval.patchId).status, 'rejected');
  assert.doesNotMatch(readFileSync(path.join(sandboxRoot, 'src/aggregate.ts'), 'utf8'), /totalCollectedCents \+= t\.amount_paid_cents/);
});

test('approval requirement comes from the ownership domain: longest prefix wins', () => {
  const rules = loadGovernance(path.join(import.meta.dirname, '..', 'sandbox', 'collection-dashboard'));
  assert.equal(ownershipFor('src/aggregate.ts', rules).requiredRole, 'finance_ops');
  assert.equal(ownershipFor('src/api.ts', rules).requiredRole, 'engineer');
  assert.equal(ownershipFor('policies/calling-hours.md', rules).requiredRole, 'compliance');
  assert.equal(ownershipFor('README.md', rules).domain, 'unowned');
});

test('seeded tokens authenticate to the expected roles', async () => {
  const { db } = makeEngine([]);
  assert.equal(authenticate(db, ACTOR_TOKENS['compliance'])?.role, 'compliance');
  assert.equal(authenticate(db, ACTOR_TOKENS['administrator'])?.role, 'administrator');
});
