# Release handoff

## Verified

Windows Node 22.18.0. The recovered baseline has 72 files and 40 passing engine checks. The release adds an HTTP console, reviewer Git repositories, restricted execution, evidence checks, stakeholder history and live evaluations. See [engine results](../evaluations/ENGINE.md), [live observations](../evaluations/LIVE.md), [separate temporary repair](../evaluations/repair.tap) and [demo](../demo/ResolveOS.mp4). Start with [README](../README.md).

## Known limits

- Local demo only. Seeded bearer identities share one organization. Requesters see their own cases. Staff can read organization cases. No tenant boundary, SSO, TLS termination, notification delivery or automated reminders. The machine owner can rotate credentials. The SQLite hash chain lacks an independent signed anchor and cannot prove an untouched tail. Protect the DB, token file, governance, runner and operating system.
- A CLI and a server sharing the same workspace use per-case lock files and serialize sandbox application. No multi-host leases, distributed queues or crash-atomic transaction across SQLite and filesystem writes. A process crash during apply requires inspection of the review, audit, and sandbox before recovery. A running investigation can be continued after restart. Keep one server per data directory.
- The Wasm guest has no injected host API. Host-side type stripping and the Wasm runtime are trusted. It tests pure aggregation via a bridge, not native Node module semantics. The Node child has a deadline, the guest has a heap limit, and Docker adds kernel limits. Isolation cannot establish correctness or detect all malicious behavior. Review generated source before use. The Docker runner and container deployment have not been exercised locally.
- The SQL tool uses read-only SQLite, bounded results and a query filter. It lacks a hard query execution deadline. Do not expose the service to hostile public traffic. The HTTP limiter is local to one process. The console polls. Large histories and expensive local operations can affect response time.
- Citation IDs and limited term overlap for PRDs are checked. Claim entailment, source reliability and clarification relevance require human assessment. A negative search does not prove a feature is absent. History uses lexical similarity within requester scope. No embedding store or automatic similarity merges. The model can miss semantic conflicts across keys. Explicit conflict entry remains available.
- PRDs, ticket creation, attestation and updates are operator-triggered. Non-code outcomes depend on a stakeholder's recorded observation. There is no external CRM, GitHub PR, issue tracker, or production write integration. No hosted deployment. No database migrations. No real business or customer data.
- A service can change model availability or throttle calls. Provider token counts are partial if a response lacks usage. No billing rate was assumed. Prior failed attempts are included. Follow [the evaluation notes](../evaluations/README.md) before presenting scores.

## Verification notes

A fresh Windows clone of the reorganized project passed npm ci, type checking, seed, CLI audit, the web smoke check and all 57 tests. GitHub-hosted execution remains unverified. In the earlier credential recovery test with no provider key a new case escalated after bounded failures. Development credential rotation in that clone invalidated the old token and authenticated the replacement without losing the workflow. Chrome opened the local console and its case views.

The combined workspace passed 57 deterministic tests, including HTTP registration, PRD approval and ticket invalidation. Chrome checks covered desktop navigation, transaction search and 390 px mobile layouts. The refreshed walkthrough uses existing cases. The live model report comes from the earlier evaluation.
