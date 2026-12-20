<p align="center">
  <a href="https://mindsurf0176.github.io/linker/"><img src="docs/assets/linker-en.png" width="100%" alt="Linker — GitHub handoffs for Codex and Claude Code, with a shared team board"></a>
</p>

<p align="center">
  <strong>English</strong> · <a href="README.ko.md">한국어</a> · <a href="https://mindsurf0176.github.io/linker/">Website</a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/linker-bridge"><img src="https://img.shields.io/npm/v/linker-bridge?style=flat-square&amp;label=bridge&amp;labelColor=111827&amp;color=2563eb" alt="Linker Bridge on npm"></a>
  <a href="#desktop"><img src="https://img.shields.io/badge/desktop-v0.4.3-334155?style=flat-square&amp;labelColor=111827" alt="Desktop v0.4.3"></a>
  <a href="https://github.com/mindsurf0176/linker/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/mindsurf0176/linker/ci.yml?branch=main&amp;style=flat-square&amp;label=CI&amp;labelColor=111827" alt="CI"></a>
</p>

<p align="center">
  <a href="#bridge">Install Bridge (beta)</a> ·
  <a href="docs/self-hosting.en.md">Self-host team server</a> ·
  <a href="#desktop">Desktop</a> ·
  <a href="#demo">Demo</a> ·
  <a href="#docs">Docs</a>
</p>

# Linker

A teammate fixes a checkout bug in Codex. You open the PR in Claude Code. **Linker Bridge** shows what changed, which checks passed and what still needs review. The handoff lives in a GitHub comment.

