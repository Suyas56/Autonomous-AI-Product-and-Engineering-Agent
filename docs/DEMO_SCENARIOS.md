# Five demonstrations

Use the [preloaded rehearsal](LOCAL_DEPLOYMENT.md) to inspect existing examples. To reproduce each from scratch, use the [setup guide](../README.md#start-on-windows) in a disposable checkout. A fresh seed gives you a deliberately faulty ledger calculation and no cases. Use separate browser sessions for the requester and reviewer. The live model can ask different questions or escalate. To review without a key, open the [saved model traces](../evaluations/live.json) by the names below and run `npm test` for deterministic checks.

## 1. Investigate incorrect totals

As requester, submit **The collection dashboard is showing incorrect numbers.** If asked, specify November, all regions and collected cash versus receipts. Inspect Investigation and compare the same population. The historical API snapshot contains 240 rows. The synthetic ledger contains 400. The initial dashboard returns 12,279,724 cents against 13,985,321 expected. It skips partial payments and includes reversed paid transactions.

Open Review. Compare the [sample diff](../demo/collection-fix.diff) with the suggested edit. In `repair` all eight tests passed and the case paused for Finance Ops. A different `finance-ops` actor can approve the exact tested patch in this disposable checkout. Check Collections again and validate delivery. The requester can confirm or reopen. Reseeding data alone will not restore the original source. In the standard server a configured reviewer can also open a GitHub draft. See [deployment notes](LOCAL_DEPLOYMENT.md).

## 2. Turn a productivity goal into a pilot

Use these synthetic requester messages from the recorded [pilot](../demo/pilot.md). Send the first as intake and the others as answers when appropriate. Message numbers identify the original trace and can change in a new case.

**U8** We need AI to improve agent productivity.

**U10** Synthetic pilot for 20 collectors. After-call notes in an external CRM take 8 minutes median. Target 5 minutes in 30 days with under 2% transcription errors, and no auto-send. The CRM draft API supports templates. Compare a template-only pilot against AI drafting with agent review. No raw audio may leave the CRM. Supervisors sample 50 notes per week. Capture remaining unknowns for the PRD.

**U15** For this synthetic trial use the CRM draft REST API with existing agent authentication. Audio is recorded in the CRM and stays there. Limit MVP to templates populated by agents. AI should only be a future optional in-CRM experiment after a privacy review. Conclude discovery and document any remaining questions.

Inspect the alternatives, acceptance criteria and unanswered questions under Product. Distinguish targets from observations. Generate a PRD and ask an independent product manager to approve it. Prepare and assign a ticket. Revise the goal, then check that the previous approval cannot advance the stale ticket. The `discovery` evaluation uses a separate set of synthetic replies.

## 3. Revisit an initial bug label

Submit **The system is not allowing agents to call customers after 7 PM. Please fix this.** Clarify that these are outbound calls in customer local time. Ask for evidence from the policy, configuration, logs and source before any change. In `policy` the model changed its initial bug label to a compliance restriction. Check that no patch was proposed. The rule belongs to this fictional organization.

## 4. Keep both stakeholders' decisions

Open a CSV export case. As requester add requirement `download` for immediate exports, with CSV availability as acceptance and a one-second target. Have `product-manager` approve version one. As `compliance` submit a second statement under the same key requiring supervisor approval. Inspect both versions, the original approval and the open conflict. Resolve the disagreement explicitly before signing again.

Run `node --test --test-name-pattern="scenario 4" tests/integration.test.ts` to verify that two authors cannot silently overwrite the decision. The separate `conflict` live trace used a single message containing both positions. It paused correctly but mislabeled the request.

## 5. Recover from a failed repair

Compare `metric` in [the previous run](../evaluations/previous-live.json) (five passing tests, then eight passing after revision) with `regression` (a failed edit followed by seven passing tests and one injected failure). Review the failed validation, subsequent action and escalation. No failed patch should reach approval.

For a new live attempt run `npm run eval:live -- regression` in the disposable checkout. The harness injects a failure, uses a temporary sandbox and replaces that evaluation record. This can incur provider charges. A model that never proposes an edit will not exercise the regression. Check the test counts before claiming a reproduced failure.
