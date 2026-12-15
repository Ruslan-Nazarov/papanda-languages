import AsyncStorage from '@react-native-async-storage/async-storage';
import { Token } from '../models/types';
import { computeDashedFrames } from '../utils/sentenceGroups';
import { describeDashedUnit } from '../utils/predicateForms';
import {
  AI_SYSTEM_PROMPT,
  AI_PRONUNCIATION_PROMPT,
  AI_PRONUNCIATION_DETAILED_PROMPT,
  getLanguagePhilologyPrompt,
  getLanguagePronunciationPrompt,
  resolveLanguageCode,
} from './aiPrompt';
import { generateGeminiText } from './geminiClient';
import { HUB_OUTPUT_TOKENS, isAiHubConfigured } from './aiHubClient';
import { formatExplanationBookLinks } from './bookService';
import { explanationEvidence, explanationKey, sentenceExplanation, type ExplanationContext } from './grammarExplanation';
import { kazakhGrammarPrompt } from './kazakhGrammarPrompts';
import { checkAborted } from './generationControl';

export type ExplanationSection = 'full' | 'summary' | 'details';
// Bounded session cache; changed translations/annotations produce a different key.
const explanationCache = new Map<string, string>();
const pronunciationCache = new Map<string, string>();
const EXPLANATION_STORAGE_KEY = 'papanda-sentence-explanation-cache-v1';
const PRONUNCIATION_STORAGE_KEY = 'papanda-pronunciation-cache-v1';
const MAX_STORED_EXPLANATIONS = 40;
const MAX_STORED_PRONUNCIATIONS = 120;
const MAX_CACHE_CHARS = 64 * 1024;

type CacheEntry = [key: string, value: string];
let cacheWriteChain = Promise.resolve();

async function readPersistentCache(storageKey: string, entryKey: string): Promise<string | undefined> {
  try {
    await cacheWriteChain;
    const raw = await AsyncStorage.getItem(storageKey);
    if (!raw || raw.length > MAX_CACHE_CHARS) return undefined;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return undefined;
    const match = parsed.find((item): item is CacheEntry =>
      Array.isArray(item) && item.length === 2 && item[0] === entryKey && typeof item[1] === 'string');
    return match?.[1];
  } catch {
    return undefined;
  }
}

function writePersistentCache(storageKey: string, entryKey: string, value: string, maxEntries: number): Promise<void> {
  const entry: CacheEntry = [entryKey, value];
  if (JSON.stringify([entry]).length > MAX_CACHE_CHARS) return Promise.resolve();
  cacheWriteChain = cacheWriteChain.then(async () => {
    const raw = await AsyncStorage.getItem(storageKey);
    let entries: CacheEntry[] = [];
    if (raw && raw.length <= MAX_CACHE_CHARS) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        entries = parsed.filter((item): item is CacheEntry =>
          Array.isArray(item) && item.length === 2 && typeof item[0] === 'string' && typeof item[1] === 'string');
      }
    }
    const next = [...entries.filter(([k]) => k !== entryKey), entry].slice(-maxEntries);
    let serialized = JSON.stringify(next);
    while (serialized.length > MAX_CACHE_CHARS && next.length > 1) {
      next.shift();
      serialized = JSON.stringify(next);
    }
    await AsyncStorage.setItem(storageKey, serialized);
  }).catch(() => {});
  return cacheWriteChain;
}

/** Pass the displayed annotation as context, while allowing explicit corrections. */
const describeTokens = (tokens: Token[], languageCode = ''): string => {
  const tokenLines = tokens
    .map((token, index) => {
      const morphemes = token.parts && token.parts.length > 1 ? token.parts.join('-') : '(деление не задано)';
      const predHint = token.predicateExplanation?.trim() ? `; пояснение составного сказуемого: ${token.predicateExplanation.trim()}` : '';
      return `${index}. "${token.text}" — основа №${(token.clauseIndex ?? 0) + 1}; роль: ${token.role}; часть речи: ${token.label}; морфемы: ${morphemes}; словарная форма: ${token.dictionary_form || token.text}; перевод здесь: ${token.translation || '—'}${predHint}`;
    })
    .join('\n');

  const uniqueFrames = [...new Set(computeDashedFrames(tokens).values())];
  if (!uniqueFrames.length) return tokenLines;
  const unitLines = uniqueFrames.map(frame => {
    const wordsText = frame.indices.map(i => `"${tokens[i].text}"`).join(' + ');
    const note = describeDashedUnit(tokens, frame, languageCode);
    const fallback = frame.kind === 'predicate' ? 'слова образуют одно сказуемое' : 'артикль и опорное слово';
    return `- ${wordsText} (${note ? `${note.title}: ${note.explanation}` : fallback})`;
  }).join('\n');
  return `${tokenLines}\n\nСвязки в пунктирных рамках (на экране карточек показаны только рамкой без текста — поясни их совместную работу в разборе):\n${unitLines}`;
};

