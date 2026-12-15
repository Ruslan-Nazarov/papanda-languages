import type { Token } from '../models/types';

export interface ImplicitSubjectHint {
  pronoun?: string;
  translation: string;
}

const DEFAULT_HINT: ImplicitSubjectHint = { translation: 'подразумевается' };

const ITALIAN_IMPERSONAL = new Set([
  'piove', 'nevica', 'grandina', 'tuona', 'lampeggia', 'albeggia', 'imbrunisce',
  'basta', 'bisogna', 'occorre', 'sembra', 'pare', 'succede', 'accade', 'capita',
]);

const ITALIAN_EXACT: Record<string, ImplicitSubjectHint> = {
  ho: { pronoun: 'io', translation: 'я' },
  ero: { pronoun: 'io', translation: 'я' },
  fui: { pronoun: 'io', translation: 'я' },
  sarò: { pronoun: 'io', translation: 'я' },
  avrò: { pronoun: 'io', translation: 'я' },
  sarei: { pronoun: 'io', translation: 'я' },
  avrei: { pronoun: 'io', translation: 'я' },
  posso: { pronoun: 'io', translation: 'я' },
  voglio: { pronoun: 'io', translation: 'я' },
  devo: { pronoun: 'io', translation: 'я' },
  so: { pronoun: 'io', translation: 'я' },
  faccio: { pronoun: 'io', translation: 'я' },
  vado: { pronoun: 'io', translation: 'я' },
  vengo: { pronoun: 'io', translation: 'я' },
  dico: { pronoun: 'io', translation: 'я' },
  sto: { pronoun: 'io', translation: 'я' },
  do: { pronoun: 'io', translation: 'я' },

  hai: { pronoun: 'tu', translation: 'ты' },
  sei: { pronoun: 'tu', translation: 'ты' },
  eri: { pronoun: 'tu', translation: 'ты' },
  fosti: { pronoun: 'tu', translation: 'ты' },
  sarai: { pronoun: 'tu', translation: 'ты' },
  avrai: { pronoun: 'tu', translation: 'ты' },
  saresti: { pronoun: 'tu', translation: 'ты' },
  avresti: { pronoun: 'tu', translation: 'ты' },
  puoi: { pronoun: 'tu', translation: 'ты' },
  vuoi: { pronoun: 'tu', translation: 'ты' },
  devi: { pronoun: 'tu', translation: 'ты' },
  sai: { pronoun: 'tu', translation: 'ты' },
  fai: { pronoun: 'tu', translation: 'ты' },
  vai: { pronoun: 'tu', translation: 'ты' },
  vieni: { pronoun: 'tu', translation: 'ты' },
  dici: { pronoun: 'tu', translation: 'ты' },
  stai: { pronoun: 'tu', translation: 'ты' },
  dai: { pronoun: 'tu', translation: 'ты' },

  abbiamo: { pronoun: 'noi', translation: 'мы' },
  siamo: { pronoun: 'noi', translation: 'мы' },
  eravamo: { pronoun: 'noi', translation: 'мы' },
  fummo: { pronoun: 'noi', translation: 'мы' },
  saremo: { pronoun: 'noi', translation: 'мы' },
  avremo: { pronoun: 'noi', translation: 'мы' },
  saremmo: { pronoun: 'noi', translation: 'мы' },
  avremmo: { pronoun: 'noi', translation: 'мы' },
  possiamo: { pronoun: 'noi', translation: 'мы' },
  vogliamo: { pronoun: 'noi', translation: 'мы' },
  dobbiamo: { pronoun: 'noi', translation: 'мы' },
  sappiamo: { pronoun: 'noi', translation: 'мы' },
  facciamo: { pronoun: 'noi', translation: 'мы' },
  andiamo: { pronoun: 'noi', translation: 'мы' },
  veniamo: { pronoun: 'noi', translation: 'мы' },
  diciamo: { pronoun: 'noi', translation: 'мы' },
  stiamo: { pronoun: 'noi', translation: 'мы' },
  diamo: { pronoun: 'noi', translation: 'мы' },

  avete: { pronoun: 'voi', translation: 'вы' },
  siete: { pronoun: 'voi', translation: 'вы' },
  eravate: { pronoun: 'voi', translation: 'вы' },
  foste: { pronoun: 'voi', translation: 'вы' },
  sarete: { pronoun: 'voi', translation: 'вы' },
  avrete: { pronoun: 'voi', translation: 'вы' },
  sareste: { pronoun: 'voi', translation: 'вы' },
  avreste: { pronoun: 'voi', translation: 'вы' },
  potete: { pronoun: 'voi', translation: 'вы' },
  volete: { pronoun: 'voi', translation: 'вы' },
  dovete: { pronoun: 'voi', translation: 'вы' },
  sapete: { pronoun: 'voi', translation: 'вы' },
  fate: { pronoun: 'voi', translation: 'вы' },
  andate: { pronoun: 'voi', translation: 'вы' },
  venite: { pronoun: 'voi', translation: 'вы' },
  dite: { pronoun: 'voi', translation: 'вы' },
  state: { pronoun: 'voi', translation: 'вы' },
  date: { pronoun: 'voi', translation: 'вы' },

  hanno: { pronoun: 'loro', translation: 'они' },
  erano: { pronoun: 'loro', translation: 'они' },
  furono: { pronoun: 'loro', translation: 'они' },
  saranno: { pronoun: 'loro', translation: 'они' },
  avranno: { pronoun: 'loro', translation: 'они' },
  sarebbero: { pronoun: 'loro', translation: 'они' },
  avrebbero: { pronoun: 'loro', translation: 'они' },
  possono: { pronoun: 'loro', translation: 'они' },
  vogliono: { pronoun: 'loro', translation: 'они' },
  devono: { pronoun: 'loro', translation: 'они' },
  sanno: { pronoun: 'loro', translation: 'они' },
  fanno: { pronoun: 'loro', translation: 'они' },
  vanno: { pronoun: 'loro', translation: 'они' },
  vengono: { pronoun: 'loro', translation: 'они' },
  dicono: { pronoun: 'loro', translation: 'они' },
  stanno: { pronoun: 'loro', translation: 'они' },
  danno: { pronoun: 'loro', translation: 'они' },
};

