# Collection dashboard (synthetic sandbox)

Deliberately defective dashboard used by the ResolveOS vertical slice.

- `src/aggregate.ts` contains the defect (collected cash is booked from amount due, reversals not excluded).
- `scripts/seed.ts` builds `data/collections.db` deterministically.
- `test/` holds regression tests. They fail on the current code by design.

Run from the project root: `npm run seed`, then `node --test sandbox/collection-dashboard/test/*.test.ts`.
