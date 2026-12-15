import type { SyntaxRole } from '../models/types';

export const AUXILIARY_VERB_GLOSS = 'вспом. гл.';

export const STRICT_ORDER: SyntaxRole[] = [
  'Predicate', 'Subject', 'Attribute', 'Attribute_Subject', 'Object',
  'Attribute_Object', 'Circumstance', 'Adverbial', 'Conjunction',
  'Preposition', 'Particle', 'Article', 'Other'
];

export const ROLE_TRANSLATIONS: Record<SyntaxRole, string> = {
  Subject: 'Подлежащее',
  Predicate: 'Сказуемое',
  Object: 'Дополнение',
  Attribute: 'Определение',
  Attribute_Subject: 'Определение (подлеж.)',
  Attribute_Object: 'Определение (дополн.)',
  Circumstance: 'Обстоятельство',
  Adverbial: 'Обстоятельство',
  Conjunction: 'Союз',
  Preposition: 'Предлог',
  Particle: 'Частица',
  Article: 'Артикль',
  Other: 'Другое'
};

export const formatRoleLabel = (role: SyntaxRole, referenceNumber?: number): string => {
  const base = ROLE_TRANSLATIONS[role] || role.replace('_', ' ');
  return referenceNumber !== undefined ? `${base} → ${referenceNumber}` : base;
};

export const getRoleColor = (role: SyntaxRole) => {
  switch (role) {
    case 'Subject': return '#3B82F6'; // Blue
    case 'Predicate': return '#EF4444'; // Red
    case 'Object': return '#F97316'; // Orange
    case 'Attribute':
    case 'Attribute_Subject':
    case 'Attribute_Object': return '#10B981'; // Green
    case 'Circumstance':
    case 'Adverbial': return '#8B5CF6'; // Purple
    case 'Conjunction': return '#64748B'; // Slate
    default: return '#CBD5E1'; // Gray
  }
};

const INDEFINITE_ARTICLES = new Set([
  'a', 'an',
  'un', 'uno', 'una', "un'",
  'unos', 'unas',
  'ein', 'eine', 'einen', 'einem', 'eines', 'einer',
  'des',
]);

export const formatArticleGloss = (text: string, translation?: string): string => {
  const normText = (text || '').normalize('NFC').replace(/[’‘]/gu, "'").trim().toLocaleLowerCase();
  const normTrans = (translation || '').trim().toLocaleLowerCase();
  if (INDEFINITE_ARTICLES.has(normText) || normTrans.includes('неопред')) {
    return 'неопред.';
  }
  return 'опред.';
};

const AUXILIARY_GLOSS_RE = /^\s*вспом(?:огательн\p{L}*|\.)(?:\s+гл(?:агол|\.)?(?:\s+будущего\s+времени)?)?\s*$/iu;

export const isAuxiliaryGloss = (translation?: string): boolean =>
  AUXILIARY_GLOSS_RE.test(translation || '');

export const formatAuxiliaryGloss = (translation?: string): string =>
  isAuxiliaryGloss(translation) ? AUXILIARY_VERB_GLOSS : (translation || '');

export const formatTokenTranslation = (token: { text: string; role?: SyntaxRole; label?: string; translation: string }): string => {
  if (token.role === 'Article' || token.label === 'Article') {
    return formatArticleGloss(token.text, token.translation);
  }
  if (isAuxiliaryGloss(token.translation)) {
    return AUXILIARY_VERB_GLOSS;
  }
  return token.translation;
};
