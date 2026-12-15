import type { Token } from '../models/types';

/**
 * Meaning of a multi-word predicate as a whole (UI-01C2 acceptance fix).
 *
 * The whole never inherits the gloss of one component. A meaning is accepted
 * only when a source states it for this sentence or a local rule composes it;
 * otherwise callers show the knowledge boundary.
 */

const surface = (token: Token) =>
  token.text.normalize('NFC').toLocaleLowerCase().replace(/[^\p{L}\p{M}’'-]/gu, '');

/**
 * Russian finite past derived from an active past participle gloss in «-вший(ся)».
 * Only this ending maps regularly to «-л(ся)»; other participles are left alone.
 */
export function russianPastFromParticiple(gloss: string, plural = false): string | undefined {
  const match = /^(?:не\s+)?(\p{L}+?)вш(?:ий|ая|ее|ие)(ся)?$/iu.exec(gloss.trim().toLocaleLowerCase());
  if (!match) return undefined;
  const [, stem, reflexive = ''] = match;
  if (plural) return `${stem}ли${reflexive ? 'сь' : ''}`;
  return reflexive ? `${stem}лся(-ась)` : `${stem}л(а)`;
}

const KAZAKH_NEGATIVE_PERSONS: Record<string, { pronoun: string; plural: boolean }> = {
  '': { pronoun: '', plural: false }, пын: { pronoun: 'я', plural: false }, сың: { pronoun: 'ты', plural: false },
  сыз: { pronoun: 'вы', plural: true }, пыз: { pronoun: 'мы', plural: true },
  сыңдар: { pronoun: 'вы', plural: true }, сыздар: { pronoun: 'вы', plural: true },
};
const KAZAKH_NEGATIVE = /^жоқ(пын|сың|сыз|пыз|сыңдар|сыздар)?$/u;
const KAZAKH_PAST_PARTICIPLE = /(?:ған|ген|қан|кен)$/u;

export interface WholePredicateMeaning {
  text: string;
  /** authored: stated for this sentence by its source; rule: composed by a local rule. */
  basis: 'authored' | 'rule';
  /** Which rule composed a rule-based meaning. */
  rule?: string;
}

/** Explicit joint meaning «Вместе — …» stated in an explanation, if any. */
export function statedJointMeaning(explanation: string | undefined): string | undefined {
  const match = /Вместе\s*[—–-]\s*[«“"„]([^»”"]+)[»”"]/u.exec(explanation ?? '');
  return match?.[1].trim() || undefined;
}

export function wholePredicateMeaning(words: Token[], indices: number[], language: string): WholePredicateMeaning | undefined {
  const forms = indices.map(index => words[index]).filter(Boolean);
  if (forms.length < 2) return undefined;
  const glosses = new Set(forms.map(word => word.translation?.trim().toLocaleLowerCase()).filter(Boolean));
  const accept = (text: string | undefined) => text && !glosses.has(text.toLocaleLowerCase()) ? text : undefined;
  const authored = accept(statedJointMeaning(forms[0].predicateExplanation));
  if (authored) return { text: authored, basis: 'authored' };
  if (language === 'kz' && forms.length === 2 && indices[1] === indices[0] + 1) {
    const ending = KAZAKH_NEGATIVE.exec(surface(forms[1]));
    if (ending && KAZAKH_PAST_PARTICIPLE.test(surface(forms[0]))) {
      const person = KAZAKH_NEGATIVE_PERSONS[ending[1] ?? ''];
      const past = person && russianPastFromParticiple(forms[0].translation || '', person.plural);
      const text = accept(past && [person.pronoun, 'не', past].filter(Boolean).join(' '));
      if (text) return { text, basis: 'rule', rule: 'отрицание «-ған/-ген жоқ» с личным окончанием' };
    }
  }
  return undefined;
}
