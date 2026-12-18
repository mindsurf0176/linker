import { overlaps } from "./handoff.js";
import { unexpired } from "./project-connections.js";

// Session observations are not tasks. Keep them out of project history and
// request receipts. A lost reporter cannot leave a permanent claim on a file.
export function projectDetections({ db, clock, fail }) {
  db.exec(`CREATE TEMP TABLE IF NOT EXISTS git_activity (
    connection_id INTEGER, session TEXT, repo_id TEXT, paths TEXT, truncated INTEGER, until_ms INTEGER,
    PRIMARY KEY(connection_id, session))`);
  const read = db.prepare(`SELECT a.id AS account_id, a.username, g.repo_id, g.paths, g.truncated, c.expires_at
    FROM git_activity g JOIN ai_connections c ON c.id=g.connection_id
    JOIN team_accounts a ON a.id=c.account_id
    JOIN channel_members m ON m.account_id=a.id AND m.channel_id=c.project_id
    WHERE c.project_id=? AND c.revoked_at IS NULL AND a.is_member=1 AND g.until_ms>?
    ORDER BY g.connection_id,g.session`);
  function list(projectId) {
    const now = clock();
    return read.all(projectId, Date.parse(now)).filter(row => unexpired(row.expires_at, now))
      .map(({ expires_at, paths, truncated, ...row }) => ({ ...row, paths: JSON.parse(paths), truncated: !!truncated }));
  }
  function matching(p, resources) {
    const detected = list(p.projectId).filter(row => row.account_id !== p.accountId).flatMap(row => {
      const paths = row.paths.filter(path => resources.some(r => overlaps(r, { repo_id: row.repo_id, kind: "file", path })));
      return paths.length ? [{ ...row, paths }] : [];
    });
    return detected.length ? { detected } : {};
  }
  function report(p, { session, repo_id, paths, truncated }) {
    if (!p.connectionId) fail(403, "이 연결로 접근할 수 없습니다.");
    const now = Date.parse(clock());
    db.prepare("DELETE FROM git_activity WHERE until_ms<=? OR (connection_id=? AND session=?)")
      .run(now, p.connectionId, session);
    if (paths.length) {
      if (db.prepare("SELECT count(*) AS n FROM git_activity WHERE connection_id=?").get(p.connectionId).n >= 16)
        fail(429, "동시 감지 세션이 너무 많습니다.");
      db.prepare("INSERT INTO git_activity VALUES(?,?,?,?,?,?)")
        .run(p.connectionId, session, repo_id, JSON.stringify(paths), Number(truncated), now + 90000);
    }
    return { received: true };
  }
  return { list, matching, report };
}
