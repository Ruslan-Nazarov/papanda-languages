import React, { useState } from 'react';
import { Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { getLanguageLabel } from '../constants/languages';
import { ACCENT, ACCENT_DARK, UI } from '../constants/theme';
import { Word } from '../models/types';
import {
  formatZipfOneInN,
  formatZipfPerMillion,
  formatZipfScore,
  resolveWordFrequency,
} from '../utils/words';

interface FrequencyBadgeProps {
  word: Word | undefined | null;
  langCode: string;
  displayText?: string;
  variant?: 'pill' | 'chip';
  testID?: string;
}

const SCALE_ROWS = [
  { range: '≥ 5.0', label: 'Топ', desc: '≥ 100 на 1 млн слов (каждое ~10-тысячное)' },
  { range: '4.0–4.9', label: 'Частое', desc: '10–100 на 1 млн (1 из ~10–100 тыс.)' },
  { range: '3.0–3.9', label: 'Среднее', desc: '1–10 на 1 млн (1 из ~100 тыс.–1 млн)' },
  { range: '< 3.0', label: 'Редкое', desc: '< 1 на 1 млн (реже 1 из 1 млн слов)' },
] as const;

/**
 * Tappable Zipf frequency badge with a modal explaining relative word frequency
 * in texts and noting when a cross-language fallback estimate is shown.
 */
export const FrequencyBadge: React.FC<FrequencyBadgeProps> = ({
  word,
  langCode,
  displayText,
  variant = 'pill',
  testID,
}) => {
  const [visible, setVisible] = useState(false);
  const resolved = resolveWordFrequency(word, langCode);
  if (!resolved) return null;

  const { zipf, band, isEstimated } = resolved;
  const scoreText = formatZipfScore(zipf, isEstimated);
  const badgeText = `${band.shortLabel} ${scoreText}`;
  const langLabel = getLanguageLabel(langCode);

  const isCore = band.tier === 'core';
  const isCommon = band.tier === 'common';
  const isRare = band.tier === 'rare';

  return (
    <>
      <TouchableOpacity
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={`Частотность: ${band.label}, Zipf ${scoreText}. Нажмите для расшифровки`}
        onPress={(e) => {
          e.stopPropagation();
          setVisible(true);
        }}
        style={[
          variant === 'chip' ? styles.chip : styles.pill,
          isCore && (variant === 'chip' ? styles.chipCore : styles.pillCore),
          isCommon && (variant === 'chip' ? styles.chipCommon : styles.pillCommon),
          isRare && variant === 'pill' && styles.pillRare,
          isEstimated && styles.estimatedBadge,
        ]}
      >
        <Text
          style={[
            variant === 'chip' ? styles.chipText : styles.pillText,
            isCore && styles.textCore,
            isCommon && styles.textCommon,
          ]}
        >
          {badgeText}
        </Text>
      </TouchableOpacity>

      <Modal
        visible={visible}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setVisible(false)}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => setVisible(false)}
        >
          <TouchableOpacity
            style={styles.modalCard}
            activeOpacity={1}
            onPress={(e) => e.stopPropagation()}
          >
            <Text style={styles.modalTitle}>Частотность слова (Zipf)</Text>
            <Text style={styles.modalSubtitle}>
              {langLabel}{displayText ? ` · ${displayText}` : ''}
            </Text>

            <View style={styles.summaryBox}>
              <Text style={[styles.summaryHeadline, isCore && styles.textCore, isCommon && styles.textCommon]}>
                {band.label} · Zipf {scoreText}
              </Text>
              <Text style={styles.summaryDetail}>
                В текстах: {formatZipfPerMillion(zipf)}
              </Text>
              <Text style={styles.summaryDetail}>
                Ориентир: {formatZipfOneInN(zipf)}
              </Text>
            </View>

            {isEstimated && (
              <View style={styles.estimateNote}>
                <Text style={styles.estimateNoteText}>
                  Ориентировочная оценка (~) по другим языкам этого слова: для {langLabel} слово не вошло в базовый частотный список топ-5000.
                </Text>
              </View>
            )}

            <Text style={styles.scaleTitle}>Шкала Zipf</Text>
            <View style={styles.scaleList}>
              {SCALE_ROWS.map((row) => (
                <View key={row.range} style={styles.scaleRow}>
                  <Text style={styles.scaleRange}>{row.range}</Text>
                  <Text style={styles.scaleLabel}>{row.label}</Text>
                  <Text style={styles.scaleDesc}>{row.desc}</Text>
                </View>
              ))}
            </View>

            <TouchableOpacity style={styles.closeBtn} onPress={() => setVisible(false)}>
              <Text style={styles.closeBtnText}>Понятно</Text>
            </TouchableOpacity>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>
    </>
  );
};

const styles = StyleSheet.create({
  pill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
  },
  pillCore: {
    backgroundColor: '#ECFDF5',
  },
  pillCommon: {
    backgroundColor: '#EFF6FF',
  },
  pillRare: {
    backgroundColor: '#F8FAFC',
  },
  pillText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#64748B',
  },
  chip: {
    marginLeft: 6,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    backgroundColor: '#E2E8F0',
  },
  chipCore: {
    backgroundColor: '#D1FAE5',
  },
  chipCommon: {
    backgroundColor: '#DBEAFE',
  },
  chipText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#64748B',
  },
  estimatedBadge: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#CBD5E1',
  },
  textCore: {
    color: '#059669',
  },
  textCommon: {
    color: '#2563EB',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: UI.surface,
    borderRadius: UI.radius,
    padding: 18,
    borderWidth: 1,
    borderColor: UI.border,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: UI.text,
  },
  modalSubtitle: {
    fontSize: 13,
    color: UI.muted,
    marginTop: 2,
    marginBottom: 12,
  },
  summaryBox: {
    backgroundColor: UI.subtle,
    borderRadius: 10,
    padding: 12,
    marginBottom: 12,
    gap: 4,
  },
  summaryHeadline: {
    fontSize: 15,
    fontWeight: '700',
    color: UI.text,
  },
  summaryDetail: {
    fontSize: 13,
    color: UI.body,
  },
  estimateNote: {
    backgroundColor: '#FFFBEB',
    borderRadius: 8,
    padding: 10,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  estimateNoteText: {
    fontSize: 12,
    lineHeight: 17,
    color: '#92400E',
  },
  scaleTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: UI.muted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  scaleList: {
    gap: 6,
    marginBottom: 14,
  },
  scaleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  scaleRange: {
    width: 48,
    fontSize: 11,
    fontWeight: '700',
    color: UI.text,
  },
  scaleLabel: {
    width: 56,
    fontSize: 11,
    fontWeight: '600',
    color: ACCENT_DARK,
  },
  scaleDesc: {
    flex: 1,
    fontSize: 11,
    color: UI.muted,
  },
  closeBtn: {
    backgroundColor: ACCENT,
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  closeBtnText: {
    color: UI.onAccent,
    fontSize: 14,
    fontWeight: '700',
  },
});
