import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { z } from 'zod';
import { measureDashboard } from './test-runner.ts';

const cents = z.number().int().safe();
const result = z.object({ totalCollectedCents: cents, collectedByRegion: z.record(z.string(), cents) });
export async function reconcile(root: string) {
  const db = new DatabaseSync(path.join(root, 'data', 'collections.db'), { readOnly: true });
  let rows;
  try {
    rows = db
      .prepare(
        'SELECT id,region,created_at,status,reversed,amount_paid_cents,amount_due_cents FROM transactions ORDER BY id LIMIT 1001',
      )
      .all() as {
      id: string;
      region: string;
      created_at: string;
      status: string;
      reversed: number;
      amount_paid_cents: number;
      amount_due_cents: number;
    }[];
  } finally {
    db.close();
  }
  if (!rows.length || rows.length > 1000) throw new Error('Unexpected sandbox size');
  const measured = result.parse(
    await measureDashboard(
      root,
      rows.map(({ created_at, ...r }) => r),
    ),
  );
  const ledger = rows.reduce((sum, r) => sum + (r.reversed ? 0 : r.amount_paid_cents), 0);
  const regions = [...new Set(rows.map((r) => r.region))].sort().map((region) => {
    const subset = rows.filter((r) => r.region === region);
    return {
      region,
      count: subset.length,
      reported: measured.collectedByRegion[region] ?? 0,
      ledger: subset.reduce((sum, r) => sum + (r.reversed ? 0 : r.amount_paid_cents), 0),
    };
  });
  return { ledger, reported: measured.totalCollectedCents, regions, rows };
}
