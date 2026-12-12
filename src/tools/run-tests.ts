import { z } from 'zod';
import { runTestSuite } from './test-runner.ts';
import type { ToolDefinition } from './types.ts';

export const runTestsTool: ToolDefinition<unknown> = {
  name: 'run_tests',
  description: 'Run the application regression suite on the current sandbox source. Takes no arguments. Read-only.',
  inputHelp: '{}',
  inputSchema: z.object({}).strict(),
  async run(_input: unknown, ctx) {
    const result = await runTestSuite(ctx.config.sandboxRoot);
    return {
      summary: `tests: ${result.passed} passed, ${result.failed} failed${result.timedOut ? ' (timed out)' : ''}`,
      content: result.output,
      data: { passed: result.passed, failed: result.failed, exitCode: result.exitCode, ok: result.ok },
    };
  },
};
