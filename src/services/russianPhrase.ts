/**
 * UI-01D1. Russian side of the semantic word-form constructor.
 *
 * Only a closed lexicon of Russian nouns and verbs is rendered. Regular endings
 * are computed from gender and stem; irregular forms are explicit overrides.
 * Anything outside the registry returns undefined, so the caller can show a
 * knowledge boundary instead of gluing ungrammatical fragments.
 */

export type RussianCase = 'nom' | 'acc' | 'gen' | 'prep';
export type RussianGender = 'm' | 'f' | 'n';
export type NounClass = 'text' | 'container' | 'place' | 'dwelling' | 'notebook' | 'object' | 'landmark';

export interface RussianNoun {
  lemma: string;
  gender: RussianGender;
  animate?: boolean;
  classes: NounClass[];
  /** Irregular forms, keyed `sg|pl` + case. */
  forms?: Partial<Record<`${'sg' | 'pl'}${Capitalize<RussianCase>}`, string>>;
}

export const RUSSIAN_NOUNS: readonly RussianNoun[] = [
  { lemma: 'книга', gender: 'f', classes: ['text', 'object'] },
  { lemma: 'письмо', gender: 'n', classes: ['text', 'object'], forms: { plGen: 'писем' } },
  { lemma: 'текст', gender: 'm', classes: ['text', 'object'] },
  { lemma: 'документ', gender: 'm', classes: ['text', 'object'] },
  { lemma: 'тетрадь', gender: 'f', classes: ['notebook', 'text', 'object'] },
  { lemma: 'сумка', gender: 'f', classes: ['container', 'object'], forms: { plGen: 'сумок' } },
  { lemma: 'коробка', gender: 'f', classes: ['container', 'object'], forms: { plGen: 'коробок' } },
  { lemma: 'стакан', gender: 'm', classes: ['container', 'object'] },
  { lemma: 'дом', gender: 'm', classes: ['place', 'dwelling'], forms: { plNom: 'дома', plAcc: 'дома' } },
  { lemma: 'город', gender: 'm', classes: ['place', 'dwelling'], forms: { plNom: 'города', plAcc: 'города' } },
  { lemma: 'школа', gender: 'f', classes: ['place'] },
  { lemma: 'магазин', gender: 'm', classes: ['place'] },
  { lemma: 'парк', gender: 'm', classes: ['place'] },
  { lemma: 'комната', gender: 'f', classes: ['place', 'dwelling'] },
  { lemma: 'гора', gender: 'f', classes: ['landmark'] },
];

const afterVelarOrHush = /[гкхжшчщ]$/u;

export function russianNoun(noun: RussianNoun, plural: boolean, grammaticalCase: RussianCase): string | undefined {
  const key = `${plural ? 'pl' : 'sg'}${grammaticalCase[0].toUpperCase()}${grammaticalCase.slice(1)}` as keyof NonNullable<RussianNoun['forms']>;
  const override = noun.forms?.[key];
  if (override) return override;
  if (grammaticalCase === 'acc' && noun.animate && (plural || noun.gender === 'm')) return russianNoun(noun, plural, 'gen');
  const word = noun.lemma;
  if (noun.gender === 'f' && word.endsWith('а')) {
    const stem = word.slice(0, -1);
    const i = afterVelarOrHush.test(stem) ? 'и' : 'ы';
    if (!plural) return { nom: word, acc: stem + 'у', gen: stem + i, prep: stem + 'е' }[grammaticalCase];
    // A zero genitive plural after a consonant cluster usually inserts a vowel: list it as an override.
    if (grammaticalCase === 'gen') return /[бвгджзклмнпрстфхцчшщ]{2}$/u.test(stem) ? undefined : stem;
    return { nom: stem + i, acc: stem + i, prep: stem + 'ах' }[grammaticalCase];
  }
  if (noun.gender === 'f' && word.endsWith('ь')) {
    const stem = word.slice(0, -1);
    if (!plural) return { nom: word, acc: word, gen: stem + 'и', prep: stem + 'и' }[grammaticalCase];
    return { nom: stem + 'и', acc: stem + 'и', gen: stem + 'ей', prep: stem + 'ях' }[grammaticalCase];
  }
  if (noun.gender === 'm' && /[бвгдзклмнпрстфхжшчщ]$/u.test(word)) {
    if (!plural) return { nom: word, acc: word, gen: word + 'а', prep: word + 'е' }[grammaticalCase];
    const nom = word + (afterVelarOrHush.test(word) ? 'и' : 'ы');
    return { nom, acc: nom, gen: word + (/[жшчщ]$/u.test(word) ? 'ей' : 'ов'), prep: word + 'ах' }[grammaticalCase];
  }
  if (noun.gender === 'n' && word.endsWith('о')) {
    const stem = word.slice(0, -1);
    if (!plural) return { nom: word, acc: word, gen: stem + 'а', prep: stem + 'е' }[grammaticalCase];
    if (grammaticalCase === 'gen') return undefined;
    return { nom: stem + 'а', acc: stem + 'а', prep: stem + 'ах' }[grammaticalCase];
  }
  return undefined;
}

