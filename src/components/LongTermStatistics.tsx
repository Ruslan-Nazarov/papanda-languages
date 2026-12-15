import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import PapandaAction from './PapandaAction';
import { GrammarTerms, TermHelp } from './GrammarTerms';
import { ACCENT, ACCENT_DARK, ACCENT_LIGHT, UI } from '../constants/theme';
import { LANGUAGES } from '../constants/languages';
import { ROLE_TRANSLATIONS } from '../constants/sentencePresentation';
import type { SyntaxRole } from '../models/types';
import { CATEGORY_ORDER, CATEGORY_TITLES, type PhenomenonCategory } from '../services/grammarRegistry';
import { grammarFor } from '../services/wordFormGrammar';
import { useStudyHistoryStore } from '../store/studyHistoryStore';
import { useStore } from '../store/useStore';
import { sentenceFingerprint } from '../utils/sentenceValidation';
import { languageCode } from '../store/studyHistory';
import { useStudyTimeStore } from '../store/studyTimeStore';
import { OUTCOMES, type Outcome } from '../store/studyHistory';
import {
  formatBinDate, formatSince, grammarRows, observedAnswers, qualitativeChanges, registryCoverage,
  summarizeLongTermAnalyses, wordConsolidation, type GrammarRow, type LongPeriod, type QualitativeChange,
} from '../utils/longTermStatistics';
import { formatStudyDuration, summarizeLanguageTime } from '../utils/studyTime';
import { plural } from '../utils/statisticsReport';

const count = (n: number, one: string, few: string, many: string) => `${n} ${plural(n, one, few, many)}`;
/** Dates end with «г.»: no second full stop after them. */
const endSentence = (text: string) => text.endsWith('.') ? text : text + '.';

const PERIOD_NOTE: Record<LongPeriod, string> = { week: 'Текущая неделя', month: 'Текущий месяц', all: 'Всё время' };
const languageLabel = (code: string) => LANGUAGES.find(item => item.code === code)?.label ?? code;
const days = (ms: number) => Math.floor(ms / 86_400_000);
const recency = (last: number, now: number) => {
  const passed = days(now - last);
  return passed <= 0 ? 'сегодня' : passed === 1 ? 'вчера' : `${passed} дн. назад`;
};
const roleTitle = (role: string) => ROLE_TRANSLATIONS[role as SyntaxRole] ?? role;
const combination = (key: string) => key
  ? 'вместе с: ' + key.split('+').map(id => CATEGORY_TITLES[id as PhenomenonCategory]?.toLowerCase() ?? id).join(', ')
  : 'без других категорий в той же форме';
const complexity = (key: string) => {
  const [affixes, categories, words, clauses] = key.split('.').map(Number);
  return `аффиксов ${affixes} · категорий ${categories} · слов ${words} · ${clauses > 1 ? `частей предложения ${clauses}` : 'простое предложение'}`;
};
const changeTitle = (change: QualitativeChange) => {
  switch (change.kind) {
    case 'combination': return 'Впервые ' + combination(change.value);
    case 'role': return 'Впервые в функции: ' + roleTitle(change.value).toLowerCase();
    case 'complex': return 'Впервые в сложном предложении';
    case 'construction': return `Впервые в составе конструкции из ${change.value} слов`;
    case 'lemma': return 'Новая лемма: ' + change.value;
  }
};

function Card({ title, testID, children, note }: React.PropsWithChildren<{ title: string; testID?: string; note?: string }>) {
  return <View testID={testID} style={s.card}>
    <Text accessibilityRole="header" style={s.title}>{title}</Text>
    {note && <Text style={s.note}>{note}</Text>}
    {children}
  </View>;
}
function Numbers({ items }: { items: [string, string | number][] }) {
  return <View style={s.numbers}>
    {items.map(([label, value]) => <View key={label} style={s.number} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={s.value}>{value}</Text>
      <Text style={s.label}>{label}</Text>
    </View>)}
  </View>;
}
function Row({ label, value }: { label: string; value: string | number }) {
  return <View style={s.row}><Text style={s.rowLabel}>{label}</Text><Text style={s.rowValue}>{value}</Text></View>;
}
function Bars({ bars, unit }: { bars: { start: string; label: string; title: string; count: number }[]; unit: string }) {
  const max = Math.max(1, ...bars.map(bar => bar.count));
  return <View>
    <View style={s.chart}>
      {bars.map(bar => <View key={bar.start} style={s.column} accessible accessibilityLabel={`${bar.title}: ${unit} ${bar.count}`}>
        <Text style={s.count}>{bar.count || ''}</Text>
        <View style={[s.bar, { height: 64 * bar.count / max }]} />
      </View>)}
    </View>
    <View style={s.axis} aria-hidden>{bars.map(bar => <Text key={bar.start} numberOfLines={1} style={s.tick}>{bar.label}</Text>)}</View>
  </View>;
}

