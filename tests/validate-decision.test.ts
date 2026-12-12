import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openEngineDatabase } from '../src/db/database.ts';
import { WorkflowStore } from '../src/state/store.ts';
import { OrgMemory } from '../src/memory/org-memory.ts';
import { createToolRegistry } from '../src/tools/registry.ts';
import { defaultRootDir } from '../src/config.ts';
import { parseRawDecision, validateDecision } from '../src/agent/validate-decision.ts';
import { decision } from './helpers.ts';

function setup() {
  const db = openEngineDatabase(':memory:');
  const store = new WorkflowStore(db);
  const memory = new OrgMemory(db);
  memory.index([`${defaultRootDir()}/knowledge/policies`, `${defaultRootDir()}/sandbox/collection-dashboard/policies`]);
  const tools = createToolRegistry(memory);
  const wf = store.createWorkflow('Collected cash is wrong.');
  const ev = store.addEvidence(wf.id, { tool: 'run_tests', input: {}, summary: 'tests: 1 passed, 2 failed', content: 'out', contentSha256: 'x' });
  const ctx = { workflowId: wf.id, store, tools };
  return { store, wf, ev, ctx };
}

const check = (raw: unknown, ctx: ReturnType<typeof setup>['ctx']) => validateDecision(raw, ctx);
const parsed = (overrides: Record<string, unknown>, action: Record<string, unknown> = { type: 'update_state' }) => JSON.parse(decision(action, overrides));

test('raw output: fenced JSON parses, prose does not', () => {
  const ok = parseRawDecision('```json\n{"a":1}\n```');
  assert.deepEqual(ok, { ok: true, value: { a: 1 } });
  const bad = parseRawDecision('Here is my answer: {}');
  assert.equal(bad.ok, false);
});

test('a well-formed decision with resolvable references is accepted', () => {
  const { ctx, ev } = setup();
  const r = check(parsed({ evidenceIds: [ev.id] }), ctx);
  assert.equal(r.ok, true);
});

test('unknown evidence ids are rejected', () => {
  const { ctx } = setup();
  const r = check(parsed({ evidenceIds: ['E99'] }), ctx);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.errors.join(' '), /unknown evidence id E99/);
});

test('a supported hypothesis without evidence is rejected by the schema', () => {
  const { ctx } = setup();
  const r = check(parsed({ hypotheses: [{ id: null, statement: 'Reversed rows are counted as collected.', status: 'supported', confidence: 0.8, evidenceIds: [] }] }), ctx);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.errors.join(' '), /supported hypothesis needs evidenceIds/);
});

test('source "user" facts need a human reply in the workflow', () => {
  const { ctx, store, wf } = setup();
  const fact = { key: 'collected_basis', value: 'amount paid', source: 'user', stakeholder: 'finance', evidenceIds: [] };
  const before = check(parsed({ facts: [fact] }), ctx);
  assert.equal(before.ok, false);
  store.addMessage(wf.id, 'user', 'Use amount paid.');
  const after = check(parsed({ facts: [fact] }), ctx);
  assert.equal(after.ok, true);
});

test('a tool outside the registry is rejected', () => {
  const { ctx } = setup();
  const r = check(parsed({}, { type: 'call_tool', tool: 'shell_exec', input: { cmd: 'ls' } }), ctx);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.errors.join(' '), /unknown tool "shell_exec"/);
});

test('tool input is checked against the tool schema', () => {
  const { ctx } = setup();
  const r = check(parsed({}, { type: 'call_tool', tool: 'db_query', input: {} }), ctx);
  assert.equal(r.ok, false);
});

test('a patch must target a hypothesis that is already supported', () => {
  const { ctx, store, wf, ev } = setup();
  const r0 = check(parsed({}, { type: 'propose_patch', hypothesisId: 'H1', targetFile: 'src/aggregate.ts', summary: 'Use amount paid for collected cash.', edits: [{ search: 'a', replace: 'b' }] }), ctx);
  assert.equal(r0.ok, false);
  store.upsertHypothesis(wf.id, { id: null, statement: 'Collected cash books amount due.', status: 'supported', confidence: 0.9, evidenceIds: [ev.id] });
  const r1 = check(parsed({}, { type: 'propose_patch', hypothesisId: 'H1', targetFile: 'src/aggregate.ts', summary: 'Use amount paid for collected cash.', edits: [{ search: 'a', replace: 'b' }] }), ctx);
  assert.equal(r1.ok, true);
});

test('a conflict cannot be resolved until a human replies after it opened', () => {
  const { ctx, store, wf } = setup();
  const f1 = store.addFact(wf.id, { key: 'region_scope', value: 'north only', stakeholder: 'sales', source: 'user', evidenceIds: [] });
  const f2 = store.addFact(wf.id, { key: 'region_scope', value: 'all regions', stakeholder: 'finance', source: 'user', evidenceIds: [] });
  const c = store.addConflict(wf.id, { factKey: 'region_scope', factIds: [f1.id, f2.id], description: 'sales and finance disagree' });
  const r0 = check(parsed({ resolveConflicts: [c.id] }), ctx);
  assert.equal(r0.ok, false);
  store.addMessage(wf.id, 'user', 'Finance is right: all regions.');
  const r1 = check(parsed({ resolveConflicts: [c.id] }), ctx);
  assert.equal(r1.ok, true);
});
