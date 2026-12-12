# Architecture

```
            +-----------------+
CLI / server |  cli.ts         |  identity: RESOLVEOS_TOKEN -> authenticate()
            +--------+--------+
                     |
        +------------+-------------+
        |                          |
+-------v--------+        +--------v---------+
| Orchestrator   |        | ProductService   |
| agent/         |        | product/         |
| - loop, steps  |        | requirements,    |
| - ask/answer   |        | tickets, follow- |
| - approve/     |        | ups, resolutions |
|   reject       |        | reopen, PRD ver. |
+---+----+-------+        +--------+---------+
    |    |                         |
    |    +-------> LLM provider    |  (src/llm; scripted in tests)
    |                              |
+---v-----------------v------------v----+
| WorkflowStore (state/store.ts)        |  SQLite (db/database.ts)
| workflows, facts, hypotheses, Qs,     |  WAL, node:sqlite
| conflicts, patches, approvals,        |
| requirements, tickets, resolutions    |
+---+-------------------------------+---+
    |                               |
+---v-----------+          +--------v--------+
| AuditLog      |          | OrgMemory       |
| hash chain    |          | policy index    |
+---------------+          +-----------------+

Tools (tools/): db_query, source_read, source_search, policy_search, run_tests
Policy (policy/policy.ts): tool, patch, and finish permissions, no model call
Validation (agent/validate-decision.ts): zod schema + evidence and hypothesis references
Patch flow: propose -> copy sandbox to data/workspaces -> run suite in copy
            -> validated -> approval (ownership domain decides role, hash-bound)
            -> apply to sandbox -> re-check hash -> re-run suite -> revert on failure
Resolution: resolve (real suite + checks) -> confirm (requester) | reopen (case completed/escalated)
PRD: generatePrd(state) -> cited evidence checked -> data/prds/<id>.prd.{json,md} + sha256 row
```

## Module map
| Path | Responsibility |
|---|---|
| `src/config.ts` | Env-driven config and limits; injection flags |
| `src/agent/orchestrator.ts` | Loop, pause/resume, approvals, rejection, escalation |
| `src/agent/validate-decision.ts` | Decision parsing and semantic checks |
| `src/agent/prompts.ts`, `context.ts`, `planner.ts` | Prompt and context assembly |
| `src/schemas/decision.ts` | Decision schema (actions: call_tool, propose_patch, ask_user, update_state, finish, escalate) |
| `src/policy/policy.ts` | Permission rules |
| `src/state/store.ts` | Persistence for all workflow state |
| `src/db/database.ts` | Schema |
| `src/audit/audit-log.ts` | Hash-chained events |
| `src/security/actors.ts` | Seeded actors, token hashing, `authenticate()` |
| `src/security/governance.ts` | Path ownership to required approver |
| `src/tools/*` | Read-only tools, patch, test runner |
| `src/product/product.ts` | Product management and resolution |
| `src/prd/generate.ts` | PRD generation and validation |
| `src/memory/org-memory.ts` | Policy/knowledge index (accepts multiple dirs) |
| `src/llm/*` | Provider adapters |
| `src/cli.ts` | Commands |
| `sandbox/collection-dashboard/` | Application under repair: src, test, data, logs, fixtures, policies, config, governance.json |

## Key data paths
- Engine DB: `data/resolveos.db` (tests use `:memory:`).
- Shadow workspaces: `data/workspaces/<workflow>/<patch>/`.
- PRDs: `data/prds/<workflow>.prd.{json,md}`.
- Review diff: `data/reviews/*.diff` (local artifact, not a PR).
- Sandbox DB: `sandbox/collection-dashboard/data/collections.db` (generated, git-ignored).
