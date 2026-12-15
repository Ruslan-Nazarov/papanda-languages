import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Sentence, Word } from '../models/types';
import { formatAiSourceLabel, generateGeminiText, isGeminiConfigured } from './geminiClient';
import { getAiHubBaseUrl } from './aiHubClient';
import { checkAborted } from './generationControl';
import type { SentenceDraft, SentenceTask } from './sentenceCurriculum';
import {
  buildSentenceAnnotationPrompt,
  getAllDictionaryCandidates,
  getLanguagePrompt,
  SENTENCE_ARRAY_SCHEMA,
} from './sentencePrompts';
import { validateGeneratedSentencesAsync } from '../utils/sentenceValidation';
import { explanationKey } from './grammarExplanation';
import { preliminaryAnalyses } from './sentenceAnalysis';
import { HUB_OUTPUT_TOKENS, failureKind, buildSentenceQualityPrompt, parseQualityVerdicts, QUALITY_VERDICT_SCHEMA } from './sentenceQuality';

const KAZLIT_API_BASE = 'https://datasets-server.huggingface.co/rows';
export const KAZLIT_DATASET = 'SagiAbd/KazLit-Parallel';
export const KAZLIT_SOURCE_URL = `https://huggingface.co/datasets/${KAZLIT_DATASET}`;
// Known total rows in KazLit-Parallel; updated dynamically from API responses.
const DEFAULT_TOTAL_ROWS = 71096;

export interface CorpusLine {
  rowIndex: number;
  kazakh: string;
  russian: string;
  similarity?: number;
}

export interface CorpusPassage {
  id: string;
  sourceLabel: string;
  sourceUrl?: string;
  offset: number;
  lines: CorpusLine[];
  isOfflineFallback?: boolean;
  origin?: 'dataset' | 'adapted' | 'local';
}

export function corpusAnalysisKey(passage: CorpusPassage, line: CorpusLine) {
  return explanationKey('corpus-analysis', 'kz', [passage.id, passage.origin, passage.sourceLabel,
    passage.sourceUrl, passage.offset, line.rowIndex, line.kazakh, line.russian]);
}

export function corpusExplanationKey(passage: CorpusPassage, line: CorpusLine, sentence?: Sentence) {
  return explanationKey('corpus-summary', 'kz', [corpusAnalysisKey(passage, line),
    sentence?.literalTranslation, sentence?.words, sentence?.syntaxLinks]);
}

interface HfRowItem {
  row_idx?: number;
  row?: {
    Language_pair?: string;
    X?: string;
    y?: string;
    X_lang?: string;
    y_lang?: string;
    Similarity?: number;
  };
}

interface HfRowsResponse {
  rows?: HfRowItem[];
  num_rows_total?: number;
}

const OFFLINE_PASSAGES: CorpusPassage[] = [
  {
    id: 'offline-botagoz-1',
    sourceLabel: '«Ботагөз» · адаптировано из SagiAbd / KazLit-Parallel (CC BY 4.0)',
    sourceUrl: KAZLIT_SOURCE_URL,
    offset: 0,
    isOfflineFallback: true,
    origin: 'adapted',
    lines: [
      {
        rowIndex: 0,
        kazakh: 'Ботагөз соның қолында тұрып, орыс школында оқиды.',
        russian: 'Ботагоз жила у него и училась в русской школе.',
      },
      {
        rowIndex: 1,
        kazakh: 'Екі класты школды 16 жасында, 1907 жылы бітіріп, сол жылы күз, Асқар Омбының Учительская семинариясына түсті.',
        russian: 'Окончив это училище шестнадцатилетним юношей, в 1907 году, Аскар поступил в Омскую учительскую семинарию.',
      },
      {
        rowIndex: 2,
        kazakh: 'Асқар Лизаға қолын ұсына беріп еді, Лиза: "Уже поздно!" деп күліп, жүгіре жөнелді.',
        russian: 'Аскар протянул было руку Лизе, но Лиза со смехом: «Уже поздно!» — побежала вперёд.',
      },
    ],
  },
  {
    id: 'offline-abay-1',
    sourceLabel: 'Встроенный отрывок · Литературная проза',
    offset: 100,
    isOfflineFallback: true,
    origin: 'local',
    lines: [
      {
        rowIndex: 100,
        kazakh: 'Кешкі жел даланы баяу тербетіп, алыстан күй әуені естілді.',
        russian: 'Вечерний ветер тихо колыхал степь, и издалека послышалась мелодия кюя.',
      },
      {
        rowIndex: 101,
        kazakh: 'Ауыл шетіндегі биік төбеден күн батысқа қарай баяу еңкейіп бара жатты.',
        russian: 'С высокого холма на краю аула солнце медленно клонилось к западу.',
      },
      {
        rowIndex: 102,
        kazakh: 'Жолаушылар от басына жиналып, өткен күндердің әңгімесін бастады.',
        russian: 'Путники собрались у огня и начали разговор о минувших днях.',
      },
    ],
  },
];

