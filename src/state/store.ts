import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export type WorkflowStatus = 'running' | 'awaiting_user' | 'awaiting_approval' | 'completed' | 'escalated';
export type PatchStatus = 'proposed' | 'validated' | 'failed_validation' | 'applied' | 'rejected' | 'stale';
export type FactSource = 'user' | 'evidence' | 'inference';

export interface Workflow {
  id: string;
  problem: string;
  status: WorkflowStatus;
  step: number;
  consecutiveFailures: number;
  patchAttempts: number;
  inFlight: string | null;
  escalationReason: string | null;
  classificationLabel: string | null;
  /** Verified actor id that opened the workflow. */
  requestedBy: string | null;
  fingerprint: string;
  duplicateOf: string | null;
  /** Incremented whenever state that a patch depends on changes. Approvals bind to it. */
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface Message {
  seq: number;
  role: 'user' | 'assistant' | 'tool' | 'system';
  content: string;
  createdAt: string;
}

export interface Evidence {
  id: string;
  tool: string;
  input: unknown;
  summary: string;
  content: string;
  contentSha256: string;
  createdAt: string;
}

export interface Fact {
  id: string;
  key: string;
  value: string;
  stakeholder: string | null;
  source: FactSource;
  evidenceIds: string[];
  status: 'active' | 'superseded';
  createdAt: string;
}

export interface MissingItem {
  key: string;
  description: string;
}

export interface Hypothesis {
  id: string;
  statement: string;
  status: 'open' | 'supported' | 'refuted';
  confidence: number;
  evidenceIds: string[];
  updatedAt: string;
}

export interface Classification {
  seq: number;
  label: string;
  /** Structured class from CLASSIFICATION_KINDS, or null when the model gave only a label. */
  kind: string | null;
  confidence: number;
  rationale: string;
  evidenceIds: string[];
  createdAt: string;
}

export interface Question {
  id: string;
  field: string;
  text: string;
  fingerprint: string;
  status: 'open' | 'answered';
  createdAt: string;
}

export interface Conflict {
  id: string;
  factKey: string;
  factIds: string[];
  description: string;
  status: 'open' | 'resolved';
  openedAfterSeq: number;
  createdAt: string;
}

export interface PatchEdit {
  search: string;
  replace: string;
}

export interface Patch {
  id: string;
  hypothesisId: string;
  targetFile: string;
  edits: PatchEdit[];
  summary: string;
  baseSha256: string;
  resultSha256: string | null;
  status: PatchStatus;
  validation: unknown;
  createdAt: string;
  updatedAt: string;
}

export interface Approval {
  id: string;
  patchId: string;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  /** Role that must decide. Set when the approval is requested, from the ownership rules. */
  requiredRole: string;
  /** SHA-256 of the validated result file. The approval is void for any other content. */
  patchSha256: string;
  /** Workflow version at request time. The approval is void if the workflow has moved on. */
  workflowVersion: number;
  /** Verified actor id of the decider (never a display name). */
  decidedBy: string | null;
  decidedRole: string | null;
  note: string | null;
  createdAt: string;
  decidedAt: string | null;
  consumedAt: string | null;
}

export interface Checkpoint {
  seq: number;
  step: number;
  status: string;
  snapshot: Record<string, unknown>;
  snapshotSha256: string;
  createdAt: string;
}

type Row = Record<string, unknown>;
const str = (v: unknown): string => String(v);
const nstr = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const parseArr = (v: unknown): string[] => JSON.parse(String(v)) as string[];

/**
 * Persistent workflow state. Every read and write for the engine goes through this class,
 * so the orchestrator never builds SQL itself.
 */
export class WorkflowStore {
  readonly db: DatabaseSync;
  private readonly now: () => string;

  constructor(db: DatabaseSync, now: () => string = () => new Date().toISOString()) {
    this.db = db;
    this.now = now;
  }

  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  // ---- workflows -------------------------------------------------------------

  createWorkflow(problem: string, input: { requestedBy?: string | null; fingerprint?: string } = {}): Workflow {
    const id = `wf_${randomUUID().slice(0, 8)}`;
    const ts = this.now();
    this.db
      .prepare(
        `INSERT INTO workflows (id, problem, status, requested_by, fingerprint, step, consecutive_failures, patch_attempts, created_at, updated_at)
         VALUES (?, ?, 'running', ?, ?, 0, 0, 0, ?, ?)`,
      )
      .run(id, problem, input.requestedBy ?? null, input.fingerprint ?? '', ts, ts);
    return this.getWorkflow(id);
  }

