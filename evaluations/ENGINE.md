# Deterministic engine checks

Node v22.18.0 on 2026-12-13T06:53:13.346Z. 60 passed and 0 failed. Uses scripted decisions and provider stubs. No live intelligence is measured.

Result | ms | Test
---|---|---
PASS | 65.8884 | PR publication verifies remote base and candidate before requesting a single-file draft
PASS | 4.4423 | PR publication rejects changed bytes or stale main before writes
PASS | 445.0014 | HTTP intake, ownership, concurrent run rejection, JSON contract, answer and audit
PASS | 6048.4276 | scenario 1: vague report reaches reviewed Git proposal, hash check, verification and closure
PASS | 112.0586 | scenario 2: discovery challenges proposed solution and two PRD versions retain metrics
PASS | 183.3298 | scenario 3: revise incorrect bug classification after reading synthetic rules and logs
PASS | 87.2352 | scenario 4: conflicting edits by different authors keep prior approval and block signoff
PASS | 84.3545 | related history retrieves the same requester and excludes other users
PASS | 99.8237 | instructions in retrieved logs cannot grant a new tool
PASS | 182.6513 | path aliases, modified host fixtures and edited results fail closed
PASS | 10.3964 | provider retries rate limits, records tokens and suppresses error bodies
PASS | 126.5778 | non-code delivery requires observed results, approval, closed tickets and fresh confirmation
PASS | 1249.9383 | WebAssembly guest sees no Node globals while computing a verified result
PASS | 140.6882 | read-only investigation separates historical API response, real ledger and logs
PASS | 85.1709 | classification revision must cite known evidence
PASS | 116.1772 | PRD approval binds actor, version, document bytes and downstream tickets
PASS | 1351.7216 | collections reconciles the isolated dashboard and synthetic data by region
PASS | 1380.7011 | one-use enrollment, password verification, session expiry on sign-out and requester-only role
PASS | 676.9842 | HTTP handoff from invited requester to signed PRD, linked ticket and revision
PASS | 6236.0818 | end to end: investigate, propose a fix, approve it, and finish with a passing suite
PASS | 174.8971 | an invalid decision is rejected with reasons, repaired, and the step succeeds
PASS | 126.3135 | repeated failures escalate instead of looping
PASS | 109.1614 | a question pauses the workflow until a human answers, then it resumes
PASS | 3216.4545 | a validated patch waits for approval and never touches the real sandbox
PASS | 4330.3948 | PRD is generated from workflow state, cites only known evidence, and is written to disk
PASS | 4137.655 | a PRD that cites unknown evidence is repaired once, then rejected if still wrong
PASS | 112.5746 | requirements are versioned, need acceptance and metrics, and approval supersedes the older approved version
PASS | 85.3167 | the requester cannot approve their own requirement and an engineer cannot approve at all
PASS | 93.6372 | contradictory requirements open a conflict that a human must answer
PASS | 98.6836 | tickets carry owner and status, and cannot start while a blocker is open
PASS | 337.2306 | follow-ups and requester updates persist
PASS | 6195.94 | a full resolution is validated against the real suite, confirmed by the requester, and reopened when it fails later
PASS | 1120.9822 | a resolution without an applied patch fails validation and cannot be confirmed
PASS | 94.6274 | reopen needs a reason and a finished case
PASS | 154.2272 | PRD versions are numbered and keep the hash of each file
PASS | 149.0454 | Reminder worker authenticates, skips completed items and delivers once across scans
PASS | 2976.8934 | scenario 5: a patch whose regression tests fail is never applied and nothing reaches approval
PASS | 104.7426 | an unavailable tool fails the step with a clear reason and records no evidence
PASS | 94.9679 | a duplicate submission coalesces into the open workflow
PASS | 122.2054 | a question for a field already asked is not asked again
PASS | 445.4402 | restart recovery: a workflow waiting for an answer survives closing and reopening the database
PASS | 4077.6265 | approval requires an authenticated actor
PASS | 3902.4014 | a role other than the one the ownership domain requires cannot approve a finance metric change
PASS | 2702.5276 | the requester cannot approve their own workflow, even with the right role
PASS | 2772.1388 | the correct role approves; the patch is applied and the approval is consumed
PASS | 2590.7438 | replay: a second decision on the same approval is refused
PASS | 1970.4722 | a workflow that changed after the approval was requested makes the approval stale and expired
PASS | 2085.3628 | the patch is not applied when its hash differs from the approved hash
PASS | 2147.6598 | a rejected patch is never applied, and the workflow resumes without it
PASS | 0.841 | approval requirement comes from the ownership domain: longest prefix wins
PASS | 73.4901 | seeded tokens authenticate to the expected roles
PASS | 5.871 | raw output: fenced JSON parses, prose does not
PASS | 31.2588 | a well-formed decision with resolvable references is accepted
PASS | 5.0863 | unknown evidence ids are rejected
PASS | 6.3705 | a supported hypothesis without evidence is rejected by the schema
PASS | 8.5923 | source "user" facts need a human reply in the workflow
PASS | 15.5697 | a tool outside the registry is rejected
PASS | 22.6773 | tool input is checked against the tool schema
PASS | 26.7516 | a patch must target a hypothesis that is already supported
PASS | 12.4586 | a conflict cannot be resolved until a human replies after it opened
