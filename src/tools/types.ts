import type { z } from 'zod';
import type { AppConfig } from '../config.ts';
import type { WorkflowStore } from '../state/store.ts';

export interface ToolOutput {
  /** One line shown to the model and in the transcript. */
  summary: string;
  /** Full result stored as evidence. */
  content: string;
  data?: Record<string, unknown>;
}

export interface ToolContext {
  workflowId: string;
  config: AppConfig;
  store: WorkflowStore;
}

/**
 * A tool the model may request. Input is validated against inputSchema before run().
 * Output is validated by the registry before it becomes evidence.
 */
export interface ToolDefinition<I = unknown> {
  readonly name: string;
  readonly description: string;
  /** Human-readable input contract, included in the prompt. */
  readonly inputHelp: string;
  readonly inputSchema: z.ZodType<I>;
  run(input: I, ctx: ToolContext): Promise<ToolOutput>;
}
