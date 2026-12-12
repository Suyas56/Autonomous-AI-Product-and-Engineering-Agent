import { z } from 'zod';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import { runTestSuite, SUITE_FILES } from './test-runner.ts';
import type { ToolDefinition } from './types.ts';

export const runTestsTool: ToolDefinition<unknown> = {
  name: 'run_tests',
  description: 'Run the application regression suite on the current sandbox source. Takes no arguments. Read-only.',
  inputHelp: '{}',
  inputSchema: z.object({}).strict(),
  async run(_input: unknown, ctx) {
    const result = await runTestSuite(ctx.config.sandboxRoot);
    const failedFiles = SUITE_FILES.filter(f=>result.output.replaceAll('\\','/').includes(path.basename(f)+':'));
    const fixtures = failedFiles.map(f=>f+'\n'+readFileSync(path.join(ctx.config.sandboxRoot,f),'utf8').slice(0,1800));
    const failures = result.output.split('\n').filter(l=>/^(not ok| +expected:| +actual:)/.test(l));
    return {
      summary: `tests: ${result.passed} passed, ${result.failed} failed${result.timedOut ? ' (timed out)' : ''}`,
      content:[...failures,...fixtures,result.output].join('\n'),
      data: { passed: result.passed, failed: result.failed, exitCode: result.exitCode, ok: result.ok },
    };
  },
};
