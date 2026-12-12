import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { ToolDefinition } from './types.ts';

const READABLE_EXT = new Set(['.ts', '.js', '.json', '.md', '.sql', '.log', '.txt']);
const MAX_FILE_BYTES = 64 * 1024;
const SKIP_DIRS = new Set(['node_modules', 'data', '.git']);

/** Resolves a relative path inside the sandbox. Rejects absolute paths, traversal and symlink escapes. */
export function resolveSandboxPath(sandboxRoot: string, relPath: string): string {
  if (relPath.includes(':') || relPath.split(/[\\/]/).some(p=>p==='..'||p.startsWith('.')) || path.isAbsolute(relPath) || relPath.includes('\0')) throw new Error('absolute paths are not allowed');
  const normalized = path.posix.normalize(relPath.replaceAll('\\', '/'));
  if (normalized === '..' || normalized.startsWith('../')) throw new Error('path escapes the sandbox');
  const rootReal = realpathSync(sandboxRoot);
  const real = realpathSync(path.resolve(rootReal, normalized));
  if (real !== rootReal && !real.startsWith(rootReal + path.sep)) throw new Error('path escapes the sandbox');
  return real;
}

export const sourceReadTool: ToolDefinition<{ path: string }> = {
  name: 'source_read',
  description: 'Read one source file from the application sandbox (.ts, .js, .json, .md, .sql; max 64 KB).',
  inputHelp: '{ "path": "src/aggregate.ts" }',
  inputSchema: z.object({ path: z.string().min(1).max(300) }),
  async run({ path: rel }, ctx) {
    const abs = resolveSandboxPath(ctx.config.sandboxRoot, rel);
    if (!READABLE_EXT.has(path.extname(abs))) throw new Error(`file type not readable: ${path.extname(abs)}`);
    const st = statSync(abs);
    if (!st.isFile()) throw new Error('not a regular file');
    if (st.size > MAX_FILE_BYTES) throw new Error('file exceeds 64 KB read limit');
    const text = readFileSync(abs, 'utf8');
    const numbered = rel.startsWith('src/') ? text : text
      .split('\n')
      .map((line, i) => `${String(i + 1).padStart(4, ' ')} | ${line}`)
      .join('\n');
    return {
      summary: `${rel} (${text.split('\n').length} lines)`,
      content: `# ${rel}\n${numbered}`,
    };
  },
};

function walk(root: string, dir: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(root, path.join(dir, entry.name), out);
    } else if (entry.isFile() && READABLE_EXT.has(path.extname(entry.name))) {
      out.push(path.relative(root, path.join(dir, entry.name)).split(path.sep).join('/'));
    }
  }
}

export const sourceSearchTool: ToolDefinition<{ query: string }> = {
  name: 'source_search',
  description: 'Case-insensitive literal text search across readable sandbox source files. Returns up to 100 matching lines.',
  inputHelp: '{ "query": "collected" }',
  inputSchema: z.object({ query: z.string().min(2).max(120) }),
  async run({ query }, ctx) {
    const root = realpathSync(ctx.config.sandboxRoot);
    const files: string[] = [];
    walk(root, root, files);
    const needle = query.toLowerCase();
    const hits: string[] = [];
    for (const rel of files.sort()) {
      const lines = readFileSync(path.join(root, rel), 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (line.toLowerCase().includes(needle) && hits.length < 100) hits.push(`${rel}:${i + 1}: ${line.trim()}`);
      });
    }
    return {
      summary: `${hits.length} matching line(s) for "${query}"`,
      content: hits.length ? hits.join('\n') : `no matches for "${query}"`,
      data: { matches: hits.length },
    };
  },
};
