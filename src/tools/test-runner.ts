import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

export interface TestRunResult {
  ok: boolean;
  passed: number;
  failed: number;
  exitCode: number | null;
  timedOut: boolean;
  output: string;
}

/**
 * Runs the sandbox regression suite with a fixed command. Model output never reaches a shell.
 * The output is parsed and cross-checked against the exit code before it is trusted.
 */
function withoutTestContext(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const copy = { ...env };
  delete copy.NODE_TEST_CONTEXT;
  return copy;
}

/** Regression files the sandbox suite runs. Keep in sync with the sandbox's test/ directory. */
export const SUITE_FILES = ['test/aggregate.test.ts', 'test/db-regression.test.ts', 'test/injection.test.ts', 'test/dialer.test.ts'];

export function runTestSuite(cwd: string, timeoutMs = 120_000, extraEnv: Record<string, string> = {}): Promise<TestRunResult> {
  if (!existsSync(path.join(cwd, 'test'))) {
    return Promise.reject(new Error(`no test directory under ${cwd}`));
  }
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ['--test', '--test-reporter=tap', ...SUITE_FILES],
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        // When the engine runs under `node --test`, NODE_TEST_CONTEXT makes the child skip its files.
        env: { ...withoutTestContext(process.env), ...extraEnv },
      },
      (error, stdout, stderr) => {
        const output = `${stdout}${stderr}`;
        const passed = Number(/^# pass (\d+)/m.exec(output)?.[1] ?? NaN);
        const failed = Number(/^# fail (\d+)/m.exec(output)?.[1] ?? NaN);
        const exitCode = error && typeof error.code === 'number' ? error.code : error ? null : 0;
        const timedOut = Boolean(error && (error as NodeJS.ErrnoException & { killed?: boolean }).killed);
        const parsed = Number.isFinite(passed) && Number.isFinite(failed) && /^# tests [1-9]/m.test(output);
        // Result validation: unparsable output or a disagreement with the exit code is never a pass.
        const consistent = parsed && (exitCode === 0) === (failed === 0);
        resolve({
          ok: consistent && failed === 0 && passed > 0 && !timedOut,
          passed: parsed ? passed : 0,
          failed: parsed ? failed : 0,
          exitCode,
          timedOut,
          output: output.length > 6000 ? `...${output.slice(-6000)}` : output,
        });
      },
    );
  });
}