const SPANISH_EXACT: Record<string, ImplicitSubjectHint> = {
  he: { pronoun: 'yo', translation: 'я' },
  soy: { pronoun: 'yo', translation: 'я' },
  estoy: { pronoun: 'yo', translation: 'я' },
  tengo: { pronoun: 'yo', translation: 'я' },
  voy: { pronoun: 'yo', translation: 'я' },
  hago: { pronoun: 'yo', translation: 'я' },
  sé: { pronoun: 'yo', translation: 'я' },
  veo: { pronoun: 'yo', translation: 'я' },
  doy: { pronoun: 'yo', translation: 'я' },
  has: { pronoun: 'tú', translation: 'ты' },
  eres: { pronoun: 'tú', translation: 'ты' },
  estás: { pronoun: 'tú', translation: 'ты' },
  tienes: { pronoun: 'tú', translation: 'ты' },
  vas: { pronoun: 'tú', translation: 'ты' },
  hemos: { pronoun: 'nosotros', translation: 'мы' },
  somos: { pronoun: 'nosotros', translation: 'мы' },
  estamos: { pronoun: 'nosotros', translation: 'мы' },
  tenemos: { pronoun: 'nosotros', translation: 'мы' },
  vamos: { pronoun: 'nosotros', translation: 'мы' },
  habéis: { pronoun: 'vosotros', translation: 'вы' },
  sois: { pronoun: 'vosotros', translation: 'вы' },
  estáis: { pronoun: 'vosotros', translation: 'вы' },
  tenéis: { pronoun: 'vosotros', translation: 'вы' },
  vais: { pronoun: 'vosotros', translation: 'вы' },
  han: { pronoun: 'ellos / ellas', translation: 'они' },
  son: { pronoun: 'ellos / ellas', translation: 'они' },
  están: { pronoun: 'ellos / ellas', translation: 'они' },
  tienen: { pronoun: 'ellos / ellas', translation: 'они' },
  van: { pronoun: 'ellos / ellas', translation: 'они' },
};

