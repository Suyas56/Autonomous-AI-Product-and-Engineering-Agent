import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decideCall, loadDialerConfig } from '../src/dialer.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = loadDialerConfig(root);

test('calls inside the calling window are allowed', () => {
  assert.equal(decideCall(8, config).allowed, true);
  assert.equal(decideCall(18, config).allowed, true);
});

test('calls at or after 19:00 are blocked by the compliance window while enforcement is on', () => {
  assert.equal(config.enforce, true);
  const decision = decideCall(20, config);
  assert.equal(decision.allowed, false);
  assert.match(decision.reason, /calling-hours/);
});

test('calls before 08:00 are blocked', () => {
  assert.equal(decideCall(7, config).allowed, false);
});

test('invalid hours are rejected', () => {
  assert.throws(() => decideCall(24, config));
});
