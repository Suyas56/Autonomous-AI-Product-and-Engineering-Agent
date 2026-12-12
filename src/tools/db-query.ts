import path from 'node:path';
import { existsSync } from 'node:fs';
import { z } from 'zod';
import { DatabaseSync } from 'node:sqlite';
import type { ToolDefinition } from './types.ts';

export const MAX_ROWS = 200;

const FORBIDDEN = /\b(insert|update|delete|drop|alter|create|attach|detach|pragma|replace|vacuum|reindex|truncate|grant|begin|commit|rollback|savepoint|load_extension)\b/i;

/** Deterministic guard. The model's SQL is never executed unless this passes. */
export function assertReadOnlySql(sql: string): string {
  const trimmed = sql.trim().replace(/;\s*$/, '');
  if (!trimmed) throw new Error('empty query');
  if (trimmed.includes(';')) throw new Error('multi-statement queries are refused');
  if (!/^(select|with)\b/i.test(trimmed)) throw new Error('only SELECT statements are allowed');
  const forbidden = trimmed.match(FORBIDDEN);
  if (forbidden) throw new Error(`keyword not allowed in read-only queries: ${forbidden[0]}`);
  return trimmed;
}

export const dbQueryTool: ToolDefinition<{ sql: string }> = {
  name: 'db_query',
  description: 'Run one read-only SQL SELECT against the collections database (table: transactions). Results are capped at 200 rows.',
  inputHelp: '{ "sql": "SELECT ..." }',
  inputSchema: z.object({ sql: z.string().min(6).max(2000) }),
  async run({ sql }, ctx) {
    const safeSql = assertReadOnlySql(sql);
    const file = path.join(ctx.config.sandboxRoot, 'data', 'collections.db');
    if (!existsSync(file)) throw new Error('collections database not found; run the seed script first');
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      if (/\b(recursive|randomblob|zeroblob|printf|format|group_concat|json_group_array|json_group_object)\b/i.test(safeSql) || (safeSql.match(/\btransactions\b/gi)?.length??0)>2)
        throw new Error('Query exceeds investigation budget');
      const all = db.prepare('SELECT * FROM (' + safeSql + '\n) LIMIT 201').all() as Record<string, unknown>[];
      const rows = all.slice(0, MAX_ROWS);
      const truncated = all.length > MAX_ROWS;
      return {
        summary: `${all.length} row(s)${truncated ? `, showing first ${MAX_ROWS}` : ''}`,
        content: JSON.stringify({ sql: safeSql, rowCount: all.length, truncated, rows }, null, 2),
        data: { rowCount: all.length },
      };
    } finally {
      db.close();
    }
  },
};
