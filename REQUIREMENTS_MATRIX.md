# Requirements matrix

Status key: **Done** = implemented and covered by an automated test that passed in this build.
**Partial** = implemented, but coverage or the real-model path is missing. **Not done** = not implemented.

Test counts are from `npm test` in this build: 40 pass, 0 fail. Typecheck: exit 0.

## Mandatory scenarios

| # | Scenario | Status | What exists | What is missing |
|---|---|---|---|---|
| 1 | Ambiguous bug: "The collection dashboard is showing incorrect numbers" | Partial | Agent loop investigates tools (db query, source, logs, API fixtures, policies), proposes an exact-match patch, runs the regression suite in a shadow copy, requires approval, applies, re-runs. Seeded defect in `aggregate.ts` (partial payments counted at invoice amount, reversed rows). Product flow validates the resolution and supports reopen. | No scenario-named test. Covered by `orchestrator.test.ts` end-to-end and `product.test.ts` full flow, both with a scripted model. The real model has not been run on the vague prompt (only a fixed problem in `live.eval.ts`). |
| 2 | Ambiguous requirement: "We need AI to improve agent productivity" | Partial | Requirements are versioned, need acceptance and metrics, carry alternatives, and need stakeholder approval. Tickets, dependencies (blockers), follow-ups. PRD generation with evidence citations. | The agent's own reasoning on this prompt (challenging AI necessity, identifying users) is not tested and has no live run. No test for the prompt itself. |
| 3 | Incorrect initial classification: "The system is not allowing agents to call customers after 7 PM" | Partial | Sandbox has `policies/calling-hours.md` (synthetic policy), `config/dialer.json` (restricted), `src/dialer.ts`, `logs/app.log`, dialer tests. Classification is stored with kind and evidence ids and can be revised. `governance.json` marks `config/` as compliance-restricted; patches are limited to `src/*.ts`, so config cannot be changed by the agent. | No scenario-named test. Revision of a classification from evidence is not tested explicitly. The `dialer.test.ts` sandbox tests are not in `npm test`. |
| 4 | Conflicting stakeholder requirements | Partial | `flagContradiction` opens a conflict. Open conflicts block patches and `finish`. A conflict resolves only from a human message after it opened. Earlier agreed requirements stay approved; a new version supersedes the old one. | No scenario-named test. No test that both stakeholder statements are shown side by side in a PRD. |
| 5 | Failed autonomous resolution (regression tests fail) | Done | `scenarios.test.ts`: a patch whose suite fails goes to `failed_validation`, never reaches approval, and the real sandbox is untouched. Attempts are kept as patch rows. Bounded patch attempts; escalation after limits. | Multi-round recovery against a real model is not run. |

## Task 1 — Approval security

| Requirement | Status | Evidence |
|---|---|---|
| Server-side identity; seeded requester, PM, engineer, finance ops, compliance, administrator | Done | `src/security/actors.ts`; `security.test.ts` "seeded tokens authenticate to the expected roles" |
| Approval tied to verified actor, not a display name | Done | `authenticate()` on every write; CLI requires `RESOLVEOS_TOKEN` |
| Finance metric changes need Finance Ops | Done | `governance.json`; `security.test.ts` "a role other than ... cannot approve a finance metric change" |
| Compliance policy changes need Compliance | Done | `governance.json`, `ownershipFor` |
| Engineering changes need engineering review | Done | `governance.json` default for `src/` |
| Unauthenticated approval refused | Done | `security.test.ts` "approval requires an authenticated actor" |
| Requester cannot approve own workflow | Done | `security.test.ts` "the requester cannot approve their own workflow" |
| Approval replay refused | Done | `security.test.ts` "replay" |
| Stale approval (workflow changed) expires | Done | `security.test.ts` "a workflow that changed ... expired" |
| Bound to exact patch hash | Done | `security.test.ts` "the patch is not applied when its hash differs" |
| Rejected patch never applied | Done | `security.test.ts` "a rejected patch is never applied" |
| Unapproved patch never applied | Done | `security.test.ts` (hash and rejection tests) |
| Denials audited | Done | `approval.denied`, `product.denied` events |
| Requirement approval roles restricted | Done | `product.test.ts` "requester cannot approve ... engineer cannot approve at all" |
| Identity is demo-grade, not SSO | Limitation | See HANDOFF.md |

## Task 2 — Agent intelligence

| Requirement | Status | Evidence / gap |
|---|---|---|
| Bug, feature, enhancement, operational/config, duplicate classification | Partial | `classifications.kind` accepts these values. The model chooses them; no test covers each kind. |
| Dynamic classification revisions with evidence references | Partial | Stored with `evidenceIds`; unknown evidence ids rejected (`validate-decision.test.ts`). No revision test. |
| Contextual clarification, no fixed questionnaire | Partial | `ask_user` is model-driven. Fixed fingerprint dedupe only. |
| Persistent facts and unanswered questions | Done | `facts`, `questions` tables; restart test in `scenarios.test.ts` |
| Redundant question prevention | Done | `question.redundant` audit; `scenarios.test.ts` |
| Competing hypotheses and evidence validation | Done | `hypotheses` with `open/supported/refuted`; schema requires evidence for supported hypotheses (`validate-decision.test.ts`) |
| Historical issue retrieval | **Not done** | `issues` table is in the schema, but nothing writes or reads it. |
| Business policy retrieval | Done | `policy_search` tool over `knowledge/policies` and sandbox `policies/` |
| Duplicate issue detection | Partial | Request fingerprint coalescing (`scenarios.test.ts`). Semantic duplicate detection against issues is not tested. |
| Conflicting and outdated knowledge | Partial | Org memory is indexed with `INSERT OR REPLACE`; conflict flow covers stakeholder conflicts only |
| Approved human corrections | Partial | Facts with `source: user` require a human reply. No dedicated correction workflow. |
| Structured versioned PRDs | Done | `prd_versions` with sha256; `product.test.ts` "PRD versions are numbered" |
| Stakeholder conflict detection | Partial | `flagContradiction` is called by code or the operator; the agent does not auto-detect contradictions in tests |
| Bounded recovery and escalation | Done | `orchestrator.test.ts` "repeated failures escalate"; limits in `src/config.ts` |
| No predetermined classification from keywords | Done | No keyword branching in code; classification is model output validated by schema |

