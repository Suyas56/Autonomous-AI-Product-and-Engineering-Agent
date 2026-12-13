// Offline rehearsal in a separate workspace. Never open or modify the user's case database.
import { writeFileSync, readFileSync, existsSync, cpSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { loadConfig, defaultRootDir } from '../src/config.ts';
import { server } from '../apps/backend/server.ts';
import { ScriptedLLMProvider } from '../src/llm/scripted.ts';
import { decision, FIX_EDITS, SOURCE_READ, RUN_TESTS } from '../tests/helpers.ts';
import { cases } from '../evaluations/cases.ts';

const root = defaultRootDir();
delete process.env.RESOLVEOS_GITHUB_TOKEN;
delete process.env.RESOLVEOS_GITHUB_REPO;
const workspace = path.join(root, 'data', 'rehearsal');
const tourRoot = path.join(root, 'data', 'tour-v1');
const credentials = (dir: string) => JSON.parse(readFileSync(path.join(dir, 'data/demo-tokens.json'), 'utf8'));
if (process.argv.includes('--prepare')) {
  await prepare(workspace);
} else {
  const config = loadConfig({ rootDir: workspace }, {});
  if (!existsSync(config.dbPath)) throw Error('Run npm run demo:prepare first');
  if (!existsSync(path.join(tourRoot, 'ready'))) await prepare(tourRoot);
  for (const dir of [workspace, tourRoot])
    for (const name of ['engine.json', 'live.json'])
      cpSync(path.join(root, 'evaluations', name), path.join(dir, 'evaluations', name));
  const tour = server(loadConfig({ rootDir: tourRoot }, {}), undefined, { guided: credentials(tourRoot) });
  process.env.RESOLVEOS_REMINDER_TOKEN = credentials(workspace)['product-manager'];
  const port = Number(process.env.PORT ?? 4311);
  server({ ...config, llm: loadConfig().llm }, undefined, { rehearsal: tour }).listen(
    port,
    process.env.HOST ?? '127.0.0.1',
    () => console.log('Local demo ready on port', port),
  );
}
async function prepare(dir: string) {
  const config = loadConfig({ rootDir: dir }, {});
  if (existsSync(dir)) throw Error('Workspace already exists. Preserve it and use a fresh checkout for preparation.');
  mkdirSync(dir, { recursive: true });
  for (const folder of ['knowledge', 'sandbox', 'evaluations'])
    cpSync(path.join(root, folder), path.join(dir, folder), {
      recursive: true,
      filter: (f) => !f.endsWith('.lock') && !f.includes('.suite-'),
    });
  assert(existsSync(path.join(config.sandboxRoot, 'data/collections.db')), 'Run npm run seed first');
  const llm = new ScriptedLLMProvider([]);
  const api = server(config, llm).listen(0, '127.0.0.1');
  await once(api, 'listening');
  const addr = api.address();
  assert(addr && typeof addr !== 'string');
  const base = 'http://127.0.0.1:' + addr.port;
  try {
    const tokens = JSON.parse(readFileSync(path.join(dir, 'data/demo-tokens.json'), 'utf8'));
    async function call(route: string, body?: object, role = 'requester') {
      const res = await fetch(base + '/api/cases' + route, {
        method: body ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tokens[role] },
        body: body ? JSON.stringify(body) : undefined,
      });
      const result = await res.json();
      if (!res.ok) throw Error(route + ' ' + res.status + ' ' + result.error.message);
      return result.data;
    }
    const start = async (index: number, steps: string[]) => {
      assert.equal(llm.remaining, 0);
      llm.push(...steps);
      const item = await call('', { problem: cases[index]![1] });
      const route = '/' + item.workflow.id;
      for (let i = 0; i < 360; i++) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        const v = await call(route);
        if (v.workflow.status !== 'running') {
          console.log(index + 1, v.workflow.status);
          return route;
        }
      }
      throw Error('Demo timeout');
    };
    const step = (action: Record<string, unknown>, rationale: string, extra: Record<string, unknown> = {}) =>
      decision(action, { rationale, ...extra });
    const finish = (summary: string) => step({ type: 'finish', summary }, summary);
    const ask = (field: string, text: string) =>
      step(
        { type: 'ask_user', questions: [{ field, text, purpose: 'Clarify the goal before making a decision.' }] },
        'More information is required to proceed.',
      );
    const patch = {
      type: 'propose_patch',
      targetFile: 'src/aggregate.ts',
      hypothesisId: 'H1',
      summary: 'Count only non-reversed payments, including partial receipts.',
      edits: FIX_EDITS,
    };
    const repair = [
      step(RUN_TESTS, 'Reproduce the discrepancy on the eight registered tests.'),
      step(SOURCE_READ, 'Check how collected amounts are aggregated.'),
      step({ type: 'update_state' }, 'The source and failing tests identify an incorrect payment filter.', {
        hypotheses: [
          {
            statement: 'Partial payments and reversals are miscounted',
            status: 'supported',
            confidence: 0.95,
            evidenceIds: ['E1', 'E2'],
          },
        ],
      }),
      step(patch, 'Test summing actual receipts from non-reversed rows.'),
    ];
    const bug = await start(0, repair);
    assert.equal((await call(bug)).workflow.status, 'awaiting_approval');
    const product = await start(1, [
      ask('bottleneck', 'Which activity takes the most time, and what outcome would count as success?'),
    ]);
    llm.push(
      finish('Try a template first and measure the time saved against manual notes.'),
      JSON.stringify({
        title: 'Editable after-call notes pilot',
        problem: 'Collectors spend eight minutes writing notes after calls.',
        goals: ['Reduce median note time from eight to five minutes in 30 days'],
        nonGoals: ['No automatic send'],
        users: ['Collectors'],
        requirements: [
          { id: 'R1', statement: 'Let collectors edit a draft template before saving.', priority: 'must' },
        ],
        metrics: ['Median time at most five minutes within 30 days'],
        alternatives: ['Manual entry', 'AI drafting with human review'],
        acceptanceCriteria: ['Collectors can edit before saving and nothing is sent automatically.'],
        openQuestions: ['Which fields does the CRM require?'],
        risks: ['Incorrect defaults'],
      }),
    );
    await call(product + '/answer', {
      text: 'Collectors spend eight minutes on notes. Try a draft template. Target five minutes within 30 days. No auto-send.',
    });
    const { review } = await call(product + '/prd', {});
    await call(product + '/reviewprd', { version: review.version, sha256: review.sha256 }, 'product-manager');
    await call(
      product + '/ticket',
      { title: 'Build editable after-call templates with no automatic send', owner: 'engineer' },
      'product-manager',
    );
    await call(
      product + '/followup',
      { text: 'Confirm the required CRM fields for the pilot.', dueAt: new Date(Date.now() - 60000).toISOString() },
      'product-manager',
    );
    const policy = await start(2, [
      step(
        { type: 'call_tool', tool: 'source_read', input: { path: 'src/dialer.ts' } },
        'Inspect the reported call failure.',
        { classification: { kind: 'bug', label: 'Call blocked', rationale: 'Reported error', confidence: 0.4 } },
      ),
      ...['config/dialer.json', 'logs/app.log', 'policies/calling-hours.md'].map((path) =>
        step(
          { type: 'call_tool', tool: 'source_read', input: { path } },
          'Compare the configuration, logs and policy.',
        ),
      ),
      step(
        { type: 'finish', summary: 'Outbound calls are restricted by customer local time.' },
        'The configured hours agree with the synthetic policy.',
        {
          classification: {
            kind: 'compliance_restriction',
            label: 'Intentional restriction',
            rationale: 'The logs, source and configuration agree with policy.',
            confidence: 0.99,
            evidenceIds: ['E1', 'E2', 'E3', 'E4'],
          },
        },
      ),
    ]);
    assert.equal((await call(policy)).workflow.status, 'completed');
    const conflict = await start(3, [ask('export', 'Who can authorize a change to the download policy?')]);
    const spec = {
      key: 'download',
      statement: 'Immediate CSV export',
      acceptance: ['CSV available'],
      metrics: ['Under one second'],
    };
    await call(conflict + '/requirement', spec);
    await call(conflict + '/sign', { key: spec.key, version: 1 }, 'product-manager');
    await call(
      conflict + '/requirement',
      { ...spec, statement: 'Supervisor approval required for every CSV export' },
      'compliance',
    );
    assert((await call(conflict)).conflicts.length);
    config.injection.testFailure = true;
    const failed = await start(4, [
      ...repair,
      step(
        {
          type: 'escalate',
          reason: 'A regression still fails. Inspect test output and compare reversal rules before retrying.',
        },
        'The failed test prevents safe application.',
      ),
    ]);
    const result = await call(failed);
    assert.equal(result.workflow.status, 'escalated');
    assert(result.patches.some((p: any) => p.validation.failed > 0));
    assert(result.integrity.ok);
    console.log('Five scripted scenarios prepared. No live model or external writes.');
  } finally {
    api.close();
  }

  if (dir === tourRoot) writeFileSync(path.join(dir, 'ready'), '1');
}
