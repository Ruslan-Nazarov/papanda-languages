import { generateGeminiText, isGeminiConfigured } from './geminiClient';
import { learningFacts, type LearningSummary } from '../utils/statisticsReport';

export interface StatisticsReportPayload {
  summary: {
    totalWords: number;
    seenWords: number;
    learnedWords: number;
    showsToday: number;
  };
  activity: {
    totalShows14Days: number;
    activeDays: number;
  };
  languages: { code: string; label: string; knownWords: number }[];
  repetition: {
    unseenWords: number;
    buckets: { label: string; count: number }[];
  };
  imw: {
    overall: number;
    byLanguage: { code: string; label: string; score: number }[];
  };
  workoutEfficiency?: {
    totalAnswers: number;
    knownAnswers: number;
    percent: number;
  };
  /** UI-01E3 (S12): the programmatic long-term summary; the totals of the report come from it. */
  longTerm?: LearningSummary;
  /** Forms by label from the last saved analyses (window of up to 500), as before E2. */
  sentenceStatistics?: {
    totalAnalyses: number;
    uniqueSentences: number;
    todayAnalyses: number;
    topForms: { title: string; count: number; sentences: number }[];
    topCategories: { title: string; count: number }[];
  };
  structureSkills?: {
    role: string;
    roleLabel: string;
    language: string;
    independent: number;
    assisted: number;
    errors: number;
  }[];
}

const observedAttempts = (role: NonNullable<StatisticsReportPayload['structureSkills']>[number]) =>
  role.independent + role.assisted + role.errors;

export function buildStatisticsPrompt(payload: StatisticsReportPayload): string {
  const data = { ...payload, longTerm: undefined,
    structureSkills: payload.structureSkills?.map(role => ({ ...role, attempts: observedAttempts(role) })) };
  const facts = payload.longTerm ? learningFacts(payload.longTerm) : [];
  return `Ты — опытный лингвистический наставник и персональный репетитор в приложении Papanda для интервального изучения иностранных языков.
Проанализируй подробную статистику ученика и составь структурированный, вдохновляющий и практичный отчёт с рекомендациями.

Данные статистики ученика:
${JSON.stringify(data, null, 2)}
${facts.length ? `
Факты долговременной истории (вычислены приложением; это главные итоги, sentenceStatistics — лишь последнее окно сохранённых разборов):
${facts.map(line => '- ' + line).join('\n')}
` : ''}
Правила интерпретации:
- Используй только числа из данных и фактов. Не вычисляй новые проценты, доли, баллы и уровни, не придумывай показатели.
- Не делай вывод о степени освоения языка или явления: встречи и контексты — это наблюдения в разборах, а не знание.
- Если наблюдений недостаточно, прямо скажи об этом и не обобщай.
- Рекомендации — советы ученику. Они не меняют план генерации предложений и не выбирают грамматические цели.

Требования к ответу:
1. Отвечай на русском языке в дружелюбном, ясном и мотивирующем тоне.
2. Используй простой Markdown (заголовки ###, списки *, жирный шрифт **слово**). Не используй таблицы и HTML.
3. Ответ должен содержать строго 3 логических блока:

### 📊 Оценка темпа и словарного запаса
- Опиши охват базы (${payload.summary.seenWords} из ${payload.summary.totalWords}) и число закреплённых слов (${payload.summary.learnedWords}).
- Оцени индекс долговременного закрепления iMW (${payload.imw.overall.toFixed(1)}/100) и регулярность за 14 дней (${payload.activity.activeDays} акт. дней, ${payload.activity.totalShows14Days} показов).

### 🎯 Грамматика и разбор предложений
- Перескажи факты долговременной истории в формулировках «N встреч, M разных контекстов, X из Y оцениваемых ответов» и охват реестра.
- Для форм опиши зарегистрированные вхождения и число разборов с этой формой. Воздержись от выводов об освоенности и частотности языка.
- Для ролей покажи числа самостоятельных ответов, ответов с подсказкой и ошибок. Используй attempts как знаменатель наблюдаемых попыток. При малой выборке укажи её размер.

### 💡 Персональные рекомендации и план
- Сформулируй 2–4 чётких конкретных действия на сегодня и ближайшие 2–3 дня (например: довести слова из определенной корзины показов, попрактиковать разбор конкретной роли, распределить нагрузку).

Будь конкретен, опирайся на реальные цифры ученика, избегай абстрактных общих фраз.`;
}

