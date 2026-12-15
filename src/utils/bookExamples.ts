import type { SyntaxRole, Token } from '../models/types';

export interface BoldSegment {
  text: string;
  bold: boolean;
}

export interface BookSentenceToken {
  text: string;
  punctuation: string;
  segments: BoldSegment[];
  role: SyntaxRole;
  roleLabel: string;
  groupId?: string;
  token: Token;
}

export interface ParsedBookSentence {
  sentence: string;
  translation?: string;
  tokens: BookSentenceToken[];
}

export interface InlineExampleSplit {
  beforeMarkdown: string;
  example: ParsedBookSentence;
}

const ROLE_PATTERNS: Array<{ match: RegExp; role: SyntaxRole; label: string }> = [
  { match: /подлежащ/i, role: 'Subject', label: 'подлежащее' },
  { match: /сказуем|глагол|инфинитив/i, role: 'Predicate', label: 'сказуемое' },
  { match: /прям\p{L}*\s+дополнени/iu, role: 'Object', label: 'прямое дополнение' },
  { match: /косвен\p{L}*\s+дополнени/iu, role: 'Object', label: 'косвенное дополнение' },
  { match: /дополнени|падеж|объектное местоимени/i, role: 'Object', label: 'дополнение' },
  { match: /определени/i, role: 'Attribute', label: 'определение' },
  { match: /обстоятельств/i, role: 'Circumstance', label: 'обстоятельство' },
  { match: /вопросительн\p{L}*\s+слов/iu, role: 'Other', label: 'вопросительное слово' },
  { match: /вопросительн\p{L}*\s+частиц/iu, role: 'Particle', label: 'вопросительная частица' },
  { match: /союз/i, role: 'Conjunction', label: 'союз' },
  { match: /предлог/i, role: 'Preposition', label: 'предлог' },
  { match: /частиц/i, role: 'Particle', label: 'частица' },
  { match: /артикль/i, role: 'Article', label: 'артикль' },
];

export function mapRussianRoleLabel(label: string): { role: SyntaxRole; roleLabel: string } {
  const found = ROLE_PATTERNS.find(item => item.match.test(label));
  return found ? { role: found.role, roleLabel: found.label } : { role: 'Other', roleLabel: label.trim() || 'слово' };
}

function parseBoldSegments(raw: string): { plain: string; segments: BoldSegment[] } {
  const segments: BoldSegment[] = [];
  const re = /\*\*([^*]+)\*\*/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw)) !== null) {
    if (match.index > last) {
      segments.push({ text: raw.slice(last, match.index), bold: false });
    }
    segments.push({ text: match[1], bold: true });
    last = match.index + match[0].length;
  }
  if (last < raw.length) {
    segments.push({ text: raw.slice(last), bold: false });
  }
  if (segments.length === 0) {
    segments.push({ text: raw, bold: false });
  }
  return { plain: segments.map(s => s.text).join(''), segments };
}

const KZ_SUBJECT_PRONOUNS = new Set(['ол', 'мен', 'сен', 'сіз', 'біз', 'олар', 'осы', 'сол']);
const KZ_DEMONSTRATIVES = new Set(['бұл', 'осы', 'сол', 'мына', 'ана']);
const EN_SUBJECTS = new Set(['i', 'you', 'he', 'she', 'it', 'we', 'they', 'я', 'ты', 'он', 'она', 'оно', 'мы', 'вы', 'они', 'ich', 'du', 'er', 'sie', 'es', 'wir', 'ihr', 'io', 'tu', 'lui', 'lei', 'noi', 'voi', 'loro', 'je', 'il', 'elle', 'nous', 'vous', 'ils', 'elles', 'yo', 'tú', 'él', 'ella', 'usted', 'nosotros', 'ellos', 'ellas']);
const EN_ARTICLES = new Set(['a', 'an', 'the', 'der', 'die', 'das', 'ein', 'eine', 'einen', 'einem', 'eines', 'einer', 'dem', 'den', 'il', 'lo', 'la', "l'", 'i', 'gli', 'le', 'un', 'uno', 'una', "un'", 'les', 'une', 'des', 'el', 'los', 'las', 'unos', 'unas']);

function inferWordRole(
  plainLower: string,
  hasBold: boolean,
  language: string,
  index: number,
  allPlainLower: string[],
  predicateIndex: number,
): { role: SyntaxRole; roleLabel: string } {
  if (hasBold) return { role: 'Predicate', roleLabel: 'сказуемое' };
  if (language === 'kz') {
    if (KZ_DEMONSTRATIVES.has(plainLower) && index + 1 < allPlainLower.length) {
      return { role: 'Attribute', roleLabel: 'определение' };
    }
    if (KZ_SUBJECT_PRONOUNS.has(plainLower)) {
      return { role: 'Subject', roleLabel: 'подлежащее' };
    }
    if (index > 0 && KZ_DEMONSTRATIVES.has(allPlainLower[index - 1])) {
      return { role: 'Subject', roleLabel: 'подлежащее' };
    }
    if (predicateIndex > index && index === 1 && KZ_SUBJECT_PRONOUNS.has(allPlainLower[0])) {
      return { role: 'Object', roleLabel: 'дополнение' };
    }
    return { role: 'Other', roleLabel: 'слово в предложении' };
  }
  if (EN_SUBJECTS.has(plainLower)) return { role: 'Subject', roleLabel: 'подлежащее' };
  if (EN_ARTICLES.has(plainLower)) return { role: 'Article', roleLabel: 'артикль' };
  return { role: 'Other', roleLabel: 'слово в предложении' };
}

