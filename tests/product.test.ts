import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine, decision, RUN_TESTS, SOURCE_READ, FIX_EDITS, actor } from './helpers.ts';
import { ProductService } from '../src/product/product.ts';
import { AuthorizationError } from '../src/security/actors.ts';

const PROBLEM = 'Collected cash on the dashboard does not match the finance ledger.';
const REQ = { key: 'collected_cash_definition', statement: 'Collected cash equals amount paid on non-reversed rows.', acceptance: ['Dashboard total equals policy total on seeded data'], metrics: ['zero mismatches on the ledger reconciliation fixture'], alternatives: ['Count invoiced amount (rejected: breaks policy)'] };

function setup() {
  const engine = makeEngine([]);
  const svc = new ProductService(engine.db, engine.orchestrator.store, engine.orchestrator.audit, engine.config.sandboxRoot);
  const wf = engine.orchestrator.start(PROBLEM, actor(engine.db, 'requester'));
  return { ...engine, svc, wf };
}

test('requirements are versioned, need acceptance and metrics, and approval supersedes the older approved version', () => {
  const { svc, wf, db } = setup();
  assert.throws(() => svc.addRequirement(wf.id, { ...REQ, acceptance: [] }, actor(db, 'requester')), /acceptance/);
  assert.throws(() => svc.addRequirement(wf.id, { ...REQ, metrics: [] }, actor(db, 'requester')), /metric/);

  const v1 = svc.addRequirement(wf.id, REQ, actor(db, 'requester'));
  assert.equal(v1.version, 1);
  svc.approveRequirement(wf.id, REQ.key, 1, actor(db, 'product-manager'));
  const v2 = svc.addRequirement(wf.id, { ...REQ, statement: 'Collected cash equals amount paid, reversals excluded, by region.' }, actor(db, 'requester'));
  assert.equal(v2.version, 2);
  svc.approveRequirement(wf.id, REQ.key, 2, actor(db, 'finance-ops'));

  const all = svc.requirements(wf.id);
  assert.deepEqual(all.map((r) => r.status), ['superseded', 'approved']);
  assert.equal(svc.currentRequirements(wf.id)[0]?.version, 2);
});

test('the requester cannot approve their own requirement and an engineer cannot approve at all', () => {
  const { svc, wf, db } = setup();
  svc.addRequirement(wf.id, REQ, actor(db, 'requester'));
  assert.throws(() => svc.approveRequirement(wf.id, REQ.key, 1, actor(db, 'requester')), (e: unknown) => e instanceof AuthorizationError && e.code === 'forbidden');
  assert.throws(() => svc.approveRequirement(wf.id, REQ.key, 1, actor(db, 'engineer')), (e: unknown) => e instanceof AuthorizationError && e.code === 'forbidden');
  assert.throws(() => svc.approveRequirement(wf.id, REQ.key, 1, null), (e: unknown) => e instanceof AuthorizationError && e.code === 'unauthenticated');
  assert.equal(svc.requirements(wf.id)[0]?.status, 'draft');
});

test('contradictory requirements open a conflict that a human must answer', () => {
  const { svc, wf, db, orchestrator } = setup();
  svc.flagContradiction(wf.id, 'collected_cash_definition', 'collection_timing', 'Finance counts cash on receipt; Compliance counts it on invoice date.', actor(db, 'product-manager'));
  assert.equal(orchestrator.store.listConflicts(wf.id, true).length, 1);
});

test('tickets carry owner and status, and cannot start while a blocker is open', () => {
  const { svc, wf, db } = setup();
  const blocker = svc.createTicket(wf.id, { title: 'Confirm metric basis with finance', owner: 'finance-ops' }, actor(db, 'product-manager'));
  const fix = svc.createTicket(wf.id, { title: 'Apply aggregate fix', owner: 'engineer', blockedBy: [blocker.id] }, actor(db, 'product-manager'));
  assert.throws(() => svc.setTicketStatus(wf.id, fix.id, 'in_progress', actor(db, 'engineer')), /blocked by T1/);
  assert.throws(() => svc.setTicketStatus(wf.id, blocker.id, 'blocked', actor(db, 'finance-ops')), /must name its blockers/);
  svc.setTicketStatus(wf.id, blocker.id, 'done', actor(db, 'finance-ops'));
  assert.equal(svc.setTicketStatus(wf.id, fix.id, 'in_progress', actor(db, 'engineer')).status, 'in_progress');
  assert.throws(() => svc.setTicketStatus(wf.id, fix.id, 'done', actor(db, 'finance-ops')), (e: unknown) => e instanceof AuthorizationError);
});

