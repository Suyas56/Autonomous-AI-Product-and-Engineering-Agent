import { z } from 'zod';
import { createHash } from 'node:crypto';
import { dbQueryTool } from './db-query.ts';
import { sourceReadTool, sourceSearchTool } from './source.ts';
import { runTestsTool } from './run-tests.ts';
import { createPolicySearchTool } from './policy-search.ts';
import type { OrgMemory } from '../memory/org-memory.ts';
import type { ToolDefinition, ToolOutput } from './types.ts';

const ToolOutputSchema = z.object({
  summary: z.string().min(1),
  content: z.string(),
  data: z.record(z.string(), z.unknown()).optional(),
});

export interface ToolRunRecord {
  tool: string;
  output: ToolOutput;
  contentSha256: string;
}

/**
 * Registry of tools the model can request. Anything not registered here is refused by
 * name, before any input is parsed. Adding a tool means adding one entry here.
 */
export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>();

  constructor(tools: ToolDefinition[]) {
    for (const t of tools) {
      if (this.tools.has(t.name)) throw new Error(`duplicate tool name: ${t.name}`);
      this.tools.set(t.name, t);
    }
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  get(name: string): ToolDefinition | undefined {
    return this.tools.get(name);
  }

  names(): string[] {
    return [...this.tools.keys()];
  }

  /** Describes the tool surface for the planning prompt. */
  describeForPrompt(): string {
    return [...this.tools.values()].map((t) => `- ${t.name}: ${t.description} Input: ${t.inputHelp}`).join('\n');
  }

  validateInput(name: string, input: unknown): { ok: true; value: unknown } | { ok: false; error: string } {
    const tool = this.tools.get(name);
    if (!tool) return { ok: false, error: `unknown tool "${name}"` };
    const parsed = tool.inputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: `invalid input for ${name}: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'input'} ${i.message}`).join('; ')}` };
    return { ok: true, value: parsed.data };
  }
}

/** Builds the registry with every read-only tool. Write capabilities are intentionally absent. */
export function createToolRegistry(memory: OrgMemory): ToolRegistry {
  return new ToolRegistry([dbQueryTool, sourceReadTool, sourceSearchTool, createPolicySearchTool(memory), runTestsTool] as ToolDefinition[]);
}

/** Validates a tool's raw output before it is allowed to become evidence. */
export function validateToolOutput(output: unknown): ToolOutput {
  const parsed = ToolOutputSchema.safeParse(output);
  if (!parsed.success) throw new Error(`tool returned malformed output: ${parsed.error.issues[0]?.message ?? 'unknown'}`);
  return parsed.data as ToolOutput;
}

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}
