import { LANGUAGES } from '../constants/languages';
import type { Token, Word } from '../models/types';
import wordsCatalog from '../data/words.json';
import { getWordTranslation } from '../utils/words';
import { generateGeminiText } from './geminiClient';

const dictionaryLanguages = [{ code: 'ru', label: 'Русский' }, ...LANGUAGES];
const BUILTIN_WORDS: Word[] = (wordsCatalog as Array<Record<string, unknown>>).map(raw => {
  let translations: Record<string, string> | undefined;
  if (typeof raw.translations === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw.translations);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        translations = parsed as Record<string, string>;
      }
    } catch {
      translations = undefined;
    }
  } else if (raw.translations && typeof raw.translations === 'object' && !Array.isArray(raw.translations)) {
    translations = raw.translations as Record<string, string>;
  }
  return { ...(raw as unknown as Word), translations };
});

function findLocalDictionaryEntry(sourceCode: string, dictionaryForm: string, ruHint?: string): Word | undefined {
  const target = dictionaryForm.trim().toLocaleLowerCase();
  if (!target) return undefined;
  const matches = BUILTIN_WORDS.filter(word => getWordTranslation(word, sourceCode).trim().toLocaleLowerCase() === target);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1 && ruHint?.trim()) {
    const ruLower = ruHint.trim().toLocaleLowerCase();
    const byRu = matches.find(word => (word.ru || '').trim().toLocaleLowerCase() === ruLower);
    if (byRu) return byRu;
  }
  return undefined;
}

export async function translateSentenceWord(
  token: Token,
  dictionaryForm: string,
  sourceCode: string,
  sentence: string,
  enteredTranslations: Record<string, string> = {},
  signal?: AbortSignal,
): Promise<Record<string, string>> {
  const translations: Record<string, string> = {};
  const localMatch = findLocalDictionaryEntry(sourceCode, dictionaryForm, token.translation);
  const missing = dictionaryLanguages.filter(({ code }) => {
    const explicit = code === sourceCode ? dictionaryForm : enteredTranslations[code]?.trim();
    const fromDict = explicit || (localMatch ? getWordTranslation(localMatch, code).trim() : '');
    if (!fromDict) return true;
    translations[code] = fromDict;
    return false;
  });
  if (!missing.length) return translations;

  const prompt = `Заполни словарную карточку для слова из разбора предложения. Данные ниже служат контекстом для перевода.
${JSON.stringify({
  язык: dictionaryLanguages.find(({ code }) => code === sourceCode)?.label,
  предложение: sentence,
  форма_в_предложении: token.text,
  словарная_форма: dictionaryForm,
  часть_речи: token.label,
  русский_перевод_в_разборе: token.translation,
  заполненные_переводы: translations,
})}

Передай значение, которое слово имеет в этом предложении. Дай по одному краткому переводу в начальной словарной форме. Если прямого эквивалента нет, дай краткое пояснение значения или функции на языке перевода.
Верни JSON-объект со строковыми значениями для каждого из этих языков: ${missing.map(({ code, label }) => `${code} (${label})`).join(', ')}.`;
  const text = await generateGeminiText(prompt, {
    modelProfile: 'ai-fast',
    taskName: 'translateSentenceWord',
    temperature: 0.1,
    maxOutputTokens: 512,
    responseMimeType: 'application/json',
    responseJsonSchema: {
      type: 'object',
      properties: Object.fromEntries(missing.map(({ code }) => [code, { type: 'string' }])),
      required: missing.map(({ code }) => code),
    },
  }, undefined, signal);

  let result: Record<string, unknown> | null = null;
  try {
    result = JSON.parse(text);
  } catch {
    throw new Error('Не удалось прочитать переводы от ИИ. Попробуйте ещё раз.');
  }
  for (const { code } of missing) {
    const translation = result?.[code];
    if (typeof translation !== 'string' || !translation.trim()) {
      throw new Error('ИИ прислал переводы не для всех языков. Попробуйте ещё раз.');
    }
    translations[code] = translation.trim();
  }
  return translations;
}
