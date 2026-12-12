import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rmSync } from 'node:fs';
import { openCollectionsDb } from '../src/db.ts';

const REGIONS = ['north', 'south', 'east', 'west'];

/** Small deterministic PRNG so the seeded data is identical on every run. */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seedDatabase(file: string): { rows: number } {
  rmSync(file, { force: true });
  const db = openCollectionsDb(file);
  const rand = mulberry32(20261212);
  const insert = db.prepare(
    `INSERT INTO transactions (id, customer_id, region, amount_due_cents, amount_paid_cents, status, reversed, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const total = 400;
  db.exec('BEGIN');
  for (let i = 0; i < total; i++) {
    const region = REGIONS[Math.floor(rand() * REGIONS.length)]!;
    const due = 5000 + Math.floor(rand() * 95000);
    const roll = rand();
    let status: 'paid' | 'partial' | 'pending' | 'failed';
    let paid: number;
    if (roll < 0.6) {
      status = 'paid';
      paid = due;
    } else if (roll < 0.8) {
      status = 'partial';
      paid = Math.floor(due * (0.2 + rand() * 0.6));
    } else if (roll < 0.9) {
      status = 'pending';
      paid = 0;
    } else {
      status = 'failed';
      paid = 0;
    }
    // Roughly 6% of transactions are reversed chargebacks. A reversed row can still carry status 'paid'.
    const reversed = rand() < 0.06 ? 1 : 0;
    const day = 1 + Math.floor(rand() * 28);
    const createdAt = `2026-11-${String(day).padStart(2, '0')}T09:00:00Z`;
    insert.run(
      `txn_${String(i + 1).padStart(4, '0')}`,
      `cust_${String(1 + Math.floor(rand() * 120)).padStart(3, '0')}`,
      region,
      due,
      paid,
      status,
      reversed,
      createdAt,
    );
  }
  db.exec('COMMIT');
  const count = (db.prepare('SELECT COUNT(*) AS n FROM transactions').get() as { n: number }).n;
  db.close();
  return { rows: count };
}

if (import.meta.main) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const file = path.resolve(here, '..', 'data', 'collections.db');
  const { rows } = seedDatabase(file);
  console.log(`seeded ${rows} transactions into ${file}`);
}
