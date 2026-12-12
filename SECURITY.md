# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| `0.1.x` (`main`) | Yes |

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues.

Instead, report them privately using GitHub's private vulnerability reporting:

- Open a draft advisory at `https://github.com/mindsurf0176/linker/security/advisories/new`

Include as much of the following as possible:

- Affected component (`src/web.js`, `src/team-mcp*.js`, `desktop/`, or UI)
- Reproduction steps or a minimal proof of concept
- Any relevant configuration (TLS reverse proxy, bind host, Electron desktop vs standalone server)

## Operational Security Notes for Contributors and Deployers

- Never commit `*.db`, `*.token`, `.env`, or local workspace logs.
- Use HTTPS (`LINKER_SECURE_COOKIE=1` behind TLS) when exposing the shared board beyond `127.0.0.1`.
- Treat project AI connection secrets (`lnkr_...`) and user tokens as bearer credentials and rotate or revoke compromised tokens from the project UI or account settings.
