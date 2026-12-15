import type { BookLocation } from '../models/book';
import type { Token } from '../models/types';
import kazakhGrammar from '../data/kazakhGrammar.json';
import { bookLanguageCode } from './bookService';
import type { WordFormContext } from './wordFormExplanation';

type Harmony = 'hard' | 'soft';
export type MorphemeKind = 'root' | 'number' | 'possession' | 'case' | 'tense' | 'person' | 'negation' | 'auxiliary' | 'derivation' | 'unknown';
type Slot = 'plural' | 'possession' | 'case' | 'tense' | 'participle' | 'converb' | 'person' | 'negation';
type Neighbour = Pick<Token, 'text' | 'translation' | 'dictionary_form' | 'dictionary_word' | 'role' | 'label'>;

export interface GrammarSource extends BookLocation {
  id: string;
  title: string;
  note?: string;
}
interface Term {
  id: string;
  title: string;
  label: string;
  kind: MorphemeKind;
  definition: string;
  meaning: string;
  sourceIds: string[];
  aliases: string[];
}
interface Example {
  id: string;
  text: string;
  translation: string;
  sourceId: string;
}
interface Variant {
  form: string;
  harmony?: Harmony;
  ending?: string;
  meaning?: string;
  example?: string;
}
interface SpellingException {
  id: string;
  lemma: string;
  stem: string;
  variant: string;
  surfaceStem: string;
  surfaceVariant: string;
  note: string;
}
interface Rule {
  id: string;
  paradigmId: string;
  sourceIds: string[];
  conditionsSource: 'textbook' | 'editorial';
  exampleIds: string[];
  related: string[];
  exceptions: SpellingException[];
  note?: string;
}
interface Morpheme {
  id: string;
  termId: string;
  slot: Slot;
  ruleId: string;
  variants: string[];
}
interface Construction {
  id: string;
  termId: string;
  converbId: string;
  auxiliaries: string[];
  auxiliaryTenseId?: string;
  motionConverb?: { converbId: string; lemmas: string[]; auxiliary: string };
  personId: string;
  sourceIds: string[];
  exampleIds: string[];
  related: string[];
}
interface Lexeme {
  lemma: string;
  stem: string;
  kind: 'noun' | 'verb';
  gloss?: string;
  possessiveStem?: string;
}
interface GrammarData {
  language: string;
  version: number;
  terms: Term[];
  morphemes: Morpheme[];
  rules: Rule[];
  constructions: Construction[];
  paradigms: { id: string; rows: Variant[] }[];
  examples: Example[];
  sources: GrammarSource[];
  lexemes: Lexeme[];
  knowledge?: unknown;
}

const grammars: GrammarData[] = [kazakhGrammar as GrammarData];
const index = <T extends { id: string }>(entries: T[]) => new Map(entries.map(entry => [entry.id, entry]));
const grammarByLanguage = new Map(grammars.map(data => [data.language, {
  ...data, terms: index(data.terms), morphemes: index(data.morphemes), rules: index(data.rules),
  paradigms: index(data.paradigms), examples: index(data.examples), sources: index(data.sources),
}]));
export type Grammar = NonNullable<ReturnType<typeof grammarByLanguage.get>>;
export const grammarFor = (language: string) => grammarByLanguage.get(bookLanguageCode(language));

export interface WordFormSegment {
  text: string;
  termId?: string;
  kind?: MorphemeKind;
  ruleId?: string;
  variant?: number;
  label?: string;
  meaning?: string;
  translation?: string;
  note?: string;
}
export interface WordFormReading {
  words: WordFormSegment[][];
  lemma?: string;
  termId?: string;
  ruleId?: string;
  constructionId?: string;
  meaning?: string;
  model?: boolean;
}
export interface ContrastWordForm {
  text: string;
  note: string;
  reading: WordFormReading;
}
import type { AiSourceInfo } from './geminiClient';

export interface StructuredWordForm {
  text: string;
  translation?: string;
  translationError?: string;
  translationSource?: 'exercise' | 'ai';
  source?: AiSourceInfo;
  readings: WordFormReading[];
  uncertainty?: string;
  supplement?: { meaning?: string; choice?: string; alternative?: string };
}

