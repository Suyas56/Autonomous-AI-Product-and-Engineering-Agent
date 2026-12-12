# ResolveOS API contract

There is **no HTTP server** in this build. The engine is a TypeScript module set with a CLI in front of it.
A frontend should either (a) run the CLI as a subprocess and parse its output, or (b) import the
modules directly from a Bun/Node server and expose the operations below as HTTP routes. Option (b) is
recommended. The operation names, inputs, and error codes below are the contract either way.

Every write operation needs an **authenticated actor**. Pass the seeded token as `RESOLVEOS_TOKEN` (CLI)
or resolve it with `authenticate(db, token)` from `src/security/actors.ts` (server). Never accept a
display name as identity.

## Identity and roles

| Actor id (seeded) | Role | Can approve |
|---|---|---|
| `requester` | requester | nothing; may confirm and reopen its own resolution |
| `product-manager` | product_manager | requirements; compliance and engineering patches only where the rule says so |
| `engineer` | engineer | engineering patches (`src/`) |
| `finance-ops` | finance_ops | finance metric patches (`src/aggregate.ts`) |
| `compliance` | compliance | compliance policy and restricted config |
| `administrator` | administrator | requirements (any domain) |

Tokens are in `data/demo-tokens.json` after `npm run cli -- audit` or any command that seeds actors.
These are synthetic demo identities, not SSO.

Ownership of a file path is set by `sandbox/collection-dashboard/governance.json`. The longest matching
path prefix decides the domain and the required role.

| Path prefix | Domain | Required approver |
|---|---|---|
| `src/aggregate.ts` | finance_metric | finance_ops |
| `src/` | engineering | engineer |
| `policies/` | compliance_policy | compliance |
| `config/` | restricted_config | compliance (agents cannot patch it at all) |

## Error codes

Operations that refuse return a structured error with one of these codes. The CLI prints them as
`denied (<code>): <message>`.

| Code | Meaning |
|---|---|
| `unauthenticated` | No or unknown token |
| `forbidden` | Actor's role is not allowed for this operation or domain |
| `self_approval` | Requester tried to approve its own workflow or item |
| `replay` | Approval already decided |
| `stale` | Workflow changed after the approval was requested; approval expired |
| `hash_mismatch` | Patch hash differs from the approved hash |

Audited denials: `approval.denied`, `product.denied`.

## Case (workflow) states

`workflow.status`:

| Status | Meaning | Next |
|---|---|---|
| `running` | Agent loop is working | run continues |
| `awaiting_user` | An `ask_user` question is open | `answer` |
| `awaiting_approval` | A validated patch waits for approval | `approve` / `reject` |
| `completed` | Agent finished | `prd`, `resolve`, `confirm`, or `reopen` |
| `escalated` | Limits hit or unrecoverable failure | human handoff |

Patch status (`patch.status`): `proposed` → `validated` → `applied`, or `failed_validation`, `rejected`, `stale`.

Approval status: `pending` → `approved` | `rejected` | `expired`.

Resolution status (`resolutions.status`): `validated` | `failed` | `confirmed` | `reopened`.

Ticket status: `open` | `in_progress` | `blocked` | `done` | `reopened`.

Requirement status: `draft` → `approved` → `superseded`.

## Operations

Each row is a CLI command and the matching module call. `actor` is always the authenticated actor.

### Case lifecycle

| CLI | Module call | Input | Output |
|---|---|---|---|
| `start <problem…>` | `orchestrator.start(problem, actor)` then `orchestrator.run(id)` | free-text problem | workflow summary |
| `status <id>` | `summarize()` in `src/cli.ts` (reads `store.getWorkflow`, `store.pendingApproval`, etc.) | workflow id | status, facts, hypotheses, questions, patches, approvals |
| `answer <id> <text…>` | `orchestrator.answer(id, text, actor)` then `run` | human reply | workflow summary |
| `run <id>` | `orchestrator.run(id)` | workflow id | summary after the loop stops |
| `audit [id]` | `AuditLog.list(id)` + `AuditLog.verify()` | optional id | event lines, `audit chain: intact` or `BROKEN at seq N` |

`start` coalesces duplicates: a second `submit` with the same `requestFingerprint` returns the open
workflow and audits `workflow.duplicate_submitted`.

### Approvals

| CLI | Module call | Input | Output |
|---|---|---|---|
| `approve <id> <approvalId> [note…]` | `orchestrator.approve(id, approvalId, actor, note)` | approval id | patch applied, suite re-run, status |
| `reject <id> <approvalId> [note…]` | `orchestrator.reject(...)` | approval id | workflow back to `running` |

Approval checks, in order: authenticated → approval pending → not stale → actor is not the requester →
actor role matches the file's required approver → patch hash equals the validated hash. On apply, the
suite re-runs and the file is restored if it fails.

### Requirements, tickets, follow-ups (product)