/** Finds a registry noun from a lemma or from an inflected gloss such as «в тетрадь». */
export function findRussianNoun(...glosses: (string | undefined)[]): RussianNoun | undefined {
  for (const gloss of glosses) {
    const words = (gloss ?? '').toLocaleLowerCase().replace(/ё/gu, 'е').match(/\p{L}+/gu) ?? [];
    for (const word of words.reverse()) {
      const found = RUSSIAN_NOUNS.find(noun => noun.lemma.replace(/ё/gu, 'е') === word ||
        [false, true].some(plural => (['nom', 'acc', 'gen', 'prep'] as const).some(c => russianNoun(noun, plural, c) === word)));
      if (found) return found;
    }
  }
  return undefined;
}

type PossessiveKey = 'my' | 'your' | 'self' | 'our' | 'yourPolite';
const POSSESSIVE_STEMS: Record<PossessiveKey, string> = { my: 'мо', your: 'тво', self: 'сво', our: 'наш', yourPolite: 'ваш' };

/** Possessive pronoun agreeing with the noun; его/её/их do not decline. */
export function russianPossessive(possessor: string, noun: RussianNoun, plural: boolean, grammaticalCase: RussianCase): string | undefined {
  if (possessor === 'his') return 'его';
  if (possessor === 'her') return 'её';
  if (possessor === 'their') return 'их';
  const stem = POSSESSIVE_STEMS[possessor as PossessiveKey];
  if (!stem) return undefined;
  const soft = stem.endsWith('о');
  const animateAcc = grammaticalCase === 'acc' && noun.animate && (plural || noun.gender === 'm');
  const c = animateAcc ? 'gen' : grammaticalCase;
  if (plural) return stem + (soft ? { nom: 'и', acc: 'и', gen: 'их', prep: 'их' } : { nom: 'и', acc: 'и', gen: 'их', prep: 'их' })[c];
  if (noun.gender === 'f') return stem + (soft ? { nom: 'я', acc: 'ю', gen: 'ей', prep: 'ей' } : { nom: 'а', acc: 'у', gen: 'ей', prep: 'ей' })[c];
  const masculine = soft ? { nom: 'й', acc: 'й', gen: 'его', prep: 'ём' } : { nom: '', acc: '', gen: 'его', prep: 'ем' };
  if (noun.gender === 'n') return stem + ({ ...masculine, ...(soft ? { nom: 'ё', acc: 'ё' } : { nom: 'е', acc: 'е' }) })[c];
  return stem + masculine[c];
}

export interface RussianVerb {
  infinitive: string;
  /** я, ты, он/она, мы, вы, они */
  present: [string, string, string, string, string, string];
  past: { m: string; f: string; pl: string };
}

