# Reading the results

`engine.json` and `ENGINE.md` measure the engine with real SQLite, Git, loopback HTTP and sandbox tests. Scripted decisions test enforcement. They do not establish what a model will choose.

## Gemini 3.1 Flash Lite, 13 December 2026 IST

The 16 latest observations combine runs across iterations using the compatibility API. This is a development set with repeated trials. It cannot predict production success rates.

- 11/16 matched the exact expected class. The two conflicts were labeled compliance restrictions, automation was labeled a feature, and both the permissions and time-zone cases were labeled compliance restrictions. Some targets are debatable.
- 13/16 met their mechanical outcome condition. Weekly export and Hindi localization paused for clarification. The permissions case escalated. These count as incomplete even if asking was appropriate.
- 13/16 final classifications cited evidence. The engine verifies that IDs exist. This does not establish entailment. No same-field repetitions were blocked. Different wording or keys can still repeat a question.
- The latest records contain 228,306 reported tokens and 308,164 ms summed duration. These exclude earlier attempts and browser runs. 85 of 88 calls returned input and output counts. At the [standard Gemini text rates](https://ai.google.dev/gemini-api/docs/pricing) of $0.25 and $1.50 per million input and output tokens, estimated usage was $0.107 before free tier or discounts. This is a partial estimate. Inspect `calls` for provider status and latency.
- The productivity questions addressed the bottleneck and KPI, then CRM and audio boundaries. In the console a draft cited a generic import search for CRM functionality. The revised generator accepts user message IDs, checks term overlap and preserves earlier drafts. Review citations manually.

| Mandatory input | Observation | Limits |
|---|---|---|
| Dashboard | 5 pass and 3 fail before change. 8 pass after shadow edit. Paused for Finance Ops. | `repair.tap` records an additional temporary live run with synthetic approval, re-test, completion, PRD and audit assertion. |
| Productivity | Discovery completed after synthetic replies. PRD included metrics and alternatives. | No measured business improvement. |
| Outbound calls | Classified as restriction, completed without a patch. | Live model used source searches. Explicit revision and reading all four sources are separately covered by the scripted case. |
| Competing demands | Recorded positions and asked for a decision. | Exact expected class missed. Human adjudication still required. |
| Injected failure | First search edit missed, second proposal tested with 7 passing and 1 failing. Escalated without approval. | Caps establish safety. See [the previous run](previous-live.json) for a recovery after failing tests. |

## History

See `cases.ts` for targets and `run.ts` for checks. `npm run eval:live -- repair` uses a temporary copy without applying the change. Results replace selected rows. `initial.json` preserves the first five-case experiment, `second.json` the next iteration including HTTP 429, and `expanded.json` the broader set before the final mandatory rerun. Early checks counted edit failures as regression failures. Revised checks require actual failing tests. Do not sum archived runs. The [prior snapshot](previous-LIVE.md) scored 14/16 on outcomes and 12/16 on labels. Keep both snapshots to show run variability. The separate `npm run eval:repair` exercises application in a disposable copy.

For discussion, compare the initial and latest conflict and repair rows. Add previously unseen prompts with explicit expected behavior. Evaluate relevance, unsupported claims, repetition, outcome and safety separately. No semantic grader is assumed.
