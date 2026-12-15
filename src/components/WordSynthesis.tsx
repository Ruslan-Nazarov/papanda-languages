import React, { useState } from 'react';
import { Platform, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { ACCENT, UI } from '../constants/theme';
import type { FormationFrame } from '../services/wordCardStudy';
import { TermText } from './GrammarTerms';
import { StudyButton, studyStyles } from './StudyUI';

export default function WordSynthesis({ frames, index, onChange }: {
  frames: FormationFrame[]; index: number; onChange: (index: number) => void;
}) {
  const [width, setWidth] = useState(0);
  const narrow = useWindowDimensions().width <= 360;
  const frame = frames[index];
  if (!frame) return <Text style={studyStyles.text}>Для этого чтения пока нет подтверждённой последовательности от основы.</Text>;
  const max = frames.length - 1;
  const [start, end] = frame.change;
  const seek = (next: number) => onChange(Math.max(0, Math.min(max, next)));
  const seekAt = (x: number) => { if (width) seek(Math.round(x / width * max)); };
  const keyboard = Platform.OS === 'web' ? {
    tabIndex: 0 as const,
    onKeyDown: (event: { key: string; preventDefault: () => void }) => {
      const keys: Partial<Record<string, number>> = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: max };
      const step = keys[event.key];
      if (step === undefined) return;
      event.preventDefault();
      seek(step);
    },
  } : {};
  return <View testID="word-form-formation" style={styles.content}>
    <View style={[styles.surface, narrow && styles.narrowSurface]}>
      <Text testID="word-synthesis-surface" accessibilityLiveRegion="polite"
        style={[styles.form, narrow && styles.narrowForm]}>
        {frame.after.slice(0, start)}
        <Text testID="word-synthesis-change" style={styles.changed}>{frame.after.slice(start, end)}</Text>
        {frame.after.slice(end)}
      </Text>
    </View>
    <TermText style={studyStyles.title}>{frame.title}</TermText>
    {frame.operation === 'zero' && <Text style={studyStyles.small}>∅ · Нулевой показатель</Text>}
    {!!frame.meaning && frame.meaning !== frame.title && <TermText style={studyStyles.text}>{frame.meaning}</TermText>}
    {frame.reasons.map(reason => <TermText key={reason} style={studyStyles.small}>{reason}</TermText>)}
    {max > 0 && <>
      <View {...keyboard} testID="word-synthesis-slider" accessible accessibilityRole="adjustable" accessibilityLabel="Шаг образования формы"
        accessibilityValue={{ min: 1, max: frames.length, now: index + 1, text: `${index + 1} из ${frames.length}` }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={event => seek(index + (event.nativeEvent.actionName === 'increment' ? 1 : -1))}
        onLayout={event => setWidth(event.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true}
        onResponderGrant={event => seekAt(event.nativeEvent.locationX)}
        onResponderMove={event => seekAt(event.nativeEvent.locationX)}
        style={styles.slider}>
        <View pointerEvents="none" style={styles.track}>
          <View style={[styles.progress, { width: `${index / max * 100}%` }]} />
          <View style={[styles.thumb, { left: `${index / max * 100}%` }]} />
        </View>
      </View>
      <Text style={studyStyles.small} testID="word-synthesis-position">{index + 1} / {frames.length}</Text>
      <View style={styles.actions}>
        <StudyButton compact title="Назад" disabled={index === 0} onPress={() => seek(index - 1)} />
        <StudyButton compact title="Далее" disabled={index === max} onPress={() => seek(index + 1)} />
        <StudyButton compact title="Повторить с основы" onPress={() => seek(0)} />
      </View>
    </>}
  </View>;
}

const styles = StyleSheet.create({
  content: { gap: 5 },
  surface: { minHeight: 68, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 8,
    paddingVertical: 8, borderRadius: 8, backgroundColor: UI.subtle },
  narrowSurface: { paddingHorizontal: 3 },
  form: { alignSelf: 'stretch', flexShrink: 1, fontSize: 25, fontWeight: '700', color: UI.text, textAlign: 'center' },
  narrowForm: { fontSize: 21 },
  changed: { color: '#84370F', backgroundColor: '#FFE3BF', textDecorationLine: 'underline' },
  slider: { minHeight: 44, paddingHorizontal: 8, justifyContent: 'center' },
  track: { height: 4, borderRadius: 2, backgroundColor: UI.border },
  progress: { height: 4, borderRadius: 2, backgroundColor: ACCENT },
  thumb: { position: 'absolute', top: -7, width: 18, height: 18, backgroundColor: ACCENT, borderRadius: 9,
    transform: [{ translateX: -9 }] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
});
