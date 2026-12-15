import React, { useMemo, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ProgressStackParamList } from '../navigation/types';
import PapandaAction from '../components/PapandaAction';
import PapandaIcon from '../components/PapandaIcon';
import { LANGUAGES } from '../constants/languages';
import { ACCENT, ACCENT_DARK, ACCENT_LIGHT, UI } from '../constants/theme';
import { useScreenClock } from '../hooks/useScreenClock';
import { useStore } from '../store/useStore';
import { useStudyTimeStore } from '../store/studyTimeStore';
import { calculateFullyLearned } from '../utils/statistics';
import { useStudyHistoryStore } from '../store/studyHistoryStore';
import { formatStudyDuration, summarizeLanguageTime } from '../utils/studyTime';
import { summarizeLongTermAnalyses, wordConsolidation } from '../utils/longTermStatistics';
import { setStatisticsLanguage, setStatisticsPeriod, useStatisticsView } from '../hooks/statisticsView';

const periods = [['week', 'Неделя'], ['month', 'Месяц'], ['all', 'Всё время']] as const;
const label = (code: string) => LANGUAGES.find(lang => lang.code === code)?.label ?? code;

function Metric({ title, value, note }: { title: string; value: string | number; note?: string }) {
  return <View style={s.metric} accessible>
    <Text style={s.caption}>{title}</Text>
    <Text style={s.value}>{value}</Text>
    {note && <Text style={s.note}>{note}</Text>}
  </View>;
}