export function russianVerbForm(verb: RussianVerb, person: number, gender: 'm' | 'f' | undefined, past: boolean, negative: boolean) {
  const plural = person >= 3;
  const form = !past ? verb.present[person]
    : plural ? verb.past.pl : gender === 'f' ? verb.past.f : gender === 'm' ? verb.past.m
      : verb.past.f.startsWith(verb.past.m) ? `${verb.past.m}(${verb.past.f.slice(verb.past.m.length)})` : `${verb.past.m} / ${verb.past.f}`;
  return negative ? `не ${form}` : form;
}

// ---------------------------------------------------------------------------
// UI-01D2. Russian side of the sentence constructor: a closed verb lexicon
// keyed by its Russian forms, person and gender of subjects, possessive
// pronoun alignment. A word outside the lexicon returns undefined and the
// caller names the limit (knowledgeLimits: lexical-coverage).

export type RussianGenderNumber = 'm' | 'f' | 'n' | 'pl';

export interface RussianSentenceVerb {
  /** Infinitive for the registry and reports. */
  lemma: string;
  /** Present for imperfective, simple future for perfective: я, ты, он, мы, вы, они. */
  nonPast: readonly [string, string, string, string, string, string];
  past: Record<RussianGenderNumber, string>;
}

const PERSON_ENDINGS_1 = ['ю', 'ешь', 'ет', 'ем', 'ете', 'ют'] as const;
const PERSON_ENDINGS_2 = ['ю', 'ишь', 'ит', 'им', 'ите', 'ят'] as const;
const pastOf = (m: string): Record<RussianGenderNumber, string> => ({ m, f: m + 'а', n: m + 'о', pl: m + 'и' });
/** First conjugation in -ать / -ять / -еть with the -ю present: чита-ю, гуля-ю. */
const first = (infinitive: string): RussianSentenceVerb => {
  const stem = infinitive.slice(0, -2);
  return { lemma: infinitive, nonPast: PERSON_ENDINGS_1.map(ending => stem + ending) as never, past: pastOf(stem + 'л') };
};
const explicit = (lemma: string, nonPast: string, past: string, pastStem?: string): RussianSentenceVerb => ({
  lemma, nonPast: nonPast.split(' ') as never, past: pastStem ? { ...pastOf(pastStem + 'л'), m: past } : pastOf(past),
});
const reflexive = (lemma: string, nonPast: string, pastStem: string): RussianSentenceVerb => ({
  lemma, nonPast: nonPast.split(' ') as never,
  past: { m: pastStem + 'лся', f: pastStem + 'лась', n: pastStem + 'лось', pl: pastStem + 'лись' },
});
const second = (infinitive: string, first: string): RussianSentenceVerb => {
  const stem = infinitive.slice(0, -3);
  return { lemma: infinitive, nonPast: [first, ...PERSON_ENDINGS_2.slice(1).map(ending => stem + ending)] as never, past: pastOf(infinitive.slice(0, -2) + 'л') };
};

