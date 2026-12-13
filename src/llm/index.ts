import type { AppConfig } from '../config.ts';
import { OpenAICompatibleProvider } from './openai-compatible.ts';
import type { LLMProvider } from './types.ts';

export type { LLMProvider, LLMRequest, LLMMessage } from './types.ts';
export { ScriptedLLMProvider } from './scripted.ts';

export function createLLMProvider(config: AppConfig, beforeAttempt?: () => void): LLMProvider {
  switch (config.llm.provider) {
    case 'openai-compatible':
      return new OpenAICompatibleProvider({
        beforeAttempt,
        baseUrl: config.llm.baseUrl,
        apiKey: config.llm.apiKey,
        model: config.llm.model,
        timeoutMs: config.llm.timeoutMs,
        temperature: config.llm.temperature,
      });
    case 'scripted':
      throw new Error('The scripted provider is for tests; construct ScriptedLLMProvider directly.');
    default:
      throw new Error(`Unknown LLM_PROVIDER: ${String(config.llm.provider)}`);
  }
}
