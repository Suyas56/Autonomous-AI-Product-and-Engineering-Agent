import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const TRANSACTIONS_DDL = `
CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  region TEXT NOT NULL,
  amount_due_cents INTEGER NOT NULL,
  amount_paid_cents INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('paid', 'partial', 'pending', 'failed')),
  reversed INTEGER NOT NULL DEFAULT 0 CHECK (reversed IN (0, 1)),
  created_at TEXT NOT NULL
);`;

/** Opens the collections database. Pass readOnly=true for inspection paths. */
export function openCollectionsDb(file: string, readOnly = false): DatabaseSync {
  if (!readOnly) {
    mkdirSync(path.dirname(file), { recursive: true });
  }
  const db = new DatabaseSync(file, { readOnly });
  if (!readOnly) db.exec(TRANSACTIONS_DDL);
  return db;
}