test('follow-ups and requester updates persist', () => {
  const { svc, wf, db } = setup();
  const f = svc.addFollowup(wf.id, 'Re-run reconciliation after the fix ships', '2026-12-14T09:00:00Z', actor(db, 'product-manager'));
  assert.equal(svc.pendingFollowups(wf.id).length, 1);
  svc.completeFollowup(wf.id, f.id, actor(db, 'product-manager'));
  assert.equal(svc.pendingFollowups(wf.id).length, 0);
  svc.requesterUpdate(wf.id, 'Fix is in review.', actor(db, 'product-manager'));
  assert.ok(svc.followups(wf.id).length === 1);
});

test('a full resolution is validated against the real suite, confirmed by the requester, and reopened when it fails later', async () => {
  // Drive the real flow: investigate, propose, approve, finish.
  const flow = makeEngine([
    decision(RUN_TESTS),
    decision(SOURCE_READ),
    decision({ type: 'update_state' }, { evidenceIds: ['E1', 'E2'], hypotheses: [{ id: null, statement: 'Collected cash books amount due.', status: 'supported', confidence: 0.9, evidenceIds: ['E1', 'E2'] }] }),
    decision({ type: 'propose_patch', hypothesisId: 'H1', targetFile: 'src/aggregate.ts', summary: 'Book amount paid.', edits: FIX_EDITS }),
    decision({ type: 'finish', summary: 'Fixed and verified.' }),
  ]);
  const flowSvc = new ProductService(flow.db, flow.orchestrator.store, flow.orchestrator.audit, flow.config.sandboxRoot);
  const w = flow.orchestrator.start(PROBLEM, actor(flow.db, 'requester'));
  assert.equal((await flow.orchestrator.run(w.id)).status, 'awaiting_approval');
  const approval = flow.orchestrator.store.pendingApproval(w.id)!;
  await flow.orchestrator.approve(w.id, approval.id, actor(flow.db, 'finance-ops'), 'ok');
  assert.equal((await flow.orchestrator.run(w.id)).status, 'completed');

  const ticket = flowSvc.createTicket(w.id, { title: 'Ship fix', owner: 'engineer' }, actor(flow.db, 'product-manager'));
  flowSvc.setTicketStatus(w.id, ticket.id, 'done', actor(flow.db, 'engineer'));
  const ok = await flowSvc.validateResolution(w.id, actor(flow.db, 'product-manager'));
  assert.equal(ok.status, 'validated', JSON.stringify(ok.checks));
  assert.ok(ok.checks.every((c) => c.ok));

  assert.throws(() => flowSvc.confirmResolution(w.id, actor(flow.db, 'finance-ops')), (e: unknown) => e instanceof AuthorizationError);
  assert.equal(flowSvc.confirmResolution(w.id, actor(flow.db, 'requester')).status, 'confirmed');

  flowSvc.reopen(w.id, 'Dashboard still differs from the ledger for region EU.', actor(flow.db, 'requester'));
  assert.equal(flow.orchestrator.store.getWorkflow(w.id).status, 'running');
  assert.equal(flowSvc.listTickets(w.id)[0]?.status, 'reopened');
  assert.equal(flowSvc.pendingFollowups(w.id).length, 1);
  assert.equal(flowSvc.latestResolution(w.id)?.status, 'reopened');
  assert.equal(flow.orchestrator.audit.verify().ok, true);
  assert.ok(flow.orchestrator.audit.list(w.id).some((e) => e.type === 'resolution.reopened'));
});

test('a resolution without an applied patch fails validation and cannot be confirmed', async () => {
  const { svc, wf, db } = setup();
  const r = await svc.validateResolution(wf.id, actor(db, 'product-manager'));
  assert.equal(r.status, 'failed');
  assert.equal(r.checks.find((c) => c.name === 'patch_applied')?.ok, false);
  assert.throws(() => svc.confirmResolution(wf.id, actor(db, 'requester')), /only a validated/);
});

test('reopen needs a reason and a finished case', () => {
  const { svc, wf, db } = setup();
  assert.throws(() => svc.reopen(wf.id, 'x', actor(db, 'requester')), /only a completed or escalated/);
});

test('PRD versions are numbered and keep the hash of each file', () => {
  const { svc, wf } = setup();
  const v1 = svc.recordPrdVersion(wf.id, { jsonPath: '/tmp/a.json', markdownPath: '/tmp/a.md', sha256: 'a'.repeat(64) });
  const v2 = svc.recordPrdVersion(wf.id, { jsonPath: '/tmp/b.json', markdownPath: '/tmp/b.md', sha256: 'b'.repeat(64) });
  assert.deepEqual([v1.version, v2.version], [1, 2]);
  assert.equal(svc.prdVersions(wf.id).at(-1)?.sha256, 'b'.repeat(64));
});