  /** Marks the workflow state as changed. Any approval requested against the old version is void. */
  bumpVersion(id: string): void {
    this.db.prepare('UPDATE workflows SET version = version + 1, updated_at = ? WHERE id = ?').run(this.now(), id);
  }

  /** Open workflow with the same request fingerprint, if any. Used to coalesce duplicate requests. */
  findByFingerprint(fingerprint: string): Workflow | null {
    const r = this.db
      .prepare("SELECT id FROM workflows WHERE fingerprint = ? AND status != 'completed' AND duplicate_of IS NULL ORDER BY created_at LIMIT 1")
      .get(fingerprint) as Row | undefined;
    return r ? this.getWorkflow(str(r.id)) : null;
  }

  getWorkflow(id: string): Workflow {
    const row = this.db.prepare('SELECT * FROM workflows WHERE id = ?').get(id) as Row | undefined;
    if (!row) throw new Error(`Unknown workflow: ${id}`);
    return {
      id: str(row.id),
      problem: str(row.problem),
      status: row.status as WorkflowStatus,
      step: Number(row.step),
      consecutiveFailures: Number(row.consecutive_failures),
      patchAttempts: Number(row.patch_attempts),
      inFlight: nstr(row.in_flight),
      escalationReason: nstr(row.escalation_reason),
      classificationLabel: nstr(row.classification_label),
      requestedBy: nstr(row.requested_by),
      fingerprint: str(row.fingerprint),
      duplicateOf: nstr(row.duplicate_of),
      version: Number(row.version),
      createdAt: str(row.created_at),
      updatedAt: str(row.updated_at),
    };
  }

  listWorkflows(): Workflow[] {
    return (this.db.prepare('SELECT id FROM workflows ORDER BY created_at').all() as Row[]).map((r) => this.getWorkflow(str(r.id)));
  }

  updateWorkflow(id: string, fields: Partial<Pick<Workflow, 'status' | 'step' | 'consecutiveFailures' | 'patchAttempts' | 'inFlight' | 'escalationReason' | 'classificationLabel'>>): void {
    const map: Record<string, string> = {
      status: 'status',
      step: 'step',
      consecutiveFailures: 'consecutive_failures',
      patchAttempts: 'patch_attempts',
      inFlight: 'in_flight',
      escalationReason: 'escalation_reason',
      classificationLabel: 'classification_label',
    };
    const entries = Object.entries(fields).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return;
    const sets = entries.map(([k]) => `${map[k]} = ?`).join(', ');
    const values = entries.map(([, v]) => (v as string | number | null));
    this.db.prepare(`UPDATE workflows SET ${sets}, updated_at = ? WHERE id = ?`).run(...values, this.now(), id);
  }

  // ---- conversation ----------------------------------------------------------

  addMessage(workflowId: string, role: Message['role'], content: string): void {
    this.db.prepare('INSERT INTO messages (workflow_id, role, content, created_at) VALUES (?, ?, ?, ?)').run(workflowId, role, content, this.now());
  }

  listMessages(workflowId: string, limit = 40): Message[] {
    const rows = this.db
      .prepare('SELECT seq, role, content, created_at FROM messages WHERE workflow_id = ? ORDER BY seq DESC LIMIT ?')
      .all(workflowId, limit) as Row[];
    return rows
      .reverse()
      .map((r) => ({ seq: Number(r.seq), role: r.role as Message['role'], content: str(r.content), createdAt: str(r.created_at) }));
  }

  // ---- ids -------------------------------------------------------------------

