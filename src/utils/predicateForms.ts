import { adjacentConstructions, grammarFor } from '../services/wordFormGrammar';
import type { Token } from '../models/types';
import type { DashedUnitFrame, TokenGroup } from './sentenceGroups';
import { formatArticleGloss } from '../constants/sentencePresentation';

const cleanSurface = (text: string) =>
  text.normalize('NFC').replace(/^[.,;:!?¿¡"«»„“”()…—–]+|[.,;:!?¿¡"«»„“”()…—–]+$/gu, '').trim();

const form = (token: Token) =>
  cleanSurface(token.text).toLocaleLowerCase().replace(/[^\p{L}\p{M}’'-]/gu, '');

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const LATIN_TO_CYRILLIC_HOMOGLYPHS: Record<string, string> = {
  a: 'а', à: 'а', á: 'а', â: 'а',
  c: 'с',
  e: 'е', è: 'е', é: 'е', ê: 'е',
  h: 'н',
  o: 'о', ò: 'о', ó: 'о', ô: 'о',
  p: 'р',
  x: 'х',
  y: 'у',
};

const COMPOUND_PAST_AUXILIARIES = new Set([
  'ho', 'hai', 'ha', 'abbiamo', 'avete', 'hanno',
  'sono', 'sei', 'è', 'siamo', 'siete',
  'ai', 'as', 'a', 'avons', 'avez', 'ont',
  'suis', 'es', 'est', 'sommes', 'êtes', 'sont',
  'he', 'has', 'hemos', 'habéis', 'han',
  'habe', 'hast', 'hat', 'haben', 'habt',
  'bin', 'bist', 'ist', 'sind', 'seid',
  'have',
]);

const KNOWN_AUXILIARIES = new Set([
  ...COMPOUND_PAST_AUXILIARIES,
  'do', 'does', 'did', 'had', 'am', 'is', 'are', 'was', 'were', 'will', 'shall',
  'sto', 'stai', 'sta', 'stiamo', 'state', 'stanno',
  'отыр', 'тұр', 'жатыр', 'жүр',
]);

const KNOWN_MODALS = new Set([
  'can', 'could', 'may', 'might', 'must', 'should', 'would',
  'voglio', 'vuoi', 'vuole', 'vogliamo', 'volete', 'vogliono',
  'posso', 'puoi', 'può', 'possiamo', 'potete', 'possono',
  'devo', 'devi', 'deve', 'dobbiamo', 'dovete', 'devono',
  'kann', 'kannst', 'können', 'könnt', 'muss', 'musst', 'müssen', 'müsst',
  'quiero', 'quieres', 'quiere', 'queremos', 'quieren', 'puedo', 'puede', 'pueden', 'debe', 'deben',
  'veux', 'veut', 'voulons', 'voulez', 'veulent', 'peux', 'peut', 'peuvent', 'dois', 'doit', 'doivent',
]);

const KNOWN_PARTICLES = new Set([
  'not', "n't", 'n’t', 'non', 'ne', "n'", 'n’', 'pas', 'no', 'nicht',
  'ма', 'ме', 'ба', 'бе', 'па', 'пе', 'жоқ', 'емес', 'si', 'to',
]);

const RUSSIAN_STOPWORDS = new Set([
  'не', 'ни', 'и', 'а', 'но', 'или', 'ли', 'же', 'бы', 'то', 'что', 'как', 'так',
  'он', 'она', 'оно', 'они', 'мы', 'вы', 'ты', 'я', 'его', 'её', 'их', 'это',
  'в', 'во', 'на', 'с', 'со', 'к', 'ко', 'о', 'об', 'у', 'за', 'из', 'от', 'до', 'по', 'при', 'для', 'без',
]);

// Verb stems rather than exact words: the model occasionally writes «выражет» or
// inflects the verb, and such a typo must still expose the bare auxiliary token.
// \b is ASCII-based and does not terminate Cyrillic words, so the end is checked
// with (?!\p{L}) instead.
const EXPLANATION_VERB_LOOKAHEAD =
  '(?=\\s*(?:—|–|-|\\p{L}*(?:выраж|помога|помоч|показ|образу|указ|переда|добавл|служ|явля|означа|маркир|согласу|относ|связыва|вход|называ|отриц)\\p{L}*)(?!\\p{L}))';

function toCyrillicHomoglyph(word: string): string | undefined {
  let result = '';
  for (const ch of word.normalize('NFC').toLocaleLowerCase()) {
    const mapped = LATIN_TO_CYRILLIC_HOMOGLYPHS[ch];
    if (!mapped) return undefined;
    result += mapped;
  }
  return result || undefined;
}

function tokenLeadIn(surface: string, forms: Token[]): string {
  const lower = surface.normalize('NFC').replace(/[’‘]/gu, "'").toLocaleLowerCase();
  const matched = forms.find(t => cleanSurface(t.text).toLocaleLowerCase() === lower);
  const label = matched?.label || '';
  const trans = matched?.translation || '';
  if (KNOWN_AUXILIARIES.has(lower) || /^(?:отыр|тұр|жатыр|жүр)(?:мын|мін|сың|сің|сыз|сіз|мыз|міз|сыңдар|сіңдер|сыздар|сіздер)$/u.test(lower) ||
      /\bauxiliary\b|вспомогательн/iu.test(label) || /^вспом/iu.test(trans)) {
    return 'Вспомогательный глагол';
  }
  if (KNOWN_MODALS.has(lower) || /\bmodal\b|модальн/iu.test(label)) {
    return 'Модальный глагол';
  }
  if (KNOWN_PARTICLES.has(lower) || /^particle$/iu.test(label)) {
    return 'Частица';
  }
  if (/participle|participio/iu.test(label)) {
    return 'Причастие';
  }
  if (/gerund|gerundio/iu.test(label)) {
    return 'Герундий';
  }
  if (/infinitive|infinito/iu.test(label)) {
    return 'Инфинитив';
  }
  return 'Форма';
}

/**
 * Ensures every cited foreign word in a multiword predicate explanation is enclosed in
 * guillemets «...» with its exact surface case from the sentence, repairs Latin/Cyrillic
 * homoglyph traps (e.g. bare «Ha выражает...» / «На выражает...» -> «Вспомогательный глагол «ha»...»),
 * and fixes inaccurate present-auxiliary past-tense phrasing.
 */
export function formatPredicateExplanation(raw: string, forms: Token[], language: string): string {
  let text = raw.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!text) return '';

  // Normalize straight or curly quotes to Russian guillemets when not already nested.
  text = text.replace(/[“„"]([^"”‟«»]+)[”‟"]/gu, '«$1»');

  const surfaces = [...new Set(forms.map(t => cleanSurface(t.text)).filter(Boolean))]
    .sort((a, b) => b.length - a.length);

  // Normalize casing and homoglyphs inside existing «...» quotes when matching a predicate token.
  text = text.replace(/«([^»]+)»/gu, (full, inner: string) => {
    const trimmed = inner.trim();
    const trimmedLower = trimmed.toLocaleLowerCase();
    for (const surface of surfaces) {
      const surfaceLower = surface.toLocaleLowerCase();
      const cyrillic = language !== 'kz' ? toCyrillicHomoglyph(surface) : undefined;
      if (trimmedLower === surfaceLower || (cyrillic && trimmedLower === cyrillic)) {
        return `«${surface}»`;
      }
    }
    return full;
  });

  // Protect existing «...» spans while wrapping bare foreign tokens outside quotes.
  const quotedSpans: string[] = [];
  const stash = (value: string) => `\u0000${quotedSpans.push(value) - 1}\u0000`;
  text = text.replace(/«[^»]*»/gu, match => stash(match));

  for (const surface of surfaces) {
    const surfaceLower = surface.toLocaleLowerCase();
    if (language !== 'kz') {
      const cyrillic = toCyrillicHomoglyph(surface);
      if (cyrillic) {
        // For «не» (homoglyph of Spanish «he»), only match capitalized sentence-initial «Не» before positive auxiliary verbs.
        const pattern = cyrillic === 'не'
          ? new RegExp(`(^|[.!?]\\s+)Не(?=\\s+(?:помогает|образует|показывает|указывает|передаёт|передает|служит|является|—)(?!\\p{L}))`, 'gu')
          : cyrillic === 'на'
            // Russian «на» is a common preposition, so only a sentence-initial «На» followed
            // by a form-related verb is treated as the bare auxiliary «ha».
            ? new RegExp(`(^|[.!?]\\s+)На(?=\\s*(?:—|выраж\\p{L}*|показ\\p{L}*|переда\\p{L}*|обознач\\p{L}*|помог\\p{L}*|образу\\p{L}*|служ\\p{L}*|называ\\p{L}*|отриц\\p{L}*)(?!\\p{L}))`, 'giu')
            : new RegExp(`(?<![\\p{L}\\p{N}\u0000])${escapeRegExp(cyrillic)}${EXPLANATION_VERB_LOOKAHEAD}`, 'giu');
        text = cyrillic === 'не' || cyrillic === 'на'
          ? text.replace(pattern, (_, prefix: string) => `${prefix}${stash(`«${surface}»`)}`)
          : text.replace(pattern, () => stash(`«${surface}»`));
      }
      const latinPattern = new RegExp(`(?<![\\p{L}\\p{N}\u0000])${escapeRegExp(surface)}(?![\\p{L}\\p{N}\u0000])`, 'giu');
      text = text.replace(latinPattern, () => stash(`«${surface}»`));
    } else if (!RUSSIAN_STOPWORDS.has(surfaceLower)) {
      const kzPattern = new RegExp(`(?<![\\p{L}\\p{N}\u0000-])${escapeRegExp(surface)}(?![\\p{L}\\p{N}\u0000-])`, 'giu');
      text = text.replace(kzPattern, () => stash(`«${surface}»`));
    }
  }

  // Wrap any remaining unquoted Latin words or hyphenated affixes in non-Kazakh explanations.
  if (language !== 'kz') {
    text = text.replace(
      /(^|[.!?]\s+)?(?<![\p{L}\p{N}\u0000])(-?[A-Za-z\u00C0-\u024F]+(?:[’'-][A-Za-z\u00C0-\u024F]+)*)(?![\p{L}\p{N}\u0000])/gu,
      (_, sentenceStart: string | undefined, word: string) => {
        const normalizedWord = sentenceStart && language !== 'de' && /^[A-Z\u00C0-\u00DE][a-z\u00DF-\u024F]*$/u.test(word)
          ? word[0].toLocaleLowerCase() + word.slice(1)
          : word;
        return `${sentenceStart ?? ''}${stash(`«${normalizedWord}»`)}`;
      },
    );
  }

  // Restore all «...» spans.
  text = text.replace(/\u0000(\d+)\u0000/gu, (_, index: string) => quotedSpans[Number(index)]);

  // Fix inaccurate claim that a present-tense compound-past auxiliary alone «выражает прошедшее время».
  const auxAlternation = [...COMPOUND_PAST_AUXILIARIES].map(escapeRegExp).join('|');
  const auxPastVerb = '(?:выраж|показ|переда|обознач|указ)\\p{L}*';
  const auxPastSentenceStart = new RegExp(
    `(^|[.!?]\\s+)«(${auxAlternation})»\\s+${auxPastVerb}\\s+прошедшее\\s+время`,
    'giu',
  );
  text = text.replace(auxPastSentenceStart, (_, prefix: string, aux: string) =>
    `${prefix}Вспомогательный глагол «${aux}» помогает образовать прошедшее время`);

  const auxPastMidSentence = new RegExp(
    `(,\\s*|(?:а|и|где)\\s+)«(${auxAlternation})»\\s+${auxPastVerb}\\s+прошедшее\\s+время`,
    'giu',
  );
  text = text.replace(auxPastMidSentence, (_, prefix: string, aux: string) =>
    `${prefix}вспомогательный глагол «${aux}» помогает образовать прошедшее время`);

  // Never begin a Russian sentence directly with a bare lowercase quoted token («ha» ..., «come» ..., «can» ...).
  text = text.replace(/(^|[.!?]\s+)«([^»]+)»(?=\s+[а-яё—–-])/gu, (full, prefix: string, inner: string) => {
    if (!/^\p{Ll}/u.test(inner)) return full;
    return `${prefix}${tokenLeadIn(inner, forms)} «${inner}»`;
  });

  return text;
}

function kazakhNegative(action: Token, negative: Token): string | undefined {
  const ending = /^жоқ(пын|сың|сыз|пыз|сыңдар|сыздар)?$/u.exec(form(negative));
  if (!ending || !/(?:ған|ген|қан|кен)$/u.test(form(action))) return undefined;

  const person: Record<string, string> = {
    пын: '«я не совершил(а) это действие»', пыз: '«мы не совершили это действие»',
    сың: '«ты не совершил(а) это действие»', сыз: '«вы не совершили это действие»',
    сыңдар: '«вы не совершили это действие»', сыздар: '«вы не совершили это действие»',
  };
  const meaning = form(action) === 'істеген' && ending[1] === 'пын'
    ? '«я не сделал(а)»'
    : person[ending[1]] ?? 'действие не произошло';
  const subject = ending[1] ? ` Окончание «-${ending[1]}» показывает лицо.` : '';
  return `Вместе — ${meaning}. Форма «${action.text}» называет действие, а «${negative.text}» выражает его отрицание в прошлом.${subject}`;
}

function meaningfulGloss(token: Token): string {
  const raw = token.translation.trim().replace(/^\((.*)\)$/u, '$1').trim();
  if (!raw || /^(?:вспом\.?|вспомогательный глагол|частица|связка|глагол-связка|модальный глагол|-ся|не|ли|нет)$/iu.test(raw)) {
    return '';
  }
  return ` («${raw}»)`;
}

export function describePredicateForms(words: Token[], group: TokenGroup, language: string): string | undefined {
  if (group.role !== 'Predicate') return undefined;
  const indices = group.tokenIndices.filter(index => words[index].role === 'Predicate');
  if (indices.length < 2 || words.slice(indices[0], indices[indices.length - 1]).some(word => word.role === 'Conjunction')) {
    return undefined;
  }
  // Guard against unsplit multi-clause sentences where a second Subject separates two independent predicates.
  const clauseStart = words.findIndex((_, i) => i <= indices[0] && words[i].clauseIndex === words[indices[0]].clauseIndex);
  const subjectBeforeFirst = words.slice(Math.max(0, clauseStart), indices[0]).some(word => word.role === 'Subject');
  for (let i = 1; i < indices.length; i++) {
    if (subjectBeforeFirst && words.slice(indices[i - 1] + 1, indices[i]).some(word => word.role === 'Subject')) {
      return undefined;
    }
  }

  const forms = indices.map(index => words[index]);
  const [first, second] = forms;
  if (language === 'kz' && forms.length === 2 && indices[1] === indices[0] + 1 &&
    /\p{L}$/u.test(first.text) && /^\p{L}/u.test(second.text)) {
    const grammar = grammarFor(language)!;
    const readings = adjacentConstructions(grammar, first, second);
    const meaning = readings.length === 1 && grammar.terms.get(readings[0].termId ?? '')?.meaning;
    if (meaning) return `«${first.text} ${second.text}». ${meaning}`;
  }
  const contextualExplanation = first.predicateExplanation?.trim();
  if (contextualExplanation) return formatPredicateExplanation(contextualExplanation, forms, language);

  if (language === 'kz' && forms.length === 2 && indices[1] === indices[0] + 1) {
    const negative = kazakhNegative(first, second);
    if (negative) return negative;
    const firstForm = form(first);
    const secondForm = form(second);
    if (/^(?:ма|ме|ба|бе|па|пе)$/u.test(secondForm)) {
      return `Глагол «${first.text}» называет действие${meaningfulGloss(first)}, а вопросительная частица «${second.text}» образует общий вопрос.`;
    }
    if (/[аеіпй]$/u.test(firstForm) && /^баста/u.test(secondForm)) {
      return `Форма «${first.text}» называет действие, а глагол «${second.text}» указывает на его начало${meaningfulGloss(second)}.`;
    }
    if (/^(?:бол|екен|емес)/u.test(secondForm)) {
      return `Слово «${first.text}» выражает признак или состояние${meaningfulGloss(first)}, а связка «${second.text}» передаёт время, условие или отрицание.`;
    }
  }

  if (language === 'en') {
    const negation = forms.find(word => /^(?:not|n't|n’t)$/u.test(form(word)));
    const rest = forms.filter(word => word !== first && word !== negation);
    if (rest.length === 1) {
      const verb = rest[0];
      const gloss = meaningfulGloss(verb);
      const action = `Глагол «${verb.text}» называет действие${gloss}.`;
      const negative = negation ? ` Частица «${negation.text}» добавляет отрицание.` : '';
      const firstLower = form(first);
      switch (firstLower) {
        case 'did':
          return `${action} Вспомогательный глагол «${first.text}» показывает прошедшее время.${negative}`;
        case 'do':
        case 'does':
          return negation
            ? `${action} Вспомогательный глагол «${first.text}» и частица «${negation.text}» образуют отрицание в настоящем времени.`
            : `${action} Вспомогательный глагол «${first.text}» помогает образовать вопрос в настоящем времени.`;
        case 'can':
        case 'could':
          return `${action} Модальный глагол «${first.text}» выражает возможность или умение.${negative}`;
        case 'will':
          return `${action} Вспомогательный глагол «${first.text}» относит действие к будущему.${negative}`;
        case 'have':
        case 'has':
        case 'had':
          return `Причастие «${verb.text}» называет действие${gloss}, а вспомогательный глагол «${first.text}» передаёт завершённость к нужному моменту.${negative}`;
        case 'am':
        case 'is':
        case 'are':
        case 'was':
        case 'were':
          if (/participle/iu.test(verb.label)) {
            return `Причастие «${verb.text}» называет действие${gloss}, а вспомогательный глагол «${first.text}» выражает время и страдательный залог.${negative}`;
          }
          if (/ing$/u.test(form(verb)) || /gerund/iu.test(verb.label)) {
            return `Форма «${verb.text}» называет действие${gloss}, а вспомогательный глагол «${first.text}» показывает его длительность и время.${negative}`;
          }
          if (/^(?:adjective|noun)/iu.test(verb.label)) {
            return `Слово «${verb.text}» выражает признак или характеристику${gloss}, а связка «${first.text}» передаёт время и лицо.${negative}`;
          }
          break;
      }
    }
  }

  // Romance & German compound tenses, progressive constructions, modals, copulas and predicate negation.
  const negations = forms.filter(word => /^(?:non|ne|n'|n’|pas|no|nicht)$/u.test(form(word)));
  const contentForms = forms.filter(word => !negations.includes(word));
  const negativeSuffix = negations.length
    ? ` ${negations.length > 1 ? 'Частицы' : 'Частица'} ${negations.map(w => `«${w.text}»`).join(' и ')} ${negations.length > 1 ? 'выражают' : 'выражает'} отрицание.`
    : '';

  if (contentForms.length === 1 && negations.length >= 1) {
    const verb = contentForms[0];
    return `Глагол «${verb.text}» называет действие${meaningfulGloss(verb)}, а ${negations.map(w => `«${w.text}»`).join(' … ')} выражает отрицание.`;
  }

  if (contentForms.length === 2) {
    const [left, right] = contentForms;
    const leftForm = form(left);
    const rightForm = form(right);
    if (language === 'it' && /^(?:sto|stai|sta|stiamo|state|stanno)$/u.test(leftForm) && (/(?:ando|endo)$/u.test(rightForm) || /gerund/iu.test(right.label))) {
      return `Герундий «${right.text}» называет действие${meaningfulGloss(right)}, а вспомогательный глагол «${left.text}» показывает, что оно происходит прямо сейчас.${negativeSuffix}`;
    }
    if (COMPOUND_PAST_AUXILIARIES.has(leftForm) && (/participle|participio/iu.test(right.label) || (language === 'it' && /(?:ato|ata|ati|ate|uto|uta|uti|ute|ito|ita|iti|ite|sceso|scesa|scesi|scese|detto|fatto|scritto|letto|visto|preso|messo|venuto|stato)$/u.test(rightForm)))) {
      return `Причастие «${right.text}» называет действие${meaningfulGloss(right)}, а вспомогательный глагол «${left.text}» помогает образовать прошедшее время.${negativeSuffix}`;
    }
    if ((KNOWN_MODALS.has(leftForm) || /\bmodal\b|модальн/iu.test(left.label)) && (/infinitive|infinito|^verb$/iu.test(right.label))) {
      return `Модальный глагол «${left.text}»${meaningfulGloss(left)} выражает отношение к действию, а инфинитив «${right.text}»${meaningfulGloss(right)} называет само действие.${negativeSuffix}`;
    }
    if ((/copula/iu.test(left.label) || /^(?:è|sono|es|está|est|sont|ist|sind|war|waren)$/u.test(leftForm)) && /^(?:adjective|noun)/iu.test(right.label)) {
      return `Слово «${right.text}» выражает признак или характеристику${meaningfulGloss(right)}, а связка «${left.text}» передаёт время и лицо.${negativeSuffix}`;
    }
  }

  const modal = contentForms.find(word => KNOWN_MODALS.has(form(word)) || /\bmodal\b|модальн/iu.test(word.label));
  const infinitive = modal && contentForms.find(word => word !== modal && /^(?:verb|infinitive)/iu.test(word.label));
  if (modal && infinitive) {
    return `Модальный глагол «${modal.text}»${meaningfulGloss(modal)} выражает отношение к действию, а инфинитив «${infinitive.text}»${meaningfulGloss(infinitive)} называет само действие.${negativeSuffix}`;
  }

  const auxiliary = contentForms.find(word =>
    KNOWN_AUXILIARIES.has(form(word)) ||
    /^(?:auxiliary|verb \(auxiliary\)|вспомогательный глагол)/iu.test(word.label) ||
    /^(?:вспом\.|вспомогательный глагол)/iu.test(word.translation));
  const main = contentForms.find(word => word !== auxiliary && /^(?:verb|infinitive|participle|gerund)/iu.test(word.label) &&
    !/\bauxiliary\b/iu.test(word.label));

  if (auxiliary && main) {
    return `Слово «${main.text}» называет основное действие${meaningfulGloss(main)}, а вспомогательный глагол «${auxiliary.text}» передаёт грамматические признаки сказуемого.${negativeSuffix}`;
  }
  return undefined;
}

export interface DashedUnitNote {
  title: string;
  explanation: string;
}

const ITALIAN_AVERE_FORMS = new Set(['ho', 'hai', 'ha', 'abbiamo', 'avete', 'hanno', 'avevo', 'avevi', 'aveva', 'avevamo', 'avevate', 'avevano']);
const ITALIAN_ESSERE_FORMS = new Set(['sono', 'sei', 'è', 'siamo', 'siete', 'ero', 'eri', 'era', 'eravamo', 'eravate', 'erano']);
const ITALIAN_PAST_PARTICIPLE_LABELS = new Set([
  'participle', 'past participle', 'participle (past)', 'participle (passato prossimo)',
  'verb (past participle)', 'participio passato', 'verb (participio passato)', 'verb (passato prossimo)',
]);
const ITALIAN_REGULAR_PARTICIPLE_ENDINGS = new Map([['are', 'at'], ['ere', 'ut'], ['ire', 'it']]);

export function isItalianCompoundAuxiliary(token: Token): boolean {
  const lemma = (token.dictionary_form || '').trim().toLocaleLowerCase();
  const text = form(token);
  return lemma === 'avere' || lemma === 'essere' || ITALIAN_AVERE_FORMS.has(text) || ITALIAN_ESSERE_FORMS.has(text);
}

export function isItalianPastParticiple(token: Token, isEssere = false): boolean {
  const word = form(token);
  const lemma = (token.dictionary_form || '').trim().toLocaleLowerCase();
  const label = (token.label || '').trim().toLocaleLowerCase();
  if (word === lemma || /^(?:adjective|noun|adverb|pronoun)\b/u.test(label)) return false;
  if (isEssere && lemma && !/(?:are|ere|ire|rre)$/u.test(lemma)) return false;
  if (ITALIAN_PAST_PARTICIPLE_LABELS.has(label) || /\b(?:participle|participio|passato prossimo|trapassato)\b/u.test(label)) return true;
  const ending = ITALIAN_REGULAR_PARTICIPLE_ENDINGS.get(lemma.slice(-3));
  if (Boolean(ending) && word.slice(0, -1) === lemma.slice(0, -3) + ending && /[oaie]$/u.test(word)) return true;
  return /(?:are|ere|ire|rre)$/u.test(lemma) && /(?:to|so|sto|tto|rto|nto|sso)[oaie]$/u.test(word);
}

const RUSSIAN_ACTIVE_PARTICIPLE_GLOSS =
  /^(?:не )?\p{L}+ш(?:ий|ая|ее|ие|ей|его|ему|ем|ую|им|ими|их|ийся|аяся|ееся|иеся)$/iu;
const RUSSIAN_ACTIVE_PARTICIPLE =
  /^(не\s+)?(.+?)(вш|ш)(ий|ая|ее|ие|ей|его|ему|ем|ую|им|ими|их)(ся)?$/iu;

export function isRussianActiveParticipleGloss(translation: string): boolean {
  return RUSSIAN_ACTIVE_PARTICIPLE_GLOSS.test((translation || '').trim());
}

/** Replaces an isolated Russian participle gloss with the finite verb already used
 * in the sentence translation. Never invents a form when no match is found. */
export function repairRussianParticipleGloss(translation: string, literalTranslation = ''): string {
  const source = (translation || '').trim();
  const match = RUSSIAN_ACTIVE_PARTICIPLE.exec(source);
  if (!match) return source;
  const [, negation = '', stem, , , reflexive = ''] = match;
  const wantReflexive = Boolean(reflexive);
  const candidate = (literalTranslation || '').split(/[^\p{L}-]+/u).find(word => {
    if (!word) return false;
    const lower = word.toLocaleLowerCase();
    if (!lower.startsWith(stem.toLocaleLowerCase())) return false;
    if (RUSSIAN_ACTIVE_PARTICIPLE_GLOSS.test(lower)) return false;
    return wantReflexive ? /ся$/u.test(lower) : true;
  });
  return candidate ? `${negation}${candidate}` : source;
}

/**
 * Explains the joint work of words shown in one dashed frame. The frames
 * themselves stay caption-free; this note is used by the general explanation
 * and by the word-form card.
 */
export function describeDashedUnit(words: Token[], frame: DashedUnitFrame, language: string): DashedUnitNote | undefined {
  const indices = frame.indices.filter(index => words[index]);
  if (indices.length < 2) return undefined;

  if (frame.kind === 'predicate') {
    const group: TokenGroup = {
      clauseIndex: words[indices[0]].clauseIndex ?? 0,
      role: 'Predicate',
      tokenIndices: indices,
    };
    const explanation = describePredicateForms(words, group, language);
    if (explanation) return { title: 'Сказуемое целиком', explanation };
    const joined = indices.map(i => `«${words[i].text}»`).join(' + ');
    return {
      title: 'Сказуемое целиком',
      explanation: `Слова ${joined} выделены одной рамкой, потому что вместе образуют одно составное сказуемое.`,
    };
  }

  const articles = indices.filter(index => words[index].role === 'Article');
  const heads = indices.filter(index => words[index].role !== 'Article');
  if (!articles.length || !heads.length) return undefined;

  const head = words[heads[heads.length - 1]];
  const articleText = articles.map(index => `«${words[index].text}»`).join(' и ');
  const headText = `«${head.text}»`;
  const plural = articles.length > 1;
  const isIndefinite = articles.some(index =>
    formatArticleGloss(words[index].text, words[index].translation) === 'неопред.');
  return {
    title: 'Артикль и слово',
    explanation: `${plural ? 'Артикли' : 'Артикль'} ${articleText} и ${headText}${meaningfulGloss(head)} работают вместе: `
      + `${plural ? 'артикли показывают' : 'артикль показывает'}, что предмет `
      + `${isIndefinite ? 'пока не определён' : 'уже известен собеседнику'}, `
      + `а ${headText} называет сам предмет или лицо.`,
  };
}
