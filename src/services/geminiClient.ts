import { checkAborted } from './generationControl';
import {
  AiHubModelProfile,
  AiHubReasoningEffort,
  generateWithAiHub,
  getAiHubBaseUrl,
  isAiHubConfigured,
} from './aiHubClient';

interface GeminiThinkingConfig {
  thinkingBudget?: number;
  includeThoughts?: boolean;
}

export type AiSourceProvider = 'openai' | 'mock' | 'gemini' | 'groq' | 'cerebras' | 'gigachat' | 'local';

export interface AiSourceInfo {
  provider: AiSourceProvider;
  model?: string;
  label: string;
}

const PROVIDER_LABELS: Record<AiSourceProvider, string> = {
  openai: 'OpenAI',
  mock: 'AI Hub (имитация)',
  gemini: 'Gemini',
  groq: 'Groq',
  cerebras: 'Cerebras',
  gigachat: 'GigaChat',
  local: 'Локально',
};

const MAX_SOURCE_CACHE = 200;
const aiSourceByText = new Map<string, AiSourceInfo>();

export function recordAiSourceForText(text: string, source: AiSourceInfo): void {
  const key = text.trim();
  if (!key) return;
  if (aiSourceByText.has(key)) aiSourceByText.delete(key);
  aiSourceByText.set(key, source);
  if (aiSourceByText.size > MAX_SOURCE_CACHE) {
    const oldest = aiSourceByText.keys().next().value;
    if (oldest !== undefined) aiSourceByText.delete(oldest);
  }
}

export function getAiSourceForText(text: string | null | undefined): AiSourceInfo | undefined {
  const key = text?.trim();
  return key ? aiSourceByText.get(key) : undefined;
}

export function formatAiSourceLabel(source?: AiSourceInfo): string | undefined {
  return source?.model ? `${source.label} · ${source.model}` : source?.label;
}

export interface GeminiGenerationConfig {
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
  responseMimeType?: 'application/json';
  responseJsonSchema?: unknown;
  thinkingConfig?: GeminiThinkingConfig;
  modelProfile?: AiHubModelProfile;
  systemPrompt?: string;
  reasoningEffort?: AiHubReasoningEffort;
  promptCacheKey?: string;
  taskName?: string;
  onSource?: (source: AiSourceInfo) => void;
}

export type AiAvailability = 'ready' | 'needs-token' | 'not-configured';

/**
 * Both the gateway URL and app token are configured manually in Settings and
 * stored in secure storage. There is no built-in gateway address.
 */
export const getAiAvailability = (): AiAvailability => {
  if (!getAiHubBaseUrl()) return 'not-configured';
  return isAiHubConfigured() ? 'ready' : 'needs-token';
};

export const isGeminiConfigured = () => getAiAvailability() === 'ready';

export const aiUnavailableMessage = (availability: AiAvailability = getAiAvailability()): string => {
  if (availability === 'needs-token') return 'ИИ не настроен: введите токен AI Hub в разделе «Настройки».';
  return 'ИИ недоступен: укажите адрес шлюза и токен AI Hub в разделе «Настройки».';
};

/** Thrown when retrying won't help (not configured, quota gone, bad request). */
class GeminiFatalError extends Error {}

export type AiProvider = 'ai-hub' | 'gemini' | 'cerebras' | 'groq' | 'gigachat';

export const generateGeminiText = async (
  prompt: string,
  generationConfig: GeminiGenerationConfig = {},
  _provider?: AiProvider,
  signal?: AbortSignal
): Promise<string> => {
  checkAborted(signal);
  if (!isAiHubConfigured()) {
    throw new GeminiFatalError(aiUnavailableMessage());
  }
  let source: AiSourceInfo | undefined;
  const text = await generateWithAiHub(prompt, {
    ...generationConfig,
    onSource: ({ mock, model }) => {
      const usedProvider = mock ? 'mock' : 'openai';
      source = { provider: usedProvider, label: PROVIDER_LABELS[usedProvider], model };
    },
  }, signal);
  if (source) {
    recordAiSourceForText(text, source);
    generationConfig.onSource?.(source);
  }
  return text;
};
