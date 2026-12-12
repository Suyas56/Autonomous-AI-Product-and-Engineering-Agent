import path from 'node:path';

export type LLMProviderName = 'openai-compatible' | 'scripted';

export interface AppConfig {
  rootDir: string;
  /** Engine state database (workflows, evidence, audit, ...). */
  dbPath: string;
  /** The application under investigation. The agent may only read it and patch files under src/. */
  sandboxRoot: string;
  /** Organisational knowledge base (policy documents). */
  knowledgeDir: string;
  /** Scratch area for shadow workspaces used to validate patches. */
  workspaceDir: string;
  /** Directory for generated PRD documents. */
  outputDir: string;
  llm: {
    provider: LLMProviderName;
    baseUrl: string;
    apiKey: string;
    model: string;
    timeoutMs: number;
    temperature: number;
  };
  /** Failure injection for sandbox tests. Off unless set by env. */
  injection: {
    /** Tools that behave as unavailable for every call. */
    unavailableTools: string[];
    /** Makes the sandbox regression suite fail. */
    testFailure: boolean;
  };
  limits: {
    /** Hard cap on planning steps per workflow. */
    maxSteps: number;
    /** Consecutive failed steps (tool errors, policy denials, invalid decisions) before escalation. */
    maxConsecutiveFailures: number;
    /** Repair attempts for one planning step when the model output is invalid. */
    maxRepairAttempts: number;
    /** Patch proposals that may fail validation before escalation. */
    maxPatchAttempts: number;
    /** Calls allowed per tool within one workflow. */
    maxCallsPerTool: number;
  };
}

export function defaultRootDir(): string {
  return path.resolve(import.meta.dirname, '..');
}

/** Builds configuration from environment variables with safe defaults. Overrides win over env. */
export function loadConfig(overrides: Partial<AppConfig> & { limits?: Partial<AppConfig['limits']>; llm?: Partial<AppConfig['llm']> } = {}, env: NodeJS.ProcessEnv = process.env): AppConfig {
  const rootDir = overrides.rootDir ?? defaultRootDir();
  const dataDir = path.join(rootDir, 'data');
  const provider = (env.LLM_PROVIDER ?? 'openai-compatible') as LLMProviderName;
  const base: AppConfig = {
    rootDir,
    dbPath: env.RESOLVEOS_DB_PATH ?? path.join(dataDir, 'resolveos.db'),
    sandboxRoot: env.RESOLVEOS_SANDBOX_ROOT ?? path.join(rootDir, 'sandbox', 'collection-dashboard'),
    knowledgeDir: env.RESOLVEOS_KNOWLEDGE_DIR ?? path.join(rootDir, 'knowledge', 'policies'),
    workspaceDir: env.RESOLVEOS_WORKSPACE_DIR ?? path.join(dataDir, 'workspaces'),
    outputDir: env.RESOLVEOS_OUTPUT_DIR ?? path.join(dataDir, 'prds'),
    llm: {
      provider,
      baseUrl: env.LLM_BASE_URL ?? 'https://api.openai.com/v1',
      apiKey: env.LLM_API_KEY ?? '',
      model: env.LLM_MODEL ?? '',
      timeoutMs: Number(env.LLM_TIMEOUT_MS ?? 120000),
      temperature: Number(env.LLM_TEMPERATURE ?? 0),
    },
    injection: {
      unavailableTools: (env.RESOLVEOS_INJECT_TOOL_UNAVAILABLE ?? '').split(',').map((t) => t.trim()).filter(Boolean),
      testFailure: env.RESOLVEOS_INJECT_TEST_FAILURE === '1',
    },
    limits: {
      maxSteps: Number(env.RESOLVEOS_MAX_STEPS ?? 15),
      maxConsecutiveFailures: Number(env.RESOLVEOS_MAX_FAILURES ?? 3),
      maxRepairAttempts: Number(env.RESOLVEOS_MAX_REPAIRS ?? 2),
      maxPatchAttempts: Number(env.RESOLVEOS_MAX_PATCH_ATTEMPTS ?? 2),
      maxCallsPerTool: Number(env.RESOLVEOS_MAX_CALLS_PER_TOOL ?? 8),
    },
  };
  for (const n of [...Object.values(base.limits),base.llm.timeoutMs])
    if(!Number.isSafeInteger(n)||n<0||n>300000) throw new Error('Invalid engine limit');
  return {
    ...base,
    ...overrides,
    llm: { ...base.llm, ...overrides.llm },
    limits: { ...base.limits, ...overrides.limits },
    injection: { ...base.injection, ...overrides.injection },
  };
}
