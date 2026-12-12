import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

/**
 * Synthetic demonstration identities. These are NOT real SSO accounts. In production the
 * token -> actor mapping would be provided by the identity provider; the engine only relies on
 * "a request carries a token, the token resolves to exactly one seeded actor with one role".
 */
export const ROLES = ['requester', 'product_manager', 'engineer', 'finance_ops', 'compliance', 'administrator'] as const;
export type Role = (typeof ROLES)[number];

export interface Actor {
  id: string;
  displayName: string;
  role: Role;
}

export const SEED_ACTORS: Actor[] = [
  { id: 'requester', displayName: 'Requester (demo)', role: 'requester' },
  { id: 'product-manager', displayName: 'Product Manager (demo)', role: 'product_manager' },
  { id: 'engineer', displayName: 'Engineer (demo)', role: 'engineer' },
  { id: 'finance-ops', displayName: 'Finance Ops Approver (demo)', role: 'finance_ops' },
  { id: 'compliance', displayName: 'Compliance Approver (demo)', role: 'compliance' },
  { id: 'administrator', displayName: 'Administrator (demo)', role: 'administrator' },
];

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Inserts the seed actors that do not exist yet. New actors receive random tokens, which are
 * returned once so the caller can show them to the operator. Existing actors are left untouched.
 * `tokens` lets tests pin known tokens.
 */
export function seedActors(db: DatabaseSync, tokens: Record<string, string> = {}): Record<string, string> {
  const issued: Record<string, string> = {};
  const insert = db.prepare('INSERT OR IGNORE INTO actors (id, display_name, role, token_sha256, created_at) VALUES (?, ?, ?, ?, ?)');
  const now = new Date().toISOString();
  for (const a of SEED_ACTORS) {
    const exists = db.prepare('SELECT 1 FROM actors WHERE id = ?').get(a.id);
    if (exists) continue;
    const token = tokens[a.id] ?? randomBytes(24).toString('hex');
    issued[a.id] = token;
    insert.run(a.id, a.displayName, a.role, hashToken(token), now);
  }
  return issued;
}

/** Resolves a bearer token to a seeded actor. Unknown or empty tokens resolve to null. */
export function authenticate(db: DatabaseSync, token: string | null | undefined, invitationOnly = false): Actor | null {
  if (!token) return null;
  const digest = hashToken(token);
  const row = db.prepare('SELECT id, display_name, role, token_sha256 FROM actors WHERE token_sha256 = ?').get(digest) as
    | { id: string; display_name: string; role: Role; token_sha256: string }
    | undefined;
  if (!row) return null;
  const pending=row.id.startsWith('member_') && row.display_name==='Pending invitation';
  if(pending!==invitationOnly)return null;
  // Constant-time confirmation on top of the indexed lookup.
  if (!timingSafeEqual(Buffer.from(row.token_sha256), Buffer.from(digest))) return null;
  return { id: row.id, displayName: row.display_name, role: row.role };
}

export function getActor(db: DatabaseSync, id: string): Actor | null {
  const row = db.prepare('SELECT id, display_name, role FROM actors WHERE id = ?').get(id) as
    | { id: string; display_name: string; role: Role }
    | undefined;
  return row ? { id: row.id, displayName: row.display_name, role: row.role } : null;
}

export class AuthorizationError extends Error {
  readonly code: 'unauthenticated' | 'forbidden' | 'replay' | 'stale' | 'self_approval' | 'hash_mismatch';
  constructor(code: AuthorizationError['code'], message: string) {
    super(message);
    this.name = 'AuthorizationError';
    this.code = code;
  }
}
