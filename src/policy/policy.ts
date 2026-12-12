/**
 * Deterministic permission and approval policy. The LLM proposes; these functions decide.
 * Nothing in this module calls a model.
 */
export interface Verdict {
  allowed: boolean;
  reason: string;
}

const ALLOWED_PATCH_PREFIX = 'src/';
const ALLOWED_PATCH_EXT = new Set(['.ts', '.js']);
const MAX_EDIT_CHARS = 20_000;

/** Every applied patch needs a human approval. There is no auto-apply mode in the engine. */
export const PATCH_REQUIRES_APPROVAL = true as const;

export function authorizeToolCall(input: { tool: string; exposedTools: string[]; callsSoFar: number; maxCalls: number }): Verdict {
  if (!input.exposedTools.includes(input.tool)) return { allowed: false, reason: `tool "${input.tool}" is not permitted for the agent` };
  if (input.callsSoFar >= input.maxCalls) return { allowed: false, reason: `call budget for "${input.tool}" exhausted (${input.maxCalls})` };
  return { allowed: true, reason: 'permitted' };
}

export function authorizePatch(input: {
  targetFile: string;
  edits: { search: string; replace: string }[];
  openConflicts: number;
  patchAttempts: number;
  maxPatchAttempts: number;
  hypothesisSupported: boolean;
}): Verdict {
  const file = input.targetFile.replaceAll('\\', '/');
  if (file.includes('..') || file.startsWith('/')) return { allowed: false, reason: 'patch target must be a relative path without traversal' };
  if (!file.startsWith(ALLOWED_PATCH_PREFIX)) return { allowed: false, reason: `patches may only modify files under ${ALLOWED_PATCH_PREFIX}` };
  if (file.startsWith(`${ALLOWED_PATCH_PREFIX}test/`) || /\.test\.[jt]s$/.test(file)) return { allowed: false, reason: 'test files may not be modified' };
  if (!ALLOWED_PATCH_EXT.has(file.slice(file.lastIndexOf('.')))) return { allowed: false, reason: 'patch target must be a .ts or .js file' };
  const size = input.edits.reduce((n, e) => n + e.search.length + e.replace.length, 0);
  if (!/^src\/[a-zA-Z0-9_-]+\.[jt]s$/.test(input.targetFile)) return {allowed:false, reason:"noncanonical path"};
  if (size >= MAX_EDIT_CHARS) return { allowed: false, reason: 'patch exceeds the edit size limit' };
  if (input.openConflicts > 0) return { allowed: false, reason: 'stakeholder conflicts are open; resolve them before proposing a change' };
  if (input.patchAttempts >= input.maxPatchAttempts) return { allowed: false, reason: `patch attempt budget exhausted (${input.maxPatchAttempts})` };
  if (!input.hypothesisSupported) return { allowed: false, reason: 'the hypothesis behind this patch is not marked supported' };
  return { allowed: true, reason: 'patch within policy; requires approval before it is applied' };
}

export function authorizeFinish(input: { openConflicts: number; openQuestions: number; pendingApproval: boolean }): Verdict {
  if (input.openQuestions) return {allowed:false, reason:'questions remain open'};
  if (input.pendingApproval) return { allowed: false, reason: 'a patch is awaiting approval' };
  if (input.openConflicts > 0) return { allowed: false, reason: 'stakeholder conflicts are still open' };
  return { allowed: true, reason: 'finish permitted' };
}
