import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { PatchEdit } from '../state/store.ts';
import { runTestSuite, type TestRunResult } from './test-runner.ts';
import { sha256 } from './registry.ts';

export type EditResult = { ok: true; content: string } | { ok: false; error: string };

/**
 * Applies exact-match edits. Each search string must occur exactly once, so an edit can
 * never land in an unintended place. Edits apply in order to the evolving content.
 */
export function applyEdits(original: string, edits: PatchEdit[]): EditResult {
  let content = original;
  for (const [i, edit] of edits.entries()) {
    const first = content.indexOf(edit.search);
    if (first === -1) return { ok: false, error: `edit ${i + 1}: search text not found` };
    if (content.indexOf(edit.search, first + 1) !== -1) return { ok: false, error: `edit ${i + 1}: search text is ambiguous (matches more than once)` };
    content = content.slice(0, first) + edit.replace + content.slice(first + edit.search.length);
  }
  if (content === original) return { ok: false, error: 'edits produce no change' };
  return { ok: true, content };
}

export interface ShadowValidation {
  ok: boolean;
  error?: string;
  baseSha256: string;
  resultSha256?: string;
  tests?: TestRunResult;
  workspace?: string;
}

function copySandbox(sandboxRoot: string, dest: string): void {
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(path.dirname(dest), { recursive: true });
  cpSync(sandboxRoot, dest, {
    recursive: true,
    filter: (src) => {
      const base = path.basename(src);
      return base !== 'node_modules' && base !== 'data' && base !== '.git';
    },
  });
}

/**
 * Validates a patch in an isolated copy of the sandbox. The real working tree is untouched.
 * The regression suite is the judge; a failing suite means the patch is rejected.
 */
export async function validatePatchInShadow(input: {
  sandboxRoot: string;
  workspaceRoot: string;
  workflowId: string;
  patchId: string;
  targetFile: string;
  edits: PatchEdit[];
  testEnv?: Record<string, string>;
}): Promise<ShadowValidation> {
  const targetAbs = path.join(input.sandboxRoot, input.targetFile);
  if (!existsSync(targetAbs)) return { ok: false, error: `target file not found: ${input.targetFile}`, baseSha256: '' };
  const original = readFileSync(targetAbs, 'utf8');
  const baseSha256 = sha256(original);
  const applied = applyEdits(original, input.edits);
  if (!applied.ok) return { ok: false, error: applied.error, baseSha256 };

  const workspace = path.join(input.workspaceRoot, input.workflowId, input.patchId);
  copySandbox(input.sandboxRoot, workspace);
  writeFileSync(path.join(workspace, input.targetFile), applied.content, 'utf8');
  const tests = await runTestSuite(workspace, undefined, input.testEnv);
  return {
    ok: tests.ok,
    error: tests.ok ? undefined : `regression suite failed (${tests.failed} failing)`,
    baseSha256,
    resultSha256: sha256(applied.content),
    tests,
    workspace,
  };
}

/**
 * Applies an approved patch to the real sandbox. Guards: the file must still match the hash
 * the patch was validated against, and the suite must pass after writing. On failure the
 * original content is restored. Re-applying an already-applied patch is a no-op.
 */
export async function applyApprovedPatch(input: {
  sandboxRoot: string;
  targetFile: string;
  edits: PatchEdit[];
  baseSha256: string;
  resultSha256: string | null;
  testEnv?: Record<string, string>;
}): Promise<{ status: 'applied' | 'already_applied' | 'stale' | 'failed'; error?: string; tests?: TestRunResult }> {
  const targetAbs = path.join(input.sandboxRoot, input.targetFile);
  const current = readFileSync(targetAbs, 'utf8');
  const currentSha = sha256(current);
  if (input.resultSha256 && currentSha === input.resultSha256) return { status: 'already_applied' };
  if (currentSha !== input.baseSha256) return { status: 'stale', error: 'target file changed since the patch was validated' };

  const applied = applyEdits(current, input.edits);
  if (!applied.ok) return { status: 'stale', error: applied.error };
  writeFileSync(targetAbs, applied.content, 'utf8');
  const tests = await runTestSuite(input.sandboxRoot, undefined, input.testEnv);
  if (!tests.ok) {
    writeFileSync(targetAbs, current, 'utf8');
    return { status: 'failed', error: 'regression suite failed on the real sandbox; change reverted', tests };
  }
  return { status: 'applied', tests };
}