export const RUSSIAN_SENTENCE_VERBS: readonly RussianSentenceVerb[] = [
  ...['читать', 'прочитать', 'отдыхать', 'наливать', 'открывать', 'покупать', 'помогать', 'играть', 'надевать', 'поливать',
    'делать', 'слушать', 'работать', 'бывать', 'убегать', 'накрывать', 'объяснять', 'гулять', 'знать', 'понимать', 'думать',
    'поймать', 'сделать', 'начинать', 'спрашивать'].map(first),
  explicit('писать', 'пишу пишешь пишет пишем пишете пишут', 'писал'),
  explicit('написать', 'напишу напишешь напишет напишем напишете напишут', 'написал'),
  explicit('идти', 'иду идёшь идёт идём идёте идут', 'шёл', 'ш'),
  explicit('пойти', 'пойду пойдёшь пойдёт пойдём пойдёте пойдут', 'пошёл', 'пош'),
  explicit('ехать', 'еду едешь едет едем едете едут', 'ехал'),
  explicit('поехать', 'поеду поедешь поедет поедем поедете поедут', 'поехал'),
  explicit('пить', 'пью пьёшь пьёт пьём пьёте пьют', 'пил'),
  explicit('есть', 'ем ешь ест едим едите едят', 'ел'),
  explicit('рисовать', 'рисую рисуешь рисует рисуем рисуете рисуют', 'рисовал'),
  explicit('строить', 'строю строишь строит строим строите строят', 'строил'),
  explicit('говорить', 'говорю говоришь говорит говорим говорите говорят', 'говорил'),
  second('видеть', 'вижу'),
  second('увидеть', 'увижу'),
  explicit('приходить', 'прихожу приходишь приходит приходим приходите приходят', 'приходил'),
  explicit('прийти', 'приду придёшь придёт придём придёте придут', 'пришёл', 'приш'),
  explicit('задавать', 'задаю задаёшь задаёт задаём задаёте задают', 'задавал'),
  explicit('давать', 'даю даёшь даёт даём даёте дают', 'давал'),
  explicit('продавать', 'продаю продаёшь продаёт продаём продаёте продают', 'продавал'),
  explicit('хотеть', 'хочу хочешь хочет хотим хотите хотят', 'хотел'),
  explicit('открыть', 'открою откроешь откроет откроем откроете откроют', 'открыл'),
  explicit('купить', 'куплю купишь купит купим купите купят', 'купил'),
  explicit('помочь', 'помогу поможешь поможет поможем поможете помогут', 'помог', 'помог'),
  explicit('принести', 'принесу принесёшь принесёт принесём принесёте принесут', 'принёс', 'принес'),
  reflexive('смеяться', 'смеюсь смеёшься смеётся смеёмся смеётесь смеются', 'смея'),
  explicit('надеть', 'надену наденешь наденет наденем наденете наденут', 'надел'),
  explicit('готовить', 'готовлю готовишь готовит готовим готовите готовят', 'готовил'),
  explicit('приготовить', 'приготовлю приготовишь приготовит приготовим приготовите приготовят', 'приготовил'),
  explicit('дарить', 'дарю даришь дарит дарим дарите дарят', 'дарил'),
  explicit('сказать', 'скажу скажешь скажет скажем скажете скажут', 'сказал'),
  explicit('сдать', 'сдам сдашь сдаст сдадим сдадите сдадут', 'сдал'),
  explicit('войти', 'войду войдёшь войдёт войдём войдёте войдут', 'вошёл', 'вош'),
  explicit('положить', 'положу положишь положит положим положите положат', 'положил'),
  explicit('учить', 'учу учишь учит учим учите учат', 'учил'),
  explicit('найти', 'найду найдёшь найдёт найдём найдёте найдут', 'нашёл', 'наш'),
  explicit('брать', 'беру берёшь берёт берём берёте берут', 'брал'),
  explicit('получить', 'получу получишь получит получим получите получат', 'получил'),
  explicit('посмотреть', 'посмотрю посмотришь посмотрит посмотрим посмотрите посмотрят', 'посмотрел'),
  explicit('украсть', 'украду украдёшь украдёт украдём украдёте украдут', 'украл'),
  explicit('ездить', 'езжу ездишь ездит ездим ездите ездят', 'ездил'),
  explicit('расти', 'расту растёшь растёт растём растёте растут', 'рос', 'рос'),
  explicit('таять', 'таю таешь тает таем таете тают', 'таял'),
  explicit('петь', 'пою поёшь поёт поём поёте поют', 'пел'),
  explicit('стоять', 'стою стоишь стоит стоим стоите стоят', 'стоял'),
  explicit('сидеть', 'сижу сидишь сидит сидим сидите сидят', 'сидел'),
  explicit('спать', 'сплю спишь спит спим спите спят', 'спал'),
  explicit('ходить', 'хожу ходишь ходит ходим ходите ходят', 'ходил'),
  explicit('быть', 'буду будешь будет будем будете будут', 'был'),
  explicit('заплакать', 'заплачу заплачешь заплачет заплачем заплачете заплачут', 'заплакал'),
  explicit('прыгнуть', 'прыгну прыгнешь прыгнет прыгнем прыгнете прыгнут', 'прыгнул'),
  explicit('перестать', 'перестану перестанешь перестанет перестанем перестанете перестанут', 'перестал'),
  reflexive('открываться', 'открываюсь открываешься открывается открываемся открываетесь открываются', 'открыва'),
  first('улетать'),
  explicit('убежать', 'убегу убежишь убежит убежим убежите убегут', 'убежал'),
  explicit('упасть', 'упаду упадёшь упадёт упадём упадёте упадут', 'упал'),
  explicit('проехать', 'проеду проедешь проедет проедем проедете проедут', 'проехал'),
  reflexive('собраться', 'соберусь соберёшься соберётся соберёмся соберётесь соберутся', 'собра'),
  reflexive('сломаться', 'сломаюсь сломаешься сломается сломаемся сломаетесь сломаются', 'слома'),
  reflexive('начаться', 'начнусь начнёшься начнётся начнёмся начнётесь начнутся', 'нача'),
  reflexive('остаться', 'останусь останешься останется останемся останетесь останутся', 'оста'),
  reflexive('вернуться', 'вернусь вернёшься вернётся вернёмся вернётесь вернутся', 'верну'),
];

