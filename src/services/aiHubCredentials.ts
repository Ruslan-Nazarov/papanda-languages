import { useSyncExternalStore } from 'react';

/**
 * AI Hub gateway URL and app token entered by the user in Settings.
 *
 * Neither value is ever part of the bundle: both live in expo-secure-store
 * (Android Keystore-backed storage) and in memory for the running session.
 * Never log the token and never show it in full.
 */

const TOKEN_STORE_KEY = 'papanda.aiHub.appToken';
const URL_STORE_KEY = 'papanda.aiHub.baseUrl';
// Node test runs only. The names are deliberately not EXPO_PUBLIC_*, so a
// bundler never inlines them into an app bundle.
const TEST_TOKEN_ENV_KEY = 'PAPANDA_TEST_AI_HUB_TOKEN';
const TEST_URL_ENV_KEY = 'PAPANDA_TEST_AI_HUB_URL';

type LoadState = 'idle' | 'loading' | 'ready';

let runtimeToken: string | undefined;
let runtimeBaseUrl: string | undefined;
let loadState: LoadState = 'idle';
let version = 0;
const listeners = new Set<() => void>();

const isNodeTestRuntime = (): boolean =>
  typeof process !== 'undefined' && typeof process.versions === 'object' && Boolean(process.versions?.node);

const notify = () => {
  version += 1;
  listeners.forEach(listener => listener());
};

type SecureStoreModule = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
  isAvailableAsync?(): Promise<boolean>;
};

const loadSecureStore = (): SecureStoreModule | null => {
  if (isNodeTestRuntime()) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('expo-secure-store') as SecureStoreModule;
  } catch {
    return null;
  }
};

async function persistSecureValue(key: string, value: string): Promise<boolean> {
  const store = loadSecureStore();
  if (!store) return false;
  try {
    if (!store.isAvailableAsync || await store.isAvailableAsync()) {
      await store.setItemAsync(key, value);
      return true;
    }
  } catch {
    // Unavailable store (web, locked keystore).
  }
  return false;
}

async function removeSecureValue(key: string): Promise<void> {
  const store = loadSecureStore();
  if (!store) return;
  try {
    await store.deleteItemAsync(key);
  } catch {
    // Already absent or unavailable.
  }
}

export const AI_HUB_TOKEN_PATTERN = /^[A-Za-z0-9_\-.:]{20,512}$/;

export const normalizeAiHubToken = (input: string): string | null => {
  const value = input.trim().replace(/^Bearer\s+/i, '');
  return AI_HUB_TOKEN_PATTERN.test(value) ? value : null;
};

export const normalizeAiHubBaseUrl = (input: string): string | null => {
  const trimmed = input.trim().replace(/\/+$/, '').replace(/\/responses$/, '');
  if (!trimmed || /\s/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || !parsed.hostname) return null;
    return trimmed;
  } catch {
    return null;
  }
};

export const getAiHubToken = (): string | undefined => {
  if (runtimeToken) return runtimeToken;
  if (isNodeTestRuntime()) {
    const value = process.env[TEST_TOKEN_ENV_KEY]?.trim();
    return value || undefined;
  }
  return undefined;
};

export const getStoredAiHubBaseUrl = (): string | undefined => {
  if (runtimeBaseUrl) return runtimeBaseUrl;
  if (isNodeTestRuntime()) {
    const raw = process.env[TEST_URL_ENV_KEY]?.trim();
    return raw ? normalizeAiHubBaseUrl(raw) ?? undefined : undefined;
  }
  return undefined;
};

export const hasAiHubToken = (): boolean => Boolean(getAiHubToken());
export const hasAiHubBaseUrl = (): boolean => Boolean(getStoredAiHubBaseUrl());

/** Reads stored credentials once at start. Safe to call repeatedly. */
export async function loadStoredAiHubToken(): Promise<void> {
  if (loadState !== 'idle') return;
  loadState = 'loading';
  try {
    const store = loadSecureStore();
    if (store && (!store.isAvailableAsync || await store.isAvailableAsync())) {
      const [storedToken, storedUrl] = await Promise.all([
        store.getItemAsync(TOKEN_STORE_KEY),
        store.getItemAsync(URL_STORE_KEY),
      ]);
      const normalizedToken = storedToken ? normalizeAiHubToken(storedToken) : null;
      if (normalizedToken) runtimeToken = normalizedToken;
      const normalizedUrl = storedUrl ? normalizeAiHubBaseUrl(storedUrl) : null;
      if (normalizedUrl) runtimeBaseUrl = normalizedUrl;
    }
  } catch {
    // Unavailable store (web, locked keystore): AI stays off until configured in Settings.
  } finally {
    loadState = 'ready';
    notify();
  }
}

export type SaveCredentialResult = { ok: true; persisted: boolean } | { ok: false; reason: 'format' };
export type SaveTokenResult = SaveCredentialResult;

/** Validates and stores the token. On web it is kept for this session only. */
export async function saveAiHubToken(input: string): Promise<SaveCredentialResult> {
  const normalized = normalizeAiHubToken(input);
  if (!normalized) return { ok: false, reason: 'format' };
  const persisted = await persistSecureValue(TOKEN_STORE_KEY, normalized);
  runtimeToken = normalized;
  loadState = 'ready';
  notify();
  return { ok: true, persisted };
}

/** Validates and stores the gateway URL. On web it is kept for this session only. */
export async function saveAiHubBaseUrl(input: string): Promise<SaveCredentialResult> {
  const normalized = normalizeAiHubBaseUrl(input);
  if (!normalized) return { ok: false, reason: 'format' };
  const persisted = await persistSecureValue(URL_STORE_KEY, normalized);
  runtimeBaseUrl = normalized;
  loadState = 'ready';
  notify();
  return { ok: true, persisted };
}

export async function deleteAiHubToken(): Promise<void> {
  runtimeToken = undefined;
  await removeSecureValue(TOKEN_STORE_KEY);
  loadState = 'ready';
  notify();
}

export async function deleteAiHubBaseUrl(): Promise<void> {
  runtimeBaseUrl = undefined;
  await removeSecureValue(URL_STORE_KEY);
  loadState = 'ready';
  notify();
}

export async function deleteAiHubCredentials(): Promise<void> {
  runtimeToken = undefined;
  runtimeBaseUrl = undefined;
  await Promise.all([removeSecureValue(TOKEN_STORE_KEY), removeSecureValue(URL_STORE_KEY)]);
  loadState = 'ready';
  notify();
}

/** Last four characters only, for "which token is stored" without revealing it. */
export const describeStoredToken = (): string | null => {
  const token = getAiHubToken();
  return token ? '…' + token.slice(-4) : null;
};

export const subscribeAiHubToken = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

/** Re-renders when credentials are loaded, saved or removed. */
export function useAiHubTokenVersion(): number {
  return useSyncExternalStore(subscribeAiHubToken, () => version, () => version);
}

export const getAiHubTokenLoadState = (): LoadState => loadState;
