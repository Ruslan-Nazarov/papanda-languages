import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { ACCENT, UI } from '../constants/theme';
import { markerLabel, type MarkerStudy } from '../services/grammarMarkers';
import type { Grammar } from '../services/wordFormGrammar';
import GrammarStudyCard from './GrammarStudyCard';
import { TermText } from './GrammarTerms';
import { StudyButton, studyStyles } from './StudyUI';

const sections = [
  { id: 'marker-variants', title: 'Варианты маркера' },
  { id: 'marker-choice', title: 'Почему здесь этот вариант?' },
  { id: 'marker-functions', title: 'Другие функции этой формы' },
  { id: 'marker-examples', title: 'Примеры употребления' },
  { id: 'marker-sources', title: 'Источники' },
];

export default function GrammarMarkerCard({ marker, grammar, token, span, context, contextOrigin, conditions, note, onBack, testID }: {
  marker: MarkerStudy; grammar: Grammar; token: string; span: [number, number]; conditions: string[];
  context: string; contextOrigin: string; note?: string; onBack: () => void; testID: string;
}) {
  const [active, setActive] = useState<string | undefined>(sections[0].id);
  const [selected, setSelected] = useState(marker.variant);
  const { width, fontScale } = useWindowDimensions();
  const narrow = width <= 360 || fontScale >= 1.35;
  const { rule } = marker;
  const variant = selected === undefined ? undefined : rule.variants[selected];
  const sourceTitles = (ids: string[]) => [...new Set(ids)].flatMap(id => grammar.sources.get(id)?.title ?? []);
  const sources = (ids: string[]) => sourceTitles(ids).map(title =>
    <TermText key={title} style={studyStyles.small}>{title}</TermText>);
  const example = (item: MarkerStudy['examples'][number]) => <View key={`${item.id}-${item.word}-${item.stem}`} style={styles.example}>
    <Text style={studyStyles.text}>{item.text}{item.translation ? ` · ${item.translation}` : ''}</Text>
    <Text style={studyStyles.small}>
      Учебный пример · {item.word.slice(0, item.stem.length)}
      <Text style={styles.highlight}>{item.word.slice(item.stem.length, item.stem.length + item.surface.length)}</Text>
      {item.word.slice(item.stem.length + item.surface.length)}
    </Text>
    {item.meaning && <TermText style={studyStyles.small}>{item.meaning}</TermText>}
    {item.competing && <Text style={studyStyles.small}>Есть и другое локальное чтение.</Text>}
    {sources([item.sourceId])}
  </View>;
  const atPosition = <Text testID="marker-word" selectable style={styles.word}>
    {token.slice(0, span[0])}<Text style={styles.highlight} testID="marker-highlight">{token.slice(...span) || '∅'}</Text>
    {token.slice(span[1])}
  </Text>;
  const pick = (item: MarkerStudy['rule']['variants'][number]) => <Pressable
    key={item.index} testID={`marker-variant-${item.index}`} accessibilityRole="button"
    accessibilityState={{ selected: selected === item.index }}
    accessibilityLabel={[markerLabel(item.surface), ...item.conditions].join(' · ')}
    onPress={() => setSelected(item.index)} style={[styles.variant, selected === item.index && styles.selected]}>
    <Text style={styles.suffix}>{markerLabel(item.surface)}</Text>
  </Pressable>;
  const hasHarmony = rule.rows.some(row => row.hard.length || row.soft.length);
  const variantExample = marker.examples.find(item => item.variant === selected && !item.competing);
  const chosenExample = selected !== undefined && selected === marker.variant ? token : variant?.example?.text || variantExample?.word;
  const currentChoice = <View style={styles.example} testID="marker-current-variant">
    {marker.meaning && <TermText style={studyStyles.text}>{marker.meaning}</TermText>}
    {note && <TermText style={studyStyles.text}>{note}</TermText>}
    {conditions.map(condition => <TermText key={condition} style={studyStyles.text}>{condition}</TermText>)}
    {!note && !conditions.length && !marker.meaning &&
      <Text style={studyStyles.small}>Для этой позиции отдельное объяснение выбора пока недоступно.</Text>}
  </View>;
  let content: React.ReactNode;
  switch (active) {
    case 'marker-variants':
      content = <>
        <View testID="marker-variant-table" role="table" accessibilityLabel="Варианты грамматического маркера" style={styles.table}>
          <View style={styles.row} role="row">
            {!narrow && <Text role="columnheader" style={[studyStyles.small, styles.condition]}>Условие</Text>}
            {hasHarmony ? <>
              <TermText role="columnheader" style={[studyStyles.small, styles.series]} termId="hard-series">Твёрдый ряд</TermText>
              <TermText role="columnheader" style={[studyStyles.small, styles.series]} termId="soft-series">Мягкий ряд</TermText>
            </> : <Text role="columnheader" style={[studyStyles.small, styles.series]}>Форма</Text>}
          </View>
          {rule.rows.map(row => <View style={[styles.tableRow, !narrow && styles.row]} key={row.condition} role="row">
            <TermText role="rowheader" style={[studyStyles.small, styles.condition, narrow && styles.fullCondition]}>{row.condition}</TermText>
            <View style={[styles.row, styles.variants, narrow && styles.fullVariants]}>
              {row.either.length > 0 && <View role="cell" style={styles.shared}>{row.either.map(pick)}</View>}
              {hasHarmony && (row.hard.length > 0 || row.soft.length > 0) && <>
                <View role="cell" style={styles.series}>{row.hard.map(pick)}</View>
                <View role="cell" style={styles.series}>{row.soft.map(pick)}</View>
              </>}
            </View>
          </View>)}
        </View>
        {variant ? <View style={styles.example} testID="marker-variant-example" accessibilityLiveRegion="polite">
          <Text style={studyStyles.title}>{chosenExample ? `${markerLabel(variant.surface)} · ${chosenExample}` : markerLabel(variant.surface)}</Text>
          {variant.conditions.map(condition => <TermText key={condition} style={studyStyles.small}>{condition}</TermText>)}
          <Text style={studyStyles.small}>{selected === marker.variant ? 'Форма из текущего предложения' :
            variant?.example?.matched === false ? 'Иллюстрация из базы. Локальное чтение недоступно.' :
            chosenExample ? 'Учебный пример из базы' : 'Для этого варианта пока нет учебного примера.'}</Text>
        </View> : <Text style={studyStyles.small}>{note ? 'В слове выбран особый случай.' : 'Выберите вариант, чтобы увидеть условие и пример.'}</Text>}
        {rule.exceptions.length > 0 && <Text style={studyStyles.small}>Особые случаи доступны в разделе «Почему здесь этот вариант?».</Text>}
      </>;
      break;
    case 'marker-choice':
      content = <>{currentChoice}{rule.exceptions.length > 0 && <>
        <Text style={studyStyles.title}>Особые случаи</Text>
        {rule.exceptions.map(item => <View style={styles.example} key={item.id}>
          <Text style={studyStyles.title}>{item.text} · {markerLabel(item.surface)}</Text>
          <TermText style={studyStyles.small}>{item.note}</TermText>
        </View>)}
      </>}</>;
      break;
    case 'marker-functions':
      content = <>
        <Text style={studyStyles.small}>Одинаковая запись может выполнять разные функции. Чтение определяется по слову и предложению.</Text>
        {marker.others.map(item => <View style={styles.example} testID={`marker-other-${item.rule.id}`} key={item.rule.id}>
          <TermText style={studyStyles.title} termId={item.rule.termId}>{item.rule.title}</TermText>
          {item.examples.length > 0 ? example(item.examples.find(entry => !entry.competing) ?? item.examples[0]) :
            <Text style={studyStyles.small}>Такая запись есть в правиле. Подтверждённый контекст пока не указан.</Text>}
          {sources(item.rule.sourceIds)}
        </View>)}
        {!marker.others.length && <Text style={studyStyles.small}>Для этой записи в локальной базе нет других правил.</Text>}
      </>;
      break;
    case 'marker-examples':
      content = <>
        <View style={styles.example}>
          <Text style={studyStyles.text}>{context}</Text>
          <Text style={studyStyles.small}>{contextOrigin}</Text>
        </View>
        {marker.examples.map(example)}
        {!marker.examples.length && <Text style={studyStyles.small}>Для этой реализации пока нет связанного учебного контекста.</Text>}
        <Text style={studyStyles.small}>Данных о частоте в языке здесь нет.</Text>
      </>;
      break;
    case 'marker-sources':
      content = <>
        <Text style={studyStyles.small}>{rule.origin === 'editorial' ? 'Условия сопоставлены в локальной редакции.' : 'Условия приведены в учебном источнике.'}</Text>
        {sources(rule.sourceIds)}
        {rule.note && <TermText style={studyStyles.text}>{rule.note}</TermText>}
      </>;
      break;
  }
  return <View style={styles.card} testID={testID}>
    <StudyButton compact title="Свернуть" testID="grammar-detail-close" onPress={onBack} />
    <GrammarStudyCard sections={sections} active={sections.find(section => section.id === active)} onChange={setActive}
      header={<>
        <View style={styles.row}>
          <Text style={styles.form} testID="marker-surface">{markerLabel(marker.surface)}</Text>
          {atPosition}
        </View>
        <TermText style={studyStyles.small} termId={rule.termId}>{rule.title}</TermText>
      </>}
      summary={currentChoice}>
      {content}
    </GrammarStudyCard>
  </View>;
}

