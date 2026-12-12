import { cpSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, defaultRootDir, type AppConfig } from '../src/config.ts';
import { openEngineDatabase } from '../src/db/database.ts';
import { ScriptedLLMProvider } from '../src/llm/scripted.ts';
import { OrgMemory } from '../src/memory/org-memory.ts';
import { createToolRegistry } from '../src/tools/registry.ts';
import { Orchestrator } from '../src/agent/orchestrator.ts';
import { authenticate, seedActors, SEED_ACTORS, type Actor } from '../src/security/actors.ts';
import type { DatabaseSync } from 'node:sqlite';

/** Pinned demo tokens so tests can authenticate as each seeded actor: tok-<actorId>. */
export const ACTOR_TOKENS: Record<string, string> = Object.fromEntries(SEED_ACTORS.map((a) => [a.id, `tok-${a.id}`]));

/** Resolves a seeded actor through the real token check, exactly as the CLI does. */
export function actor(db: DatabaseSync, id: string): Actor {
  const a = authenticate(db, ACTOR_TOKENS[id]);
  if (!a) throw new Error(`test actor ${id} did not authenticate`);
  return a;
}

/** Builds a complete decision JSON string. Defaults make every section valid and empty. */
export function decision(action: Record<string, unknown>, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    rationale: 'Planning step rationale for the test decision.',
    evidenceIds: [],
    classification: null,
    resolveConflicts: [],
    facts: [],
    missing: [],
    hypotheses: [],
    action,
    ...extra,
  });
}

export const RUN_TESTS = { type: 'call_tool', tool: 'run_tests', input: {} };
export const SOURCE_READ = { type: 'call_tool', tool: 'source_read', input: { path: 'src/aggregate.ts' } };

/** The fix for the seeded defect: collected cash = amount paid on non-reversed rows. */
export const FIX_EDITS = [
  {
    search: "if (t.status === 'paid') {\n      totalCollectedCents += t.amount_due_cents;\n      collectedByRegion[t.region] = (collectedByRegion[t.region] ?? 0) + t.amount_due_cents;",
    replace: 'if (t.reversed === 0) {\n      totalCollectedCents += t.amount_paid_cents;\n      collectedByRegion[t.region] = (collectedByRegion[t.region] ?? 0) + t.amount_paid_cents;',
  },
];

/** Fresh engine: in-memory database, a temporary copy of the dashboard, and a scripted model. */
export function makeEngine(responses: string[], limits: Partial<AppConfig['limits']> & { maxConsecutiveFailures?: number } = {}, injection: Partial<AppConfig['injection']> = {}, dbFile = ':memory:') {
  const root = mkdtempSync(path.join(os.tmpdir(), 'resolveos-'));
  const sandboxRoot = path.join(root, 'sandbox');
  cpSync(path.join(defaultRootDir(), 'sandbox', 'collection-dashboard'), sandboxRoot, { recursive: true });
  const config = loadConfig({ sandboxRoot, workspaceDir: path.join(root, 'workspaces'), outputDir: path.join(root, 'prds') }, {});
  config.limits = { ...config.limits, ...limits };
  config.injection = { ...config.injection, ...injection };
  const db = openEngineDatabase(dbFile);
  seedActors(db, ACTOR_TOKENS);
  const memory = new OrgMemory(db);
  memory.index([config.knowledgeDir, path.join(config.sandboxRoot, 'policies')]);
  const tools = createToolRegistry(memory);
  const llm = new ScriptedLLMProvider(responses);
  const orchestrator = new Orchestrator({ config, db, llm, tools });
  return { config, db, tools, llm, orchestrator, sandboxRoot };
}
