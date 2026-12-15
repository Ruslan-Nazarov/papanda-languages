import { Sentence, SyntaxRole, Token } from '../models/types';
import type { DictionaryCandidate } from '../services/sentencePrompts';
import type { SentenceDraft, SentenceTask } from '../services/sentenceCurriculum';
import { countSentenceWords, makeGeneratedSentence } from './sentences';
import { abortableDelay } from '../services/generationControl';
import { AUXILIARY_VERB_GLOSS, formatArticleGloss, formatAuxiliaryGloss } from '../constants/sentencePresentation';
import { getTokenFormParts } from './tokenForms';
import { analyzeSentence, suspectObject, type SentenceAnalysis } from '../services/sentenceAnalysis';
import { repairKazakhCorpusCandidate } from './kazakhMorphosyntax';
import { isValidSyntaxLinks } from './syntaxLinks';
import { normalizeClauseLinkers, normalizePredicateChains } from './sentenceGroups';
import { formatPredicateExplanation, isItalianPastParticiple, isRussianActiveParticipleGloss } from './predicateForms';

const VALID_ROLES = new Set<SyntaxRole>(['Predicate', 'Subject', 'Attribute', 'Attribute_Subject', 'Object',
  'Attribute_Object', 'Circumstance', 'Adverbial', 'Conjunction', 'Preposition', 'Particle', 'Article', 'Other']);