const styles = StyleSheet.create({
  card: { flex: 1, minHeight: 0, gap: 5 },
  row: { flexDirection: 'row', alignItems: 'center', columnGap: 4 },
  word: { flexShrink: 1, fontSize: 18, color: UI.text },
  form: { fontSize: 25, fontWeight: '700', color: UI.text, marginRight: 7 },
  highlight: { backgroundColor: '#FFE3BF', fontWeight: '700', textDecorationLine: 'underline' },
  table: { borderWidth: 1, borderColor: UI.border, borderRadius: 8, paddingHorizontal: 5 },
  tableRow: { borderTopWidth: 1, borderTopColor: UI.border, minHeight: 44, paddingVertical: 2 },
  condition: { flex: 1.6, paddingVertical: 4 },
  variants: { flex: 2, alignSelf: 'stretch' },
  fullCondition: { flex: 0 },
  fullVariants: { flex: 0 },
  series: { flex: 1, textAlign: 'center', minWidth: 44 },
  shared: { flex: 2, alignItems: 'center' },
  variant: { minHeight: 44, minWidth: 44, borderRadius: 7, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: 'transparent' },
  selected: { backgroundColor: '#FFE9CB', borderColor: ACCENT },
  suffix: { color: UI.text, fontSize: 16, fontWeight: '700' },
  example: { gap: 4, padding: 8, backgroundColor: UI.subtle, borderRadius: 7 },
});
