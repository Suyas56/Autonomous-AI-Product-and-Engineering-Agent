import type { LLMProvider, LLMRequest } from './types.ts';

/**
 * Deterministic provider for tests and offline replay. Returns queued responses in order
 * and fails loudly when the queue is exhausted, so tests cannot silently pass on empty output.
 */
export class ScriptedLLMProvider implements LLMProvider {
  readonly name = 'scripted';
  readonly requests: LLMRequest[] = [];
  private queue: string[];

  constructor(responses: string[]) {
    this.queue = [...responses];
  }

  push(...responses: string[]): void {
    this.queue.push(...responses);
  }

  get remaining(): number {
    return this.queue.length;
  }

  async complete(request: LLMRequest): Promise<string> {
    this.requests.push(request);
    const next = this.queue.shift();
    if (next === undefined) throw new Error('ScriptedLLMProvider: no scripted response left');
    return next;
  }
}
