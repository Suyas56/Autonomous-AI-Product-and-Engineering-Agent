import type { AppConfig } from '../config.ts';
import type { LLMMessage, LLMProvider } from '../llm/types.ts';
import type { AgentDecision } from '../schemas/decision.ts';
import type { WorkflowStore } from '../state/store.ts';
import type { ToolRegistry } from '../tools/registry.ts';
import { parseRawDecision, validateDecision } from './validate-decision.ts';
import { repairMessage } from './prompts.ts';

export type PlanResult = { ok: true; decision: AgentDecision; attempts: number } | { ok: false; errors: string[]; attempts: number };

export interface PlannerDeps {
  llm: LLMProvider;
  store: WorkflowStore;
  tools: ToolRegistry;
  config: AppConfig;
  systemPrompt: string;
  contextFor: (workflowId: string) => string;
}

/**
 * Asks the model for one decision. Each rejected output is recorded and sent back with the
 * reasons, up to maxRepairAttempts repairs. Provider failures end the step without repair.
 */
export async function planStep(workflowId: string, step: number, deps: PlannerDeps): Promise<PlanResult> {
  const { llm, store, tools, config } = deps;
  const messages: LLMMessage[] = [
    { role: 'system', content: deps.systemPrompt },
    { role: 'user', content: deps.contextFor(workflowId) },
  ];
  const maxAttempts = config.limits.maxRepairAttempts + 1;
  let errors: string[] = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let raw: string;
    try {
      raw = await llm.complete({ messages, jsonMode: true, temperature: config.llm.temperature });
    } catch (err) {
      const message = `LLM call failed: ${(err as Error).message}`;
      store.addDecision(workflowId, { step, attempt, accepted: false, rejectionReason: message, rawOutput: '', decisionJson: null });
      return { ok: false, errors: [message], attempts: attempt };
    }

    const parsed = parseRawDecision(raw);
    if (!parsed.ok) {
      errors = [parsed.error];
    } else {
      const checked = validateDecision(parsed.value, { workflowId, store, tools });
      if (checked.ok) {
        store.addDecision(workflowId, { step, attempt, accepted: true, rejectionReason: null, rawOutput: raw, decisionJson: JSON.stringify(checked.decision) });
        return { ok: true, decision: checked.decision, attempts: attempt };
      }
      errors = checked.errors;
    }

    store.addDecision(workflowId, { step, attempt, accepted: false, rejectionReason: errors.join('; '), rawOutput: raw, decisionJson: null });
    messages.push({ role: 'assistant', content: raw }, { role: 'user', content: repairMessage(errors) });
  }
  return { ok: false, errors, attempts: maxAttempts };
}
