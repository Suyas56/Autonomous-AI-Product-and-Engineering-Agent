import { AgentDecisionSchema, type AgentDecision } from '../schemas/decision.ts';
import type { WorkflowStore } from '../state/store.ts';
import type { ToolRegistry } from '../tools/registry.ts';

export type ValidationResult = { ok: true; decision: AgentDecision } | { ok: false; errors: string[] };

export interface ValidationContext {
  workflowId: string;
  store: WorkflowStore;
  tools: ToolRegistry;
}

/** Strips an optional markdown code fence and parses JSON. Returns the parse error instead of throwing. */
export function parseRawDecision(raw: string): { ok: true; value: unknown } | { ok: false; error: string } {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(trimmed);
  try {
    return { ok: true, value: JSON.parse(fenced ? fenced[1]! : trimmed) as unknown };
  } catch (err) {
    return { ok: false, error: `output is not valid JSON: ${(err as Error).message}` };
  }
}

/**
 * Structural and semantic validation of one model decision against the current workflow state.
 * Every reference (evidence, hypothesis, conflict, tool) must resolve. Policy decisions
 * (approval, budgets, finish gates) are enforced separately by the executor in policy/.
 */
export function validateDecision(raw: unknown, ctx: ValidationContext): ValidationResult {
  const parsed = AgentDecisionSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((i) => `${i.path.join('.') || 'decision'}: ${i.message}`) };
  }
  const d = parsed.data;
  const { workflowId, store } = ctx;
  const errors: string[] = [];

  const evidence = store.evidenceIdsPresent(workflowId);
  const checkEvidence = (ids: string[], where: string): void => {
    for (const id of ids) if (!evidence.has(id)) errors.push(`${where}: unknown evidence id ${id}`);
  };
  if (d.classification) {
    checkEvidence(d.classification.evidenceIds,'classification');
    const previous = store.listClassifications(workflowId).at(-1);
    if (previous?.kind && d.classification.kind !== previous.kind && !d.classification.evidenceIds.length)
      errors.push('Classification revision requires evidence');
  }
  checkEvidence(d.evidenceIds, 'evidenceIds');

  const humanHasReplied = store.hasUserMessageAfter(workflowId, 0);

  if(d.conflict && d.action.type!=='ask_user')errors.push('A conflict must include a clarification question');
  const factKeys = new Set<string>();
  d.facts.forEach((f, i) => {
    const where = `facts[${i}] (${f.key})`;
    checkEvidence(f.evidenceIds, where);
    if (factKeys.has(f.key)) errors.push(`${where}: key appears more than once in one decision`);
    factKeys.add(f.key);
    if (f.source === 'evidence' && f.evidenceIds.length === 0) errors.push(`${where}: source "evidence" needs at least one evidenceId`);
    if (f.source === 'user' && !humanHasReplied) errors.push(`${where}: source "user" but no human reply exists in this workflow`);
  });

  const existing = new Map(store.listHypotheses(workflowId).map((h) => [h.id, h]));
  const effectiveStatus = new Map<string, string>([...existing].map(([id, h]) => [id, h.status]));
  d.hypotheses.forEach((h, i) => {
    const where = `hypotheses[${i}]`;
    checkEvidence(h.evidenceIds, where);
    if (h.id !== null) {
      if (!existing.has(h.id)) errors.push(`${where}: unknown hypothesis id ${h.id}; use null to create a new one`);
      effectiveStatus.set(h.id, h.status);
    }
    if (h.status === 'supported' && h.evidenceIds.length === 0) errors.push(`${where}: a supported hypothesis needs evidenceIds`);
  });

  const openConflicts = new Map(store.listConflicts(workflowId, true).map((c) => [c.id, c]));
  for (const cid of d.resolveConflicts) {
    const conflict = openConflicts.get(cid);
    if (!conflict) errors.push(`resolveConflicts: ${cid} is not an open conflict`);
    else if (!store.hasUserMessageAfter(workflowId, conflict.openedAfterSeq)) {
      errors.push(`resolveConflicts: ${cid} cannot be settled until a human replies after it was opened`);
    }
  }

  const action = d.action;
  switch (action.type) {
    case 'ask_user': {
      const openFingerprints = new Set(store.listQuestions(workflowId).filter((q) => q.status === 'open').map((q) => q.fingerprint));
      action.questions.forEach((q, i) => {
        if (openFingerprints.has(q.field)) errors.push(`action.questions[${i}]: "${q.field}" is already waiting for an answer`);
      });
      break;
    }
    case 'call_tool': {
      const check = ctx.tools.validateInput(action.tool, action.input);
      if (!check.ok) errors.push(`action: ${check.error}`);
      break;
    }
    case 'propose_patch': {
      if (effectiveStatus.get(action.hypothesisId) !== 'supported') {
        errors.push(`action: hypothesis ${action.hypothesisId} must be "supported" (with evidence) before a patch can target it`);
      }
      break;
    }
    default:
      break;
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, decision: d };
}
