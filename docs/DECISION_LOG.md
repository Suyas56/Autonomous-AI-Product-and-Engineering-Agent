# Decision log

Each entry: decision, reason, consequence.

1. **Model proposes, engine decides.** Every model output is schema- and semantics-checked before state changes. Rejected outputs are stored with reasons and sent back for repair. Consequence: scripted-model tests exercise the real rules.
2. **Deterministic policy module.** Tool, patch, and finish permissions are pure functions with no model call. Consequence: testable without a key.
3. **Patches validated in a shadow copy.** The suite runs in `data/workspaces`. Only an approved patch touches the sandbox. Consequence: scenario 5 can be tested with the real sandbox untouched.
4. **Hash-chained audit log.** Tamper evidence is cheap. `audit verify` detects changes. Consequence: no deletion path exists.
5. **SQLite via `node:sqlite`.** No native dependency. Consequence: no migrations; schema changes require deleting the DB.
6. **`erasableSyntaxOnly`.** No parameter properties; Node type stripping compatible.
7. **Test runner env fix.** Child `node --test` runs must not inherit `NODE_TEST_CONTEXT`; the runner requires at least one test.
8. **Lazy LLM provider.** Read-only commands work without a key; a missing key during `start` is a step failure that follows the escalation path.
9. **Approval is bound to a verified actor and an ownership domain.** Owner of a path (`governance.json`) decides the approving role. Consequence: finance metric changes need `finance_ops`, not whoever types a name.
10. **Requester cannot approve their own workflow or requirement; engineers cannot approve requirements.** Consequence: separation of duties is enforced in code and tested.
11. **Approval bound to the patch hash and the workflow version.** Consequence: changed patches or changed workflows make approvals refuse or expire.
12. **Ownership is data, not code.** `governance.json` holds the rules; the longest path prefix wins. Consequence: changing an owner is a reviewable file change.
13. **Product state lives beside the agent state.** Requirements, tickets, follow-ups, resolutions, and PRD versions are tables in the same DB. Consequence: one restart-recovery story.
14. **Resolution is validated by running the real suite, not by a model's claim.** Consequence: `resolve` reports `regression_suite` from the test runner.
15. **Reopen only after completion or escalation.** Consequence: prevents reopening an active case.
16. **No HTTP server in this build.** CLI and module calls are the interface; `API_CONTRACT.md` is the contract for a frontend. Consequence: the frontend must run the engine as a server or subprocess.
17. **No PR integration.** No GitHub credentials in this environment. A local unified diff is the review artifact. Consequence: no PR claim is made anywhere.
18. **Scripted-model and live tests are separate.** `tests/` never calls a model; `evaluations/live.eval.ts` runs only with `LLM_API_KEY`. Consequence: the test count says nothing about model behaviour.
19. **Multiple org-memory sources.** The index accepts a list of directories so sandbox policies are searchable alongside `knowledge/policies`. Consequence: `INSERT OR REPLACE` keeps re-indexing idempotent.
20. **Text readable extensions include `.log` and `.txt`.** Consequence: the app log is inspectable by `source_read`.

## Release decisions superseding the original CLI-only build

21. Keep Node HTTP, SQLite and polling. The browser shares the engine rules. A second framework, queue and websocket service add deployment costs without a requirement for multiple workers.
22. The host lacked Docker and WSL. Instead of executing generated JavaScript in Node or silently skipping validation, evaluate a narrowly supported pure module in QuickJS WebAssembly and pin all trusted fixtures. Broader source changes require explicit Docker mode. A restricted VM does not prove business correctness.
23. Local Git repositories contain only the target and two commits. This avoids checkout changes and accidental publication. There is no configured GitHub integration or remote PR.
24. Failed live runs exposed incomplete fixes and missed conflicts. Include failing fixture context and prior edits. Accept a structured pair of stakeholder positions with a clarification action. Preserve previous versions and reject stale approvals.
25. Separate exact class matches from mechanical outcomes and human citation review. A live conflict can have the wrong label and still pause safely. Keep earlier experiments and HTTP 429 records.
26. Preserve original evidence and human message sequence numbers. Weak PRD term overlap catches some irrelevant references, while human review remains necessary. Template-first discovery avoids committing to AI without demonstrated user value.

## Combined workspace

Keep a single local service for the case boards and collections dashboard. Using the existing sandbox runner lets the dashboard reflect approved source changes. Reusing actor authentication and audited product events preserves case history without a database reset. Invitation registration grants only requester access.

## Deployment and external review

The earlier local-only review decision is superseded. Use a hash-checked, single-file GitHub draft to expose a reviewable diff while keeping sandbox approval independent. Preserve the seeded defect on main for repeatable tests. Separate offline rehearsals from the real workspace and prevent the rehearsal from publishing. Use local Docker volumes and an authenticated reminder scan instead of a hosted database and outbound messages. This keeps the demo usable without public exposure or a paid service.

## Guided tour

A separate synthetic tour database lets reviewers switch perspectives without sharing the authenticated rehearsal or publishing changes. Roles rotate short-lived session credentials and every write request is denied in the guide. Direct authenticated access is still required to test approval and editing. Daily model-attempt limits are stored in the rehearsal audit trail to survive restarts.