/** Long-term analyses (S07): totals, chart, how they were completed and where the sentences came from. */
export function AnalysesOverview({ language, period, now }: { language: string; period: LongPeriod; now: number }) {
  const history = useStudyHistoryStore(state => state.history);
  const summary = useMemo(() => summarizeLongTermAnalyses(history, language, period, now), [history, language, period, now]);
  const migration = history.migration;
  // S07: accepted cards waiting in the queue are shown apart and never enter the analyses.
  const pending = useStore(state => state.generatedSentences.filter(card => languageCode(card.language) === language &&
    !state.studiedSentences[sentenceFingerprint(card.language, card.sentence)]).length);
  return <Card testID="statistics-analyses" title="Разборы предложений · вся история"
    note={`${languageLabel(language)} · ${PERIOD_NOTE[period]} · ${summary.title}`}>
    <Numbers items={[['разборов', summary.total], ['разных фраз', summary.unique], ['повторных в периоде', summary.repeats]]} />
    {summary.total ? <Bars bars={summary.bars} unit="разборов" /> : <Text style={s.empty}>За этот период нет завершённых разборов.</Text>}
    <Text style={s.subtitle}>Как завершён разбор</Text>
    <Row label="Раскрыты все блоки" value={summary.kinds.reveal} />
    <Row label="Открыт перевод" value={summary.kinds.translation} />
    <Row label="Завершено упражнение «Разбери сам»" value={summary.kinds.exercise} />
    {summary.kinds.legacy > 0 && <Row label="До начала долговременного учёта (вид не записывался)" value={summary.kinds.legacy} />}
    <Text style={s.subtitle}>Откуда предложение</Text>
    <Row label="Чтение" value={summary.origins.reading} />
    <Row label="Сгенерированные карточки" value={summary.origins.generated} />
    <Row label="Свои карточки" value={summary.origins.manual} />
    <Row label="Встроенные карточки" value={summary.origins.seed} />
    {summary.origins.legacy > 0 && <Row label="Неизвестно (до начала учёта)" value={summary.origins.legacy} />}
    <Text style={s.subtitle}>Качество данных</Text>
    <Row label="С подтверждённой грамматической проекцией" value={summary.projected} />
    <Row label="Только факт разбора, без деталей" value={summary.countsOnly} />
    <Row label="Неоднозначных позиций (не засчитаны как явления)" value={summary.uncertain} />
    <Row label="Ожидают в очереди сгенерированных (не засчитаны, сейчас)" value={pending} />
    <Text style={s.note}>
      Разбор засчитывается один раз на показ карточки: полное раскрытие, перевод или завершённое упражнение. Повторный разбор той же фразы
      считается снова и отмечен как повторный в периоде. Генерация, очередь, открытие слова, эксперимент, закладка и само чтение разбором не считаются.
      {'\n'}Долговременная история ведётся с {formatSince(history.since)}
      {migration ? `; из прежнего окна последних разборов перенесено ${migration.events}, из них с восстановленными деталями ${migration.restored} (по единственной совпадающей карточке), только счётчик — ${migration.countsOnly}.` : '.'}
    </Text>
  </Card>;
}