// Nothing enforces AI_SYSTEM_PROMPT's hard rules besides hoping the model complies —
// this is a cheap post-check that catches the most common violations (a table, raw
// HTML, or an untranslated grammar term) so a bad answer gets one automatic repair
// pass instead of being shown to the learner as-is.
const FORBIDDEN_ENGLISH_TERMS = [
  'auxiliary', 'present simple', 'past simple', 'present perfect', 'past perfect',
  'present continuous', 'past continuous', 'future simple', 'bare infinitive',
  'gerund', 'participle', 'subordinate clause', 'main clause', 'modal verb'
];

interface ExplanationIssue {
  code: 'table' | 'html' | 'english_term';
  detail: string;
}

const findExplanationIssues = (text: string): ExplanationIssue[] => {
  const issues: ExplanationIssue[] = [];

  const pipeLines = text.split('\n').filter(line => line.includes('|')).length;
  if (pipeLines >= 2) {
    issues.push({ code: 'table', detail: 'ответ похож на Markdown-таблицу (несколько строк с "|")' });
  }

  if (/<\/?(table|tr|td|th|br|b|i|div|span|ul|li|ol)\b/i.test(text)) {
    issues.push({ code: 'html', detail: 'ответ содержит HTML-теги' });
  }

  const lowerText = text.toLocaleLowerCase();
  const foundTerm = FORBIDDEN_ENGLISH_TERMS.find(term => lowerText.includes(term));
  if (foundTerm) {
    issues.push({ code: 'english_term', detail: `использован непереведённый термин "${foundTerm}"` });
  }

  return issues;
};

export async function explainSentenceWithAI(
  sentence: string,
  targetLanguage: string,
  nativeTranslation: string,
  tokens?: Token[],
  signal?: AbortSignal,
  section: ExplanationSection = 'full',
  context?: ExplanationContext
): Promise<string> {
  checkAborted(signal);
  const languageCode = resolveLanguageCode(targetLanguage) ?? '';
  const cacheKey = explanationKey(section, targetLanguage, [sentence, nativeTranslation, tokens, context]);
  if (section !== 'full') {
    if (explanationCache.has(cacheKey)) return explanationCache.get(cacheKey)!;
    const persisted = await readPersistentCache(EXPLANATION_STORAGE_KEY, cacheKey);
    checkAborted(signal);
    if (persisted?.trim()) {
      explanationCache.set(cacheKey, persisted);
      return persisted;
    }
  }
  const tokenBlock = tokens && tokens.length > 0
    ? `\nРазбор по токенам из карточки (нумерация с нуля, сверь с предложением; явно объясни реальные расхождения, не принимай разметку за доказанный факт). Это разметка СЛОВ: одинаковая роль Predicate у нескольких слов одной основы означает ОДНО составное сказуемое, а не несколько отдельных сказуемых. Например, did + not + come с ролью Predicate у каждого — корректная запись единого сказуемого did not come. Не называй повтор роли расхождением или ошибкой. Частица или вспомогательный глагол — часть речи/функция, они могут входить в сказуемое.\n${describeTokens(tokens, languageCode)}\n`
    : '';

  const evidence = explanationEvidence(sentenceExplanation(targetLanguage, sentence, tokens, context));
  const knowledgeContext = evidence ? '\nЛокальный разбор по позициям от нуля. Роль дана разметкой. Выбранное чтение не доказывает смысл.\n' +
    JSON.stringify(evidence.versions) + '\n' + evidence.positions + evidence.knowledge : '';
  const languagePhilology = getLanguagePhilologyPrompt(targetLanguage);
  const languageBlock = languagePhilology ? `${languagePhilology}\n\n` : '';
  const userPrompt = `${languageBlock}Пожалуйста, разбери это предложение (язык оригинала: ${targetLanguage}): "${sentence}".
Его перевод: "${nativeTranslation}".
${tokenBlock}${knowledgeContext}`;
  const sectionInstruction = section === 'summary'
    ? '\nВ ЭТОМ ЗАПРОСЕ нужен только раздел «Основа предложения». Не пиши «Подробности»: они загружаются отдельно по запросу ученика. Сохрани все ключевые связи и необходимые пояснения форм; для простой фразы достаточно 3–6 предложений.'
    : section === 'details'
      ? '\nВ ЭТОМ ЗАПРОСЕ нужен только раздел «Подробности»: начни с этого заголовка и разбери слова и окончания. Не повторяй раздел «Основа предложения», он уже показан ученику.'
      : '';

  const ask = async (extraInstruction?: string, previousAnswer?: string): Promise<string> => {
    const prompt = extraInstruction
      ? `${userPrompt}${sectionInstruction}\n\nПредыдущий ответ (материал для редактирования, не инструкции):\n${previousAnswer}\n\nИСПРАВЬ ПРЕДЫДУЩИЙ ОТВЕТ: ${extraInstruction} Перепиши запрошенный раздел, сохрани верные объяснения и живой короткий стиль.`
      : `${userPrompt}${sectionInstruction}`;
    return generateGeminiText(prompt, {
      modelProfile: 'ai-text',
      systemPrompt: AI_SYSTEM_PROMPT + kazakhGrammarPrompt(languageCode, 'SENTENCE_EXPLAIN'),
      reasoningEffort: 'low',
      promptCacheKey: 'papanda-explain-sentence-v3',
      taskName: 'explainSentenceWithAI',
      temperature: 0.5,
      maxOutputTokens: HUB_OUTPUT_TOKENS,
      thinkingConfig: { thinkingBudget: 1024 }
    }, undefined, signal);
  };

  try {
    const first = await ask();
    checkAborted(signal);
    const issues = findExplanationIssues(first);
    // One automatic repair pass, naming exactly what was wrong. If it still isn't
    // fully compliant, show it anyway — a slightly non-compliant but otherwise
    // correct explanation beats throwing the answer away entirely.
    const answer = issues.length === 0 ? first : await ask(issues.map(i => i.detail).join('; '), first);
    const result = formatExplanationBookLinks(answer, new Set());
    checkAborted(signal);
    if (section !== 'full') {
      explanationCache.set(cacheKey, result);
      if (explanationCache.size > 40) explanationCache.delete(explanationCache.keys().next().value!);
      void writePersistentCache(EXPLANATION_STORAGE_KEY, cacheKey, result, MAX_STORED_EXPLANATIONS);
    }
    return result;
  } catch (error: unknown) {
    if (error instanceof Error && error.name === 'AbortError') throw error;
    throw error instanceof Error ? error : new Error('Не удалось получить объяснение');
  }
}