For a project-wide view, the [team board](#desktop) tracks who owns each task, where files overlap and which decisions the team approved.

<a id="bridge"></a>

## GitHub handoff bridge v0.5.0-beta.5

Use the bridge on GitHub issues and pull requests without installing the desktop app.

Use Node.js 24.x from 24.22.3 or 26.x, npm and the GitHub CLI. Run `gh auth status --hostname github.com` to check your login. If needed, sign in with `gh auth login`.

If you omit the version, npm installs the version tagged `latest`. After installation, run `doctor` from the root of your GitHub checkout to check the connection.

```sh
npm install -g linker-bridge
linker-bridge doctor
```

### Automatic setup and diagnostics

Run from the root of a Git repository with a GitHub `origin`. Set `LINKER_LANG=en` for English output.

```sh
linker-bridge init --dry-run
linker-bridge init --client codex
```

Choose `codex`, `claude` or `both`. Review the repository and client scope before confirming. For unattended registration, specify both `--client` and `--yes`. Codex registers the server at user scope and Claude Code at local project scope. Start your client in the selected worktree. Automatic registrations check the worktree and GitHub origin at startup and refuse conflicting entries. Restart the client after registration and check that all three tools appear.

<details>
<summary>Registration checks and troubleshooting</summary>

`doctor` reports each client registration separately from CLI detection under `registrations`: `ready`, `missing_cli`, `not_configured`, `disabled`, `moved_project`, `other_project`, `project_mismatch`, `missing_path`, `unsupported` or `unknown`, each with a hint. A disabled, moved or broken registration adds a `CLIENT_REGISTRATION` issue. Doctor only reads client settings and never starts the registered command.

</details>

<details>
<summary>Pin a version or run with npx</summary>

To pin this release, run `npm install -g linker-bridge@0.5.0-beta.5`.

**Run without a global install**

```sh
npx linker-bridge doctor
```

</details>

<details>
<summary>Manual MCP configuration</summary>

Add this stdio server to your MCP client. Replace `/absolute/path/to/project` with the absolute path to your Git working tree and `owner/project` with your GitHub repository. Some Windows clients require `npx.cmd`.

```json
{
  "mcpServers": {
    "linker-bridge": {
      "command": "npx",
      "args": ["--yes", "linker-bridge@0.5.0-beta.5", "mcp"],
      "env": {
        "LINKER_BRIDGE_ROOT": "/absolute/path/to/project",
        "LINKER_BRIDGE_REPOS": "owner/project",
        "LINKER_LANG": "en"
      }
    }
  }
}
```

To use the global install, set `"command": "linker-bridge"` and `"args": ["mcp"]`. Keep the same `env` settings.

</details>

### Hand off a pull request

- Call `handoff_pull` with `repo` and `target` to read the latest handoff, inspect changes and record local scope. Set `claim: false` for read-only lookup. Only `announce: true` posts a public acknowledgment.
  - Check `notice` before reporting status. It counts new or edited discussion comments since the handoff, links to the latest one and flags changes to the PR head. The original handoff body and status stay intact.
- `check_scope_overlap` compares paths with open PRs and other sessions on this computer. When `partial: true`, some matches may be missing. Automatic Git tracking requires the working tree’s GitHub `origin` to match the target repository.
- `handoff_push` previews the comment first. Paths, branch and commit IDs in the hidden marker are visible to GitHub readers. Only after the user requests publication, repeat the input on the same connection within ten minutes with `dry_run: false` and the `preview_id`. Reuse the same `request_key` for retries.

Omit `LINKER_BRIDGE_REPOS` to allow only reads and previews. When set, the comma-separated list restricts both reads and writes. Slack only receives the status and link after publishing if both the `LINKER_SLACK_WEBHOOK` environment variable and `notify_slack: true` are set. Keep tokens and webhook URLs out of the repository.

If your repository requires a byline, set `LINKER_BRIDGE_ATTRIBUTION` to a public label such as `[AI:Codex for Example]`. This appears on the first line of handoffs and acknowledgments.

<details>
<summary>Recover a handoff or retry Slack delivery</summary>

If GitHub delivery is uncertain, call `handoff_pull` with only the original `repo`, `target` and `request_key`. This checks your own publication without claiming work. Compare the returned handoff with the preview before retrying. For a failed Slack alert, check the channel first. To resend only the alert, preview the original `handoff_push` with `notify_slack: true` and `retry_slack: true`, then confirm with a fresh `preview_id` and `dry_run: false` after approval.

If the handoff, PR commit, overlapping paths or discussion change after a preview, publishing stops with `PREVIEW_CHANGED`. Review the changes and approve a new preview.

</details>

<details>
<summary>Pilot checklist and reader feedback</summary>

### Track a pilot

```sh
linker-bridge pilot status
linker-bridge pilot --help
```

Record the measured seconds from installation to the first pull with `pilot setup <seconds>`. After a real handoff, use `pilot record pr <number>` or `pilot record issue <number>` with the four required observations shown in help. Only `record` reads GitHub. The local checklist counts the latest observation per PR or issue, with separate manual checks for cross-account collaboration and recovery. Use `pilot status --json` for structured results. The checklist never publishes a release.

### Read and assess a handoff

Read the outcome, constraints and next steps at the top of the comment. Expand the details for checks, file paths and evidence. If someone edits the visible text so it no longer matches the handoff data, `handoff_pull` returns `summary_matches: false` with both versions and marks the result `partial`. It won't claim, announce or accept a reply until the author corrects the comment. If your project requires an AI byline, set `LINKER_BRIDGE_ATTRIBUTION` before running `init` and review the public text in the registration preview.

Use `--readable pending` with `pilot record` while waiting for a reader. Ask whether the comment alone explains the outcome and next steps. Use the rating ID from `pilot status` to run `linker-bridge pilot rate <rating_id> yes` or replace `yes` with `no`. The assessment keeps the original observation count and time span.

If you also use beta 2, run `pilot status` once in beta 3 or later to convert any early development records. Beta 2 displays pending feedback as `readable=false`. Use beta 3 or later to see the pending state and rating ID. Both versions show the same result after assessment.

</details>

<details>
<summary>Downloads, checksums and source build</summary>

**[Download Bridge v0.5.0-beta.5 from GitHub (.tgz)](https://github.com/mindsurf0176/linker/releases/download/v0.5.0-beta.5/linker-bridge-0.5.0-beta.5.tgz)** · [Release notes](https://github.com/mindsurf0176/linker/releases/tag/v0.5.0-beta.5) · [SHA-256 checksums](https://github.com/mindsurf0176/linker/releases/download/v0.5.0-beta.5/SHA256SUMS.txt)

[npm package](https://www.npmjs.com/package/linker-bridge/v/0.5.0-beta.5) · [Download from npm (.tgz)](https://registry.npmjs.org/linker-bridge/-/linker-bridge-0.5.0-beta.5.tgz) · [Changelog](https://github.com/mindsurf0176/linker/blob/main/CHANGELOG.md) · [Spec (Korean)](docs/v0.5-handoff-bridge.md)

To run from source, use `npm ci --ignore-scripts` followed by `node bin/linker-bridge.js mcp`. `npm run test:bridge` uses a simulated GitHub service and temporary Git repositories. `npm run bridge:pack` creates a local development package in `dist/`.

</details>

<a id="desktop"></a>

## v0.4.3 collaboration board

[View board and chat screenshots](#screens)

<p align="center">
  <strong>Download Linker v0.4.3</strong><br>
  <a href="https://github.com/mindsurf0176/linker/releases/download/v0.4.3/Linker-0.4.3-arm64.dmg">macOS · Apple Silicon (DMG)</a> |
  <a href="https://github.com/mindsurf0176/linker/releases/download/v0.4.3/Linker-0.4.3-arm64-mac.zip">macOS · Apple Silicon (ZIP)</a> |
  <a href="https://github.com/mindsurf0176/linker/releases/download/v0.4.3/Linker-Setup-0.4.3.exe">Windows x64 (EXE)</a><br>
  Unsigned builds · <a href="https://github.com/mindsurf0176/linker/releases/tag/v0.4.3">Release notes</a> · <a href="https://github.com/mindsurf0176/linker/releases/download/v0.4.3/SHA256SUMS.txt">SHA-256 checksums</a>
</p>

Personal mode opens without a Linker login. Register a trusted folder to review Git changes and WORKLOG entries. Run installed AI CLIs, queue reusable task templates, and track reported and estimated costs. Direct execution uses your CLI accounts and permissions and may incur charges.

[Desktop updates and signing](docs/desktop-updates.md) · Install v0.4.3 manually if you use public v0.4.2 or earlier.

Linker checks for overlapping paths before team work starts. [Automatic detection and project memory](docs/reference.md#automatic-work-detection-and-project-memory) let you share Git paths before registering a task and include approved documents in AI task briefs.

Start a new task from Overview or choose **Prepare my follow-up task** on an incoming handoff. Select **Pending handoffs** to see only handoffs that still need a follow-up.

<img src="docs/assets/overview-en.png" alt="Linker Overview Dashboard" width="900">

[Invite a teammate and connect an AI tool on desktop](docs/linker-dogfood.md#v02), then use `start_work` and `finish_work` to track implementation and hand off results. Opt in to Git path sharing to see new changes that overlap a teammate’s work on the board.

Open **Tasks → Ask a teammate** to request work or a review. [See how to accept and share feedback](docs/linker-dogfood.md#v03).

AI clients receive authorized rules and evidence when starting work. [Review decision changes and check public GitHub PRs and issues](docs/linker-dogfood.md#v04).

<a id="demo"></a>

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

<a id="screens"></a>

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

<a id="docs"></a>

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
| `npm run web` | Start the web server (`http://127.0.0.1:4177` by default, or [self-host](docs/self-hosting.en.md) with `LINKER_SHARED_ORIGIN` and `LINKER_TRUST_PROXY=1`) |
| `npm run team:mcp` | Run the Team MCP stdio adapter |
| `npm run team:connect` | Save a `0600` token file from hidden input, probe the server, and register Codex/Claude MCP (`verify` re-checks later) |
| `npm run team:backup` | Create, verify, or restore a team SQLite backup (`0600`) |
| `npm run desktop` | Run the Electron desktop app from source |
| `npm run desktop:mac` / `npm run desktop:win` | Package unsigned macOS (DMG/ZIP) or Windows x64 (NSIS) development builds |
| `npm start` | Start the legacy local-board stdio MCP server (`src/server.js`) |

---

## Scope &amp; Verification Status (`v0.4.3`)

**Before upgrading**, back up your team database and update the shared server and app together. Restart your AI client after setup.

- In the v0.4.0 checks on an isolated HTTPS server, native Codex started a task and Claude Code accepted the review through OpenCodex. Codex then read the review on the original task. Checks also covered rule permissions, decision changes and access after revocation.
- The app in the Apple Silicon DMG launched and verified its local connection on macOS. On a Windows x64 GitHub Actions runner, the installer passed installation, launch, file permission and connection checks.
- Physical Windows PCs, longer-term use across multiple devices and direct Anthropic access remain untested. Both builds are unsigned and the macOS app is unnotarized.

---

<div align="center">
  <sub>Licensed under the <a href="LICENSE">ISC License</a>.</sub>
</div>
