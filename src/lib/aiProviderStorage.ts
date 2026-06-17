/**
 * Secure persistence for the AI provider choice (lib/aiProvider.ts).
 * Keys live in the device keychain via expo-secure-store, mirroring
 * api/connection.ts. Web falls back to localStorage (no keychain there).
 */

import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

import { parseChoice, serializeChoice, type AiProviderChoice } from './aiProvider';

const STORE_KEY = 'hermes.aiProvider.v1';

async function getRaw(): Promise<string | null> {
  if (Platform.OS === 'web') {
    try {
      return globalThis.localStorage?.getItem(STORE_KEY) ?? null;
    } catch {
      return null;
    }
  }
  return SecureStore.getItemAsync(STORE_KEY);
}

async function setRaw(value: string): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      globalThis.localStorage?.setItem(STORE_KEY, value);
    } catch {
      /* storage unavailable (private mode) — choice stays session-only */
    }
    return;
  }
  await SecureStore.setItemAsync(STORE_KEY, value);
}

export async function loadAiProviderChoice(): Promise<AiProviderChoice> {
  try {
    return parseChoice(await getRaw());
  } catch {
    return { provider: 'gateway' };
  }
}

export async function saveAiProviderChoice(choice: AiProviderChoice): Promise<void> {
  await setRaw(serializeChoice(choice));
}
