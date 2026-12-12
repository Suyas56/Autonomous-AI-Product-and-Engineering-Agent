/**
 * Runtime LLM provider boundary. The orchestrator depends only on this interface,
 * so providers can be swapped without touching the engine.
 */
export interface LLMMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LLMRequest {
  messages: LLMMessage[];
  /** Ask the provider for a single JSON object. The caller still validates it. */
  jsonMode: boolean;
  temperature?: number;
}

export interface LLMProvider {
  readonly name: string;
  complete(request: LLMRequest): Promise<string>;
}
