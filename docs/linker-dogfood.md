# Linker v1 setup and operations runbook

**Language:** English | [한국어](linker-dogfood.ko.md)

This runbook assumes two or three people sharing one project. One person administers the HTTPS server and team database on macOS or Linux. Teammates connect from a browser or the desktop app. Use sample work and decisions to walk through sign-in, handoff, and restoration before bringing in team data.

<a id="v02"></a>

## Two-person workflow

Update both the shared server and the app to v0.4.3. Start with a shared HTTPS server and an owner as described in section 1.

1. The owner selects a project under **Invite a teammate** and shares the link privately. Each link works once within 24 hours and can be revoked before use. In a signed-out browser the recipient creates an account with a 12–256 character password. They join the selected project and can see the legacy team board. Use membership management for existing accounts.
2. Open the same server on each desktop. Review allowed sources and issue a personal token. In **Connection & Local Account Setup → Connect AI tools**, select a client, enter the project number and paste the token. Install a supported Node and the selected CLI first. Choose the working folder for Claude Code. Restart the client after registration.
3. To share Git paths, select the repository root and enable sharing. Agree on one repository ID such as `shop`. For CLI registration add `--git-root "$PWD" --repo-id shop` to the command in section 3. Claude project scope is unavailable with this option.
4. Ask your AI to “Call `start_work` for src/cart.js in shop before editing and check overlaps. Report tests and remaining work with `finish_work`.” The other teammate can see the paths and overlap warnings in Overview. To take a handoff, read the original task with `get_task_brief` and pass the handoff entry ID as `source_handoff_id`.

To test automatic detection, also add `--auto-detect` in step 3. Create a file after MCP starts and add its observed path to a new task in Tasks. Have an approver pin a shared document to project memory. Check that an authorized AI receives it in a task brief and that editing the document removes it from memory until approved again.

If someone is working on `shop dir src/cart`, starting `shop file src/cart/total.js` pauses for coordination. The board shows the task, owner and paths. On a Team MCP `SCOPE_CONFLICT`, stop before editing. Narrow the scope or obtain explicit approval and retry the same request with the returned `confirm_overlap`.

Git path sharing is off by default. After a matching `start_work`, local stdio checks for newly changed paths about every five seconds and sends only changed lists. It skips paths already dirty at the start, some sensitive names and ignored untracked files. File contents and diffs stay local. Filename filtering is imperfect and unrelated concurrent edits in the same folder can appear. Prefer a dedicated worktree.

The latest report contains up to 100 relative paths. Committed or reverted changes may disappear on the next report. Each stdio session observes one task for up to two hours. Starting another task, editing or finishing this task, errors or stopping the adapter can end observation. Interruption never marks work complete. Direct HTTP connections do not inspect local Git.

<a id="v03"></a>

## Request work or a review

1. In **Tasks → Ask a teammate**, select a recipient, enter a title and add one scope per line, such as `shop file src/cart.js`. For a review, select **Task to review** and leave scope blank to reuse its declared paths.
2. Select **Prerequisite task** to prevent acceptance until it is done. Project members and connected AI clients can read the request and response.
3. Open the request under **My next steps** to accept or decline. Accept on the board for manual management. If an AI will record results, instruct that AI to accept. Acceptance creates one active task. Skip `start_work` to avoid duplicates. Acceptance does not activate Git sharing.
4. For a review, open **Write feedback** on the new task and share the result. The requester sees it on the original task and under **Recent requests sent**. The original status stays unchanged. A sender may cancel a pending request.

Notifications appear in the app. Overview refreshes automatically. Editing views show a prompt to refresh. Overview shows the three most recent outgoing requests. The tasks view contains the full history.

<a id="v04"></a>

## Check team rules and decision changes