const LATIN_EXACT: Record<string, ImplicitSubjectHint> = {
  sum: { pronoun: 'ego', translation: 'я' },
  es: { pronoun: 'tu', translation: 'ты' },
  sumus: { pronoun: 'nos', translation: 'мы' },
  estis: { pronoun: 'vos', translation: 'вы' },
  sunt: { pronoun: 'ei', translation: 'они' },
};

const normalizeTokenText = (value: string): string =>
  value.normalize('NFC').replace(/[’‘]/gu, "'").trim().toLowerCase().replace(/^[.,;:!?¿¡"«»„“”()…—–]+|[.,;:!?¿¡"«»„“”()…—–]+$/gu, '');

const isNegationOrFiller = (text: string): boolean =>
  /^(?:non|no|ne|pas|not|n't|nicht|емес|жоқ|ci|c'|vi)$/u.test(text);

function inferItalian(predicates: Token[]): ImplicitSubjectHint {
  const normalized = predicates.map(token => normalizeTokenText(token.text)).filter(Boolean);
  if (normalized.some(text => text === 'ci' || text === "c'" || text === "c'è" || ITALIAN_IMPERSONAL.has(text))) {
    return DEFAULT_HINT;
  }
  const finiteIndex = predicates.findIndex(token => !isNegationOrFiller(normalizeTokenText(token.text)));
  if (finiteIndex < 0) return DEFAULT_HINT;
  const finite = predicates[finiteIndex];
  const word = normalizeTokenText(finite.text);
  const nextWord = predicates[finiteIndex + 1] ? normalizeTokenText(predicates[finiteIndex + 1].text) : '';

  if (word === 'sono') {
    if (/[ie]$/u.test(nextWord)) return { pronoun: 'loro', translation: 'они' };
    if (/[oa]$/u.test(nextWord)) return { pronoun: 'io', translation: 'я' };
    return DEFAULT_HINT;
  }
  if (ITALIAN_EXACT[word]) return ITALIAN_EXACT[word];

  if (/(?:avo|evo|ivo|erò|irò|arò|erei|irei|arei)$/u.test(word)) return { pronoun: 'io', translation: 'я' };
  if (/(?:avi|evi|ivi|asti|esti|isti|erai|irai|arai)$/u.test(word)) return { pronoun: 'tu', translation: 'ты' };
  if (/(?:iamo|avamo|evamo|ivamo|ammo|emmo|immo|eremo|iremo|aremo|eremmo|iremmo|aremmo)$/u.test(word)) {
    return { pronoun: 'noi', translation: 'мы' };
  }
  if (/(?:avate|evate|ivate|aste|este|iste|erete|irete|arete|ereste|ireste|areste)$/u.test(word)) {
    return { pronoun: 'voi', translation: 'вы' };
  }
  if (/(?:ano|ono|avano|evano|ivano|arono|erono|irono|eranno|iranno|aranno|ebbero|essero|issero|assero)$/u.test(word)) {
    return { pronoun: 'loro', translation: 'они' };
  }
  const label = finite.label || '';
  if (word.length > 2 && /o$/u.test(word) && !/^(?:noun|adjective|adverb)$/iu.test(label)) {
    return { pronoun: 'io', translation: 'я' };
  }
  return DEFAULT_HINT;
}