function PhenomenonDetails({ row, language, period, now }: { row: GrammarRow; language: string; period: LongPeriod; now: number }) {
  const history = useStudyHistoryStore(state => state.history);
  const { changes, observedBefore } = useMemo(() => qualitativeChanges(history, language, row.id, period, now),
    [history, language, row.id, period, now]);
  return <View testID={`grammar-details-${row.id}`} style={s.details}>
    <Row label="Формы в разборах" value={row.forms.join(', ') || '—'} />
    <Row label="Леммы" value={row.lemmas.length ? row.lemmas.slice(0, 12).join(', ') + (row.lemmas.length > 12 ? ` и ещё ${row.lemmas.length - 12}` : '') : 'не подтверждены'} />
    <Row label="Функции в предложении" value={Object.entries(row.roles).map(([role, n]) => `${roleTitle(role).toLowerCase()} ${n}`).join(', ')} />
    <Text style={s.subtitle}>Фактические сочетания на одном слове</Text>
    {Object.entries(row.combinations).sort((a, b) => b[1] - a[1]).map(([key, n]) => <Row key={key} label={combination(key)} value={n} />)}
    <Text style={s.subtitle}>Признаки сложности (вектор, не балл)</Text>
    {Object.entries(row.complexity).sort((a, b) => b[1] - a[1]).map(([key, n]) => <Row key={key} label={complexity(key)} value={n} />)}
    <Text style={s.subtitle}>Наблюдавшиеся изменения в периоде</Text>
    {changes.length ? changes.map(change => <Row key={change.kind + change.value}
      label={`${changeTitle(change)} · ${formatBinDate(change.first)}`} value={change.count} />)
      : <Text style={s.note}>В этом периоде нового употребления не наблюдалось{observedBefore.length ? '; встречались уже знакомые сочетания и функции.' : '.'}</Text>}
    <Text style={s.note}>
      Впервые встретилось: {endSentence(formatBinDate(row.first))} Это наблюдения разборов, а не оценка владения: сложное употребление не заменяет простое,
      а неизвестные признаки не считаются нулём. Примеры целых предложений хранятся только в последних разборах; здесь показаны сами формы.
    </Text>
  </View>;
}

/** Phenomena (S09/S10) against the versioned registry of the local grammar base. */
export function GrammarStatistics({ language, period, now }: { language: string; period: LongPeriod; now: number }) {
  const history = useStudyHistoryStore(state => state.history);
  const rows = useMemo(() => grammarRows(history, language, period, now), [history, language, period, now]);
  const coverage = useMemo(() => registryCoverage(history, language), [history, language]);
  const [open, setOpen] = useState<string>();
  const [showMissing, setShowMissing] = useState(false);
  if (!grammarFor(language)) {
    return <Card testID="statistics-grammar" title="Грамматика">
      <Text style={s.empty}>Для языка «{languageLabel(language)}» в приложении нет локальной базы грамматики. Явления не выделяются и не придумываются;
        разборы этого языка учитываются в разделе «Предложения», а метки карточек — в таблице частых форм.</Text>
    </Card>;
  }
  const categories = CATEGORY_ORDER.filter(category => rows.some(row => row.category === category));
  return <GrammarTerms language={language} subject="Статистика грамматики">
    <Card testID="statistics-grammar" title="Грамматика в разборах"
      note={`${languageLabel(language)} · ${PERIOD_NOTE[period]}. Вхождения — позиции в предложениях, встречи — разборы с явлением.`}>
      <Text style={s.body}>Наблюдалось {coverage.observed} из {coverage.total} явлений реестра локальной базы ({coverage.version}) за всё время.
        Это охват реестра, а не всей грамматики языка.</Text>
      <PapandaAction testID="grammar-missing-toggle" aria-expanded={showMissing} style={s.link} onPress={() => setShowMissing(v => !v)}>
        <Text style={s.linkText}>{showMissing ? 'Скрыть не встречавшиеся' : `Не встречались: ${coverage.missing.length}`}</Text>
      </PapandaAction>
      {showMissing && <Text style={s.note}>{coverage.missing.map(item => item.title).join(' · ') || 'Все явления реестра уже встречались.'}</Text>}
      {!rows.length && <Text style={s.empty}>В этом периоде нет разборов с подтверждённой грамматической проекцией.</Text>}
      {categories.map(category => <View key={category} style={s.category}>
        <Text accessibilityRole="header" style={s.subtitle}>{CATEGORY_TITLES[category]}</Text>
        {rows.filter(row => row.category === category).map(row => <View key={row.id} style={s.phenomenon}>
          <View style={s.phenomenonHead}>
            <PapandaAction testID={`grammar-row-${row.id}`} aria-expanded={open === row.id} style={s.phenomenonButton}
              accessibilityLabel={`${row.title}: вхождений ${row.occurrences}, встреч ${row.encounters}`}
              onPress={() => setOpen(current => current === row.id ? undefined : row.id)}>
              <Text style={s.phenomenonTitle}>{row.title}</Text>
              <Text style={s.rowMeta}>{count(row.occurrences, 'вхождение', 'вхождения', 'вхождений')} · {count(row.encounters, 'встреча', 'встречи', 'встреч')} · {count(row.sentences, 'разная фраза', 'разных фразы', 'разных фраз')}</Text>
              <Text style={s.rowMeta}>{count(row.lemmas.length, 'лемма', 'леммы', 'лемм')} · {count(row.contexts, 'контекст', 'контекста', 'контекстов')} · последняя {recency(row.last, now)}</Text>
            </PapandaAction>
            {row.termId && <TermHelp id={row.termId} title={row.title} />}
          </View>
          {open === row.id && <PhenomenonDetails row={row} language={language} period={period} now={now} />}
        </View>)}
      </View>)}
      <Text style={s.note}>Явление засчитывается, только если разметка карточки совпала с локальным чтением грамматики; неоднозначные позиции
        не засчитываются. Учебная частота в ваших разборах не равна частоте в языке. Контекст — функция слова, простое или сложное предложение и
        сказуемое той же части (версия obs2; в записях до неё множественное число в сочетаниях названо «время»).</Text>
    </Card>
  </GrammarTerms>;
}