1. As an owner or approver, open a document in **Goal and documents** and select **Set as team rule**. Only AI connections with read access to that document receive the rule. Edits and restores pause it. Review the new text and choose **Approve this version** or remove the rule.
2. Enter the decision ID in the task evidence field, for example `decision 3`. When the AI calls `start_work` or accepts a request through `respond_work_request`, its `brief` includes permitted evidence, rules and the latest results from related tasks. Use `get_task_brief` to check for changes during work.
3. Once a replacement is approved, **Overview** lists unfinished tasks to review. Follow the links from a task to both decisions or from a decision back to related tasks. Existing evidence and task status stay intact.
4. Save `https://github.com/OWNER/REPO/pull/42` or `https://github.com/OWNER/REPO/issues/7` under **Evidence links** on a task or result. Open the task and select **Check public status** to send the repository name and number to GitHub. Team members and connected AI can read the saved title, state and check time. Select **Refresh status** to update it. Private repositories and automatic sync are unsupported.

## 0. Try the local demo

From the repository root, run `npm ci` with a supported version of Node, then run `npm run demo` for the Korean demo. Open the printed URL in a private browser window. Sign in as `demo-receiver` with the printed password. Find assigned work in **Team status** and open the incoming handoff in **My next steps**. To see the sender's view, sign in as `demo-sender`.

