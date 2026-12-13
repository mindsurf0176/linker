<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/logo-light.svg">
  <img alt="Linker" src="docs/assets/logo-light.svg" height="48">
</picture>

<h3>Shared collaboration board, structured handoffs, and Team MCP server for small dev teams using Codex &amp; Claude</h3>

<p>
  <strong>Language:</strong> English | <a href="README.ko.md">한국어</a>
</p>

<p>
  <a href="https://github.com/mindsurf0176/linker/actions/workflows/ci.yml"><img src="https://github.com/mindsurf0176/linker/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/node-%5E24.22.3%20%7C%7C%20%5E26.0.0-339933?style=flat&logo=node.js&logoColor=white" alt="Node ^24.22.3 || ^26.0.0">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-ISC-2563eb?style=flat" alt="License: ISC"></a>
  <img src="https://img.shields.io/badge/languages-EN%20%7C%20KO-0f172a?style=flat" alt="Languages: EN | KO">
  <img src="https://img.shields.io/badge/platforms-Web%20%C2%B7%20macOS%20%C2%B7%20Windows-475569?style=flat" alt="Platforms: Web, macOS, Windows">
</p>

<p>
  <strong>Download Linker v0.1.0</strong><br>
  <a href="https://github.com/mindsurf0176/linker/releases/download/v0.1.0/Linker-0.1.0-arm64.dmg">macOS · Apple Silicon (DMG)</a> |
  <a href="https://github.com/mindsurf0176/linker/releases/download/v0.1.0/Linker-Setup-0.1.0.exe">Windows x64 (EXE)</a><br>
  Unsigned builds · <a href="https://github.com/mindsurf0176/linker/releases/tag/v0.1.0">Release notes and checksums</a>
</p>

<img src="docs/assets/overview-en.png" alt="Linker Overview Dashboard" width="900">

</div>

