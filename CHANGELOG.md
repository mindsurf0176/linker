# Linker Bridge

## Unreleased

## 0.5.0-beta.4 - 2026-12-15

- Check for new or edited GitHub discussion comments after a handoff. `handoff_pull` reports the count and links to the most recent update without copying its contents.
- Compare the current PR head with the handoff commit even when the local checkout hasn't changed. The original handoff status and body remain intact.

## 0.5.0-beta.3 - 2026-12-15

- Show the handoff outcome, constraints and next steps above collapsible checks, paths and evidence. Exact retries keep the original comment layout.
- Preserve a configured public byline during Codex and Claude Code registration.
- Record pending reader feedback with `--readable pending` and add it later with `pilot rate` without counting a second handoff.
- Keep pilot records readable in beta 2 and convert early beta 3 records on first access. Pending assessments count as unpassed in beta 2.

## 0.5.0-beta.2 - 2026-12-15

- Set up Codex and Claude Code with `linker-bridge init` and check the connection with `doctor`.
- Diagnose uncertain GitHub writes and retry Slack notifications separately.
- Track pilot results locally with `linker-bridge pilot`.
- Build one verified release archive for npm and GitHub.

## 0.5.0-beta.1 - 2026-12-14

- Preview and publish GitHub handoffs, retrieve the latest handoff and compare file paths with open PRs.
- Run the standalone bridge via npm or the GitHub release archive.