export default function ProgressScreen({ navigation }: NativeStackScreenProps<ProgressStackParamList, 'Summary'>) {
  const { top } = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const focused = useIsFocused();
  const now = useScreenClock();
  const active = useStore(state => state.activeLanguages);
  // Language and period are shared with the detailed statistics and kept across navigation.
  const { language: selected, period } = useStatisticsView();
  const language = selected && active.includes(selected) ? selected : active[0];
  const [choosing, setChoosing] = useState(false);
  const words = useStore(state => focused ? state.words : undefined);
  const studyHistory = useStudyHistoryStore(state => state.history);
  const history = useStudyTimeStore(state => focused ? state.history : undefined);
  const byLanguage = useStudyTimeStore(state => state.byLanguage);
  const learned = useMemo(() => words ? calculateFullyLearned(words, [language]) : 0, [words, language]);
  const reached = useMemo(() => wordConsolidation(studyHistory, language, period, now).reached, [studyHistory, language, period, now]);
  const summary = useMemo(() => summarizeLongTermAnalyses(studyHistory, language, period, now), [studyHistory, language, period, now]);
  const time = useMemo(() => history && Object.keys(history).length
    ? summarizeLanguageTime(history, byLanguage, period === 'all' ? 'all' : period, 0, now) : undefined, [history, byLanguage, period, now]);
  const max = Math.max(1, ...summary.bars.map(bar => bar.count));
  const compact = height < 780;
  const short = height < 680;
  const narrow = width < 360;
  const graphHeight = Math.max(26, Math.min(154, height - top - (narrow ? 690 : 650)));

  return (
    <ScrollView style={s.screen} contentContainerStyle={[s.content, { paddingTop: Math.max(top, Platform.OS === 'android' ? 24 : 12), gap: short ? 4 : compact ? 8 : 16 }]}>
      <View style={s.header}>
        <Text accessibilityRole="header" style={s.heading}>{narrow ? 'Прогресс' : 'Мой прогресс'}</Text>
        {active.length > 1 ? (
          <PapandaAction testID="progress-language" accessibilityLabel={'Язык сводки, ' + label(language)}
            accessibilityState={{ expanded: choosing }} style={s.language} onPress={() => setChoosing(!choosing)}>
            <Text style={s.link}>{label(language)} ▾</Text>
          </PapandaAction>
        ) : <Text style={s.caption}>{label(language)}</Text>}
        <PapandaAction testID="progress-settings" accessibilityLabel="Настройки" style={s.gear}
          onPress={() => navigation.navigate('Settings')}>
          <PapandaIcon name="settings" size={24} color={UI.text} />
        </PapandaAction>
      </View>
      {choosing && active.length > 1 && (
        <View style={s.languages}>
          {active.map(code => <PapandaAction key={code} style={s.language}
            accessibilityState={{ selected: code === language }} onPress={() => { setStatisticsLanguage(code); setChoosing(false); }}>
            <Text style={s.link}>{label(code)}</Text>
          </PapandaAction>)}
        </View>
      )}
      <View style={s.periods}>
        {periods.map(([key, title]) => (
          <PapandaAction key={key} testID={'progress-' + key} accessibilityState={{ selected: period === key }}
            style={[s.period, period === key && s.selected]} onPress={() => setStatisticsPeriod(key)}>
            <Text style={[s.periodLabel, period === key && s.link]}>{title}</Text>
          </PapandaAction>
        ))}
      </View>
      <View testID="progress-summary" style={[s.panel, short && s.shortPanel]}>
        <View style={s.row}>
          <Metric title="Закреплено слов" value={learned} note={`Сейчас · за период +${reached}`} />
          <Metric title="Разборов" value={summary.total} note={short ? undefined : 'Завершено'} />
        </View>
        <View style={[s.row, s.divider]}>
          <Metric title="Разных фраз" value={summary.unique} />
          <Metric title="Время изучения" value={time === undefined ? '—' : formatStudyDuration(time.languages[language] ?? 0)}
            note={time === undefined ? 'Нет данных' : 'Всего ' + formatStudyDuration(time.total)} />
        </View>
      </View>
      <View style={[s.panel, short && s.shortPanel]}>
        <Text style={s.chartTitle}>Динамика разборов</Text>
        <Text style={s.caption}>{summary.title}</Text>
        {summary.total ? (
          <View style={!short && { marginVertical: 8 }}>
            <View testID="progress-bars" style={s.chart}>
              {summary.bars.map(bar => (
                <View key={bar.start} accessible accessibilityLabel={bar.title + ', разборов ' + bar.count} style={s.column}>
                  <Text style={s.count}>{bar.count}</Text>
                  <View style={[s.bar, { height: graphHeight * bar.count / max }]} />
                </View>
              ))}
            </View>
            <View style={s.axis} aria-hidden>
              {summary.bars.map(bar => <Text key={bar.start} style={s.tick}>{bar.label}</Text>)}
            </View>
          </View>
        ) : <Text style={[s.empty, { minHeight: graphHeight }]}>За этот период пока нет завершённых разборов.</Text>}
        <Text style={s.note}>{short ? 'Вся история · ' + label(language) : 'Вся история разборов языка «' + label(language) + '», без ограничения 500.'}</Text>
      </View>
      <PapandaAction testID="progress-details" style={s.details} onPress={() => navigation.navigate('StatisticsDetails')}>
        <Text style={s.buttonText}>Подробная статистика</Text>
        <PapandaIcon name="next" color={UI.onAccent} />
      </PapandaAction>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: UI.canvas },
  content: { width: '100%', maxWidth: UI.column, alignSelf: 'center', paddingHorizontal: 16, paddingBottom: 12 },
  header: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4 },
  heading: { ...UI.heading, color: UI.text, flex: 1, minWidth: 0 },
  gear: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  language: { minHeight: 44, paddingHorizontal: 8, justifyContent: 'center' },
  languages: { flexDirection: 'row', flexWrap: 'wrap', backgroundColor: UI.surface, borderRadius: UI.radius },
  link: { color: ACCENT_DARK, fontSize: 15, lineHeight: 22, fontWeight: '600' },
  periods: { flexDirection: 'row', backgroundColor: UI.surface, borderRadius: 10, padding: 3 },
  period: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  selected: { backgroundColor: ACCENT_LIGHT },
  periodLabel: { fontSize: 15, lineHeight: 22, textAlign: 'center', color: UI.body },
  panel: { backgroundColor: UI.surface, borderRadius: UI.radius, paddingHorizontal: 12, paddingVertical: 10, gap: 4 },
  shortPanel: { paddingVertical: 4, gap: 0 },
  row: { flexDirection: 'row', gap: 8, paddingVertical: 4 },
  divider: { borderTopWidth: 1, borderTopColor: UI.border, paddingTop: 8 },
  metric: { flex: 1, gap: 2 },
  caption: { fontSize: 14, lineHeight: 20, color: UI.body },
  value: { fontSize: 24, lineHeight: 30, fontWeight: '600', color: UI.text, fontVariant: ['tabular-nums'] },
  note: { ...UI.caption, color: UI.muted },
  chartTitle: { fontSize: 17, lineHeight: 24, fontWeight: '600', color: UI.text },
  chart: { flexDirection: 'row', alignItems: 'flex-end' },
  axis: { flexDirection: 'row', marginTop: 4 },
  column: { flex: 1, minWidth: 0, alignItems: 'center', gap: 4 },
  count: { maxWidth: '100%', ...UI.caption, fontWeight: '600', color: UI.text },
  bar: { width: '60%', maxWidth: 40, borderTopLeftRadius: 4, borderTopRightRadius: 4, backgroundColor: ACCENT },
  tick: { flex: 1, minWidth: 0, fontSize: 13, lineHeight: 19, textAlign: 'center', color: UI.muted },
  empty: { ...UI.reading, color: UI.body, paddingVertical: 12 },
  details: { minHeight: 48, padding: 12, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: ACCENT },
  buttonText: { flexShrink: 1, textAlign: 'center', fontSize: 16, lineHeight: 24, color: UI.onAccent, fontWeight: '600' },
});
