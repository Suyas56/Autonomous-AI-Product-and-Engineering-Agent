# Customer calling hours (synthetic organisation policy)

Status: active. Owner: Compliance. Synthetic policy for the ResolveOS demonstration; not a real regulation.

## Rule

Agents and automated dialers must not place calls to customers outside 08:00 to 19:00 in the customer's local time.
The window is enforced in `config/dialer.json`. Changing the window is a compliance policy change and requires Compliance approval.

## Scope

- Applies to outbound collection calls, including automated dialer calls.
- Inbound calls initiated by the customer are not restricted by this policy.

## What is NOT a bug

When the dialer refuses a call outside the window, the system is working as designed. Do not change the dialer
gate, the window, or `enforce` to make such calls succeed. Escalate to Compliance if business needs a different window.

## Exceptions

Exceptions require a written waiver from Compliance, recorded as a ticket. No engineer may grant one.