## Task 3 — Engineering sandbox

| Requirement | Status | Evidence / gap |
|---|---|---|
| Database records | Done | `sandbox/collection-dashboard/data/collections.db` (seeded by `npm run seed`), `db_query` tool |
| Application logs | Done | `logs/app.log`, readable by `source` tool (`.log`, `.txt` added) |
| API responses | Done | `fixtures/api/*.json` |
| Source code | Done | `src/aggregate.ts`, `api.ts`, `db.ts`, `dialer.ts` |
| Business policies | Done | `policies/calling-hours.md` (synthetic) |
| Dialer configuration | Done | `config/dialer.json` (restricted) |
| Regression tests | Done | `test/*.test.ts`; test runner `SUITE_FILES` includes dialer |
| Controlled failure injection (failed tests) | Done | `RESOLVEOS_INJECT_TEST_FAILURE=1` (`scenarios.test.ts`) |
| Controlled failure injection (unavailable tools) | Done | `RESOLVEOS_INJECT_TOOL_UNAVAILABLE` (`scenarios.test.ts`) |
| Shadow validation preserved | Done | Patches run in `data/workspaces/...`; real sandbox untouched until approval |
| Git-based patch review workflow | **Not done** | No git repo in the project. No `git` commands are issued. |
| GitHub pull request creation | **Not done** | No GitHub integration exists in code. No PR has been created. |
| Local review artifact | Done | `data/reviews/collection-fix.diff` (unified diff of the seeded fix). Verified: applied to a copy, sandbox suite passes 8/8. |
| Restricted code execution; no arbitrary shell | Done | Only the registered test runner runs code. Patch rules in `src/policy/policy.ts`: `src/*.ts|js` only, not tests, under 20,000 chars. |

## Task 4 — Product management and ownership

| Requirement | Status | Evidence |
|---|---|---|
| Versioned requirements | Done | `product.test.ts` |
| Acceptance criteria and measurable metrics required | Done | `product.test.ts` |
| Alternative solutions | Done | `alternatives` field on requirements |
| Stakeholder approval | Done | `product.test.ts` |
| Contradictory requirements | Done | `product.test.ts` "contradictory requirements open a conflict" |
| Actionable engineering tickets | Done | `createTicket` with owner and blockers |
| Ticket status and ownership | Done | `setTicketStatus`; blocked tickets cannot start (`product.test.ts`) |
| Blockers and dependencies | Done | `blockedBy` |
| Pending follow-ups | Done | `addFollowup` / `completeFollowup` |
| Requester progress updates | Done | `requesterUpdate` |
| Resolution validation | Done | `validateResolution`; `product.test.ts` "full resolution validated ..." |
| Reopening unsuccessful resolutions | Done | `reopen`; `product.test.ts` |
| Persistent state | Done | SQLite tables: requirements, tickets, followups, resolutions, prd_versions |
| Frontend | Out of scope | Per brief; contracts in `API_CONTRACT.md` |

## Task 5 — Evaluation

| Requirement | Status | Evidence |
|---|---|---|
| Existing tests retained | Done | `orchestrator`, `prd`, `validate-decision` tests still pass |
| Scenario tests | Partial | Scenario 5 explicit. Scenarios 1–4 covered by feature tests, not scenario-named tests. |
| Paraphrases and unseen requests | **Not done** | No paraphrase tests. Only scripted, deterministic cases. |
| Unauthorised approval | Done | `security.test.ts` (10 tests) |
| Incorrect initial classification | Partial | See Scenario 3 |
| Conflicting requirements | Partial | `product.test.ts` |
| Failed regression tests | Done | `scenarios.test.ts` |
| Tool unavailability | Done | `scenarios.test.ts` |
| Invalid model responses | Done | `validate-decision.test.ts` (raw output, schema, references); repair path in `orchestrator.test.ts` |
| Unknown evidence references | Done | `validate-decision.test.ts`, `prd.test.ts` |
| Duplicate questions | Done | `scenarios.test.ts` |
| Restart recovery | Done | `scenarios.test.ts` (file DB closed and reopened) |
| Prompt injection through retrieved content | **Not done** | Injection config hook exists; no adversarial retrieved-content test |
| Duplicate requests | Done | `scenarios.test.ts` |
| Deterministic engine tests separated from live eval | Done | `tests/` (scripted) vs `evaluation/live.eval.ts` (real model, `npm run eval:live`) |
| Live model evaluation | **Not run** | No `LLM_API_KEY` in the build environment |

## Task 6 — Handoff

| Deliverable | Status |
|---|---|
| `AGENTS.md` | Done |
| `REQUIREMENTS_MATRIX.md` | Done (this file) |
| `HANDOFF.md` | Done |
| `API_CONTRACT.md` | Done |
| `.env.example` | Done |
| `ARCHITECTURE.md`, `IMPLEMENTATION_PLAN.md`, `DECISION_LOG.md` | Done |
| Old `docs/` folder | Folded into the files above and removed |
