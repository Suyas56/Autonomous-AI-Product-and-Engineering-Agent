# AGENTS.md

Instructions for coding agents (Codex, Antigravity, others) working in this repo.

## What this is
ResolveOS: an agent that takes an ambiguous support or product problem, investigates a collection
dashboard sandbox (DB, logs, API fixtures, policies, source, tests), proposes a validated patch,
waits for a verified human approval, and tracks the product side (requirements, tickets, follow-ups,
resolution validation, reopen, PRD). TypeScript on Node 22.18.0 (native type stripping), SQLite via `node:sqlite`,
zod for schemas. CLI and authenticated HTTP share the engine. See README.md for safe execution.

## Read first
1. `docs/LIMITATIONS.md`: current state and open items.
2. `docs/API_CONTRACT.md`: operations, roles, states, audit events.
3. `docs/ARCHITECTURE.md`: modules and data flow.
4. `docs/DECISION_LOG.md`: why things are the way they are.

## Commands
```
npm install
npm run typecheck          # tsc --noEmit
npm test                   # 60 deterministic tests, scripted model, no key needed
npm run seed               # seed the sandbox DB (400 transactions)
npm run cli -- audit       # verify audit chain; creates data/demo-tokens.json on first run
npm run eval:live          # real model; needs LLM_API_KEY (and LLM_MODEL). See evaluations/LIVE.md.
cd sandbox/collection-dashboard && node --test test/*.test.ts  # pristine checkout only   # sandbox suite (3 fail until the seeded defect is fixed)
```

## Rules for changes
- Do not regenerate or replace the working modules. Extend them.
- Every write goes through an authenticated actor (`authenticate()` in `src/security/actors.ts`). Never take a name from input as identity.
- Model output is untrusted. Validate with the zod schema in `src/schemas/decision.ts` and the rules in `src/agent/validate-decision.ts` before it changes state.
- Patches touch only `src/*.ts|js` (not tests, under 20,000 chars). Patches run in a shadow copy first. Only an approved patch touches the sandbox.
- Ownership of a path decides who approves. Edit `sandbox/collection-dashboard/governance.json`, not the code, to change ownership.
- No arbitrary shell from model output. The only code execution is the registered test runner.
- Scripted-model tests are engine tests. They do not prove model behaviour. Do not claim live results without running `eval:live`.
- Do not claim a GitHub PR exists unless the integration created it. Draft publication is opt-in on the standard server.
- After schema changes, delete `data/resolveos.db` (no migrations).
- Keep `npm run typecheck` and `npm test` green before finishing.

## Layout
- `apps/frontend/` browser console, `apps/backend/` HTTP server and contract
- `scripts/` seed and smoke checks, `infrastructure/` Docker build
- `src/agent/` orchestrator loop, prompts, decision validation
- `src/state/store.ts` workflow state persistence
- `src/db/database.ts` schema
- `src/audit/audit-log.ts` hash-chained audit
- `src/security/` actors (auth) and governance (ownership)
- `src/policy/policy.ts` patch and tool permission rules
- `src/tools/` registered read-only tools, patch applier, test runner
- `src/product/product.ts` requirements, tickets, follow-ups, resolutions, reopen
- `src/prd/generate.ts` PRD generation and versioning
- `src/memory/org-memory.ts` policy and knowledge index
- `src/llm/` provider adapters (`scripted.ts` for tests)
- `src/cli.ts` command entry point
- `tests/` engine tests; `evaluations/live.eval.ts` live model harness
- `sandbox/collection-dashboard/` the sandbox application under repair