const READING_GOAL =
  'Прочитайте литературный фрагмент целиком. Найдите сказуемое (основу), затем восстановите связи подлежащего, определений, дополнений и обстоятельств.';

const MIN_SIMILARITY = 0.72;
const MAX_FETCH_ATTEMPTS = 5;
let knownTotalRows = DEFAULT_TOTAL_ROWS;

const normalizeCorpusLineText = (text: string): string =>
  text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[-–]+\s+/u, '— ')
    .replace(/\s+-\s+/gu, ' — ');

const isReadableKazakhLine = (kazakh: string, russian: string, similarity?: number): boolean => {
  if (typeof similarity === 'number' && similarity < MIN_SIMILARITY) return false;
  const trimmedKz = kazakh.trim();
  const trimmedRu = russian.trim();
  if (trimmedKz.length < 18 || trimmedKz.length > 340) return false;
  if (trimmedRu.length < 10 || !/[а-яА-ЯёЁ]/.test(trimmedRu)) return false;
  // Skip incomplete fragments cut off at row boundaries (e.g. trailing colon "Лиза:" or comma/dash).
  if (/[;:,\-—–]\s*$/u.test(trimmedKz)) return false;
  // Require at least 3 words and Cyrillic Kazakh characters.
  const words = trimmedKz.split(/\s+/).filter(Boolean);
  return words.length >= 3 && /[а-яА-ЯәіңғүұқөһӘІҢҒҮҰҚӨҺ]/.test(trimmedKz);
};

export function parseKazLitRows(payload: unknown, preserveSource = false): { lines: CorpusLine[]; totalRows: number } {
  const data = payload as HfRowsResponse | null | undefined;
  const rows = Array.isArray(data?.rows) ? data.rows : [];
  const totalRows = typeof data?.num_rows_total === 'number' && data.num_rows_total > 0
    ? data.num_rows_total
    : DEFAULT_TOTAL_ROWS;

  const lines: CorpusLine[] = [];
  for (const item of rows) {
    const row = item?.row;
    if (!row) continue;
    const rawKazakh = row.X_lang === 'kaz_Cyrl' ? row.X : row.y_lang === 'kaz_Cyrl' ? row.y : undefined;
    const rawRussian = row.y_lang === 'rus_Cyrl' ? row.y : row.X_lang === 'rus_Cyrl' ? row.X : undefined;
    if (typeof rawKazakh !== 'string' || typeof rawRussian !== 'string') continue;
    const kazakh = normalizeCorpusLineText(rawKazakh);
    const russian = rawRussian.trim();
    if (!kazakh || !russian) continue;
    const similarity = typeof row.Similarity === 'number' ? row.Similarity : undefined;
    if (!isReadableKazakhLine(kazakh, russian, similarity)) continue;
    if (preserveSource && (typeof item.row_idx !== 'number' || !Number.isSafeInteger(item.row_idx) || item.row_idx < 0)) continue;
    lines.push({
      rowIndex: typeof item.row_idx === 'number' ? item.row_idx : lines.length,
      kazakh: preserveSource ? rawKazakh : kazakh,
      russian: preserveSource ? rawRussian : russian,
      similarity,
    });
  }
  return { lines, totalRows };
}

export function getOfflineCorpusPassage(index = 0): CorpusPassage {
  return OFFLINE_PASSAGES[Math.abs(index) % OFFLINE_PASSAGES.length];
}

async function fetchKazLitPage(offset: number, length: number, signal?: AbortSignal): Promise<{ lines: CorpusLine[]; totalRows: number }> {
  const url = `${KAZLIT_API_BASE}?dataset=${encodeURIComponent(KAZLIT_DATASET)}&config=default&split=train&offset=${offset}&length=${length}`;
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const json: unknown = await response.json();
  const parsed = parseKazLitRows(json, true);
  knownTotalRows = parsed.totalRows;
  return parsed;
}

