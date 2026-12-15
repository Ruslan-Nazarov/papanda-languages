import { useShallow } from 'zustand/react/shallow';
import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { View, Text, StyleSheet, TextInput, TouchableOpacity, Modal, ScrollView, Alert, ActivityIndicator } from 'react-native';
import type { Token, Word } from '../models/types';
import { useStore, type WordAiVerification } from '../store/useStore';
import { LANGUAGES } from '../constants/languages';
import { cleanDictionaryForm, getWordKey, getWordTranslation } from '../utils/words';
import { ACCENT, UI } from '../constants/theme';
import PapandaIcon from './PapandaIcon';
import { auditWordTranslations } from '../services/wordAuditService';
import { isAbortError } from '../services/generationControl';
import { MAIN_PROGRESS_KEY, progressStorage } from '../services/progressStorage';

const allLanguageCodes = LANGUAGES.map(({ code }) => code);

interface EditWordModalProps {
  visible: boolean;
  onClose: () => void;
  wordToEdit?: Word | null; // If null, adding new word
  sentenceSource?: { token: Token; sentence: string };
}

export default function EditWordModal({ visible, onClose, wordToEdit, sentenceSource }: EditWordModalProps) {
  const { words, activeLanguages, updateWordDetails, addCustomWord, addWordFromSentenceToken, deleteWord, userWordProgress, setWordAiVerification } = useStore(useShallow(state => ({
    words: state.words,
    activeLanguages: state.activeLanguages,
    updateWordDetails: state.updateWordDetails,
    addCustomWord: state.addCustomWord,
    addWordFromSentenceToken: state.addWordFromSentenceToken,
    deleteWord: state.deleteWord,
    userWordProgress: state.userWordProgress,
    setWordAiVerification: state.setWordAiVerification,
  })));
  const [tempWord, setTempWord] = useState<{
    ru: string;
    translations: Record<string, string>;
  }>({
    ru: '',
    translations: {}
  });

  const [localAiVerification, setLocalAiVerification] = useState<{ input: string; verification: WordAiVerification }>();
  const [isCheckingAi, setIsCheckingAi] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const auditController = useRef<AbortController | null>(null);
  const [isTranslating, setIsTranslating] = useState(false);
  const translationController = useRef<AbortController | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const saveInFlight = useRef(false);
  const draftLocked = isTranslating || isSaving || saveFailed;

  const wordKey = wordToEdit ? getWordKey(wordToEdit) : '';
  // A token tap can hand us a draft Word for a form that isn't in the dictionary
  // yet (via WordFormModal) — treat that the same as
  // "adding new", since updateWordDetails only touches words that already exist.
  const storedWord = wordKey ? words.find(word => getWordKey(word) === wordKey) : undefined;
  const existsInStore = Boolean(storedWord);
  const isAddingNew = !wordToEdit || !existsInStore;
  const aiVerification = wordKey && existsInStore ? userWordProgress[wordKey]?.ai_verification : undefined;
  const sourceLanguage = wordToEdit?.source_language;
  const sentenceDraft = isAddingNew ? sentenceSource : undefined;
  const languages = sentenceDraft ? allLanguageCodes : activeLanguages;
  const editableLanguages = useMemo(() => [...new Set([
    ...(sourceLanguage && languages.includes(sourceLanguage) ? [sourceLanguage] : []), ...languages,
  ])], [sourceLanguage, languages]);
  const draftInput = JSON.stringify([tempWord.ru.trim(), editableLanguages.map(lang => [lang, (tempWord.translations[lang] || '').trim()])]);
  const savedInput = JSON.stringify([getWordTranslation(wordToEdit, 'ru'), editableLanguages.map(lang => [lang, getWordTranslation(wordToEdit, lang)])]);
  const currentVerification = localAiVerification?.input === draftInput ? localAiVerification.verification : undefined;
  const effectiveVerification = currentVerification ?? (draftInput === savedInput ? aiVerification : undefined);
  useLayoutEffect(() => {
    setIsCheckingAi(false);
    return () => { auditController.current?.abort(); auditController.current = null; };
  }, [visible, wordKey, draftInput]);

  useLayoutEffect(() => {
    setIsTranslating(false);
    setConfirmingDelete(false);
    setSaveFailed(false);
    return () => { translationController.current?.abort(); translationController.current = null; };
  }, [visible, wordKey]);

  useEffect(() => {
    if (visible && !draftLocked) {
      setLocalAiVerification(undefined);
      setIsCheckingAi(false);
      if (wordToEdit) {
        const trans: Record<string, string> = {};
        editableLanguages.forEach(l => {
          trans[l] = getWordTranslation(wordToEdit, l);
        });

        setTempWord({
          ru: sentenceDraft ? '' : getWordTranslation(wordToEdit, 'ru'),
          translations: trans
        });
      } else {
        const trans: Record<string, string> = {};
        editableLanguages.forEach(l => { trans[l] = ''; });
        setTempWord({ ru: '', translations: trans });
      }
    }
  }, [visible, wordToEdit, editableLanguages, sentenceDraft]);

  // Only save changed fields so unchanged translations can receive dictionary corrections.
  const buildChangedDetails = (original: Word, onlyFilled = false) => {
    const details: {
      word?: string;
      ru?: string;
      translations?: Record<string, string>;
    } = {};

    const newRu = tempWord.ru.trim();
    if ((!onlyFilled || newRu) && newRu !== getWordTranslation(original, 'ru')) {
      details.ru = newRu;
    }

    const changedTranslations: Record<string, string> = {};
    editableLanguages.forEach(lang => {
      const before = getWordTranslation(original, lang);
      const after = (tempWord.translations[lang] || '').trim();
      if ((!onlyFilled || after) && after !== before) {
        changedTranslations[lang] = after;
        if (lang === original.source_language) details.word = after;
      }
    });
    if (Object.keys(changedTranslations).length > 0) {
      details.translations = changedTranslations;
    }

    return details;
  };

  const finishSave = async () => {
    saveInFlight.current = true;
    setIsSaving(true);
    try {
      if (saveFailed) await progressStorage.retry(MAIN_PROGRESS_KEY);
      else await progressStorage.flush(MAIN_PROGRESS_KEY);
      onClose();
    } catch {
      setSaveFailed(true);
    } finally {
      saveInFlight.current = false;
      setIsSaving(false);
    }
  };

  const handleSave = async () => {
    if (translationController.current || saveInFlight.current) return;
    if (saveFailed) {
      await finishSave();
      return;
    }
    if (isAddingNew) {
      const filledLanguage = sentenceDraft ? sourceLanguage : editableLanguages.find(lang => tempWord.translations[lang]?.trim());
      const enteredWord = filledLanguage ? tempWord.translations[filledLanguage]?.trim() : '';
      const original = sentenceDraft ? cleanDictionaryForm(enteredWord || '') : enteredWord;
      if (!filledLanguage || !original) {
        if (sentenceDraft) {
          Alert.alert('Введите слово', 'Заполните слово на исходном языке.');
          return;
        }
        Alert.alert('Введите слово', 'Заполните слово хотя бы на одном из выбранных языков.');
        return;
      }

      // A draft from tapping an unrecognized sentence token — check once more for
      // an existing dictionary entry (e.g. the user retyped it to match one)
      // before creating a duplicate.
      const normalizedOriginal = original.toLowerCase();
      const existingMatch = words.find(w =>
        getWordTranslation(w, filledLanguage).toLowerCase() === normalizedOriginal
      );

      if (existingMatch) {
        const existingKey = existingMatch.eng || existingMatch.word || '';
        // Empty fields in a new-word form must not erase an existing entry.
        const details = buildChangedDetails(existingMatch, true);
        if (Object.keys(details).length > 0) updateWordDetails(existingKey, details);
      } else if (sentenceDraft) {
        const controller = new AbortController();
        translationController.current = controller;
        setIsTranslating(true);
        try {
          await addWordFromSentenceToken({ ...sentenceDraft.token, dictionary_form: original }, filledLanguage, sentenceDraft.sentence, {
            translations: { ...tempWord.translations, ru: tempWord.ru },
            signal: controller.signal,
          });
        } catch (error) {
          if (!controller.signal.aborted && !isAbortError(error)) {
            Alert.alert('Не удалось добавить слово', error instanceof Error ? error.message : 'Попробуйте ещё раз.');
          }
          return;
        } finally {
          if (translationController.current === controller) {
            translationController.current = null;
            setIsTranslating(false);
          }
        }
      } else {
        const id = 'custom_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2);
        const newWord: Word = {
          id,
          word: original,
          // `eng` is a legacy persistence key, independent of displayed words.
          eng: `user:${filledLanguage}:${id}`,
          ru: tempWord.ru.trim(),
          translations: Object.fromEntries(Object.entries(tempWord.translations).map(([lang, value]) => [lang, value.trim()])),
          source_language: filledLanguage,
          count: 0,
          is_learned: 0,
          knowledge_stats: {},
          show_stats: {},
          is_favorite: false
        };
        addCustomWord(newWord);
      }
    } else {
      const details = buildChangedDetails(wordToEdit);
      if (Object.keys(details).length > 0) {
        updateWordDetails(wordKey, details);
      }
      if (currentVerification && wordKey) {
        setWordAiVerification(wordKey, currentVerification);
      }

    }
    await finishSave();
  };

  const handleModalAudit = async () => {
    if (!visible || auditController.current) return;
    const russian = tempWord.ru.trim();
    const hasTranslation = editableLanguages.some(lang => tempWord.translations[lang]?.trim());
    if (!russian && !hasTranslation) {
      Alert.alert('Заполните поля', 'Введите слово на русском и хотя бы один перевод перед проверкой.');
      return;
    }

    setIsCheckingAi(true);
    const controller = new AbortController();
    auditController.current = controller;

    const draftWord: Word = {
      id: wordToEdit?.id || 'draft',
      word: tempWord.translations[wordToEdit?.source_language || editableLanguages[0]] || russian,
      ru: russian,
      meaning: wordToEdit?.meaning,
      translations: tempWord.translations,
      source_language: wordToEdit?.source_language || editableLanguages[0],
      count: wordToEdit?.count || 0,
      is_learned: wordToEdit?.is_learned || 0,
      knowledge_stats: wordToEdit?.knowledge_stats || {},
      show_stats: wordToEdit?.show_stats || {},
      is_favorite: wordToEdit?.is_favorite || false,
    };

    try {
      const result = await auditWordTranslations(draftWord, editableLanguages, controller.signal, true);
      if (result && !controller.signal.aborted && auditController.current === controller) {
        setLocalAiVerification({ input: draftInput, verification: result });
      }
    } catch (err) {
      if (!controller.signal.aborted && auditController.current === controller) {
        const msg = err instanceof Error ? err.message : 'Не удалось проверить слово.';
        Alert.alert('Ошибка проверки', msg);
      }
    } finally {
      if (auditController.current === controller) { auditController.current = null; setIsCheckingAi(false); }
    }
  };

  const showDeleteConfirmation = confirmingDelete && existsInStore;
  const wordLabel = getWordTranslation(storedWord, sourceLanguage || 'en') || getWordTranslation(storedWord, 'ru');
  const cancelDelete = () => setConfirmingDelete(false);
  const handleDelete = () => {
    if (saveInFlight.current) return;
    auditController.current?.abort();
    deleteWord(wordKey);
    void finishSave();
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => {
      if (showDeleteConfirmation) cancelDelete();
      else if (!saveInFlight.current) onClose();
    }}>
      <View style={styles.modalOverlay}>
        {showDeleteConfirmation ? (
          <View style={styles.modalCard}>
            <Text accessibilityRole="header" style={styles.modalTitle}>
              {wordLabel ? `Удалить «${wordLabel}» из словаря?` : 'Удалить слово из словаря?'}
            </Text>
            <Text style={styles.deleteMessage}>Прогресс по этому слову тоже будет удалён.</Text>
            <View style={styles.modalButtons}>
              <TouchableOpacity accessibilityRole="button" style={[styles.modalBtn, styles.modalCancel]} onPress={cancelDelete}>
                <Text style={styles.modalCancelText}>Отмена</Text>
              </TouchableOpacity>
              <TouchableOpacity accessibilityRole="button" style={[styles.modalBtn, styles.modalDelete]} onPress={handleDelete}>
                <Text style={styles.modalDeleteText}>Удалить</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>{isAddingNew ? 'Новое слово' : 'Редактировать слово'}</Text>

          <ScrollView style={styles.modalScroll} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            {sentenceDraft && <Text>При сохранении пустые поля заполнятся автоматически.</Text>}
            {currentVerification?.status === 'verified' && (
              <View style={styles.aiSuccessBox}>
                <Text style={styles.aiSuccessText}>✓ Проверено ИИ: написание и перевод точны!</Text>
              </View>
            )}

            {effectiveVerification?.status === 'flagged' && effectiveVerification.issues && effectiveVerification.issues.length > 0 && (
              <View style={styles.aiSuggestionBox}>
                <Text style={styles.aiSuggestionTitle}>💡 Замечания и подсказки ИИ:</Text>
                {effectiveVerification.issues.map((iss, i) => (
                  <View key={i} style={styles.aiIssueRow}>
                    <Text style={styles.aiIssueText}>
                      • {iss.lang.toUpperCase()}: {iss.issue}
                    </Text>
                    {!!iss.suggestion && (iss.lang === 'ru' || editableLanguages.includes(iss.lang)) && (
                      <TouchableOpacity
                        style={styles.applySuggestionBtn}
                        disabled={draftLocked}
                        onPress={() => {
                          setTempWord(prev => ({
                            ...prev,
                            ...(iss.lang === 'ru' ? { ru: iss.suggestion! } : {
                              translations: { ...prev.translations, [iss.lang]: iss.suggestion! }
                            })
                          }));
                        }}
                      >
                        <Text style={styles.applySuggestionText}>Вставить «{iss.suggestion}»</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                ))}
              </View>
            )}

            {editableLanguages.map(lang => {
              const langLabel = LANGUAGES.find(l => l.code === lang)?.label || lang.toUpperCase();
              return (
                <View key={lang}>
                  <Text style={styles.inputLabel}>Слово ({langLabel})</Text>
                  <TextInput
                    style={styles.modalInput}
                    accessibilityLabel={`Слово (${langLabel})`}
                    editable={!draftLocked}
                    value={tempWord.translations[lang]}
                    onChangeText={(text) => setTempWord({...tempWord, translations: {...tempWord.translations, [lang]: text}})}
                    placeholder={`Введите слово (${langLabel})`}
                  />
                </View>
              );
            })}

            <Text style={styles.inputLabel}>Русский перевод</Text>
            <TextInput
              style={styles.modalInput}
              accessibilityLabel="Русский перевод"
              editable={!draftLocked}
              value={tempWord.ru}
              onChangeText={(text) => setTempWord({...tempWord, ru: text})}
              placeholder={sentenceDraft?.token.translation || 'Например: яблоко'}
            />

          </ScrollView>

          {saveFailed && <Text accessibilityRole="alert" style={styles.aiIssueText}>Не удалось сохранить изменения на устройстве. Повторите сохранение.</Text>}
          <TouchableOpacity
            testID="modal-request-audit"
            accessibilityRole="button"
            accessibilityLabel="Запросить проверку написания и перевода у ИИ"
            style={styles.modalAuditBtn}
            disabled={isCheckingAi || draftLocked}
            onPress={() => void handleModalAudit()}
          >
            {isCheckingAi ? (
              <ActivityIndicator size="small" color={ACCENT} />
            ) : (
              <PapandaIcon name="verify" size={16} color={ACCENT} />
            )}
            <Text style={styles.modalAuditBtnText}>
              {isCheckingAi ? 'Проверка ИИ...' : 'Запросить проверку (ИИ)'}
            </Text>
          </TouchableOpacity>
          <View style={styles.modalButtons}>
            <TouchableOpacity style={[styles.modalBtn, styles.modalCancel]} disabled={isSaving} onPress={onClose}>
              <Text style={styles.modalCancelText}>{saveFailed ? 'Закрыть' : 'Отмена'}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.modalBtn, styles.modalSave]} disabled={isTranslating || isSaving} onPress={() => void handleSave()}>
              <Text style={styles.modalSaveText}>{isTranslating ? 'Перевожу…' : isSaving ? 'Сохраняю…' : saveFailed ? 'Повторить' : 'Сохранить'}</Text>
            </TouchableOpacity>
          </View>
          {!isAddingNew && (
            <TouchableOpacity accessibilityRole="button" style={styles.deleteLink} disabled={draftLocked} onPress={() => setConfirmingDelete(true)}>
              <Text style={styles.deleteLinkText}>Удалить слово</Text>
            </TouchableOpacity>
          )}
        </View>}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxHeight: '100%',
    backgroundColor: '#FFF',
    borderRadius: 16,
    padding: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 10,
    elevation: 6,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#1A202C',
  },
  modalScroll: {
    maxHeight: 400,
    marginVertical: 10,
  },
  inputLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#4A5568',
    marginBottom: 6,
    marginTop: 10,
  },
  modalInput: {
    borderWidth: 1,
    borderColor: '#CBD5E0',
    borderRadius: 10,
    padding: 12,
    fontSize: 15,
    backgroundColor: '#F8FAFC',
    marginBottom: 4,
  },
  modalButtons: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 12,
    marginTop: 10,
  },
  modalBtn: {
    minHeight: 44,
    justifyContent: 'center',
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 8,
  },
  deleteLink: {
    alignSelf: 'flex-start',
    minHeight: 44,
    justifyContent: 'center',
  },
  deleteLinkText: {
    color: '#B42318',
    fontSize: 14,
    fontWeight: '600',
  },
  deleteMessage: {
    ...UI.reading,
    color: UI.body,
    marginTop: 8,
  },
  modalDelete: {
    backgroundColor: '#B42318',
  },
  modalDeleteText: {
    color: UI.surface,
    fontWeight: '700',
  },
  modalCancel: {
    backgroundColor: '#EDF2F7',
  },
  modalCancelText: {
    color: '#4A5568',
    fontWeight: 'bold',
  },
  modalSave: {
    backgroundColor: ACCENT,
  },
  modalSaveText: {
    color: UI.onAccent,
    fontWeight: 'bold',
  },
  aiSuggestionBox: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    marginBottom: 8,
    gap: 6,
  },
  aiSuggestionTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#92400E',
    marginBottom: 2,
  },
  aiIssueRow: {
    gap: 4,
  },
  aiIssueText: {
    fontSize: 12,
    color: '#78350F',
  },
  applySuggestionBtn: {
    backgroundColor: '#FEF3C7',
    borderColor: '#F59E0B',
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    alignSelf: 'flex-start',
    marginTop: 2,
  },
  applySuggestionText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#B45309',
  },
  aiSuccessBox: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    marginBottom: 8,
  },
  aiSuccessText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#065F46',
  },
  modalAuditBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 40,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 8,
  },
  modalAuditBtnText: {
    color: ACCENT,
    fontSize: 14,
    fontWeight: '600',
  },
});
