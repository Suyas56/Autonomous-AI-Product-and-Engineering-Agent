# ResolveOS HTTP v1

Run `npm start`. The same-origin console uses `/api` and `Authorization: Bearer <token>`. JSON success wraps `data`, failures wrap `error` with `code` and `message`. Use `apps/backend/contract.ts` for typed request bodies, `CaseView` and response envelopes. `GET /api/contract` provides JSON Schemas. Read `GET /api/me`, `/api/cases`, `/api/cases/{id}`, `/api/knowledge?q=...`, `/api/evaluations` and `/api/audit`. Create via `POST /api/cases` with `{"problem":"..."}`. Send JSON to `POST /api/cases/{id}/{action}`. Poll detail every 2 seconds during a run. Start, answer, approve, reject and run continue until a pause. No token in URLs.

## Workspace and accounts

- `GET /api/workspace` returns the authenticated case board, reviews and activity. `GET /api/collections` measures the shared synthetic ledger in isolation.
- Admin `POST /api/invite` takes `{}`. The code expires after 24 hours. `POST /api/register` accepts `email`, `password` and `invitation`. `POST /api/login` takes the same credentials without the invitation. Both return a requester session token. `POST /api/logout` invalidates that session. Sessions expire after eight hours or a server restart.
- `POST /api/cases/{id}/reviseprd` takes `version`, `sha256`, `problem`, `metrics` and `acceptance`. Send the current version and digest with `reviewprd` to approve. Only an independent product manager or administrator may sign. Include `ticketId` to align a stale ticket. Cases without a PRD keep the original ticket flow.

## HTTP endpoints

Routes below are relative to `/api`. POST requires `Content-Type: application/json` with at most 32 KiB. 240 API requests per IP/minute and 24 writes per actor/minute. Error codes include 400 invalid fields, 401 missing token, 403 role denial, 404 unknown route or case, 409 conflict or busy, 413/415 size/media, 422 rejected draft, 429 limit and 503 provider unavailable. Planning failures can instead surface as case escalation.

| Method and path | Request | `data` |
|---|---|---|
| GET /me | ? | `{id,role,displayName}` |
| GET /contract | ? | operation to JSON Schema map |
| GET /cases | ? | visible Workflow[] |
| POST /cases | `{"problem":"..."}` | 202 `{workflow,duplicate}`. Only fresh submissions start a background run. |
| GET /cases/{id} | ? | CaseView |
| POST /cases/{id}/{action} | table below | 200 CaseView after action |
| GET /knowledge?q=... | 2?300 characters | ranked `{id,title,excerpt,score}[]` |
| GET /audit | ? | `{integrity:{ok,brokenAtSeq?},events?}`. Only administrators get global events. |
| GET /evaluations | ? | `{suite,results}[]` from engine.json and live.json, null if absent |
| GET /evaluations/status | ? | `{running:string|null}` on this server |
| POST /evaluations | `{"name":"policy"}` from cases.ts | 202 `{name}`, administrator only, two per minute. Uses live quota. |

CaseView contains workflow, messages, questions, facts, missing, hypotheses, classifications, evidence, decisions, patches, approvals, requirements, conflicts, tickets, followups, resolution, audit, integrity and prds. See apps/backend/contract.ts. Tool evidence includes input, summary, content and SHA-256. The case audit includes accepted rationale and tool execution events. Patches include edits and validation results with review commit and diff when available. PRD versions return Markdown, version and hash status.

| Action | JSON fields, ? marks optional |
|---|---|
| run, prd, confirm | `{}` |
| answer, update | `text` |
| approve, reject | `approvalId, note?` |
| requirement | `key, statement, acceptance[], metrics[], alternatives[]?` |
| sign | `key, version` (positive integer) |
| conflict | `keyA, keyB, description` |
| settle | `conflictId, text` |
| ticket | `title, owner, blockedBy[]?` (actor id and ticket ids) |
| status | `ticketId, status` |
| followup | `text, dueAt?` (ISO UTC datetime) |
| done | `followupId` |
| resolve | `observation?` for a measured non-code outcome |
| reopen | `reason` |

An owner, product manager or administrator can answer, continue and settle conflicts. Staff have shared read access. The requester role is scoped to owned cases. Other actions enforce applicable product or review rules. A changed statement by another author on the same key opens a conflict. Resolve it explicitly before approving the latest draft.

```powershell
$base = 'http://127.0.0.1:4310/api'
$tokens = Get-Content -Raw data/demo-tokens.json | ConvertFrom-Json
$headers = @{Authorization = "Bearer $($tokens.requester)"}
$r = Invoke-RestMethod "$base/cases" -Headers $headers -Method Post -ContentType application/json -Body '{"problem":"The weekly summary looks wrong"}'
$id = $r.data.workflow.id
(Invoke-RestMethod "$base/cases/$id" -Headers $headers).data.workflow
# When awaiting_user
Invoke-RestMethod "$base/cases/$id/answer" -Headers $headers -Method Post -ContentType application/json -Body '{"text":"November receipts for all regions"}'
```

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

