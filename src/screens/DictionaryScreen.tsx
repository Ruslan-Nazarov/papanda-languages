import { useShallow } from 'zustand/react/shallow';
import React, { useState, useMemo } from 'react';
import { View, Text, StyleSheet, FlatList, TextInput, TouchableOpacity, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { DictionaryScreenProps } from '../navigation/types';
import { useStore } from '../store/useStore';
import { Word } from '../models/types';
import { LANGUAGES } from '../constants/languages';
import EditWordModal from '../components/EditWordModal';
import { FrequencyBadge } from '../components/FrequencyBadge';
import { getAverageWordFrequency, getWordTranslation } from '../utils/words';
import { isWordLearned } from '../utils/statistics';
import { ACCENT, ACCENT_DARK, ACCENT_LIGHT, ACCENT_BORDER, UI } from '../constants/theme';

export default function DictionaryScreen({ navigation }: DictionaryScreenProps) {
  const insets = useSafeAreaInsets();
  const topPadding = Math.max(insets.top, Platform.OS === 'android' ? 24 : 16);
  const { words, activeLanguages, userWordProgress, toggleWordFavorite } = useStore(useShallow(state => ({
    words: state.words,
    activeLanguages: state.activeLanguages,
    userWordProgress: state.userWordProgress,
    toggleWordFavorite: state.toggleWordFavorite,
  })));
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<'default' | 'freq_desc' | 'freq_asc'>('default');

  // State for editing/adding
  const [isModalVisible, setIsModalVisible] = useState(false);
  const [editingWord, setEditingWord] = useState<Word | null>(null);

  const filteredWords = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const matched = !query
      ? words
      : words.filter(w => {
          const ruMatch = w.ru?.toLowerCase().includes(query);
          const originalMatch = (w.source_language ? getWordTranslation(w, w.source_language) : getWordTranslation(w, 'en')).toLowerCase().includes(query);

          // Check active languages translations
          const transMatch = activeLanguages.some(lang => {
            const trans = getWordTranslation(w, lang);
            return trans.toLowerCase().includes(query);
          });

          return ruMatch || originalMatch || transMatch;
        });

    if (sortMode === 'default') return matched;
    return [...matched].sort((a, b) => {
      const freqA = getAverageWordFrequency(a, activeLanguages);
      const freqB = getAverageWordFrequency(b, activeLanguages);
      if (freqA === 0 && freqB === 0) return 0;
      if (freqA === 0) return 1;
      if (freqB === 0) return -1;
      return sortMode === 'freq_desc' ? freqB - freqA : freqA - freqB;
    });
  }, [words, searchQuery, activeLanguages, sortMode]);

  const openEditor = (item?: Word) => {
    setEditingWord(item || null);
    setIsModalVisible(true);
  };

  const renderItem = ({ item }: { item: Word }) => {
    const wordKey = item.eng || item.word || '';
    const sourceLanguage = item.source_language ? LANGUAGES.find(lang => lang.code === item.source_language) : undefined;
    const original = getWordTranslation(item, item.source_language || 'en');
    const displayOriginal = sourceLanguage && original ? `${sourceLanguage.flag} ${original}` : original;
    const progress = userWordProgress[wordKey];
    const aiVerification = progress?.ai_verification;
    const isAiFlagged = aiVerification?.status === 'flagged';

    return (
      <View style={styles.card}>
        <View style={styles.headerRow}>
          <View style={{flex: 1}}>
            <Text style={styles.baseWord}>{item.ru || original || activeLanguages.map(lang => getWordTranslation(item, lang)).find(Boolean)}</Text>
            {!!displayOriginal && item.ru && (
              <Text style={styles.subEng}>{displayOriginal}</Text>
            )}
          </View>

          <View style={styles.badges}>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Изменить отметку избранного" style={styles.editBtn} onPress={() => toggleWordFavorite(wordKey)}>
              <Text style={[styles.editBtnText, item.is_favorite ? {color: '#F59E0B'} : {color: '#D1D5DB'}]}>
                {item.is_favorite ? '★' : '☆'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Редактировать слово" style={styles.editBtn} onPress={() => openEditor(item)}>
              <Text style={styles.editBtnText}>✏️</Text>
            </TouchableOpacity>
            {isWordLearned(item, activeLanguages) && <Text style={styles.badgeLearned}>Выучено</Text>}
            {isAiFlagged && (
              <TouchableOpacity style={styles.badgeAiFlagged} onPress={() => openEditor(item)}>
                <Text style={styles.badgeAiFlaggedText}>⚠️ Проверить перевод</Text>
              </TouchableOpacity>
            )}
            <Text style={styles.badgeCount}>{(item.count || 0)} пок.</Text>
          </View>
        </View>

        {/* Translations for activeLanguages only */}
        <View style={styles.translationsContainer}>
          {activeLanguages.map(lang => {
            const trans = getWordTranslation(item, lang);
            const langFlag = LANGUAGES.find(l => l.code === lang)?.flag || '';
            const langLabel = lang.toUpperCase();

            if (!trans) return null;

            return (
              <View key={lang} style={styles.transChip}>
                <Text style={styles.chipFlag}>{langFlag} {langLabel}:</Text>
                <Text style={styles.chipText}>{trans}</Text>
                <FrequencyBadge
                  word={item}
                  langCode={lang}
                  displayText={trans}
                  variant="chip"
                />
              </View>
            );
          })}
        </View>

        {/* AI verification issues */}
        {isAiFlagged && aiVerification?.issues && aiVerification.issues.length > 0 && (
          <View style={styles.aiIssueBox}>
            {aiVerification.issues.map((iss, i) => (
              <Text key={i} style={styles.aiIssueText}>
                ⚠️ {iss.lang.toUpperCase()}: {iss.issue} {iss.suggestion ? `(рекомендуется: ${iss.suggestion})` : ''}
              </Text>
            ))}
          </View>
        )}

      </View>
    );
  };

  return (
    <View style={[styles.container, { paddingTop: topPadding }]}>
      <View style={styles.headerTitleRow}>
        <View style={{flexDirection: 'row', alignItems: 'center'}}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Назад" onPress={() => navigation.goBack()} style={{marginRight: 10, padding: 5}}>
            <Text style={{fontSize: 24, color: '#333'}}>←</Text>
          </TouchableOpacity>
          <Text style={styles.header}>Словарь ({filteredWords.length})</Text>
        </View>
        <TouchableOpacity style={styles.addBtn} onPress={() => openEditor()}>
          <Text style={styles.addBtnText}>+ Добавить</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.searchBar}>
        <Text style={styles.searchIcon}>🔍</Text>
        <TextInput
          style={styles.searchInput}
          placeholder="Поиск по слову или переводу..."
          placeholderTextColor="#999"
          value={searchQuery}
          onChangeText={setSearchQuery}
          clearButtonMode="while-editing"
        />
        {searchQuery.length > 0 && (
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Очистить поиск" onPress={() => setSearchQuery('')} style={styles.clearBtn}>
            <Text style={styles.clearBtnText}>✕</Text>
          </TouchableOpacity>
        )}
      </View>

      <View style={styles.sortRow}>
        {[
          { key: 'default', label: 'По умолчанию' },
          { key: 'freq_desc', label: 'Сначала частые' },
          { key: 'freq_asc', label: 'Сначала редкие' },
        ].map(opt => {
          const active = sortMode === opt.key;
          return (
            <TouchableOpacity
              key={opt.key}
              accessibilityRole="button"
              onPress={() => setSortMode(opt.key as typeof sortMode)}
              style={[styles.sortChip, active && styles.sortChipActive]}
            >
              <Text style={[styles.sortChipText, active && styles.sortChipTextActive]}>{opt.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <FlatList
        data={filteredWords}
        keyExtractor={(item, idx) => (item.eng || item.word || idx.toString())}
        renderItem={renderItem}
        contentContainerStyle={styles.list}
        initialNumToRender={15}
        maxToRenderPerBatch={20}
        windowSize={10}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Text style={styles.emptyText}>Ничего не найдено по запросу "{searchQuery}"</Text>
          </View>
        }
      />

      <EditWordModal
        visible={isModalVisible}
        onClose={() => setIsModalVisible(false)}
        wordToEdit={editingWord}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 16,
    backgroundColor: UI.canvas,
  },
  headerTitleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    marginTop: 10,
  },
  header: {
    ...UI.heading,
    color: '#212529',
  },
  addBtn: {
    backgroundColor: ACCENT_LIGHT,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: ACCENT_BORDER,
  },
  addBtnText: {
    color: ACCENT_DARK,
    fontWeight: 'bold',
    fontSize: 14,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFF',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  searchIcon: {
    fontSize: 16,
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 16,
    color: '#1A202C',
    padding: 0,
  },
  clearBtn: {
    padding: 4,
  },
  clearBtnText: {
    fontSize: 14,
    color: UI.muted,
    fontWeight: 'bold',
  },
  list: {
    paddingBottom: 30,
  },
  card: {
    backgroundColor: '#FFF',
    padding: 16,
    borderRadius: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#EDF2F7',
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 10,
  },
  baseWord: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#2D3748',
  },
  subEng: {
    fontSize: 14,
    color: '#718096',
    marginTop: 2,
  },
  translationsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginVertical: 6,
  },
  transChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EDF2F7',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  chipFlag: {
    fontSize: 12,
    fontWeight: '600',
    color: '#4A5568',
    marginRight: 5,
  },
  chipText: {
    fontSize: 14,
    fontWeight: 'bold',
    color: ACCENT_DARK,
  },
  chipFreq: {
    fontSize: 10,
    fontWeight: '600',
    color: '#64748B',
    marginLeft: 6,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 5,
    backgroundColor: '#E2E8F0',
  },
  chipFreqCore: {
    color: '#059669',
    backgroundColor: '#D1FAE5',
  },
  chipFreqCommon: {
    color: '#2563EB',
    backgroundColor: '#DBEAFE',
  },
  sortRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  sortChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#EDF2F7',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  sortChipActive: {
    backgroundColor: ACCENT_LIGHT,
    borderColor: ACCENT_BORDER,
  },
  sortChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#4A5568',
  },
  sortChipTextActive: {
    color: ACCENT_DARK,
  },
  assocBox: {
    marginTop: 10,
    backgroundColor: UI.subtle,
    borderWidth: 1,
    borderColor: UI.border,
    borderRadius: 10,
    padding: 10,
  },
  assocHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  assocTitle: {
    fontSize: 12,
    fontWeight: 'bold',
    color: '#B45309',
  },
  assocEditLink: {
    fontSize: 12,
    color: ACCENT,
    fontWeight: '600',
  },
  assocContent: {
    ...UI.reading,
    color: UI.body,
  },
  assocEmpty: {
    color: '#A0AEC0',
    fontStyle: 'italic',
  },
  badges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  badgeLearned: {
    backgroundColor: '#E6F4EA',
    color: '#137333',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    fontSize: 12,
    fontWeight: 'bold',
    overflow: 'hidden',
  },
  badgeCount: {
    backgroundColor: '#F1F3F4',
    color: '#5F6368',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    fontSize: 12,
    fontWeight: '600',
    overflow: 'hidden',
  },
  badgeAiFlagged: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#F59E0B',
  },
  badgeAiFlaggedText: {
    color: '#B45309',
    fontSize: 11,
    fontWeight: 'bold',
  },
  aiIssueBox: {
    marginTop: 8,
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
    gap: 3,
  },
  aiIssueText: {
    fontSize: 12,
    color: '#92400E',
  },
  emptyContainer: {
    padding: 40,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 15,
    color: '#A0AEC0',
    textAlign: 'center',
  },
  editBtn: {
    padding: 4,
    marginRight: 4,
  },
  editBtnText: {
    fontSize: 16,
  },
});