function inferSpanish(predicates: Token[]): ImplicitSubjectHint {
  const finite = predicates.find(token => !isNegationOrFiller(normalizeTokenText(token.text)));
  if (!finite) return DEFAULT_HINT;
  const word = normalizeTokenText(finite.text);
  if (/^(?:hay|llueve|nieva|graniza|truena)$/u.test(word)) return DEFAULT_HINT;
  if (SPANISH_EXACT[word]) return SPANISH_EXACT[word];
  if (/(?:amos|emos|imos|ábamos|íamos)$/u.test(word)) return { pronoun: 'nosotros', translation: 'мы' };
  if (/(?:áis|éis|ís)$/u.test(word)) return { pronoun: 'vosotros', translation: 'вы' };
  if (/(?:aron|ieron|aban|ían)$/u.test(word)) return { pronoun: 'ellos / ellas', translation: 'они' };
  if (word.length > 2 && /o$/u.test(word) && !/^(?:noun|adjective|adverb)$/iu.test(finite.label || '')) {
    return { pronoun: 'yo', translation: 'я' };
  }
  return DEFAULT_HINT;
}

function inferLatin(predicates: Token[]): ImplicitSubjectHint {
  const finite = predicates.find(token => !isNegationOrFiller(normalizeTokenText(token.text)));
  if (!finite) return DEFAULT_HINT;
  const word = normalizeTokenText(finite.text);
  if (LATIN_EXACT[word]) return LATIN_EXACT[word];
  if (/mus$/u.test(word)) return { pronoun: 'nos', translation: 'мы' };
  if (/tis$/u.test(word)) return { pronoun: 'vos', translation: 'вы' };
  if (/nt$/u.test(word)) return { pronoun: 'ei', translation: 'они' };
  return DEFAULT_HINT;
}

function inferKazakh(predicates: Token[]): ImplicitSubjectHint {
  const last = [...predicates].reverse().find(token => {
    const text = normalizeTokenText(token.text);
    return text && text !== 'жоқ' && text !== 'емес';
  });
  if (!last) return DEFAULT_HINT;
  const word = normalizeTokenText(last.text);
  const notNoun = !/^noun$/iu.test(last.label || '');
  if (/(?:мын|мін|бын|бін|пын|пін)$/u.test(word) || (notNoun && /(?:дым|дім|тым|тім)$/u.test(word))) {
    return { pronoun: 'мен', translation: 'я' };
  }
  if (/(?:мыз|міз|быз|біз|пыз|піз)$/u.test(word) || (notNoun && /(?:дық|дік|тық|тік)$/u.test(word))) {
    return { pronoun: 'біз', translation: 'мы' };
  }
  if (/(?:сыңдар|сіңдер)$/u.test(word)) return { pronoun: 'сендер', translation: 'вы' };
  if (/(?:сыздар|сіздер)$/u.test(word)) return { pronoun: 'сіздер', translation: 'вы' };
  if (/(?:сың|сің)$/u.test(word) || (notNoun && /(?:дың|дің|тың|тің)$/u.test(word))) {
    return { pronoun: 'сен', translation: 'ты' };
  }
  if (/(?:сыз|сіз)$/u.test(word) || (notNoun && /(?:дыңыз|діңіз|тыңыз|тіңіз)$/u.test(word))) {
    return { pronoun: 'сіз', translation: 'вы' };
  }
  return DEFAULT_HINT;
}

/**
 * Infers an omitted (pro-drop) subject hint from a clause's predicate tokens.
 * Never invents a pronoun when person/number is ambiguous or impersonal.
 */
export function inferImplicitSubject(predicates: Token[], languageCode?: string): ImplicitSubjectHint {
  if (!predicates.length) return DEFAULT_HINT;
  switch (languageCode) {
    case 'it': return inferItalian(predicates);
    case 'es': return inferSpanish(predicates);
    case 'la': return inferLatin(predicates);
    case 'kz': return inferKazakh(predicates);
    default: return DEFAULT_HINT;
  }
}