/**
 * UI-01E1: does the source still hold exactly this saved passage? Never substitutes another
 * passage: the caller keeps the saved text and only reports the answer.
 */
export type CorpusPassageCheck = 'same' | 'changed' | 'missing' | 'unavailable';
export async function verifyCorpusPassage(passage: CorpusPassage, signal?: AbortSignal): Promise<CorpusPassageCheck> {
  const sameLine = (a: CorpusLine, b?: CorpusLine) => !!b && a.kazakh === b.kazakh && a.russian === b.russian;
  if (passage.origin === 'local' || passage.origin === 'adapted' || passage.isOfflineFallback) {
    const builtIn = OFFLINE_PASSAGES.find(item => item.id === passage.id);
    if (!builtIn) return 'missing';
    return passage.lines.every(line => sameLine(line, builtIn.lines.find(item => item.rowIndex === line.rowIndex)))
      ? 'same' : 'changed';
  }
  const first = Math.min(...passage.lines.map(line => line.rowIndex));
  const last = Math.max(...passage.lines.map(line => line.rowIndex));
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || last - first > 99) return 'unavailable';
  try {
    const { lines } = await fetchKazLitPage(first, last - first + 1, signal);
    const missing = passage.lines.some(line => !lines.some(item => item.rowIndex === line.rowIndex));
    if (missing) return 'missing';
    return passage.lines.every(line => sameLine(line, lines.find(item => item.rowIndex === line.rowIndex)))
      ? 'same' : 'changed';
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error;
    return 'unavailable';
  }
}

export async function fetchKazakhCorpusPassage(options?: {
  offset?: number;
  length?: number;
  signal?: AbortSignal;
}): Promise<CorpusPassage> {
  const length = Math.max(4, Math.min(options?.length ?? 15, 25));
  const maxOffset = Math.max(0, knownTotalRows - length);
  const randomOffset = () => Math.floor(Math.random() * (maxOffset + 1));

  // Build a sequence of offsets to try: start with requested offset (if given),
  // then a couple of forward steps, then random offsets to escape non-kaz-rus blocks.
  const candidateOffsets: number[] = [];
  if (typeof options?.offset === 'number') {
    const clamped = Math.max(0, Math.min(options.offset, maxOffset));
    candidateOffsets.push(clamped);
    if (clamped + length <= maxOffset) candidateOffsets.push(clamped + length);
  }
  while (candidateOffsets.length < MAX_FETCH_ATTEMPTS) {
    candidateOffsets.push(randomOffset());
  }

  try {
    for (const candidateOffset of candidateOffsets) {
      checkAborted(options?.signal);
      const { lines } = await fetchKazLitPage(candidateOffset, length, options?.signal);
      checkAborted(options?.signal);
      const selected = lines.slice(0, 4);
      if (selected.length > 0) {
        return {
          id: `kazlit-${selected[0].rowIndex}`,
          sourceLabel: `SagiAbd / KazLit-Parallel (CC BY 4.0) · строки ${selected[0].rowIndex + 1}–${selected[selected.length - 1].rowIndex + 1}`,
          sourceUrl: KAZLIT_SOURCE_URL,
          origin: 'dataset',
          offset: selected[0].rowIndex,
          lines: selected,
        };
      }
    }
    return getOfflineCorpusPassage(options?.offset ?? 0);
  } catch (error) {
    checkAborted(options?.signal);
    if (error instanceof Error && error.name === 'AbortError') throw error;
    return getOfflineCorpusPassage(options?.offset ?? 0);
  }
}

export interface CorpusAnnotationResult {
  sentences: Sentence[];
  errors: string[];
  failure?: 'protocol' | 'provider' | 'rejected' | 'insufficient' | 'validation';
}

