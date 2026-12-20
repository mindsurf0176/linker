import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const derive = promisify(scrypt);
export const COOKIE_NAME = "linker_session";
const SESSION_SECONDS = 8 * 60 * 60;
const MAX_SESSIONS = 1000;
const DUMMY_SALT = randomBytes(16);
const DUMMY_HASH = randomBytes(64);

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await derive(password, salt, 64);
  return `${salt.toString("hex")}:${hash.toString("hex")}`;
}

export async function verifyPassword(password, stored) {
  const valid = typeof stored === "string" && /^[a-f0-9]{32}:[a-f0-9]{128}$/.test(stored);
  const salt = valid ? Buffer.from(stored.slice(0, 32), "hex") : DUMMY_SALT;
  const expected = valid ? Buffer.from(stored.slice(33), "hex") : DUMMY_HASH;
  const actual = await derive(password, salt, expected.length);
  return timingSafeEqual(actual, expected) && valid;
}

export function readSessionCookie(cookieHeader, secure = false) {
  const name = secure ? `__Host-${COOKIE_NAME}` : COOKIE_NAME;
  const cookies = (cookieHeader ?? "").split(";").map((part) => part.trim());
  const values = cookies.filter((part) => part.startsWith(`${name}=`));
  if (values.length !== 1) return undefined;
  const token = values[0].slice(name.length + 1);
  return /^[a-f0-9]{64}$/.test(token) ? token : undefined;
}

export function sessionCookie(token, maxAge = SESSION_SECONDS, secure = false) {
  const name = secure ? `__Host-${COOKIE_NAME}` : COOKIE_NAME;
  return `${name}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

const hashToken = (token) => createHash("sha256").update(token).digest("hex");

export function createSessions(now = Date.now, persistence = null) {
  const sessions = new Map();
  return {
    create(accountId, { personal = false } = {}) {
      const time = now();
      for (const [token, session] of sessions) {
        if (session.expiresAt <= time) sessions.delete(token);
      }
      const token = randomBytes(32).toString("hex");
      // A personal session dies with the desktop server, including on restart.
      if (personal || !persistence) {
        if (sessions.size >= MAX_SESSIONS) return null;
        sessions.set(token, personal ? { accountId, personal: true, expiresAt: Infinity }
          : { accountId, expiresAt: time + SESSION_SECONDS * 1000 });
        return token;
      }
      const expiresAt = time + SESSION_SECONDS * 1000;
      return persistence.saveSession(hashToken(token), accountId, expiresAt, time) ? token : null;
    },
    get(token) {
      if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return null;
      const session = sessions.get(token);
      if (session) {
        if (session.expiresAt > now()) return session;
        sessions.delete(token);
        return null;
      }
      return persistence ? persistence.getSession(hashToken(token), now()) : null;
    },
    revoke(token) {
      if (typeof token !== "string" || !token) return;
      sessions.delete(token);
      if (persistence && /^[a-f0-9]{64}$/.test(token)) persistence.deleteSession(hashToken(token));
    },
  };
}
