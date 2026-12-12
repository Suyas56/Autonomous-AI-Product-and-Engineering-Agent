# task.md

## Done
- Approval security, agent intelligence additions, sandbox extensions, product module, CLI commands.
- Scenario tests (5), security tests (10), product tests (9), total `npm test` 40/40.
- Sandbox seeded-defect fix as local diff: `data/reviews/collection-fix.diff` (verified 8/8 on a copy).
- CLI smoke test from shell: audit, product, req-add, req-approve (role denial and acceptance), ticket-add.
- Root docs: AGENTS.md, REQUIREMENTS_MATRIX.md, HANDOFF.md, API_CONTRACT.md, ARCHITECTURE.md, IMPLEMENTATION_PLAN.md, DECISION_LOG.md, .env.example. Old docs/ removed.

## Blocked
- No LLM_API_KEY: live eval not run.
- No GitHub credentials: no PR integration exercised.

## Next
- Run `npm run eval:live` with a key.
- Scenario-named tests for 1–4, paraphrases, retrieved-content injection test.