For the English demo, run `npm run demo:en`, `LINKER_LANG=en npm run demo`, or `node src/team-demo.js --lang en`. Both languages use the same account names. Use **KO | EN** in the browser header to switch the UI language. See [language selection and API behavior](../README.md#supported-languages).

The demo listens only on the current computer and uses its own in-memory database. Press `Ctrl+C` to stop it and discard demo data.

## 1. Configure shared HTTPS and team accounts

Install Node **`^24.22.3 || ^26.0.0`** on the server and run `npm ci` from the repository root. Set up a private IP address and DNS name reachable from teammate devices. The TLS certificate must match the hostname, and the browser, desktop app, and Node running MCP must trust the certificate chain.

Change the example DB path to a private directory writable by the server operator. Use the same `TEAM_DB` for account commands and the web server. Enter a different 12- to 256-character password on one line for each account. For two people, omit `carol`.

```bash
umask 077
export TEAM_DB="$HOME/.local/share/linker-team/team.db"
mkdir -p "$(dirname "$TEAM_DB")"

for person in alice bob carol; do
  read -r -s -p "Password for $person: " linker_account_password
  printf '\n'
  printf '%s\n' "$linker_account_password" | node src/team-account.js "$person" || break
done
unset linker_account_password
node src/team-account.js owner-init alice
```

Run `owner-init` once for an active account. New accounts have the `member` role and join `general` (channel 1). Sign in as Alice and use the team, channel, and membership administration view to make Bob an `approver` and leave Carol a `member`. An `owner` manages roles and membership. Owners and approvers can approve or reject proposals in projects they have joined. Members can create tasks and proposals. Change roles in the web administration view.

Each channel is a project. Start with `general`, or manage other channels and memberships in the owner's web view or with the server CLI. The channel creator joins automatically. Substitute the ID returned by `channel-create` for `2` below.

```bash
node src/team-account.js channel-create release --owner alice
node src/team-account.js channel-add 2 bob --owner alice
node src/team-account.js channel-add 2 carol --owner alice
# Run only when removing this person from the project.
node src/team-account.js channel-remove 2 carol --owner alice
```

Replace the IP, name, certificate path, and private key path in this startup example. To restart, run only the web command with the same DB and HTTPS settings.

```bash
TEAM_DB="$TEAM_DB" \
LINKER_SHARED_ORIGIN=https://linker.example.test:8443 \
LINKER_BIND=192.0.2.10 \
LINKER_TLS_CERT=/absolute/path/fullchain.pem \
LINKER_TLS_KEY=/absolute/path/privkey.pem \
PORT=8443 npm run web
```

- Set `LINKER_SHARED_ORIGIN` to the exact HTTPS origin, without a path or trailing slash. `PORT` defaults to 4177. Set it to the port in the origin, as in the example. Set `LINKER_BIND` to the actual bind address. The default is `127.0.0.1`, which only allows local connections.
- The server reads the certificate and key directly and requires TLS 1.2 or later. In shared mode, the `Host` header must match the configured host and port. Browser writes must also have the configured `Origin`. Give teammates the exact configured URL.
- Each teammate signs in with their own account and opens the same project. Append `/?project=1` to open the default project directly. On wide desktop screens (`> 1080px`), teammates can keep the split **Team chat** panel open alongside the dashboard and switch chat channels independently without changing the active board. After joining another channel, refresh the channel list to find the project.

## 2. Package and connect the Electron desktop app

Run packaging on the target OS. The default build root is `./dist/desktop`. Outputs go to `<build-root>/artifacts` and caches go to `<build-root>/cache`. To use another location, set `LINKER_BUILD_ROOT` to an absolute path.

On macOS, run these commands with a supported Node version to build the DMG and ZIP:

```bash
npm ci --ignore-scripts
node node_modules/electron/install.js
npm run desktop:mac
```

On Windows, run these commands in PowerShell to build the x64 NSIS installer:

```powershell
npm ci --ignore-scripts
node node_modules/electron/install.js
npm run desktop:win
```

1. Open connection setup in the installed app. Enter the administrator's HTTPS origin and click **Test connection** to verify TLS and server reachability before saving, then save the team server address. After saving, click **Restart now** (or quit and reopen the app). If the local team is already open, open connection and local account settings from the Linker menu.
2. Sign in with your shared-server account. If the server connection fails, check the address and certificate trust in setup. To return to the local team, explicitly select the local-team option for the next launch, then restart. The modes use separate databases. Accounts and conversations stay in their original DB.
3. The team UI uses Electron's built-in Node. Project MCP requires a separate Node executable in the range `^24.22.3 || ^26.0.0`. For shared mode, `npm run team:connect` (or the commands below) registers your supported Node executable. For local desktop MCP, keep the app open and run the copied command with `--runtime-file`. For manual configuration, use **Find Node automatically** or choose the Node executable in setup.

The desktop menu and setup window default to Korean if the OS/Electron locale begins with `ko` and in English otherwise. Select **한국어** (KO) or **English** (EN) in the **Language / 언어** menu or setup window.

v1 provides unsigned development builds. Apple notarization, Windows code signing, enterprise SSO, cloud LLM DLP, and local filesystem sandboxing are outside v1.

## 3. Connect Codex and Claude over MCP

Each teammate needs a supported Node executable and a checkout of this repository. Run `npm ci` at the repository root. In the shared board's project settings, open your AI connections. Enter a name and expiration time (up to 30 days) and select the documents and decisions the AI may read. Before issuing the connection, check the project ID and access to the shared goal, tasks, and handoffs. Confirm the reviewed scope and issue the connection.

The token appears once. Run the command from **2-Step Quick Setup** at the repository root and paste the token at the hidden prompt. The CLI checks access and item counts through `GET /api/projects/<id>/connection-summary`. Update older servers if this endpoint returns 404. Use `--ca <cert.pem>` for a private CA.

The default registration name is `linker-project-<id>-<key>`. The key is the first 16 hex digits of the SHA-256 digest of the server origin or absolute desktop runtime path. The local desktop command uses `--runtime-file` instead of `--url` because ports can change on restart. The adapter rereads the file and verifies the running app on each call.

The default token file is `~/.local/share/linker/<key>/project-<id>.token` (POSIX `0600`) or `%LOCALAPPDATA%\Linker\<key>\project-<id>.token` (Windows user-only ACL). Existing paths and registrations are left in place.

- Use `--force` to rotate the token for a matching configuration. Choose another `--name` and `--token-file` if a different server already uses that name.
- On registration errors the original token stays in place. The CLI rolls back only newly created registrations whose settings still match. Check the named client if rollback fails.
- `--print-only` saves the token and prints commands without registering clients. On first setup a missing client CLI also produces manual instructions.

```bash
# Quick setup (prompts for hidden token input; never pass --token)
npm run team:connect -- --url https://linker.example.test:8443 --project 2 --client both

# Verify an existing token file and live server permissions later
npm run team:connect -- verify \
  --url https://linker.example.test:8443 \
  --project 2 \
  --token-file "$HOME/.local/share/linker/35edc51673ee11db/project-2.token"
```

To configure files and MCP clients manually instead, store each connection's token in a separate file you own. On macOS or Linux, create the file as shown below and paste the raw token on one line in an editor. Confirm the saved file is a regular file you own with mode `0600`. Keep the raw token out of command arguments, environment variables, configuration text, chat, and repositories.

```bash
umask 077
mkdir -p "$HOME/.local/share/linker"
token_file="$HOME/.local/share/linker/release.token"
(set -o noclobber; : > "$token_file") && ls -l "$token_file"
```

On Windows, set the local file's owner to the current user. Disable ACL inheritance and grant access only to the current user. Both platforms reject symlinks.

Use absolute paths to Node, the adapter, and the token file on the teammate's device. In the Bash example, set `LINKER_TEAM_URL` to the shared HTTPS origin and `LINKER_PROJECT_ID` to the ID shown when issuing the connection. Run the Claude Code command from the working repository where you use Linker. [Codex MCP setup](https://learn.chatgpt.com/docs/extend/mcp?surface=cli), [Claude Code MCP setup](https://code.claude.com/docs/en/mcp).

```bash
linker_node=/absolute/path/to/node
linker_mcp=/absolute/path/to/decision-mcp/src/team-mcp.js
linker_url=https://linker.example.test:8443
linker_project=2
linker_token="$HOME/.local/share/linker/release.token"

codex mcp add linker-team \
  --env "LINKER_TEAM_URL=$linker_url" \
  --env "LINKER_PROJECT_ID=$linker_project" \
  --env "LINKER_TOKEN_FILE=$linker_token" \
  -- "$linker_node" "$linker_mcp"

claude mcp add --transport stdio --scope local linker-team \
  --env "LINKER_TEAM_URL=$linker_url" \
  --env "LINKER_PROJECT_ID=$linker_project" \
  --env "LINKER_TOKEN_FILE=$linker_token" \
  -- "$linker_node" "$linker_mcp"
```

For Windows PowerShell, substitute your paths and pass the same arguments:

```powershell
$linkerNode = 'C:\Program Files\nodejs\node.exe'
$linkerMcp = 'E:\decision-mcp\src\team-mcp.js'
$linkerToken = 'E:\LinkerSecrets\release.token'
$linkerOptions = @(
  '--env', 'LINKER_TEAM_URL=https://linker.example.test:8443',
  '--env', 'LINKER_PROJECT_ID=2',
  '--env', "LINKER_TOKEN_FILE=$linkerToken",
  '--', $linkerNode, $linkerMcp
)
codex mcp add linker-team @linkerOptions
claude mcp add --transport stdio --scope local linker-team @linkerOptions
```

Open a new client session and call `get_project_context` to check that the connection returns the authorized project. The current source exposes fourteen Team MCP tools.

| Tool | Purpose |
|---|---|
| `get_project_context` | Read authorized goal, document, decision, and task context |
| `get_context_document` | Read one authorized shared document |
| `get_decision` | Read an authorized decision, replacement history and affected tasks |
| `list_tasks` | Read tasks, entries, handoffs and work requests |
| `request_work` | Request work or a review from a teammate |
| `respond_work_request` | Accept and receive a brief, decline a request or cancel a sent request |
| `get_task_brief` | Read rules, evidence, decision changes, related work and saved GitHub status |
| `start_work` | Start work and receive a task brief and path overlaps |
| `finish_work` | Record the outcome, status and optional handoff together |
| `create_task` | Create your own task or follow up on an assigned handoff |
| `update_task` | Update a task owned by the connection |
| `append_task_entry` | Record an entry or handoff on a task owned by the connection |
| `check_scope_overlap` | Check overlaps in repository, file, or directory scope |
| `propose_change` | Propose a change to a goal, document, or decision |

Set `LINKER_LANG=ko` or `LINKER_LANG=en` in the stdio adapter's environment to select the language for tool descriptions and errors. If the client supports a direct connection, use Streamable HTTP at `/mcp/projects/:id` on the shared server. Send the project connection token as `Authorization: Bearer …` and choose the language with `X-Linker-Lang` or `Accept-Language`.

End-to-end collaboration over local self-signed shared HTTPS (`NODE_EXTRA_CA_CERTS`) and `src/team-mcp.js` has been verified with native Codex and Claude Code (via local OpenCodex). Direct Anthropic-API Claude Code sessions, teammate multi-device pilots, and physical Windows devices remain unverified. Windows x64 CI verified installation, PowerShell ACL checks and the local connection.

To disconnect immediately, revoke the connection on the same screen. Its next request is denied. If the secret is lost or the connection expires, issue a replacement and update the local token file and registered path.

## 4. Work, handoffs, and decisions

1. The sender registers a task in the task list. Enter the repository and file or directory scope and check it for overlap with work in progress.
2. In the task's handoff form, enter the result, remaining work, blockers, next assignee, and evidence. Share the handoff. An AI connection submits `kind=handoff` and the `handoff` object to `append_task_entry` for a task it owns.
3. The designated assignee opens the incoming handoff in their personal follow-up area and prepares their own task. An AI client calls `create_task` with the entry ID as `source_handoff_id`. The original task retains its assignee and history.
4. When an AI uses `propose_change` to submit a decision proposal, an owner or approver reviews it in the decisions and proposals view and records the reason for resolving it. To assign a decision owner, a person selects the assignee when creating or proposing a replacement decision and then has it approved. The approval form for an AI proposal accepts only the resolution reason.
5. Export decisions as Markdown or JSON. The download includes every approved and superseded decision in the project, regardless of active filters. Markdown headings and labels follow the request language, and user-authored content is exported as written.

## 5. Backup, recovery, and offboarding

Run the following from the server checkout on macOS or Linux. SQLite can back up the running server's database. The destination must be a new path with no DB or SQLite sidecar files. Backups and restored files use mode `0600`. Verification checks the team schema, SQLite integrity, and foreign keys.

```bash
umask 077
backup_dir="$HOME/.local/share/linker-backups"
mkdir -p "$backup_dir"
backup_stamp=$(date +%Y%m%d-%H%M%S)
snapshot="$backup_dir/team-$backup_stamp.db"
restored="$backup_dir/team-restore-$backup_stamp.db"
npm run team:backup -- create "$TEAM_DB" "$snapshot"
npm run team:backup -- verify "$snapshot"
npm run team:backup -- restore "$snapshot" "$restored"
```

Restoring preserves both the source database and the backup. It revokes existing AI connections in the restored copy. Reissue only the connections you need. First, use a separate shell without shared HTTPS environment variables. Run `TEAM_DB=/absolute/path/team-restore.db PORT=4179 npm run web` with the actual restored path and inspect decisions, tasks, and handoffs. To switch over, stop the current server and set `TEAM_DB` to the restored copy in the [shared HTTPS command](#1-configure-shared-https-and-team-accounts).

- **Connection failure.** Check the server process, bind IP and port, exact URL, certificate hostname, and chain trust. If only MCP fails, also check the project ID, membership, connection expiry or revocation, and token file owner and permissions.
- **A teammate leaves.** In the team administration view, the owner removes the account's team membership to revoke all its project AI connections. If the teammate leaves only one project, remove that channel membership to revoke its connections for that project. When the last owner leaves, assign another owner first.
- **Suspected token leak.** Revoke the connection immediately. If the affected connection is unknown, remove the account from the project or team to revoke all related connections. Rejoining does not restore past connections. Restore membership when appropriate and issue only the connections the account needs.
