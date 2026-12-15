import { grammarFor } from './wordFormGrammar';

/**
 * Versioned registry of grammatical phenomena the app can confirm in a card:
 * the rules and constructions of the local Kazakh grammar base. Coverage is
 * counted only against this list, never against "the whole grammar".
 */
export type PhenomenonCategory =
  'number' | 'possession' | 'case' | 'negation' | 'tense' | 'participle' | 'converb' | 'person' | 'construction';

export interface Phenomenon {
  id: string;
  title: string;
  category: PhenomenonCategory;
  termId?: string;
}

export const CATEGORY_TITLES: Record<PhenomenonCategory, string> = {
  number: 'Число', possession: 'Принадлежность', case: 'Падеж', negation: 'Отрицание', tense: 'Время',
  participle: 'Причастие', converb: 'Деепричастие', person: 'Лицо сказуемого', construction: 'Конструкции',
};
export const CATEGORY_ORDER = Object.keys(CATEGORY_TITLES) as PhenomenonCategory[];

// Display names that separate rules sharing one term (e.g. the five possessive rules).
const TITLES: Record<string, string> = {
  plural: 'Множественное число',
  poss1: 'Принадлежность 1-го лица ед. ч.', poss2: 'Принадлежность 2-го лица ед. ч.',
  poss2polite: 'Принадлежность 2-го лица, вежливая', poss3: 'Принадлежность 3-го лица',
  poss1plural: 'Принадлежность 1-го лица мн. ч.',
  personPresent: 'Личное окончание настояще-будущего времени',
  personOther: 'Личное окончание (тип отыр/жатыр)', personPast: 'Личное окончание прошедшего времени',
  participlePast: 'Причастие прошедшего времени (-ған)', participleHabitual: 'Причастие (-атын)',
  participleIntent: 'Причастие намерения (-мақ)', converbP: 'Деепричастие на -ып', converbA: 'Деепричастие на -а/-й',
  converbPurpose: 'Деепричастие цели (-ғалы)', actualPresent: 'Собственно-настоящее время (конструкция)',
  modalAbility: 'Возможность (-а ал-)',
};

// Morpheme slots whose name differs from the category (UI-01E3: plural was shown under «Время»).
const SLOT_CATEGORY: Record<string, PhenomenonCategory> = { plural: 'number' };

const grammar = grammarFor('kz');
export const GRAMMAR_REGISTRY_VERSION = `kz-${grammar?.version ?? 0}`;

export const PHENOMENA: Phenomenon[] = grammar ? [
  ...[...grammar.rules.values()].map(rule => {
    const morpheme = [...grammar.morphemes.values()].find(item => item.ruleId === rule.id);
    const termId = morpheme?.termId;
    const slot = morpheme?.slot && (SLOT_CATEGORY[morpheme.slot] ?? morpheme.slot) as PhenomenonCategory | undefined;
    const category: PhenomenonCategory = slot && slot in CATEGORY_TITLES ? slot : 'tense';
    return { id: rule.id, category, termId, title: TITLES[rule.id] ?? grammar.terms.get(termId ?? '')?.title ?? rule.id };
  }),
  ...grammar.constructions.map(item => ({
    id: item.id, category: 'construction' as const, termId: item.termId,
    title: TITLES[item.id] ?? grammar.terms.get(item.termId)?.title ?? item.id,
  })),
] : [];

const byId = new Map(PHENOMENA.map(item => [item.id, item]));
export const phenomenon = (id: string): Phenomenon | undefined => byId.get(id);
