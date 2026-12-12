import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

export interface PolicyHit {
  id: string;
  title: string;
  excerpt: string;
  score: number;
}

const STOPWORDS = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'is', 'for', 'on', 'be', 'by', 'with', 'what', 'how', 'does', 'it', 'that', 'this', 'as', 'at']);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, ' ')
    .split(' ')
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

/**
 * Organisational memory: policy documents indexed in SQLite and ranked with a small
 * TF-IDF-style score. Swap for embeddings by replacing search() behind the same signature.
 */
export class OrgMemory {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  /** Loads every markdown file in dir. Replaces the previous index so the content is reproducible. */
  index(dirs: string | string[]): number {
    const list = Array.isArray(dirs) ? dirs : [dirs];
    this.db.exec('DELETE FROM org_memory');
    const insert = this.db.prepare('INSERT OR REPLACE INTO org_memory (id, title, body, source) VALUES (?, ?, ?, ?)');
    let count = 0;
    for (const dir of list) {
      if (!existsSync(dir)) continue;
      for (const file of readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
        const body = readFileSync(path.join(dir, file), 'utf8');
        const title = body.split('\n').find((l) => l.startsWith('# '))?.slice(2).trim() ?? file;
        insert.run(path.basename(file, '.md'), title, body, path.join(dir, file));
        count++;
      }
    }
    return count;
  }

  search(query: string, k = 3): PolicyHit[] {
    const docs = this.db.prepare('SELECT id, title, body FROM org_memory').all() as { id: string; title: string; body: string }[];
    const queryTerms = [...new Set(tokenize(query))];
    if (queryTerms.length === 0 || docs.length === 0) return [];
    const docTokens = docs.map((d) => tokenize(d.body));
    const df = new Map<string, number>();
    for (const toks of docTokens) for (const t of new Set(toks)) df.set(t, (df.get(t) ?? 0) + 1);

    const scored: PolicyHit[] = docs.map((d, i) => {
      const toks = docTokens[i]!;
      const tf = new Map<string, number>();
      for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);
      let score = 0;
      for (const q of queryTerms) {
        const f = tf.get(q) ?? 0;
        if (!f) continue;
        const idf = Math.log(1 + docs.length / (df.get(q) ?? 1));
        score += (f / Math.sqrt(toks.length + 1)) * idf;
      }
      return { id: d.id, title: d.title, excerpt: excerptFor(d.body, queryTerms), score: Number(score.toFixed(4)) };
    });
    return scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score).slice(0, k);
  }
}

function excerptFor(body: string, terms: string[]): string {
  if(body.length<=1400)return body;
  const paragraphs = body.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const best = paragraphs
    .map((p) => ({ p, n: tokenize(p).filter((t) => terms.includes(t)).length }))
    .sort((a, b) => b.n - a.n)[0];
  const text = best?.p ?? body.slice(0, 400);
  return text.length > 700 ? `${text.slice(0, 700)}...` : text;
}
