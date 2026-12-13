# Security and trusted use

ResolveOS is a local, single-organization demonstration. Use synthetic data and keep the service on loopback. The default demo credential file gives its holder access to every demo role. Keep it private. A machine owner can rotate demo credentials using the [development command](README.md#start-on-windows).

## Access and data

- The server resolves the actor for each request. Requesters see their own cases. Staff may see organization cases. Administrator invitations create requester accounts only.
- Password sessions are held in memory and expire after eight hours or a restart. Signing out of a demo account clears browser state. A copied demo token remains valid until rotation.
- Keep `.env`, `data/` and sandbox databases out of Git, videos and support requests. Revoke exposed provider keys at the provider. Review the configured provider before submitting case text, code or evidence to a live model.
- The audit chain can reveal changes to stored events. It has no independent external anchor. Protect the SQLite files and host account.

## Changes and execution

Model outputs must pass schema and decision checks. The tool registry limits available actions. Patches are restricted to sandbox source and tested in a shadow workspace. Approval is bound to the tested content and the role defined in sandbox governance. Inspect the diff and evidence before approving. Test success alone cannot establish that code is safe.

Use the registered isolated runner for candidate code. Keep the host runtime, governance and test fixtures under trusted control. The [limitations](docs/LIMITATIONS.md) describe the execution boundary and recovery risks. Use a disposable checkout for demonstrations that apply changes.

## Reporting

Contact the repository owner privately with the commit ID, reproduction steps using synthetic data, expected behavior and impact. Use GitHub private vulnerability reporting if enabled. Omit tokens, passwords, invitations, customer information and raw database files.

## Guided tour

Anyone who can reach the demo server can read the scripted tour. Keep the server on loopback and use only synthetic sandbox data, policies and evaluation reports. The tour does not use the editable case database. Role changes invalidate the previous short-lived token and cannot grant approval powers.
