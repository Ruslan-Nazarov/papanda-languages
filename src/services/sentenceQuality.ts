import type { Sentence } from '../models/types';
import type { SentenceTask } from './sentenceCurriculum';
import { getLanguagePrompt } from './sentencePrompts';
import { AUXILIARY_VERB_GLOSS } from '../constants/sentencePresentation';
import { analyzeSentence, analysisPrompt, auditChecks, type SentenceAnalysis } from './sentenceAnalysis';
import { contextualKnowledge } from './grammarKnowledge';
import { kazakhGrammarPrompt } from './kazakhGrammarPrompts';
import { AiHubFatalError } from './aiHubClient';

export { HUB_OUTPUT_TOKENS } from './aiHubClient';

export function failureKind(error: unknown) {
  if (error instanceof Error && error.name === 'AbortError') return 'cancelled';
  if (error instanceof SyntaxError || (error instanceof AiHubFatalError &&
    ['INVALID_STRUCTURED_RESPONSE', 'INCOMPLETE_RESPONSE', 'EMPTY_RESPONSE', 'RESPONSE_NOT_COMPLETED'].includes(error.code ?? ''))) return 'protocol';
  return 'provider';
}

const CHECKS = ['natural', 'translation', 'roles', 'morphology', 'chain'] as const;
type Check = typeof CHECKS[number];

export interface QualityVerdict { taskId: string; passed: boolean; kind: 'passed' | 'protocol' | 'rejected' | 'insufficient'; reason: string }

export const QUALITY_VERDICT_SCHEMA = {
  type: 'array', items: { type: 'object', properties: {
    taskId: { type: 'string' },
    natural: { type: 'boolean' }, translation: { type: 'boolean' },
    roles: { type: 'boolean' }, morphology: { type: 'boolean' }, chain: { type: 'boolean' },
    reason: { type: 'string' },
  }, required: ['taskId', ...CHECKS, 'reason'] },
};

/** A separate pass sees the finished card, without the annotation model's own
 * review booleans or its original instructions. It can judge relations between
 * source, translation, roles and neighboring sentences as a single artifact.
 */