const yo = (text: string) => text.toLocaleLowerCase().replace(/ё/gu, 'е');

/** The verb and the slot of a Russian translation such as «не прочитала» or «читает». */
export function findRussianVerb(translation: string | undefined): { verb: RussianSentenceVerb; negative: boolean; person?: number; past?: RussianGenderNumber } | undefined {
  const words = yo(translation ?? '').replace(/[().,!?]/gu, ' ').trim().split(/\s+/u).filter(Boolean);
  const negative = words[0] === 'не';
  const rest = negative ? words.slice(1) : words;
  if (rest.length !== 1) return undefined;
  const [form] = rest;
  for (const verb of RUSSIAN_SENTENCE_VERBS) {
    const person = verb.nonPast.findIndex(item => yo(item) === form);
    if (person >= 0) return { verb, negative, person };
    const past = (Object.keys(verb.past) as RussianGenderNumber[]).find(key => yo(verb.past[key]) === form);
    if (past) return { verb, negative, past };
  }
  return undefined;
}

/** Gender of Russian subject nouns met in the seed sentences; a word outside the table has no guessed gender. */
export const RUSSIAN_SUBJECT_GENDER: Readonly<Record<string, RussianGenderNumber>> = {
  мальчик: 'm', отец: 'm', друг: 'm', человек: 'm', ребенок: 'm', день: 'm', дождь: 'm', учитель: 'm', студент: 'm',
  врач: 'm', гость: 'm', магазин: 'm', сосед: 'm', рабочий: 'm', воин: 'm', снег: 'm', художник: 'm', фермер: 'm',
  экзамен: 'm', ветер: 'm', вор: 'm', охранник: 'm', волк: 'm', ученик: 'm', звонок: 'm', урок: 'm', поезд: 'm', асан: 'm',
  девочка: 'f', женщина: 'f', собака: 'f', улица: 'f', кошка: 'f', игрушка: 'f', погода: 'f', мама: 'f', машина: 'f',
  цена: 'f', птица: 'f', рыба: 'f', девушка: 'f', дочь: 'f', еда: 'f', метель: 'f', айгуль: 'f', работа: 'f',
  дерево: 'n', время: 'n', солнце: 'n',
  рабочие: 'pl', люди: 'pl', птицы: 'pl', книги: 'pl', дети: 'pl', ученики: 'pl', пассажиры: 'pl',
};

/** People and animals of the table: only they are replaced by a personal pronoun in the sentence constructor. */
export const RUSSIAN_ANIMATE_SUBJECTS: ReadonlySet<string> = new Set(['мальчик', 'отец', 'друг', 'человек', 'ребенок', 'учитель',
  'студент', 'врач', 'гость', 'сосед', 'рабочий', 'воин', 'художник', 'фермер', 'вор', 'охранник', 'волк', 'ученик', 'асан',
  'девочка', 'женщина', 'собака', 'кошка', 'мама', 'птица', 'рыба', 'девушка', 'дочь', 'айгуль', 'рабочие', 'люди', 'птицы',
  'дети', 'ученики', 'пассажиры']);

