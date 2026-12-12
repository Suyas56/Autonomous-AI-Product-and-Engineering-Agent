import { execFile } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import { trusted } from './trusted.ts';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export interface TestRunResult {
  ok: boolean;
  passed: number;
  failed: number;
  exitCode: number | null;
  timedOut: boolean;
  output: string;
}

function stage(root: string, dir: string, docker: boolean) {
  for (const [file, digest] of Object.entries(trusted)) {
    const bytes = readFileSync(path.join(root, file));
    if ((!docker || !file.startsWith('src/')) && createHash('sha256').update(bytes).digest('hex') !== digest)
      throw new Error('Unreviewed host fixture: ' + file);
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), bytes);
  }
  const source = readFileSync(path.join(root, 'src/aggregate.ts'));
  writeFileSync(path.join(dir, docker ? 'src/aggregate.ts' : 'guest.txt'), source);
  if (!docker)
    writeFileSync(
      path.join(dir, 'src/aggregate.ts'),
      readFileSync(path.join(import.meta.dirname, 'aggregate-bridge.ts')),
    );
}
/** Regression files the sandbox suite runs. Keep in sync with the sandbox's test/ directory. */
export const SUITE_FILES = [
  'test/aggregate.test.ts',
  'test/db-regression.test.ts',
  'test/injection.test.ts',
  'test/dialer.test.ts',
];

export function runTestSuite(cwd: string, timeoutMs = 30_000, extraEnv: Record<string, string> = {}) {
  return runRegistered(cwd, timeoutMs, extraEnv);
}

// Supply only the rows read by the service. This fixed probe shares the regression isolation boundary.
export async function measureDashboard(cwd: string, rows: unknown[]) {
  const run = await runRegistered(cwd, 15000, {}, rows);
  const line = /^# OBSERVATION (\{.*\})$/m.exec(run.output)?.[1];
  if (!run.ok || !line) throw new Error('Dashboard measurement failed in isolation');
  return JSON.parse(line) as unknown;
}

function runRegistered(
  cwd: string,
  timeoutMs = 120_000,
  extraEnv: Record<string, string>,
  observation?: unknown[],
): Promise<TestRunResult> {
  if (!existsSync(path.join(cwd, 'test'))) {
    return Promise.reject(new Error(`no test directory under ${cwd}`));
  }

  const docker = process.env.RESOLVEOS_RUNNER === 'docker';
  const dir = mkdtempSync(path.resolve(import.meta.dirname, '../../.suite-'));
  const name = 'resolve-' + randomUUID();
  const inject = extraEnv.COLLECTION_INJECT_FAILURE === '1';
  const env = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    TEMP: dir,
    TMP: dir,
    TMPDIR: dir,
    COLLECTION_INJECT_FAILURE: inject ? '1' : '0',
  };
  try {
    if (!docker && process.env.RESOLVEOS_RUNNER && process.env.RESOLVEOS_RUNNER !== 'wasm')
      throw new Error('Unknown runner');
    stage(cwd, dir, docker);
    if (observation) {
      writeFileSync(path.join(dir, 'rows.json'), JSON.stringify(observation));
      writeFileSync(
        path.join(dir, 'test/observe.test.ts'),
        `
        import { test } from 'node:test';
        import { readFileSync } from 'node:fs';
        import { summarizeCollections } from '../src/aggregate.ts';
        test('measure the visible ledger',()=>{
          const result=summarizeCollections(JSON.parse(readFileSync('rows.json','utf8')));
          console.log('OBSERVATION '+JSON.stringify(result));
        });`,
      );
    }
    if (docker && process.platform !== 'win32') chmodSync(dir, 0o755);
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    return Promise.resolve({
      ok: false,
      passed: 0,
      failed: 0,
      exitCode: null,
      timedOut: false,
      output: 'Isolation refused: ' + (e as Error).message,
    });
  }
  const suite = ['--test', '--test-reporter=tap', ...(observation ? ['test/observe.test.ts'] : SUITE_FILES)];
  const args = docker
    ? [
        'run',
        '--pull=never',
        '--rm',
        '--name',
        name,
        '--network=none',
        '--read-only',
        '--user=65534:65534',
        '--cap-drop=ALL',
        '--security-opt=no-new-privileges',
        '--cpus=1',
        '--memory=256m',
        '--pids-limit=64',
        '--tmpfs=/tmp:rw,noexec,nosuid,size=32m',
        '--mount',
        'type=bind,source=' + dir + ',target=/app,readonly',
        '-w',
        '/app',
        '-e',
        'COLLECTION_INJECT_FAILURE',
        'node:22.18.0-bookworm-slim',
        'node',
        ...suite,
      ]
    : suite;
  return new Promise<TestRunResult>((resolve) => {
    execFile(
      docker ? 'docker' : process.execPath,
      args,
      {
        cwd: dir,
        timeout: Math.min(timeoutMs, 30000),
        maxBuffer: 1024 * 1024,
        env,
        windowsHide: true,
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
          ok: consistent && failed === 0 && passed === (observation ? 1 : 8) && !timedOut,
          passed: parsed ? passed : 0,
          failed: parsed ? failed : 0,
          exitCode,
          timedOut,
          output: output.length > 6000 ? `...${output.slice(-6000)}` : output,
        });
      },
    );
  }).finally(async () => {
    if (docker)
      await new Promise<void>((done) =>
        execFile('docker', ['rm', '-f', name], { env, timeout: 5000, windowsHide: true }, () => done()),
      );
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
}
