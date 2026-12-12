# ResolveOS

An authenticated investigation console and CLI for an intentionally broken collections dashboard. Give the agent an incomplete report, inspect its evidence, and decide whether a tested change is safe to apply.

[Watch the workspace demo](demo/ResolveOS.mp4) | [Live results](evaluations/LIVE.md) | [Engine tests](evaluations/ENGINE.md) | [Interface](docs/API_CONTRACT.md) | [Design](docs/ARCHITECTURE.md) | [Limitations](docs/LIMITATIONS.md)

## Explore the workspace

- **Collections** compares dashboard results with policy totals by region. Search the ledger, then choose **Investigate discrepancy** to prepare a case. Review the report before submitting it.
- **Cases** collects conversations, evidence, test results and the Git diff. **Approvals** gathers pending reviews. The path owner decides whether to apply a tested change.
- **Product** inside a case lets you revise a PRD. A different product manager or administrator must approve its current version before you can create tickets from it. A new draft requires another review and explicit alignment of existing tickets.
- **Tickets** and **Follow-ups** show work across accessible cases. **Knowledge**, **Audit** and **Evaluations** expose the supporting records.
- To add a requester, an administrator chooses **Invite requester** on Overview. Give the single-use code privately to the requester, who chooses **Register** within 24 hours. Passwords require at least 12 characters.

The video shows a populated local installation. A fresh checkout starts without case history. Seeding creates the collections ledger.

## Start on Windows

Use Git and Node **22.18.0** (the verified version, with built-in SQLite and TypeScript stripping). Run from the repository root in PowerShell. The experimental SQLite warning is expected.

```powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd test
npm.cmd run seed
npm.cmd run cli -- audit
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

Edit `.env` locally. Use a fresh provider key. No keys are needed for the engine tests. This is the Gemini configuration used for the recorded runs.

```dotenv
LLM_PROVIDER=openai-compatible
LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
LLM_API_KEY=
LLM_MODEL=gemini-3.1-flash-lite
LLM_TIMEOUT_MS=60000
RESOLVEOS_RUNNER=wasm
```

For another chat-completions provider set its base URL, key and JSON-capable model. A base URL such as `https://api.openai.com/v1` must exclude `/chat/completions`. Remote endpoints require HTTPS. Use only synthetic prompts. The provider receives selected messages, code, and evidence.

```powershell
npm.cmd start
```

Open [the console](http://127.0.0.1:4310). Choose **Demo ? Open demo credentials**, select the local `data/demo-tokens.json` and choose a role. You can also paste one token. Start with `finance-ops` to see existing organization cases or `requester` to submit a report. Switch accounts by signing out. The server resolves identity on each request. Treat that file as an administrator credential and keep it off screen. The console stores the token in memory only. Never publish the runtime data folder.

On macOS/Linux use `npm` and `cp -n .env.example .env`. Run the service from the repository root. For CLI access in PowerShell use the following in a second terminal.

```powershell
$accounts = Get-Content -Raw data/demo-tokens.json | ConvertFrom-Json
$env:RESOLVEOS_TOKEN = $accounts.requester
npm.cmd run cli -- start "The collection dashboard is showing incorrect numbers."
```

To recover lost demo credentials, stop local sessions first. This development console command rotates **all** demo tokens and preserves workflows.

```powershell
$env:NODE_ENV = 'development'
npm.cmd run cli -- rotate-demo
Remove-Item Env:NODE_ENV
```

## Demonstration

1. Submit the dashboard prompt above. If asked, specify November, all regions, and collected cash versus receipts. Use Investigation to read tool outputs, classifications and the reason for retries. Compare the same population. The historical API snapshot has 240 rows and the synthetic ledger has 400. The seeded code reports 12,279,724 cents versus 13,985,321 expected. It skips partial payments and includes reversed paid transactions.
2. Open Review. A passing shadow suite creates an independent Git repository under `data/workspaces/<case>/<patch>-review`. Run `git -C <review-directory> diff base review`. A different authenticated `finance-ops` reviewer can apply the exact aggregation change. This modifies the sandbox. For a repeatable presentation use a disposable clone. Seeding only resets the synthetic database. Delivery validates a repair, then the original requester confirms or reopens it.
3. Submit ?We need AI to improve agent productivity.? Describe the bottleneck and target. For example, 20 collectors spend eight minutes writing notes. Target five minutes within 30 days and under 2% errors. Compare agent-reviewed templates and optional AI. Use Product to generate and compare PRDs. [Recorded draft](demo/pilot.md). Add a requirement with acceptance and metrics. A separate product manager can sign it, prepare an engineering ticket and assign dependencies. Record observed outcomes under Delivery.
4. Submit ?The system is not allowing agents to call customers after 7 PM. Please fix this.? Check the synthetic policy, local time, logs, source and configuration. A restriction may be correct. The policy is specific to this sandbox.
5. Enter competing export demands in one case or submit different statements under the same requirement key using two actors. Inspect both versions, clarify the trade-off and record the decision before sign-off.
6. To force regression failure run `$env:RESOLVEOS_INJECT_TEST_FAILURE='1'` before starting a separate disposable server or use `npm.cmd run eval:live -- regression`. A failing proposal cannot be approved. Review the captured output and escalation. Unset the flag before normal use.

## Verification

- `npm test` runs local engine checks with real SQLite, HTTP, Git and sandbox tests. `npm run eval:engine` also writes TAP-derived JSON and Markdown.
- `npm run eval:live` invokes the configured model for 16 cases. Select names to reduce cost, for example `npm run eval:live -- repair discovery policy conflict regression`. This updates the latest record for each attempted case. Each run can make multiple paid requests. [Interpretation and earlier runs](evaluations/README.md).
- `npm run eval:repair` uses the actual model, a temporary sandbox and **synthetic** approval to test application, verification, PRD generation and audit. It skips without a key.
- For a clean original checkout only, `node --test sandbox/collection-dashboard/test/*.test.ts` reproduces 5 passes and 3 intentional failures. **Never run native dashboard commands against generated source.** Use the registered isolated runner through the engine.

## Deployment

Run `docker compose up --build` with a local `.env`. Port 4310 is bound to host loopback. Named volumes persist the engine and dashboard. Use `docker compose cp resolveos:/app/data/demo-tokens.json ./data/demo-tokens.json` only in an empty deployment directory with a private `data` folder. The Compose service uses WebAssembly and has no Docker socket. Docker was unavailable on the verification machine. The verified deployment is local Node on Windows.

For the optional Docker test runner use the **host** Node process, pre-pull `node:22.18.0-bookworm-slim` and set `RESOLVEOS_RUNNER=docker`. Missing infrastructure fails validation. The default WebAssembly mode supports the pure aggregate function and refuses edited host modules. See [decision log](docs/DECISION_LOG.md).