Patch status (`patch.status`): `proposed` ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ `validated` ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ `applied`, or `failed_validation`, `rejected`, `stale`.

Approval status: `pending` ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ `approved` | `rejected` | `expired`.

Resolution status (`resolutions.status`): `validated` | `failed` | `confirmed` | `reopened`.

Ticket status: `open` | `in_progress` | `blocked` | `done` | `reopened`.

Requirement status: `draft` ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ `approved` ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ `superseded`.

## Operations

Each row is a CLI command and the matching module call. `actor` is always the authenticated actor.

### Case lifecycle

| CLI | Module call | Input | Output |
|---|---|---|---|
| `start <problemÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦>` | `orchestrator.start(problem, actor)` then `orchestrator.run(id)` | free-text problem | workflow summary |
| `status <id>` | `summarize()` in `src/cli.ts` (reads `store.getWorkflow`, `store.pendingApproval`, etc.) | workflow id | status, facts, hypotheses, questions, patches, approvals |
| `answer <id> <textÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦>` | `orchestrator.answer(id, text, actor)` then `run` | human reply | workflow summary |
| `run <id>` | `orchestrator.run(id)` | workflow id | summary after the loop stops |
| `audit [id]` | `AuditLog.list(id)` + `AuditLog.verify()` | optional id | event lines, `audit chain: intact` or `BROKEN at seq N` |

`start` coalesces duplicates: a second `submit` with the same `requestFingerprint` returns the open
workflow and audits `workflow.duplicate_submitted`.

### Approvals

| CLI | Module call | Input | Output |
|---|---|---|---|
| `approve <id> <approvalId> [noteÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦]` | `orchestrator.approve(id, approvalId, actor, note)` | approval id | patch applied, suite re-run, status |
| `reject <id> <approvalId> [noteÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦]` | `orchestrator.reject(...)` | approval id | workflow back to `running` |

Approval checks, in order: authenticated ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ approval pending ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ not stale ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ actor is not the requester ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢
actor role matches the file's required approver ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ patch hash equals the validated hash. On apply, the
suite re-runs and the file is restored if it fails.

### Requirements, tickets, follow-ups (product)

| CLI | Module call | Input | Rules |
|---|---|---|---|
| `req-add <id> <key> <statement> <acc,ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦> <metrics,ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦> [alts,ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦]` | `product.addRequirement` | semicolon lists | acceptance and metrics required; creates a new version as `draft` |
| `req-approve <id> <key> <version>` | `product.approveRequirement` | version number | `product_manager`, `finance_ops`, `compliance`, or `administrator`; requester cannot; engineer cannot |
| `ticket-add <id> <title> [owner] [blockers,ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦]` | `product.createTicket` | | status `open`; cannot start while a blocker is open |
| `ticket-status <id> <ticketId> <status>` | `product.setTicketStatus` | ticket status | |
| `followup-add <id> <textÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦>` | `product.addFollowup` | | status pending |
| `followup-done <id> <followupId>` | `product.completeFollowup` | | |
| `product <id>` | `productSummary(id)` | | JSON: workflow, requirements, tickets, followups, latestResolution, prdVersions |

Contradictions: `product.flagContradiction(id, keyA, keyB, description, actor)` opens a conflict through
`store.addConflict`. The conflict blocks patches and `finish` until a human resolves it.

Requester updates: `product.requesterUpdate(id, text, actor)` (audit `requester.update`).

### Resolution

| CLI | Module call | Rules |
|---|---|---|
| `resolve <id>` | `product.validateResolution(id, actor)` | Runs the real regression suite. Repairs need an applied patch and passing tests. Product delivery requires a stakeholder observation, approved requirements and completed tickets. All paths require completed investigation, resolved conflicts and no pending follow-ups. Writes a `resolutions` row. |
| `confirm <id>` | `product.confirmResolution(id, actor)` | Requester only. Needs a validated resolution. |
| `reopen <id> <reasonÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦>` | `product.reopen(id, reason, actor)` | Only when the case is `completed` or `escalated`. Sets tickets to `reopened`, adds a follow-up. |

`resolve` output (JSON):

```json
{
  "status": "validated",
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
| `prd <id>` | `generatePrd(id, {llm, store, config})` | writes `data/prds/<id>/<revision>/<id>.prd.json` and `.prd.md`, records a `prd_versions` row with sha256 |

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

## Local operations and draft reviews

`GET /healthz` is anonymous and returns only readiness. `POST /api/cases/{id}/pullrequest` requires `{"approvalId":"A1"}` using the actual pending ID. A successful response includes a `github.review` event with the reviewer, patch, head commit and URL. It does not consume approval. The request uses server-side configuration only. The audit event `reminder.sent` records a reminder key, recipient and authenticated actor.

## Guided tour

The demo server advertises the guide via `GET /api/demo`. Use `POST /api/tour/start` with `{}` to start a read-only requester session. Send its bearer token to `GET /api/tour/me` to see allowed perspectives. `POST /api/tour/switch` takes `{"role":"finance-ops"}` and replaces the session token. `POST /api/tour/logout` ends the session. Guide case reads use `/api/tour/cases`. The guided credentials cannot authorize writes or access standard routes.
