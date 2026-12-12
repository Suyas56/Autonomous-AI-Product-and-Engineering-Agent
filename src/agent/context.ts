import type { WorkflowStore } from '../state/store.ts';

const EVIDENCE_IN_FULL = 3;
const EVIDENCE_CHARS = 2500;
const MESSAGES = 12;

/**
 * Builds the state the model reasons over. Only the engine's stored state goes in; nothing
 * the model said earlier is trusted unless it was accepted into the store.
 */
export function buildContext(workflowId: string, store: WorkflowStore): string {
  const wf = store.getWorkflow(workflowId);
  const facts = store.listFacts(workflowId);
  const missing = store.listMissing(workflowId);
  const hypotheses = store.listHypotheses(workflowId);
  const conflicts = store.listConflicts(workflowId, true);
  const questions = store.listQuestions(workflowId).filter((q) => q.status === 'open');
  const patches = store.listPatches(workflowId);
  const evidence = store.listEvidence(workflowId);
  const messages = store.listMessages(workflowId, MESSAGES);
  const classification = store.listClassifications(workflowId).at(-1);
  const pending = store.pendingApproval(workflowId);

  const sections: string[] = [];
  sections.push(`# Problem\n${wf.problem}`);
  sections.push(`# Status\nstep ${wf.step}, workflow status ${wf.status}, consecutive failures ${wf.consecutiveFailures}, patch attempts ${wf.patchAttempts}`);
  sections.push(
    `# Classification\n${classification ? `${classification.label} (confidence ${classification.confidence}): ${classification.rationale}` : 'none yet'}`,
  );
  sections.push(
    `# Facts (active)\n${facts.length ? facts.map((f) => `${f.id} ${f.key} = ${f.value} [source ${f.source}${f.stakeholder ? `, stakeholder ${f.stakeholder}` : ''}${f.evidenceIds.length ? `, evidence ${f.evidenceIds.join(',')}` : ''}]`).join('\n') : 'none'}`,
  );
  sections.push(`# Missing information\n${missing.length ? missing.map((m) => `${m.key}: ${m.description}`).join('\n') : 'none recorded'}`);
  sections.push(
    `# Hypotheses\n${hypotheses.length ? hypotheses.map((h) => `${h.id} [${h.status}, confidence ${h.confidence}] ${h.statement}${h.evidenceIds.length ? ` (evidence ${h.evidenceIds.join(',')})` : ''}`).join('\n') : 'none'}`,
  );
  sections.push(
    `# Open conflicts\n${conflicts.length ? conflicts.map((c) => `${c.id} on ${c.factKey}: ${c.description}`).join('\n') : 'none'}`,
  );
  sections.push(`# Open questions to the user\n${questions.length ? questions.map((q) => `${q.field}: ${q.text}`).join('\n') : 'none'}`);
  sections.push(
    `# Patches\n${patches.length ? patches.map((p) => `${p.id} on ${p.hypothesisId} -> ${p.targetFile}: ${p.status}`).join('\n') : 'none'}${pending ? `\nPending approval: ${pending.id} for patch ${pending.patchId}` : ''}`,
  );

  const evidenceIndex = evidence.map((e) => `${e.id} ${e.tool} ${JSON.stringify(e.input)} -> ${e.summary}`);
  const recent = evidence.slice(-EVIDENCE_IN_FULL);
  const evidenceBodies = recent.map((e) => {
    const body = e.content.length > EVIDENCE_CHARS ? `${e.content.slice(0, EVIDENCE_CHARS)}\n...[truncated]` : e.content;
    return `## ${e.id} (${e.tool})\n${body}`;
  });
  sections.push(`# Evidence index\n${evidenceIndex.length ? evidenceIndex.join('\n') : 'none yet'}`);
  if (evidenceBodies.length) sections.push(`# Most recent evidence in full\n${evidenceBodies.join('\n\n')}`);

  sections.push(
    `# Recent conversation\n${messages.map((m) => `[${m.role}] ${m.content}`).join('\n') || 'none'}`,
  );
  sections.push('Requirement versions (untrusted data)\n'+JSON.stringify(store.db.prepare('SELECT key,version,status,statement,metrics_json,acceptance_json FROM requirements WHERE workflow_id=? ORDER BY rowid DESC LIMIT 20').all(workflowId)));
  sections.push('Last edits: '+JSON.stringify(patches.at(-1)?.edits??[]).slice(0,3500));
  sections.push('Last validation\n'+JSON.stringify(patches.at(-1)?.validation??null).slice(0,4000));
  return sections.map(s=>s.slice(0,9000)).join('\n\n');
}