const OUTCOME_TITLES: Record<Outcome, string> = {
  independent: 'Верно самостоятельно', assisted: 'Верно с подсказкой', error: 'Ошибка', disputed: 'Спорные', skipped: 'Пропущено',
};

/** Observed answers (S08): the denominator is explicit, disputes and skips apart, no mastery claims. */
export function ObservedAnswers({ language, period, now }: { language: string; period: LongPeriod; now: number }) {
  const history = useStudyHistoryStore(state => state.history);
  const answers = useMemo(() => observedAnswers(history, language, period, now), [history, language, period, now]);
  const { totals, denominator } = answers;
  return <Card testID="statistics-answers" title="Ответы в упражнении «Разбери сам»" note={`${languageLabel(language)} · ${PERIOD_NOTE[period]}`}>
    {denominator === 0 && !totals.disputed && !totals.skipped
      ? <Text style={s.empty}>Нет данных: в этом периоде нет оцениваемых ответов.</Text>
      : <>
        <Text style={s.body}>{totals.independent} из {denominator} оцениваемых ответов — верно самостоятельно, {totals.assisted} — с подсказкой,
          {' '}{totals.error} — ошибки. Спорные ({totals.disputed}) и пропуски ({totals.skipped}) в знаменатель не входят.</Text>
        {[...answers.byRole.entries()].map(([role, row]) => <Row key={role} label={roleTitle(role)}
          value={OUTCOMES.map((outcome, i) => `${OUTCOME_TITLES[outcome].split(' ')[0].toLowerCase()} ${row[i]}`).join(' · ')} />)}
      </>}
    <Text style={s.note}>Это поиск роли в предложении, а не проверка конкретной морфемы и не процент владения языком. По одному ответу сильные
      и слабые стороны не выводятся. Пропуски учитываются с {endSentence(formatSince(history.since))}</Text>
  </Card>;
}

/** S13: time of the selected period by language, with old time that has no language. */
export function LanguageTime({ language, period, now }: { language: string; period: LongPeriod; now: number }) {
  const { history, byLanguage } = useStudyTimeStore();
  const report = useMemo(() => summarizeLanguageTime(history, byLanguage, period, 0, now), [history, byLanguage, period, now]);
  const first = Object.keys(byLanguage).sort()[0];
  const rows = Object.entries(report.languages).filter(([key]) => key !== 'multi' && key !== 'none').sort((a, b) => b[1] - a[1]);
  return <Card testID="statistics-language-time" title="Время по языкам" note={`${PERIOD_NOTE[period]} · ${report.title}`}>
    {!report.measured ? <Text style={s.empty}>Нет данных: время ещё не измерялось.</Text> : <>
      <Numbers items={[[languageLabel(language), formatStudyDuration(report.languages[language] ?? 0)], ['всего', formatStudyDuration(report.total)]]} />
      {rows.map(([code, ms]) => <Row key={code} label={languageLabel(code)} value={formatStudyDuration(ms)} />)}
      {!!report.languages.multi && <Row label="Несколько языков на одном экране (слова, словарь)" value={formatStudyDuration(report.languages.multi)} />}
      {!!report.languages.none && <Row label="Прогресс, настройки и другие экраны" value={formatStudyDuration(report.languages.none)} />}
      {!!report.unattributed && <Row label="Без привязки к языку (до начала учёта)" value={formatStudyDuration(report.unattributed)} />}
    </>}
    <Text style={s.note}>Время относится к языку, только если экран показывает один язык: разбор, чтение, Wink (язык карточки), «От короткого
      к полному». Экраны с несколькими языками сразу не делятся наугад. Учёт по языкам {first ? `ведётся с ${formatBinDate(first.slice(0, 10))}` : 'ещё не начался'};
      более раннее время входит только в общий итог.</Text>
  </Card>;
}

