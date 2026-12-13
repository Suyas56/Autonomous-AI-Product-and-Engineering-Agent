// Run after seed and CLI audit in a fresh checkout. No model calls.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { server } from '../apps/backend/server.ts';

const app = server();
app.listen(0, '127.0.0.1');
try {
  await once(app, 'listening');
  const address = app.address();
  assert(address && typeof address !== 'string');
  const url = 'http://127.0.0.1:' + address.port;
  for (const file of ['/', '/console.js', '/console.css', '/workspace.js', '/views.js', '/tour.js']) {
    const res = await fetch(url + file);
    assert.equal(res.status, 200, file);
    assert((await res.text()).length > 0);
  }
  const endpoint = url + '/api/evaluations';
  assert.equal((await fetch(endpoint)).status, 401);
  const { requester } = JSON.parse(readFileSync('data/demo-tokens.json', 'utf8'));
  const headers = { Authorization: 'Bearer ' + requester };
  const res = await fetch(endpoint, { headers });
  assert.equal(res.status, 200);
  const { data } = await res.json();
  assert.equal(data.length, 2);
  assert(data.every((item: { results: unknown }) => item.results));
  console.log('Web assets, authentication and saved evaluation reports passed.');
} finally {
  app.close();
}
