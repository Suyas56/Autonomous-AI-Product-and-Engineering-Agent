import { trusted } from './trusted.ts';
import { review } from './review.ts';
import { resolveSandboxPath } from './source.ts';
import { readdirSync, lstatSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { PatchEdit } from '../state/store.ts';
import { runTestSuite, type TestRunResult } from './test-runner.ts';
import { sha256 } from './registry.ts';

export function patchTarget(root:string, file:string) {
  if(file!=='src/aggregate.ts' && !Object.hasOwn(trusted,file))throw new Error('Target not included in registered suite');
  const target = resolveSandboxPath(root,file);
  if (!/^src\/[a-zA-Z0-9_-]+\.[jt]s$/.test(file) || !readdirSync(path.join(root,'src')).includes(path.basename(file)) ||
      lstatSync(path.join(root,'src')).isSymbolicLink() || lstatSync(path.join(root,file)).isSymbolicLink() ||
      !lstatSync(target).isFile() || lstatSync(target).nlink !== 1) throw new Error('Invalid patch path');
  return target;
}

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
  review?: ReturnType<typeof review>;
}

function copySandbox(sandboxRoot: string, dest: string): void {
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(path.dirname(dest), { recursive: true });
  cpSync(sandboxRoot, dest, {
    recursive: true,
    filter: (src) => {
      const base = path.basename(src);
      return !lstatSync(src).isSymbolicLink() && !base.startsWith('.env') && base !== 'node_modules' && base !== 'data' && base !== '.git';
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
  const targetAbs = patchTarget(input.sandboxRoot, input.targetFile);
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
    review: tests.ok ? review(workspace, input.targetFile, original, applied.content) : undefined,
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
  const targetAbs = patchTarget(input.sandboxRoot, input.targetFile);
  const current = readFileSync(targetAbs, 'utf8');
  const currentSha = sha256(current);
  if (input.resultSha256 && currentSha === input.resultSha256) {
    const tests = await runTestSuite(input.sandboxRoot, undefined, input.testEnv);
    return {status:tests.ok?'already_applied':'failed', tests};
  }
  if (currentSha !== input.baseSha256) return { status: 'stale', error: 'target file changed since the patch was validated' };

  const applied = applyEdits(current, input.edits);
  if (!applied.ok) return { status: 'stale', error: applied.error };
  if (sha256(applied.content) !== input.resultSha256) return {status:'stale',error:'Result digest mismatch'};
  writeFileSync(targetAbs, applied.content, 'utf8');
  let tests;
  try { tests = await runTestSuite(input.sandboxRoot, undefined, input.testEnv); }
  catch { writeFileSync(targetAbs,current); return {status:'failed',error:'Runner unavailable, restored original'}; }
  if (!tests.ok) {
    writeFileSync(targetAbs, current, 'utf8');
    return { status: 'failed', error: 'regression suite failed on the real sandbox; change reverted', tests };
  }
  return { status: 'applied', tests };
}
