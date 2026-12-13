# Local deployment

## Docker Desktop

Start Docker Desktop with Linux containers. From the repository root, run `.\\scripts\\local-demo.ps1 Start` in PowerShell. It builds the app, binds only `127.0.0.1:4312`, creates an isolated rehearsal on first boot and verifies five cases. Click **Explore five scenarios** for the read-only guide. To make changes, use **Sign in to make changes > Open demo credentials** and select `data/docker-demo-tokens.json`. That file grants demo administrator privileges. Keep it local.

- `.\\scripts\\local-demo.ps1 Status` checks readiness, refreshes local credentials and verifies authenticated access.
- `.\\scripts\\local-demo.ps1 Backup` briefly stops the demo, copies the rehearsal directory into a timestamped private folder under `data`, and brings the service back up. The backup contains tokens. Keep it out of source control.
- `.\\scripts\\local-demo.ps1 Stop` stops this demo and retains its named volumes. Start reuses the stored cases. Do not remove volumes to troubleshoot.
- The loopback health endpoint `/healthz` checks SQLite and the seeded ledger. The login verification checks the actual cases. The service uses the registered WebAssembly runner without mounting a Docker socket.

For a Node-only rehearsal, first seed a pristine checkout, then run `npm run demo:prepare` once and `npm run demo`. Use port 4311 and `data/rehearsal/data/demo-tokens.json`. The standard Node server runs separately on 4310. Each workspace has its own actors. Do not interchange their credentials.

## Tour and spending controls

The tour uses an independent SQLite database and a separate sandbox. Role previews are limited to requester, Finance Ops, product manager, compliance and engineer. The tour does not call an AI provider, publish changes or grant write access. It uses a 30-minute session that is replaced on each switch. The five examples are scripted. Their cards open the relevant evidence, document or review.

The credentialed rehearsal permits eight additional cases beyond the five examples, at most 20 further user messages per case and 40 provider attempts per UTC day across all roles. Retries count. This limits request volume, not the total currency amount. In the rehearsal, live evaluation runs, password registration, invitations and GitHub publication are disabled. Use the standard server for those operations.

## Live model and ownership

Copy `.env.example` to `.env` in a new checkout. Use the Gemini settings in the README and a private key to create new cases. Restart after any change. Preloaded cases require no model access. The demo delegates one-minute scans to its authenticated synthetic product manager. Overdue follow-ups are reported once. Pending patch reviews, unanswered questions, blocked tickets and PRDs receive an in-app reminder after 24 hours. Completed and confirmed items are skipped. The standard server requires an explicit `RESOLVEOS_REMINDER_TOKEN` for a product manager.

## GitHub review

On the standard server only, set `RESOLVEOS_GITHUB_REPO` to the owner and repository and `RESOLVEOS_GITHUB_TOKEN` to a repository-scoped credential with contents and pull-request write permissions. Use the sandbox repository layout on main and a repository supporting draft PRs. The preloaded rehearsal disables publication.

Sign in as the independent owner of the aggregate path. Open a pending validated proposal under Review and choose **Open draft PR**. This publishes a single file on a dedicated branch. The endpoint verifies current role, workflow version, original hash, proposed hash and passing tests. It checks the upstream file, the published bytes and the single-file diff. A stale base or failed check blocks creation. Retry reconciles an existing matching branch. A remote branch can remain after a network failure. A draft never authorizes a sandbox change. Verify the remote diff again before considering a merge.

The [example PR](https://github.com/Suyas56/Autonomous-AI-Product-and-Engineering-Agent/pull/1) intentionally remains open to preserve the seeded defect. CI exercises proposal tests against the fix and engine tests against the original seeded app.