export const russianSubjectKey = (translation: string | undefined) => yo(translation ?? '').replace(/[^\p{L}]/gu, '');

export function russianSubjectGender(translation: string | undefined): RussianGenderNumber | undefined {
  return RUSSIAN_SUBJECT_GENDER[russianSubjectKey(translation)];
}

/** Possessive pronouns with the same order of forms, so a form maps to the same slot of another owner. */
const POSSESSIVE_ROWS: Record<'my' | 'your' | 'own' | 'our' | 'yourPlural', readonly string[]> = {
  my: ['мой', 'моя', 'мое', 'мои', 'моего', 'моей', 'моему', 'моим', 'моими', 'моих', 'мою', 'моем'],
  your: ['твой', 'твоя', 'твое', 'твои', 'твоего', 'твоей', 'твоему', 'твоим', 'твоими', 'твоих', 'твою', 'твоем'],
  own: ['свой', 'своя', 'свое', 'свои', 'своего', 'своей', 'своему', 'своим', 'своими', 'своих', 'свою', 'своем'],
  our: ['наш', 'наша', 'наше', 'наши', 'нашего', 'нашей', 'нашему', 'нашим', 'нашими', 'наших', 'нашу', 'нашем'],
  yourPlural: ['ваш', 'ваша', 'ваше', 'ваши', 'вашего', 'вашей', 'вашему', 'вашим', 'вашими', 'ваших', 'вашу', 'вашем'],
};
const YO_FORMS: Record<string, string> = { мое: 'моё', твое: 'твоё', свое: 'своё', моем: 'моём', твоем: 'твоём', своем: 'своём' };
export type RussianOwner = keyof typeof POSSESSIVE_ROWS;

/**
 * Replaces the possessive pronoun of a Russian phrase by the same form of another owner.
 * Returns undefined when the phrase has no alignable pronoun (его, её, их or none).
 */
export function replaceRussianPossessive(phrase: string, owner: RussianOwner | 'his' | 'her' | 'their'): string | undefined {
  const words = phrase.split(/(\s+)/u);
  for (let i = 0; i < words.length; i++) {
    const form = yo(words[i]);
    const slot = Object.values(POSSESSIVE_ROWS).map(row => row.indexOf(form)).find(index => index >= 0);
    if (slot === undefined) continue;
    const next = owner === 'his' ? 'его' : owner === 'her' ? 'её' : owner === 'their' ? 'их' : POSSESSIVE_ROWS[owner][slot];
    const shown = YO_FORMS[next] ?? next;
    words[i] = words[i][0] === words[i][0].toLocaleUpperCase() ? shown[0].toLocaleUpperCase() + shown.slice(1) : shown;
    // с → со before «св», «мн»: со своими друзьями.
    if (i >= 2 && /^с$/iu.test(words[i - 2])) words[i - 2] = /^(св|мн)/u.test(next) ? words[i - 2] + (words[i - 2] === 'С' ? 'О' : 'о') : words[i - 2];
    if (i >= 2 && /^со$/iu.test(words[i - 2]) && !/^(св|мн)/u.test(next)) words[i - 2] = words[i - 2].slice(0, 1);
    return words.join('');
  }
  return undefined;
}

/** Perfective verbs of the D2 lexicon: their non-past form is a future («положит», «найдёт»). */
export const RUSSIAN_PERFECTIVE: ReadonlySet<string> = new Set(['прочитать', 'поймать', 'сделать', 'написать', 'пойти', 'поехать',
  'увидеть', 'прийти', 'открыть', 'купить', 'помочь', 'принести', 'надеть', 'приготовить', 'сказать', 'сдать', 'войти', 'положить',
  'найти', 'получить', 'посмотреть', 'украсть', 'заплакать', 'прыгнуть', 'перестать', 'убежать', 'упасть', 'проехать', 'собраться',
  'сломаться', 'начаться', 'остаться', 'вернуться']);
