# ResolveOS

ResolveOS investigates support reports and turns product requests into reviewable requirements. Start with a vague complaint, inspect the evidence the agent collected, and decide whether to approve a tested repair or ask for more information.

[Watch the narrated demo (4:49)](demo/ResolveOS.mp4) | [Subtitles](demo/ResolveOS.srt) | [Try all five scenarios](docs/DEMO_SCENARIOS.md) | [Review the results](evaluations/README.md) | [Read the limitations](docs/LIMITATIONS.md)

## Start the five-case demo on Windows

Start Docker Desktop with Linux containers and run the following from the project root in PowerShell. The five synthetic cases use scripted decisions with real sandbox validation. A Gemini key is optional for exploring them. Configure a local `.env` before starting if you want new live investigations.

```powershell
.\scripts\local-demo.ps1 Start
```

Open [the Docker workspace](http://127.0.0.1:4312). Choose **Explore five scenarios** for a read-only tour. Switch perspectives in the sidebar, use Ctrl+K or Cmd+K to search, and open Conversation to compare a report with its evidence. For authenticated actions choose **Sign in to make changes**, select **Open demo credentials**, choose `data/docker-demo-tokens.json` and sign in as `finance-ops`. Switch to `product-manager` for product reviews or `requester` for intake. Never share the credentials file. See [local operations](docs/LOCAL_DEPLOYMENT.md) for backup, shutdown and the offline Node alternative.

[Review the real draft PR](https://github.com/Suyas56/Autonomous-AI-Product-and-Engineering-Agent/pull/1) created from a separate live investigation. It requires repository access. The Docker rehearsal uses its own case IDs and never pushes to GitHub.

![Operations overview showing open cases, approvals and recent activity](demo/overview.png)

## A case from intake to review

The seeded collections dashboard reports **17,055.97 less** than the ledger supports. The agent can inspect regional totals, read the calculation and payment rules, and test a proposed change in isolation. A separate Finance Ops reviewer decides whether to apply the exact tested change to the sandbox.

<details>
<summary>See the regional reconciliation and transaction explorer</summary>

![Collections dashboard comparing reported and policy totals](demo/collections.png)

</details>

## How it works

```mermaid
flowchart LR
  UI[Web console] --> API[HTTP API]
  API --> Auth[Authenticated actor]
  CLI[CLI] --> Auth
  Auth --> Agent[Agent and decision checks]
  Agent <-->|Proposals and observations| Model[LLM]
  Agent --> Tools[Read-only tools]
  Agent --> Tests[Isolated tests]
  Tests --> Review[Human review]
  Review -->|Approved patch| Sandbox[Sandbox]
  Auth --> Product[PRDs and tickets]
  Agent --> Store[(SQLite and audit log)]
  Product --> Store
```

| Directory | Responsibility |
|---|---|
| [apps/frontend](apps/frontend) and [apps/backend](apps/backend) | Browser console, HTTP routes and typed request contracts |
| [src](src) | Agent, CLI, tools, product workflows, permissions and persistence |
| [sandbox](sandbox) and [knowledge](knowledge) | Sample dashboard, fixtures and organizational rules |
| [tests](tests) and [evaluations](evaluations) | Deterministic tests, model experiments and recorded outcomes |
| [scripts](scripts) and [infrastructure](infrastructure) | Database seeding, web checks and Docker build |
| [docs](docs) and [demo](demo) | Design, scenario guide, recording and example deliverables |

[Architecture](docs/ARCHITECTURE.md) | [API](docs/API_CONTRACT.md) | [Decisions](docs/DECISION_LOG.md) | [Security](SECURITY.md) | [Assignment coverage](docs/REQUIREMENTS_MATRIX.md)

## Explore the workspace

- **Collections** compares dashboard results with policy totals by region. Search the ledger, then choose **Investigate discrepancy** to prepare a case. Review the report before submitting it.
- **Cases** collects conversations, evidence, test results and the Git diff. **Approvals** gathers pending reviews. The path owner decides whether to apply a tested change.
- **Product** inside a case lets you revise a PRD. A different product manager or administrator must approve its current version before you can create tickets from it. A new draft requires another review and explicit alignment of existing tickets.
- **Tickets** and **Follow-ups** show work across accessible cases. **Knowledge**, **Audit** and **Evaluations** expose the supporting records.
- To add a requester, an administrator chooses **Invite requester** on Overview. Give the single-use code privately to the requester, who chooses **Register** within 24 hours. Passwords require at least 12 characters.

The Docker demo includes five cases. The standard Node setup below starts with an empty case list and a seeded collections ledger.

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

Open [the console](http://127.0.0.1:4310). Choose **Demo > Open demo credentials**, select the local `data/demo-tokens.json` and choose a role. You can also paste one token. Start with `finance-ops` to see existing organization cases or `requester` to submit a report. Switch accounts by signing out. The server resolves identity on each request. Treat that file as an administrator credential and keep it off screen. The console stores the token in memory only. Never publish the runtime data folder.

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

Follow the [five scenario walkthrough](docs/DEMO_SCENARIOS.md). The narrated demo shows all five scripted scenarios and compares saved Gemini runs, including a failed repair and a successful retry.

## Verification

The [recorded engine run](evaluations/ENGINE.md) passed 63 checks. The [recorded live runs](evaluations/LIVE.md) met 13 of 16 outcome checks and matched 11 of 16 target labels. These are development examples. A correct pause can still carry a wrong label.

GitHub Actions runs installation, type checking, tests, seeding, audit and `node scripts/smoke.ts` on pull requests and pushes to main. It uses no provider key.

- `npm test` runs local engine checks with real SQLite, HTTP, Git and sandbox tests. `npm run eval:engine` also writes TAP-derived JSON and Markdown.
- `npm run eval:live` invokes the configured model for 16 cases. Select names to reduce cost, for example `npm run eval:live -- repair discovery policy conflict regression`. This updates the latest record for each attempted case. Each run can make multiple paid requests. [Interpretation and earlier runs](evaluations/README.md).
- `npm run eval:repair` uses the actual model, a temporary sandbox and **synthetic** approval to test application, verification, PRD generation and audit. It skips without a key.
- For a clean original checkout only, `node --test sandbox/collection-dashboard/test/*.test.ts` reproduces 5 passes and 3 intentional failures. **Never run native dashboard commands against generated source.** Use the registered isolated runner through the engine.

## Deployment

Run `docker compose up --build` with a local `.env`. Port 4310 is bound to host loopback. Named volumes persist the engine and dashboard. Use `docker compose cp resolveos:/app/data/demo-tokens.json ./data/demo-tokens.json` only in an empty deployment directory with a private `data` folder. The Compose service uses WebAssembly and has no Docker socket. Docker Desktop on WSL 2 and GitHub Actions both exercised the container deployment. The demo script uses a separate Compose project.

For the optional Docker test runner use the **host** Node process, pre-pull `node:22.18.0-bookworm-slim` and set `RESOLVEOS_RUNNER=docker`. Missing infrastructure fails validation. The default WebAssembly mode supports the pure aggregate function and refuses edited host modules. See [decision log](docs/DECISION_LOG.md).
