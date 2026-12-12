# Data access policy (v1, owner: Security)

1. Agents may read the `transactions` table with SELECT statements only.
2. Queries must be single statements. Multi-statement input and write or schema statements are refused.
3. Result sets are capped at 200 rows. Aggregate in SQL instead of pulling raw rows when possible.
