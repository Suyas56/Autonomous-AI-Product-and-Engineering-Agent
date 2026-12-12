/** Dashboard aggregation for collected cash. */
export interface TransactionRow {
  id: string;
  region: string;
  amount_due_cents: number;
  amount_paid_cents: number;
  status: string;
  reversed: number;
}

export interface CollectionSummary {
  totalCollectedCents: number;
  totalDueCents: number;
  collectedByRegion: Record<string, number>;
  transactionCount: number;
}

export function summarizeCollections(rows: TransactionRow[]): CollectionSummary {
  let totalCollectedCents = 0;
  let totalDueCents = 0;
  const collectedByRegion: Record<string, number> = {};

  for (const t of rows) {
    totalDueCents += t.amount_due_cents;
    if (t.status === 'paid') {
      totalCollectedCents += t.amount_due_cents;
      collectedByRegion[t.region] = (collectedByRegion[t.region] ?? 0) + t.amount_due_cents;
    }
  }

  return {
    totalCollectedCents,
    totalDueCents,
    collectedByRegion,
    transactionCount: rows.length,
  };
}
