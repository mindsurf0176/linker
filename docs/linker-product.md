# Linker product brief

**Language:** English | [한국어](linker-product.ko.md)

## 2026-12-13 · Product roadmap

Focus on two or three people working in one repository. They start work in their own AI clients, coordinate overlapping paths and hand results to the next person.

The v0.4.0 release includes all three stages below.

| Stage | Scope | What to verify |
|---|---|---|
| v0.2 | Single-use invites, desktop AI registration, work lifecycle tools, opt-in Git paths and overlap warnings, task briefs | Two accounts see an overlap on the same file and one continues from the other’s handoff. |
| v0.3 | Work requests and acceptance, dependencies, review requests, feedback and in-app notifications | The recipient can accept work and track blockers and review outcomes. |
| v0.4 | Automatic task briefs, manual status checks for public GitHub PRs and issues, impact of changed decisions and team development rules | A changed decision leads to affected tasks and their supporting evidence. |

During the pilot, record time from invitation to the second connection, the share of tasks requiring manual status updates, repeated explanations per handoff and reuse the following week. Revisit hosting and mobile after the pilot. The v1 label below refers to the original product brief.

2026-12-11 · v1 scope

## Product definition

Linker is a collaboration board where teammates who use different AI tools can see the same decisions and work status. Browsers and the desktop app can use the same shared HTTPS server. It is designed for development teams of two or three who work in one repository with tools such as Codex and Claude.

The first screen gives everyone on the project a shared view of its status. Teammates work in their existing tools and use Linker to see what was decided, who owns which files or directories, and where the work went next.

The overview shows each teammate's assigned work, counts by status, and recent shared results. The personal area shows work assigned to the signed-in user and incoming handoffs that still need a follow-up task. The board does not estimate completion percentages or time remaining. Editing, chatting, and setting up AI connections are secondary actions. Search and AI summaries are outside the core workflow.

## v1 scope

Start with one project, one board, and two AI connections.

| Area | First release |
|---|---|
| Project board | After signing in, see each teammate's status and your next follow-up work first. Find the goal and current decisions alongside, with split team chat (`> 1080px`) and independent channel switching as a secondary workspace. |
| Decisions | People and AI can propose decisions. Only authorized people approve or replace them. Current decisions and replacement history are shown separately. Drafts stay private. |
| Task scope | See the owner account, status, repository, and files or directories for a task. Overlapping work in progress shows the relevant task and evidence as a warning. The check does not lock files or detect actual code conflicts. |
| Handoffs | Record the result, remaining work, blockers, evidence, and next assignee. The assignee creates their own follow-up task. The original task and its assignee are preserved. |
| Individual AI connections | A project connection can read authorized context, change its own tasks, and submit proposals. |
| Desktop | Build a macOS DMG and ZIP or a Windows x64 installer. Use the app with shared HTTPS or open a separate local team. |

Team MCP v1 has nine tools. `get_project_context`, `get_context_document`, `get_decision`, `list_tasks`, `create_task`, `update_task`, `append_task_entry`, `check_scope_overlap`, and `propose_change`.

The web and desktop interfaces, local demo, API errors, Markdown decision exports, and Team MCP tool descriptions and errors support Korean and English. See [supported languages and settings](../README.md#supported-languages).

Linker provides document version history and decision exports in Markdown and JSON. Chat remains secondary. v1 excludes cloud LLM DLP, enterprise SSO, local filesystem sandboxing, Apple notarization, Windows code signing, messenger integrations, automatic GitHub PRs and issues, public hosting, and payments.

## Core scenario

1. Two teammates open the same project in a browser and review a decision a person has approved. Each teammate issues their own AI connection and grants it explicit access to that decision.
2. The first teammate's AI reads the authorized decision and registers its task scope. When the second teammate's AI checks the same file or a parent directory, it sees the overlap and the related task. Unrelated scopes produce no warning.
3. The first teammate's AI hands off the result and remaining work. The second teammate's AI reads the handoff and creates a follow-up task. The board shows who received it, what they received, and the link between the original and follow-up tasks.
4. When a person replaces the decision, the old decision becomes superseded. A person must grant existing AI connections access to the replacement explicitly. Revoking a connection denies its next request.

## Implementation order and acceptance criteria

| Step | Work | Acceptance criteria |
|---|---|---|
| 1. Open the board first | After login in the existing web app, open the project board with current decisions, active tasks, and incoming handoffs. Documents, project chat, and connection management remain secondary. | Two accounts can open the project without going through chat and use a keyboard to reach an incoming handoff and its task evidence. Empty and access-denied states are distinct. |
| 2. Verify with two live AI clients | Reuse shared HTTPS, MCP, and the current permission model. Keep the synthetic SDK integration checks and run the core scenario with real Codex and Claude clients in an authorized environment. | Verified over local self-signed shared HTTPS + `src/team-mcp.js` with native Codex and Claude Code (via local OpenCodex): both read authorized decisions/docs, catch scope overlaps, hand off to linked follow-up work, preserve unauthorized docs/decisions/chat/drafts, withhold ungranted replacement decisions, and block revoked connections. Direct non-OpenCodex Anthropic Claude sessions remain pending. |
| 3. Pilot with a small team | Set up one project on an approved private team server and have two or three people use it for real work. Verify connection revocation, backup and restoration, and what data carries over. | After the demo, observe whether teammates return on their own when starting the next task or handing off work. If they do not, investigate friction in that workflow before extending chat or adding Slack. |

## Implementation status and authorization

- Only people resolve decisions and manage access. AI connections read explicitly authorized documents and decisions, along with the project goal, shared tasks, and handoffs. The shared AI context excludes raw chat, private drafts, and the team-wide board.
- The [setup and operations runbook](linker-dogfood.md) covers team installation and operation.
- Live 2-client MCP collaboration has been verified on local shared HTTPS using native Codex and Claude Code (via local OpenCodex). Direct Anthropic-API Claude Code sessions, shared access from teammate devices in a multi-person pilot, repeat use for later tasks and handoffs, and physical Windows devices remain unverified. Windows x64 CI verified installation, file permissions and the local connection.
