import { Word } from '../models/types';

export const getWordKey = (word: Word): string => word.eng || word.word || '';

/** Strip sentence punctuation at the edges without corrupting hyphens/apostrophes. */
export const cleanDictionaryForm = (value: string): string =>
  value.trim().replace(/^[.,;:!?¿¡"«»„“”()…—–]+|[.,;:!?¿¡"«»„“”()…—–]+$/gu, '').trim();

/**
 * Returns the translation of a word for a given language code.
 * Prioritizes user edits / custom translations stored in `word.translations[langCode]`
 * over static direct language properties (`word.it`, `word.de`, etc.).
 */
export const getWordTranslation = (word: Word | undefined | null, langCode: string): string => {
  if (!word) return '';

  // An explicitly cleared translation must stay empty. In particular, never
  // resurrect the stable `eng` persistence key after an English field is cleared.
  const translation = word.translations?.[langCode];
  if (typeof translation === 'string') return translation.trim();

  if (langCode === 'ru') {
    return (word.ru || '').trim();
  }

  if (langCode === 'en') {
    if (word.source_language) return word.source_language === 'en' ? (word.word || '').trim() : '';
    return (word.eng || word.word || '').trim();
  }

  const direct = word[langCode as keyof Word];
  if (typeof direct === 'string' && direct.trim()) {
    return direct.trim();
  }

  return '';
};

/** Match displayed forms first and then unambiguous original forms in the same language. */
export const buildWordLookup = (words: Word[], language: string, baseWords: readonly Word[] = []): Map<string, Word> => {
  const lookup = new Map<string, Word>();
  const formOf = (word: Word) => cleanDictionaryForm(getWordTranslation(word, language)).toLowerCase();
  for (const word of words) {
    const form = formOf(word);
    if (form && !lookup.has(form)) lookup.set(form, word);
  }
  const wordsByKey = new Map(words.map(word => [getWordKey(word), word]));
  const basesByKey = new Map(baseWords.map(word => [getWordKey(word), word]));
  const aliases = new Map<string, Word | null>();
  for (const [key, base] of basesByKey) {
    const word = wordsByKey.get(key);
    if (!word) continue;
    const original = formOf(base);
    if (original && !lookup.has(original) && formOf(word)) {
      aliases.set(original, aliases.has(original) ? null : word);
    }
  }
  for (const [form, word] of aliases) {
    if (word) lookup.set(form, word);
  }
  return lookup;
};

export type FrequencyTier = 'core' | 'common' | 'medium' | 'rare';

export interface FrequencyBand {
  tier: FrequencyTier;
  label: string;
  shortLabel: string;
}

export interface ResolvedWordFrequency {
  zipf: number;
  band: FrequencyBand;
  isEstimated: boolean;
}

export const getWordFrequency = (word: Word | undefined | null, langCode: string): number => {
  const val = word?.freq?.[langCode];
  return typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : 0;
};

export const getFrequencyBand = (zipf: number): FrequencyBand | null => {
  if (!Number.isFinite(zipf) || zipf <= 0) return null;
  if (zipf >= 5.0) return { tier: 'core', label: 'Топ-1000', shortLabel: 'Топ' };
  if (zipf >= 4.0) return { tier: 'common', label: 'Частое', shortLabel: 'Частое' };
  if (zipf >= 3.0) return { tier: 'medium', label: 'Среднее', shortLabel: 'Среднее' };
  return { tier: 'rare', label: 'Редкое', shortLabel: 'Редкое' };
};

export const getAverageWordFrequency = (word: Word | undefined | null, languages: readonly string[]): number => {
  if (!word?.freq) return 0;
  const values = languages.map(lang => getWordFrequency(word, lang)).filter(v => v > 0);
  if (values.length === 0) return 0;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
};

/**
 * Resolves exact Zipf frequency for `langCode`, falling back to the cross-language
 * average when a language (e.g. `kz` or `la` outside top-5000) has no direct score.
 */
export const resolveWordFrequency = (
  word: Word | undefined | null,
  langCode: string,
): ResolvedWordFrequency | null => {
  const exact = getWordFrequency(word, langCode);
  if (exact > 0) {
    const band = getFrequencyBand(exact);
    return band ? { zipf: exact, band, isEstimated: false } : null;
  }
  if (!word?.freq) return null;
  const fallback = getAverageWordFrequency(word, Object.keys(word.freq));
  if (fallback <= 0) return null;
  const rounded = Math.round(fallback * 10) / 10;
  const band = getFrequencyBand(rounded);
  return band ? { zipf: rounded, band, isEstimated: true } : null;
};

export const formatZipfScore = (zipf: number, isEstimated = false): string =>
  `${isEstimated ? '~' : ''}${zipf.toFixed(1)}`;

export const formatZipfPerMillion = (zipf: number): string => {
  if (!Number.isFinite(zipf) || zipf <= 0) return '—';
  const perMillion = Math.pow(10, zipf - 3);
  if (perMillion >= 1000) {
    const thousands = Math.round(perMillion / 100) / 10;
    return `~${String(thousands).replace(/\.0$/, '')} тыс. на 1 млн слов`;
  }
  if (perMillion >= 10) return `~${Math.round(perMillion)} на 1 млн слов`;
  if (perMillion >= 1) return `~${perMillion.toFixed(1).replace(/\.0$/, '')} на 1 млн слов`;
  return `~${perMillion.toFixed(2).replace(/0$/, '')} на 1 млн слов`;
};

export const formatZipfOneInN = (zipf: number): string => {
  if (!Number.isFinite(zipf) || zipf <= 0) return '—';
  const oneIn = Math.pow(10, 9 - zipf);
  if (oneIn < 1000) return `~1 из ${Math.max(1, Math.round(oneIn))} слов`;
  if (oneIn < 1_000_000) return `~1 из ${Math.round(oneIn / 1000)} тыс. слов`;
  return `~1 из ${(oneIn / 1_000_000).toFixed(1).replace(/\.0$/, '')} млн слов`;
};