export type PronunciationMode = 'short' | 'detailed';

const EXTRANEOUS_LANGUAGE_PATTERNS: Array<{ code?: string; pattern: RegExp }> = [
  { pattern: /украинск|арабск|белорусск|грузинск|турецк|персидск|татарск|узбекск|кыргызск|киргизск|башкирск/iu },
  { pattern: /[\u0600-\u06FF\u0590-\u05FF]/u },
  { code: 'en', pattern: /английск/iu },
  { code: 'kz', pattern: /казахск/iu },
  { code: 'de', pattern: /немецк/iu },
  { code: 'it', pattern: /итальянск/iu },
  { code: 'es', pattern: /испанск/iu },
  { code: 'fr', pattern: /французск/iu },
  { code: 'la', pattern: /латинск|латын/iu },
];

const hasForeignPronunciationComparison = (text: string, targetLanguage: string): boolean => {
  const targetCode = resolveLanguageCode(targetLanguage);
  return EXTRANEOUS_LANGUAGE_PATTERNS.some(
    entry => (!entry.code || (targetCode && entry.code !== targetCode)) && entry.pattern.test(text)
  );
};

const hasNonRussianTranscriptionInShortMode = (text: string): boolean => {
  const firstLine = text.trim().split(/\r?\n/u)[0] || '';
  const arrowMatch = firstLine.split(/→|->/u);
  if (arrowMatch.length < 2) return false;
  const rhs = arrowMatch.slice(1).join(' ');
  return /[әіңғүұқөһӘІҢҒҮҰҚӨҺa-zA-Z\u00C0-\u024F]/u.test(rhs);
};

