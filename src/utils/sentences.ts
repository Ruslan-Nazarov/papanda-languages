import type { Sentence, Token } from '../models/types';
import { LANGUAGES } from '../constants/languages';
import { cleanDictionaryForm } from './words';

export const SHORT_SENTENCE_MAX_WORDS = 5;
export const countSentenceWords = (text: string): number =>
  text.split(/\s+/u).filter(word => /[\p{L}\p{N}]/u.test(word)).length;

let sequence = 0;
/** A saved Workshop step becomes an independent card; its linguistic data stays intact. */
export const asManualSentence = (sentence: Sentence): Sentence => {
  const saved = { ...sentence, source: 'manual' as const };
  delete saved.generationBatchId;
  delete saved.generationSource;
  delete saved.chainStep;
  return saved;
};

export const makeGeneratedSentence = (sentence: Omit<Sentence, 'id' | 'source'>, languageCode: string): Sentence => {
  const createdAt = Date.now();
  return { ...sentence, id: `generated_${languageCode}_${createdAt}_${++sequence}`, source: 'generated', createdAt };
};

/** Manual changes invalidate the audited chain and morphology they came from. */
export function prepareSentenceEdit(original: Sentence | undefined, next: Sentence, id: string): Sentence {
  const textChanged = original?.sentence.trim() !== next.sentence.trim() || original?.language !== next.language;
  return { ...next, id, source: 'manual', markerHints: undefined, syntaxLinks: undefined,
    generationTaskId: undefined, generationBatchId: undefined, generationSource: undefined, chainStep: undefined,
    learningGoal: undefined,
    ...(textChanged ? { literalTranslation: undefined, corpusSource: undefined } : {}),
  };
}

const normalizeWordToken = (value: string): string =>
  cleanDictionaryForm(value).normalize('NFC').replace(/[’‘]/gu, "'").toLocaleLowerCase().replace(/\s+/g, ' ');

const tokenMatchesWordPart = (token: Token, part: string): boolean =>
  [token.text, token.dictionary_form || '', token.dictionary_word || ''].some(
    form => Boolean(form) && normalizeWordToken(form) === part
  );

const sentenceContainsWordForm = (sentence: Sentence, variant: string): boolean => {
  const wanted = normalizeWordToken(variant).split(' ').filter(Boolean);
  if (!wanted.length || !sentence.words?.length) return false;
  for (let i = 0; i <= sentence.words.length - wanted.length; i++) {
    if (wanted.every((part, j) => tokenMatchesWordPart(sentence.words[i + j], part))) {
      return true;
    }
  }
  return false;
};

/** Find cached sentences in the given language that contain the word form (surface or lemma). */
export function findCachedSentencesForWord(
  cachedSentences: readonly Sentence[],
  langCode: string,
  wordForm: string
): Sentence[] {
  const trimmed = wordForm.trim();
  if (!trimmed || !cachedSentences.length) return [];

  const langObj = LANGUAGES.find(l => l.code === langCode);
  const langLabelLower = langObj?.label.toLowerCase();
  const langCodeLower = langCode.toLowerCase();

  const variants = Array.from(
    new Set(
      [trimmed, ...trimmed.split(/[,/;]/)]
        .map(v => v.trim())
        .filter(Boolean)
    )
  );

  return cachedSentences
    .filter(sentence => {
      const sentenceLang = sentence.language?.toLowerCase() || '';
      const langMatches = langLabelLower
        ? sentenceLang.includes(langLabelLower)
        : sentenceLang === langCodeLower;
      if (!langMatches) return false;
      return variants.some(variant => sentenceContainsWordForm(sentence, variant));
    })
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
}