| CLI | Module call | Input | Rules |
|---|---|---|---|
| `req-add <id> <key> <statement> <acc,…> <metrics,…> [alts,…]` | `product.addRequirement` | comma lists | acceptance and metrics required; creates a new version as `draft` |
| `req-approve <id> <key> <version>` | `product.approveRequirement` | version number | `product_manager`, `finance_ops`, `compliance`, or `administrator`; requester cannot; engineer cannot |
| `ticket-add <id> <title> [owner] [blockers,…]` | `product.createTicket` | | status `open`; cannot start while a blocker is open |
| `ticket-status <id> <ticketId> <status>` | `product.setTicketStatus` | ticket status | |
| `followup-add <id> <text…>` | `product.addFollowup` | | status pending |
| `followup-done <id> <followupId>` | `product.completeFollowup` | | |
| `product <id>` | `productSummary(id)` | | JSON: workflow, requirements, tickets, followups, latestResolution, prdVersions |

Contradictions: `product.flagContradiction(id, keyA, keyB, description, actor)` opens a conflict through
`store.addConflict`. The conflict blocks patches and `finish` until a human resolves it.

Requester updates: `product.requesterUpdate(id, text, actor)` (audit `requester.update`).

### Resolution

| CLI | Module call | Rules |
|---|---|---|
| `resolve <id>` | `product.validateResolution(id, actor)` | Runs the real regression suite. Passes only if: patch applied, no open conflicts, requirements approved, all tickets done. Writes a `resolutions` row. |
| `confirm <id>` | `product.confirmResolution(id, actor)` | Requester only. Needs a validated resolution. |
| `reopen <id> <reason…>` | `product.reopen(id, reason, actor)` | Only when the case is `completed` or `escalated`. Sets tickets to `reopened`, adds a follow-up. |

`resolve` output (JSON):

```json
{
  "ok": true,
  "checks": [
    { "name": "patch_applied", "ok": true, "detail": "..." },
    { "name": "no_open_conflicts", "ok": true, "detail": "..." },
    { "name": "requirements_approved", "ok": true, "detail": "..." },
    { "name": "tickets_done", "ok": true, "detail": "..." },
    { "name": "regression_suite", "ok": true, "detail": "8/8 passed" }
  ]
}
```

Check names are taken from `src/product/product.ts`. A reopen adds a `reopened` entry to the resolution record.

### PRD

| CLI | Module call | Output |
|---|---|---|
| `prd <id>` | `generatePrd(id, {llm, store, config})` | writes `data/prds/<id>.prd.json` and `.prd.md`, records a `prd_versions` row with sha256 |

A PRD that cites unknown evidence ids is repaired once, then rejected. PRD versions are numbered per
workflow; `product.prdVersions(id)` lists them with hashes.

## Audit event formats

Every event is one row in `audit_events` with `seq`, `created_at`, `event_type`, `workflow_id`, `payload_json`,
`prev_hash`, `hash`. The hash chains each row to the previous one. `audit.verify()` recomputes it.

Event types in use: `workflow.created`, `workflow.duplicate_submitted`, `workflow.escalated`,
`workflow.completed`, `step.started`, `step.completed`, `step.failed`, `decision.accepted`,
`tool.called`, `tool.unavailable`, `fact.recorded`, `hypothesis.updated`, `question.asked`,
`question.redundant`, `user.answered`, `conflict.opened`, `patch.proposed`, `patch.validated`,
`patch.applied`, `approval.requested`, `approval.approved`, `approval.rejected`, `approval.denied`,
`requirement.added`, `requirement.approved`, `requirement.contradiction`, `ticket.created`,
`ticket.status`, `followup.added`, `followup.done`, `requester.update`, `resolution.validated`,
`resolution.failed`, `resolution.confirmed`, `resolution.reopened`, `product.denied`, `prd.versioned`.

Example:

```
3 2026-12-12T17:33:28.695Z requirement.approved {"key":"refund_rule","version":1,"actorId":"product-manager","role":"product_manager","note":null}
```

Payloads always include `actorId` when a human acted.

## Evaluation results

| Suite | Command | Result (this build) |
|---|---|---|
| Typecheck | `npm run typecheck` | exit 0 |
| Engine tests (scripted model) | `npm test` | **40 pass, 0 fail** |
| Sandbox suite, seeded defect in place | `cd sandbox/collection-dashboard && node --test test/*.test.ts` | 5 pass, 3 fail (intended) |
| Sandbox suite, with `data/reviews/collection-fix.diff` applied to a copy | same, in `/tmp` copy | 8 pass, 0 fail |
| Live model eval | `LLM_API_KEY=… npm run eval:live` | **not run.** No key in the build environment. |

The live eval runs only the seeded defect. Scenarios 1–4 have no live evaluation.

## Frontend build notes

- Put the engine behind routes that map 1:1 to the operations above. Do not reimplement the rules in the UI.
- Show `denied (<code>)` as a visible refusal, not a generic error.
- Poll `status` or `summary` for `running`. Do not poll for `awaiting_*`; those states are stable.
- Render the audit list from `audit(id)`; show the chain verdict next to it.