const surface = (value: string) => value.normalize('NFC').replace(/[’‘]/gu, "'");
const normalize = (value: string) => surface(value).trim().toLocaleLowerCase().replace(/\s+/g, ' ');
const edgePunctuation = /^[.,;:!?¿¡"«»„“”()…—–]+|[.,;:!?¿¡"«»„“”()…—–]+$/gu;
const separator = /[\s.,;:!?¿¡"«»„“”()…—–]/u;
const ITALIAN_AVERE_FORMS = new Set(['ho', 'hai', 'ha', 'abbiamo', 'avete', 'hanno', 'avevo', 'avevi', 'aveva', 'avevamo', 'avevate', 'avevano']);
const ITALIAN_ESSERE_FORMS = new Set(['sono', 'sei', 'è', 'siamo', 'siete', 'ero', 'eri', 'era', 'eravamo', 'eravate', 'erano']);

function checkItalianCompoundGlosses(tokens: Token[]): string | undefined {
  for (const [index, auxiliary] of tokens.entries()) {
    const auxLemma = normalize(auxiliary.dictionary_form || '');
    const auxText = normalize(auxiliary.text);
    const isAvere = auxLemma === 'avere' || ITALIAN_AVERE_FORMS.has(auxText);
    const isEssere = !isAvere && (auxLemma === 'essere' || ITALIAN_ESSERE_FORMS.has(auxText));
    if (!isAvere && !isEssere) continue;
    let next = index + 1;
    let participle = tokens[next];
    while (participle && participle.clauseIndex === auxiliary.clauseIndex &&
      (participle.role === 'Circumstance' || participle.role === 'Adverbial')) {
      participle = tokens[++next];
    }
    if (!participle || participle.clauseIndex !== auxiliary.clauseIndex || !isItalianPastParticiple(participle, isEssere)) continue;
    const phrase = `«${auxiliary.text} ${participle.text}»`;
    if (auxiliary.role !== 'Predicate' || participle.role !== 'Predicate') {
      return `${phrase}: вспомогательный глагол и причастие входят в одно сказуемое.`;
    }
    if (isRussianActiveParticipleGloss(participle.translation)) {
      return `${phrase}: передайте действие и время составного сказуемого вместо отдельного русского причастия.`;
    }
    auxiliary.translation = AUXILIARY_VERB_GLOSS;
  }
  return undefined;
}

export const sentenceFingerprint = (label: string, text: string): string =>
  `${normalize(label)}:${normalize(text).replace(/[.,;:!?¿¡"«»„“”()]/gu, '').replace(/\s+/g, ' ').trim()}${text.includes('?') ? '?' : ''}`;

/** Compare surface spans, retaining word boundaries, apostrophes and hyphens.
 * Unlike stripping all whitespace, this cannot equate "a part" with "apart".
 */
export const tokensMatchSentence = (sentence: string, tokens: Pick<Token, 'text'>[]): boolean => {
  const source = surface(sentence);
  let cursor = 0;
  for (const token of tokens) {
    const text = surface(token.text);
    // Manual tokens retain punctuation; AI tokens normally omit it. Do not
    // skip an opening quote or ¿ when it is already part of the next token.
    while (cursor < source.length && separator.test(source[cursor]) && !source.startsWith(text, cursor)) cursor++;
    if (!text || /\s/u.test(text) || !source.startsWith(text, cursor)) return false;
    cursor += text.length;
    if (cursor < source.length && !separator.test(source[cursor]) && !text.endsWith("'")) return false;
  }
  while (cursor < source.length && separator.test(source[cursor])) cursor++;
  return cursor === source.length;
};

/** Match a headword or expression against actual surface/lemma sequences, not a
 * model's unverified dictionary_word reference. Lemma correctness needs review.
 */
export const findLemmaSpans = (tokens: Token[], lemma: string): number[][] => {
  const wanted = normalize(lemma).split(' ');
  const spans: number[][] = [];
  for (let i = 0; i <= tokens.length - wanted.length; i++) {
    if (wanted.every((part, j) => [tokens[i + j].text, tokens[i + j].dictionary_form || ''].some(form => normalize(form) === part))) {
      spans.push(wanted.map((_, j) => i + j));
    }
  }
  return spans;
};
export const findLemmaSpan = (tokens: Token[], lemma: string): number[] => findLemmaSpans(tokens, lemma)[0] || [];

/** A development may add detail, but cannot silently replace the participants
 * or predicate. This checks lexical continuity, not naturalness or grammar.
 * Keep the predicate's written form (tense/polarity) and all earlier details.
 * Compare other members by lemma to allow case changes in an expansion.
 */
export const preservesSentenceBasis = (base: Sentence, developed: Sentence): boolean => {
  for (const role of ['Subject', 'Predicate'] as const) {
    const identity = (word: Token) => normalize(role === 'Predicate' ? word.text : word.dictionary_form || word.text);
    const before = base.words.filter(word => word.role === role).map(identity);
    const after = developed.words.filter(word => word.role === role).map(identity);
    if (before.length !== after.length || before.some((lemma, index) => lemma !== after[index])) return false;
  }
  // A written predicate can keep its lemma and inflection while its sense
  // changes with a newly added complement (submit = yield vs file a document).
  // The Russian gloss supplied for the predicate is an inexpensive meaning
  // anchor; the later independent audit checks that both glosses are faithful.
  const predicateMeaning = (sentence: Sentence) => sentence.words.filter(word => word.role === 'Predicate')
    .map(word => normalize(word.translation)).join(' ');
  if (predicateMeaning(base) !== predicateMeaning(developed)) return false;
  const detailRoles = new Set<SyntaxRole>(['Attribute', 'Attribute_Subject', 'Attribute_Object', 'Object', 'Circumstance', 'Adverbial', 'Particle']);
  const detailKey = (word: Token) => `${word.role === 'Adverbial' ? 'Circumstance' : word.role}:${normalize(word.dictionary_form || word.text)}`;
  const remaining = developed.words.filter(word => detailRoles.has(word.role)).map(detailKey);
  for (const word of base.words.filter(word => detailRoles.has(word.role))) {
    const index = remaining.indexOf(detailKey(word));
    if (index < 0) return false;
    remaining.splice(index, 1);
  }
  return true;
};

export interface ValidationResult { sentences: Sentence[]; errors: string[] }
export interface GenerationValidationContext {
  tasks: SentenceTask[];
  drafts: SentenceDraft[];
  requiredWord?: string;
  analyses?: Map<string, SentenceAnalysis>;
  annotationSources?: Map<string, string>;
  corpus?: boolean;
}

interface IndexedHeadword { lemma: string; parts: string[]; order: number }
type DictionaryIndex = Map<string, IndexedHeadword[]>;

const indexDictionary = (dictionary: DictionaryCandidate[]): DictionaryIndex => {
  const index: DictionaryIndex = new Map();
  dictionary.forEach((entry, order) => {
    const parts = normalize(entry.lemma).split(' ');
    if (!parts[0]) return;
    const headwords = index.get(parts[0]) ?? [];
    headwords.push({ lemma: entry.lemma, parts, order });
    index.set(parts[0], headwords);
  });
  return index;
};

// Normalize each token once and inspect only headwords beginning with its form
// or lemma. Sorting the actual matches preserves longest-expression priority,
// dictionary order for ties, and every occurrence of an inflected expression.
const markDictionaryWords = (tokens: Token[], dictionary: DictionaryIndex) => {
  const forms = tokens.map(token => new Set([normalize(token.text), normalize(token.dictionary_form || '')]));
  const matches: { entry: IndexedHeadword; start: number }[] = [];
  forms.forEach((alternatives, start) => {
    for (const form of alternatives) {
      for (const entry of dictionary.get(form) ?? []) {
        if (start + entry.parts.length <= tokens.length && entry.parts.every((part, offset) => forms[start + offset].has(part))) {
          matches.push({ entry, start });
        }
      }
    }
  });
  matches.sort((a, b) => b.entry.parts.length - a.entry.parts.length || a.entry.order - b.entry.order || a.start - b.start);
  for (const { entry, start } of matches) {
    for (let offset = 0; offset < entry.parts.length; offset++) {
      const token = tokens[start + offset];
      if (!token.is_in_my_dict) { token.is_in_my_dict = true; token.dictionary_word = entry.lemma; }
    }
  }
};

const validateWithDictionaryIndex = (
  value: unknown, code: string, label: string, dictionary: DictionaryIndex, context?: GenerationValidationContext,
  acceptedTasks = new Set<string>(), indexOffset = 0,
): ValidationResult => {
  if (!Array.isArray(value)) return { sentences: [], errors: ['ИИ вернул данные не в виде массива.'] };
  const sentences: Sentence[] = [];
  const errors: string[] = [];
  for (const [index, original] of value.entries()) {
    const sourceIndices: number[] = [];
    const candidate = context?.corpus && code === 'kz' ? repairKazakhCorpusCandidate(original, sourceIndices) : original;
    const fail = (reason: string) => errors.push(`Предложение ${indexOffset + index + 1}: ${reason}`);
    if (!candidate || typeof candidate !== 'object' || typeof candidate.sentence !== 'string' ||
      !candidate.sentence.trim() || !Array.isArray(candidate.words) || !candidate.words.length) {
      fail('отсутствуют sentence или words.'); continue;
    }
    const task = context?.tasks.find(item => item.id === candidate.taskId);
    if (context) {
      const draft = context.drafts.find(item => item.taskId === candidate.taskId);
      if (!task || !draft || draft.sentence !== candidate.sentence || acceptedTasks.has(task.id)) {
        fail('разбор не соответствует исходному заданию или тексту.'); continue;
      }
      if (task.wordCount) {
        const count = countSentenceWords(candidate.sentence);
        const { min, max } = task.wordCount;
        if (min !== undefined && count < min) { fail(`${task.id}: нужно не меньше ${min} слов.`); continue; }
        if (max !== undefined && count > max) { fail(`${task.id}: нужно не больше ${max} слов.`); continue; }
      }
      if (candidate.review?.natural !== true || candidate.review?.taskFit !== true || candidate.review?.analysisReliable !== true) {
        fail(`${task.id}: фраза не прошла проверку естественности, задания или разбора.`); continue;
      }
      if (typeof candidate.literalTranslation !== 'string' || !candidate.literalTranslation.trim()) {
        fail(`${task.id}: отсутствует дословный перевод предложения.`); continue;
      }
    }
    let tokens: Token[] = [];
    let invalid = false;
    let issue: string | undefined;
    for (const raw of candidate.words) {
      if (!raw || typeof raw.text !== 'string' || !VALID_ROLES.has(raw.role)) { invalid = true; break; }
      const text = raw.text.trim().replace(edgePunctuation, '');
      if (!text || typeof raw.translation !== 'string' || (context && (!raw.translation.trim() ||
        typeof raw.label !== 'string' || !raw.label.trim() || typeof raw.dictionary_form !== 'string' || !raw.dictionary_form.trim()))) {
        invalid = true; break;
      }
      if ((context || raw.clauseIndex !== undefined) && (!Number.isSafeInteger(raw.clauseIndex) || raw.clauseIndex < 0)) { invalid = true; break; }
      // The trainer reveals predicate negation with the whole predicate.
      const role: SyntaxRole = code === 'it' && normalize(text) === 'non' && raw.role === 'Particle' ? 'Predicate' : raw.role;
      const parts = Array.isArray(raw.parts) && raw.parts.length > 0 && raw.parts.every((p: unknown) => typeof p === 'string' && p.trim()) &&
        surface(raw.parts.join('')) === surface(text) ? raw.parts : [text];
      if (context && code === 'kz' && parts !== raw.parts) {
        issue = `${task?.id}: «${text}» — parts не воспроизводят написанную форму.`;
        invalid = true;
        break;
      }
      const safeParts = getTokenFormParts({ ...raw, text, parts }, code);
      tokens.push({ text, label: typeof raw.label === 'string' ? raw.label : text, role, parts: safeParts,
        translation: formatAuxiliaryGloss(raw.translation), dictionary_form: typeof raw.dictionary_form === 'string' ? raw.dictionary_form.trim() : text,
        is_in_my_dict: false, dictionary_word: null, ...(raw.clauseIndex !== undefined ? { clauseIndex: raw.clauseIndex } : {}),
        ...(role === 'Predicate' && typeof raw.predicateExplanation === 'string' && raw.predicateExplanation.trim()
          ? { predicateExplanation: raw.predicateExplanation.trim() } : {}) });
    }
    if (invalid) { fail(issue ?? 'некорректные роли, перевод или номера частей предложения.'); continue; }
    // A model may start a "new clause" at a negation or auxiliary, which splits
    // one analytical predicate and hides its dashed frame. Repair it before the
    // clause checks and store the repaired annotation.
    tokens = normalizePredicateChains(normalizeClauseLinkers(tokens));
    if (!tokensMatchSentence(candidate.sentence, tokens)) { fail('токены не воспроизводят текст предложения.'); continue; }
    if (context && /\p{L}+-ли(?=$|[\s.,!?])/iu.test(candidate.literalTranslation)) {
      fail('частица «ли» в русском переводе пишется отдельно.'); continue;
    }
    if (context && code === 'kz' && task?.focus === 'question' && /\sли\s*\?$/iu.test(candidate.literalTranslation)) {
      fail('в нейтральном русском вопросе частица «ли» не ставится после всего повествовательного предложения.'); continue;
    }
    if (task && task.focus !== 'usage' && !task.allowAnyStructure && (task.focus === 'question') !== /\?/u.test(candidate.sentence)) {
      fail(`${task.id}: вопросительный знак не соответствует заданию.`); continue;
    }
    if (!tokens.some(token => token.role === 'Predicate')) { fail('нет сказуемого.'); continue; }
    if (code === 'it' && tokens.some((token, index) => {
      if (token.role !== 'Article') return false;
      const next = tokens[index + 1];
      return /^Pronoun$/iu.test(token.label) ||
        (next?.clauseIndex === token.clauseIndex && next?.role === 'Predicate' && /^Verb$/iu.test(next.label));
    })) {
      fail('итальянское местоимение ошибочно размечено как артикль; проверьте функцию слова в контексте.'); continue;
    }
    if (code === 'it') {
      const issue = checkItalianCompoundGlosses(tokens);
      if (issue) { fail(issue); continue; }
    }
    if (context && code === 'kz') {
      const isolatedNegativeParticiple = tokens.some((token, index) => token.role === 'Predicate' &&
        normalize(tokens[index + 1]?.text || '') === 'жоқ' &&
        /(?:вш|ш)(?:ий|ая|ее|ие|ей|его|их)$/iu.test(normalize(token.translation)));
      if (isolatedNegativeParticiple) {
        fail('отрицательная конструкция с «жоқ» разобрана как русское причастие вместо части сказуемого.'); continue;
      }
      // Preserve the trainer's neutral-order constraint. Literary variation goes to AUDIT.
      if (!task?.allowAnyStructure && tokens.some((_, i) => suspectObject(tokens, i))) {
        fail('проверьте позицию и падеж казахского дополнения либо роль части составного подлежащего.'); continue;
      }
    }
    if (tokens.some(token => token.clauseIndex !== undefined)) {
      const clauses = [...new Set(tokens.map(token => token.clauseIndex))].sort((a, b) => (a ?? -1) - (b ?? -1));
      if (clauses.some((clause, i) => clause !== i || !tokens.some(token => token.clauseIndex === clause && token.role === 'Predicate'))) {
        fail('каждая часть должна иметь сказуемое, номера частей — идти от нуля без пропусков.'); continue;
      }
      if (task && task.focus !== 'usage' && !task.allowAnyStructure && ((task.focus === 'complex') !== (clauses.length > 1))) {
        fail(`${task.id}: число грамматических основ не соответствует заданию.`); continue;
      }
    }
    const requiredRoles: Partial<Record<SentenceTask['focus'], SyntaxRole[]>> = {
      attribute: ['Attribute', 'Attribute_Subject', 'Attribute_Object'], object: ['Object'], circumstance: ['Circumstance', 'Adverbial'],
    };
    if (task && requiredRoles[task.focus] && !tokens.some(token => requiredRoles[task.focus]!.includes(token.role))) {
      fail(`${task.id}: отсутствует член предложения, который требуется найти.`); continue;
    }
    if (task?.id === 'task-1' && context?.requiredWord && !findLemmaSpan(tokens, context.requiredWord).length) {
      fail(`task-1: отсутствует запрошенное слово «${context.requiredWord}».`); continue;
    }
    if (context) {
      // Function words need grammatical explanations in the trainer. A model's
      // literal «этот», «один» or «делает» teaches the wrong lexical meaning.
      for (const [index, token] of tokens.entries()) {
        if (token.role === 'Article') {
          token.translation = formatArticleGloss(token.text, token.translation);

        }
        if (code === 'en' && ['do', 'does', 'did', 'have', 'has', 'had'].includes(normalize(token.text)) && token.role === 'Predicate' &&
          tokens.some((other, otherIndex) => otherIndex !== index && other.clauseIndex === token.clauseIndex &&
            other.role === 'Predicate' && /^(?:verb|participle|infinitive|gerund)\b/iu.test(other.label))) {
          token.translation = AUXILIARY_VERB_GLOSS;
        }
      }
    }
    const firstPredicateByClause = new Map<number | undefined, Token>();
    for (const token of tokens) {
      if (token.role !== 'Predicate') continue;
      const firstPredicate = firstPredicateByClause.get(token.clauseIndex);
      if (!firstPredicate) {
        firstPredicateByClause.set(token.clauseIndex, token);
      } else if (token.predicateExplanation && !firstPredicate.predicateExplanation) {
        firstPredicate.predicateExplanation = token.predicateExplanation;
        delete token.predicateExplanation;
      }
    }
    // Normalise the shown wording at storage time: bare foreign words become «quoted»,
    // Latin/Cyrillic homoglyphs and the «выражет»-type typo are repaired once for every
    // screen and for the AI context, not only in the trainer renderer.
    for (const [clauseIndex, token] of firstPredicateByClause) {
      if (!token.predicateExplanation) continue;
      const clauseForms = tokens.filter(other => other.clauseIndex === clauseIndex && other.role === 'Predicate');
      token.predicateExplanation = formatPredicateExplanation(token.predicateExplanation, clauseForms, code) || undefined;
      if (!token.predicateExplanation) delete token.predicateExplanation;
    }
    markDictionaryWords(tokens, dictionary);
    const words = normalizeClauseLinkers(tokens);
    const rawSyntaxLinks: unknown = candidate.syntaxLinks;
    const syntaxLinks = isValidSyntaxLinks(rawSyntaxLinks, words)
      ? rawSyntaxLinks.map(link => ({ ...link, status: 'proposed' as const })) : undefined;
    if (context?.analyses && task && code === 'kz') {
      const analysis = analyzeSentence({ taskId: task.id, sentence: candidate.sentence }, { words, syntaxLinks },
        context.analyses.get(task.id), sourceIndices.length ? sourceIndices.map(i => original.words[i]) : original.words,
        context.annotationSources?.get(task.id));
      if (rawSyntaxLinks !== undefined && !syntaxLinks) {
        analysis.findings.push({ kind: 'insufficient', reason: 'Невалидные индексы или структура связей исключены.' });
      }
      context.analyses.set(task.id, analysis);
      const violation = analysis.findings.find(f => f.kind === 'violation');
      if (violation) { fail(violation.reason); continue; }
    }
    sentences.push(makeGeneratedSentence({ language: label, sentence: context ? candidate.sentence : candidate.sentence.trim(), words,
      ...(syntaxLinks?.length ? { syntaxLinks } : {}),
      ...(context && task ? { literalTranslation: candidate.literalTranslation.trim(), learningGoal: task.goal, generationTaskId: task.id } : {}),
    }, code));
    if (task) acceptedTasks.add(task.id);
  }
  return { sentences, errors };
};

export const validateGeneratedSentences = (
  value: unknown, code: string, label: string, dictionary: DictionaryCandidate[], context?: GenerationValidationContext,
): ValidationResult => validateWithDictionaryIndex(value, code, label, indexDictionary(dictionary), context);

/** Let input, navigation and cancellation run between cards on the native JS thread. */
export const validateGeneratedSentencesAsync = async (
  value: unknown, code: string, label: string, dictionary: DictionaryCandidate[], context?: GenerationValidationContext,
  signal?: AbortSignal,
): Promise<ValidationResult> => {
  await abortableDelay(0, signal);
  const index = indexDictionary(dictionary);
  if (!Array.isArray(value)) return validateWithDictionaryIndex(value, code, label, index, context);
  const result: ValidationResult = { sentences: [], errors: [] };
  const acceptedTasks = new Set<string>();
  for (const [offset, candidate] of value.entries()) {
    await abortableDelay(0, signal);
    const checked = validateWithDictionaryIndex([candidate], code, label, index, context, acceptedTasks, offset);
    result.sentences.push(...checked.sentences);
    result.errors.push(...checked.errors);
  }
  return result;
};
