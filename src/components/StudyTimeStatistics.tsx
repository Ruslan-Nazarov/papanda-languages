import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ACCENT, ACCENT_DARK, UI } from '../constants/theme';
import type { StudyActivity } from '../models/studyTime';
import { useStudyTimeStore } from '../store/studyTimeStore';
import { formatStudyDuration, summarizeStudyTime, type StudyPeriod } from '../utils/studyTime';

const PERIODS: { id: StudyPeriod; label: string; units: string }[] = [
  { id: 'day', label: 'День', units: 'По часам' },
  { id: 'week', label: 'Неделя', units: 'По дням' },
  { id: 'month', label: 'Месяц', units: 'По 5 дней' },
  { id: 'year', label: 'Год', units: 'По месяцам' },
  { id: 'all', label: 'Всё', units: 'По годам' },
];

const ACTIVITY_LABELS: Record<StudyActivity, { label: string; color: string }> = {
  words: { label: 'Слова', color: '#A94B23' },
  sentences: { label: 'Разбор предложений', color: '#4F60A8' },
  lessons: { label: 'Занятия по предложениям', color: '#6554A4' },
  wink: { label: 'Wink', color: '#177C70' },
  workshop: { label: 'От короткого к полному', color: '#A34470' },
  book: { label: 'Книга', color: '#32718F' },
  dictionary: { label: 'Словарь', color: '#6E762D' },
  notes: { label: 'Заметки', color: '#836331' },
  other: { label: 'Прогресс и настройки', color: UI.muted },
};

