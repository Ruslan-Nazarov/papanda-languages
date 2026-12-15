import React, { useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ACCENT, UI } from '../constants/theme';
import { grammarTerm } from '../services/grammarTerms';
import { kazakhTopic, type KazakhContextToken } from '../services/kazakhGrammarOverlay';
import { readingExplanation } from '../services/grammarExplanation';
import { type Grammar, type MorphemeKind, type WordFormReading, type WordFormSegment } from '../services/wordFormGrammar';
import { TermText } from './GrammarTerms';
import { studyStyles } from './StudyUI';

export interface MatrixCell {
  id: string;
  title: string;
  termId?: string;
  surface: string;
  kind?: MorphemeKind;
  details: string[];
  part?: WordFormSegment;
  position?: { word: number; part: number };
}

const categories: Partial<Record<MorphemeKind, [label: string, termId: string]>> = {
  root: ['Основа', 'root'], number: ['Число', 'category-number'], possession: ['Принадлежность', 'category-possession'],
  case: ['Падеж', 'category-case'], tense: ['Время', 'category-tense'], person: ['Лицо', 'category-person'],
  negation: ['Отрицание', 'category-negation'], auxiliary: ['Глагол', 'auxiliary'],
};
const slotsByClass: Record<string, MorphemeKind[]> = {
  noun: ['root', 'number', 'possession', 'case'],
  participle: ['root', 'negation', 'derivation', 'possession', 'case'],
  converb: ['root', 'negation', 'derivation'],
  verb: ['root', 'negation', 'tense', 'person'],
};

export function readingCells(grammar: Grammar, reading: WordFormReading): MatrixCell[][] {
  const info = readingExplanation(grammar, reading);
  return info.formation.map((word, wordIndex) => {
    const cells = word.map((step, position): MatrixCell => {
      const part = step.part;
      const term = grammar.terms.get(part.termId ?? '');
      const kind = term?.kind ?? part.kind;
      return { id: `${wordIndex}-${position}`, termId: part.termId, surface: part.text || '∅', kind,
        title: (reading.constructionId && term?.label) || (kind && categories[kind]?.[0]) || term?.label || part.label || 'Фрагмент',
        details: [...new Set([step.meaning, part.translation, part.note, ...step.conditions].filter((text): text is string => !!text))],
        part, position: { word: wordIndex, part: position } };
    });
    if (reading.model || reading.constructionId) return cells;
    const className = reading.termId === 'bareObject' ? 'noun' : reading.termId ?? '';
    const slots = slotsByClass[className] ??
      (cells.some(cell => cell.kind === 'person' || cell.kind === 'tense') ? slotsByClass.verb : undefined);
    if (!slots || (cells.length === 1 && reading.termId !== 'noun' && reading.termId !== 'bareObject')) return cells;
    const ordered = slots.flatMap((kind): MatrixCell[] => {
      const index = cells.findIndex(cell => cell.kind === kind || (kind === 'root' && cell.kind === 'auxiliary'));
      if (index >= 0) return cells.splice(index, 1);
      const category = categories[kind];
      return category ? [{ id: `${wordIndex}-empty-${kind}`, title: category[0], termId: category[1],
        surface: '—', details: ['В этой форме для этой позиции нет отдельного показателя.'] }] : [];
    });
    return [...ordered, ...cells];
  });
}

export function overlayCells(token: KazakhContextToken, reading?: WordFormReading): MatrixCell[][] {
  const { card } = token;
  const projected = reading?.words[0] ?? [];
  const aligned = projected.map(part => part.text).join('') === card.morphology.map(part => part.surface.toLowerCase()).join('');
  let end = 0;
  const ranges = projected.map((part, index) => {
    const start = end;
    end += part.text.length;
    return { start, end, part, index };
  });
  let surfaceEnd = 0;
  const parts: MatrixCell[] = card.morphology.map((part, index) => {
    const start = surfaceEnd;
    surfaceEnd += part.surface.length;
    const slot = card.slotMatrix.find(item => item.parts.includes(index));
    const topic = kazakhTopic(part.knowledgeId);
    const termId = grammarTerm(part.function) ? part.function : part.knowledgeId;
    const candidates = aligned ? ranges.filter(item => item.part.ruleId && item.end > item.start &&
      item.start >= start && item.end <= surfaceEnd && (part.underlying?.length ||
        (item.start === start && item.end === surfaceEnd))) : [];
    const marker = candidates.length === 1 && candidates[0];
    return { id: `part-${index}`, title: slot?.titleRu || topic?.titleRu || 'Фрагмент',
      surface: part.surface, termId, part: marker ? marker.part : undefined,
      position: marker ? { word: 0, part: marker.index } : undefined,
      details: [
        ...(part.underlying?.length ? [`${part.underlying.join(' + ')} → ${part.surface}`] : []),
        ...(topic?.layers.recognition ? [topic.layers.recognition] : []),
      ] };
  });
  return [[...parts, ...card.slotMatrix.filter(slot => !slot.parts.length && slot.state === 'zero').map(slot => ({
    id: slot.id, surface: '∅', title: slot.titleRu,
    details: ['Грамматическое значение выражено без написанного окончания.'],
  }))]];
}

const colors: Partial<Record<MorphemeKind, string>> = {
  number: '#DEF4EC', possession: '#F0E7FE', case: '#DAEDFC', tense: '#FFEDD5',
  person: '#E4EAFE', negation: '#FCE4E9', auxiliary: '#DCEFEF',
};