export function generateHeuristicReport(payload: StatisticsReportPayload): string {
  const parts: string[] = [];

  // 1. Оценка темпа и словарного запаса
  parts.push('### 📊 Оценка темпа и словарного запаса');
  const seenPct = payload.summary.totalWords > 0
    ? Math.round((payload.summary.seenWords / payload.summary.totalWords) * 100)
    : 0;
  const learnedPct = payload.summary.seenWords > 0
    ? Math.round((payload.summary.learnedWords / payload.summary.seenWords) * 100)
    : 0;

  parts.push(
    `* **Охват словаря**: начато **${payload.summary.seenWords} из ${payload.summary.totalWords}** слов (${seenPct}% всей базы). Полностью закреплено: **${payload.summary.learnedWords}** (${learnedPct}% от просмотренных).`
  );

  const imwScore = payload.imw.overall;
  let imwComment = 'начальный уровень закрепления.';
  if (imwScore >= 50) imwComment = 'отличная глубина долговременной памяти!';
  else if (imwScore >= 20) imwComment = 'хорошая основа, словарный запас начинает надежно оседать в памяти.';
  else if (imwScore > 0) imwComment = 'слова находятся на начальных стадиях интервального повторения.';

  parts.push(
    `* **Индекс прочности iMW**: **${imwScore.toFixed(1)} / 100** — ${imwComment}`
  );

  if (payload.activity.activeDays > 0) {
    parts.push(
      `* **Регулярность**: **${payload.activity.activeDays}** из 14 дней были активными (суммарно **${payload.activity.totalShows14Days}** показов).`
    );
  }

  // 2. Грамматика и разбор предложений
  parts.push('\n### 🎯 Грамматика и разбор предложений');
  const facts = payload.longTerm ? learningFacts(payload.longTerm) : [];
  for (const fact of facts) parts.push(`* ${fact}`);
  if (facts.length && payload.sentenceStatistics && payload.sentenceStatistics.totalAnalyses > 0) {
    const topForms = payload.sentenceStatistics.topForms.slice(0, 4)
      .map(f => `**${f.title}** (${f.count} вхожд., в ${f.sentences} разб.)`).join(', ');
    if (topForms) parts.push(`* **Формы по меткам в последних ${payload.sentenceStatistics.totalAnalyses} сохранённых разборах**: ${topForms}.`);
  } else if (facts.length) {
    // The long-term facts above already cover the analyses.
  } else if (payload.sentenceStatistics && payload.sentenceStatistics.totalAnalyses > 0) {
    const topForms = payload.sentenceStatistics.topForms.slice(0, 4)
      .map(f => `**${f.title}** (${f.count} вхожд., в ${f.sentences} разб.)`).join(', ');
    parts.push(
      `* **Синтаксический разбор**: выполнено **${payload.sentenceStatistics.totalAnalyses}** завершённых разборов (${payload.sentenceStatistics.uniqueSentences} уникальных предложений).`
    );
    if (topForms) {
      parts.push(`* **Формы в завершённых разборах**: ${topForms}.`);
    }
  } else {
    parts.push(
      '* Разборы предложений пока не начаты или их мало. Регулярный разбор фраз помогает видеть грамматику в живом контексте.'
    );
  }

  if (payload.structureSkills && payload.structureSkills.length > 0) {
    for (const role of payload.structureSkills) {
      const attempts = observedAttempts(role);
      if (!attempts) continue;
      parts.push(`* **${role.roleLabel} (${role.language})**: самостоятельно ${role.independent} из ${attempts}, с подсказкой ${role.assisted}, ошибок ${role.errors}.`);
    }
  }

  // 3. Персональные рекомендации и план
  parts.push('\n### 💡 Персональные рекомендации и план');
  if (payload.repetition.unseenWords > 20) {
    parts.push(
      '1. **Подключайте новые слова**: в базе ещё много неначатых карточек. Добавляйте по 5–10 новых слов в ежедневные сессии.'
    );
  } else {
    parts.push(
      '1. **Интервальное повторение**: почти вся база уже начата. Сосредоточьтесь на словах с 6–15 показами, чтобы перевести их в долговременную память.'
    );
  }

  const practiceRole = payload.structureSkills?.find(s => s.errors > 0 || s.assisted > 0);
  if (practiceRole) {
    parts.push(
      `2. **Фокус на синтаксисе**: в самостоятельном разборе обратите внимание на роль **«${practiceRole.roleLabel.toLowerCase()}»** — старайтесь находить её без подсказок.`
    );
  } else {
    parts.push(
      '2. **Практика связей**: разберите 2–3 предложения во вкладке «Разбор», обращая внимание на окончания и порядок слов.'
    );
  }

  if (payload.summary.showsToday < 10) {
    parts.push(
      '3. **Цель на сегодня**: пройти хотя бы одну полноценную тренировку слов (10–15 показов), чтобы поддержать дневную динамику.'
    );
  } else {
    parts.push(
      '3. **Отличный темп**: план показов на сегодня выполнен. Краткое повторение перед сном поможет закрепить изученное.'
    );
  }

  return parts.join('\n');
}

