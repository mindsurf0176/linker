# Self-Hosting the Linker Team Server

This guide explains how to deploy the Linker team server with Docker + Caddy, Tailscale Serve, or a managed cloud (Fly.io / Render), create the first owner account in the browser, invite teammates, and connect all 5 AI clients over Remote HTTP MCP.

## 0. 30-second quick start (`linker init` → `linker up`)

```sh
npm run team:init
npm run team:up
```

- `npm run team:init` auto-detects your Tailscale MagicDNS hostname when available and writes a `0600` `.env` with a generated `LINKER_BOOTSTRAP_TOKEN` (otherwise pass `--mode caddy|proxy --origin https://... --yes`).
- `npm run team:up` loads `.env`, creates the parent directory for `TEAM_DB` automatically, and starts the team server.
- Open the printed `bootstrap_url: https://<host>/#bootstrap=<token>` in a browser to create the first owner account without manually pasting the token.
- Under **AI connections**, the issued token card shows **Connect directly (no repo clone required)** snippets for all 5 clients so teammates can attach without cloning the Linker repository.

## 1. Docker Compose + Caddy (automatic HTTPS with a domain)

1. Copy `.env.example` to `.env` and fill in your domain:
   ```sh
   cp .env.example .env
   ```
   - `LINKER_SHARED_ORIGIN=https://linker.example.com` (no trailing slash)
   - `LINKER_DOMAIN=linker.example.com`
   - Optionally set `LINKER_BOOTSTRAP_TOKEN` (16–256 non-whitespace characters). If omitted, a random 64-hex token is printed once to `stderr` on first startup.
2. Start the server and Caddy:
   ```sh
   docker compose --profile caddy up -d --build
   ```
3. If `LINKER_BOOTSTRAP_TOKEN` was omitted, read the one-time token from logs:
   ```sh
   docker compose logs linker
   ```
4. Open `https://linker.example.com` in a browser to complete **Create initial owner**. Once the first account is created, the bootstrap endpoint is permanently disabled.

## 2. Free HTTPS without a domain (Tailscale Serve)

1. Set your Tailscale MagicDNS origin in `.env`:
   ```sh
   LINKER_SHARED_ORIGIN=https://<machine>.<tailnet>.ts.net
   ```
2. Start the default service (bound to `127.0.0.1:4177`):
   ```sh
   docker compose up -d --build
   ```
3. Expose it over HTTPS with Tailscale Serve:
   ```sh
   tailscale serve --bg http://127.0.0.1:4177
   ```
4. Read `bootstrap_token:` from `docker compose logs linker`, then open `https://<machine>.<tailnet>.ts.net` to create the owner account.

## 3. Cloud platforms (Fly.io / Render / Railway)

Behind any TLS-terminating reverse proxy, configure:

- `LINKER_TRUST_PROXY=1`
- `LINKER_BIND=0.0.0.0`
- `PORT=4177`
- `TEAM_DB=/data/team.db` (mounted on a persistent volume)
- `LINKER_SHARED_ORIGIN=https://<your-domain>`
- Optional: `LINKER_BOOTSTRAP_TOKEN=<long-random-secret>`

> In `LINKER_TRUST_PROXY=1` mode, `LINKER_TLS_KEY` and `LINKER_TLS_CERT` must not be set. Health checks use `GET /healthz`, returning `200 {"ok":true}` when SQLite is reachable. `Host` and `Origin` must still match `LINKER_SHARED_ORIGIN` strictly (`X-Forwarded-Host` is ignored).

- **Fly.io**: copy `fly.toml.example` to `fly.toml`, update `app` and `LINKER_SHARED_ORIGIN`, create the `linker_data` volume, and run `fly deploy`.
- **Render**: connect `render.yaml` as a blueprint and fill in `LINKER_SHARED_ORIGIN`; `LINKER_BOOTSTRAP_TOKEN` is generated automatically.

## 4. Invite teammates and connect Remote HTTP MCP

1. The owner issues single-use 24-hour invitation links (`/#invite=<token>`) from **Team & membership**.
2. Teammates open the link in a browser to join — no desktop app or local Node installation required.
3. Under **AI connections**, issuing a token defaults to **Remote HTTP (`--transport http`)**:
   - Codex:
     ```sh
     export LINKER_TOKEN_<NAME>="<token>" && codex mcp add <name> --url https://<host>/mcp/projects/<id> --bearer-token-env-var LINKER_TOKEN_<NAME>
     ```
   - Claude Code:
     ```sh
     claude mcp add --transport http --scope local <name> https://<host>/mcp/projects/<id> --header "Authorization: Bearer <token>"
     ```
   - Gemini CLI:
     ```sh
     gemini mcp add --scope user --transport http -H "Authorization: Bearer <token>" <name> https://<host>/mcp/projects/<id>
     ```
   - Cursor (`~/.cursor/mcp.json`): configure `url` and `headers.Authorization`.
   - OpenCode (`~/.config/opencode/opencode.json`): configure `type: "remote"`, `url`, `headers.Authorization`, and `oauth: false`.
   - Or run `npm run team:connect -- --url https://<host> --project <id> --client all --transport http` to configure all installed MCP clients at once.
4. Teammates who want local Git path auto-detection can switch to **Local stdio**.

## 5. Persistent sessions and backups

- Team browser sessions are stored in SQLite (`team_sessions`) as `SHA-256` hashes, surviving restarts and redeployments.
- Signing out or removing a member revokes their sessions immediately.
- Back up and verify databases with `npm run team:backup -- create|verify|restore`.
