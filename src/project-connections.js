import { randomBytes } from "node:crypto";
import { z } from "zod";

const storedTime = z.string().datetime({ offset: true });
// shortcut: sub-millisecond fractions expire at the preceding millisecond; upgrade if finer clocks are needed.
const timeValue = (value) => storedTime.safeParse(value).success ? Date.parse(value) : NaN;
export const unexpired = (expiresAt, now) => timeValue(expiresAt) > timeValue(now);

export function projectConnections({ db, visible, contextItem, fail, human, checkRevision, sha }) {
  return {
    get_connection_summary(p) {
      if (!p.connection) fail(403, "프로젝트 연결 비밀이 필요합니다.");
      return {
        project: db.prepare("SELECT id,name FROM channels WHERE id=?").get(p.projectId),
        access: { account_id: p.accountId, connection_id: p.connectionId },
        documentCount: new Set(p.connection.document_ids).size,
        decisionCount: new Set(p.connection.decision_ids).size,
      };
    },
    list_connections(p) {
      human(p);
      const rows = db.prepare("SELECT * FROM ai_connections WHERE project_id=? AND account_id=? ORDER BY id").all(p.projectId, p.accountId);
      return { connections: rows.map(({ token_hash, ...r }) => contextItem("connection", r)) };
    },
    issue_connection(p, a, meta) {
      const [time] = meta;
      human(p);
      const expiry = timeValue(a.expires_at), now = timeValue(time);
      if (!(expiry > now && expiry <= now + 30 * 86400000)) fail(400, "만료는 지금부터 30일 이내여야 합니다.");
      for (const n of a.document_ids) visible(p, "project_documents", n);
      for (const n of a.decision_ids) visible(p, "project_decisions", n);
      const token = randomBytes(32).toString("hex");
      const row = db.prepare(`INSERT INTO ai_connections(project_id,account_id,label,token_hash,document_ids,decision_ids,expires_at,revision,updated_at,updated_by)
        VALUES(?,?,?,?,?,?,?,1,?,?) RETURNING id,revision,expires_at`).get(p.projectId, p.accountId, a.label, sha(token), JSON.stringify(a.document_ids), JSON.stringify(a.decision_ids), new Date(expiry).toISOString(), ...meta);
      return { ...row, token };
    },
    revoke_connection(p, a, meta) {
      const [time] = meta;
      human(p); const row = visible(p, "ai_connections", a.id);
      if (row.account_id !== p.accountId) fail(404, "항목을 볼 수 없습니다.");
      checkRevision(row, a.expected_revision);
      return db.prepare(`UPDATE ai_connections SET revoked_at=?,revision=revision+1,updated_at=?,updated_by=? WHERE id=? RETURNING id,revision,revoked_at`).get(time, ...meta, a.id);
    },
  };
}
