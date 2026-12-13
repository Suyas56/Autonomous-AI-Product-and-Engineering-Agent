import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { authenticate, hashToken, AuthorizationError } from '../../src/security/actors.ts';
import type { AuditLog } from '../../src/audit/audit-log.ts';

// This session map belongs only to the independent, scripted tour database.
export const perspectives = ['requester', 'product-manager', 'engineer', 'finance-ops', 'compliance'] as const;
const role = z.enum(perspectives);
export function tourSessions(db: DatabaseSync, audit: AuditLog, credentials: Record<string, string>) {
  const active = new Map<string, { key: string; expires: number }>();
  function issue(key: string, prior?: string) {
    const actor = authenticate(db, credentials[key]);
    if (!actor || actor.id !== key || actor.role === 'administrator')
      throw new AuthorizationError('forbidden', 'Demo identity unavailable');
    const now = Date.now();
    for (const [id, s] of active) if (s.expires <= now) active.delete(id);
    const previous = prior ? active.get(hashToken(prior)) : undefined;
    if (prior && !previous) throw new AuthorizationError('unauthenticated', 'Tour expired');
    const token = randomBytes(32).toString('hex');
    audit.append(null, previous ? 'tour.switched' : 'tour.started', {
      actorId: actor.id,
      from: previous?.key,
      readOnly: true,
    });
    if (prior) active.delete(hashToken(prior));
    if (active.size >= 64) active.delete(active.keys().next().value!);
    active.set(hashToken(token), { key, expires: now + 30 * 60 * 1000 });
    return { token };
  }
  return {
    start: () => issue('requester'),
    switch: (token: string, input: unknown) => issue(z.strictObject({ role }).parse(input).role, token),
    resolve(token?: string) {
      const s = token && active.get(hashToken(token));
      return s && s.expires > Date.now() ? authenticate(db, credentials[s.key]) : null;
    },
    logout(token: string) {
      active.delete(hashToken(token));
    },
  };
}
export function chargeAttempt(db: DatabaseSync, audit: AuditLog, actorId: string, cap = 40) {
  const day = new Date().toISOString().slice(0, 10);
  db.exec('BEGIN IMMEDIATE');
  try {
    const used = db
      .prepare("SELECT COUNT(*) AS n FROM audit_events WHERE event_type='demo.provider_attempt' AND created_at>=?")
      .get(day) as { n: number };
    if (used.n >= cap)
      throw Error('Provider daily demo limit reached. Try again after 00:00 UTC or use the offline tour.');
    audit.append(null, 'demo.provider_attempt', { actorId });
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