function assignPredicateGroups(tokens: BookSentenceToken[]): BookSentenceToken[] {
  let groupCounter = 0;
  let i = 0;
  while (i < tokens.length) {
    if (tokens[i].role === 'Predicate') {
      let j = i + 1;
      while (j < tokens.length && tokens[j].role === 'Predicate' && !tokens[j - 1].punctuation) {
        j++;
      }
      if (j - i >= 2) {
        groupCounter += 1;
        const gid = `pred-${groupCounter}`;
        for (let k = i; k < j; k++) tokens[k].groupId = gid;
      }
      i = j;
    } else {
      i += 1;
    }
  }
  return tokens;
}

export function parseBookSentence(
  sentenceMarkdown: string,
  language: string,
  translation?: string,
): ParsedBookSentence {
  const cleanedMd = sentenceMarkdown
    .trim()
    .replace(/^\*(?!\*)(.+)\*$/, '$1')
    .replace(/\*\*([^*]+)\*\*/g, (_, inner: string) => inner.split(/\s+/).map(w => `**${w}**`).join(' '));
  const expandedBoldMd = cleanedMd.replace(/\*\*([^*]+)\*\*/g, (_, inner: string) =>
    inner.split(/\s+/).filter(Boolean).map(w => `**${w}**`).join(' '),
  );
  const rawWords = expandedBoldMd.split(/\s+/).filter(Boolean);
  const parsedWords = rawWords.map(raw => {
    const punctMatch = raw.match(/^(.*?)([.,!?;:]+)$/);
    const coreMd = punctMatch ? punctMatch[1] : raw;
    const punctuation = punctMatch ? punctMatch[2] : '';
    const { plain, segments } = parseBoldSegments(coreMd);
    const hasBold = segments.some(s => s.bold);
    return { plain, punctuation, segments, hasBold };
  });

  const allPlainLower = parsedWords.map(w => w.plain.toLocaleLowerCase());
  const predicateIndex = parsedWords.findIndex(w => w.hasBold);

  const tokens: BookSentenceToken[] = parsedWords.map((w, index) => {
    const { role, roleLabel } = inferWordRole(
      w.plain.toLocaleLowerCase(),
      w.hasBold,
      language,
      index,
      allPlainLower,
      predicateIndex,
    );
    const fullText = w.plain + w.punctuation;
    return {
      text: w.plain,
      punctuation: w.punctuation,
      segments: w.segments,
      role,
      roleLabel,
      token: {
        text: fullText,
        label: roleLabel,
        role,
        translation: '',
        is_in_my_dict: false,
      },
    };
  });

  const sentence = parsedWords.map(w => w.plain + w.punctuation).join(' ');
  return {
    sentence,
    ...(translation ? { translation } : {}),
    tokens: assignPredicateGroups(tokens),
  };
}

export function parseBreakdownBookSentence(
  breakdownMarkdown: string,
  _language: string,
  translation?: string,
  sentenceOverride?: string,
): ParsedBookSentence | null {
  const normalized = breakdownMarkdown.replace(/\\\[/g, '[').replace(/\\\]/g, ']').replace(/\s+/g, ' ').trim();
  const re = /([^\s[\]]+(?:\s+[^\s[\]]+)*?)\s*\[([^\]]+)\]([.,!?;:]?)/g;
  const tokens: BookSentenceToken[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(normalized)) !== null) {
    const rawPhrase = match[1].trim();
    const rawRole = match[2].trim();
    const punct = match[3] || '';
    const { role, roleLabel } = mapRussianRoleLabel(rawRole);
    const { plain, segments } = parseBoldSegments(rawPhrase);
    const cleanText = plain.replace(/^[,.;:?!]+|[,.;:?!]+$/g, '').trim();
    if (!cleanText) continue;
    tokens.push({
      text: cleanText,
      punctuation: punct,
      segments,
      role,
      roleLabel,
      token: {
        text: cleanText + punct,
        label: roleLabel,
        role,
        translation: '',
        is_in_my_dict: false,
      },
    });
  }
  if (tokens.length < 2) return null;
  const sentence = sentenceOverride || tokens.map(t => t.text + t.punctuation).join(' ');
  return {
    sentence,
    ...(translation ? { translation } : {}),
    tokens: assignPredicateGroups(tokens),
  };
}

export function splitInlineExampleFromMarkdown(
  markdown: string,
  language: string,
): InlineExampleSplit | null {
  if (language === 'method' || language === 'scheme') return null;
  const match = markdown.match(/^([\s\S]*?(?:^|[\s.(«])Например:)\s+(.+?)\s+[–—-]\s+([А-ЯЁ][^.\n]*\.?)\s*$/u);
  if (!match) return null;
  const beforeMarkdown = match[1].trim();
  const sentenceMd = match[2].trim();
  const translation = match[3].trim();
  const plainSentence = sentenceMd.replace(/\*\*/g, '').replace(/\*/g, '').trim();

  const words = plainSentence.split(/\s+/).filter(Boolean);
  if (words.length < 2 || words.length > 18) return null;

  if (language !== 'ru') {
    if (language !== 'kz' && /[а-яА-ЯёЁ]/.test(plainSentence)) return null;
    const hasForeignScript = language === 'kz'
      ? /[әғқңөұүһі]/i.test(plainSentence)
      : /[a-z]/i.test(plainSentence);
    if (!hasForeignScript) return null;
  }

  return {
    beforeMarkdown,
    example: parseBookSentence(sentenceMd, language, translation),
  };
}
