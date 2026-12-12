import { openCollectionsDb } from './db.ts';
import { summarizeCollections, type CollectionSummary, type TransactionRow } from './aggregate.ts';

/** Dashboard endpoint logic: reads transactions and returns the collection summary. */
export function getDashboardSummary(dbPath: string): CollectionSummary {
  const db = openCollectionsDb(dbPath, true);
  try {
    const rows = db
      .prepare(
        'SELECT id, region, amount_due_cents, amount_paid_cents, status, reversed FROM transactions ORDER BY id',
      )
      .all() as unknown as TransactionRow[];
    return summarizeCollections(rows);
  } finally {
    db.close();
  }
}