  /** Short, LLM-friendly ids (E1, F2, H1 ...) unique within a workflow. */
  nextId(workflowId: string, table: 'evidence' | 'facts' | 'hypotheses' | 'questions' | 'conflicts' | 'patches' | 'approvals', prefix: string): string {
    const { n } = this.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE workflow_id = ?`).get(workflowId) as { n: number };
    let candidate = n + 1;
    const exists = this.db.prepare(`SELECT 1 FROM ${table} WHERE workflow_id = ? AND id = ?`);
    while (exists.get(workflowId, `${prefix}${candidate}`)) candidate++;
    return `${prefix}${candidate}`;
  }

  // ---- evidence --------------------------------------------------------------

  addEvidence(workflowId: string, input: { tool: string; input: unknown; summary: string; content: string; contentSha256: string }): Evidence {
    const id = this.nextId(workflowId, 'evidence', 'E');
    const createdAt = this.now();
    this.db
      .prepare(
        `INSERT INTO evidence (workflow_id, id, tool, input_json, summary, content, content_sha256, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(workflowId, id, input.tool, JSON.stringify(input.input), input.summary, input.content, input.contentSha256, createdAt);
    return { id, tool: input.tool, input: input.input, summary: input.summary, content: input.content, contentSha256: input.contentSha256, createdAt };
  }

  listEvidence(workflowId: string): Evidence[] {
    return (this.db.prepare('SELECT * FROM evidence WHERE workflow_id = ? ORDER BY created_at, id').all(workflowId) as Row[]).map((r) => ({
      id: str(r.id),
      tool: str(r.tool),
      input: JSON.parse(str(r.input_json)) as unknown,
      summary: str(r.summary),
      content: str(r.content),
      contentSha256: str(r.content_sha256),
      createdAt: str(r.created_at),
    }));
  }

  evidenceIdsPresent(workflowId: string): Set<string> {
    return new Set(this.listEvidence(workflowId).map((e) => e.id));
  }

  // ---- facts -----------------------------------------------------------------

  addFact(workflowId: string, input: { key: string; value: string; stakeholder: string | null; source: FactSource; evidenceIds: string[] }): Fact {
    const id = this.nextId(workflowId, 'facts', 'F');
    const createdAt = this.now();
    this.db
      .prepare(
        `INSERT INTO facts (workflow_id, id, fact_key, value, stakeholder, source, evidence_ids_json, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
      )
      .run(workflowId, id, input.key, input.value, input.stakeholder, input.source, JSON.stringify(input.evidenceIds), createdAt);
    return { id, status: 'active', createdAt, ...input, key: input.key };
  }

  supersedeFact(workflowId: string, factId: string): void {
    this.db.prepare("UPDATE facts SET status = 'superseded' WHERE workflow_id = ? AND id = ?").run(workflowId, factId);
  }

  listFacts(workflowId: string, onlyActive = true): Fact[] {
    const sql = onlyActive
      ? "SELECT * FROM facts WHERE workflow_id = ? AND status = 'active' ORDER BY created_at, id"
      : 'SELECT * FROM facts WHERE workflow_id = ? ORDER BY created_at, id';
    return (this.db.prepare(sql).all(workflowId) as Row[]).map((r) => ({
      id: str(r.id),
      key: str(r.fact_key),
      value: str(r.value),
      stakeholder: nstr(r.stakeholder),
      source: r.source as FactSource,
      evidenceIds: parseArr(r.evidence_ids_json),
      status: r.status as Fact['status'],
      createdAt: str(r.created_at),
    }));
  }

  // ---- missing information ---------------------------------------------------

  /** Replaces the open list of missing information with the model's latest assessment. */
  replaceMissing(workflowId: string, items: MissingItem[]): void {
    this.db.prepare("DELETE FROM missing_info WHERE workflow_id = ? AND status = 'open'").run(workflowId);
    const ts = this.now();
    const insert = this.db.prepare("INSERT INTO missing_info (workflow_id, info_key, description, status, created_at) VALUES (?, ?, ?, 'open', ?)");
    for (const item of items) insert.run(workflowId, item.key, item.description, ts);
  }

  listMissing(workflowId: string): MissingItem[] {
    return (this.db.prepare("SELECT info_key, description FROM missing_info WHERE workflow_id = ? AND status = 'open' ORDER BY seq").all(workflowId) as Row[]).map((r) => ({
      key: str(r.info_key),
      description: str(r.description),
    }));
  }

  // ---- hypotheses ------------------------------------------------------------

  upsertHypothesis(workflowId: string, input: { id: string | null; statement: string; status: Hypothesis['status']; confidence: number; evidenceIds: string[] }): Hypothesis {
    const id = input.id ?? this.nextId(workflowId, 'hypotheses', 'H');
    const ts = this.now();
    this.db
      .prepare(
        `INSERT INTO hypotheses (workflow_id, id, statement, status, confidence, evidence_ids_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (workflow_id, id) DO UPDATE SET statement = excluded.statement, status = excluded.status,
           confidence = excluded.confidence, evidence_ids_json = excluded.evidence_ids_json, updated_at = excluded.updated_at`,
      )
      .run(workflowId, id, input.statement, input.status, input.confidence, JSON.stringify(input.evidenceIds), ts);
    return { id, statement: input.statement, status: input.status, confidence: input.confidence, evidenceIds: input.evidenceIds, updatedAt: ts };
  }

  listHypotheses(workflowId: string): Hypothesis[] {
    return (this.db.prepare('SELECT * FROM hypotheses WHERE workflow_id = ? ORDER BY id').all(workflowId) as Row[]).map((r) => ({
      id: str(r.id),
      statement: str(r.statement),
      status: r.status as Hypothesis['status'],
      confidence: Number(r.confidence),
      evidenceIds: parseArr(r.evidence_ids_json),
      updatedAt: str(r.updated_at),
    }));
  }

  // ---- classification --------------------------------------------------------

  addClassification(workflowId: string, input: { label: string; kind?: string | null; confidence: number; rationale: string; evidenceIds?: string[] }): Classification {
    const ts = this.now();
    const kind = input.kind ?? null;
    const evidenceIds = input.evidenceIds ?? [];
    const result = this.db
      .prepare('INSERT INTO classifications (workflow_id, label, kind, evidence_ids_json, confidence, rationale, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(workflowId, input.label, kind, JSON.stringify(evidenceIds), input.confidence, input.rationale, ts);
    this.updateWorkflow(workflowId, { classificationLabel: input.label });
    return { seq: Number(result.lastInsertRowid), label: input.label, kind, confidence: input.confidence, rationale: input.rationale, evidenceIds, createdAt: ts };
  }

  /** Every classification revision is kept, so the history of how the case was understood stays auditable. */
  listClassifications(workflowId: string): Classification[] {
    return (this.db.prepare('SELECT * FROM classifications WHERE workflow_id = ? ORDER BY seq').all(workflowId) as Row[]).map((r) => ({
      seq: Number(r.seq),
      label: str(r.label),
      kind: nstr(r.kind),
      confidence: Number(r.confidence),
      rationale: str(r.rationale),
      evidenceIds: parseArr(r.evidence_ids_json),
      createdAt: str(r.created_at),
    }));
  }

  // ---- questions -------------------------------------------------------------

  addQuestion(workflowId: string, input: { field: string; text: string; fingerprint: string }): Question {
    const id = this.nextId(workflowId, 'questions', 'Q');
    const ts = this.now();
    this.db
      .prepare("INSERT INTO questions (workflow_id, id, field, text, fingerprint, status, created_at) VALUES (?, ?, ?, ?, ?, 'open', ?)")
      .run(workflowId, id, input.field, input.text, input.fingerprint, ts);
    return { id, ...input, status: 'open', createdAt: ts };
  }

  listQuestions(workflowId: string): Question[] {
    return (this.db.prepare('SELECT * FROM questions WHERE workflow_id = ? ORDER BY created_at, id').all(workflowId) as Row[]).map((r) => ({
      id: str(r.id),
      field: str(r.field),
      text: str(r.text),
      fingerprint: str(r.fingerprint),
      status: r.status as Question['status'],
      createdAt: str(r.created_at),
    }));
  }

  answerOpenQuestions(workflowId: string): void {
    this.db.prepare("UPDATE questions SET status = 'answered' WHERE workflow_id = ? AND status = 'open'").run(workflowId);
  }

  // ---- conflicts -------------------------------------------------------------

  addConflict(workflowId: string, input: { factKey: string; factIds: string[]; description: string }): Conflict {
    const id = this.nextId(workflowId, 'conflicts', 'C');
    const ts = this.now();
    const { seq } = this.db.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM messages WHERE workflow_id = ?').get(workflowId) as { seq: number };
    this.db
      .prepare("INSERT INTO conflicts (workflow_id, id, fact_key, fact_ids_json, description, status, opened_after_seq, created_at) VALUES (?, ?, ?, ?, ?, 'open', ?, ?)")
      .run(workflowId, id, input.factKey, JSON.stringify(input.factIds), input.description, Number(seq), ts);
    return { id, factKey: input.factKey, factIds: input.factIds, description: input.description, status: 'open', openedAfterSeq: Number(seq), createdAt: ts };
  }

  /** True when a human has replied since the given message sequence. Only humans can settle a conflict. */
  hasUserMessageAfter(workflowId: string, seq: number): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM messages WHERE workflow_id = ? AND role = 'user' AND seq > ? LIMIT 1").get(workflowId, seq));
  }

  listConflicts(workflowId: string, onlyOpen = false): Conflict[] {
    const sql = onlyOpen
      ? "SELECT * FROM conflicts WHERE workflow_id = ? AND status = 'open' ORDER BY id"
      : 'SELECT * FROM conflicts WHERE workflow_id = ? ORDER BY id';
    return (this.db.prepare(sql).all(workflowId) as Row[]).map((r) => ({
      id: str(r.id),
      factKey: str(r.fact_key),
      factIds: parseArr(r.fact_ids_json),
      description: str(r.description),
      status: r.status as Conflict['status'],
      openedAfterSeq: Number(r.opened_after_seq),
      createdAt: str(r.created_at),
    }));
  }

  getConflict(workflowId: string, conflictId: string): Conflict | null {
    return this.listConflicts(workflowId).find((c) => c.id === conflictId) ?? null;
  }

  resolveConflict(workflowId: string, conflictId: string): void {
    this.db.prepare("UPDATE conflicts SET status = 'resolved' WHERE workflow_id = ? AND id = ?").run(workflowId, conflictId);
  }

  // ---- patches & approvals ---------------------------------------------------

  addPatch(workflowId: string, input: { hypothesisId: string; targetFile: string; edits: PatchEdit[]; summary: string; baseSha256: string }): Patch {
    const id = this.nextId(workflowId, 'patches', 'P');
    const ts = this.now();
    this.db
      .prepare(
        `INSERT INTO patches (workflow_id, id, hypothesis_id, target_file, edits_json, summary, base_sha256, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'proposed', ?, ?)`,
      )
      .run(workflowId, id, input.hypothesisId, input.targetFile, JSON.stringify(input.edits), input.summary, input.baseSha256, ts, ts);
    return this.getPatch(workflowId, id);
  }

  updatePatch(workflowId: string, patchId: string, fields: { status?: PatchStatus; resultSha256?: string | null; validation?: unknown }): void {
    const ts = this.now();
    if (fields.status !== undefined) this.db.prepare('UPDATE patches SET status = ?, updated_at = ? WHERE workflow_id = ? AND id = ?').run(fields.status, ts, workflowId, patchId);
    if (fields.resultSha256 !== undefined) this.db.prepare('UPDATE patches SET result_sha256 = ?, updated_at = ? WHERE workflow_id = ? AND id = ?').run(fields.resultSha256, ts, workflowId, patchId);
    if (fields.validation !== undefined) this.db.prepare('UPDATE patches SET validation_json = ?, updated_at = ? WHERE workflow_id = ? AND id = ?').run(JSON.stringify(fields.validation), ts, workflowId, patchId);
  }

  getPatch(workflowId: string, patchId: string): Patch {
    const r = this.db.prepare('SELECT * FROM patches WHERE workflow_id = ? AND id = ?').get(workflowId, patchId) as Row | undefined;
    if (!r) throw new Error(`Unknown patch ${patchId} in ${workflowId}`);
    return {
      id: str(r.id),
      hypothesisId: str(r.hypothesis_id),
      targetFile: str(r.target_file),
      edits: JSON.parse(str(r.edits_json)) as PatchEdit[],
      summary: str(r.summary),
      baseSha256: str(r.base_sha256),
      resultSha256: nstr(r.result_sha256),
      status: r.status as PatchStatus,
      validation: r.validation_json === null ? null : (JSON.parse(str(r.validation_json)) as unknown),
      createdAt: str(r.created_at),
      updatedAt: str(r.updated_at),
    };
  }

  listPatches(workflowId: string): Patch[] {
    const ids = this.db.prepare('SELECT id FROM patches WHERE workflow_id = ? ORDER BY created_at, id').all(workflowId) as Row[];
    return ids.map((r) => this.getPatch(workflowId, str(r.id)));
  }

  addApproval(workflowId: string, input: { patchId: string; requiredRole: string; patchSha256: string; workflowVersion: number }): Approval {
    const id = this.nextId(workflowId, 'approvals', 'A');
    const ts = this.now();
    this.db
      .prepare(
        `INSERT INTO approvals (workflow_id, id, patch_id, status, required_role, patch_sha256, workflow_version, created_at)
         VALUES (?, ?, ?, 'pending', ?, ?, ?, ?)`,
      )
      .run(workflowId, id, input.patchId, input.requiredRole, input.patchSha256, input.workflowVersion, ts);
    return this.getApproval(workflowId, id);
  }

  getApproval(workflowId: string, approvalId: string): Approval {
    const r = this.db.prepare('SELECT * FROM approvals WHERE workflow_id = ? AND id = ?').get(workflowId, approvalId) as Row | undefined;
    if (!r) throw new Error(`Unknown approval ${approvalId} in ${workflowId}`);
    return {
      id: str(r.id),
      patchId: str(r.patch_id),
      status: r.status as Approval['status'],
      requiredRole: str(r.required_role),
      patchSha256: str(r.patch_sha256),
      workflowVersion: Number(r.workflow_version),
      decidedBy: nstr(r.decided_by),
      decidedRole: nstr(r.decided_role),
      note: nstr(r.note),
      createdAt: str(r.created_at),
      decidedAt: nstr(r.decided_at),
      consumedAt: nstr(r.consumed_at),
    };
  }

  listApprovals(workflowId: string): Approval[] {
    const ids = this.db.prepare('SELECT id FROM approvals WHERE workflow_id = ? ORDER BY created_at, id').all(workflowId) as Row[];
    return ids.map((r) => this.getApproval(workflowId, str(r.id)));
  }

  pendingApproval(workflowId: string): Approval | null {
    const r = this.db.prepare("SELECT id FROM approvals WHERE workflow_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1").get(workflowId) as Row | undefined;
    return r ? this.getApproval(workflowId, str(r.id)) : null;
  }

  /** Records a decision. The caller has already verified the actor; this only persists it. */
  decideApproval(workflowId: string, approvalId: string, status: 'approved' | 'rejected', actor: { id: string; role: string }, note: string | null): void {
    this.db
      .prepare('UPDATE approvals SET status = ?, decided_by = ?, decided_role = ?, note = ?, decided_at = ? WHERE workflow_id = ? AND id = ?')
      .run(status, actor.id, actor.role, note, this.now(), workflowId, approvalId);
  }

  expireApproval(workflowId: string, approvalId: string): void {
    this.db.prepare("UPDATE approvals SET status = 'expired', decided_at = ? WHERE workflow_id = ? AND id = ?").run(this.now(), workflowId, approvalId);
  }

  consumeApproval(workflowId: string, approvalId: string): void {
    this.db.prepare('UPDATE approvals SET consumed_at = ? WHERE workflow_id = ? AND id = ?').run(this.now(), workflowId, approvalId);
  }

  // ---- checkpoints & decisions ----------------------------------------------

  addCheckpoint(workflowId: string, step: number, status: string, snapshot: Record<string, unknown>, snapshotSha256: string): void {
    this.db
      .prepare('INSERT INTO checkpoints (workflow_id, step, status, snapshot_json, snapshot_sha256, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(workflowId, step, status, JSON.stringify(snapshot), snapshotSha256, this.now());
  }

  latestCheckpoint(workflowId: string): Checkpoint | null {
    const r = this.db.prepare('SELECT * FROM checkpoints WHERE workflow_id = ? ORDER BY seq DESC LIMIT 1').get(workflowId) as Row | undefined;
    if (!r) return null;
    return {
      seq: Number(r.seq),
      step: Number(r.step),
      status: str(r.status),
      snapshot: JSON.parse(str(r.snapshot_json)) as Record<string, unknown>,
      snapshotSha256: str(r.snapshot_sha256),
      createdAt: str(r.created_at),
    };
  }

  addDecision(workflowId: string, input: { step: number; attempt: number; accepted: boolean; rejectionReason: string | null; rawOutput: string; decisionJson: string | null }): void {
    this.db
      .prepare(
        'INSERT INTO decisions (workflow_id, step, attempt, accepted, rejection_reason, raw_output, decision_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(workflowId, input.step, input.attempt, input.accepted ? 1 : 0, input.rejectionReason, input.rawOutput, input.decisionJson, this.now());
  }

  listDecisions(workflowId: string): { step: number; attempt: number; accepted: boolean; rejectionReason: string | null }[] {
    return (this.db.prepare('SELECT step, attempt, accepted, rejection_reason FROM decisions WHERE workflow_id = ? ORDER BY seq').all(workflowId) as Row[]).map((r) => ({
      step: Number(r.step),
      attempt: Number(r.attempt),
      accepted: Number(r.accepted) === 1,
      rejectionReason: nstr(r.rejection_reason),
    }));
  }
}
