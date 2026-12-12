import { z } from 'zod';
import type { OrgMemory } from '../memory/org-memory.ts';
import type { ToolDefinition } from './types.ts';

/** Factory: the tool needs the org memory index, which is owned by the engine. */
export function createPolicySearchTool(memory: OrgMemory): ToolDefinition<{ query: string }> {
  return {
    name: 'policy_search',
    description: 'Search organisational policy documents (metric definitions, change rules, data access rules). Returns the best-matching excerpts with document ids.',
    inputHelp: '{ "query": "how is collected cash defined" }',
    inputSchema: z.object({ query: z.string().min(3).max(300) }),
    async run({ query }) {
      const hits = memory.search(query, 3);
      if (hits.length === 0) return { summary: 'no matching policy', content: `no policy matched "${query}"`, data: { docIds: [] } };
      const content = hits.map((h) => `[policy:${h.id}] ${h.title} (score ${h.score})\n${h.excerpt}`).join('\n\n');
      return {
        summary: `${hits.length} policy excerpt(s): ${hits.map((h) => h.id).join(', ')}`,
        content,
        data: { docIds: hits.map((h) => h.id) },
      };
    },
  };
}
