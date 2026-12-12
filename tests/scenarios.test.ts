import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, cpSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeEngine, decision, RUN_TESTS, SOURCE_READ, FIX_EDITS, actor, ACTOR_TOKENS } from './helpers.ts';
import { loadConfig, defaultRootDir } from '../src/config.ts';
import { openEngineDatabase } from '../src/db/database.ts';
import { ScriptedLLMProvider } from '../src/llm/scripted.ts';
import { OrgMemory } from '../src/memory/org-memory.ts';
import { createToolRegistry } from '../src/tools/registry.ts';
import { Orchestrator } from '../src/agent/orchestrator.ts';
import { seedActors } from '../src/security/actors.ts';

const PROBLEM = 'Collected cash on the dashboard does not match the finance ledger.';
const UPDATE_HYPOTHESIS = decision(
  { type: 'update_state' },
  { evidenceIds: ['E1', 'E2'], hypotheses: [{ id: null, statement: 'Collected cash books amount due instead of amount paid.', status: 'supported', confidence: 0.9, evidenceIds: ['E1', 'E2'] }] },
);

test('scenario 5: a patch whose regression tests fail is never applied and nothing reaches approval', async () => {
  const { orchestrator, sandboxRoot, db, llm } = makeEngine(
    [
      decision(RUN_TESTS),
      decision(SOURCE_READ),
      UPDATE_HYPOTHESIS,
      decision({ type: 'propose_patch', hypothesisId: 'H1', targetFile: 'src/aggregate.ts', summary: 'Book amount paid.', edits: FIX_EDITS }),
      decision({ type: 'escalate', reason: 'regression suite fails on the proposed fix' }),
    ],
    {},
    { testFailure: true },
  );
  const wf = orchestrator.start(PROBLEM, actor(db, 'requester'));
  const state = await orchestrator.run(wf.id);

  assert.equal(state.status, 'escalated');
  assert.equal(orchestrator.store.pendingApproval(wf.id), null, 'no approval exists for a failing patch');
  const patches = orchestrator.store.listPatches(wf.id);
  assert.equal(patches.length, 1);
  assert.equal(patches[0]?.status, 'failed_validation');
  assert.equal(llm.remaining, 0);
  const real = readFileSync(path.join(sandboxRoot, 'src/aggregate.ts'), 'utf8');
  assert.match(real, /totalCollectedCents \+= t\.amount_due_cents/, 'real sandbox is untouched');
  assert.ok(orchestrator.audit.list(wf.id).some((e) => e.type === 'patch.validated'));
});

test('an unavailable tool fails the step with a clear reason and records no evidence', async () => {
  const { orchestrator, db } = makeEngine([decision(RUN_TESTS)], {}, { unavailableTools: ['run_tests'] });
  const wf = orchestrator.start(PROBLEM, actor(db, 'requester'));
  const outcome = await orchestrator.step(wf.id);
  assert.equal(outcome.kind, 'failed');
  assert.match((outcome as { reason: string }).reason, /run_tests is unavailable/);
  assert.equal(orchestrator.store.listEvidence(wf.id).length, 0);
  assert.ok(orchestrator.audit.list(wf.id).some((e) => e.type === 'tool.unavailable'));
});

test('a duplicate submission coalesces into the open workflow', () => {
  const { orchestrator, db } = makeEngine([]);
  const first = orchestrator.submit(PROBLEM, actor(db, 'requester'));
  const second = orchestrator.submit(`  ${PROBLEM.toUpperCase()}  `, actor(db, 'finance-ops'));
  assert.equal(first.duplicate, false);
  assert.equal(second.duplicate, true);
  assert.equal(second.workflow.id, first.workflow.id);
  assert.equal(orchestrator.store.listWorkflows().length, 1);
});

test('a question for a field already asked is not asked again', async () => {
  const { orchestrator, db } = makeEngine([
    decision({ type: 'ask_user', questions: [{ field: 'collection_definition', text: 'Is collected cash cash received or invoiced?', purpose: 'metric basis' }] }),
    decision({ type: 'ask_user', questions: [{ field: 'collection_definition', text: 'Cash received or invoiced?', purpose: 'metric basis' }] }),
    decision({ type: 'finish', summary: 'Collected cash is defined as cash received; answered by the requester.' }),
  ]);
  const wf = orchestrator.start(PROBLEM, actor(db, 'requester'));
  let state = await orchestrator.run(wf.id);
  assert.equal(state.status, 'awaiting_user');
  orchestrator.answer(wf.id, 'Cash received.');
  state = await orchestrator.run(wf.id);
  // The second ask is redundant with the open-or-answered question: it is audited, not re-asked.
  const questions = orchestrator.store.listQuestions(wf.id);
  assert.equal(questions.length, 1);
  assert.ok(orchestrator.audit.list(wf.id).some((e) => e.type === 'question.redundant'));
  assert.notEqual(state.status, 'awaiting_user');
});

test('restart recovery: a workflow waiting for an answer survives closing and reopening the database', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'resolveos-restart-'));
  const dbFile = path.join(dir, 'engine.db');
  const sandboxRoot = path.join(dir, 'sandbox');
  cpSync(path.join(defaultRootDir(), 'sandbox', 'collection-dashboard'), sandboxRoot, { recursive: true });
  const config = loadConfig({ sandboxRoot, workspaceDir: path.join(dir, 'workspaces'), outputDir: path.join(dir, 'prds') }, {});

  const first = makeEngine(
    [decision({ type: 'ask_user', questions: [{ field: 'collection_definition', text: 'Cash received or invoiced?', purpose: 'basis' }] })],
    {},
    {},
    dbFile,
  );
  const wf = first.orchestrator.start(PROBLEM, actor(first.db, 'requester'));
  const paused = await first.orchestrator.run(wf.id);
  assert.equal(paused.status, 'awaiting_user');
  first.db.close();

  // Reopen the same file as a new process would.
  const db = openEngineDatabase(dbFile);
  seedActors(db, ACTOR_TOKENS);
  const memory = new OrgMemory(db);
  memory.index([config.knowledgeDir, path.join(config.sandboxRoot, 'policies')]);
  const orchestrator = new Orchestrator({ config: { ...config, sandboxRoot }, db, llm: new ScriptedLLMProvider([]), tools: createToolRegistry(memory) });

  const restored = orchestrator.store.getWorkflow(wf.id);
  assert.equal(restored.status, 'awaiting_user');
  assert.equal(orchestrator.store.listQuestions(wf.id).filter((q) => q.status === 'open').length, 1);
  assert.equal(orchestrator.audit.verify().ok, true, 'audit chain survives restart');
  orchestrator.answer(wf.id, 'Cash received.', actor(db, 'finance-ops'));
  assert.equal(orchestrator.store.getWorkflow(wf.id).status, 'running');
  db.close();
});
