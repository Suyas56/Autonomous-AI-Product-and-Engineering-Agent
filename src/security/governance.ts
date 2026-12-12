import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { Role } from './actors.ts';

export const DOMAINS = ['finance_metric', 'compliance_policy', 'engineering', 'restricted_config', 'unowned'] as const;
export type Domain = (typeof DOMAINS)[number];

const RuleSchema = z.object({
  path: z.string().min(1),
  domain: z.enum(DOMAINS),
  requiredRole: z.enum(['requester', 'product_manager', 'engineer', 'finance_ops', 'compliance', 'administrator']),
  reason: z.string().default(''),
});
const GovernanceSchema = z.object({ rules: z.array(RuleSchema) });

export type OwnershipRule = z.infer<typeof RuleSchema>;

/** Loads the ownership rules from the sandbox. A missing file falls back to engineering review. */
export function loadGovernance(sandboxRoot: string): OwnershipRule[] {
  try {
    const parsed = GovernanceSchema.parse(JSON.parse(readFileSync(path.join(sandboxRoot, 'governance.json'), 'utf8')));
    return parsed.rules;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [{ path: 'src/', domain: 'engineering', requiredRole: 'engineer', reason: 'default' }];
    throw err;
  }
}

/** The most specific (longest prefix) rule decides the domain and the approving role. */
export function ownershipFor(targetFile: string, rules: OwnershipRule[]): { domain: Domain; requiredRole: Role; reason: string } {
  const file = targetFile.replaceAll('\\', '/');
  const match = rules.filter((r) => file.startsWith(r.path)).sort((a, b) => b.path.length - a.path.length)[0];
  if (!match) return { domain: 'unowned', requiredRole: 'engineer', reason: 'no ownership rule matched; engineering review by default' };
  return { domain: match.domain, requiredRole: match.requiredRole, reason: match.reason };
}
