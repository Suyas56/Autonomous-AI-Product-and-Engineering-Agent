import type { Orchestrator } from '../agent/orchestrator.ts';
import type { ProductService } from './product.ts';
import { authenticate } from '../security/actors.ts';
import { Busy, lock } from '../security/access.ts';

export function deliverReminders(
  agent: Orchestrator,
  product: ProductService,
  workspace: string,
  token: string,
  now = Date.now(),
) {
  const { store, audit } = agent;
  const db = store.db;
  const actor = authenticate(db, token);
  if (!actor || actor.role !== 'product_manager') throw Error('Reminder worker requires a product manager');
  let sent = 0;
  for (const { id } of store.listWorkflows()) {
    let release: () => void;
    try {
      release = lock(workspace, id);
    } catch (e) {
      if (e instanceof Busy) continue;
      throw e;
    }
    try {
      const wf = store.getWorkflow(id);
      if (wf.status === 'running' || product.latestResolution(id)?.status === 'confirmed') continue;
      const previous = new Set(
        audit
          .list(id)
          .filter((e) => e.type === 'reminder.sent')
          .map((e) => e.payload.key),
      );
      const remind = (key: string, recipient: string, text: string) => {
        if (previous.has(key)) return;
        db.exec('BEGIN IMMEDIATE');
        try {
          product.requesterUpdate(id, 'Reminder for ' + recipient + ': ' + text, actor);
          audit.append(id, 'reminder.sent', { key, recipient, actorId: actor.id });
          db.exec('COMMIT');
          sent++;
        } catch (e) {
          db.exec('ROLLBACK');
          throw e;
        }
      };
      for (const f of product.pendingFollowups(id))
        if (f.dueAt && Date.parse(f.dueAt) <= now)
          remind(
            'due/' + f.id,
            wf.requestedBy ?? 'requester',
            f.id + ' is overdue. Please respond or mark it complete. ' + f.text.slice(0, 240),
          );
      const late = (date: string) => now - Date.parse(date) >= 86400000;
      const approval = store.pendingApproval(id);
      if (approval && late(approval.createdAt))
        remind(
          'approval/' + approval.id,
          approval.requiredRole,
          'Please review patch ' + approval.patchId + ' and record a decision.',
        );
      for (const t of product.listTickets(id))
        if (t.status === 'blocked' && late(t.updatedAt))
          remind(
            'blocked/' + t.id + '/' + t.updatedAt,
            t.owner ?? 'product manager',
            'Please check ' + t.id + ' and its dependencies ' + t.blockedBy.join(', ') + '.',
          );
      const prd = product.prdVersions(id).at(-1);
      if (prd && late(prd.createdAt) && !product.prdReview(id)?.approvedBy)
        remind('prd/' + prd.version, 'product manager', 'PRD v' + prd.version + ' needs independent review.');
      if (wf.status === 'awaiting_user' && late(wf.updatedAt))
        for (const q of store.listQuestions(id).filter((q) => q.status === 'open'))
          remind('question/' + q.id, wf.requestedBy ?? 'requester', q.text.slice(0, 240));
    } finally {
      release();
    }
  }
  return sent;
}