export async function annotateCorpusLines(
  lines: CorpusLine[],
  words: Word[],
  signal?: AbortSignal,
): Promise<CorpusAnnotationResult> {
  checkAborted(signal);
  if (!lines.length) return { sentences: [], errors: [] };
  if (!isGeminiConfigured()) {
    return { sentences: [], errors: ['Разбор не проверен. ИИ не подключён.'], failure: 'provider' };
  }

  const drafts: SentenceDraft[] = lines.map((line, i) => ({
    taskId: `corpus-${i + 1}`,
    sentence: line.kazakh,
  }));
  const tasks: SentenceTask[] = lines.map((_, i) => ({
    id: `corpus-${i + 1}`,
    focus: 'reading',
    goal: READING_GOAL,
    allowAnyStructure: true,
  }));
  const referenceTranslations = lines.map((line, i) => ({
    taskId: `corpus-${i + 1}`,
    russian: line.russian,
  }));

  const languageLabel = getLanguagePrompt('kz').label;
  const dictionary = getAllDictionaryCandidates(words, 'kz');
  const acceptedByTaskId = new Map<string, Sentence>();
  let latestErrors: string[] = [];

  let failure: CorpusAnnotationResult['failure'];
  let stage = 'ANNOTATION';
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const pendingTasks = tasks.filter(task => !acceptedByTaskId.has(task.id));
      if (!pendingTasks.length) break;
      const pendingIds = new Set(pendingTasks.map(task => task.id));
      const pendingDrafts = drafts.filter(draft => pendingIds.has(draft.taskId));
      const pendingRefs = referenceTranslations.filter(ref => pendingIds.has(ref.taskId));
      const analyses = preliminaryAnalyses('kz', pendingDrafts);
      const annotationSources = new Map<string, string>();
      const basePrompt = buildSentenceAnnotationPrompt('kz', pendingTasks, pendingDrafts, [], analyses);
      const feedbackBlock = attempt > 0 && latestErrors.length
        ? `\nPREVIOUS_VALIDATION_ERRORS (fix these exact issues): ${JSON.stringify(latestErrors.slice(0, 6))}`
        : '';
      const prompt = `${basePrompt}
CORPUS_CONTEXT: Drafts are authentic Kazakh literary sentences (dialogues, questions, simple and multi-clause sentences are all valid; mark natural:true and taskFit:true for authentic literary text).
KAZAKH_CLAUSE_AND_CONVERB_RULES:
- A Kazakh converb phrase (-ып/-іп/-п, -а/-е/-й, e.g. "тұрып", "бітіріп") sharing the SAME subject as the main verb stays in the SAME clauseIndex as the main predicate (converb role: Circumstance or Adverbial).
- Only open a separate clauseIndex for a converb/participle when it has its OWN subject/grammatical base, and in that case mark the converb itself as Predicate.
- All parts of an analytical predicate (e.g. "соғысып жатыр еді ғой", "ұсына беріп еді", "естіген шығарсың") share ONE clauseIndex and role Predicate.
- Every clauseIndex must start at 0 without gaps (0, 1, 2...) and contain at least one Predicate token.
- Do NOT emit standalone punctuation tokens ("—", "-", ":", ",").
Reference literary Russian translations from the parallel corpus (use to disambiguate meaning/archaisms, while still writing your own structural literalTranslation): ${JSON.stringify(pendingRefs)}${feedbackBlock}`;

      stage = 'ANNOTATION';
      const rawJson = await generateGeminiText(
        prompt,
        {
          modelProfile: 'ai-text',
          taskName: 'annotateCorpusLines:annotate',
          temperature: 0.2,
          maxOutputTokens: getAiHubBaseUrl() ? HUB_OUTPUT_TOKENS : 12288,
          responseMimeType: 'application/json',
          responseJsonSchema: SENTENCE_ARRAY_SCHEMA,
          onSource: source => { for (const draft of pendingDrafts) annotationSources.set(draft.taskId, formatAiSourceLabel(source)!); },
        },
        undefined,
        signal,
      );

      checkAborted(signal);
      const rawParsed: unknown = JSON.parse(rawJson);
      if (!Array.isArray(rawParsed)) throw new SyntaxError();
      const validated = await validateGeneratedSentencesAsync(
        rawParsed,
        'kz',
        languageLabel,
        dictionary,
        { tasks: pendingTasks, drafts: pendingDrafts, analyses, annotationSources, corpus: true },
        signal,
      );

      const attemptErrors = [...validated.errors];
      failure = attemptErrors.length ? 'validation' : 'insufficient';
      if (validated.sentences.length) {
        const candidateTasks = validated.sentences
          .map(s => pendingTasks.find(t => t.id === s.generationTaskId))
          .filter((t): t is SentenceTask => Boolean(t));
        stage = 'AUDIT';
        const auditRaw = await generateGeminiText(
          buildSentenceQualityPrompt('kz', candidateTasks, validated.sentences, [], analyses),
          {
            modelProfile: 'ai-fast',
            taskName: 'annotateCorpusLines:audit',
            temperature: 0.1,
            maxOutputTokens: HUB_OUTPUT_TOKENS,
            responseMimeType: 'application/json',
            responseJsonSchema: QUALITY_VERDICT_SCHEMA,
          },
          undefined,
          signal,
        );
        checkAborted(signal);
        const verdicts = parseQualityVerdicts(JSON.parse(auditRaw), candidateTasks);
        for (const sentence of validated.sentences) {
          const id = sentence.generationTaskId;
          const verdict = verdicts.find(v => v.taskId === id);
          if (id && verdict?.passed) {
            acceptedByTaskId.set(id, sentence);
          } else if (!verdict || verdict.kind === 'protocol') {
            failure = 'protocol';
            attemptErrors.unshift(`${id} не проверено. Нет однозначного ответа AUDIT.`);
          } else {
            if (failure !== 'protocol') failure = verdict.kind === 'rejected' ? 'rejected' : 'insufficient';
            attemptErrors.push(`${id}: ${verdict.reason}`);
          }
        }
      }
      latestErrors = attemptErrors.length ? attemptErrors : ['Недостаточно данных для проверки всех строк.'];
      if (failure === 'protocol') break;
    }
  } catch (error) {
    checkAborted(signal);
    const kind = failureKind(error);
    if (kind === 'cancelled') throw error;
    failure = kind;
    const detail = kind === 'protocol' ? 'Неполный или некорректный ответ. Попробуйте одну строку.'
      : error instanceof Error ? error.message : 'Сервис недоступен.';
    latestErrors = [`Разбор не проверен (${stage}). ${detail}`];
  }
  checkAborted(signal);
  const orderedSentences = tasks
    .map(task => acceptedByTaskId.get(task.id))
    .filter((sentence): sentence is Sentence => Boolean(sentence))
    .map(sentence => ({
      ...sentence,
      source: 'generated' as const,
      learningGoal: READING_GOAL,
    }));

  return {
    sentences: orderedSentences,
    errors: orderedSentences.length === tasks.length ? [] : latestErrors,
    ...(orderedSentences.length < tasks.length ? { failure } : {}),
  };
}

