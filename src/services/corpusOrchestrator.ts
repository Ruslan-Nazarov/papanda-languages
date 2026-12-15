import { generateGeminiText, isGeminiConfigured } from './geminiClient';
import { checkAborted } from './generationControl';
import {
  getOfflineCorpusPassage, KAZLIT_DATASET, KAZLIT_SOURCE_URL, parseKazLitRows, type CorpusLine, type CorpusPassage,
} from './kazakhCorpusService';

const KAZLIT_SEARCH_API = 'https://datasets-server.huggingface.co/search';

export interface CorpusQueryPlan {
  needsCorpus: boolean;
  query: string;
  reason: string;
}

export interface CorpusEvidenceItem {
  kazakh: string;
  russian: string;
  rowIndex: number;
  sourceType: 'corpus_verified' | 'offline_corpus';
  sourceLabel: string;
  passage?: CorpusPassage;
}

export interface CorpusSearchResult {
  examples: CorpusEvidenceItem[];
  network: 'available' | 'unavailable';
}

export interface CorpusOrchestrationResult {
  plan: CorpusQueryPlan;
  examples: CorpusEvidenceItem[];
}

const CORPUS_QUERY_PLAN_SCHEMA = {
  type: 'object',
  properties: {
    needsCorpus: { type: 'boolean' },
    query: { type: 'string' },
    reason: { type: 'string' },
  },
  required: ['needsCorpus', 'query', 'reason'],
};

/**
 * Searches KazLit-Parallel via Hugging Face Datasets Server /search endpoint,
 * falling back to local offline literary passages if network is unavailable.
 */
export async function lookupKazLitCorpus(
  query: string,
  limit = 4,
  signal?: AbortSignal,
  filter?: (line: CorpusLine) => boolean,
): Promise<CorpusSearchResult> {
  checkAborted(signal);
  const trimmed = query.trim();
  if (!trimmed) return { examples: [], network: 'available' };

  const clampedLimit = Math.max(1, Math.min(limit, 8));
  let network: CorpusSearchResult['network'] = 'unavailable';
  try {
    const url = `${KAZLIT_SEARCH_API}?dataset=${encodeURIComponent(KAZLIT_DATASET)}&config=default&split=train&query=${encodeURIComponent(trimmed)}&offset=0&length=${clampedLimit * 2}`;
    const response = await fetch(url, { signal });
    if (response.ok) {
      const payload: unknown = await response.json();
      const { lines: rows } = parseKazLitRows(payload, Boolean(filter));
      if (!payload || typeof payload !== 'object' || !('rows' in payload) || !Array.isArray(payload.rows)) {
        throw new Error('Некорректный ответ корпуса.');
      }
      network = 'available';
      const lines = filter ? rows.filter(filter) : rows;
      if (lines.length > 0) {
        const passage: CorpusPassage = {
          id: `kazlit-search-${lines[0].rowIndex}`, sourceLabel: KAZLIT_DATASET, sourceUrl: KAZLIT_SOURCE_URL,
          offset: lines[0].rowIndex, lines: lines.slice(0, clampedLimit), origin: 'dataset',
        };
        return { network, examples: passage.lines.map(line => ({
          kazakh: line.kazakh,
          russian: line.russian,
          rowIndex: line.rowIndex,
          sourceType: 'corpus_verified',
          sourceLabel: `SagiAbd/KazLit-Parallel (строка ${line.rowIndex + 1})`,
          passage,
        })) };
      }
    }
  } catch (error) {
    checkAborted(signal);
    if (error instanceof Error && error.name === 'AbortError') throw error;
  }

  // Deterministic offline fallback across built-in literary excerpts.
  const needle = trimmed.toLocaleLowerCase();
  const offlineMatches: CorpusEvidenceItem[] = [];
  for (let idx = 0; idx < 2; idx++) {
    const passage = getOfflineCorpusPassage(idx);
    for (const line of passage.lines) {
      if (filter ? filter(line) : line.kazakh.toLocaleLowerCase().includes(needle) || line.russian.toLocaleLowerCase().includes(needle)) {
        offlineMatches.push({
          kazakh: line.kazakh,
          russian: line.russian,
          rowIndex: line.rowIndex,
          sourceType: 'offline_corpus',
          sourceLabel: passage.sourceLabel,
          passage,
        });
      }
    }
  }
  return { network, examples: offlineMatches.slice(0, clampedLimit) };
}

export async function searchKazLitCorpus(query: string, limit = 4, signal?: AbortSignal): Promise<CorpusEvidenceItem[]> {
  return (await lookupKazLitCorpus(query, limit, signal)).examples;
}

/**
 * Internal JSON orchestrator: asks the fast model whether real corpus examples
 * are needed for a Kazakh query, executes deterministic search without OpenAI
 * `tools`, and returns provenance-tagged corpus evidence.
 */
export async function orchestrateCorpusLookup(
  sentenceOrTopic: string,
  signal?: AbortSignal,
): Promise<CorpusOrchestrationResult> {
  checkAborted(signal);
  if (!isGeminiConfigured()) {
    return {
      plan: { needsCorpus: false, query: '', reason: 'ИИ не настроен.' },
      examples: [],
    };
  }

  const systemPrompt = `Ты — внутренний оркестратор поиска по казахскому литературному корпусу KazLit-Parallel.
Определи, нужны ли для объяснения или проверки данной конструкции реальные корпусные примеры.
Если нужны, сформируй короткий поисковый запрос (1–3 казахских слова или основа/аффикс).
Верни строго JSON: {"needsCorpus": boolean, "query": string, "reason": string}.`;

  const raw = await generateGeminiText(
    JSON.stringify({ target: sentenceOrTopic }),
    {
      modelProfile: 'ai-fast',
      systemPrompt,
      taskName: 'orchestrateCorpusLookup',
      temperature: 0.1,
      maxOutputTokens: 256,
      responseMimeType: 'application/json',
      responseJsonSchema: CORPUS_QUERY_PLAN_SCHEMA,
    },
    undefined,
    signal,
  );

  let plan: CorpusQueryPlan = { needsCorpus: false, query: '', reason: 'Некорректный JSON плана.' };
  try {
    const parsed = JSON.parse(raw) as Partial<CorpusQueryPlan>;
    if (typeof parsed.needsCorpus === 'boolean' && typeof parsed.query === 'string' && typeof parsed.reason === 'string') {
      plan = {
        needsCorpus: parsed.needsCorpus,
        query: parsed.query.trim(),
        reason: parsed.reason.trim(),
      };
    }
  } catch {
    return { plan, examples: [] };
  }

  if (!plan.needsCorpus || !plan.query) {
    return { plan, examples: [] };
  }

  const examples = await searchKazLitCorpus(plan.query, 4, signal);
  return { plan, examples };
}
