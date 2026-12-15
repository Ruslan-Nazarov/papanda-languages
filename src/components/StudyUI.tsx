import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import type { Sentence, SyntaxRole } from '../models/types';
import type { AiSourceInfo } from '../services/geminiClient';
import { getRoleColor, ROLE_TRANSLATIONS } from '../constants/sentencePresentation';
import { ACCENT, UI } from '../constants/theme';
import CompactAction from './CompactAction';

export function StudyButton({ title, onPress, disabled, selected, compact, wrap, testID, accessibilityLabel }: {
  title: string; onPress: () => void; disabled?: boolean; selected?: boolean; compact?: boolean; testID?: string;
  accessibilityLabel?: string;
  /** A long label wraps inside the row width instead of overflowing it (compact buttons only). */
  wrap?: boolean;
}) {
  const label = <Text style={[studyStyles.buttonText, selected && { color: UI.onAccent }, wrap && studyStyles.wrapText]}>{title}</Text>;
  if (compact) return <CompactAction testID={testID} accessibilityLabel={accessibilityLabel} disabled={disabled} onPress={onPress}
    aria-pressed={selected}
    accessibilityState={{ disabled: !!disabled, selected: !!selected }}
    style={[wrap && studyStyles.wrapTarget, disabled && { opacity: 0.45 }]}
    surfaceStyle={[studyStyles.button, studyStyles.compactButton, wrap && studyStyles.wrapSurface, selected && { backgroundColor: ACCENT }]}>{label}</CompactAction>;
  return <TouchableOpacity testID={testID} accessibilityRole="button" accessibilityLabel={accessibilityLabel}
    accessibilityState={{ disabled: !!disabled, selected: !!selected }} disabled={disabled} onPress={onPress}
    style={[studyStyles.button, selected && { backgroundColor: ACCENT }, disabled && { opacity: 0.45 }]}>
    {label}
  </TouchableOpacity>;
}
export function StudyTokens({ sentence, added = [], role }: { sentence: Sentence; added?: number[]; role?: SyntaxRole }) {
  return <View style={studyStyles.row}>{sentence.words.map((word, i) => <View key={i} style={[studyStyles.token, {
    borderBottomColor: getRoleColor(word.role), opacity: role && role !== word.role ? 0.35 : 1,
    backgroundColor: added.includes(i) ? '#FEF3C7' : '#FFF',
  }]}><Text style={studyStyles.word}>{word.text}</Text><Text style={studyStyles.small}>{ROLE_TRANSLATIONS[word.role]}{added.includes(i) ? ' · новое' : ''}</Text></View>)}</View>;
}
export function AiSourceBadge({ source }: { source?: AiSourceInfo }) {
  if (!source) return null;
  const label = source.model ? `${source.label} · ${source.model}` : source.label;
  return (
    <View style={studyStyles.sourceBadge} accessibilityLabel={`Источник ответа: ${label}`}>
      <Text style={studyStyles.sourceBadgeText}>{label}</Text>
    </View>
  );
}

export const studyStyles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 8 },
  card: { backgroundColor: '#FFF', borderRadius: UI.radius, padding: 16, marginVertical: 8, borderColor: '#E2E8F0', borderWidth: 1, gap: 10 },
  title: { fontSize: 18, lineHeight: 26, fontWeight: '600', color: '#172033' },
  text: { ...UI.reading, color: '#334155' },
  small: { ...UI.caption, color: UI.muted },
  button: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 12, borderRadius: 12, backgroundColor: '#EEF2F6', alignSelf: 'flex-start' },
  compactButton: { minHeight: 32, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  wrapTarget: { maxWidth: '100%', flexShrink: 1 },
  wrapSurface: { maxWidth: '100%', alignSelf: 'stretch' },
  wrapText: { flexShrink: 1, lineHeight: 20 },
  buttonText: { fontSize: 14, fontWeight: '600', color: '#334155' },
  input: { borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 12, padding: 12, fontSize: 16, color: '#172033', backgroundColor: '#FFF', minHeight: 48 },
  token: { padding: 8, borderBottomWidth: 3, borderRadius: 6 },
  word: { fontSize: 21, color: '#172033' },
  warning: { color: '#9A3412', fontSize: 14, lineHeight: 21 },
  sourceBadge: { alignSelf: 'flex-start', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999, backgroundColor: '#F1F5F9', borderWidth: 1, borderColor: '#E2E8F0' },
  sourceBadgeText: { fontSize: 11, lineHeight: 14, fontWeight: '500', color: '#64748B' },
});