const normalize = (text: string) => text.normalize('NFC').toLowerCase();
const core = (text: string) => text.normalize('NFC').trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
const letters = /^[\p{L}\p{M}]+$/u;
const segmentChars = /^[\p{L}\p{M}\p{N}'’\-]+$/u;
const isVowel = (letter: string) => /^[аәеёиоөұүуыіэюя]$/u.test(letter);
const isDevoiced = (letter: string) => /^[пфкқтсшщхһцчбвгғд]$/u.test(letter);

const conditions: Record<string, [label: string, matches: (last: string, previous?: string) => boolean]> = {
  vowel: ['После гласной', isVowel],
  consonant: ['После согласной', last => !isVowel(last)],
  devoiced: ['После глухого согласного или б, в, г, ғ, д', isDevoiced],
  voicedVowel: ['После гласной, сонорного (р, л, й, у, м, н, ң) или ж, з', last => !isDevoiced(last)],
  voicedConsonant: ['После сонорного (р, л, й, у, м, н, ң) или ж, з', last => !isDevoiced(last) && !isVowel(last)],
  pluralL: ['После гласной или р, й, у', last => isVowel(last) || /[рйў]/u.test(last)],
  pluralD: ['После л, м, н, ң, з, ж', last => /[лмнңзж]/u.test(last)],
  vowelNasal: ['После гласной или м, н, ң', last => isVowel(last) || /[мнң]/u.test(last)],
  genitiveD: ['После р, л, й, у, ж, з', last => /[рлйўжз]/u.test(last)],
  poss3: ['После притяжательного окончания 3-го лица', (_, prior) => prior === 'poss3'],
  poss12: ['После притяжательного окончания 1-го или 2-го лица ед. числа', (_, prior) => prior === 'poss1' || prior === 'poss2'],
  ablativeN: ['После м, н, ң или притяжательного окончания 3-го лица', (last, prior) => prior === 'poss3' || /[мнң]/u.test(last)],
  ablativeD: ['После гласной, сонорного (р, л, й, у) или ж, з', last => !isDevoiced(last) && !/[мнң]/u.test(last)],
  vowelSonorant: ['После гласной или сонорного согласного', last => isVowel(last) || /[йрлмнңў]/u.test(last)],
  sibilant: ['После ж, з', last => /[жз]/u.test(last)],
  negationM: ['После гласной или р, л, й, у', last => isVowel(last) || /[рлйў]/u.test(last)],
  negationB: ['После м, н, ң, ж, з', last => /[мнңжз]/u.test(last)],
  intentM: ['После гласной или сонорного согласного', last => isVowel(last) || /[рлймнңў]/u.test(last)],
  intentB: ['После ж, з', last => /[жз]/u.test(last)],
};

export function variantConditions(row: Variant): string[] {
  return [
    row.harmony === 'hard'
      ? 'Твёрдый ряд (последняя гласная основы: а, о, ұ, ы)'
      : row.harmony === 'soft'
        ? 'Мягкий ряд (последняя гласная основы: ә, е, ө, ү, і)'
        : '',
    row.ending ? conditions[row.ending]?.[0] : '',
    row.meaning,
  ].filter((item): item is string => Boolean(item));
}

interface ParseState {
  parts: WordFormSegment[];
  spoken: string;
  rest: string;
}
function stemFeatures(spoken: string) {
  // After a vowel, written у is a glide (жау, тау). Keep it out of
  // the vowel search and treat it as a sonorant when choosing the suffix.
  const sounds = spoken.replace(/([аәеёиоөұүыіэюя])у/gu, '$1ў');
  const last = sounds.slice(-1);
  const lastVowel = sounds.match(/[аәеёиоөұүуыіэюя](?=[^аәеёиоөұүуыіэюя]*$)/u)?.[0] ?? '';
  const series = /[аоұыя]/u.test(lastVowel) ? 'hard' : /[әеөүіэ]/u.test(lastVowel) ? 'soft' : null;
  return { series, lastVowel, last };
}

const rowMatches = (row: Variant, spoken: string, prior?: string) => {
  const { series, last } = stemFeatures(spoken);
  return (!row.harmony || series === row.harmony) && (!row.ending || conditions[row.ending]?.[1](last, prior));
};

// Use the same sound context as the executable paradigm. Spelling exceptions
// and irregular pronouns carry their own notes instead of a guessed stem.
export function choiceConditions(grammar: Grammar, part: WordFormSegment, stem: string, prior?: string) {
  const rule = part.ruleId && grammar.rules.get(part.ruleId);
  const row = rule && part.variant !== undefined && grammar.paradigms.get(rule.paradigmId)?.rows[part.variant];
  if (!row || !stem || part.note || row.form !== part.text || !rowMatches(row, stem, prior)) return [];
  const { lastVowel } = stemFeatures(stem);
  const after = row.ending && (row.ending === 'poss3' || row.ending === 'poss12' || prior === 'poss3' && row.ending === 'ablativeN'
    ? conditions[row.ending][0] : `После «${stem.slice(-1)}»`);
  return [
    ...(row.harmony ? [`Гласная «${lastVowel}» задаёт ${row.harmony === 'hard' ? 'твёрдый' : 'мягкий'} ряд`] : []),
    ...(after ? [`${after} выбирается -${part.text} (${stem} + ${part.text})`] : []),
  ];
}

function applyMorpheme(grammar: Grammar, state: ParseState, id: string): ParseState[] {
  const morpheme = grammar.morphemes.get(id);
  const rule = morpheme && grammar.rules.get(morpheme.ruleId);
  const rows = rule && grammar.paradigms.get(rule.paradigmId)?.rows;
  if (!morpheme || !rows) return [];

  const prior = state.parts.at(-1)?.ruleId;
  const matching = rows.map((row, i) => ({ row, i })).filter(({ row }) => rowMatches(row, state.spoken, prior));
  // After possessive suffixes, specific case rows take precedence over regular ones.
  const special = matching.filter(({ row }) => row.ending === 'poss3' || row.ending === 'poss12');
  return (special.length ? special : matching).flatMap(({ row, i }) => {
    if (!state.rest.startsWith(row.form)) return [];
    if (id === 'ablative' && prior === 'poss3' && row.ending !== 'ablativeN') return [];
    const part: WordFormSegment = { text: row.form, termId: morpheme.termId, ruleId: id, variant: i, meaning: row.meaning };
    return [{ parts: [...state.parts, part], spoken: state.spoken + row.form, rest: state.rest.slice(row.form.length) }];
  });
}

function spellings(grammar: Grammar, word: string, lexeme: Lexeme, id: string): ParseState[] {
  const rule = grammar.rules.get(id);
  if (!rule) return [];
  return rule.exceptions.flatMap(exception => {
    const { lemma, stem, variant, surfaceStem, surfaceVariant, note } = exception;
    if (lemma !== lexeme.lemma || stem !== lexeme.stem || !word.startsWith(surfaceStem + surfaceVariant)) return [];
    const termId = grammar.morphemes.get(id)?.termId;
    const i = grammar.paradigms.get(rule.paradigmId)?.rows.findIndex(row => row.form === variant);
    return [{
      spoken: stem + variant, rest: word.slice((surfaceStem + surfaceVariant).length),
      parts: [
        { text: surfaceStem, termId: 'root', translation: lexeme.gloss, note },
        { text: surfaceVariant, termId, ruleId: id, variant: i, note },
      ],
    }];
  });
}

const bySlot = (grammar: Grammar, slot: Slot) => Array.from(grammar.morphemes.values()).filter(item => item.slot === slot).map(item => item.id);
const lemmaOf = (token: Neighbour) => normalize(core(token.dictionary_form || token.dictionary_word || ''));
const rootState = (word: string, stem: string, root: WordFormSegment): ParseState[] =>
  word.startsWith(stem) ? [{ parts: [root], rest: word.slice(stem.length), spoken: stem }] : [];

const NON_NOMINAL_LABELS = new Set(['verb', 'adjective', 'adverb', 'conjunction', 'particle', 'interjection']);
const NON_NOMINAL_ROLES = new Set(['Conjunction', 'Particle', 'Interjection']);

interface PronounException {
  lemma: string;
  stem: string;
  ending: string;
  ruleId: string;
  variantForm: string;
  note: string;
}

export const PRONOUN_EXCEPTIONS: readonly PronounException[] = [
  { lemma: 'ол', stem: 'о', ending: 'лар', ruleId: 'plural', variantForm: 'лар', note: 'У местоимения «ол» во множественном числе выпадает конечная «л»: ол + лар → олар.' },
  { lemma: 'ол', stem: 'о', ending: 'ның', ruleId: 'genitive', variantForm: 'ның', note: 'У местоимения «ол» в родительном падеже основа чередуется: ол → оның.' },
  { lemma: 'ол', stem: 'о', ending: 'ған', ruleId: 'dative', variantForm: 'ға', note: 'У местоимения «ол» в дательно-направительном падеже основа чередуется: ол → оған.' },
  { lemma: 'ол', stem: 'о', ending: 'ны', ruleId: 'accusative', variantForm: 'ны', note: 'У местоимения «ол» в винительном падеже основа чередуется: ол → оны.' },
  { lemma: 'ол', stem: 'о', ending: 'нда', ruleId: 'locative', variantForm: 'нда', note: 'У местоимения «ол» в местном падеже основа чередуется: ол → онда.' },
  { lemma: 'ол', stem: 'о', ending: 'дан', ruleId: 'ablative', variantForm: 'дан', note: 'У местоимения «ол» в исходном падеже основа чередуется: ол → одан.' },
  { lemma: 'ол', stem: 'о', ending: 'нымен', ruleId: 'instrumental', variantForm: 'мен', note: 'У местоимения «ол» в творительном падеже основа чередуется: ол → онымен.' },
  { lemma: 'мен', stem: 'мен', ending: 'ің', ruleId: 'genitive', variantForm: 'нің', note: 'У местоимения «мен» в родительном падеже: мен + нің → менің.' },
  { lemma: 'мен', stem: 'ма', ending: 'ған', ruleId: 'dative', variantForm: 'ға', note: 'У местоимения «мен» в дательно-направительном падеже основа чередуется: мен → маған.' },
  { lemma: 'мен', stem: 'мен', ending: 'і', ruleId: 'accusative', variantForm: 'ні', note: 'У местоимения «мен» в винительном падеже: мен + ні → мені.' },
  { lemma: 'мен', stem: 'ме', ending: 'нен', ruleId: 'ablative', variantForm: 'нен', note: 'У местоимения «мен» в исходном падеже: мен → менен.' },
  { lemma: 'мен', stem: 'мені', ending: 'мен', ruleId: 'instrumental', variantForm: 'мен', note: 'У местоимения «мен» в творительном падеже: мен → менімен.' },
  { lemma: 'сен', stem: 'сен', ending: 'ің', ruleId: 'genitive', variantForm: 'нің', note: 'У местоимения «сен» в родительном падеже: сен + нің → сенің.' },
  { lemma: 'сен', stem: 'са', ending: 'ған', ruleId: 'dative', variantForm: 'ға', note: 'У местоимения «сен» в дательно-направительном падеже основа чередуется: сен → саған.' },
  { lemma: 'сен', stem: 'сен', ending: 'і', ruleId: 'accusative', variantForm: 'ні', note: 'У местоимения «сен» в винительном падеже: сен + ні → сені.' },
  { lemma: 'сен', stem: 'се', ending: 'нен', ruleId: 'ablative', variantForm: 'нен', note: 'У местоимения «сен» в исходном падеже: сен → сенен.' },
  { lemma: 'сен', stem: 'сені', ending: 'мен', ruleId: 'instrumental', variantForm: 'мен', note: 'У местоимения «сен» в творительном падеже: сен → сенімен.' },
  ...(['бұл', 'сол'] as const).flatMap(lemma => {
    const stems = lemma === 'бұл' ? ['бұ', 'мұ'] : ['со'];
    return stems.flatMap(stem => [
      { lemma, stem, ending: 'лар', ruleId: 'plural', variantForm: 'лар', note: `У местоимения «${lemma}» во множественном числе выпадает «л»: ${lemma} + лар → ${stem}лар.` },
      { lemma, stem, ending: 'ның', ruleId: 'genitive', variantForm: 'ның', note: `У местоимения «${lemma}» в родительном падеже: ${lemma} → ${stem}ның.` },
      { lemma, stem, ending: 'ған', ruleId: 'dative', variantForm: 'ға', note: `У местоимения «${lemma}» в дательно-направительном падеже: ${lemma} → ${stem}ған.` },
      { lemma, stem, ending: 'ны', ruleId: 'accusative', variantForm: 'ны', note: `У местоимения «${lemma}» в винительном падеже: ${lemma} → ${stem}ны.` },
      { lemma, stem, ending: 'нда', ruleId: 'locative', variantForm: 'нда', note: `У местоимения «${lemma}» в местном падеже: ${lemma} → ${stem}нда.` },
      { lemma, stem, ending: 'дан', ruleId: 'ablative', variantForm: 'дан', note: `У местоимения «${lemma}» в исходном падеже: ${lemma} → ${stem}дан.` },
      { lemma, stem, ending: 'нымен', ruleId: 'instrumental', variantForm: 'мен', note: `У местоимения «${lemma}» в творительном падеже: ${lemma} → ${stem}нымен.` },
    ]);
  }),
];

function pronounStates(grammar: Grammar, word: string, token: Neighbour): ParseState[] {
  const lemma = lemmaOf(token);
  return PRONOUN_EXCEPTIONS.flatMap(entry => {
    const form = entry.stem + entry.ending;
    if (!word.startsWith(form)) return [];
    if (lemma && lemma !== entry.lemma) return [];
    const rule = grammar.rules.get(entry.ruleId);
    const termId = grammar.morphemes.get(entry.ruleId)?.termId;
    const variant = rule ? grammar.paradigms.get(rule.paradigmId)?.rows.findIndex(row => row.form === entry.variantForm) : undefined;
    return [{
      spoken: entry.lemma + entry.variantForm,
      rest: word.slice(form.length),
      parts: [
        { text: entry.stem, termId: 'root', note: entry.note },
        { text: entry.ending, termId, ruleId: entry.ruleId, variant: variant !== undefined && variant >= 0 ? variant : undefined, note: entry.note },
      ],
    }];
  });
}

function lexemesFor(grammar: Grammar, word: string, token: Neighbour): Lexeme[] {
  const lemma = lemmaOf(token);
  const known = grammar.lexemes.find(entry => entry.lemma === lemma);
  if (known) return [known];
  const recognised = grammar.lexemes.filter(entry => word.startsWith(entry.stem) ||
    !!entry.possessiveStem && word.startsWith(entry.possessiveStem) ||
    ['presentFuture', 'converbA'].some(id => spellings(grammar, word, entry, id).length));
  if (!letters.test(lemma)) return recognised;
  const tokenLabel = normalize(token.label || '');
  if ((lemma.endsWith('у') || lemma.endsWith('ю')) && lemma.length > 2) {
    if (lemma === word && tokenLabel !== 'verb') {
      return [{ lemma, stem: lemma, kind: 'noun' }, ...recognised];
    }
    const baseStem = lemma.endsWith('ю') ? lemma.slice(0, -1) + 'й' : lemma.slice(0, -1);
    const stems = [baseStem];
    const devoiced = baseStem.replace(/б$/u, 'п').replace(/г$/u, 'к').replace(/ғ$/u, 'қ');
    if (devoiced !== baseStem && word.startsWith(devoiced)) stems.push(devoiced);
    if (lemma.endsWith('у') && !/[аәеёиоөұүуыіэюяй]$/u.test(baseStem)) {
      for (const v of ['ы', 'і']) {
        if (word.startsWith(baseStem + v)) stems.push(baseStem + v);
      }
    }
    const nominalUse = tokenLabel === 'noun' || (token.role === 'Object' && tokenLabel !== 'verb');
    return [
      ...(nominalUse ? [{ lemma, stem: lemma, kind: 'noun' as const }] : []),
      ...stems.map(stem => ({ lemma, stem, kind: 'verb' as const })),
      ...recognised,
    ];
  }
  if (NON_NOMINAL_ROLES.has(token.role) || (lemma === word && (tokenLabel === 'conjunction' || tokenLabel === 'particle' || tokenLabel === 'adverb' || tokenLabel === 'interjection'))) {
    return recognised;
  }
  const voiced = lemma.replace(/қ$/u, 'ғ').replace(/к$/u, 'г').replace(/п$/u, 'б');
  return [{ lemma, stem: lemma, kind: 'noun', ...(voiced !== lemma ? { possessiveStem: voiced } : {}) }, ...recognised];
}

function nominalReadings(grammar: Grammar, word: string, lexeme: Lexeme, token: Neighbour & { parts?: string[] }): WordFormReading[] {
  const role = token.role;
  const tokenLabel = normalize(token.label || '');
  if (NON_NOMINAL_LABELS.has(tokenLabel) && (role === 'Attribute' || role === 'Attribute_Subject' || role === 'Attribute_Object')) {
    return [];
  }
  const root = { text: lexeme.stem, termId: 'root', translation: lexeme.gloss };
  const starts = rootState(word, lexeme.stem, root);
  const plural = starts.flatMap(state => applyMorpheme(grammar, state, 'plural'));
  const possessiveIds = bySlot(grammar, 'possession');
  const possessiveStates = [...(lexeme.possessiveStem ? [] : starts), ...plural]
    .flatMap(state => possessiveIds.flatMap(id => applyMorpheme(grammar, state, id)));
  if (lexeme.possessiveStem) {
    const stem = lexeme.possessiveStem;
    const alternation = rootState(word, stem, { ...root, text: stem, note: `Перед гласной притяжательного окончания ${lexeme.stem} → ${stem}.` });
    possessiveStates.push(...alternation.flatMap(state => possessiveIds.flatMap(id => applyMorpheme(grammar, state, id))));
  }
  const bases = [...plural, ...possessiveStates];
  const cases = bySlot(grammar, 'case').filter(id => id !== 'nominative');
  const locatives = [...starts, ...bases].flatMap(state => applyMorpheme(grammar, state, 'locative'));
  const candidates = [...bases, ...[...starts, ...bases].flatMap(state => cases.flatMap(id => applyMorpheme(grammar, state, id)))];
  if (role === 'Predicate') {
    candidates.push(...[...starts, ...locatives].flatMap(state => applyMorpheme(grammar, state, 'personOther')));
  }
  const bareNominalRoles = new Set<Token['role']>(['Subject', 'Object', 'Attribute', 'Attribute_Subject', 'Attribute_Object']);
  if (bareNominalRoles.has(role) && !NON_NOMINAL_LABELS.has(tokenLabel) && !(token.parts && token.parts.length > 1)) {
    if (role === 'Object' && starts.some(state => !state.rest)) {
      return [{ words: [[root]], lemma: lexeme.lemma, termId: 'bareObject' }];
    }
    candidates.push(...starts.flatMap(state => applyMorpheme(grammar, state, 'nominative')));
  }
  return candidates.filter(state => !state.rest).map(state => ({
    words: [state.parts], lemma: lexeme.lemma, termId: 'noun', ruleId: state.parts.at(-1)?.ruleId,
    meaning: role === 'Subject' && state.parts.at(-1)?.ruleId === 'nominative'
      ? 'Это подлежащее. Оно отвечает на кім? (кто?) или не? (что?) и стоит в именительном падеже без отдельного окончания.'
      : undefined,
  }));
}

function verbalStates(grammar: Grammar, word: string, lexeme: Lexeme, id: string, termId = 'root'): ParseState[] {
  const starts = rootState(word, lexeme.stem, { text: lexeme.stem, termId, translation: lexeme.gloss });
  const negative = starts.flatMap(state => applyMorpheme(grammar, state, 'negation'));
  return [...starts, ...negative].flatMap(state => applyMorpheme(grammar, state, id)).concat(spellings(grammar, word, lexeme, id));
}

const personFor = (id: string) => id === 'definitePast' ? 'personPast' : id === 'presentFuture' ? 'personPresent' : 'personOther';

function verbalReadings(grammar: Grammar, word: string, lexeme: Lexeme, role: Token['role']): WordFormReading[] {
  const attributes = ['Attribute', 'Attribute_Subject', 'Attribute_Object'];
  const slots: Slot[] = attributes.includes(role) ? ['participle'] :
    role === 'Predicate' ? ['tense', 'converb'] : ['tense', 'participle', 'converb'];
  const candidates = slots.flatMap(slot => bySlot(grammar, slot).flatMap(id => {
    const forms = verbalStates(grammar, word, lexeme, id);
    const readings = slot === 'tense' ? forms.flatMap(state => applyMorpheme(grammar, state, personFor(id))) : forms;
    return readings.filter(state => !state.rest).map(state => ({
      words: [state.parts], lemma: lexeme.lemma, termId: grammar.morphemes.get(id)?.termId, ruleId: id,
    }));
  }));
  // In a matched personal form, final -а/-е/-й belongs to that tense rather than a standalone converb.
  return role === 'Predicate' && candidates.some(reading => reading.words[0].some(part => part.termId === 'person'))
    ? candidates.filter(reading => reading.termId !== 'converb') : candidates;
}

function constructionReadings(grammar: Grammar, text: string, token: Neighbour): WordFormReading[] {
  const words = normalize(text).split(/\s+/u);
  if (words.length !== 2) return [];
  const [first, second] = words;
  return grammar.constructions.flatMap(construction => {
    const auxiliaries = construction.auxiliaries.flatMap(stem => {
      const lexeme: Lexeme = { lemma: stem, stem, kind: 'verb' };
      const starts = construction.auxiliaryTenseId
        ? verbalStates(grammar, second, lexeme, construction.auxiliaryTenseId, 'auxiliary')
        : rootState(second, stem, { text: stem, termId: 'auxiliary' });
      return starts.flatMap(state => applyMorpheme(grammar, state, construction.personId)).filter(state => !state.rest);
    });
    if (!auxiliaries.length) return [];
    return lexemesFor(grammar, first, token).filter(lexeme => lexeme.kind === 'verb').flatMap(lexeme => {
      const motion = construction.motionConverb;
      const ids = motion?.lemmas.includes(lexeme.lemma) && second.startsWith(motion.auxiliary)
        ? [construction.converbId, motion.converbId] : [construction.converbId];
      const forms = ids.flatMap(id => verbalStates(grammar, first, lexeme, id)).filter(state => !state.rest);
      return forms.flatMap(form => auxiliaries.map(aux => ({
        words: [
          form.parts.map(part => part.termId === 'converb' ? {
            ...part, meaning: 'Связывает основное действие со вспомогательным глаголом в одной грамматической форме.',
          } : part),
          aux.parts.map(part => part.termId === 'auxiliary' && construction.id === 'modalAbility' ? {
            ...part, meaning: 'В сочетании с деепричастием передаёт возможность совершить действие.',
          } : part),
        ],
        termId: construction.termId, constructionId: construction.id,
      })));
    });
  });
}

export function adjacentConstructions(grammar: Grammar, head: Token, next: Token): WordFormReading[] {
  if (head.clauseIndex !== next.clauseIndex) return [];
  return unique(constructionReadings(grammar, `${core(head.text)} ${core(next.text)}`, head));
}

function unique(readings: WordFormReading[]) {
  const seen = new Map<string, WordFormReading>();
  for (const reading of readings) {
    const key = JSON.stringify([
      reading.lemma ?? '',
      reading.termId ?? '',
      reading.ruleId ?? '',
      reading.constructionId ?? '',
      reading.words.map(word => word.map(part => [part.ruleId ?? '', part.label ?? ''])),
    ]);
    if (!seen.has(key)) seen.set(key, reading);
  }
  return Array.from(seen.values());
}

/** All supported single-word readings before contextual ranking, for comparison
 * with a separately matched construction. The word modal keeps its own ranking. */
export function sentenceWordReadings(context: WordFormContext): WordFormReading[] {
  return analyzeWord(context, true).readings;
}

export function localWordForm(context: WordFormContext): StructuredWordForm {
  return analyzeWord(context, false);
}

export function constructionForm(text: string, readings: WordFormReading[], head: Token, auxiliary?: Token,
  translation?: string): StructuredWordForm {
  const gloss = head.translation?.trim();
  const finite = gloss && /\p{L}+(?:ет|ёт|ют|ит|ят|ем|ём|им|ете|ите|ешь|ёшь|ишь|аю|яю|ую)$/iu.test(gloss);
  const whole = translation || (readings.every(r => r.constructionId === 'actualPresent') &&
    head.role === 'Predicate' && /aux/i.test(auxiliary?.label || '') && finite ? `${gloss} сейчас` : undefined);
  return { text, readings, translation: whole, translationSource: whole ? 'exercise' : undefined };
}

function analyzeWord(context: WordFormContext, retainVariants: boolean): StructuredWordForm {
  const grammar = grammarFor(context.language);
  const { token, neighbours } = context;
  const selected = core(token.text);
  const translation = token.translation?.trim();
  const base: StructuredWordForm = { text: token.text, translation: translation || undefined,
    translationSource: translation ? 'exercise' : undefined, readings: [] };
  if (!grammar || !selected) return base;

  const sameClause = (other: Token) =>
    token.clauseIndex === undefined || other.clauseIndex === undefined || token.clauseIndex === other.clauseIndex;
  const phrases = /\s/u.test(selected) ? [[selected, token] as const] : [
    ...(neighbours?.before && sameClause(neighbours.before) &&
        /\p{L}$/u.test(neighbours.before.text) && /^\p{L}/u.test(token.text) ? [[
      `${core(neighbours.before.text)} ${selected}`, neighbours.before,
    ] as const] : []),
    ...(neighbours?.after && sameClause(neighbours.after) &&
        /\p{L}$/u.test(token.text) && /^\p{L}/u.test(neighbours.after.text) ? [[
      `${selected} ${core(neighbours.after.text)}`, token,
    ] as const] : []),
  ];
  const sentenceWords = normalize(context.sentence).trim().split(/\s+/u);
  for (const [phrase, head] of phrases) {
    const [first, second, extra] = normalize(phrase).split(/\s+/u);
    if (!second || extra || !sentenceWords.some((word, i) => i + 1 < sentenceWords.length &&
      core(`${word} ${sentenceWords[i + 1]}`) === `${first} ${second}`)) continue;
    const readings = unique(constructionReadings(grammar, phrase, head));
    if (readings.length) {
      const auxiliary = head !== token ? token : neighbours?.after;
      return constructionForm(phrase, readings, head, auxiliary, phrase === selected ? translation : undefined);
    }
  }

  const text = normalize(selected);
  if (!letters.test(text)) return base;
  const pronounBases = pronounStates(grammar, text, token);
  const cases = bySlot(grammar, 'case').filter(id => id !== 'nominative');
  const pronounReadings = [
    ...pronounBases,
    ...pronounBases.filter(state => state.parts.at(-1)?.ruleId === 'plural')
      .flatMap(state => cases.flatMap(id => applyMorpheme(grammar, state, id))),
  ].filter(state => !state.rest).map(state => ({
    words: [state.parts], termId: 'noun' as const, ruleId: state.parts.at(-1)?.ruleId,
  }));
  const readings = unique([
    ...pronounReadings,
    ...lexemesFor(grammar, text, token).flatMap(lexeme => lexeme.kind === 'noun'
      ? nominalReadings(grammar, text, lexeme, token)
      : verbalReadings(grammar, text, lexeme, token.role)),
  ]);
  if (retainVariants) return { ...base, readings };
  return rankWordReadings(grammar, token, base, readings);
}

export function rankWordReadings(grammar: Grammar, token: Token, base: StructuredWordForm, readings: WordFormReading[]) {
  const text = normalize(core(token.text));
  const finiteReadings = readings.filter(reading => reading.words[0].some(part => part.termId === 'person') &&
    grammar.morphemes.get(reading.ruleId ?? '')?.slot === 'tense');
  const nominalReadingsForObject = token.role === 'Object'
    ? readings.filter(reading => reading.termId === 'noun' || reading.termId === 'bareObject')
    : [];
  const lemma = lemmaOf(token);
  let contextualReadings = readings;
  if (nominalReadingsForObject.length) {
    contextualReadings = nominalReadingsForObject;
  } else if (token.role === 'Predicate' && finiteReadings.length &&
    (!lemma || lemma === text || normalize(token.label || '') === 'verb')) {
    contextualReadings = finiteReadings;
  }
  return { ...base, readings: contextualReadings, uncertainty: contextualReadings.length > 1 ?
    'Эта запись допускает несколько разборов. Выберите вариант и сопоставьте его с предложением.' : undefined };
}

const cleanAIText = (value: unknown, max = 600) => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1).trimEnd()}…`;
};
const object = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

const KIND_PATTERNS: [RegExp, MorphemeKind, string?][] = [
  [/основ|корен|стем|root|stem/iu, 'root', 'root'],
  [/множ|числ|plural/iu, 'number'],
  [/притяж|принадл|possess/iu, 'possession'],
  [/падеж|именит|родит|дат|винит|местн|исход|творит|case|genit|dativ|accus|locat|ablat|instrum/iu, 'case'],
  [/врем|наклонен|условн|повелит|желательн|инфинитив|причаст|деепричаст|залог|tense|mood|participle|converb|infinitive/iu, 'tense'],
  [/лиц|личн|person/iu, 'person'],
  [/отриц|негац|negat/iu, 'negation'],
  [/вспомог|связк|модальн|aux/iu, 'auxiliary'],
  [/суффикс|приставк|префикс|окончани|аффикс|словообраз|степен|сравн|частиц|прилагат|нареч|suffix|prefix|ending|affix|deriv/iu, 'derivation'],
];

function classifyAISegment(grammar: Grammar | undefined, label: string | undefined, index: number, total: number): { termId?: string; kind: MorphemeKind } {
  const normalized = label ? normalize(label) : '';
  if (grammar && normalized) {
    for (const term of grammar.terms.values()) {
      const names = [term.title, term.label, ...term.aliases].map(normalize);
      if (names.includes(normalized)) return { termId: term.id, kind: term.kind };
    }
  }
  for (const [pattern, kind, termId] of KIND_PATTERNS) {
    if (normalized && pattern.test(normalized)) return { ...(termId ? { termId } : {}), kind };
  }
  if (index === 0 && total > 1) return { kind: 'root' };
  if (index > 0) return { kind: 'derivation' };
  return { kind: 'root' };
}

const isNoUncertainty = (text?: string) =>
  !!text && /^(?:нет\s+неясн|неясн(?:ых\s+моментов|остей)\s+нет|отсутству|вс[её]\s+ясно|вс[её]\s+однознач|однозначн)/iu.test(text.trim());

export function mergeWordFormSuggestion(context: WordFormContext, result: StructuredWordForm, raw: string): StructuredWordForm {
  let model: Record<string, unknown> | undefined;
  try { model = object(JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/gu, ''))); } catch {}
  if (!model) throw new Error('ИИ вернул ответ, который не удалось прочитать.');
  const translation = result.translation || cleanAIText(model.translation, 180);
  if (result.readings.length) {
    if (!translation) throw new Error('Не удалось уточнить перевод формы.');
    return { ...result, translation, translationSource: result.translation ? result.translationSource : translation ? 'ai' : undefined };
  }

  const grammar = grammarFor(context.language);
  const suggestions = Array.isArray(model.analyses) ? model.analyses.slice(0, 3) : [];
  const words = normalize(core(result.text)).split(/\s+/u).filter(Boolean);
  const readings = suggestions.flatMap(candidate => {
    const suggestion = object(candidate);
    let supplied = suggestion?.words;
    if (words.length === 1 && Array.isArray(supplied) && supplied.length > 0 && !Array.isArray(supplied[0])) {
      supplied = [supplied];
    }
    if (!Array.isArray(supplied) || supplied.length !== words.length) return [];
    const proposed = supplied.map((parts: unknown, i) => {
      if (!Array.isArray(parts) || !parts.length || parts.length > 18) return undefined;
      const segments = parts.flatMap((part, partIndex) => {
        const record = object(part);
        const text = cleanAIText(record?.text, 80);
        if (!text || !segmentChars.test(text)) return [];
        const label = cleanAIText(record?.label, 80);
        const classified = classifyAISegment(grammar, label, partIndex, parts.length);
        return [{
          text: normalize(text),
          ...classified,
          label,
          meaning: cleanAIText(record?.meaning),
          translation: cleanAIText(record?.translation, 120),
        }];
      });
      return segments.length === parts.length && segments.map(segment => segment.text).join('') === words[i] ? segments : undefined;
    });
    if (!proposed.every(word => word !== undefined)) return [];
    // Recompute the full chain from a proposed lemma before attaching any textbook record.
    const lemma = cleanAIText(suggestion?.lemma, 80);
    const resolved = lemma ? localWordForm({ ...context, token: { ...context.token, dictionary_form: lemma } }).readings : [];
    const matching = resolved.filter(reading => reading.words.length === proposed.length && reading.words.every((word, i) =>
      word.filter(part => part.text).map(part => part.text).join('|') === proposed[i].map(part => part.text).join('|')));
    return matching.length ? matching : [{ words: proposed, model: true, meaning: cleanAIText(suggestion?.meaning) }];
  });
  const resolved = unique(readings.filter(reading => !reading.model));
  const analyses = [...resolved, ...unique(readings.filter(reading => reading.model))];
  const supplement = resolved.length ? undefined : {
    meaning: cleanAIText(model.meaning), choice: cleanAIText(model.choice), alternative: cleanAIText(model.alternative),
  };
  const uncertainty = analyses.length > 1 ? 'Для этой формы предложено несколько разборов.' :
    analyses[0]?.model ? 'Границы и значения предложены ИИ. Сопоставление с учебником не подтвердилось.' :
    analyses.length === 0 ? 'Не удалось подтвердить границы морфем.' : undefined;
  if ((!translation || translation === result.translation) && !analyses.length && !Object.values(supplement ?? {}).some(Boolean))
    throw new Error('ИИ не смог подтвердить состав этой формы.');
  const modelUncertainty = cleanAIText(model.uncertainty);
  const extraUncertainty = modelUncertainty && !isNoUncertainty(modelUncertainty) ? modelUncertainty : undefined;
  return { ...result, readings: analyses, translation, translationSource: translation ? result.translationSource ?? 'ai' : undefined,
    uncertainty: extraUncertainty && !resolved.length ? [uncertainty, extraUncertainty].filter(Boolean).join(' ') : uncertainty,
    supplement };
}

function appendContrastMorpheme(
  grammar: Grammar,
  parts: WordFormSegment[],
  spoken: string,
  ruleId: string,
  preferredMeaning?: string,
  lemma?: string
): { parts: WordFormSegment[]; spoken: string } | undefined {
  const morpheme = grammar.morphemes.get(ruleId);
  const rule = morpheme && grammar.rules.get(ruleId);
  const rows = rule && grammar.paradigms.get(rule.paradigmId)?.rows;
  if (!morpheme || !rule || !rows) return undefined;

  if (parts.length === 1 && lemma) {
    const exception = rule.exceptions.find(item => item.lemma === lemma && item.stem === spoken);
    if (exception) {
      const i = rows.findIndex(row => row.form === exception.variant);
      const rootPart: WordFormSegment = { ...parts[0], text: exception.surfaceStem, note: exception.note };
      const affixPart: WordFormSegment = {
        text: exception.surfaceVariant, termId: morpheme.termId, ruleId,
        variant: i >= 0 ? i : undefined, meaning: i >= 0 ? rows[i].meaning : undefined, note: exception.note,
      };
      return { parts: [rootPart, affixPart], spoken: spoken + exception.variant };
    }
  }

  const prior = parts.at(-1)?.ruleId;
  const matching = rows.map((row, i) => ({ row, i })).filter(({ row }) => rowMatches(row, spoken, prior));
  const special = matching.filter(({ row }) => row.ending === 'poss3' || row.ending === 'poss12');
  const pool = special.length ? special : matching;
  const filtered = ruleId === 'ablative' && prior === 'poss3'
    ? pool.filter(({ row }) => row.ending === 'ablativeN')
    : pool;
  const chosen = (preferredMeaning ? filtered.find(({ row }) => row.meaning === preferredMeaning) : undefined) ?? filtered[0];
  if (!chosen) return undefined;
  const nextPart: WordFormSegment = {
    text: chosen.row.form, termId: morpheme.termId, ruleId, variant: chosen.i, meaning: chosen.row.meaning,
  };
  return { parts: [...parts, nextPart], spoken: spoken + chosen.row.form };
}

const CASE_CONTRAST: Record<string, [target: string, note: string]> = {
  locative: ['dative', 'Сравните с дательно-направительным падежом: отвечает на «куда? к кому?» вместо «где?».'],
  dative: ['ablative', 'Сравните с исходным падежом: отвечает на «откуда? от кого?» вместо «куда?».'],
  ablative: ['locative', 'Сравните с местным падежом: отвечает на «где? у кого?» вместо «откуда?».'],
  accusative: ['genitive', 'Сравните с родительным падежом: показывает принадлежность («чей?») вместо прямого объекта («кого? что?»).'],
  genitive: ['dative', 'Сравните с дательно-направительным падежом: показывает направление («куда? кому?») вместо принадлежности («чей?»).'],
  instrumental: ['dative', 'Сравните с дательно-направительным падежом: указывает адресата или направление вместо орудия или совместности.'],
};

export interface WordFormChange extends ContrastWordForm {
  axis: string;
  title: string;
}

export function wordFormChanges(grammar: Grammar, reading: WordFormReading): WordFormChange[] {
  const root = reading.words[0]?.[0];
  if (reading.model || reading.words.length !== 1 || root?.termId !== 'root' || !reading.lemma) return [];
  const lexeme = grammar.lexemes.find(item => item.lemma === reading.lemma);
  const stem = lexeme?.stem ?? root.text;
  const word = reading.words[0];
  const original = word.map(part => part.text).join('');
  if (root.note && !lexeme || PRONOUN_EXCEPTIONS.some(item => item.lemma === reading.lemma)) return [];
  const results: WordFormChange[] = [];
  const add = (axis: string, title: string, ruleId: string,
    chain: { id: string; meaning?: string }[], rootText = stem) => {
    let parts = [{ ...root, text: rootText, note: undefined }] as WordFormSegment[];
    let spoken = rootText;
    for (const { id, meaning } of chain) {
      const next = appendContrastMorpheme(grammar, parts, spoken, id, meaning, reading.lemma);
      if (!next || (meaning !== undefined && next.parts.at(-1)?.meaning !== meaning)) return;
      ({ parts, spoken } = next);
    }
    const text = parts.map(part => part.text).join('');
    if (text === original) return;
    results.push({ axis, title, text, note: title, reading: { ...reading, meaning: undefined, ruleId,
      termId: reading.termId === 'noun' || reading.termId === 'bareObject' ? 'noun' : grammar.morphemes.get(ruleId)?.termId,
      words: [parts] } });
  };
  const findSlot = (slot: Slot) => word.find(part => grammar.morphemes.get(part.ruleId ?? '')?.slot === slot);
  const tense = findSlot('tense')?.ruleId;
  const person = findSlot('person')?.meaning;
  if (person && (tense === 'definitePast' || tense === 'presentFuture')) {
    const negated = Boolean(findSlot('negation'));
    const finite = (axis: string, title: string, target: string, negative: boolean, agreement: string) =>
      add(axis, title, target, [...(negative ? [{ id: 'negation' }] : []), { id: target }, { id: personFor(target), meaning: agreement }]);
    finite('Отрицание', negated ? 'Утверждение' : 'Отрицание', tense, !negated, person);
    const target = tense === 'definitePast' ? 'presentFuture' : 'definitePast';
    finite('Время', grammar.terms.get(target)?.title ?? target, target, negated, person);
    const rows = grammar.paradigms.get(personFor(tense))?.rows ?? [];
    const meanings = new Set(rows.map(row => row.meaning).filter((value): value is string => !!value));
    for (const meaning of meanings) {
      if (meaning !== person) finite('Лицо и число', meaning, tense, negated, meaning);
    }
  } else if ((reading.termId === 'noun' || reading.termId === 'bareObject') &&
    word.slice(1).every(part => ['plural', 'possession', 'case'].includes(grammar.morphemes.get(part.ruleId ?? '')?.slot ?? ''))) {
    const plural = Boolean(findSlot('plural'));
    const possession = findSlot('possession')?.ruleId;
    const grammaticalCase = findSlot('case')?.ruleId ?? 'nominative';
    const possessiveStem = lexeme?.possessiveStem ?? stem.replace(/қ$/u, 'ғ').replace(/к$/u, 'г').replace(/п$/u, 'б');
    const nominal = (axis: string, title: string, many: boolean, owner: string | undefined, target: string) =>
      add(axis, title, target, [...(many ? [{ id: 'plural' }] : []), ...(owner ? [{ id: owner }] : []), { id: target }],
        owner && !many ? possessiveStem : stem);
    nominal('Число', plural ? 'Единственное' : 'Множественное', !plural, possession, grammaticalCase);
    for (const id of bySlot(grammar, 'case').filter(id => id !== grammaticalCase)) {
      nominal('Падеж', grammar.terms.get(id)?.title ?? id, plural, possession, id);
    }
    for (const id of bySlot(grammar, 'possession').filter(id => id !== possession)) {
      const rule = grammar.rules.get(id);
      const label = rule && grammar.paradigms.get(rule.paradigmId)?.rows[0]?.meaning;
      if (label) nominal('Принадлежность', label, plural, id, grammaticalCase);
    }
    if (possession) nominal('Принадлежность', 'Без притяжательного окончания', plural, undefined, grammaticalCase);
  }
  return results;
}

export function contrastReading(grammar: Grammar, reading: WordFormReading): ContrastWordForm | undefined {
  if (reading.model || !reading.words.length) return undefined;
  const allParts = reading.words.flat();

  // 1. Compound or finite verb contrast (present/now vs past or present-future).
  if (reading.constructionId === 'actualPresent' || reading.constructionId === 'modalAbility' ||
    grammar.morphemes.get(reading.ruleId ?? '')?.slot === 'tense') {
    const isPresentFuture = reading.ruleId === 'presentFuture';
    const targetTense = isPresentFuture ? 'definitePast' : 'presentFuture';
    const note = reading.constructionId === 'actualPresent'
      ? 'Сравните с настояще-будущим временем: действие происходит обычно или в будущем, а не прямо сейчас.'
      : reading.constructionId === 'modalAbility'
        ? 'Сравните с простым настояще-будущим временем (без «могу»): действие совершается без оттенка возможности.'
        : isPresentFuture
          ? 'Сравните с формой прошедшего времени.'
          : 'Сравните с настояще-будущим временем: действие происходит обычно или совершится в будущем.';

    const firstWord = reading.words[0];
    const rootRaw = firstWord[0];
    if (!rootRaw) return undefined;
    const knownStem = reading.lemma ? grammar.lexemes.find(entry => entry.lemma === reading.lemma)?.stem : undefined;
    const stemText = knownStem ?? (rootRaw.note && reading.lemma?.endsWith('у') ? reading.lemma.slice(0, -1) : rootRaw.text);
    const rootPart: WordFormSegment = { text: stemText, termId: 'root', translation: rootRaw.translation };
    const negPart = firstWord.find(part => part.termId === 'negation');
    const personPart = allParts.find(part => part.termId === 'person');

    let state: { parts: WordFormSegment[]; spoken: string } = { parts: [rootPart], spoken: stemText };
    if (negPart?.ruleId) {
      const next = appendContrastMorpheme(grammar, state.parts, state.spoken, negPart.ruleId);
      if (!next) return undefined;
      state = next;
    }
    const tenseState = appendContrastMorpheme(grammar, state.parts, state.spoken, targetTense, undefined, reading.lemma);
    if (!tenseState) return undefined;
    const finalState = appendContrastMorpheme(
      grammar, tenseState.parts, tenseState.spoken, personFor(targetTense), personPart?.meaning
    );
    if (!finalState || !personPart?.meaning || finalState.parts.at(-1)?.meaning !== personPart.meaning) return undefined;

    const text = finalState.parts.map(part => part.text).join('');
    const changedMarker = firstWord.find(p => p.termId === reading.termId);
    const targetMarker = finalState.parts.find(p => p.ruleId === targetTense);
    const targetPerson = finalState.parts.at(-1)!;
    const marker = (p: WordFormSegment) => p.text ? '-' + p.text : 'Ø';
    const difference = changedMarker && targetMarker && (isPresentFuture || reading.ruleId === 'definitePast')
      ? ` Показатель времени меняется с ${marker(changedMarker)} на ${marker(targetMarker)}.` +
        (targetPerson.text === personPart.text ? '' : ` То же лицо выражено иначе (${marker(personPart)} → ${marker(targetPerson)}).`)
      : '';
    return {
      text,
      note: note + difference,
      reading: {
        words: [finalState.parts],
        lemma: reading.lemma,
        termId: grammar.morphemes.get(targetTense)?.termId,
        ruleId: targetTense,
      },
    };
  }

  // 2. Nominal case contrast (e.g. locative <-> dative <-> ablative).
  if (reading.termId === 'noun' && reading.words.length === 1 &&
    !!reading.lemma && !PRONOUN_EXCEPTIONS.some(item => item.lemma === reading.lemma)) {
    const word = reading.words[0];
    const caseIndex = word.findIndex(part => grammar.morphemes.get(part.ruleId ?? '')?.slot === 'case');
    if (caseIndex <= 0) return undefined;
    const currentCaseId = word[caseIndex].ruleId ?? '';
    const contrastTarget = CASE_CONTRAST[currentCaseId];
    if (!contrastTarget) return undefined;
    const [targetCaseId, note] = contrastTarget;
    const baseParts = word.slice(0, caseIndex);
    const spoken = baseParts.map(part => part.text).join('');
    const next = appendContrastMorpheme(grammar, baseParts, spoken, targetCaseId);
    if (!next) return undefined;

    const text = next.parts.map(part => part.text).join('');
    return {
      text,
      note,
      reading: {
        words: [next.parts],
        lemma: reading.lemma,
        termId: 'noun',
        ruleId: targetCaseId,
      },
    };
  }

  return undefined;
}

// ---------------------------------------------------------------------------
// UI-01D1. Synthesis of a word form from a set of features.
// Reuses the paradigms, conditions, exceptions and the analyzer above; the
// result is re-parsed before it is offered as a supported form (K09).

export interface SynthesisLexeme {
  lemma: string;
  stem: string;
  kind: 'noun' | 'verb';
  possessiveStem?: string;
}
export interface SynthesisStep {
  id: string;
  /** Required paradigm row meaning, e.g. a person of the verb. */
  meaning?: string;
}
export type SynthesisResult =
  | { status: 'supported'; text: string; reading: WordFormReading; verified: boolean }
  | { status: 'unsupported'; reason: string };

/** Local lexicon entry first, otherwise the regular nominal stem with the alternation the analyzer uses. */
export function synthesisLexeme(grammar: Grammar, lemma: string, kind: 'noun' | 'verb', stem?: string): SynthesisLexeme | undefined {
  const normalized = normalize(core(lemma));
  if (!normalized || !letters.test(normalized) || PRONOUN_EXCEPTIONS.some(item => item.lemma === normalized)) return undefined;
  const known = grammar.lexemes.find(item => item.lemma === normalized && item.kind === kind);
  if (known) return known;
  if (kind === 'verb') return stem ? { lemma: normalized, stem, kind } : undefined;
  const voiced = normalized.replace(/қ$/u, 'ғ').replace(/к$/u, 'г').replace(/п$/u, 'б');
  return { lemma: normalized, stem: normalized, kind, ...(voiced !== normalized ? { possessiveStem: voiced } : {}) };
}

export function synthesizeForm(grammar: Grammar, lexeme: SynthesisLexeme, chain: SynthesisStep[]): SynthesisResult {
  const possessive = chain.find(step => grammar.morphemes.get(step.id)?.slot === 'possession');
  const plural = chain.some(step => step.id === 'plural');
  const alternates = lexeme.kind === 'noun' && !!possessive && !plural && !!lexeme.possessiveStem &&
    lexeme.possessiveStem !== lexeme.stem;
  const rootText = alternates ? lexeme.possessiveStem! : lexeme.stem;
  const gloss = grammar.lexemes.find(item => item.lemma === lexeme.lemma)?.gloss;
  let parts: WordFormSegment[] = [{ text: rootText, termId: 'root', translation: gloss,
    note: alternates ? `Перед гласной притяжательного окончания ${lexeme.stem} → ${rootText}.` : undefined }];
  let spoken = rootText;
  for (const step of chain) {
    if (step.id === 'nominative') continue;
    const next = appendContrastMorpheme(grammar, parts, spoken, step.id, step.meaning, lexeme.lemma);
    if (!next) return { status: 'unsupported', reason: `Для «${spoken}» нет применимого варианта правила «${grammar.terms.get(grammar.morphemes.get(step.id)?.termId ?? '')?.title ?? step.id}».` };
    if (step.meaning !== undefined && next.parts.at(-1)?.meaning !== step.meaning)
      return { status: 'unsupported', reason: `В парадигме нет варианта со значением «${step.meaning}» для «${spoken}».` };
    ({ parts, spoken } = next);
  }
  if (chain.some(step => step.id === 'nominative')) {
    const rule = grammar.rules.get('nominative');
    const row = rule && grammar.paradigms.get(rule.paradigmId)?.rows.findIndex(item => !item.form);
    parts = [...parts, { text: '', termId: 'nominative', ruleId: 'nominative', variant: row !== undefined && row >= 0 ? row : undefined }];
  }
  const text = parts.map(part => part.text).join('');
  const last = [...chain].reverse().find(step => step.id !== 'nominative')?.id ?? chain.at(-1)?.id;
  const tense = chain.find(step => grammar.morphemes.get(step.id)?.slot === 'tense')?.id;
  const reading: WordFormReading = lexeme.kind === 'noun'
    ? { words: [parts], lemma: lexeme.lemma, termId: chain.length ? 'noun' : 'bareObject', ruleId: chain.at(-1)?.id ?? last }
    : { words: [parts], lemma: lexeme.lemma, termId: grammar.morphemes.get(tense ?? '')?.termId, ruleId: tense };
  return { status: 'supported', text, reading, verified: verifySynthesis(grammar, text, reading, lexeme.kind) };
}

/** The synthesized surface must be read back by the analyzer with the same rules. */
export function verifySynthesis(grammar: Grammar, text: string, reading: WordFormReading, kind: 'noun' | 'verb'): boolean {
  const ids = (item: WordFormReading) => item.words[0].map(part => part.ruleId ?? (part.termId === 'root' ? 'root' : '')).join('+');
  const expected = ids(reading);
  const token: Token = { text, dictionary_form: reading.lemma, role: kind === 'verb' ? 'Predicate' : 'Object',
    label: kind === 'verb' ? 'Verb' : 'Noun', translation: '', is_in_my_dict: false };
  const readings = analyzeWord({ token, sentence: text, language: grammar.language }, true).readings;
  return readings.some(item => !item.model && item.words.length === 1 && ids(item) === expected &&
    item.words[0].map(part => part.text).join('') === text);
}

/** Forms of personal pronouns: the analyzer's exception table first, then the regular paradigm. */
export function pronounForm(grammar: Grammar, lemma: string, ruleId?: string): string | undefined {
  if (!ruleId || ruleId === 'nominative') return lemma;
  const exception = PRONOUN_EXCEPTIONS.find(item => item.lemma === lemma && item.ruleId === ruleId);
  if (exception) return exception.stem + exception.ending;
  const plural = PRONOUN_EXCEPTIONS.find(item => item.ruleId === 'plural' && lemma === item.stem + item.ending);
  const base = plural ? plural.stem + plural.ending : lemma;
  return appendContrastMorpheme(grammar, [{ text: base, termId: 'root' }], base, ruleId)?.parts.map(part => part.text).join('');
}