export interface StatisticsReport {
  text: string;
  /** Who wrote the text: the model, or the local calculation over the same data. */
  source: 'model' | 'local';
  /** Why the model was not used; shown next to the report, never hidden. */
  notice?: string;
}

const isAbort = (error: unknown) => error instanceof Error && error.name === 'AbortError';

/** S12: the model report, or the local one with the reason shown. A cancellation is not turned into a report. */
export async function buildStatisticsReport(payload: StatisticsReportPayload, signal?: AbortSignal,
  mode: 'model' | 'local' = 'model'): Promise<StatisticsReport> {
  if (mode === 'local') return { text: generateHeuristicReport(payload), source: 'local' };
  if (!isGeminiConfigured()) {
    return { text: generateHeuristicReport(payload), source: 'local', notice: 'ИИ-шлюз не настроен: показан локальный отчёт по тем же данным.' };
  }
  try {
    return { text: await requestModelReport(payload, signal), source: 'model' };
  } catch (error) {
    if (isAbort(error) || signal?.aborted) throw error;
    const reason = error instanceof Error && error.message ? error.message : 'нет ответа';
    return { text: generateHeuristicReport(payload), source: 'local',
      notice: `Модель недоступна (${reason}). Показан локальный отчёт по тем же данным.` };
  }
}

function requestModelReport(payload: StatisticsReportPayload, signal?: AbortSignal) {
  const prompt = buildStatisticsPrompt(payload);
  return generateGeminiText(
    prompt,
    {
      modelProfile: 'ai-fast',
      taskName: 'analyzeStatisticsWithAi',
      temperature: 0.4,
      maxOutputTokens: 1024,
      thinkingConfig: { thinkingBudget: 256 },
    },
    undefined,
    signal
  );
}

/** Previous entry point (benchmark and older callers): the text only. */
export async function analyzeStatisticsWithAi(
  payload: StatisticsReportPayload,
  signal?: AbortSignal
): Promise<string> {
  if (!isGeminiConfigured()) {
    return generateHeuristicReport(payload);
  }
  try {
    const prompt = buildStatisticsPrompt(payload);
    return await generateGeminiText(
      prompt,
      {
        modelProfile: 'ai-fast',
        taskName: 'analyzeStatisticsWithAi',
        temperature: 0.4,
        maxOutputTokens: 1024,
        thinkingConfig: { thinkingBudget: 256 },
      },
      undefined,
      signal
    );
  } catch (error) {
    if (isAbort(error) || signal?.aborted) throw error;
    console.warn('AI analysis failed or offline, using heuristic fallback:', error);
    return generateHeuristicReport(payload);
  }
}
