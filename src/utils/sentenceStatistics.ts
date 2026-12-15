import type { Sentence } from '../models/types';
import { localDateKey } from './date';

export interface SentenceAnalysis {
  id: string;
  language: string;
  sentence: string;
  createdAt: string;
  labels: { label: string; count: number; examples: string[] }[];
}

// Use the card's annotations, never guess morphology from a word's spelling.
const LABELS: Record<string, string> = {
  adjective: 'Прилагательное', subject: 'Подлежащее', object: 'Дополнение',
  particle: 'Частица', place: 'Место', time: 'Время', conjunction: 'Союз',
  pronoun: 'Местоимение', auxiliary: 'Вспомогательный глагол', verb: 'Глагол',
  participle: 'Причастие', gerund: 'Герундий / деепричастие', adverb: 'Наречие',
  postposition: 'Послелог', article: 'Артикль', noun: 'Существительное',
  infinitive: 'Инфинитив', preposition: 'Предлог',
  past: 'Прошедшее время', present: 'Настоящее время', future: 'Будущее время',
  neg: 'Отрицательная форма', negative: 'Отрицательная форма', negation: 'Отрицательная форма',
  'past simple': 'Past Simple', 'present simple': 'Present Simple', 'future simple': 'Future Simple',
  'present perfect': 'Present Perfect', 'past perfect': 'Past Perfect',
  'present continuous': 'Present Continuous', 'past continuous': 'Past Continuous',
  'negative past': 'Отрицательное прошедшее время',
  'temporal participle': 'Временное причастие',
  passive: 'Страдательный залог', active: 'Действительный залог',
  reflexive: 'Возвратная форма', causative: 'Понудительный залог',
  plural: 'Множественное число', singular: 'Единственное число',
  possessive: 'Притяжательная форма',
  '1st person': '1-е лицо', '2nd person': '2-е лицо', '3rd person': '3-е лицо',
  '1st person possessive': 'Притяжательная форма (1-е лицо)',
  '2nd person possessive': 'Притяжательная форма (2-е лицо)',
  '3rd person possessive': 'Притяжательная форма (3-е лицо)',
  nominative: 'Именительный падеж',
  accusative: 'Винительный падеж', dative: 'Дательный падеж', genitive: 'Родительный падеж',
  locative: 'Местный падеж', ablative: 'Исходный падеж', instrumental: 'Творительный падеж',
  prepositional: 'Предложный падеж', vocative: 'Звательный падеж',
  conditional: 'Условное наклонение', imperative: 'Повелительное наклонение',
  indicative: 'Изъявительное наклонение', subjunctive: 'Сослагательное наклонение',
  optative: 'Желательное наклонение',
  interrogative: 'Вопросительная форма', impersonal: 'Безличная форма',
  proper: 'Имя собственное', temporal: 'Обстоятельство времени',
  copula: 'Глагол-связка', modal: 'Модальный глагол', articulated: 'Слитный предлог',
  masculine: 'Мужской род', feminine: 'Женский род', neuter: 'Средний род',
  comparative: 'Сравнительная степень', superlative: 'Превосходная степень',
  converb: 'Деепричастие', aorist: 'Аорист',
  definite: 'Определённая форма', indefinite: 'Неопределённая форма',
  demonstrative: 'Указательное местоимение', diminutive: 'Уменьшительно-ласкательная форма',
};
const normalize = (label: string) => label.trim().replace(/\s+/g, ' ').toLowerCase();
const NON_FORM_CATEGORIES = new Set([
  'adjective', 'subject', 'object', 'particle', 'place', 'time', 'conjunction', 'pronoun',
  'auxiliary', 'verb', 'adverb', 'postposition', 'article', 'noun', 'preposition',
]);

function lowercaseRussian(text: string): string {
  return /^[А-ЯЁ]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text;
}

function translateDetail(raw: string): string {
  const direct = LABELS[normalize(raw)];
  if (direct) return direct;
  const parts = raw.split(/\s*[,+]\s*/).filter(Boolean);
  if (parts.length <= 1) return raw.trim();
  return parts
    .map((part, index) => {
      const translated = LABELS[normalize(part)] ?? part.trim();
      return index === 0 ? translated : lowercaseRussian(translated);
    })
    .join(', ');
}

export function grammarLabel(label: string): { title: string; form: boolean } {
  const key = normalize(label);
  const match = /\(([^)]+)\)/.exec(label);
  const detail = match?.[1]?.trim();
  if (detail) {
    let title = translateDetail(detail);
    if (title === detail && /^-\S/.test(detail)) {
      const outer = label.slice(0, match!.index).trim();
      const outerTitle = LABELS[normalize(outer)];
      if (outerTitle) title = `${outerTitle} (${detail})`;
    }
    return { title, form: true };
  }
  return {
    title: translateDetail(label),
    form: ['participle', 'gerund', 'infinitive'].includes(key) || (!!LABELS[key] && !NON_FORM_CATEGORIES.has(key)),
  };
}

export function formatTimes(count: number): string {
  const abs = Math.abs(count);
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (mod100 >= 11 && mod100 <= 14) return `${count} раз`;
  if (mod10 === 1) return `${count} раз`;
  if (mod10 >= 2 && mod10 <= 4) return `${count} раза`;
  return `${count} раз`;
}

export function snapshotSentenceAnalysis(sentence: Sentence, id: string, now = Date.now()): SentenceAnalysis {
  const labels = new Map<string, SentenceAnalysis['labels'][number]>();
  for (const token of sentence.words) {
    const key = normalize(token.label);
    if (!key) continue;
    const row = labels.get(key) ?? { label: token.label.trim(), count: 0, examples: [] };
    row.count++;
    if (!row.examples.includes(token.text) && row.examples.length < 3) row.examples.push(token.text);
    labels.set(key, row);
  }
  return { id, language: sentence.language, sentence: sentence.sentence,
    createdAt: new Date(now).toISOString(), labels: [...labels.values()] };
}

export function summarizeSentenceAnalyses(analyses: SentenceAnalysis[], language?: string, now = Date.now()) {
  const selected = analyses.filter(item => !language || item.language === language);
  const rows = new Map<string, { title: string; form: boolean; count: number; sentences: number; examples: string[] }>();
  for (const item of selected) {
    const seen = new Set<string>();
    for (const label of item.labels) {
      const info = grammarLabel(label.label);
      const key = JSON.stringify([info.form, info.title]);
      const row = rows.get(key) ?? { ...info, count: 0, sentences: 0, examples: [] };
      row.count += label.count;
      if (!seen.has(key)) row.sentences++;
      seen.add(key);
      for (const example of label.examples) {
        if (!row.examples.includes(example) && row.examples.length < 3) row.examples.push(example);
      }
      rows.set(key, row);
    }
  }
  const sorted = [...rows.values()].sort((a, b) => b.count - a.count || a.title.localeCompare(b.title, 'ru'));
  return {
    total: selected.length,
    unique: new Set(selected.map(item => JSON.stringify([item.language, item.sentence.trim().toLowerCase()]))).size,
    today: selected.filter(item => localDateKey(new Date(item.createdAt)) === localDateKey(new Date(now))).length,
    forms: sorted.filter(row => row.form), categories: sorted.filter(row => !row.form),
  };
}
