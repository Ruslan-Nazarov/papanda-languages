import { LANGUAGES } from '../constants/languages';
import type { StudyHistory } from '../store/studyHistory';
import { grammarRows, observedAnswers, registryCoverage, summarizeLongTermAnalyses, wordConsolidation, type LongPeriod } from './longTermStatistics';
import { formatStudyDuration } from './studyTime';

/**
 * S12: one programmatic summary of the long-term history, shared by the screen,
 * the local report and the model prompt. The model interprets these numbers;
 * it never computes or invents others. No mastery level, no score.
 */
export const MIN_ANALYSES_FOR_PATTERNS = 5;
export const MIN_ANSWERS_FOR_PATTERNS = 10;

export interface PhenomenonSummary {
  title: string;
  encounters: number;
  occurrences: number;
  sentences: number;
  contexts: number;
  lemmas: number;
}

export interface LanguageSummary {
  code: string;
  label: string;
  analyses: number;
  uniqueSentences: number;
  /** Analyses with a confirmed grammatical projection, and with only the fact of the analysis. */
  projected: number;
  countsOnly: number;
  coverage?: { observed: number; total: number; version: string };
  phenomena: PhenomenonSummary[];
  answers: { independent: number; assisted: number; error: number; disputed: number; skipped: number; evaluated: number };
  studyMs: number;
  consolidated: number;
  insufficient: string[];
}

export interface LearningSummary {
  period: string;
  since: number;
  languages: LanguageSummary[];
}

const label = (code: string) => LANGUAGES.find(item => item.code === code)?.label ?? code;

export function buildLearningSummary(history: StudyHistory, languages: string[], period: LongPeriod, now: number,
  studyTime: Record<string, number>): LearningSummary {
  let title = '';
  const rows = languages.map<LanguageSummary>(code => {
    const analyses = summarizeLongTermAnalyses(history, code, period, now);
    title = analyses.title;
    const grammar = grammarRows(history, code, period, now);
    const answers = observedAnswers(history, code, period, now);
    const coverage = registryCoverage(history, code);
    const evaluated = answers.denominator;
    const insufficient: string[] = [];
    if (analyses.total < MIN_ANALYSES_FOR_PATTERNS) {
      insufficient.push(`разборов меньше ${MIN_ANALYSES_FOR_PATTERNS} (${analyses.total})`);
    }
    if (evaluated < MIN_ANSWERS_FOR_PATTERNS) {
      insufficient.push(`оцениваемых ответов меньше ${MIN_ANSWERS_FOR_PATTERNS} (${evaluated})`);
    }
    return {
      code, label: label(code), analyses: analyses.total, uniqueSentences: analyses.unique,
      projected: analyses.projected, countsOnly: analyses.countsOnly,
      ...(code === 'kz' ? { coverage: { observed: coverage.observed, total: coverage.total, version: coverage.version } } : {}),
      phenomena: [...grammar].sort((a, b) => b.encounters - a.encounters || b.contexts - a.contexts || a.title.localeCompare(b.title, 'ru'))
        .slice(0, 5).map(row => ({ title: row.title, encounters: row.encounters, occurrences: row.occurrences,
          sentences: row.sentences, contexts: row.contexts, lemmas: row.lemmas.length })),
      answers: { ...answers.totals, evaluated },
      studyMs: studyTime[code] ?? 0,
      consolidated: wordConsolidation(history, code, period, now).reached,
      insufficient,
    };
  });
  return { period: title, since: history.since, languages: rows };
}

export const plural = (n: number, one: string, few: string, many: string) => {
  const mod10 = n % 10, mod100 = n % 100;
  return mod10 === 1 && mod100 !== 11 ? one : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? few : many;
};

export interface LearningFactGroup {
  /** Language and period, named once for the lines below. */
  heading: string;
  lines: string[];
}

/** The same lines are shown on the screen, used by the local report and passed to the model.
 * Language and period are named once per group (UI-01F: the repeated prefix hurt readability). */
export function learningFactGroups(summary: LearningSummary): LearningFactGroup[] {
  const period = summary.period.charAt(0).toLowerCase() + summary.period.slice(1);
  return summary.languages.map(language => {
    const lines: string[] = [];
    lines.push(`${language.analyses} ${plural(language.analyses, 'завершённый разбор', 'завершённых разбора', 'завершённых разборов')}` +
      ` (${language.uniqueSentences} ${plural(language.uniqueSentences, 'разное предложение', 'разных предложения', 'разных предложений')}),` +
      ` из них с подтверждённой грамматикой ${language.projected}, только факт разбора ${language.countsOnly}.`);
    if (language.coverage) {
      // The registry coverage is always over the whole history; say so only when the period is shorter.
      lines.push(`Явлений реестра ${language.coverage.version} наблюдалось ${language.coverage.observed} из ${language.coverage.total}` +
        (period === 'за всё время' ? '.' : ' (за всё время).'));
    } else lines.push('Локальной грамматической базы нет, явления не считаются.');
    for (const item of language.phenomena) {
      lines.push(`«${item.title}» — ${item.encounters} ${plural(item.encounters, 'встреча', 'встречи', 'встреч')},` +
        ` ${item.contexts} ${plural(item.contexts, 'разный контекст', 'разных контекста', 'разных контекстов')},` +
        ` ${item.lemmas} ${plural(item.lemmas, 'разная лемма', 'разных леммы', 'разных лемм')}.`);
    }
    const a = language.answers;
    lines.push(a.evaluated
      ? `Самостоятельно ${a.independent} из ${a.evaluated} оцениваемых ответов (с подсказкой ${a.assisted}, ошибок ${a.error}; спорных ${a.disputed} и пропусков ${a.skipped} в знаменатель не входят).`
      : 'Оцениваемых ответов в «Разбери сам» нет.');
    lines.push(`Время изучения ${formatStudyDuration(language.studyMs)}; разных слов, достигших критерия «Знаю» в периоде: ${language.consolidated}.`);
    if (language.insufficient.length) {
      lines.push(`Наблюдений недостаточно — ${language.insufficient.join(', ')}; выводы о закономерностях не делаются.`);
    }
    return { heading: `${language.label} · ${period}`, lines };
  });
}

/** Flat form for the local report and the prompt: each group starts with its heading line. */
export function learningFacts(summary: LearningSummary): string[] {
  return learningFactGroups(summary).flatMap(group => [`${group.heading}:`, ...group.lines]);
}