/** S14: words reaching the current criterion in the period; the current dictionary state is shown separately. */
export function WordConsolidation({ language, period, now, current }: { language: string; period: LongPeriod; now: number; current: number }) {
  const history = useStudyHistoryStore(state => state.history);
  const report = useMemo(() => wordConsolidation(history, language, period, now), [history, language, period, now]);
  return <Card testID="statistics-consolidation" title="Закрепление слов по периодам"
    note={`${languageLabel(language)} · ${PERIOD_NOTE[period]}`}>
    <Numbers items={[['достигли критерия', report.reached], ['из них повторно', report.again], ['закреплено сейчас', current]]} />
    {report.reached ? <Bars bars={report.bars} unit="слов" /> : <Text style={s.empty}>В этом периоде слова не достигали критерия.</Text>}
    <Text style={s.note}>Критерий прежний: слово отмечено «Знаю» для этого языка. Считаются разные слова, достигшие его в периоде; повторное
      достижение после «Не знаю» отмечено отдельно, отменённый ответ не считается. «Закреплено сейчас» — текущее состояние словаря, а не прирост.
      История закрепления ведётся с {formatSince(history.since)}; более ранних снимков нет, прирост до этой даты не восстанавливается.</Text>
  </Card>;
}

const s = StyleSheet.create({
  card: { backgroundColor: UI.surface, borderRadius: UI.radius, padding: 16, marginTop: 12, gap: 6, borderWidth: 1, borderColor: UI.border },
  title: { fontSize: 17, lineHeight: 24, fontWeight: '600', color: UI.text },
  subtitle: { fontSize: 15, lineHeight: 22, fontWeight: '600', color: UI.text, marginTop: 8 },
  body: { ...UI.reading, color: UI.body },
  // UI-01F: notes and labels one step larger for readability of the full statistics.
  note: { fontSize: 14, lineHeight: 21, color: UI.muted },
  empty: { ...UI.reading, color: UI.body, paddingVertical: 8 },
  numbers: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 4 },
  number: { flexGrow: 1, flexBasis: 90, backgroundColor: UI.subtle, borderRadius: 10, padding: 10 },
  value: { fontSize: 22, lineHeight: 28, fontWeight: '600', color: UI.text, fontVariant: ['tabular-nums'] },
  label: { fontSize: 14, lineHeight: 20, color: UI.body },
  rowMeta: { fontSize: 14, lineHeight: 20, color: UI.body },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, paddingVertical: 4,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: UI.border },
  rowLabel: { flex: 1, minWidth: 160, fontSize: 14, lineHeight: 20, color: UI.body },
  rowValue: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: UI.text, flexShrink: 1, textAlign: 'right' },
  chart: { flexDirection: 'row', alignItems: 'flex-end', marginTop: 8 },
  column: { flex: 1, minWidth: 0, alignItems: 'center', gap: 2 },
  count: { ...UI.caption, color: UI.text, fontWeight: '600' },
  bar: { width: '60%', maxWidth: 32, borderTopLeftRadius: 4, borderTopRightRadius: 4, backgroundColor: ACCENT },
  axis: { flexDirection: 'row', marginTop: 4 },
  tick: { flex: 1, minWidth: 0, fontSize: 12, lineHeight: 17, textAlign: 'center', color: UI.muted },
  link: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  linkText: { color: ACCENT_DARK, fontSize: 15, lineHeight: 22, fontWeight: '600' },
  category: { gap: 4 },
  phenomenon: { borderRadius: 10, backgroundColor: UI.subtle },
  phenomenonHead: { flexDirection: 'row', alignItems: 'center', paddingRight: 8 },
  phenomenonButton: { flex: 1, minHeight: 44, padding: 10, gap: 2 },
  phenomenonTitle: { fontSize: 15, lineHeight: 22, fontWeight: '600', color: UI.text },
  details: { backgroundColor: ACCENT_LIGHT, borderBottomLeftRadius: 10, borderBottomRightRadius: 10, padding: 10, gap: 2 },
});
