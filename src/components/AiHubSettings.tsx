import React, { useState } from 'react';
import { ActivityIndicator, Alert, Platform, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { ACCENT, UI } from '../constants/theme';
import {
  deleteAiHubCredentials,
  describeStoredToken,
  saveAiHubBaseUrl,
  saveAiHubToken,
  useAiHubTokenVersion,
} from '../services/aiHubCredentials';
import { fetchAiHubQuota, getAiHubBaseUrl, isAiHubConfigured } from '../services/aiHubClient';
import { aiUnavailableMessage, getAiAvailability } from '../services/geminiClient';

const confirm = (title: string, message: string, onConfirm: () => void) => {
  if (Platform.OS === 'web') {
    if (globalThis.confirm?.(`${title}\n\n${message}`)) onConfirm();
    return;
  }
  Alert.alert(title, message, [
    { text: 'Отмена', style: 'cancel' },
    { text: 'Удалить', style: 'destructive', onPress: onConfirm },
  ]);
};

/**
 * Both the AI Hub gateway URL and app token are entered manually in Settings
 * and kept in secure storage. Without them, cloud AI stays unavailable while
 * all offline features continue working.
 */
export default function AiHubSettings() {
  useAiHubTokenVersion();
  const [urlDraft, setUrlDraft] = useState('');
  const [tokenDraft, setTokenDraft] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const storedUrl = getAiHubBaseUrl();
  const storedToken = describeStoredToken();
  const configured = isAiHubConfigured();
  const availability = getAiAvailability();

  const save = async () => {
    const nextUrl = urlDraft.trim();
    const nextToken = tokenDraft.trim();
    if (!nextUrl && !nextToken) return;

    setBusy(true);
    let persisted = true;
    try {
      if (nextUrl) {
        const res = await saveAiHubBaseUrl(nextUrl);
        if (!res.ok) {
          setMessage('Не похоже на адрес шлюза. Укажите полный URL с http:// или https://.');
          return;
        }
        persisted = persisted && res.persisted;
        setUrlDraft('');
      }
      if (nextToken) {
        const res = await saveAiHubToken(nextToken);
        if (!res.ok) {
          setMessage('Не похоже на токен приложения AI Hub. Вставьте его целиком, без пробелов.');
          return;
        }
        persisted = persisted && res.persisted;
        setTokenDraft('');
      }
      setMessage(
        persisted
          ? 'Настройки AI Hub сохранены в защищённом хранилище устройства.'
          : 'Настройки приняты только до закрытия приложения: защищённое хранилище недоступно.'
      );
    } finally {
      setBusy(false);
    }
  };

  const check = async () => {
    setBusy(true);
    setMessage('');
    try {
      // Reads the app quota only; no model call and no token spending.
      await fetchAiHubQuota();
      setMessage('Связь с AI Hub есть, токен принят.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Не удалось проверить связь с AI Hub.');
    } finally {
      setBusy(false);
    }
  };

  const remove = () => confirm(
    'Удалить настройки AI Hub?',
    'Адрес шлюза и токен будут удалены с устройства. ИИ-функции отключатся, пока вы не введёте их снова.',
    () => {
      void deleteAiHubCredentials().then(() => {
        setUrlDraft('');
        setTokenDraft('');
        setMessage('Адрес шлюза и токен удалены с устройства.');
      });
    },
  );

  const statusText = configured
    ? `Шлюз: ${storedUrl} · Токен: ${storedToken}.`
    : storedUrl
      ? `Шлюз: ${storedUrl}. ${aiUnavailableMessage(availability)}`
      : `${aiUnavailableMessage(availability)} Без них облачные функции недоступны, а локальный разбор, синтез форм, конструкторы, связи, чтение и статистика работают без интернета.`;

  const hasDraft = Boolean(urlDraft.trim() || tokenDraft.trim());
  const hasStored = Boolean(storedUrl || storedToken);

  return (
    <View style={s.section} testID="settings-ai-hub">
      <Text style={s.title}>ИИ: доступ к AI Hub</Text>
      <Text style={s.sub}>
        {statusText}{' '}
        Адрес и токен не входят в установочный файл и хранятся в защищённом хранилище устройства.
      </Text>
      <TextInput
        testID="settings-ai-hub-url"
        accessibilityLabel="Адрес шлюза AI Hub"
        style={s.input}
        value={urlDraft}
        onChangeText={setUrlDraft}
        placeholder={storedUrl ? `Текущий: ${storedUrl}` : 'Адрес шлюза (https://.../v1)'}
        placeholderTextColor={UI.muted}
        keyboardType="url"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        importantForAutofill="no"
      />
      <TextInput
        testID="settings-ai-hub-token"
        accessibilityLabel="Токен приложения AI Hub"
        style={s.input}
        value={tokenDraft}
        onChangeText={setTokenDraft}
        placeholder={storedToken ? 'Вставьте новый токен, чтобы заменить' : 'Вставьте токен приложения'}
        placeholderTextColor={UI.muted}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        importantForAutofill="no"
      />
      <View style={s.buttons}>
        <TouchableOpacity accessibilityRole="button" style={[s.button, s.primary, !hasDraft && s.disabled]} disabled={!hasDraft || busy} onPress={save}>
          <Text style={s.buttonText}>Сохранить</Text>
        </TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" style={[s.button, !configured && s.disabled]} disabled={!configured || busy} onPress={check}>
          <Text style={s.buttonText}>Проверить</Text>
        </TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" style={[s.button, !hasStored && s.disabled]} disabled={!hasStored || busy} onPress={remove}>
          <Text style={s.buttonText}>Удалить</Text>
        </TouchableOpacity>
        {busy && <ActivityIndicator color={ACCENT} />}
      </View>
      {!!message && <Text accessibilityLiveRegion="polite" style={s.sub}>{message}</Text>}
    </View>
  );
}

const s = StyleSheet.create({
  section: { marginBottom: 28 },
  title: { fontSize: 16, color: '#4A5568', marginBottom: 4, fontWeight: '700' },
  sub: { ...UI.caption, color: UI.muted, marginBottom: 12 },
  input: {
    minHeight: 44, borderWidth: 1, borderColor: UI.border, borderRadius: 8, backgroundColor: UI.surface,
    paddingHorizontal: 12, paddingVertical: 10, color: UI.text, fontSize: 15, marginBottom: 10,
  },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 },
  button: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 8, borderWidth: 1, borderColor: UI.border, backgroundColor: UI.surface },
  primary: { backgroundColor: ACCENT, borderColor: ACCENT },
  disabled: { opacity: 0.45 },
  buttonText: { fontSize: 15, fontWeight: '600', color: UI.onAccent },
});
