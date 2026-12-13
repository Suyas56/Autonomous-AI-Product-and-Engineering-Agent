import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const base = 'http://127.0.0.1:4310';
const { requester } = JSON.parse(readFileSync('data/demo-tokens.json', 'utf8'));
const headers = { Authorization: 'Bearer ' + requester };
assert.equal((await fetch(base + '/healthz')).status, 200);
const response = await fetch(base + '/api/collections', { headers });
assert.equal(response.status, 200);
const { data } = await response.json();
assert.equal(data.rows.length, 400);
assert.equal(data.ledger, 13985321);
assert.equal((await fetch(base + '/api/cases', { headers })).status, 200);
console.log(createHash('sha256').update(requester).digest('hex'));
