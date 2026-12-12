import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { makeEngine, decision, RUN_TESTS, SOURCE_READ, FIX_EDITS, actor } from './helpers.ts';
import { generatePrd } from '../src/prd/generate.ts';
import { ScriptedLLMProvider } from '../src/llm/scripted.ts';

const PROBLEM = 'Collected cash on the dashboard does not match the finance ledger.';

function prdJson(evidenceIds: string[]): string {
  return JSON.stringify({
    title: 'Fix collected cash definition',
    problem: 'Collected cash counts amount due and includes reversed rows, so it disagrees with the ledger.',
    goals: ['Collected cash equals amount paid on non-reversed rows'],
    nonGoals: ['Changing the receivables total'],
    users: ['Finance operations'],
    requirements: [{ id: 'R1', statement: 'Sum amount_paid_cents for rows where reversed is 0.', priority: 'must', evidenceIds }],
    acceptanceCriteria: ['The regression suite passes on the seeded data.'],
    openQuestions: [],
    risks: ['Partial payments may be counted differently by some stakeholders.'],
  });
}

async function completedWorkflow() {
  const engine = makeEngine([
    decision(RUN_TESTS),
    decision(SOURCE_READ),
    decision({ type: 'update_state' }, {
      evidenceIds: ['E1', 'E2'],
      hypotheses: [{ id: null, statement: 'Collected cash books amount due and counts reversed rows.', status: 'supported', confidence: 0.9, evidenceIds: ['E1', 'E2'] }],
    }),
    decision({ type: 'propose_patch', hypothesisId: 'H1', targetFile: 'src/aggregate.ts', summary: 'Book amount paid on non-reversed rows.', edits: FIX_EDITS }),
  ]);
  const wf = engine.orchestrator.start(PROBLEM, actor(engine.db, 'requester'));
  await engine.orchestrator.run(wf.id);
  return { ...engine, wf };
}

test('PRD is generated from workflow state, cites only known evidence, and is written to disk', async () => {
  const { orchestrator, config, wf } = await completedWorkflow();
  const llm = new ScriptedLLMProvider([prdJson(['E1', 'E2'])]);
  const result = await generatePrd(wf.id, { llm, store: orchestrator.store, config });
  assert.equal(result.ok, true, result.ok ? '' : result.errors.join('; '));
  assert.equal(result.ok && result.attempts, 1);
  assert.ok(existsSync(result.ok ? result.markdownPath : ''));
  assert.match(readFileSync(result.ok ? result.markdownPath : '', 'utf8'), /## Requirements/);
});

test('a PRD that cites unknown evidence is repaired once, then rejected if still wrong', async () => {
  const { orchestrator, config, wf } = await completedWorkflow();
  const llm = new ScriptedLLMProvider([prdJson(['E99']), prdJson(['E99'])]);
  const result = await generatePrd(wf.id, { llm, store: orchestrator.store, config });
  assert.equal(result.ok, false);
  assert.match(result.ok ? '' : result.errors.join(';'), /unknown evidence E99/);
  assert.equal(llm.remaining, 0);
  assert.equal(llm.requests.length, 2);
});
