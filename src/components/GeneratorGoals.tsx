import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import PapandaAction from './PapandaAction';
import { ACCENT_DARK, UI } from '../constants/theme';
import { GOAL_REGISTRY, goalStates, type GoalState } from '../services/grammarGoalRegistry';
import { phenomenon } from '../services/grammarRegistry';
import { summarizeGrammarHistory } from '../services/sentenceAdaptivePlan';
import { useStudyHistoryStore } from '../store/studyHistoryStore';
import { useStore } from '../store/useStore';
import { localDateKey } from '../utils/date';
import { formatBinDate } from '../utils/longTermStatistics';
import { plural } from '../utils/statisticsReport';

const describe = (goal: GoalState) => {
  if (goal.state === 'waiting') return `Ждёт: в очереди есть непройденная карточка с этой формой (${goal.waitingLemmas.join(', ')}). Новая цель не ставится, пока её не разберут.`;
  if (goal.state === 'new') return 'Ещё не наблюдалось в ваших разборах: может быть предложено как новое явление.';
  const seen = goal.lastSeen ? `, последний раз ${formatBinDate(localDateKey(new Date(goal.lastSeen)))}` : '';
  const lines = [`Наблюдалось в функции цели: ${goal.encounters} ${plural(goal.encounters, 'встреча', 'встречи', 'встреч')}, ` +
    `${goal.contexts} ${plural(goal.contexts, 'разный контекст', 'разных контекста', 'разных контекстов')}` +
    seen + (seen.endsWith('.') ? '' : '.'),
    'Следующая цель — повтор на другой лексике и в другом составе' + (goal.avoid.length ? ` (не ${goal.avoid.join(', ')})` : '') + '.'];
  if (goal.harder) lines.push('В задании на сложное предложение возможно усложнение: принадлежность и падеж в одном слове.');
  return lines.join(' ');
};

/** S11: what the existing planner reads from the history, and which phenomena are not goals and why. */
export function GeneratorGoals({ language }: { language: string; now: number }) {
  const [showOther, setShowOther] = useState(false);
  const progress = useStore(useShallow(state => ({ sentenceAnalyses: state.sentenceAnalyses, sentences: state.sentences,
    generatedSentences: state.generatedSentences, studiedSentences: state.studiedSentences })));
  const studyHistory = useStudyHistoryStore(state => state.history);
  const order = { waiting: 0, review: 1, new: 2 } as const;
  const goals = useMemo(() => language === 'kz' ? goalStates(summarizeGrammarHistory({ ...progress, studyHistory }))
    .sort((a, b) => order[a.state] - order[b.state] || (b.lastSeen ?? 0) - (a.lastSeen ?? 0)) : [],
  [language, progress, studyHistory]);
  const other = GOAL_REGISTRY.filter(item => item.support.status !== 'goal');
  return <View testID="statistics-generator-goals" style={s.card}>
    <Text accessibilityRole="header" style={s.title}>Цели генератора предложений</Text>
    {language !== 'kz' ? <Text style={s.body}>Грамматические цели генератора есть только для казахского. Для других языков генерация идёт по прежнему плану.</Text> : <>
      <Text style={s.note}>Как долговременная история влияет на следующую партию ИИ-предложений. Цель ставится в совместимое задание прежней
        программы; карточка принимается, только если форма подтверждена разметкой и локальным чтением, а затем положительным AUDIT.
        Без истории генерация идёт по прежнему плану. Текст модели план не меняет.</Text>
      {goals.map(goal => {
        const info = GOAL_REGISTRY.find(item => item.id === goal.id)!;
        return <View key={goal.id} testID={'generator-goal-' + goal.id} style={s.goal}>
          <Text style={s.goalTitle}>{phenomenon(goal.id)?.title ?? goal.id}</Text>
          <Text style={s.body}>{describe(goal)}</Text>
          {info.support.status === 'goal' && <Text style={s.note}>Задания: {info.support.tasks}.</Text>}
        </View>;
      })}
    </>}
    <PapandaAction testID="generator-goals-other" accessibilityRole="button" aria-expanded={showOther} style={s.link}
      onPress={() => setShowOther(value => !value)}>
      <Text style={s.linkText}>{showOther ? 'Скрыть' : 'Показать'} явления реестра, которые не являются целями ({other.length})</Text>
    </PapandaAction>
    {showOther && other.map(item => <View key={item.id} style={s.row}>
      <Text style={s.goalTitle}>{item.title}</Text>
      <Text style={s.note}>{item.support.status === 'goal' ? '' : item.support.reason}</Text>
    </View>)}
  </View>;
}

const s = StyleSheet.create({
  card: { backgroundColor: UI.surface, borderRadius: UI.radius, padding: 16, marginTop: 12, gap: 6, borderWidth: 1, borderColor: UI.border },
  title: { fontSize: 17, lineHeight: 24, fontWeight: '600', color: UI.text },
  body: { fontSize: 15, lineHeight: 22, color: UI.body },
  note: { ...UI.caption, color: UI.muted },
  goal: { borderRadius: 10, backgroundColor: UI.subtle, padding: 10, gap: 2 },
  goalTitle: { fontSize: 15, lineHeight: 22, fontWeight: '600', color: UI.text },
  row: { paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: UI.border, gap: 2 },
  link: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  linkText: { color: ACCENT_DARK, fontSize: 15, lineHeight: 22, fontWeight: '600' },
});
