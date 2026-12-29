import type { ConfigService } from '@nestjs/config';

export interface GroqMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface GroqConfig {
  apiKey: string;
  model: string;
}

export type GroqCompletionResult =
  | { ok: true; content: string; model: string }
  | { ok: false; status?: number; error: string; model: string };

const GROQ_CHAT_COMPLETIONS_URL =
  'https://api.groq.com/openai/v1/chat/completions';
export const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-120b';

/**
 * Resolves the configured Groq API key and default chat model from ConfigService.
 */
export function getGroqConfig(configService: ConfigService): GroqConfig {
  const apiKey =
    configService.get<string>('integrations.groqApiKey')?.trim() || '';
  const model =
    configService.get<string>('integrations.groqModel')?.trim() ||
    DEFAULT_GROQ_MODEL;
  return { apiKey, model };
}

/**
 * Executes a Groq chat-completion call with consistent auth, JSON-mode support, and timeout handling.
 */
export async function requestGroqChatCompletion(params: {
  apiKey: string;
  model?: string;
  messages: GroqMessage[];
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  timeoutMs?: number;
}): Promise<GroqCompletionResult> {
  const model = params.model?.trim() || DEFAULT_GROQ_MODEL;
  try {
    const res = await fetch(GROQ_CHAT_COMPLETIONS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: params.temperature ?? 0.2,
        ...(typeof params.maxTokens === 'number'
          ? { max_tokens: params.maxTokens }
          : {}),
        ...(params.jsonMode
          ? { response_format: { type: 'json_object' } }
          : {}),
        messages: params.messages,
      }),
      signal: AbortSignal.timeout(params.timeoutMs ?? 45_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        status: res.status,
        model,
        error: `Groq API error (${res.status}): ${errText.slice(0, 300) || `HTTP ${res.status}`}`,
      };
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = json.choices?.[0]?.message?.content?.trim() ?? '';
    if (!content) {
      return {
        ok: false,
        model,
        error: 'Groq returned an empty response.',
      };
    }

    return { ok: true, content, model };
  } catch (err) {
    return {
      ok: false,
      model,
      error: err instanceof Error ? err.message : 'Groq request failed',
    };
  }
}
