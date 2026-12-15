import { CURRENT_DICT_VERSION, type PersistedProgress, type UserWordProgress } from './progressTypes';
import { getWordKey } from '../utils/words';
import type { Sentence } from '../models/types';
import { AUXILIARY_VERB_GLOSS, isAuxiliaryGloss } from '../constants/sentencePresentation';
import { mergeSentences } from './catalog';
import { sentenceFingerprint, tokensMatchSentence } from '../utils/sentenceValidation';
import { isItalianCompoundAuxiliary, isItalianPastParticiple, isRussianActiveParticipleGloss, repairRussianParticipleGloss, formatPredicateExplanation } from '../utils/predicateForms';
import { resolveLanguageCode } from '../services/aiPrompt';
import { isValidSyntaxLinks } from '../utils/syntaxLinks';

function repairItalianCompoundCard(card: Sentence) {
  for (const token of card.words) {
    if (token.role === 'Particle' && token.text.trim().toLocaleLowerCase() === 'non' &&
      card.words.some(other => other.clauseIndex === token.clauseIndex && other.role === 'Predicate')) {
      token.role = 'Predicate';
    }
  }
  for (const [index, auxiliary] of card.words.entries()) {
    if (!isItalianCompoundAuxiliary(auxiliary)) continue;
    let next = index + 1;
    let participle = card.words[next];
    while (participle && participle.clauseIndex === auxiliary.clauseIndex &&
      (participle.role === 'Circumstance' || participle.role === 'Adverbial')) {
      participle = card.words[++next];
    }
    if (!participle || participle.clauseIndex !== auxiliary.clauseIndex) continue;
    if (!isItalianPastParticiple(participle) && !isRussianActiveParticipleGloss(participle.translation)) continue;
    if (/^(?:имеет|есть|является|был|была|было|были|будет|будут)$/iu.test(auxiliary.translation.trim()) ||
      isAuxiliaryGloss(auxiliary.translation)) {
      auxiliary.translation = AUXILIARY_VERB_GLOSS;
    }
    if (isRussianActiveParticipleGloss(participle.translation)) {
      participle.translation = repairRussianParticipleGloss(participle.translation, card.literalTranslation);
    }
  }
}

/** Applies the same wording repair as the trainer to cached cards, so notes saved
 * before the fix no longer show bare «Ha выражет …» or mixed-script text. */
function repairPredicateExplanations(card: Sentence) {
  const code = resolveLanguageCode(card.language);
  if (!code) return;
  const firstPredicateByClause = new Map<number | undefined, Sentence['words'][number]>();
  for (const token of card.words) {
    if (token.role !== 'Predicate') continue;
    const first = firstPredicateByClause.get(token.clauseIndex);
    if (!first) {
      firstPredicateByClause.set(token.clauseIndex, token);
    } else if (token.predicateExplanation && !first.predicateExplanation) {
      first.predicateExplanation = token.predicateExplanation;
      delete token.predicateExplanation;
    }
  }
  for (const [clauseIndex, token] of firstPredicateByClause) {
    if (!token.predicateExplanation) continue;
    const clauseForms = card.words.filter(other => other.clauseIndex === clauseIndex && other.role === 'Predicate');
    const repaired = formatPredicateExplanation(token.predicateExplanation, clauseForms, code);
    if (repaired) token.predicateExplanation = repaired;
    else delete token.predicateExplanation;
  }
}

/** True when each token occurs in the sentence in order, so the annotation may be
 * partial but still belongs to this text. Distinguishes an incomplete token list
 * from tokens copied over from a different sentence. */
function tokensAppearInSentence(sentence: string, tokens: Sentence['words']): boolean {
  const source = sentence.normalize('NFC').replace(/[’‘]/gu, "'").toLocaleLowerCase();
  let cursor = 0;
  for (const token of tokens) {
    const text = token.text.normalize('NFC').replace(/[’‘]/gu, "'").trim().toLocaleLowerCase();
    if (!text) continue;
    let found = source.indexOf(text, cursor);
    while (found >= 0 && ((/\p{L}/u.test(source[found - 1] ?? '') || /\p{L}/u.test(source[found + text.length] ?? '')))) {
      found = source.indexOf(text, found + 1);
    }
    if (found < 0) return false;
    cursor = found + text.length;
  }
  return true;
}

/** Older AI batches sometimes stored a sentence string from a different draft than
 * the one their tokens annotate, so the trainer showed two unrelated sentences at
 * once. Every screen derives its cards from the token list, so rebuild the text
 * from it instead of keeping the stale string. */
