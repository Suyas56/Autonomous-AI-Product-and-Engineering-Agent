import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeCollections, type TransactionRow } from '../src/aggregate.ts';

// Hand-checked fixture. Collected cash = amount actually paid on non-reversed transactions.
const fixture: TransactionRow[] = [
  { id: 'a', region: 'north', amount_due_cents: 10000, amount_paid_cents: 10000, status: 'paid', reversed: 0 },
  { id: 'b', region: 'north', amount_due_cents: 20000, amount_paid_cents: 5000, status: 'partial', reversed: 0 },
  { id: 'c', region: 'south', amount_due_cents: 30000, amount_paid_cents: 30000, status: 'paid', reversed: 1 },
  { id: 'd', region: 'south', amount_due_cents: 4000, amount_paid_cents: 0, status: 'pending', reversed: 0 },
];

test('collected total counts partial payments at the amount paid', () => {
  const s = summarizeCollections(fixture);
  assert.equal(s.totalCollectedCents, 15000);
});

test('reversed transactions are excluded from collected cash', () => {
  const s = summarizeCollections(fixture);
  assert.equal(s.collectedByRegion['south'] ?? 0, 0);
  assert.equal(s.collectedByRegion['north'], 15000);
});
