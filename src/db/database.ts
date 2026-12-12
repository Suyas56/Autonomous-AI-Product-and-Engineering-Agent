import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** Engine schema. Every table that belongs to a workflow carries workflow_id. */
export const ENGINE_SCHEMA = `
CREATE TABLE IF NOT EXISTS workflows (
  id TEXT PRIMARY KEY,
  problem TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running','awaiting_user','awaiting_approval','completed','escalated')),
  requested_by TEXT,
  fingerprint TEXT NOT NULL DEFAULT '',
  duplicate_of TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  step INTEGER NOT NULL DEFAULT 0,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  patch_attempts INTEGER NOT NULL DEFAULT 0,
  in_flight TEXT,
  escalation_reason TEXT,
  classification_label TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  workflow_id TEXT NOT NULL REFERENCES workflows(id),
  role TEXT NOT NULL CHECK (role IN ('user','assistant','tool','system')),
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS evidence (
  workflow_id TEXT NOT NULL REFERENCES workflows(id),
  id TEXT NOT NULL,
  tool TEXT NOT NULL,
  input_json TEXT NOT NULL,
  summary TEXT NOT NULL,
  content TEXT NOT NULL,
  content_sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (workflow_id, id)
);
CREATE TABLE IF NOT EXISTS facts (
  workflow_id TEXT NOT NULL REFERENCES workflows(id),
  id TEXT NOT NULL,
  fact_key TEXT NOT NULL,
  value TEXT NOT NULL,
  stakeholder TEXT,
  source TEXT NOT NULL CHECK (source IN ('user','evidence','inference')),
  evidence_ids_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active','superseded')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (workflow_id, id)
);
CREATE TABLE IF NOT EXISTS missing_info (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  workflow_id TEXT NOT NULL REFERENCES workflows(id),
  info_key TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open','resolved')),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS hypotheses (
  workflow_id TEXT NOT NULL REFERENCES workflows(id),
  id TEXT NOT NULL,
  statement TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open','supported','refuted')),
  confidence REAL NOT NULL,
  evidence_ids_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (workflow_id, id)
);
CREATE TABLE IF NOT EXISTS classifications (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  workflow_id TEXT NOT NULL REFERENCES workflows(id),
  label TEXT NOT NULL,
  kind TEXT,
  evidence_ids_json TEXT NOT NULL DEFAULT '[]',
  confidence REAL NOT NULL,
  rationale TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS questions (
  workflow_id TEXT NOT NULL REFERENCES workflows(id),
  id TEXT NOT NULL,
  field TEXT NOT NULL,
  text TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open','answered')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (workflow_id, id)
);
CREATE TABLE IF NOT EXISTS conflicts (
  workflow_id TEXT NOT NULL REFERENCES workflows(id),
  id TEXT NOT NULL,
  fact_key TEXT NOT NULL,
  fact_ids_json TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open','resolved')),
  opened_after_seq INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (workflow_id, id)
);
CREATE TABLE IF NOT EXISTS patches (
  workflow_id TEXT NOT NULL REFERENCES workflows(id),
  id TEXT NOT NULL,
  hypothesis_id TEXT NOT NULL,
  target_file TEXT NOT NULL,
  edits_json TEXT NOT NULL,
  summary TEXT NOT NULL,
  base_sha256 TEXT NOT NULL,
  result_sha256 TEXT,
  status TEXT NOT NULL CHECK (status IN ('proposed','validated','failed_validation','applied','rejected','stale')),
  validation_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (workflow_id, id)
);
CREATE TABLE IF NOT EXISTS approvals (
  workflow_id TEXT NOT NULL REFERENCES workflows(id),
  id TEXT NOT NULL,
  patch_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','expired')),
  required_role TEXT NOT NULL,
  patch_sha256 TEXT NOT NULL,
  workflow_version INTEGER NOT NULL,
  decided_by TEXT,
  decided_role TEXT,
  note TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT,
  consumed_at TEXT,
  PRIMARY KEY (workflow_id, id)
);
-- Verified identities. Only the SHA-256 of each token is stored; the token itself is shown once at seeding.
CREATE TABLE IF NOT EXISTS actors (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('requester','product_manager','engineer','finance_ops','compliance','administrator')),
  token_sha256 TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
-- Historical issues used for duplicate detection and retrieval.
CREATE TABLE IF NOT EXISTS issues (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  classification TEXT NOT NULL,
  status TEXT NOT NULL,
  resolution TEXT NOT NULL,
  fingerprint TEXT NOT NULL
);
-- Versioned requirements and PRD revisions.
CREATE TABLE IF NOT EXISTS requirements (
  workflow_id TEXT NOT NULL REFERENCES workflows(id),
  key TEXT NOT NULL,
  version INTEGER NOT NULL,
  statement TEXT NOT NULL,
  acceptance_json TEXT NOT NULL,
  metrics_json TEXT NOT NULL,
  alternatives_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft','approved','superseded')),
  approved_by TEXT,
  approved_role TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (workflow_id, key, version)
);
CREATE TABLE IF NOT EXISTS tickets (
  workflow_id TEXT NOT NULL REFERENCES workflows(id),
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  owner TEXT,
  status TEXT NOT NULL CHECK (status IN ('open','in_progress','blocked','done','reopened')),
  blocked_by_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (workflow_id, id)
);
CREATE TABLE IF NOT EXISTS followups (
  workflow_id TEXT NOT NULL REFERENCES workflows(id),
  id TEXT NOT NULL,
  text TEXT NOT NULL,
  due_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending','done')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (workflow_id, id)
);
CREATE TABLE IF NOT EXISTS resolutions (
  workflow_id TEXT NOT NULL REFERENCES workflows(id),
  version INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('validated','failed','confirmed','reopened')),
  checks_json TEXT NOT NULL,
  actor_id TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (workflow_id, version)
);
CREATE TABLE IF NOT EXISTS prd_versions (
  workflow_id TEXT NOT NULL REFERENCES workflows(id),
  version INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  markdown_path TEXT NOT NULL,
  json_path TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (workflow_id, version)
);
CREATE TABLE IF NOT EXISTS checkpoints (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  workflow_id TEXT NOT NULL REFERENCES workflows(id),
  step INTEGER NOT NULL,
  status TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  snapshot_sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS decisions (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  workflow_id TEXT NOT NULL REFERENCES workflows(id),
  step INTEGER NOT NULL,
  attempt INTEGER NOT NULL,
  accepted INTEGER NOT NULL,
  rejection_reason TEXT,
  raw_output TEXT NOT NULL,
  decision_json TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  workflow_id TEXT,
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS org_memory (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  source TEXT NOT NULL
);
`;

export function openEngineDatabase(file: string): DatabaseSync {
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec(ENGINE_SCHEMA);
  return db;
}