function repairCardText(card: Sentence) {
  if (tokensMatchSentence(card.sentence, card.words)) return;
  if (tokensAppearInSentence(card.sentence, card.words)) return;
  let text = '';
  for (const part of card.words.map(word => word.text.trim()).filter(Boolean)) {
    text = text && !text.endsWith("'") ? `${text} ${part}` : text + part;
  }
  if (!text) return;
  const ending = card.sentence.trim().match(/[.!?…]$/u)?.[0] ?? '';
  card.sentence = /[.!?…]$/u.test(text) ? text : `${text}${ending}`;
}

/** The removed empty-key row was a duplicate of blind. Never discard its progress. */
export function migrateProgress(progress: PersistedProgress & { sentenceReports?: Record<string, { sentence: Sentence }> }): PersistedProgress {
  for (const analysis of progress.sentenceAnalyses) {
    progress.studiedSentences[sentenceFingerprint(analysis.language, analysis.sentence)] = true;
  }
  // Restore previously hidden cards, including generated cards evicted from the cache.
  // Current edits take precedence over the older snapshot saved with a report.
  const cards = mergeSentences(progress.customSentences, progress.generatedSentences);
  const ids = new Set(cards.map(card => card.id));
  const fingerprints = new Set(cards.map(card => sentenceFingerprint(card.language, card.sentence)));
  for (const { sentence } of Object.values(progress.sentenceReports ?? {})) {
    const fingerprint = sentenceFingerprint(sentence.language, sentence.sentence);
    if (ids.has(sentence.id) || fingerprints.has(fingerprint)) continue;
    progress.customSentences.push(sentence);
    ids.add(sentence.id);
    fingerprints.add(fingerprint);
  }
  delete progress.sentenceReports;
  // Repair reviewed glosses on cached AI cards, including restored reports.
  for (const card of [...progress.generatedSentences, ...progress.customSentences.filter(card => card.source === 'generated')]) {
    const originalText = card.sentence;
    const fingerprint = sentenceFingerprint(card.language, card.sentence);
    if (fingerprint === 'italiano:il treno non parte') {
      if (card.literalTranslation === 'Поезд не отправляется.') card.literalTranslation = 'Поезд не отходит.';
      const verb = card.words.find(token => token.text === 'parte' && token.translation === 'отправляется');
      if (verb) verb.translation = 'отходит';
    }
    if (fingerprint.startsWith('italiano:')) {
      repairItalianCompoundCard(card);
    }
    for (const token of card.words) {
      if (isAuxiliaryGloss(token.translation)) token.translation = AUXILIARY_VERB_GLOSS;
    }
    repairPredicateExplanations(card);
    repairCardText(card);
    if (card.sentence !== originalText) {
      delete card.syntaxLinks;
      delete card.corpusSource;
    }
  }
  for (const card of [...progress.generatedSentences, ...progress.customSentences]) {
    if (card.syntaxLinks !== undefined && !isValidSyntaxLinks(card.syntaxLinks, card.words)) delete card.syntaxLinks;
  }
  const legacy = progress.userWordProgress[''];
  if (legacy) {
    const current = progress.userWordProgress.blind ?? {};
    const merged: UserWordProgress = { ...legacy, ...current,
      count: Math.max(legacy.count ?? 0, current.count ?? 0),
      knowledge_stats: { ...legacy.knowledge_stats, ...current.knowledge_stats },
      show_stats: { ...legacy.show_stats },
      last_shown_by_lang: { ...legacy.last_shown_by_lang },
      custom_translations: { ...legacy.custom_translations, ...current.custom_translations },
      snoozed_until_by_lang: { ...legacy.snoozed_until_by_lang, ...current.snoozed_until_by_lang },
    };
    for (const [lang, count] of Object.entries(current.show_stats ?? {})) merged.show_stats![lang] = Math.max(count, merged.show_stats![lang] ?? 0);
    for (const [lang, stamp] of Object.entries(current.last_shown_by_lang ?? {})) {
      if (Date.parse(stamp) > Date.parse(merged.last_shown_by_lang![lang] ?? '') || !merged.last_shown_by_lang![lang]) merged.last_shown_by_lang![lang] = stamp;
    }
    merged.last_shown = [legacy.last_shown, current.last_shown].filter((s): s is string => Boolean(s)).sort((a,b)=>Date.parse(b)-Date.parse(a))[0];
    progress.userWordProgress = { ...progress.userWordProgress, blind: merged };
    delete progress.userWordProgress[''];
  }
  // Drop stale AI verification flags created before the dictionary cleanup.
  for (const wordProgress of Object.values(progress.userWordProgress)) {
    if (wordProgress.ai_verification && (wordProgress.ai_verification.dictVersion ?? 1) < CURRENT_DICT_VERSION) {
      delete wordProgress.ai_verification;
    }
  }
  // A single canonical custom definition per key; later backup entries win.
  progress.customWords = [...new Map(progress.customWords.map(word => [getWordKey(word), word])).values()];
  return progress;
}