export default function WordStudyMatrix({ words, selected, onSelect, overlay, components }: {
  words: MatrixCell[][]; selected?: string; onSelect: (cell: MatrixCell) => void; overlay?: boolean;
  components?: { label: string; onPress?: () => void }[];
}) {
  const scroll = useRef<ScrollView>(null);
  const [viewport, setViewport] = useState(0);
  const [width, setWidth] = useState(0);
  const [offset, setOffset] = useState(0);
  const end = Math.max(0, width - viewport);
  const move = (next: number) => scroll.current?.scrollTo({ x: Math.max(0, Math.min(end, next)), animated: false });
  const keyboard = Platform.OS === 'web' && end > 1 ? {
    tabIndex: 0 as const,
    onKeyDown: (event: { key: string; target: unknown; currentTarget: unknown; preventDefault: () => void }) => {
      if (event.target !== event.currentTarget) return;
      const keys: Record<string, number> = { ArrowLeft: offset - viewport * 0.8, ArrowRight: offset + viewport * 0.8, Home: 0, End: end };
      if (!(event.key in keys)) return;
      event.preventDefault();
      move(keys[event.key]);
    },
  } : {};
  if (!words.length) return <Text style={studyStyles.small}>Для этой формы пока нет подтверждённой схемы.</Text>;
  return <View style={styles.matrix} testID={overlay ? 'kazakh-morpheme-matrix' : 'word-form-diagram'}>
    <ScrollView {...keyboard} ref={scroll} horizontal focusable={end > 1}
      accessibilityLabel="Матрица формы" testID="grammar-matrix-scroll" showsHorizontalScrollIndicator
      onLayout={event => setViewport(event.nativeEvent.layout.width)}
      onContentSizeChange={setWidth} scrollEventThrottle={16}
      onScroll={event => setOffset(event.nativeEvent.contentOffset.x)}
      keyboardShouldPersistTaps="handled" contentContainerStyle={styles.words}>
      {words.map((word, wordIndex) => <View key={wordIndex} style={styles.wordGroup}>
        {components?.[wordIndex]?.onPress ?
          <Pressable testID={`construction-component-${wordIndex}`} accessibilityRole="button"
            accessibilityLabel={`Открыть компонент: ${components[wordIndex].label}`}
            style={styles.component} onPress={components[wordIndex].onPress}>
            <Text style={styles.label}>{components[wordIndex].label} ›</Text>
          </Pressable> : components?.[wordIndex] && <Text style={styles.label}>{components[wordIndex].label}</Text>}
        <View style={styles.word}>
        {word.map((cell, index) => {
          return <View style={styles.column} key={cell.id}>
            <Pressable testID={overlay ? `kazakh-morpheme-${cell.id}` : `grammar-morpheme-${wordIndex}-${index}`}
              accessibilityRole="button" accessibilityState={{ selected: selected === cell.id }}
              accessibilityLabel={`${cell.surface} · ${cell.title}`} onPress={() => onSelect(cell)}
              style={[styles.cell, { backgroundColor: cell.kind && colors[cell.kind] || UI.subtle },
                selected === cell.id && styles.selected]}>
              <Text style={styles.form} testID={`grammar-morpheme-text-${wordIndex}-${index}`}>{cell.surface}</Text>
            </Pressable>
            <TermText style={styles.label} termId={cell.termId}>{cell.title}</TermText>
          </View>;
        })}
        </View>
      </View>)}
    </ScrollView>
    {end > 1 && <View style={styles.navigation}>
      <Pressable style={styles.arrow} accessibilityRole="button" accessibilityLabel="Матрица влево"
        disabled={offset < 1} onPress={() => move(offset - viewport * 0.8)}><Text style={offset < 1 ? styles.disabled : styles.arrowText}>‹</Text></Pressable>
      <Text style={[styles.label, styles.hint]}>Прокрутите матрицу</Text>
      <Pressable style={styles.arrow} accessibilityRole="button" accessibilityLabel="Матрица вправо"
        disabled={offset >= end - 1} onPress={() => move(offset + viewport * 0.8)}><Text style={offset >= end - 1 ? styles.disabled : styles.arrowText}>›</Text></Pressable>
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  matrix: { width: '100%', maxWidth: '100%', marginBottom: 2 },
  words: { flexDirection: 'row', gap: 12, paddingBottom: 3 },
  word: { flexDirection: 'row', gap: 4 },
  wordGroup: { gap: 3 },
  component: { minHeight: 44, justifyContent: 'center', backgroundColor: UI.subtle, borderRadius: 7, paddingHorizontal: 5 },
  navigation: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  arrow: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  arrowText: { fontSize: 24, color: '#893F15' },
  disabled: { fontSize: 24, color: UI.muted, opacity: 0.45 },
  hint: { flexShrink: 1 },
  column: { minWidth: 50, alignItems: 'center', gap: 3 },
  cell: { alignSelf: 'stretch', minWidth: 44, minHeight: 44, paddingHorizontal: 7, paddingVertical: 4, borderRadius: 7,
    borderWidth: 1, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
  selected: { borderColor: ACCENT },
  form: { fontSize: 19, fontWeight: '700', color: UI.text },
  label: { color: UI.muted, fontSize: 12, textAlign: 'center' },
});