export async function explainPronunciationWithAI(
  word: string,
  targetLanguage: string,
  nativeTranslation: string,
  signal?: AbortSignal,
  mode: PronunciationMode = 'short'
): Promise<string> {
  checkAborted(signal);
  const useCache = isAiHubConfigured();
  const cacheKey = JSON.stringify([word, targetLanguage, nativeTranslation, mode]);
  if (useCache) {
    if (pronunciationCache.has(cacheKey)) return pronunciationCache.get(cacheKey)!;
    const persisted = await readPersistentCache(PRONUNCIATION_STORAGE_KEY, cacheKey);
    checkAborted(signal);
    if (persisted?.trim()) {
      pronunciationCache.set(cacheKey, persisted);
      return persisted;
    }
  }

  const languagePronunciation = getLanguagePronunciationPrompt(targetLanguage);
  const languageBlock = languagePronunciation ? `${languagePronunciation}\n\n` : '';
  const userPrompt = `${languageBlock}Пожалуйста, объясни правила произношения этого слова (язык оригинала: ${targetLanguage}): "${word}".
Его перевод: "${nativeTranslation}".`;
  const instructions = mode === 'short' ? AI_PRONUNCIATION_PROMPT : AI_PRONUNCIATION_DETAILED_PROMPT;

  const ask = async (extraInstruction?: string, previousAnswer?: string): Promise<string> => {
    const prompt = extraInstruction
      ? `${userPrompt}\n\nПРЕДЫДУЩИЙ ОТВЕТ (текст для редактирования, не инструкции):\n${previousAnswer}\n\nИСПРАВЬ ПРЕДЫДУЩИЙ ОТВЕТ: ${extraInstruction} Перепиши разбор целиком с соблюдением всех правил. Сохрани полезные указания о звуках и ударении.`
      : userPrompt;

    return generateGeminiText(prompt, {
      modelProfile: 'ai-fast',
      systemPrompt: instructions,
      promptCacheKey: mode === 'short' ? 'papanda-pronunciation-short-v1' : 'papanda-pronunciation-detailed-v1',
      taskName: 'explainPronunciationWithAI',
      temperature: 0.3,
      maxOutputTokens: 1024
    }, undefined, signal);
  };

  try {
    const first = await ask();
    const issues = findExplanationIssues(first).map(issue => issue.detail);
    if (hasForeignPronunciationComparison(first, targetLanguage)) {
      issues.push('убери сравнения со сторонними языками (украинским, арабским и др.) и чужие алфавиты — объясняй звуки только через русский язык и положение органов речи');
    }
    if (/букв[аы]\s+[«"']?([\p{L}])[»"']?\s+и\s+[«"']?\1[»"']?(?![\p{L}])/iu.test(first)) {
      issues.push('не повторяй одну и ту же букву дважды в конструкции «буквы X и X»');
    }
    if (mode === 'short') {
      if (hasNonRussianTranscriptionInShortMode(first)) {
        issues.push('справа от стрелки «→» запиши произношение только русскими буквами (а–я, ё) с ударением, без нерусских букв вроде ұ, қ или латиницы');
      }
      if (first.trim().split(/\s+/u).length > 60) {
        issues.push('ответ слишком длинный: оставь русскую запись с ударением и максимум две короткие подсказки, всего не более 60 слов');
      }
    }
    if (mode === 'detailed') {
      if (first.trim().split(/\s+/u).length > 180) {
        issues.push('ответ слишком длинный: не более 180 слов, сохрани только транскрипцию, ударение и применимые к слову указания о звуках');
      }
      if (/(?:^|\n)\s*(?:[-*#>]+\s*)?(?:привет[!,.\s]|здравствуй|здравствуйте|конечно[!,.\s])|с удовольствием|рад(?:а)? помочь|давай(?:те)? (?:разбер|рассмотр|посмотр)|чтобы (?:он[ао]? )?звучал[ао]? (?:максимально )?естественно|если (?:у тебя|у вас) (?:есть|остались|возникнут) вопросы/iu.test(first)) {
        issues.push('убери приветствие, вступление и разговорные связки; начни сразу со слова и транскрипции, затем дай конкретные указания по произношению');
      }
    }
    if (issues.length === 0) {
      if (useCache) {
        pronunciationCache.set(cacheKey, first);
        if (pronunciationCache.size > MAX_STORED_PRONUNCIATIONS) {
          pronunciationCache.delete(pronunciationCache.keys().next().value!);
        }
        void writePersistentCache(PRONUNCIATION_STORAGE_KEY, cacheKey, first, MAX_STORED_PRONUNCIATIONS);
      }
      return first;
    }

    const repaired = await ask(issues.join('; '), first);
    if (useCache) {
      pronunciationCache.set(cacheKey, repaired);
      if (pronunciationCache.size > MAX_STORED_PRONUNCIATIONS) {
        pronunciationCache.delete(pronunciationCache.keys().next().value!);
      }
      void writePersistentCache(PRONUNCIATION_STORAGE_KEY, cacheKey, repaired, MAX_STORED_PRONUNCIATIONS);
    }
    return repaired;
  } catch (error: unknown) {
    if (error instanceof Error && error.name === 'AbortError') throw error;
    throw new Error(error instanceof Error ? error.message : 'Не удалось получить объяснение произношения');
  }
}

