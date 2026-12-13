# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| 1.1.x | ✅ |
| < 1.1 | ❌ |

## Reporting a Vulnerability

Please **do not** open a public issue for security problems.

Use GitHub's private vulnerability reporting on this repository
(**Security → Advisories → Report a vulnerability**), or contact the maintainer
through GitHub. We will try to respond within 7 days.

## Security Model

- The MCP server and the After Effects panel communicate through a local file
  mailbox under `%APPDATA%\AE-MCP\ipc`. The server does **not** listen on a
  network port and does not access the internet.
- `ae_run_script` and `ae_api_call` can execute arbitrary ExtendScript inside
  After Effects. Only connect MCP clients you trust, and treat this plugin as
  equivalent to granting those clients scripting access to After Effects.
- The file mailbox is readable/writable by the current Windows user. Do not
  share the IPC directory with untrusted local users.
- Enabling **Allow Scripts To Write Files And Access Network** in After Effects
  is a global preference. Turn it off when you no longer need script-based
  tools.
