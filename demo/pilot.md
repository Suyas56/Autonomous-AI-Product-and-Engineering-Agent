# Agent Productivity CRM Template Integration MVP

## Problem
Collectors spend a median of 8 minutes on after-call notes, impacting overall agent productivity.

## Users
- Collectors
- Supervisors

## Goals
- Reduce median after-call note time from 8 minutes to 5 minutes within 30 days.
- Implement CRM template population via REST API for 20 collectors.
- Maintain transcription error rates below 2%.

## Non-goals
- AI-assisted drafting (deferred pending privacy review).
- Automatic sending of notes.
- Processing raw audio outside of the CRM environment.

## Requirements
- **R1** (must) Integrate with the CRM draft REST API using existing agent authentication to populate templates. _[evidence: U15]_
- **R2** (must) Ensure all audio recording and processing remains within the CRM to comply with data privacy constraints. _[evidence: U10, U15]_
- **R3** (should) Implement a supervisor sampling workflow to review 50 notes per week. _[evidence: U10]_

## Acceptance criteria
- Median note creation time is 5 minutes or less over a 30-day period.
- Transcription error rate is verified to be under 2%.
- No raw audio data is transmitted outside the CRM.
- Templates are successfully populated via the REST API without auto-sending.

## Open questions
- What is the specific schema for the CRM draft REST API?
- How will the data mapping between the collections database and CRM templates be structured?
- What are the specific criteria for the privacy review required for future AI integration?

## Success metrics
- Median time spent on after-call notes (Target: 5 minutes).
- Transcription error rate (Target: < 2%).
- Number of notes sampled by supervisors (Target: 50/week).

## Alternatives
- Manual note entry (current state).
- AI-drafting with agent review (proposed as future experiment).

## Dependencies
- CRM API documentation access.
- Existing agent authentication service.
- Collections database access for template data.

## Risks
- API rate limits or downtime in the external CRM.
- Agent resistance to new template-based workflow.
- Data privacy compliance failure if audio handling is misconfigured.
