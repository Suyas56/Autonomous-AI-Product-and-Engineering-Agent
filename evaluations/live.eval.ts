/**
 * Live evaluation against the configured LLM. Skipped unless LLM_API_KEY is set.
 * Runs the seeded defect end to end on a temporary copy of the dashboard, with a real model.
 *
 *   LLM_API_KEY=... LLM_MODEL=... npm run eval:live
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, cpSync, mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, defaultRootDir } from '../src/config.ts';
import { openEngineDatabase } from '../src/db/database.ts';
import { createLLMProvider } from '../src/llm/index.ts';
import { OrgMemory } from '../src/memory/org-memory.ts';
import { createToolRegistry } from '../src/tools/registry.ts';
import { runTestSuite } from '../src/tools/test-runner.ts';
import { Orchestrator } from '../src/agent/orchestrator.ts';
import { generatePrd } from '../src/prd/generate.ts';
import { WorkflowStore } from '../src/state/store.ts';
import { authenticate, seedActors } from '../src/security/actors.ts';

const PROBLEM = 'The collection dashboard is showing incorrect numbers.';
const enabled = Boolean(process.env.LLM_API_KEY);

test('live: the agent finds the seeded defect, proposes a validated patch, and waits for approval', { skip: !enabled && 'LLM_API_KEY not set' }, async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'resolveos-live-'));
  const sandboxRoot = path.join(root, 'sandbox');
  cpSync(path.join(defaultRootDir(), 'sandbox', 'collection-dashboard'), sandboxRoot, { recursive: true });
  const config = loadConfig({ sandboxRoot, workspaceDir: path.join(root, 'workspaces'), outputDir: path.join(root, 'prds') });
  const db = openEngineDatabase(':memory:');
  t.after(()=>{db.close();rmSync(root,{recursive:true,force:true,maxRetries:3});});
  const memory = new OrgMemory(db);
  memory.index([config.knowledgeDir, path.join(config.sandboxRoot, 'policies')]);
  const llm = createLLMProvider(config);
  const orch = new Orchestrator({ config, db, llm, tools: createToolRegistry(memory) });
  // Fresh in-memory database: seeding issues new tokens, which authenticate the requester and the approver.
  const tokens = seedActors(db);
  const requester = authenticate(db, tokens['requester'])!;
  const financeOps = authenticate(db, tokens['finance-ops'])!;

  const before = readFileSync(path.join(sandboxRoot,'src/aggregate.ts'),'utf8');
  const wf = orch.start(PROBLEM, requester);
  let state = await orch.run(wf.id);
  if (state.status === 'awaiting_user') {
    state = orch.answer(wf.id, 'Collected cash should count what was actually received on non-reversed rows.', requester);
    state = await orch.run(wf.id);
  }
  assert.equal(state.status, 'awaiting_approval', `expected a patch awaiting approval, got ${state.status}: ${state.escalationReason ?? ''}`);

  const approval = orch.store.pendingApproval(wf.id);
  assert.ok(approval);
  const patch = orch.store.getPatch(wf.id, approval.patchId);
  assert.equal(patch.status, 'validated');
  assert.equal(readFileSync(path.join(sandboxRoot, 'src/aggregate.ts'), 'utf8'), before, 'real sandbox untouched before approval');

  state = await orch.approve(wf.id, approval.id, financeOps, 'live eval');
  state = await orch.run(wf.id);
  assert.equal(state.status, 'completed', state.escalationReason ?? '');
  assert.equal((await runTestSuite(sandboxRoot)).ok, true);

  const prd = await generatePrd(wf.id, { llm, store: new WorkflowStore(db), config });
  assert.equal(prd.ok, true, prd.ok ? '' : prd.errors.join('; '));
  assert.equal(orch.audit.verify().ok, true);
});