export async function annotateCorpusPassage(
  passage: CorpusPassage,
  words: Word[],
  signal?: AbortSignal,
): Promise<Sentence[]> {
  const result = await annotateCorpusLines(passage.lines, words, signal);
  return result.sentences;
}

const LEGACY_CACHE_KEY = 'papanda-kazakh-corpus-analysis-v1';
const ANALYSIS_CACHE_KEY = 'papanda-kazakh-corpus-analysis-audited-v2';
const EXPLANATION_CACHE_KEY = 'papanda-kazakh-corpus-explanation-v1';
const OFFSET_STORAGE_KEY = 'papanda-kazakh-corpus-offset-v1';
const MAX_CACHED_ITEMS = 40;

async function readCacheMap<T>(key: string): Promise<Record<string, T>> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, T>)
      : {};
  } catch {
    return {};
  }
}

async function writeCacheMap<T>(key: string, entries: Record<string, T>): Promise<void> {
  try {
    const recent = Object.fromEntries(Object.entries(entries).slice(-MAX_CACHED_ITEMS));
    await AsyncStorage.setItem(key, JSON.stringify(recent));
  } catch {
    // Ignore storage write errors so reading flow continues smoothly.
  }
}

// Legacy entries are retained in place. Only the separate audited cache feeds the exercise.
export async function readCorpusAnalysisCache() {
  const [verified, legacy] = await Promise.all([
    readCacheMap<Sentence>(ANALYSIS_CACHE_KEY), readCacheMap<Sentence>(LEGACY_CACHE_KEY),
  ]);
  return { verified, unknown: new Set(Object.keys(legacy)) };
}

export const writeCorpusAnalysisCache = (entries: Record<string, Sentence>): Promise<void> =>
  writeCacheMap(ANALYSIS_CACHE_KEY, entries);

export const readCorpusExplanationCache = (): Promise<Record<string, string>> =>
  readCacheMap<string>(EXPLANATION_CACHE_KEY);

export const writeCorpusExplanationCache = (entries: Record<string, string>): Promise<void> =>
  writeCacheMap(EXPLANATION_CACHE_KEY, entries);

export async function readCorpusOffset(): Promise<number | null> {
  try {
    const raw = await AsyncStorage.getItem(OFFSET_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  } catch {
    return null;
  }
}

export async function writeCorpusOffset(offset: number): Promise<void> {
  try {
    await AsyncStorage.setItem(OFFSET_STORAGE_KEY, String(Math.max(0, Math.floor(offset))));
  } catch {
    // Ignore storage write errors so reading flow continues smoothly.
  }
}