export const buildSentenceQualityPrompt = (
  code: string, tasks: SentenceTask[], proposed: Sentence[], accepted: Sentence[],
  analyses?: Map<string, SentenceAnalysis>,
): string => {
  const local = code !== 'kz' ? [] : proposed.map((card, i) => {
    const taskId = card.generationTaskId ?? String(i);
    const result = analyses?.get(taskId);
    return result?.sentence === card.sentence ? result : analyzeSentence({ taskId, sentence: card.sentence }, card);
  });
  return `AUDIT_SENTENCE_CARDS
You are checking finished language-learning cards. You did not compose or annotate them. Be skeptical: a fluent-looking source can have a wrong translation or analysis. Return ONLY a JSON array with one verdict per CANDIDATE, in the requested schema. Do not rewrite cards. A missing or malformed verdict causes rejection.
LANGUAGE: ${getLanguagePrompt(code).label} (${code})
${getLanguagePrompt(code).grammar}${kazakhGrammarPrompt(code, 'AUDIT')}${code === 'kz' ? contextualKnowledge(tasks.filter(t => local.some(a => a.taskId === t.id)), local) + analysisPrompt(local) : ''}
For each card judge independently:
natural: Is the source a grammatical, idiomatic, plausible complete utterance in a neutral context? Reject forced collocations, missing obligatory complements/articles and invented causal links. In a causal sentence, the second clause must actually explain the first rather than give its result.
translation: Is the WHOLE Russian sentence grammatical and faithful to every source phrase? Reject added or omitted participants, attributes, negation or tense; reject wrong agreement. Preserve source member order only when Russian remains grammatical. A neutral yes/no question should have natural Russian question order, not mechanically put «ли» after a whole declarative sentence. Token glosses may explain a construction but cannot excuse a wrong whole-sentence translation.
Check the predicate in both the sentence translation and the token glosses. Prefer the closest grammatical equivalent. Reject avoidable changes in voice, in who performs or undergoes the action, or in the verb's contextual meaning. Judge Russian -ся by its function in context. Reject any token gloss whose lexical meaning contradicts the source lemma or the scene, even when the sentence and its whole translation look fluent (for example a dog's barking action glossed «полагать»).
When predicateExplanation is present, require correct Russian with no typos, truncated words or mixed Latin/Cyrillic letters; every source-language word must be inside «...» and must not stand bare in a Russian clause. Its joint meaning must translate the whole predicate in this context (not an approximate or unrelated verb), and its account of each form must be accurate. Reject a bare auxiliary, a garbled phrase like «На выражет прошедшее время», or a claim that a present-tense auxiliary expresses the past by itself.
${code === 'it' ? `Check Italian compound tenses (both avere and essere) as a whole and then inspect each token gloss separately. Reject a lexical gloss for auxiliary avere/essere or an isolated Russian participle where the construction expresses a finite action. In non ha telefonato, expect «не», «${AUXILIARY_VERB_GLOSS}» (or «вспомогательный глагол»), «позвонил»; in è partito, expect «${AUXILIARY_VERB_GLOSS}» (or «вспомогательный глагол»), «отправился», even if the full translation is already correct. Distinguish lexical possession (Ha un libro) and copular predicative adjectives/nouns (È stanco, È un medico) from compound tenses. Distinguish articles from homographic object pronouns (lo, la, gli, le): clitic pronouns have role Object and label Pronoun, never Article.` : ''}
roles: Are the sentence-member roles and clause numbers correct? Read multiword lexical units as units; a piece of a subject expression must not become a separate object. Prepositional location is not a direct object. Every actual grammatical base needs a predicate. Natural subject omission (pro-drop in Italian, Spanish, Latin, or a shared subject across coordinated clauses) is valid: when a finite verb has no separate subject word, mark only the verb as Predicate and do not reject the card for lacking an overt Subject token; reject only if a merged/corrupted written token fuses two separate words.
Papanda treats all pieces of predicate negation as Predicate, including French ne … pas, Italian non, English not and German nicht. Do not reject that teaching convention as an error. ${code === 'kz' ? 'In neutral Kazakh, a bare direct object tends to occur near the predicate. Judge its role and marking using its position, specificity, and the governing predicate in context.' : 'For Kazakh, a bare direct object is normally immediately before the predicate; an intervening subject or circumstance signals an error or wrong role.'}
morphology: Are every stated morpheme boundary and dictionary form linguistically credible? Check completeness as well as correctness: reject omitted transparent plural, case, possessive, agreement, tense or negative markers in ANY role, not just predicates. For example, балалар needs ["бала","лар"], киімдер needs ["киім","дер"], балаларымызға needs ["бала","лар","ымыз","ға"]. Check prefixes too: gekauft is ["ge","kauf","t"]. Do not treat a stem spelling change as part of the suffix: stopped is ["stopp","ed"], not ["stop","ped"]. Are the token glosses pedagogically accurate? An article is not «этот» or «один», and an auxiliary do/does next to a lexical verb is not lexical «делает». A Kazakh participial form in a negative construction with жоқ should not be glossed as an isolated feminine Russian participle. A single whole-word part is allowed for opaque or genuinely uncertain forms, never as a shortcut for an obvious ending. Written concatenation alone does not prove a division is valid.
chain: When a task develops another, does it keep the same scene, participants, predicate MEANING, tense and earlier details, adding the requested member? The same verb spelling can change meaning when its complements change. For independent tasks, check that the structural focus is met and the card is a separate scene. Compare CANDIDATES and ALREADY ACCEPTED CONTEXT: reject a near-duplicate that merely adds or removes details from another independent card. Reusing a common word alone is fine.
${tasks.some(t => t.grammarTarget) ? 'For grammarTarget independently locate the actual markers or whole construction, including both endings of possessive-case on the same word. Set morphology false if the form is absent or unsupported, roles false if its intended syntactic or semantic function is absent (for example time instead of place), and chain false if the target of a development step is merely inherited or the required new context is a duplicate. A label alone never satisfies a target.\n' : ''}Use the language's own grammar. Do not demand an overt subject, copula, article or case ending where the language does not require it. Do not reject a simple sentence merely for being short or a literal Russian translation merely for having neutral source order. If genuinely uncertain about a card's correctness, set the relevant check false.
Each verdict: taskId, five booleans, reason. For a rejected card, reason must identify a concrete phrase and defect in concise Russian; for a fully accepted card, reason may be empty.
TASKS: ${JSON.stringify(tasks)}
ALREADY ACCEPTED CONTEXT: ${JSON.stringify(accepted.map(s => ({ taskId: s.generationTaskId, sentence: s.sentence, literalTranslation: s.literalTranslation, words: s.words.map(w => ({ text: w.text, role: w.role, translation: w.translation })) })))}
CANDIDATES: ${JSON.stringify(proposed.map((s, i) => ({ taskId: s.generationTaskId, sentence: s.sentence, literalTranslation: s.literalTranslation,
  ...(code === 'kz' ? { checks: auditChecks(local[i]), markerHints: s.markerHints,
    syntaxLinks: local[i].relations.map(({ head, dependent, kind, question, evidence, status }) => ({ head, dependent, kind, question, evidence, status })) } : {}),
  words: s.words.map(w => ({ text: w.text, role: w.role, clauseIndex: w.clauseIndex, parts: w.parts,
    ...(code === 'kz' ? { label: w.label } : {}), translation: w.translation,
    dictionary_form: w.dictionary_form, predicateExplanation: w.predicateExplanation })) })))}`;
};

export const parseQualityVerdicts = (value: unknown, tasks: SentenceTask[]): QualityVerdict[] => {
  const items = Array.isArray(value) ? value : [];
  return tasks.map(task => {
    const matches = items.filter(item => item && item.taskId === task.id);
    if (matches.length !== 1 || CHECKS.some(check => typeof matches[0][check] !== 'boolean') ||
      typeof matches[0].reason !== 'string') {
      return { taskId: task.id, passed: false, kind: 'protocol', reason: 'Отдельная проверка качества вернула неполный или противоречивый результат.' };
    }
    const item = matches[0] as Record<Check | 'reason', boolean | string>;
    const failed = CHECKS.filter(check => !item[check]);
    return { taskId: task.id, passed: failed.length === 0,
      kind: !failed.length ? 'passed' : (item.reason as string).trim() ? 'rejected' : 'insufficient',
      reason: failed.length ? `${failed.join(', ')}: ${(item.reason as string).trim() || 'проверка не объяснила дефект'}` : '' };
  });
};
