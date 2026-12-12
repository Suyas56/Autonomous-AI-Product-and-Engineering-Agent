# Implementation plan (as built, and what remains)

## Built, in order
1. Engine core: orchestrator loop, schema validation, policy rules, SQLite state, hash-chained audit.
2. Shadow patch validation and approval gate; apply with re-check and revert.
3. Org memory and policy search; source and DB tools; test runner.
4. PRD generation with evidence checks and versioning.
5. Approval security: seeded actors, token auth, ownership-based approvers, replay/self-approval/stale/hash checks.
6. Sandbox extensions: calling-hours policy, dialer config and code and tests, app log, API fixtures, governance.json.
7. Failure injection (failed tests, unavailable tools).
8. Product module: requirements, conflicts, tickets, follow-ups, resolution validation, confirm, reopen.
9. CLI for all operations.
10. Scenario tests (5), security tests (10), product tests (9), decision-validation tests, orchestrator tests, PRD tests.
11. Documentation set in the repo root.

## Remaining, by priority
1. Run `npm run eval:live` with a key. Record the result.
2. Scenario-named tests for 1–4 with paraphrases and unseen requests (scripted).
3. Retrieved-content prompt-injection test.
4. Historical issue retrieval and semantic duplicate detection (the `issues` table is unused).
5. Optional GitHub PR integration behind config; record the PR only from the API response.
6. Frontend against `API_CONTRACT.md`.
7. Concurrency test for two processes on one workflow.
8. SSO and token rotation for approvers.
