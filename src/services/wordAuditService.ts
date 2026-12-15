import { abortError, checkAborted, generationContext } from './generationControl';
import { parseWordAudit } from '../utils/wordAudit';
import { Word } from '../models/types';
import { useStore, WordAiVerification } from '../store/useStore';
import { CURRENT_DICT_VERSION } from '../store/progressTypes';
import { generateGeminiText, isGeminiConfigured } from './geminiClient';
import { LANGUAGES } from '../constants/languages';
import { getWordTranslation } from '../utils/words';

const auditInput = (word: Word, languages: string[]) => JSON.stringify([
  word.ru, word.meaning, languages.map(lang => [lang, getWordTranslation(word, lang)]),
]);

/**
 * Validates active translations of a word against Russian meaning using Gemini.
 */
export async function auditWordTranslations(
  word: Word,
  activeLanguages: string[],
  signal?: AbortSignal,
  throwOnError = false
): Promise<WordAiVerification | null> {
  if (!isGeminiConfigured()) {
    if (throwOnError) throw new Error('ИИ-проверка сейчас недоступна: сервис ИИ не настроен.');
    return null;
  }

  const validActiveTranslations = activeLanguages
    .map(langCode => {
      const translation = getWordTranslation(word, langCode);
      const langObj = LANGUAGES.find(l => l.code === langCode);
      return {
        langCode,
        langName: langObj?.label || langCode.toUpperCase(),
        translation: translation?.trim()
      };
    })
    .filter(t => Boolean(t.translation));

  if (validActiveTranslations.length === 0) {
    if (throwOnError) throw new Error('Нет переводов для проверки на выбранных языках.');
    return null;
  }

  const russianWord = word.ru || word.word || '';
  if (!russianWord) {
    if (throwOnError) throw new Error('Слово на русском языке не заполнено.');
    return null;
  }

  const prompt = `Ты — эксперт-лингвист и лексикограф. Проверь правильность написания и перевода слова с русского языка на иностранные языки.
Слово на русском: "${russianWord}"
${word.meaning ? `Контекст / пояснение: "${word.meaning}"` : ''}

Переводы для проверки:
${validActiveTranslations.map(t => `- ${t.langName} (код: ${t.langCode}): "${t.translation}"`).join('\n')}

Критерии проверки:
1. Правильно ли написано русское слово (нет ли орфографических ошибок)? Если в русском слове ошибка или опечатка, укажи замечание с кодом "lang": "ru".
2. Соответствует ли каждый иностранный перевод русскому значению (с учётом контекста)?
3. Нет ли явных опечаток или искажений в иностранных переводах (включая диакритику и буквы алфавита)?
4. Является ли форма начальной словарной формой (инфинитив для глаголов, им. падеж ед. число для сущ.)?

Ответь строго в формате JSON:
{
  "isValid": true | false,
  "issues": [
    {
      "lang": "код языка (например ru, kz, it, de, es, fr)",
      "issue": "краткое описание проблемы на русском (до 10 слов)",
      "suggestion": "рекомендуемый правильный вариант"
    }
  ]
}
Если слово и все переводы верны, верни строго: {"isValid": true, "issues": []}`;

  try {
    const text = await generateGeminiText(prompt, {
      modelProfile: 'ai-fast',
      taskName: 'auditWordTranslations',
      temperature: 0.1,
      maxOutputTokens: 1024,
      responseMimeType: 'application/json',
      thinkingConfig: { thinkingBudget: 256 }
    }, undefined, signal);

    const verification = parseWordAudit(JSON.parse(text));
    return verification ? { ...verification, checkedLanguages: validActiveTranslations.map(item => item.langCode), dictVersion: CURRENT_DICT_VERSION } : null;
  } catch (err) {
    if (throwOnError) throw err;
    // Background audit should fail silently
    console.warn('[WordAudit] Check error:', err);
    return null;
  }
}

/**
 * Manually requests an audit for a specific word, updating the store and returning the verification.
 */
export async function auditWordManually(
  word: Word,
  activeLanguages: string[],
  signal?: AbortSignal
): Promise<WordAiVerification> {
  const context = generationContext('word-audit');
  const revision = useStore.getState().progressRevision;
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  context.signal.addEventListener('abort', abort, { once: true });
  if (signal?.aborted || context.signal.aborted) abort();
  const key = word.eng || word.word || '';
  const input = auditInput(word, activeLanguages);
  try {
    checkAborted(controller.signal);
    const verification = await auditWordTranslations(word, activeLanguages, controller.signal, true);
    checkAborted(controller.signal);
    const state = useStore.getState();
    const current = state.words.find(item => (item.eng || item.word) === key);
    // Edits and restored profiles invalidate the result, even if a backend ignores abort.
    if (state.progressRevision !== revision || !current || auditInput(current, activeLanguages) !== input) throw abortError();
    if (!verification) throw new Error('Не удалось получить результат проверки от ИИ.');
    state.setWordAiVerification(key, verification);
    return verification;
  } finally {
    signal?.removeEventListener('abort', abort);
    context.signal.removeEventListener('abort', abort);
  }
}

/**
 * Background word auditing is disabled to prevent silent token consumption
 * against AI Hub Cloud quotas; manual auditing via auditWordManually remains active.
 */
export async function auditNextWordInBackground(): Promise<void> {
  return;
}
