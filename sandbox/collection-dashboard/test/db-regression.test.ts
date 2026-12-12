import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { getDashboardSummary } from '../src/api.ts';
import { seedDatabase } from '../scripts/seed.ts';

let dbPath = '';
before(() => {
  dbPath = path.join(mkdtempSync(path.join(os.tmpdir(), 'cd-')), 'collections.db');
  seedDatabase(dbPath);
});

test('dashboard collected total matches the policy definition on seeded data', () => {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const expected = db
    .prepare('SELECT COALESCE(SUM(amount_paid_cents), 0) AS total FROM transactions WHERE reversed = 0')
    .get() as { total: number };
  db.close();
  const summary = getDashboardSummary(dbPath);
  assert.equal(summary.totalCollectedCents, expected.total);
});
