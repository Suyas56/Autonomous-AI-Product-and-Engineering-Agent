import type { LLMProvider, LLMRequest } from './types.ts';

export interface OpenAICompatibleOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  temperature: number;
}

/** Works with any server that implements POST {baseUrl}/chat/completions (OpenAI, Azure proxies, vLLM, Ollama, OpenRouter, Gemini OpenAI endpoint). */
export class OpenAICompatibleProvider implements LLMProvider {
  readonly name = 'openai-compatible';

  private readonly options: OpenAICompatibleOptions;

  constructor(options: OpenAICompatibleOptions) {
    this.options = options;
    if (!options.apiKey) throw new Error('LLM_API_KEY is required for the openai-compatible provider');
    if (!options.model) throw new Error('LLM_MODEL is required for the openai-compatible provider');
  }

  async complete(request: LLMRequest): Promise<string> {
    const url = `${this.options.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const body: Record<string, unknown> = {
      model: this.options.model,
      messages: request.messages,
      temperature: request.temperature ?? this.options.temperature,
    };
    if (request.jsonMode) body.response_format = { type: 'json_object' };

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.options.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.options.timeoutMs),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`LLM request failed: HTTP ${response.status} ${text.slice(0, 300)}`);
    }
    const parsed = JSON.parse(text) as { choices?: { message?: { content?: string | null } }[] };
    const content = parsed.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new Error('LLM response contained no message content');
    return content;
  }
}
