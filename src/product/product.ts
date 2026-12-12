import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Actor, Role } from '../security/actors.ts';
import { AuthorizationError } from '../security/actors.ts';
import type { AuditLog } from '../audit/audit-log.ts';
import type { WorkflowStore } from '../state/store.ts';
import { runTestSuite } from '../tools/test-runner.ts';

/**
 * Product management state for a workflow: versioned requirements with acceptance criteria and
 * metrics, stakeholder approval, tickets with owners and blockers, follow-ups, requester updates,
 * resolution validation and reopening. Everything is persisted in SQLite and audited.
 */

export const TICKET_STATUSES = ['open', 'in_progress', 'blocked', 'done', 'reopened'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

/** Roles that may approve a requirement. The requester may not approve their own request. */
const APPROVER_ROLES: Role[] = ['product_manager', 'finance_ops', 'compliance', 'administrator'];
/** Roles that may reopen a resolution. */
const REOPEN_ROLES: Role[] = ['requester', 'product_manager', 'administrator'];

export interface Requirement {
  workflowId: string;
  key: string;
  version: number;
  statement: string;
  acceptance: string[];
  metrics: string[];
  alternatives: string[];
  status: 'draft' | 'approved' | 'superseded';
  approvedBy: string | null;
  approvedRole: string | null;
  createdAt: string;
}

export interface Ticket {
  workflowId: string;
  id: string;
  title: string;
  owner: string | null;
  status: TicketStatus;
  blockedBy: string[];
  createdAt: string;
  updatedAt: string;
}

export interface Followup {
  workflowId: string;
  id: string;
  text: string;
  dueAt: string | null;
  status: 'pending' | 'done';
  createdAt: string;
}

export interface ResolutionCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export interface ResolutionRecord {
  workflowId: string;
  version: number;
  status: 'validated' | 'failed' | 'confirmed' | 'reopened';
  checks: ResolutionCheck[];
  actorId: string | null;
  createdAt: string;
}

export interface PrdVersion {
  workflowId: string;
  version: number;
  sha256: string;
  markdownPath: string;
  jsonPath: string;
  createdAt: string;
}

type Row = Record<string, unknown>;
const str = (v: unknown): string => String(v);
const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const list = (v: unknown): string[] => JSON.parse(str(v)) as string[];

export class ProductService {
  private readonly db: DatabaseSync;
  private readonly store: WorkflowStore;
  private readonly audit: AuditLog;
  private readonly sandboxRoot: string;
  private readonly now: () => string;

  constructor(
    db: DatabaseSync,
    store: WorkflowStore,
    audit: AuditLog,
    sandboxRoot: string,
    now: () => string = () => new Date().toISOString(),
  ) {
    this.db = db;
    this.store = store;
    this.audit = audit;
    this.sandboxRoot = sandboxRoot;
    this.now = now;
  }

  // ---- authorisation -------------------------------------------------------------------------

  private requireActor(actor: Actor | null, action: string): Actor {
    if (!actor) throw new AuthorizationError('unauthenticated', `${action} requires an authenticated actor`);
    return actor;
  }

  private requireRole(actor: Actor, roles: Role[], action: string): void {
    if (!roles.includes(actor.role)) {
      this.audit.append(null, 'product.denied', { action, actorId: actor.id, role: actor.role });
      throw new AuthorizationError('forbidden', `role ${actor.role} may not ${action}`);
    }
  }

  // ---- requirements --------------------------------------------------------------------------

  /** Adds a new draft version of a requirement. Earlier versions remain for history. */
  addRequirement(
    workflowId: string,
    input: { key: string; statement: string; acceptance: string[]; metrics: string[]; alternatives: string[] },
    actor: Actor | null,
  ): Requirement {
    const who = this.requireActor(actor, 'add a requirement');
    if (input.acceptance.length === 0) throw new Error('a requirement needs at least one acceptance criterion');
    if (input.metrics.length === 0) throw new Error('a requirement needs at least one measurable success metric');
    const prior = this.requirements(workflowId)
      .filter((r) => r.key === input.key)
      .at(-1);
    const version = this.latestVersion(workflowId, input.key) + 1;
    this.db
      .prepare(
        `INSERT INTO requirements (workflow_id, key, version, statement, acceptance_json, metrics_json, alternatives_json, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?)`,
      )
      .run(
        workflowId,
        input.key,
        version,
        input.statement,
        JSON.stringify(input.acceptance),
        JSON.stringify(input.metrics),
        JSON.stringify(input.alternatives),
        this.now(),
      );
    this.store.bumpVersion(workflowId);
    if (prior && prior.statement !== input.statement && this.author(workflowId, input.key, prior.version) !== who.id)
      this.flagContradiction(
        workflowId,
        input.key + ' v' + prior.version,
        input.key + ' v' + version,
        'Clarify which requirement governs: ' + prior.statement + ' / ' + input.statement,
        who,
      );
    this.audit.append(workflowId, 'requirement.added', { key: input.key, version, actorId: who.id });
    return this.requirement(workflowId, input.key, version);
  }

  private author(id: string, key: string, version: number) {
    return this.audit
      .list(id)
      .find((e) => e.type === 'requirement.added' && e.payload.key === key && e.payload.version === version)?.payload
      .actorId;
  }

  /** Stakeholder approval of one version. Approving a version supersedes earlier approved versions of the same key. */
  approveRequirement(
    workflowId: string,
    key: string,
    version: number,
    actor: Actor | null,
    note: string | null = null,
  ): Requirement {
    const who = this.requireActor(actor, 'approve a requirement');
    this.requireRole(who, APPROVER_ROLES, 'approve a requirement');
    const req = this.requirement(workflowId, key, version);
    if (req.status !== 'draft') throw new Error(`requirement ${key} v${version} is ${req.status}, not a draft`);
    const wf = this.store.getWorkflow(workflowId);
    if (this.store.listConflicts(workflowId, true).length || this.latestVersion(workflowId, key) !== version)
      throw new AuthorizationError('stale', 'Resolve conflicts and select the newest version');
    if (wf.requestedBy === who.id || this.author(workflowId, key, version) === who.id) {
      this.audit.append(workflowId, 'product.denied', {
        action: 'approve a requirement',
        actorId: who.id,
        reason: 'requester cannot approve',
      });
      throw new AuthorizationError('self_approval', 'the requester cannot approve their own requirement');
    }
    this.db
      .prepare(
        "UPDATE requirements SET status = 'superseded' WHERE workflow_id = ? AND key = ? AND status = 'approved'",
      )
      .run(workflowId, key);
    this.db
      .prepare(
        "UPDATE requirements SET status = 'approved', approved_by = ?, approved_role = ? WHERE workflow_id = ? AND key = ? AND version = ?",
      )
      .run(who.id, who.role, workflowId, key, version);
    this.audit.append(workflowId, 'requirement.approved', { key, version, actorId: who.id, role: who.role, note });
    return this.requirement(workflowId, key, version);
  }

  /** The current version of each requirement key: approved if one exists, otherwise the latest draft. */
  currentRequirements(workflowId: string): Requirement[] {
    const all = this.requirements(workflowId);
    const keys = [...new Set(all.map((r) => r.key))];
    return keys.map((k) => {
      const versions = all.filter((r) => r.key === k);
      return versions.find((r) => r.status === 'approved') ?? versions.at(-1)!;
    });
  }

  requirements(workflowId: string): Requirement[] {
    return (
      this.db.prepare('SELECT * FROM requirements WHERE workflow_id = ? ORDER BY key, version').all(workflowId) as Row[]
    ).map((r) => this.mapRequirement(r));
  }

  /** Records two requirements that cannot both hold. It opens a conflict that a human must answer. */
  flagContradiction(workflowId: string, keyA: string, keyB: string, description: string, actor: Actor | null): void {
    const who = this.requireActor(actor, 'flag a contradiction');
    this.store.bumpVersion(workflowId);
    const conflict = this.store.addConflict(workflowId, { factKey: `${keyA} vs ${keyB}`, factIds: [], description });
    this.audit.append(workflowId, 'requirement.contradiction', {
      conflictId: conflict.id,
      keyA,
      keyB,
      actorId: who.id,
    });
  }

  // ---- tickets -------------------------------------------------------------------------------

  createTicket(
    workflowId: string,
    input: { title: string; owner: string | null; blockedBy?: string[] },
    actor: Actor | null,
  ): Ticket {
    const who = this.requireActor(actor, 'create a ticket');
    const release = this.prdReview(workflowId);
    if (release && !release.approvedBy)
      throw new AuthorizationError('stale', 'Approve the current PRD before creating tickets');
    if (input.blockedBy?.some((b) => !this.ticketExists(workflowId, b))) throw new Error('Unknown blocker');
    const id = `T${this.count(workflowId, 'tickets') + 1}`;
    const ts = this.now();
    this.db
      .prepare(
        "INSERT INTO tickets (workflow_id, id, title, owner, status, blocked_by_json, created_at, updated_at) VALUES (?, ?, ?, ?, 'open', ?, ?, ?)",
      )
      .run(workflowId, id, input.title, input.owner, JSON.stringify(input.blockedBy ?? []), ts, ts);
    this.audit.append(workflowId, 'ticket.created', {
      ticketId: id,
      owner: input.owner,
      actorId: who.id,
      prdVersion: release?.version,
      prdHash: release?.sha256,
    });
    return this.ticket(workflowId, id);
  }

  /**
   * Moves a ticket. A ticket cannot start or finish while a blocker is not done, and a blocked ticket
   * must name its blockers. Only the owner, a product manager, or an administrator may change status.
   */
  setTicketStatus(workflowId: string, ticketId: string, status: TicketStatus, actor: Actor | null): Ticket {
    const who = this.requireActor(actor, 'update a ticket');
    if (!TICKET_STATUSES.includes(status)) throw new Error('Invalid ticket status');
    const t = this.ticket(workflowId, ticketId);
    if (t.owner !== who.id)
      this.requireRole(who, ['product_manager', 'administrator'], 'update a ticket owned by someone else');
    if (status === 'in_progress' || status === 'done') {
      const review = this.prdReview(workflowId);
      if (review && (!review.approvedBy || review.staleTickets.includes(ticketId)))
        throw new AuthorizationError('stale', 'Review ticket against the approved PRD');
      const open = t.blockedBy.filter(
        (b) => this.ticketExists(workflowId, b) && this.ticket(workflowId, b).status !== 'done',
      );
      if (open.length > 0) throw new Error(`ticket ${ticketId} is blocked by ${open.join(', ')}`);
    }
    if (status === 'blocked' && t.blockedBy.length === 0)
      throw new Error(`ticket ${ticketId} must name its blockers before it is marked blocked`);
    this.db
      .prepare('UPDATE tickets SET status = ?, updated_at = ? WHERE workflow_id = ? AND id = ?')
      .run(status, this.now(), workflowId, ticketId);
    this.audit.append(workflowId, 'ticket.status', { ticketId, from: t.status, to: status, actorId: who.id });
    return this.ticket(workflowId, ticketId);
  }

  listTickets(workflowId: string): Ticket[] {
    return (this.db.prepare('SELECT * FROM tickets WHERE workflow_id = ? ORDER BY id').all(workflowId) as Row[]).map(
      (r) => this.mapTicket(r),
    );
  }

  // ---- follow-ups and requester updates ------------------------------------------------------

  addFollowup(workflowId: string, text: string, dueAt: string | null, actor: Actor | null): Followup {
    const who = this.requireActor(actor, 'add a follow-up');
    const id = `F${this.count(workflowId, 'followups') + 1}`;
    this.db
      .prepare(
        "INSERT INTO followups (workflow_id, id, text, due_at, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)",
      )
      .run(workflowId, id, text, dueAt, this.now());
    this.audit.append(workflowId, 'followup.added', { followupId: id, actorId: who.id });
    return this.followups(workflowId).find((f) => f.id === id)!;
  }

  completeFollowup(workflowId: string, followupId: string, actor: Actor | null): void {
    const who = this.requireActor(actor, 'complete a follow-up');
    const res = this.db
      .prepare("UPDATE followups SET status = 'done' WHERE workflow_id = ? AND id = ? AND status = 'pending'")
      .run(workflowId, followupId);
    if (Number(res.changes) === 0) throw new Error(`no pending follow-up ${followupId}`);
    this.audit.append(workflowId, 'followup.done', { followupId, actorId: who.id });
  }

  /** Pending follow-ups, earliest due first. Callers decide when to run them; nothing is scheduled here. */
  pendingFollowups(workflowId: string): Followup[] {
    return this.followups(workflowId).filter((f) => f.status === 'pending');
  }

  followups(workflowId: string): Followup[] {
    return (
      this.db.prepare('SELECT * FROM followups WHERE workflow_id = ? ORDER BY created_at, id').all(workflowId) as Row[]
    ).map((r) => ({
      workflowId: str(r.workflow_id),
      id: str(r.id),
      text: str(r.text),
      dueAt: strOrNull(r.due_at),
      status: str(r.status) as Followup['status'],
      createdAt: str(r.created_at),
    }));
  }

  /** A progress update for the requester, stored in the conversation and the audit log. */
  requesterUpdate(workflowId: string, text: string, actor: Actor | null): void {
    const who = this.requireActor(actor, 'post a requester update');
    this.store.addMessage(workflowId, 'assistant', `Update for requester: ${text}`);
    this.audit.append(workflowId, 'requester.update', { length: text.length, actorId: who.id });
  }

  // ---- resolution ----------------------------------------------------------------------------

  /**
   * Checks whether the resolution is real: the latest patch is applied, the regression suite passes
   * on the real sandbox, no conflict is open, every requirement is approved, and no ticket is unfinished.
   * The result is recorded. A failed validation never marks the workflow complete.
   */
  async validateResolution(workflowId: string, actor: Actor | null, observation?: string): Promise<ResolutionRecord> {
    const who = this.requireActor(actor, 'validate a resolution');
    const checks: ResolutionCheck[] = [];
    const patches = this.store.listPatches(workflowId);
    const latest = patches.at(-1);
    const kind = this.store.listClassifications(workflowId).at(-1)?.kind;
    const workflow = this.store.getWorkflow(workflowId);
    checks.push({ name: 'investigation_completed', ok: workflow.status === 'completed', detail: workflow.status });
    if (
      !latest &&
      kind &&
      ['feature', 'enhancement', 'config_operational', 'compliance_restriction', 'duplicate'].includes(kind)
    ) {
      this.requireRole(
        who,
        ['product_manager', 'administrator', 'compliance', 'finance_ops'],
        'attest a non-code outcome',
      );
      const product = ['feature', 'enhancement'].includes(kind);
      const trace = product
        ? this.listTickets(workflowId).length > 0 && this.requirements(workflowId).length > 0
        : this.store.listEvidence(workflowId).length > 0;
      checks.push({
        name: 'delivery_record',
        ok: trace,
        detail: product ? 'Requires requirements and tickets' : 'Requires investigation evidence',
      });
      checks.push({
        name: 'observed_outcome',
        ok: !!observation?.trim(),
        detail: observation?.trim() || 'Missing stakeholder observation',
      });
    } else {
      checks.push({
        name: 'patch_applied',
        ok: latest?.status === 'applied',
        detail: latest ? `${latest.id} is ${latest.status}` : 'no patch proposed',
      });

      const suite = await runTestSuite(this.sandboxRoot);
      checks.push({ name: 'regression_suite', ok: suite.ok, detail: `${suite.passed} passed, ${suite.failed} failed` });
    }
    const openConflicts = this.store.listConflicts(workflowId, true);
    checks.push({ name: 'no_open_conflicts', ok: openConflicts.length === 0, detail: `${openConflicts.length} open` });

    const reqs = this.requirements(workflowId).filter((r) => r.version === this.latestVersion(workflowId, r.key));
    const unapproved = reqs.filter((r) => r.status !== 'approved').map((r) => r.key);
    checks.push({
      name: 'requirements_approved',
      ok: unapproved.length === 0,
      detail: unapproved.length ? `unapproved: ${unapproved.join(', ')}` : `${reqs.length} approved or none required`,
    });

    const review = this.prdReview(workflowId);
    if (review)
      checks.push({
        name: 'prd_review',
        ok: !!review.approvedBy && !review.staleTickets.length,
        detail: 'Current PRD and ticket alignment',
      });
    const unfinished = this.listTickets(workflowId).filter((t) => t.status !== 'done');
    checks.push({
      name: 'tickets_done',
      ok: unfinished.length === 0,
      detail: unfinished.length ? `unfinished: ${unfinished.map((t) => t.id).join(', ')}` : 'all done',
    });

    checks.push({
      name: 'no_pending_followups',
      ok: this.pendingFollowups(workflowId).length === 0,
      detail: 'Complete outstanding follow-ups',
    });
    const ok = checks.every((c) => c.ok);
    const version = this.count(workflowId, 'resolutions') + 1;
    this.db
      .prepare(
        'INSERT INTO resolutions (workflow_id, version, status, checks_json, actor_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(workflowId, version, ok ? 'validated' : 'failed', JSON.stringify(checks), who.id, this.now());
    this.audit.append(workflowId, ok ? 'resolution.validated' : 'resolution.failed', {
      version,
      failed: checks.filter((c) => !c.ok).map((c) => c.name),
      actorId: who.id,
    });
    return this.latestResolution(workflowId)!;
  }

  /** The requester accepts a validated resolution. Only the original requester may confirm. */
  confirmResolution(workflowId: string, actor: Actor | null): ResolutionRecord {
    const who = this.requireActor(actor, 'confirm a resolution');
    const wf = this.store.getWorkflow(workflowId);
    if (wf.requestedBy !== who.id) {
      this.audit.append(workflowId, 'product.denied', { action: 'confirm a resolution', actorId: who.id });
      throw new AuthorizationError('forbidden', 'only the original requester can confirm a resolution');
    }
    const latest = this.latestResolution(workflowId);
    if (!latest || latest.status !== 'validated') throw new Error('only a validated resolution can be confirmed');
    const events = this.audit.list(workflowId);
    const validated = events.findLast((e) => e.type === 'resolution.validated');
    if (
      !validated ||
      events.some(
        (e) =>
          e.seq > validated.seq && /^(ticket\.|prd\.|requirement\.|followup\.|conflict\.|patch\.|step\.)/.test(e.type),
      )
    )
      throw new AuthorizationError('stale', 'Delivery changed, validate again');
    this.db
      .prepare(
        "INSERT INTO resolutions (workflow_id, version, status, checks_json, actor_id, created_at) VALUES (?, ?, 'confirmed', ?, ?, ?)",
      )
      .run(workflowId, latest.version + 1, JSON.stringify(latest.checks), who.id, this.now());
    this.audit.append(workflowId, 'resolution.confirmed', { version: latest.version + 1, actorId: who.id });
    return this.latestResolution(workflowId)!;
  }

  /**
   * Reopens a resolution that did not work. The workflow returns to running, finished tickets are
   * marked reopened, and a follow-up is recorded so the reason is not lost.
   */
  reopen(workflowId: string, reason: string, actor: Actor | null): void {
    const who = this.requireActor(actor, 'reopen a resolution');
    this.requireRole(who, REOPEN_ROLES, 'reopen a resolution');
    const wf = this.store.getWorkflow(workflowId);
    if (wf.status !== 'completed' && wf.status !== 'escalated') {
      throw new Error(`workflow ${workflowId} is ${wf.status}; only a completed or escalated case can be reopened`);
    }
    if (!reason.trim()) throw new Error('a reopen needs a reason');
    const latest = this.latestResolution(workflowId);
    this.db
      .prepare("UPDATE tickets SET status = 'reopened', updated_at = ? WHERE workflow_id = ? AND status = 'done'")
      .run(this.now(), workflowId);
    this.db
      .prepare(
        "INSERT INTO resolutions (workflow_id, version, status, checks_json, actor_id, created_at) VALUES (?, ?, 'reopened', ?, ?, ?)",
      )
      .run(
        workflowId,
        (latest?.version ?? 0) + 1,
        JSON.stringify([{ name: 'reopened', ok: false, detail: reason }]),
        who.id,
        this.now(),
      );
    this.store.addMessage(workflowId, 'user', 'Reopened: ' + reason);
    this.store.updateWorkflow(workflowId, { status: 'running', escalationReason: null, consecutiveFailures: 0 });
    this.addFollowup(workflowId, `Investigate reopened resolution: ${reason}`, null, who);
    this.audit.append(workflowId, 'resolution.reopened', { reason, actorId: who.id });
  }

  latestResolution(workflowId: string): ResolutionRecord | null {
    const r = this.db
      .prepare('SELECT * FROM resolutions WHERE workflow_id = ? ORDER BY version DESC LIMIT 1')
      .get(workflowId) as Row | undefined;
    if (!r) return null;
    return {
      workflowId: str(r.workflow_id),
      version: Number(r.version),
      status: str(r.status) as ResolutionRecord['status'],
      checks: JSON.parse(str(r.checks_json)) as ResolutionCheck[],
      actorId: strOrNull(r.actor_id),
      createdAt: str(r.created_at),
    };
  }

  // ---- PRD versions --------------------------------------------------------------------------

  /** Records a generated PRD as the next version. Each version keeps the hash of its Markdown. */
  recordPrdVersion(
    workflowId: string,
    paths: { jsonPath: string; markdownPath: string; sha256: string },
    author?: Actor,
  ): PrdVersion {
    const version = this.count(workflowId, 'prd_versions') + 1;
    this.db
      .prepare(
        'INSERT INTO prd_versions (workflow_id, version, sha256, markdown_path, json_path, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(workflowId, version, paths.sha256, paths.markdownPath, paths.jsonPath, this.now());
    this.audit.append(workflowId, 'prd.versioned', { version, sha256: paths.sha256, actorId: author?.id });
    return this.prdVersions(workflowId).at(-1)!;
  }

  prdVersions(workflowId: string): PrdVersion[] {
    return (
      this.db.prepare('SELECT * FROM prd_versions WHERE workflow_id = ? ORDER BY version').all(workflowId) as Row[]
    ).map((r) => ({
      workflowId: str(r.workflow_id),
      version: Number(r.version),
      sha256: str(r.sha256),
      markdownPath: str(r.markdown_path),
      jsonPath: str(r.json_path),
      createdAt: str(r.created_at),
    }));
  }

  // Approval and ticket links are derived from the same append-only history as the case.
  prdReview(id: string) {
    const doc = this.prdVersions(id).at(-1);
    if (!doc) return null;
    const events = this.audit.list(id);
    const draft = events.findLast((e) => e.type === 'prd.versioned');
    const changed = events.some(
      (e) =>
        e.seq > (draft?.seq ?? 0) &&
        [
          'requirement.added',
          'requirement.contradiction',
          'conflict.opened',
          'conflict.resolved',
          'user.answered',
          'resolution.reopened',
        ].includes(e.type),
    );
    const intact =
      existsSync(doc.markdownPath) &&
      createHash('sha256').update(readFileSync(doc.markdownPath)).digest('hex') === doc.sha256;
    const open = this.store.listConflicts(id, true).length > 0;
    const approved = events.findLast(
      (e) => e.type === 'prd.approved' && e.payload.version === doc.version && e.payload.sha256 === doc.sha256,
    );
    const approvedBy = !changed && intact && !open ? (approved?.payload.actorId as string | undefined) : undefined;
    const staleTickets = this.listTickets(id)
      .filter(
        (ticket) =>
          !approvedBy ||
          !events.some(
            (e) =>
              ['ticket.created', 'ticket.aligned'].includes(e.type) &&
              e.payload.ticketId === ticket.id &&
              e.payload.prdVersion === doc.version &&
              e.payload.prdHash === doc.sha256,
          ),
      )
      .map((t) => t.id);
    return {
      version: doc.version,
      sha256: doc.sha256,
      author: draft?.payload.actorId ?? this.store.getWorkflow(id).requestedBy,
      approvedBy: approvedBy ?? null,
      changed,
      intact,
      open,
      staleTickets,
    };
  }

  reviewDocument(id: string, version: number, hash: string, actor: Actor | null, ticketId?: string) {
    const who = this.requireActor(actor, 'review a PRD');
    this.requireRole(who, ['product_manager', 'administrator'], 'review a PRD');
    const doc = this.prdReview(id);
    if (!doc || doc.version !== version || doc.sha256 !== hash || !doc.intact || doc.changed || doc.open)
      throw new AuthorizationError('stale', 'Resolve conflicts and review the latest unchanged PRD');
    if (ticketId) {
      if (!doc.approvedBy || !doc.staleTickets.includes(ticketId))
        throw new AuthorizationError('stale', 'Only outdated tickets can be aligned');
      this.audit.append(id, 'ticket.aligned', { ticketId, actorId: who.id, prdVersion: version, prdHash: hash });
      return;
    }
    if (who.id === doc.author || who.id === this.store.getWorkflow(id).requestedBy)
      throw new AuthorizationError('self_approval', 'A different stakeholder must review this document');
    if (doc.approvedBy) throw new AuthorizationError('replay', 'PRD already approved');
    this.audit.append(id, 'prd.approved', { version, sha256: hash, actorId: who.id });
  }

  // ---- helpers -------------------------------------------------------------------------------

  private count(workflowId: string, table: 'tickets' | 'followups' | 'resolutions' | 'prd_versions'): number {
    return Number(
      (this.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE workflow_id = ?`).get(workflowId) as Row).n,
    );
  }

  private latestVersion(workflowId: string, key: string): number {
    const r = this.db
      .prepare('SELECT MAX(version) AS v FROM requirements WHERE workflow_id = ? AND key = ?')
      .get(workflowId, key) as Row;
    return r.v === null ? 0 : Number(r.v);
  }

  private requirement(workflowId: string, key: string, version: number): Requirement {
    const r = this.db
      .prepare('SELECT * FROM requirements WHERE workflow_id = ? AND key = ? AND version = ?')
      .get(workflowId, key, version) as Row | undefined;
    if (!r) throw new Error(`no requirement ${key} v${version}`);
    return this.mapRequirement(r);
  }

  private ticket(workflowId: string, id: string): Ticket {
    const r = this.db.prepare('SELECT * FROM tickets WHERE workflow_id = ? AND id = ?').get(workflowId, id) as
      | Row
      | undefined;
    if (!r) throw new Error(`no ticket ${id}`);
    return this.mapTicket(r);
  }

  private ticketExists(workflowId: string, id: string): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM tickets WHERE workflow_id = ? AND id = ?').get(workflowId, id));
  }

  private mapRequirement(r: Row): Requirement {
    return {
      workflowId: str(r.workflow_id),
      key: str(r.key),
      version: Number(r.version),
      statement: str(r.statement),
      acceptance: list(r.acceptance_json),
      metrics: list(r.metrics_json),
      alternatives: list(r.alternatives_json),
      status: str(r.status) as Requirement['status'],
      approvedBy: strOrNull(r.approved_by),
      approvedRole: strOrNull(r.approved_role),
      createdAt: str(r.created_at),
    };
  }

  private mapTicket(r: Row): Ticket {
    return {
      workflowId: str(r.workflow_id),
      id: str(r.id),
      title: str(r.title),
      owner: strOrNull(r.owner),
      status: str(r.status) as TicketStatus,
      blockedBy: list(r.blocked_by_json),
      createdAt: str(r.created_at),
      updatedAt: str(r.updated_at),
    };
  }
}
