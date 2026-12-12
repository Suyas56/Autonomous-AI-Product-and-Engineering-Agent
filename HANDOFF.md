# HANDOFF

## Status (this build, 2026-12-12)
- `npm run typecheck`: exit 0.
- `npm test`: **40 pass, 0 fail** (scripted model; no key needed).
- Sandbox suite (`cd sandbox/collection-dashboard && node --test test/*.test.ts`): 5 pass, 3 fail with the seeded defect in place. That is intended. With the fix in `data/reviews/collection-fix.diff` applied to a copy, it passes 8/8.
- CLI smoke test run from a shell: `audit` (chain intact), `req-add` as requester, `req-approve` as requester refused (`forbidden`), `req-approve` as product-manager accepted, `ticket-add`, `product` summary. The requester's approval attempt was refused with `forbidden` because the requester role cannot approve.
- **Live model eval has not been run.** No `LLM_API_KEY` in this environment. Nothing in this build shows real model behaviour.

## Run it
```
npm install
npm run typecheck
npm test
npm run seed
npm run cli -- audit
LLM_API_KEY=... LLM_MODEL=... npm run cli -- start "The collection dashboard is showing incorrect numbers."
RESOLVEOS_TOKEN=<token from data/demo-tokens.json> npm run cli -- status <workflowId>
RESOLVEOS_TOKEN=<product-manager token> npm run cli -- approve <workflowId> <approvalId>
RESOLVEOS_TOKEN=<requester token> npm run cli -- resolve <workflowId>
RESOLVEOS_TOKEN=<requester token> npm run cli -- confirm <workflowId>
```
Approve as `finance-ops` for `src/aggregate.ts` changes. `engineer` for other `src/` files. `compliance` for `policies/` or `config/`.

## What the seeded defect is
`sandbox/collection-dashboard/src/aggregate.ts` counts a partial payment at the invoice amount and includes reversed rows. The correct fix is in `data/reviews/collection-fix.diff`. It is a local artifact, not a PR.

## Implemented
See `REQUIREMENTS_MATRIX.md` for the full status per requirement.
- Hash-chained audit log; SQLite persistence; restart recovery.
- Actor authentication and role/ownership approval rules; replay, self-approval, stale, and hash-binding checks.
- Agent loop: schema-validated decisions, evidence and hypothesis references, one ask per field, conflicts block patches.
- Patch shadow validation; approval; apply with re-check and revert.
- Product module: versioned requirements with approval, contradiction conflicts, tickets, follow-ups, requester updates, resolution validation, confirm, reopen, PRD versions with sha256.
- Failure injection for failed tests and unavailable tools.

## Not implemented or not verified
1. **GitHub pull request creation.** No code exists. No git repo. The only review artifact is the local diff.
2. **Live model behaviour** on any scenario. Only `live.eval.ts` (seeded defect, fixed problem) is written, never run.
3. **Scenarios 1–4 as scripted tests.** Covered by feature tests, not scenario-named ones.
4. **Paraphrase and unseen-request tests.**
5. **Prompt injection through retrieved content.** Config hook exists; no adversarial test.
6. **Historical issue retrieval.** `issues` table exists; nothing reads or writes it.
7. **Semantic duplicate detection.** Only exact request fingerprints coalesce.
8. **Concurrency.** Two processes on one workflow are not guarded beyond SQLite locking. Untested.
9. **HTTP API.** CLI and module calls only. See `API_CONTRACT.md` for the contract a frontend would bind to.
10. **Migrations.** No migration path. Delete `data/resolveos.db` after schema changes.
11. **PRD accuracy.** PRDs are checked for shape and evidence ids, not checked against ledger numbers.

## Security limits
- Identities are seeded demo accounts. Not SSO.
- The DB stores only the SHA-256 of each token. Plaintext tokens are written once to `data/demo-tokens.json`. Anyone who can read that file can act as any seeded actor. Rotation is not implemented.
- Ownership rules come from a JSON file in the sandbox. Changing that file changes who approves; it is not itself approval-gated.
- The test runner executes the sandbox's own tests with `node --test`. The sandbox runs in the repo, not in a container. Model-generated code is limited to patches to `src/*.ts|js`, but those run in the sandbox test suite.
- No rate limits. No authentication on the CLI beyond the token in the environment.

## Next steps (in priority order)
1. Run `npm run eval:live` with a key. Record results in `REQUIREMENTS_MATRIX.md` and `API_CONTRACT.md` (evaluation section).
2. Add scenario-named tests for scenarios 1–4 with paraphrases, using the scripted model.
3. Add an adversarial retrieved-content test (instruction text in a log or policy row).
4. Decide whether a real PR path is needed. If so, add a GitHub client behind config, and record the PR URL only from its response.
5. Build the frontend against `API_CONTRACT.md`. Do not change the engine rules from the UI.
