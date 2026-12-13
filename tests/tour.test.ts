import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { server } from '../apps/backend/server.ts';
import { chargeAttempt } from '../apps/backend/tour.ts';
import { makeEngine, ACTOR_TOKENS, actor } from './helpers.ts';
import { providerFailure } from '../src/llm/openai-compatible.ts';
import { OpenAICompatibleProvider } from '../src/llm/openai-compatible.ts';
import { loadConfig } from '../src/config.ts';

test('Guided sessions see only the tour database, rotate credentials and cannot write or elevate', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'guided-'));
  const prepare = (label: string) => {
    const location = path.join(dir, label);
    const engine = makeEngine([], {}, {}, location + '.db');
    const { id } = engine.orchestrator.start('Unique issue for ' + label, actor(engine.db, 'requester'));
    engine.db.close();
    return { id, config: { ...engine.config, rootDir: location, dbPath: location + '.db' } };
  };
  const live = prepare('private');
  const tour = prepare('guided');
  const inner = server(tour.config, undefined, { guided: ACTOR_TOKENS });
  const api = server(live.config, undefined, { rehearsal: inner }).listen(0, '127.0.0.1');
  t.after(() => api.close());
  await once(api, 'listening');
  const addr = api.address();
  assert(addr && typeof addr !== 'string');
  const request = async (route: string, token = '', body?: object) => {
    const res = await fetch('http://127.0.0.1:' + addr.port + '/api/' + route, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, ...(await res.json()) };
  };
  const initial = (await request('tour/start', '', {})).data.token;
  assert.equal((await request('tour/me', initial)).data.role, 'requester');
  assert.equal((await request('me', initial)).status, 401);
  assert.equal((await request('tour/cases', ACTOR_TOKENS.requester)).status, 401);
  assert.deepEqual(
    (await request('tour/cases', initial)).data.map((w: any) => w.id),
    [tour.id],
  );
  assert.equal((await request('tour/switch', initial, { role: 'administrator' })).status, 400);
  const next = (await request('tour/switch', initial, { role: 'finance-ops' })).data.token;
  assert.equal((await request('tour/me', initial)).status, 401);
  assert.equal((await request('tour/me', next)).data.role, 'finance_ops');
  for (const route of ['cases', 'cases/' + tour.id + '/approve', 'invite', 'login', 'evaluations'])
    assert.equal((await request('tour/' + route, next, {})).status, 403);
  assert.equal((await request('tour/logout', next, {})).status, 200);
  assert.equal((await request('tour/me', next)).status, 401);
  assert.equal((await request('evaluations', ACTOR_TOKENS.administrator, {})).status, 403);
  assert.deepEqual(
    (await request('cases', ACTOR_TOKENS.requester)).data.map((w: any) => w.id),
    [live.id],
  );
});
test('A demo retry counts toward its persistent budget and cannot overrun it', async (t) => {
  const e = makeEngine([]);
  const who = actor(e.db, 'requester');
  const llm = new OpenAICompatibleProvider({
    ...loadConfig({}, {}).llm,
    model: 'fixture',
    apiKey: 'local-only',
    beforeAttempt: () => chargeAttempt(e.db, e.orchestrator.audit, who.id, 1),
  });
  const mock = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response('', { status: 429, headers: { 'retry-after': '0.001' } }),
  );
  await assert.rejects(llm.complete({ messages: [], jsonMode: true }), /daily demo limit/);
  assert.equal(mock.mock.callCount(), 1);
  assert.throws(() => chargeAttempt(e.db, e.orchestrator.audit, who.id, 1), /daily demo limit/);
  assert.equal(e.orchestrator.audit.verify().ok, true);
  e.db.close();
});
test('Provider guidance distinguishes access, quotas, models and network failures', () => {
  for (const [status, pattern] of [
    [403, /API key/],
    [429, /quota/],
    [404, /LLM_MODEL/],
    [0, /network/],
    [503, /recovery/],
  ] as const)
    assert.match(providerFailure(status), pattern);
});
