# Collection metrics policy (v3, owner: Finance Ops)

Collected cash is the cash actually received against customer obligations.

1. Collected cash for a transaction equals `amount_paid_cents`, not `amount_due_cents`.
   Partial payments count for the amount received so far.
2. Transactions with `reversed = 1` (chargebacks or reversals) are excluded from collected cash,
   whatever their status says. A reversed row may still show status `paid`.
3. Collection rate = collected cash / amount due, over non-reversed transactions only.
4. Dashboards must reconcile to the finance ledger within one cent for the same period and region.

Any change to these definitions requires Finance Ops sign-off before code is merged.
