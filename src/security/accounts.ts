import { randomBytes, randomUUID, scrypt } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { authenticate, AuthorizationError, hashToken, type Actor } from './actors.ts';
import type { AuditLog } from '../audit/audit-log.ts';

const pending = 'Pending invitation';
function derive(password: string, salt: string) {
  return new Promise<string>((resolve, reject) =>
    scrypt(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (err, result) => {
      if (err) reject(err);
      else resolve(result.toString('hex'));
    }),
  );
}
export function accounts(db: DatabaseSync, audit: AuditLog) {
  const sessions = new Map<string, { proof: string; expires: number }>();
  function session(proof: string) {
    const token = randomBytes(32).toString('hex');
    for (const [key, s] of sessions) if (s.expires <= Date.now()) sessions.delete(key);
    sessions.set(hashToken(token), { proof, expires: Date.now() + 8 * 60 * 60 * 1000 });
    return { token };
  }
  function begin() {
    db.exec('BEGIN IMMEDIATE');
  }
  function denied(): never {
    throw new AuthorizationError('unauthenticated', 'Invalid credentials or expired invitation');
  }
  return {
    resolve(token?: string) {
      if (!token) return null;
      const session = sessions.get(hashToken(token));
      if (session && session.expires <= Date.now()) return null;
      const actor = authenticate(db, session?.proof ?? token);
      if (actor?.id.startsWith('member_') && !session) return null;
      return actor;
    },
    logout(token: string) {
      sessions.delete(hashToken(token));
    },
    invite(actor: Actor) {
      if (actor.role !== 'administrator') throw new AuthorizationError('forbidden', 'Administrator required');
      const id = 'member_' + randomUUID(),
        invitation = randomBytes(24).toString('hex');
      begin();
      try {
        db.prepare("INSERT INTO actors(id,display_name,role,token_sha256,created_at) VALUES (?,?,'requester',?,?)").run(
          id,
          pending,
          hashToken(invitation),
          new Date().toISOString(),
        );
        audit.append(null, 'account.invited', { actorId: actor.id, member: id });
        db.exec('COMMIT');
        return { invitation };
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    async register(email: string, password: string, invitation: string) {
      const invited = authenticate(db, invitation, true);
      if (!invited?.id.startsWith('member_') || invited.displayName !== pending) return denied();
      const proof = await derive(password, invited.id);
      begin();
      try {
        const row = db.prepare('SELECT created_at FROM actors WHERE id=?').get(invited.id);
        if (
          !row ||
          Date.parse(String(row.created_at)) + 86400000 < Date.now() ||
          db.prepare('SELECT id FROM actors WHERE display_name=?').get(email)
        )
          return denied();
        const r = db
          .prepare('UPDATE actors SET display_name=?,token_sha256=? WHERE id=? AND display_name=? AND token_sha256=?')
          .run(email, hashToken(proof), invited.id, pending, hashToken(invitation));
        if (!r.changes) return denied();
        audit.append(null, 'account.activated', { actorId: invited.id });
        db.exec('COMMIT');
        return session(proof);
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    async login(email: string, password: string) {
      const row = db.prepare('SELECT id FROM actors WHERE display_name=?').get(email);
      const proof = await derive(password, String(row?.id ?? 'member_' + randomUUID()));
      if (!row || authenticate(db, proof)?.id !== row.id) return denied();
      return session(proof);
    },
  };
}
