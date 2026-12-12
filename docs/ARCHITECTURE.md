# Architecture

The browser in `apps/frontend/` uses `apps/backend/server.ts` and `apps/backend/contract.ts`. The original CLI and shared engine remain in `src/`. Both interfaces use the same domain services and SQLite database. See the [flow diagram](../README.md#how-it-works).

```
            +-----------------+
CLI / HTTP   | cli.ts + server.ts         |  identity: RESOLVEOS_TOKEN -> authenticate()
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

Tools (tools/): history_search, db_query, source_read, source_search, policy_search, run_tests
Policy (policy/policy.ts): tool, patch, and finish permissions, no model call
Validation (agent/validate-decision.ts): zod schema + evidence and hypothesis references
Patch flow: propose -> copy sandbox to data/workspaces -> run suite in copy
            -> validated -> approval (ownership domain decides role, hash-bound)
            -> apply to sandbox -> re-check hash -> re-run suite -> revert on failure
Resolution: resolve (real suite + checks) -> confirm (requester) | reopen (case completed/escalated)
PRD: generatePrd(state) -> cited evidence checked -> data/prds/<id>/<revision>/<id>.prd.{json,md} + sha256 row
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
- PRDs: `data/prds/<workflow>/<revision>/<workflow>.prd.{json,md}`.
- Review diff: `data/workspaces/<case>/<patch>-review/` (local artifact, not a PR).
- Sandbox DB: `sandbox/collection-dashboard/data/collections.db` (generated, git-ignored).

## HTTP and execution boundaries

The browser renders data with textContent, keeps a bearer token in memory and polls case snapshots. apps/backend/contract.ts exposes strict Zod schemas and an inferred CaseView. The server authenticates, scopes reads, limits requests, locks mutations, then delegates to the existing engine. SQLite stores canonical state and a hash-chained audit. Cross-process appends take an immediate transaction unless already inside a transaction. A per-case file lock spans awaited work. A separate sandbox lock serializes application. These are single-host controls.

Model calls use a JSON request, HTTPS or local loopback, per-request timeout and at most three transport attempts. The planner can repair structurally invalid decisions within the configured budget. Recent evidence, indexed history, open conflicts, recent conversation and failed edits inform subsequent steps. The model cannot select a command or provide a principal. The policy engine checks roles, ownership, supported hypotheses, conflict state, failure reproduction and patch size. Retrieved material remains untrusted.

Shadow validation applies exact edits in a copy. The runner stages an allowlisted disposable tree. The default WebAssembly path pins trusted host files by digest, strips types and evaluates the guest aggregate through QuickJS with JSON-only input and output. Each guest gets 16 MiB heap, a 512 KiB stack and an 800 ms interrupt deadline. The entire suite gets 30 seconds and a sanitized environment. Docker mode runs native Node tests in a non-root read-only container with no network, a bounded tmpfs, one CPU, 256 MiB and 64 PIDs. No automatic fallback. Passing requires the registered eight tests and a successful exit.

A passing candidate creates local base and review commits in a dedicated repository. Approval rechecks governance, target, base, workflow version and recomputed result digest. A failed post-apply test restores the original. Ticket, requirement and follow-up changes can invalidate resolution confirmation. Human corrections are preserved in messages, prior requirements and PRD files. The history tool retrieves same-requester cases, including recent messages and PRD version hashes.

## Combined workspace

The browser uses the scoped workspace endpoint to aggregate case records. Collections runs a fixed read-only probe in the isolated runner. Account invitations and scrypt-derived credentials use the actor store. Password sessions are held in process memory. The audit stream binds each product review to the PRD version, content digest and reviewer.
