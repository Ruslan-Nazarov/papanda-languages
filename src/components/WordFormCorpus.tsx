import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/types';
import type { CorpusSearchResult } from '../services/corpusOrchestrator';
import type { WordFormReading } from '../services/wordFormGrammar';
import { lookupWordFormCorpus, planWordFormCorpus, type WordCorpusMode } from '../services/wordFormCorpus';
import { StudyButton, studyStyles } from './StudyUI';

const searchModes: [WordCorpusMode, string][] = [
  ['surface', 'Та же словоформа'], ['lemma', 'Другая форма этой леммы'], ['construction', 'Аналогичная конструкция'],
];

export default function WordFormCorpus({ surface, reading, onClose }: {
  surface: string;
  reading?: WordFormReading;
  onClose: () => void;
}) {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const request = useRef<AbortController | undefined>(undefined);
  const [mode, setMode] = useState<WordCorpusMode>();
  const [result, setResult] = useState<CorpusSearchResult>();
  useEffect(() => () => request.current?.abort(), []);

  const search = async (nextMode: WordCorpusMode) => {
    request.current?.abort();
    setMode(nextMode);
    setResult(undefined);
    const plan = planWordFormCorpus(nextMode, surface, reading);
    if (!plan) return;
    const controller = new AbortController();
    request.current = controller;
    const response = await lookupWordFormCorpus(plan, controller.signal).catch(() => undefined);
    if (!controller.signal.aborted) setResult(response ?? { network: 'unavailable', examples: [] });
  };

  return <View style={{ gap: 8 }}>
    {searchModes.map(([id, label]) => <StudyButton compact key={id} title={label} selected={mode === id} onPress={() => void search(id)} />)}
    {mode && !result && <Text accessibilityLiveRegion="polite" style={studyStyles.small}>
      {planWordFormCorpus(mode, surface, reading) ? 'Ищем в корпусе…' : 'Для этой трактовки пока нет проверенного поискового запроса.'}
    </Text>}
    {result?.network === 'unavailable' && <Text style={studyStyles.small}>Полная выдача корпуса недоступна. Проверены встроенные отрывки.</Text>}
    {result && !result.examples.length && <Text style={studyStyles.text}>Подходящих строк в доступной выдаче нет.</Text>}
    {mode && mode !== 'surface' && result && result.examples.length > 0 &&
      <Text style={studyStyles.small}>Совпадения отобраны по доступной разметке и форме. Значение зависит от контекста.</Text>}
    {result?.examples.map(item => <View key={`${item.sourceType}:${item.rowIndex}`} style={{ gap: 4 }}>
      <Text style={studyStyles.small}>{item.sourceType === 'corpus_verified' ? 'Дословная строка корпуса' :
        item.passage?.origin === 'adapted' ? 'Офлайн · адаптированный отрывок' : 'Офлайн · встроенный отрывок'}</Text>
      <Text selectable style={studyStyles.text}>{item.kazakh}</Text>
      <Text selectable style={studyStyles.small}>{item.russian}</Text>
      <Text style={studyStyles.small}>{item.sourceLabel}</Text>
      {item.passage && <StudyButton compact title="Открыть в чтении и разборе" onPress={() => {
        const passage = item.passage!;
        onClose();
        navigation.push('KazakhReading', { passage, rowIndex: item.rowIndex });
      }} />}
    </View>)}
  </View>;
}
