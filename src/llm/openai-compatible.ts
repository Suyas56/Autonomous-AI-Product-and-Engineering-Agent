import type { LLMProvider, LLMRequest } from './types.ts';

export interface OpenAICompatibleOptions {
  beforeAttempt?: () => void;
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  temperature: number;
}

/** Works with any server that implements POST {baseUrl}/chat/completions (OpenAI, Azure proxies, vLLM, Ollama, OpenRouter, Gemini OpenAI endpoint). */
export class OpenAICompatibleProvider implements LLMProvider {
  readonly name = 'openai-compatible';

  readonly calls: {
    ms: number;
    status: number;
    tokens: number | null;
    prompt: number | null;
    completion: number | null;
  }[] = [];
  private readonly options: OpenAICompatibleOptions;

  constructor(options: OpenAICompatibleOptions) {
    this.options = options;
    if (!options.apiKey) throw new Error('LLM_API_KEY is missing. Set it in .env and restart the service.');
    if (!options.model) throw new Error('LLM_MODEL is missing. Select a model in .env and restart the service.');
  }

  async complete(request: LLMRequest): Promise<string> {
    const url = `${this.options.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const body: Record<string, unknown> = {
      model: this.options.model,
      messages: request.messages,
      temperature: request.temperature ?? this.options.temperature,
    };
    if (request.jsonMode) body.response_format = { type: 'json_object' };

    const endpoint = new URL(url);
    if (endpoint.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname))
      throw new Error('Provider requires HTTPS or loopback');
    for (let i = 0; i < 3; i++) {
      this.options.beforeAttempt?.();
      const call = {
        ms: 0,
        status: 0,
        tokens: null as number | null,
        prompt: null as number | null,
        completion: null as number | null,
      };
      const start = Date.now();
      let wait = 1500 * 2 ** i;
      try {
        const response = await fetch(url, {
          method: 'POST',
          redirect: 'error',
          headers: { 'content-type': 'application/json', authorization: 'Bearer ' + this.options.apiKey },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(this.options.timeoutMs),
        });
        call.status = response.status;
        if (response.ok) {
          const data = await response.json();
          const text = data.choices?.[0]?.message?.content;
          if (typeof text !== 'string' || text.length > 60000) throw new Error();
          const count = (n: unknown) => (typeof n === 'number' && Number.isSafeInteger(n) ? n : null);
          call.tokens = count(data.usage?.total_tokens);
          call.prompt = count(data.usage?.prompt_tokens);
          call.completion = count(data.usage?.completion_tokens);
          return text.replaceAll(this.options.apiKey, '[redacted]');
        }
        await response.body?.cancel();
        const delay = Number(response.headers.get('retry-after')) * 1000;
        if (delay > 10000 || (response.status < 500 && ![408, 429].includes(response.status))) break;
        if (delay > 0) wait = delay;
        else if (response.status === 429) wait = 7000;
      } catch {
        // Never include provider response bodies, request headers or URLs in workflow logs.
      } finally {
        call.ms = Date.now() - start;
        this.calls.push(call);
      }
      if (i < 2) await new Promise((resolve) => setTimeout(resolve, wait));
    }
    throw new Error(providerFailure(this.calls.at(-1)?.status ?? 0));
  }
}

export function providerFailure(status: number) {
  const reason =
    status === 401 || status === 403
      ? 'Check the API key and model access, then restart the service.'
      : status === 429
        ? 'Rate or quota limit reached. Check your quota and retry later.'
        : status === 404
          ? 'Model or endpoint unavailable. Check LLM_MODEL and LLM_BASE_URL.'
          : status === 400
            ? 'Request rejected. Check the configured model, key and JSON support.'
            : status === 0 || status === 408 || status === 504
              ? 'Connection timed out or failed. Check network access and LLM_TIMEOUT_MS.'
              : status >= 500
                ? 'Service unavailable. Wait for recovery before retrying.'
                : 'Unexpected response. Check the provider settings and JSON support.';
  return 'Provider unavailable or invalid response (HTTP ' + (status || 'timeout/network') + '). ' + reason;
}
