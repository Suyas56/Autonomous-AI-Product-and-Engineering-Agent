// This script may be run again after an approval. Verify every module it loads first.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { trusted } from '../src/tools/trusted.ts';
const root = path.join(import.meta.dirname, '../sandbox/collection-dashboard');
for (const file of ['src/db.ts', 'scripts/seed.ts'] as const) {
  if (
    createHash('sha256')
      .update(readFileSync(path.join(root, file)))
      .digest('hex') !== trusted[file]
  )
    throw new Error('Seeding refused. Restore reviewed seed modules first.');
}
const { seedDatabase } = await import('../sandbox/collection-dashboard/scripts/seed.ts');
const file = path.join(root, 'data/collections.db');
console.log('Seeded', seedDatabase(file).rows, 'synthetic transactions');
