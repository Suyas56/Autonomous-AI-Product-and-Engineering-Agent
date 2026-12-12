import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export interface AuditEvent {
  seq: number;
  workflowId: string | null;
  type: string;
  payload: Record<string, unknown>;
  prevHash: string;
  hash: string;
  createdAt: string;
}

const GENESIS = 'GENESIS';

/**
 * Append-only, hash-chained audit trail. Every event hashes the previous event, so any
 * edit or deletion of history is detectable with verify().
 */
export class AuditLog {
  private readonly db: DatabaseSync;
  private readonly now: () => string;

  constructor(db: DatabaseSync, now: () => string = () => new Date().toISOString()) {
    this.db = db;
    this.now = now;
  }

  append(workflowId: string | null, type: string, payload: Record<string, unknown> = {}): AuditEvent {
    const standalone=!this.db.isTransaction;
    if(standalone)this.db.exec('BEGIN IMMEDIATE');
    try {
    const last = this.db.prepare('SELECT hash FROM audit_events ORDER BY seq DESC LIMIT 1').get() as { hash: string } | undefined;
    const prevHash = last?.hash ?? GENESIS;
    const createdAt = this.now();
    const payloadJson = JSON.stringify(payload);
    const hash = digest(prevHash, workflowId ?? '', type, payloadJson, createdAt);
    const result = this.db
      .prepare(
        'INSERT INTO audit_events (workflow_id, event_type, payload_json, prev_hash, hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(workflowId, type, payloadJson, prevHash, hash, createdAt);
    if(standalone)this.db.exec('COMMIT');
    return { seq: Number(result.lastInsertRowid), workflowId, type, payload, prevHash, hash, createdAt };
    } catch(e){
      if(standalone && this.db.isTransaction)this.db.exec('ROLLBACK');
      throw e;
    }
  }

  list(workflowId?: string): AuditEvent[] {
    const rows = (workflowId
      ? this.db.prepare('SELECT * FROM audit_events WHERE workflow_id = ? ORDER BY seq').all(workflowId)
      : this.db.prepare('SELECT * FROM audit_events ORDER BY seq').all()) as Record<string, unknown>[];
    return rows.map((r) => ({
      seq: Number(r.seq),
      workflowId: (r.workflow_id as string | null) ?? null,
      type: String(r.event_type),
      payload: JSON.parse(String(r.payload_json)) as Record<string, unknown>,
      prevHash: String(r.prev_hash),
      hash: String(r.hash),
      createdAt: String(r.created_at),
    }));
  }

  /** Recomputes the whole chain. Returns the sequence number of the first broken event, if any. */
  verify(): { ok: boolean; brokenAtSeq?: number } {
    let prev = GENESIS;
    for (const e of this.list()) {
      const expected = digest(prev, e.workflowId ?? '', e.type, JSON.stringify(e.payload), e.createdAt);
      if (e.prevHash !== prev || e.hash !== expected) return { ok: false, brokenAtSeq: e.seq };
      prev = e.hash;
    }
    return { ok: true };
  }
}

function digest(...parts: string[]): string {
  return createHash('sha256').update(parts.join('\u0001')).digest('hex');
}