**v0.4 in development** · The new features below are available from source. The v0.1.0 installers above predate these changes. [Invite a teammate and connect an AI tool on desktop](docs/linker-dogfood.md#v02), then use `start_work` and `finish_work` to track implementation and hand off results. Opt in to Git path sharing to see new changes that overlap a teammate’s work on the board.

Open **Tasks → Ask a teammate** to request work or a review. [See how to accept and share feedback](docs/linker-dogfood.md#v03).

AI clients receive authorized rules and evidence when starting work. [Review decision changes and check public GitHub PRs and issues](docs/linker-dogfood.md#v04).

<br>

**Linker** gives development teams of 2–3 engineers one shared place for **project decisions, file-level task ownership, and structured handoffs**—even when each teammate works with a different AI tool such as Codex or Claude.

Instead of letting AI agents guess context from noisy chat logs, Linker keeps humans in charge of approvals and per-connection permissions while giving AI clients a narrow, auditable MCP surface.

---

## Why Linker?

- **One source of truth across different AIs:** Teammates see who owns which tasks, which files or directories are active (`check_scope_overlap`), and which decisions are currently approved vs. superseded.
- **Structured handoffs with lineage:** Capture `result`, `remaining_work`, `blocked_points`, `next_account_id`, and `evidence` on handoff. The next teammate creates their own follow-up task (`source_handoff_id`) without overwriting the original task's owner or history.
- **Human-gated approvals & scoped access:** Only authorized human members approve or replace decisions. Each AI connection uses a scoped `Bearer` token (`0600` file on POSIX, single-user ACL on Windows) limited to explicitly shared documents and decisions—never chat, private drafts, or global boards.
- **Zero external infrastructure:** Runs on Node's built-in `node:sqlite`, serves local HTTP or shared HTTPS with SSE updates, ships unsigned Electron desktop builds for macOS & Windows, and supports English and Korean end-to-end.

## Architecture

```mermaid
flowchart LR
  subgraph Team["2-3 Person Dev Team"]
    A["Developer A (Codex / Browser)"]
    B["Developer B (Claude / Desktop App)"]
  end

  subgraph MCP["Scoped Team MCP (14 Tools)"]
    M1["stdio Adapter · src/team-mcp.js"]
    M2["Streamable HTTP · /mcp/projects/:id"]
  end

  subgraph Server["Linker Core (src/web.js · node:sqlite)"]
    S1["Shared Goal, Docs, Decisions & Tasks"]
    S2["Structured Handoffs & Overlap Warnings"]
    S3["Private Drafts & Project Audit Log"]
  end

  A -->|"Bearer token (scoped)"| M1
  B -->|"Bearer token (scoped)"| M2
  M1 -->|"Read allowed context / Propose / Own tasks / Requests"| Server
  M2 -->|"Read allowed context / Propose / Own tasks / Requests"| Server
  A <-->|"Session cookie (approve decisions, manage access)"| Server
  B <-->|"Session cookie (review handoffs, private drafts)"| Server
```

---

## Quick Start (60-Second Demo)

Requires [Node `^24.22.3 || ^26.0.0`](package.json). No database setup is needed to try the in-memory demo:

```bash
git clone https://github.com/mindsurf0176/linker.git
cd linker
npm ci --ignore-scripts
npm run demo:en   # or `npm run demo` for the Korean sample dataset
```

1. Open the URL printed in the terminal in a private browser window (`http://127.0.0.1:<port>/?project=1`).
2. Sign in as **`demo-receiver`** using the printed password to inspect **Team status**, pick up the sample handoff in **My next steps**, and switch channels in the split **Team chat** panel (`#general` / `#checkout-ui`).
3. Sign out and sign in as **`demo-sender`** to inspect the owner view and **Team and membership**. Press `Ctrl+C` to exit and discard the in-memory demo database.

---

## Screenshots

<table>
  <tr>
    <td width="50%">
      <strong>Task Board, Status Filters &amp; Handoffs</strong><br>
      <sub>Filter tasks by status chip, inspect overlap scopes, and expand structured handoffs beside the split chat panel.</sub><br><br>
      <img src="docs/assets/tasks-en.png" alt="Linker Tasks View">
    </td>
    <td width="50%">
      <strong>Cross-Channel Team Chat &amp; Private Drafts</strong><br>
      <sub>Switch chat channels independently without leaving the active project board, with SSE updates, threads, and server drafts.</sub><br><br>
      <img src="docs/assets/chat-en.png" alt="Linker Cross-Channel Chat View">
    </td>
  </tr>
</table>

<details>
<summary>Mobile responsive layout (390×844)</summary>
<br>
<img src="docs/assets/mobile-en.png" alt="Linker Mobile Overview Layout" width="390">
</details>

---

## Team MCP (14 Tools)

Connect Codex or Claude with one command via `npm run team:connect` (reads the secret from a hidden prompt/stdin, verifies the live server, writes a `0600` token file, and registers MCP without putting secrets in CLI flags or config files), or configure [src/team-mcp.js](src/team-mcp.js) / Streamable HTTP at `https://<team-host>/mcp/projects/<project-id>` manually. Full setup and `verify` options are in [Connect Codex and Claude over MCP](docs/linker-dogfood.md#3-connect-codex-and-claude-over-mcp).

| Tool | Access | Purpose |
|---|---|---|
| `get_project_context` | Read | Read authorized goal, documents, decisions, and tasks with `context_ref` metadata |
| `get_context_document` | Read | Read one explicitly authorized shared document |
| `get_decision` | Read | Read an authorized decision, replacement history and affected tasks |
| `list_tasks` | Read | Read tasks, entries, handoffs and work requests |
| `request_work` | Write | Request work or a review from a teammate |
| `respond_work_request` | Write | Accept and receive a brief, decline a request or cancel a sent request |
| `get_task_brief` | Read | Read rules, evidence, decision changes, related work and saved GitHub status |
| `start_work` | Write | Start work and receive a task brief and path overlaps |
| `finish_work` | Write | Record the outcome, status and optional handoff together |
| `create_task` | Write | Register your own task or create a follow-up from `source_handoff_id` |
| `update_task` | Write | Update a task created under the current account and connection (omitted description, status and links are preserved) |
| `append_task_entry` | Write | Append a result note, proposal link, or structured handoff |
| `check_scope_overlap` | Read | Warn on overlapping `repo_id` + `file` / `dir` paths across active work |
| `propose_change` | Write | Propose a goal, document, or decision change for human approval |

> Only authorized humans resolve proposals. Accepting a work request leaves project decisions unchanged.

---

## Supported Languages

- **Web UI:** Starts in Korean when the browser language begins with `ko`, and in English otherwise. Use **KO | EN** in the sticky header at any time; the choice persists in `localStorage` (`linker-lang`) and cookie (`linker_lang`), and is sent as `X-Linker-Lang`.
- **Desktop app:** Defaults from the OS/Electron locale (`ko*` → Korean, otherwise English) and can be switched via the **Language / 언어** menu or the setup window.
- **API, Markdown exports &amp; CLIs:** HTTP errors and `export.md` headings/labels follow `X-Linker-Lang` → `linker_lang` cookie → `Accept-Language` (defaulting to Korean when unset; user-authored decision text is exported verbatim). Admin/backup CLIs accept `LINKER_LANG=en`.
- **Team MCP:** `src/team-mcp.js` honors `LINKER_LANG`, and Streamable HTTP honors `X-Linker-Lang` / `Accept-Language`.

---

## Documentation

| Document | Description |
|---|---|
| [Setup &amp; Operations Runbook](docs/linker-dogfood.md) | 2–3 person team HTTPS server setup, Electron packaging, Codex/Claude MCP config, and backups ([한국어](docs/linker-dogfood.ko.md)) |
| [Technical Reference](docs/reference.md) | Full HTTP APIs, DB migration rules, private draft contracts, audit refs, and Windows ACL checks ([한국어](docs/reference.ko.md)) |
| [Product Brief (v1)](docs/linker-product.md) | v1 product boundaries, core workflows, and non-goals ([한국어](docs/linker-product.ko.md)) |
| [Security Policy](SECURITY.md) | Threat model summary, token storage rules, and vulnerability reporting |
| [Contributing](CONTRIBUTING.md) | Local development, test commands, and bilingual UI/security checklists |

## npm Commands

| Command | Purpose |
|---|---|
| `npm test` | Run the Node test suite |
| `npm run test:electron` | Check scope selection, token issuance and reconnection across desktop launches in an isolated profile |
| `npm run demo:en` / `npm run demo` | Start the English or Korean in-memory demo |
| `npm run web` | Start the web server (`http://127.0.0.1:4177` by default, or HTTPS via `LINKER_SHARED_ORIGIN`) |
| `npm run team:mcp` | Run the Team MCP stdio adapter |
| `npm run team:connect` | Save a `0600` token file from hidden input, probe the server, and register Codex/Claude MCP (`verify` re-checks later) |
| `npm run team:backup` | Create, verify, or restore a team SQLite backup (`0600`) |
| `npm run desktop` | Run the Electron desktop app from source |
| `npm run desktop:mac` / `npm run desktop:win` | Package unsigned macOS (DMG/ZIP) or Windows x64 (NSIS) development builds |
| `npm start` | Start the legacy local-board stdio MCP server (`src/server.js`) |

---

## Scope &amp; Verification Status (`v0.1.0`)

- **Included in v1:** Team web board with split multi-channel chat, structured handoffs &amp; overlap warnings, private per-account server drafts, scoped Team MCP (stdio &amp; Streamable HTTP), backup/restore CLI, bilingual EN/KO UI &amp; docs, and unsigned Electron development builds (`./dist/desktop` by default, override via `LINKER_BUILD_ROOT`).
- **Live MCP verification:** Verified end-to-end 2-client collaboration over local self-signed shared HTTPS (`NODE_EXTRA_CA_CERTS`) and `src/team-mcp.js` using native Codex and Claude Code (via local OpenCodex): authorized document/decision reads, denial of unpermitted items/raw chat/private drafts, file/dir scope overlap warnings, handoff to linked `source_handoff_id` follow-up task, human-gated approval, unexposed replacement decisions until explicit grant, and immediate denial after revocation.
- **Pending / outside v1:** Direct Anthropic-API Claude Code sessions (outside local OpenCodex), live multi-device 2–3 teammate pilots, physical Windows installation and PowerShell ACL execution, and v1 exclusions (Apple notarization, Windows code signing, enterprise SSO, cloud LLM DLP filters, local filesystem sandboxing).

---

<div align="center">
  <sub>Licensed under the <a href="LICENSE">ISC License</a>.</sub>
</div>
