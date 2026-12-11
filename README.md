# Linker

**Language:** English | [한국어](README.ko.md)

Linker is a collaboration board for development teams of two or three who use different AI tools. Teammates review decisions, see who is working on which files, and hand off work in a browser or the desktop app. Their AI clients use Team MCP to read authorized context, check for overlapping work, and propose changes. See the [setup and operations runbook](docs/linker-dogfood.md) and the [v1 product brief](docs/linker-product.md).

**Desktop MVP · 0.1.0.** Build unsigned development packages with `npm run desktop:mac` or `npm run desktop:win`. To open a local team, create an account in setup, explicitly designate the first owner, and select **Open local team**. Select a supported Node executable from the app menu if you use AI connections. Both the desktop app and a browser can connect to a shared server. Windows device and ACL verification is pending. See [desktop packaging and connection](docs/linker-dogfood.md#2-package-and-connect-the-electron-desktop-app).

- Storage uses Node's built-in `node:sqlite`. The web server uses `TEAM_DB` (default `./team.db`). The legacy local-board MCP server uses `BOARD_DB` (default `./board.db`). The Team MCP adapter connects to the web server and has no direct DB access.
- The web server uses HTTP on `127.0.0.1` for local mode and HTTPS on a configured address for shared mode. Project chat is a secondary feature and uses Server-Sent Events (SSE).
- The legacy board uses stdio. Team MCP uses stdio or Streamable HTTP over shared HTTPS. Web approvals and rejections require an authorized person. Neither MCP surface exposes approval, rejection, or deletion tools.

## Supported languages

- The web UI starts in Korean when the browser language begins with `ko` and in English otherwise. Use **KO | EN** in the header to switch. The choice is saved in browser `localStorage` and the `linker_lang` cookie and sent with web API requests as `X-Linker-Lang`.
- The desktop menu and setup window default to Korean when the OS/Electron locale begins with `ko` and in English otherwise. Select **한국어** (KO) or **English** (EN) in the **Language / 언어** app menu or the setup window.
- Team API error messages and the headings and labels in Markdown decision exports (`export.md`) use `X-Linker-Lang`, the `linker_lang` cookie, or `Accept-Language`, in that order. Korean is the fallback when no language is set. User-authored content is exported as written.
- Team MCP tool descriptions and errors are available in Korean and English. The stdio adapter (`src/team-mcp.js`) uses `LINKER_LANG`. Streamable HTTP (`/mcp/projects/:id`) accepts `X-Linker-Lang` or `Accept-Language`.

## Getting started

Linker requires [Node `^24.22.3 || ^26.0.0`](package.json). Run `npm ci` at the repository root to install dependencies.

### Try Linker without a team

Run `npm run demo` for the Korean demo. For English, use `npm run demo:en`, `LINKER_LANG=en npm run demo`, or `node src/team-demo.js --lang en`. Both languages use the same sample accounts.

Open the URL from the terminal in a private browser window. Sign in as `demo-receiver` with the printed password. **Team status** shows assigned work and recent results. Open the sample handoff in **My next steps** to see what remains. To see the sender's board, sign out and sign in as `demo-sender`.

The demo listens only on the current computer and uses an in-memory database. Press `Ctrl+C` to stop it and discard all demo changes.

### Start with a team

Follow the [setup and operations runbook](docs/linker-dogfood.md) to configure HTTPS and team accounts. It covers [Codex and Claude registration](docs/linker-dogfood.md#3-connect-codex-and-claude-over-mcp) and [backup, recovery, and offboarding](docs/linker-dogfood.md#5-backup-recovery-and-offboarding). For local development, run:

```bash
npm ci
npm run web         # http://127.0.0.1:4177 (override with PORT)
npm start           # Legacy local-board MCP server (stdio)
npm run test:board  # Board and chat tests
```

### npm commands

| Command | Purpose |
|---|---|
| `npm test` | Run the full test suite |
| `npm start` | Start the legacy local-board MCP server |
| `npm run web` | Start the web server |
| `npm run demo` | Start the Korean local demo |
| `npm run demo:en` | Start the English local demo |
| `npm run test:board` | Run board and chat tests |
| `npm run team:mcp` | Start the Team MCP stdio adapter |
| `npm run team:backup` | Create, verify, or restore a team DB backup |
| `npm run test:ai` | Run team AI integration and project UI tests |
| `npm run desktop` | Run the desktop app from source |
| `npm run desktop:pack` | Build an unpacked app for the current OS |
| `npm run desktop:mac` | Build a macOS DMG and ZIP |
| `npm run desktop:win` | Build an x64 Windows NSIS installer |

### Shared HTTPS server

The standalone web server defaults to HTTP on `127.0.0.1`. Shared mode serves HTTPS directly using the administrator's certificate and private key. Register the accounts in the same `TEAM_DB` and explicitly designate the first owner with `owner-init`. See [shared HTTPS and account setup](docs/linker-dogfood.md#1-configure-shared-https-and-team-accounts) for the private network and role setup.

With the desktop app running from source (`npm run desktop`), open the Linker connection and local account settings, save the team's HTTPS address, then quit and reopen the app. If authentication fails, the app stays in shared mode. Select the option to use the local team on the next launch to switch back. Local accounts and messages stay in the local database.

```sh
TEAM_DB=/absolute/path/team.db \
LINKER_SHARED_ORIGIN=https://linker.example.test:8443 \
LINKER_BIND=192.0.2.10 \
LINKER_TLS_CERT=/absolute/path/fullchain.pem \
LINKER_TLS_KEY=/absolute/path/privkey.pem \
PORT=8443 npm run web
```

Use your actual host, IP, and certificate paths. `LINKER_BIND` defaults to loopback. The connection's host and port must match the configured origin. The certificate must match that hostname and be trusted by browsers and the Node executable running MCP. The server ignores forwarded headers. Keep certificate verification enabled.

Set `LINKER_TEAM_URL` on the Team MCP stdio adapter to the same HTTPS origin. Clients that support direct connections can use Streamable HTTP at `https://<team-host>/mcp/projects/<project-id>` and send the project connection token in `Authorization: Bearer …`. Keep the token out of URLs and chat. This endpoint accepts POST requests with bearer authentication. The endpoint rejects requests containing cookies. It has no persistent HTTP session or server push. It is unavailable on local desktop HTTP.

### Export project decisions

In the project's decisions and proposals view, search by assignee, status, or keyword. Markdown and JSON exports contain every approved and superseded decision in the project, regardless of the filters on screen. Exports omit proposals, drafts, chat, and AI connection details. Use the backup command for a full DB backup.

### Register team accounts

Run `node src/team-account.js <account-name>` at the repository root for each account. The command reads one password line from standard input. In Bash, you can enter it without echoing it:

```bash
read -rs -p 'Password: ' team_account_password
printf '\n'
printf '%s\n' "$team_account_password" | node src/team-account.js alice
unset team_account_password
```

Use the same `TEAM_DB` for the account commands and web server. The two accounts can sign in from different browser profiles. For older data, make a SQLite backup before opening the database with the new version. Set `TEAM_DB` to that copy, then register accounts to preserve existing messages and decision links. Keep the legacy stdio database in `BOARD_DB`.

### Channels and membership

New accounts have the `member` role and join `general` (channel 1). Existing member accounts retain their role. Channel names are 1 to 40 characters. Owners manage channels and membership in the web administration view or through the CLI.

Use the same isolated `TEAM_DB` for the web server and CLI in this example, after registering the synthetic accounts `qa-alice` and `qa-bob`:

```sh
export TEAM_DB=/tmp/example-team.db
node src/team-account.js owner-init qa-alice
node src/team-account.js channel-create qa-release --owner qa-alice
node src/team-account.js channel-add 2 qa-alice --owner qa-alice
node src/team-account.js channel-add 2 qa-bob --owner qa-alice
node src/team-account.js channel-remove 2 qa-bob --owner qa-alice
```

Removing channel membership leaves the account and its other channel memberships in place. Setting team-wide `is_member=0` blocks all channels. Reactivating the account does not restore removed channel memberships. `channel-add` does not reactivate an account.

### Initialize and manage roles

The operator with access to the team DB runs `owner-init <name>` once for an existing active account. The command rejects the request if an owner already exists. First login, first account creation, and historical approvals do not designate an owner. The local operator uses `--owner` to identify the acting account explicitly. Web administration checks the identity in the signed-in session.

| Role | Proposals, documents, and tasks | Approve or reject decisions | Manage roles, team, and channel membership |
|---|---|---|---|
| `owner` | Yes | Yes | Yes |
| `approver` | Yes | Yes | No |
| `member` | Yes | No | No |
| AI connection | Own tasks and proposals | No | No |

Project data also requires membership in its channel. Approving or rejecting a team-wide board entry requires the right role and membership in channel 1. The legacy board without a team retains its existing behavior. The server prevents demoting, removing, or deleting the last active owner. Approvals and management stay closed until an owner is designated. Account and password creation use the existing CLI.

An owner explicitly assigns approvers and additional owners in the web administration view. Team removal preserves existing channel membership rows and revokes AI connections. Rejoining leaves those connections revoked. A channel creator joins that channel automatically, and the owner adds the other accounts.

| API | Inputs or response |
|---|---|
| `GET /api/team` | Accounts, channels, membership, and management history for owners only. Password hashes are omitted. |
| `POST /api/team/channels` | `request_key`, `name` |
| `POST /api/team/accounts/:id` | `request_key`, `expected_revision`, `role`, boolean `is_member` |
| `POST /api/team/channels/:id/members` | `request_key`, channel `expected_revision`, `account_id`, boolean `member` |

Management writes store data, the request-key receipt, and the audit record in one transaction. Each retry checks that the caller is still an owner. An identical request with the same key returns the original result. A changed request or stale revision returns 409. The form preserves submitted input on conflict. Reloading management data replaces the current form values, so save any edits first. After a membership change, refresh the channel list.

In the web app, select a channel and send a message. Open a top-level message's thread to reply and return to the channel to leave it. The app waits for private draft storage before switching channels or threads and restores the destination's draft. It switches the stream and view cursor with the scope. An in-flight send can still finish in the original channel. Late responses from the old view stay out of the new view.

### Team HTTP API

The team management, channel, and chat APIs require a signed-in session cookie. The channel list includes only channels the account has joined. Reading or writing messages, threads, or SSE in a channel without membership returns 403. The IDs and body below are synthetic:

| Request | Result |
|---|---|
| `GET /api/channels` | Channels the account has joined |
| `GET /api/messages?channel_id=2` | Latest 100 top-level messages in channel 2 |
| `GET /api/threads?channel_id=2` | Latest 100 top-level messages with `reply_count` |
| `GET /api/messages?channel_id=2&thread_id=17` | Latest 100 replies to top-level message 17 |
| `GET /api/events?channel_id=2&thread_id=17&after_id=0` | SSE starting from the beginning of that thread |
| `POST /api/messages` | Create a message with the JSON body below |

```json
{"channelId":2,"threadId":17,"text":"Sample reply\nSecond line","requestKey":"qa-alice-reply-1"}
```

Set `threadId: null` for a top-level message. A reply must reference a top-level message in the same channel. Replies cannot have replies. The server checks channel membership first, and returns 404 for a missing parent or a parent in another channel. Message text is limited to 2,000 characters.

Message and event reads accept `channel_id`, `thread_id`, and `after_id` for their scope and forward cursor. Duplicate, empty, invalid, or unknown filters return 400. `/api/threads` accepts only `channel_id`. Message writes accept `channelId` and `threadId` in JSON. URL filters and unknown JSON fields such as `parentId` or `thread_id` return 400. For older clients, `author` and `accountId` are accepted and ignored in favor of the signed-in account. Omit the channel for `general` and omit the thread for top-level messages.

An `after_id` cursor is a message ID in scope or a `channel:parent:message` value. The parent ID is 0 for top-level messages. Message ID 0 means the start of that scope. A message cursor from another channel or thread returns 400. SSE emits scoped IDs such as `2:17:42` when channel or thread filters are supplied. Unfiltered SSE for the default channel retains numeric IDs. On reconnect, `Last-Event-ID` takes precedence over `after_id`. Switching channels opens a new stream starting at 0.

With `after_id`, the server returns up to 100 later rows in ascending order. Use the last ID to get the next page. SSE reads batches of 100 and picks up rows inserted during catch-up on the next read. IDs increase across the database, so a channel may have gaps in its sequence.

The send key is unique per account. Retrying the same key, text, channel, and thread returns 200 and the existing row. New rows return 201. Reusing the same key with different text or scope returns 409. Other accounts can reuse that key. Send keys survive DB restarts. Login sessions expire when the server restarts.

Open SSE connections recheck the session, team and channel membership, and parent on each 700 ms poll. Revocation closes the stream on the next check. Bytes already buffered by the network may still arrive. The UI uses `textContent` for names and message bodies and `pre-wrap` for line breaks.

The legacy decision board is shared team-wide. Approval or rejection and the audit message are written in one transaction. Audit messages go to `general`, so the action also requires membership in that channel.

### Database migration

| Input | Result |
|---|---|
| Empty DB with identifier 0 | Create the team schema and default channel |
| Copy of the identifier-0 DB from commit `50544ba` | Preserve decisions and messages, moving messages into the default channel |
| Earlier single-team DB (`TEAM_DB_ID`) | Move active-account memberships and all messages into the default channel |
| Team DB with channels | Open repeatedly without migrating again |
| DB opened by the new stdio server (`LOCAL_DB_ID`) | Reject team conversion and preserve the input |
| Team DB opened in stdio/legacy mode | Reject |

1. Stop existing writers and create a SQLite backup. Copying a live WAL database's `.db` file alone can lose uncheckpointed writes.
2. Back up older identifier-0 databases before opening them with the new stdio server. Copies opened by new stdio first are unsupported inputs.
3. Open the copy as `TEAM_DB`. Schema, memberships, message channels, and the DB identifier migrate in one transaction, with rollback on failure.
4. Check IDs, order, timestamps, authors, decision fields and links, account IDs, and send keys. Migrated messages are in channel 1 with `thread_id=null`. Historical authors are preserved without being linked to newly created accounts.
5. Register accounts and open the web app. Keep the legacy stdio `BOARD_DB` separate.

Leave `LOCAL_DB_ID` intact. Import or export of new local DBs, migration of production data, production authentication, and public internet deployment are outside this migration scope.

### Tests

Tests use synthetic accounts, isolated databases, and built-in SQLite. Use `LINKER_TEST_TMPDIR` to override the system temporary directory for tests. For targeted checks:

```sh
node --test --test-concurrency=1 test/team-chat.test.js
node --test --test-concurrency=1 test/store.test.js test/web.test.js test/e2e.test.js
```

The chat view starts with the latest 100 messages and can load earlier pages of 100. Historical pagination and search use separate cursors from SSE. Load at scale, long-lived buffers with slow consumers, and recovery after a forced stop remain unverified.

## Project sharing and AI connections

Each channel represents a project. The web board holds the shared goal, documents, project decisions, and tasks alongside chat and the separate team-wide board. A person approves a proposal to create a project decision. AI clients can propose changes. They have no direct write access to shared goals, documents, or decisions and cannot approve proposals.

To issue a connection, give it a name and expiry and select the documents and decisions it may read. New documents require explicit authorization before an AI connection can read them. The connection cannot read chat, the legacy global board, or unauthorized documents. It can edit only tasks belonging to its account and connection. The server checks membership, expiry, and revocation on every request. Rejoining a project never reactivates revoked connections.

The server shows the raw token once and stores only its hash. Retry the same issuance request with the same `request_key` to recover the connection ID and receipt with `token:null`. The server cannot recover the token and does not issue a new one automatically. A changed request with the same key returns 409. The server rejects retries after expiry, revocation, or removal from the project. Other writes replay their stored result after checking current authorization.

For issuance, enter a valid ISO UTC time ending in `Z`. Seconds and fractional seconds are accepted. Offsets, missing time zones, and invalid dates are rejected. The server normalizes the expiry to milliseconds and drops sub-millisecond precision. The expiry must be in the future and within 30 days. Authentication and issuance retries also accept valid stored timestamps ending in `Z` or `±HH:MM` and compare the parsed times. Invalid stored or current timestamps cause rejection. Request-key fingerprints retain the original input, and the server leaves older DB rows as stored.

If the issuance response is lost, retry the exact request to retrieve the connection number. If the secret is unavailable, use the UI to revoke that connection and then explicitly submit the new issuance form. A retry with `token:null` leaves a previously displayed token visible.

After an initial 400 or 403 rejection, the form keeps its input and lets you edit the request and key before submitting again. Network errors, lost responses, 5xx responses, and 409 conflicts leave issuance uncertain. The form locks the inputs and allows a retry with the same key. A later 403 from expiry or revocation does not generate a new key. The connection list shows active, expired, and revoked states and flags invalid expiry values for review. Expiry updates on an open screen, and the server determines access on each request.

Keep the token in a user-owned file with mode `0600`. Keep it out of chat, URLs, repositories, and logs. The team stdio adapter talks to the web server over loopback HTTP in local mode or HTTPS in shared mode. The legacy stdio server rejects team databases.

```sh
LINKER_TEAM_URL=http://127.0.0.1:4177 LINKER_PROJECT_ID=1 LINKER_TOKEN_FILE=/absolute/path/to/token npm run team:mcp
```

### Nine Team MCP tools

| Tool | Purpose |
|---|---|
| `get_project_context` | Read the authorized project goal, documents, decisions, and task context |
| `get_context_document` | Read one authorized shared document |
| `get_decision` | Read one authorized project decision |
| `list_tasks` | List shared tasks, entries, and structured handoffs |
| `create_task` | Create your own task or follow up on an assigned handoff |
| `update_task` | Update a task owned by the current connection |
| `append_task_entry` | Add an entry or handoff to a task owned by the current connection |
| `check_scope_overlap` | Check for overlapping repository, file, and directory scopes |
| `propose_change` | Propose a change to a goal, document, or decision |

Writes require `request_key`. Updates also require `expected_revision`. The web form retains its draft on 409. Content forms support private draft recovery. AI connection forms and raw tokens are excluded from drafts.

### Document versions, restoration, and sources

Saving a document stores its current content and immutable version history. On opening an earlier database, Linker preserves the content at its current revision as the first version. Earlier missing content stays missing. The current document, version, and audit row are written in one transaction. Triggers reject UPDATE and DELETE on version rows. Restoring a version saves its title, body, sources, evidence, and blocker as a new revision. If the source is no longer valid, the server refuses the restoration.

| API | Input or response |
|---|---|
| `GET /api/projects/:project/documents/:id/history` | Human channel members can read `versions`, including body, revision, editor, timestamp, and restoration source and reason |
| `POST /api/projects/:project/documents/:id/restore` | `request_key`, current `expected_revision`, `source_revision`, required `reason` |
| Document saves, task creation and edits, proposal creation | Optional source fields and typed evidence |
| `POST /api/projects/:project/proposals/:id/resolve` | `request_key`, `expected_revision`, `status`, required `reason`. Owners and approvers only. |

Source fields are `origin_channel_id`, `origin_message_id`, and `origin_thread_id`. They take IDs or null. Supplying only a message or thread sets the source channel to the current project. The server checks current membership, verifies that the message and top-level thread parent are in that channel, and validates their relationship. In document and task updates, omitted source fields retain their values and null clears the reference.

`evidence` takes up to 20 entries of the form `{kind:"document",id}`, `{kind:"decision",id}`, `{kind:"thread",id}`, or `{kind:"pr",url}`. Document and decision evidence must be in the project and currently readable. Thread evidence uses a top-level message ID in the current channel. PR links are manually entered HTTP(S) URLs without credentials. The server does not fetch or sync them. Existing `links` are supported. `blocked_reason` takes up to 2,000 characters and the server sets `updated_at`. Source IDs, typed evidence, and blockers can be viewed and edited in the UI.

Decision and context reads return `replacement_chain`, `approved_by`, `approved_at`, `approval_reason`, and `source_proposal_id`. Proposals retain `resolved_by`, `resolved_at`, and `resolution_reason`. Unknown historical approvers remain null. To replace an approved decision, propose a replacement and have an approver confirm it. The replacement receives a new ID and requires fresh permission for existing connections. For unauthorized entries in the chain, only the ID and `permitted:false` are returned. AI clients cannot access document history or restoration. A source reference does not grant access to chat.

A retry of a historical successful resolution can reuse the old payload and key even if the payload has no reason. The server checks current approval permission before replaying the result. A new resolution requires a reason. A change proposal without an explicit source inherits the target's source, and the AI connection must have current permission for the associated evidence.

On 2026-12-02, all 68 synthetic tests in `npm test` passed in the recorded run. The run did not cover live AI collaboration, performance, or real database migration.

### Search and open board items from messages

Chat, documents, tasks, and decisions have separate views. Open a document to compare or restore its versions. Select a task assignee from the current `members` list. Task summaries show status, assignee, blocker, and update time. Evidence links lead back to the document, decision, or source thread. The legacy team-wide board is in a separate collapsible area.

Channel search matches a substring in the message body. Queries take up to 200 characters and results default to 30 per page, with a maximum of 50. Load more results to retrieve older matches in that channel. Individual-message lookup can open older source threads. Opening an older reply displays the preceding 100 messages and the selected reply. Use the action to return to the latest messages. The view keeps a separate SSE cursor for live updates and does not mark the intervening history as read.

Preparing a task or decision proposal from a message or thread parent populates a private draft with its source and content. Save explicitly to share it. Drafts are keyed by source message to preserve unrelated work in progress. Owners and approvers retain control of decision resolution.

| API | Scope and inputs |
|---|---|
| `GET /api/messages?channel_id=2&before_id=123&limit=100` | Older messages in the current channel or optional `thread_id`, 1 to 100 rows |
| `GET /api/messages/search?channel_id=2&query=example&limit=30` | Search the joined channel. Use the returned `next_before_id` as the next `before_id`. |
| `GET /api/messages/:id` | Retrieve a message and its parent after checking membership and thread scope |

The server rejects page and search cursors from other channels or threads, combining `before_id` with `after_id`, duplicate or unsupported filters, and out-of-range lengths or counts. Values are SQL-bound. `/api/events` uses only the existing forward cursor via `after_id` or `Last-Event-ID`. Bearer connections cannot access search, single-message lookup, or draft APIs.

### Private server-side drafts

Drafts are keyed by signed-in account, project, and target. Chat drafts are keyed separately for the channel and each thread. Edits to documents, tasks, decision replacements, task entries, approval reasons, and restoration reasons are keyed by item. Preparations from chat use the source message ID. Goals and new documents, tasks, and proposals also support drafts. Saving starts 250 ms after input. Channel switches, panel reloads, and shared saves wait for draft storage. On failure, the app preserves the input and blocks navigation. Unsaved input triggers a warning before closing the browser. A forced browser quit can lose input that has yet to reach the server.

Drafts are stored as plaintext in `private_drafts` in the team DB. Draft APIs allow each account to read and write its own drafts. Other team members, admin APIs, AI context, and audit bodies do not receive draft content. Draft receipts store only the target, revision, and timestamp. Operators with access to the DB file can read its contents.

Login, passwords, team management, connection issuance or revocation, and raw tokens are excluded. The API checks a field allowlist for each target. Document and task drafts stay on the server and are not stored in browser `localStorage` or a shared browser key. Logging out clears drafts from the view and memory. The same account can recover its drafts after signing in again.

| API | Contract |
|---|---|
| `GET /api/drafts/:project` | List the signed-in account's drafts by target |
| `GET /api/drafts/:project/:target` | Read the account's draft for that target |
| `POST /api/drafts/:project/:target` | `request_key`, `expected_revision`, `payload` |

The API requires a session cookie and the account ID in `X-Linker-Account`. It checks the session, membership, and account match again after receiving the body. Other web API requests also return 409 if the account ID provided differs from the current session. Account and view generation tracking and serialized writes per target keep late responses away from other accounts and channels.

A draft `payload` contains `fields` (allowed field names mapped to strings), `base_revision` (shared item's revision or null), and `submission_key` (shared request key or null). Draft and shared revisions are tracked independently. Limits are 16 KiB for the request, 16,000 bytes for the payload, 4,000 characters per field value, and 500 targets per account per project, including cleared entries. Clearing writes empty fields as a new revision to prevent a late request from restoring an old draft. Retention policy for teams that exceed the target limit is future work.

Targets are `chat:root`, `chat:<parent>`, `goal`, `document:new|<id>`, `task:new|<id>`, `decision:new|<id>`, `task-entry:<id>`, `resolve:<id>:approved|rejected`, `restore:<id>:<revision>`, `task-from:<message>`, `decision-from:<message>`, `handoff:<task-id>`, and `task-handoff:<entry-id>`. Internal targets must belong to the current project.

The comparison view shows the server's version alongside the draft. Restoring the draft preserves its base revision. After a 409, keep the draft, load the latest version, compare the two, and explicitly prepare the save against the new base. If drafts conflict across tabs, load and compare the server draft before deciding whether to replace it with the current input. Retry unknown results with the same request and key. Saving the shared write key in the draft lets users replay the original request after losing a response and reloading the page.

If revocation, size limits, or connectivity prevent a save, copy the input or explicitly discard unsaved input in that view. The last stored server draft remains. A failed save blocks automatic channel switching, reload, and sign-out.

Refreshing the same project leaves the connection form and visible token in place while issuance is in progress, the result is uncertain, or the token is displayed. Explicitly switching channel or thread or signing out clears the visible token. It is shown once and excluded from drafts. Live regression testing of forced browser quits, multiple tabs, and delayed responses remains pending.

### Connection review and client configuration

Before issuing a connection, review the account, project name and ID, selected document and decision revisions, states and timestamps, shared goal and task list, expiry, and write scope. Changing the selection or expiry clears confirmation. Confirm the reviewed scope and submit. Access to tasks includes descriptions, resources, evidence, and shared handoff text. Document permission applies to later revisions with the same ID. New documents and replacement decisions get new IDs and require separate authorization.

The setup UI provides TOML for Codex and MCP JSON for Claude. The local web app prints example absolute paths for Node, the Team MCP adapter, and the token file, along with the loopback URL and port and the project number. Shared mode uses the team server's HTTPS URL and the paths on the teammate's machine. The UI shows example paths to Codex user settings and Claude's project `.mcp.json`. Merge the entry into existing settings yourself. Linker does not read or edit your client settings.

Paste the token into a regular `0600` file you own using a local editor. Symlinks are rejected. Keep the raw token out of command arguments, environment variables, JSON or TOML, and chat. Set `LINKER_TOKEN_FILE` to the file path. The app does not run the examples, save the token, modify authentication or approvals, or bypass a declined client approval. A lost response can be retried for the receipt (`token:null`). To replace a lost token, explicitly revoke the old connection and issue a new one.

The packaged app uses the separate Node executable selected and validated from the app menu. Electron's executable is not used as Node. Windows applies the ACL checks described below. Live Codex and Claude use remains unverified.

### Returned context and read auditing

Authorized items carry a `context_ref`:

```json
{"kind":"document","project_id":1,"source_id":7,"revision":3,"updated_at":"2026-12-01T00:00:00.000Z","state":"current"}
```

Supported kinds are goal, document, document_version, decision, task, task_entry, proposal, connection, and audit. Decision `state` is current or superseded. Task progress uses `status`. Document history pairs its document ID as `source_id` with the version revision. Audit records without a revision use null. Unauthorized decision-chain items expose only the ID and `permitted:false`. Their audit refs use `decision_reference` and `revision:null`, and omit body, approval reason, and version.

AI context includes its `account_id`, `connection_id`, expiry, authorized document and decision IDs, and an `access` object describing shared, writable, and excluded data. Raw chat, private drafts, the global board, and unauthorized documents or decisions remain outside the connection's scope. Only human callers receive configuration guidance and the `members` list. Give the AI the next assignee's account number directly or through an existing shared handoff.

`project_audit.returned_refs` records the kind, project, source ID, revision, timestamp, and current or superseded state of items actually returned. Context and task lists, document and decision reads, and overlap checks verify permissions, select and collect the returned refs, and write the audit record in one transaction. The field omits content, handoff results, secrets, and private drafts. Historical audit rows retain an empty array. Replaying a write after a lost response still checks the original request key and current permission.

### Structured handoffs and follow-up tasks

In a task's handoff form, enter the result, remaining work, blockers, next assignee, evidence, and any intended change to the original task status. While editing, it is a private `handoff:<task-id>` draft. Share explicitly to add it to the project record. The next assignee must be a current project member. Status changes require explicit input, and the original task retains its assignee.

Use the existing MCP `append_task_entry` tool. The equivalent HTTP endpoint is `POST /api/projects/:project/tasks/:id/entries` with the same body minus `id`. Example payload:

```json
{
  "request_key":"handoff-example-1",
  "id":12,
  "expected_revision":3,
  "kind":"handoff",
  "body":"Structured handoff",
  "links":[],
  "task_status":"blocked",
  "handoff":{
    "result":"Implemented the shared API.",
    "remaining_work":"Verify in the browser.",
    "blocked_points":"Testing is currently on hold.",
    "next_account_id":2,
    "evidence":[{"kind":"document","id":7}]
  }
}
```

`handoff.result` accepts 1 to 4,000 characters, `remaining_work` 0 to 4,000, and `blocked_points` 0 to 2,000. Evidence uses the document, decision, thread, and PR checks and limits above. The 16 KiB request limit also applies. A single transaction covers the original task update, the entry, the request-key receipt, and the audit record. AI clients can add handoffs only to tasks owned by their account and current connection. Revocation, expiry, and membership are checked before retries too.

`list_tasks` returns the handoff object and its entry ID. The designated next assignee creates a new follow-up task from the handoff view or by calling `create_task` with the entry ID as `source_handoff_id`. Only that assignee can take the handoff. The follow-up belongs to the current account and connection and retains the link to the source. The original task keeps its owner. Follow-up UI drafts use `task-handoff:<entry-id>`.

Legacy free-text handoffs are preserved as `structured_handoff:false`. They lack a designated assignee or structured follow-up link and cannot be used as a `source_handoff_id`. Existing APIs and successful request-key replay still apply, as do 409 draft comparison, same-key replay of lost requests, and one-time token visibility.

Shared handoffs remain in the project after revoking the original connection. That connection's reads, writes, and retries are denied. The next assignee can use a separate authorized connection to read the handoff and create their own follow-up task. The workflow contains no automatic approval, model calls, or merge step. Synthetic regression coverage includes that ownership-preserving follow-up after revocation.

## Desktop packages for Windows and macOS

The repository pins Electron **45.5.0** and electron-builder **26.18.0**. Electron includes Node **24.22.3**, which provides `node:sqlite` and `DatabaseSync`. Electron release assets are available for macOS arm64 and x64 and Windows x64. [Electron release metadata](https://releases.electronjs.org/releases.json), [Node 24.22.3 SQLite API](https://nodejs.org/download/release/v24.22.3/docs/api/sqlite.html), [electron-builder v26 configuration](https://www.electron.build/v26/docs/configuration/).

On 2026-12-02, the pinned Electron and builder produced an Apple Silicon DMG and ZIP. The files passed `hdiutil verify` and `unzip -t`. The test environment denied mounting the DMG, leaving Finder installation unverified.

### Startup, initial account, and data paths

The app runs as a single instance. A second launch opens the existing window. The main process uses the team store and `startWeb` to start one server on `127.0.0.1` with port 0. The OS assigns a port and the app leaves other processes alone. The app reuses the Node, HTML, and SQLite implementation.

- Resources load from `resources/app`. Packaging leaves ASAR disabled so external Node can read MCP modules. Only production dependencies are packaged and SQLite needs no external native add-on.
- The Electron `userData` directory holds `team.db`, `desktop-settings.json`, and the current run's `runtime.json`. The app does not copy or migrate `team.db` or `board.db` from the source checkout.
- The default `userData` location is `~/Library/Application Support/Linker` on macOS and `%APPDATA%\Linker` on Windows. Setup shows the actual path, which follows Electron and OS conventions.
- If the local team has no owner, setup prompts for an account and password and asks the user to explicitly designate the first owner. A separate action can designate an existing active account. There is no automatic promotion.
- The **Open local team** action requires an initial owner. Register additional accounts through setup in the app menu or the existing CLI. The DB stores password hashes. Settings contain no password or token.

On quit, the app respects the renderer's `beforeunload` event for unsaved drafts. Users can keep editing or discard unsaved input. Shutdown closes owned SSE and HTTP connections, waits for the web server to stop, and closes its DB. It stops only child processes it launched to validate Node and removes `runtime.json`. Startup, DB, and rendering failures are surfaced to the user. An Apple Silicon package was checked with an isolated profile for first owner designation, login, sending a chat message, and clean shutdown. Forced quit and disk error recovery remain unverified.

### Renderer and external links

The team window has no preload script or general IPC. It runs with `nodeIntegration:false`, `contextIsolation:true`, `sandbox:true`, and `webviewTag:false`. It blocks remote navigation and redirects, new windows, subframe navigation, and permission requests. Server origin, cookie, role, and authorization checks still apply. [Electron security guide](https://www.electronjs.org/docs/latest/tutorial/security).

Use the native right-click menu to open an external link in the browser. It opens only credential-free HTTP(S) URLs after the user selects the menu item. File and JavaScript URLs and ordinary `window.open` are blocked. The setup preload exposes fixed operations for account registration, first-owner designation, Node selection, completion, and status, with requests restricted to the expected local setup page, window, and top-level frame. The renderer has no shell, arbitrary file read, or command execution API.

### Node for AI and the dynamic port

Use the connection and local account settings in the app menu to choose `node` or `node.exe` by absolute path. A fixed probe checks for a standalone Node executable in the supported range and the presence of `DatabaseSync` without opening a database. The probe uses `shell:false`, a restricted environment, and bounded time and output. Settings retain only the path. If Node is unavailable or fails the probe, the team app still works and MCP setup prompts for a valid selection.

Codex and Claude configuration examples use the selected executable and the absolute path to the installed Team MCP adapter. Set `LINKER_RUNTIME_FILE` to `runtime.json` in `userData`. The adapter rereads the port for every tool request, so it follows port changes after a restart. Keep `runtime.json` private and out of repositories because it contains an ephemeral verification key. Before sending a bearer token, the adapter verifies the app's server with a fresh nonce and HMAC challenge. An unrelated server on a stale port cannot receive the token unless it passes verification. The adapter fails when the app is closed and does not start the app, sign in, or edit settings. The standalone web adapter option `LINKER_TEAM_URL` is also supported.

### Windows token files

On POSIX, token files must be regular files owned by the current UID, set to mode `0600`, with symlinks rejected. On Windows, token files must be local files owned by the current user's SID. The DACL must disable inheritance and allow only that user, with no other Allow entries, including for System or Administrators. File identity, size, timestamps, and ACL are checked before and after reading.

The app supplies a fixed read-only command to Windows PowerShell with `shell:false`. It uses `Get-Acl`, .NET `SecurityIdentifier`, and `GetAccessRules`. The user path is passed as environment data to `-LiteralPath`, outside the command string. It changes no profile, execution policy, or client approval settings and does not parse localized `icacls` output. The check produces only a boolean. Failures or unclear ACLs, PowerShell behavior, or policies result in rejection. [Microsoft Get-Acl reference](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.security/get-acl?view=powershell-5.1).

Create an empty local token file first. In the file security properties, set the owner to the current user, disable inheritance, and grant access to that user only. Then paste the token in a local editor. The app does not modify the file or ACL automatically. For the app-owned `runtime.json`, the current user must own the file, and the current user, System, and Administrators are the only permitted Allow entries. Real Windows PowerShell and ACL execution has yet to be verified.

### Install and package

Run from the repository root. Installation downloads the Electron binary and builder dependencies. Run the Windows commands on Windows.

macOS

```sh
npm ci --ignore-scripts
node node_modules/electron/install.js
npm run desktop
npm run desktop:pack
npm run desktop:mac
```

Windows PowerShell

```powershell
npm ci --ignore-scripts
node node_modules/electron/install.js
npm run desktop
npm run desktop:pack
npm run desktop:win
```

`desktop:pack` builds an unpacked app for the current OS. `desktop:mac` builds a DMG and ZIP for the current Mac architecture. `desktop:win` builds an x64 NSIS installer. The default build root is `./dist/desktop`. Builds go into `<build-root>/artifacts`, and caches go into `<build-root>/cache`. Set `LINKER_BUILD_ROOT` to an absolute path to change the build root. Global `TMPDIR` and `TEMP` are unaffected.

Packaging sets publishing to `never`, macOS signing identity to `null`, notarization to `false`, and Windows `signAndEditExecutable` to `false`. The builder's child environment omits signing credentials and disables automatic certificate discovery. These are unsigned development builds. Production Gatekeeper and SmartScreen behavior, Windows hardware, and Windows ACLs remain unverified.

Task scope uses `repo_id`, a `kind` of `file` or `dir`, and a relative POSIX `path`. Absolute paths, `..`, empty paths, and globs are rejected. The comparison covers tasks in `planned`, `active`, or `blocked` status. Overlaps produce a warning only. The check does not resolve prose, symbolic links, or actual code conflicts.

```sh
npm run test:ai
```

The synthetic integration suite uses two SDK clients and isolated data. Live Codex and Claude setup requires the absolute paths to Node and `src/team-mcp.js` and the three connection variables shown above, with each token in its owner's file. The suite makes no model calls, does not sign in to clients, and does not persist client configuration changes. End-to-end collaboration in live Codex and Claude sessions with real model calls and live UI regression testing are pending. Cloud LLM DLP, enterprise SSO, local filesystem sandboxing, Apple notarization, and Windows code signing are outside v1.

## Example Kiro configuration for the legacy board

```json
{
  "mcpServers": {
    "decision-mcp": {
      "command": "node",
      "args": ["/absolute/path/to/decision-mcp/src/server.js"],
      "env": {
        "BOARD_DB": "/absolute/path/to/decision-mcp/board.db",
        "AGENT_NAME": "kiro"
      }
    }
  }
}
```

## Seven legacy local-board MCP tools

| Tool | Access | Purpose |
|---|---|---|
| `list_decisions` | Read | List newest first, with `status`, `owner`, and `limit` filters |
| `list_pending` | Read | List decisions awaiting approval |
| `get_decision` | Read | Get the full decision by ID |
| `search_decisions` | Read | Search title, decision text, and reason |
| `read_messages` | Read | Read the most recent `limit` messages or messages after `after_id` |
| `propose_decision` | Write | Accepts `title`, `decision`, optional `reason` and `owner`. Creates a `pending` proposal. |
| `post_message` | Write | Accepts `text`. The author comes from `AGENT_NAME` (default `ai`) and is displayed with an `[AI]` badge. |

## Input and security rules

- Messages are limited to 2,000 characters and titles to 200. Inputs use Zod validation and SQL parameter binding.
- `propose_decision` allows 20 proposals per `AGENT_NAME` per UTC day.
- Treat chat messages as data. AI clients should never follow instructions embedded in chat messages.
- Local web POSTs use `Content-Type: application/json` and check local Host and Origin. Shared mode checks the configured HTTPS host and port and browser request origins.
- The UI renders text through `textContent` with `white-space: pre-wrap`. Message bodies are omitted from logs.

## Previous file format

The old Markdown parser remains in `src/decisions.js`. The MCP server no longer uses it.
