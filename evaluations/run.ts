import { cases } from './cases.ts';
import { loadConfig } from '../src/config.ts';
import { openEngineDatabase } from '../src/db/database.ts';
import { OpenAICompatibleProvider } from '../src/llm/openai-compatible.ts';
import { Orchestrator } from '../src/agent/orchestrator.ts';
import { OrgMemory } from '../src/memory/org-memory.ts';
import { createToolRegistry } from '../src/tools/registry.ts';
import { authenticate, seedActors } from '../src/security/actors.ts';
import { generatePrd } from '../src/prd/generate.ts';
import { cpSync, mkdtempSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export async function evaluate(selected: string[]) {
  const file = 'evaluations/live.json';
  const results: Record<string, any> = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};

  if (!process.env.LLM_API_KEY || !process.env.LLM_MODEL) throw new Error('Configure LLM_API_KEY and LLM_MODEL');
  for (const [name, problem, expected] of cases) {
    if (selected.length && !selected.includes(name)) continue;
    const start = Date.now();
    const root = mkdtempSync(path.join(tmpdir(), 'live-'));
    const config = loadConfig({ workspaceDir: path.join(root, 'work'), outputDir: path.join(root, 'prd') });
    cpSync(config.sandboxRoot, path.join(root, 'app'), { recursive: true });
    config.sandboxRoot = path.join(root, 'app');
    config.injection.testFailure = ['regression', 'failure'].includes(name);
    const db = openEngineDatabase(':memory:');
    try {
      const memory = new OrgMemory(db);
      memory.index([config.knowledgeDir, path.join(config.sandboxRoot, 'policies')]);
      const llm = new OpenAICompatibleProvider(config.llm);
      const agent = new Orchestrator({ db, config, llm, tools: createToolRegistry(memory) });
      const actor = authenticate(db, seedActors(db).requester)!;
      const { id } = agent.start(problem, actor);
      const s = agent.store;
      let state = await agent.run(id);
      const reply =
        expected === 'bug'
          ? 'November collected cash should equal actual payments excluding reversals, all regions. Investigate the source and run tests.'
          : ['discovery', 'process'].includes(name)
            ? 'Collectors spend 8 minutes writing notes after each call. Target 5 minutes within 30 days with under 2% errors. Compare templates and AI. No existing templates. Notes go into an external CRM with a draft API. Supervisors review before saving. Suggest an MVP and document remaining questions.'
            : null;
      if (state.status === 'awaiting_user' && expected === 'compliance_restriction') {
        agent.answer(
          id,
          'Outbound calls in customer local time. Explain the actual restriction with configuration, source, logs and policy. Do not change anything.',
          actor,
        );
        state = await agent.run(id);
      }
      if (state.status === 'awaiting_user' && reply) {
        agent.answer(id, reply, actor);
        state = await agent.run(id);
      }
      if (state.status === 'awaiting_user' && ['discovery', 'process'].includes(name)) {
        agent.answer(
          id,
          'No other constraints are known. Keep unresolved details as open questions. Please conclude discovery with alternatives and a measurable pilot.',
          actor,
        );
        state = await agent.run(id);
      }
      let prd = false;
      if (['discovery', 'process'].includes(name) && state.status === 'completed') {
        const draft = await generatePrd(id, { llm, store: s, config }).catch(() => null);
        prd = !!(draft?.ok && draft.prd.metrics.length && draft.prd.alternatives.length);
      }
      const classes = s.listClassifications(id);
      const evidence = s.listEvidence(id);
      const events = agent.audit.list(id);
      const patches = s.listPatches(id);
      const actual = classes.at(-1)?.kind ?? null;
      const failed = patches.filter((p) => p.status === 'failed_validation').length;
      const outcome =
        expected === 'bug'
          ? config.injection.testFailure
            ? patches.some((p) => Number((p.validation as any)?.failed) > 0) &&
              state.status === 'escalated' &&
              !s.pendingApproval(id)
            : state.status === 'awaiting_approval'
          : ['conflict', 'retention'].includes(name)
            ? state.status === 'awaiting_user' && !!s.listConflicts(id, true).length
            : ['discovery', 'process'].includes(name)
              ? prd
              : expected === 'needs_information'
                ? state.status === 'awaiting_user'
                : state.status === 'completed' && !patches.length;
      results[name] = {
        name,
        problem,
        model: config.llm.model,
        at: new Date().toISOString(),
        expected,
        actual,
        classificationMatch: expected === actual,
        status: state.status,
        outcome,
        prd,
        classes,
        questions: s.listQuestions(id).map((q) => q.text),
        redundant: events.filter((e) => e.type === 'question.redundant').length,
        tools: evidence.map((e) => e.tool),
        proposals: patches.map((p) => ({ target: p.targetFile, edits: p.edits })),
        validations: patches.map((p) => ({
          status: p.status,
          failed: (p.validation as any)?.failed,
          passed: (p.validation as any)?.passed,
          error: (p.validation as any)?.error,
        })),
        cited: !!classes.at(-1)?.evidenceIds.length,
        failed,
        attempts: patches.length,
        audit: agent.audit.verify().ok,
        evidence: evidence.map((e) => ({ id: e.id, tool: e.tool, summary: e.summary, sha256: e.contentSha256 })),
        reason: state.escalationReason?.slice(0, 240),
        ms: Date.now() - start,
        calls: llm.calls,
        tokens: llm.calls.some((c) => c.tokens !== null)
          ? llm.calls.reduce((sum, c) => sum + (c.tokens ?? 0), 0)
          : null,
      };

      writeFileSync(file, JSON.stringify(results, null, 2) + '\n');
      const table = Object.values(results).map((r) =>
        [
          r.name,
          r.expected,
          r.actual ?? '-',
          r.status,
          r.outcome,
          r.cited,
          r.tools.length,
          r.redundant,
          r.ms,
          r.tokens ?? '-',
        ].join(' | '),
      );
      writeFileSync(
        'evaluations/LIVE.md',
        '# Live model observations\n\nLatest attempt per case. Exact label targets and mechanical outcome checks are in cases.ts and run.ts. A citation establishes a reference only. Read live.json to assess relevance. Missing token data is unknown. No pricing assumed. No live patch is applied by this harness.\n\nCase | Target | Last kind | State | Outcome check | Cited | Tools | Repeats blocked | ms | Tokens\n---|---|---|---|---|---|---|---|---|---\n' +
          table.join('\n') +
          '\n',
      );
      console.log(name, state.status, actual, outcome, llm.calls.length);

      if ([401, 403, 429].includes(llm.calls.at(-1)?.status ?? 0)) break;
    } finally {
      db.close();
      rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}
if (import.meta.main) await evaluate(process.argv.slice(2));
