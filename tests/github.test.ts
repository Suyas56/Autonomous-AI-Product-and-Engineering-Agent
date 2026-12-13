import test from 'node:test';
import assert from 'node:assert/strict';
import { publishReview } from '../src/tools/github.ts';
import { sha256 } from '../src/tools/registry.ts';
const config = { repo: 'example/demo', token: 'fake' };
const candidate = {
  caseId: 'wf_11111111',
  file: 'src/aggregate.ts',
  content: 'new',
  baseHash: sha256('old'),
  digest: sha256('new'),
};
const main = 'a'.repeat(40),
  head = 'b'.repeat(40);
const file = (value: string) => ({
  type: 'file',
  encoding: 'base64',
  sha: main,
  content: Buffer.from(value).toString('base64'),
});
test('PR publication verifies remote base and candidate before requesting a single-file draft', async () => {
  const responses = [
    { object: { sha: main } },
    file('old'),
    null,
    {},
    { commit: { sha: head } },
    file('new'),
    { ahead_by: 1, files: [{ filename: 'sandbox/collection-dashboard/src/aggregate.ts' }] },
    [],
    { head: { sha: head }, number: 3, state: 'open' },
  ];
  const methods: string[] = [];
  const mock: typeof fetch = async (url, init) => {
    assert.ok(String(url).startsWith('https://api.github.com/repos/example/demo/'));
    assert.equal(init?.redirect, 'error');
    methods.push(init!.method!);
    if (String(url).endsWith('/pulls')) assert.equal(JSON.parse(String(init!.body)).draft, true);
    const value = responses.shift();
    return Response.json(value, { status: value === null ? 404 : 200 });
  };
  const pr = await publishReview(config, candidate, mock);
  assert.equal(pr.url, 'https://github.com/example/demo/pull/3');
  assert.deepEqual(methods, ['GET', 'GET', 'GET', 'POST', 'PUT', 'GET', 'GET', 'GET', 'POST']);
});
test('PR publication rejects changed bytes or stale main before writes', async () => {
  const mock: typeof fetch = async (url, init) => {
    assert.equal(init?.method, 'GET');
    return Response.json(String(url).endsWith('/main') ? { object: { sha: main } } : file('changed'));
  };
  await assert.rejects(publishReview(config, { ...candidate, content: 'tampered' }, mock), /Invalid/);
  await assert.rejects(publishReview(config, candidate, mock), /Upstream changed/);
});