export default function StudyTimeStatistics({ now }: { now: number }) {
  const history = useStudyTimeStore(state => state.history);
  const [period, setPeriod] = useState<StudyPeriod>('week');
  const [offset, setOffset] = useState(0);
  const [showValues, setShowValues] = useState(false);
  const { width, fontScale } = useWindowDimensions();
  const report = useMemo(() => summarizeStudyTime(history, period, offset, now), [history, period, offset, now]);
  const maximum = Math.max(1, ...report.bars.map(bar => bar.duration));
  const longestLabel = Math.max(1, ...report.bars.map(bar => bar.label.length));
  const chartWidth = Math.max(1, Math.min(width, UI.column) - 120);
  const labelStep = Math.max(1, Math.ceil(longestLabel * 6.5 * fontScale * report.bars.length / chartWidth));

  return (
    <View testID="study-time-statistics" style={styles.card}>
      <Text accessibilityRole="header" style={styles.heading}>Время в приложении</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Период" style={styles.periods}>
        {PERIODS.map(({ id, label }) => (
          <Pressable
            key={id}
            accessibilityRole="radio"
            aria-checked={period === id}
            style={[styles.period, period === id && styles.selected]}
            onPress={() => { setPeriod(id); setOffset(0); }}
          >
            <Text style={styles.periodText}>{label}</Text>
          </Pressable>
        ))}
      </View>
      {period === 'all' ? (
        <Text style={[styles.date, styles.allDate]}>{report.title}</Text>
      ) : (
        <View style={styles.dateRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Предыдущий период"
            disabled={!report.hasEarlier}
            style={styles.arrow}
            onPress={() => setOffset(value => value + 1)}
          >
            <Ionicons name="chevron-back" size={20} color={report.hasEarlier ? ACCENT_DARK : UI.border} />
          </Pressable>
          <Text style={styles.date}>{report.title}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Следующий период"
            disabled={offset === 0}
            style={styles.arrow}
            onPress={() => setOffset(value => value - 1)}
          >
            <Ionicons name="chevron-forward" size={20} color={offset > 0 ? ACCENT_DARK : UI.border} />
          </Pressable>
        </View>
      )}
      <Text testID="study-time-total" style={styles.total}>{formatStudyDuration(report.total)}</Text>
      {report.total === 0 ? (
        <Text style={styles.caption}>За этот период пока нет замеров. Время учитывается, пока приложение открыто на экране.</Text>
      ) : (
        <>
          <Text style={styles.caption}>{PERIODS.find(item => item.id === period)?.units}</Text>
          <View aria-hidden style={styles.chart} testID="study-time-chart">
            <View style={styles.axis}>
              <Text style={styles.axisText}>{formatStudyDuration(maximum)}</Text>
              <Text style={styles.axisText}>0</Text>
            </View>
            <View style={styles.plot}>
              <View style={styles.gridTop} />
              <View style={styles.gridMiddle} />
              <View style={styles.columns}>
                {report.bars.map(bar => (
                  <View key={bar.start} style={styles.column}>
                    {bar.duration > 0 && <View style={[styles.bar, { height: `${bar.duration / maximum * 100}%` }]} />}
                  </View>
                ))}
              </View>
              <View style={styles.labels}>
                {report.bars.map((bar, index) => index % labelStep === 0 && (
                  <View key={bar.start} style={[styles.axisLabel, labelStep > 1 && styles.axisLabelStep, { flex: Math.min(labelStep, report.bars.length - index) }]}>
                    <Text numberOfLines={1} style={styles.axisText}>{bar.label}</Text>
                  </View>
                ))}
              </View>
            </View>
          </View>
          <Pressable
            accessibilityRole="button"
            aria-expanded={showValues}
            style={styles.detailsButton}
            onPress={() => setShowValues(value => !value)}
          >
            <Text style={styles.detailsText}>{showValues ? 'Скрыть значения графика' : 'Показать значения графика'}</Text>
            <Ionicons name={showValues ? 'chevron-up' : 'chevron-down'} size={16} color={ACCENT_DARK} />
          </Pressable>
          {showValues && (
            <View style={styles.values}>
              {report.bars.map(bar => (
                <View key={bar.start} style={styles.row}>
                  <Text style={styles.rowLabel}>{bar.title}</Text>
                  <Text style={styles.rowValue}>{formatStudyDuration(bar.duration)}</Text>
                </View>
              ))}
            </View>
          )}
          <Text accessibilityRole="header" style={styles.breakdownTitle}>По занятиям и разделам</Text>
          <View style={styles.breakdown}>
            {report.breakdown.map(({ activity, duration }) => {
              const { label, color } = ACTIVITY_LABELS[activity];
              return (
                <View key={activity}>
                  <View style={styles.row}>
                    <Text style={styles.rowLabel}>{label}</Text>
                    <Text style={styles.rowValue}>{formatStudyDuration(duration)}</Text>
                  </View>
                  <View style={styles.track}>
                    <View style={[styles.fill, { backgroundColor: color, width: `${duration / report.total * 100}%` }]} />
                  </View>
                </View>
              );
            })}
          </View>
        </>
      )}
    </View>
  );
}

const PLOT_HEIGHT = 116;
const styles = StyleSheet.create({
  card: { backgroundColor: UI.surface, borderWidth: 1, borderColor: UI.border, borderRadius: UI.radius, padding: 16, marginBottom: 16 },
  heading: { ...UI.reading, color: UI.text, fontWeight: '700', marginBottom: 12 },
  periods: { flexDirection: 'row', flexWrap: 'wrap', gap: 2, padding: 4, backgroundColor: UI.subtle, borderRadius: 10 },
  period: { minWidth: 44, minHeight: 44, flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 4, borderRadius: 8 },
  selected: { backgroundColor: ACCENT },
  periodText: { ...UI.caption, color: UI.text, fontWeight: '600' },
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 },
  date: { ...UI.caption, flex: 1, color: UI.muted, textAlign: 'center', fontWeight: '600' },
  allDate: { flex: 0, paddingVertical: 12 },
  arrow: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center' },
  total: { fontSize: 32, lineHeight: 42, fontWeight: '700', color: UI.text, fontVariant: ['tabular-nums'] },
  caption: { ...UI.caption, color: UI.muted, marginTop: 4 },
  chart: { flexDirection: 'row', marginTop: 16, gap: 6 },
  axis: { width: 48, height: PLOT_HEIGHT, justifyContent: 'space-between' },
  axisText: { color: UI.muted, fontSize: 11, lineHeight: 15, fontVariant: ['tabular-nums'] },
  plot: { flex: 1, minWidth: 0 },
  gridTop: { position: 'absolute', top: 0, left: 0, right: 0, borderTopWidth: 1, borderColor: UI.border },
  gridMiddle: { position: 'absolute', top: PLOT_HEIGHT / 2, left: 0, right: 0, borderTopWidth: 1, borderColor: UI.border },
  columns: { height: PLOT_HEIGHT, flexDirection: 'row', borderBottomWidth: 1, borderColor: UI.border },
  column: { flex: 1, justifyContent: 'flex-end', alignItems: 'center' },
  bar: { minHeight: 1, width: '66%', maxWidth: 40, borderTopLeftRadius: 5, borderTopRightRadius: 5, backgroundColor: ACCENT },
  labels: { flexDirection: 'row', marginTop: 4 },
  axisLabel: { minWidth: 0, alignItems: 'center' },
  axisLabelStep: { alignItems: 'flex-start' },
  detailsButton: { alignSelf: 'flex-start', minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  detailsText: { ...UI.caption, color: ACCENT_DARK, fontWeight: '600', flexShrink: 1 },
  values: { gap: 8, backgroundColor: UI.subtle, padding: 12, borderRadius: 8, marginBottom: 8 },
  breakdownTitle: { ...UI.reading, color: UI.text, fontWeight: '600', marginTop: 4, marginBottom: 12 },
  breakdown: { gap: 12 },
  row: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  rowLabel: { ...UI.caption, color: UI.body, flexShrink: 1 },
  rowValue: { ...UI.caption, color: UI.text, fontWeight: '600', fontVariant: ['tabular-nums'] },
  track: { height: 6, marginTop: 4, backgroundColor: UI.subtle, borderRadius: 3, overflow: 'hidden' },
  fill: { minWidth: 2, height: '100%', borderRadius: 3 },
});
