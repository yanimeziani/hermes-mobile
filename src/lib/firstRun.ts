/**
 * First-run state: has the tutorial been seen, and which agent template the
 * user picked. Keychain on native, localStorage on web (no secrets here, but
 * one storage path keeps behavior identical to aiProviderStorage.ts).
 */

import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

import { isTemplateId, type TemplateId } from './agentTemplates';

const SEEN_KEY = 'hermes.onboarding.seen.v1';
const TEMPLATE_KEY = 'hermes.onboarding.template.v1';

async function getRaw(key: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    try {
      return globalThis.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }
  return SecureStore.getItemAsync(key);
}

async function setRaw(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      globalThis.localStorage?.setItem(key, value);
    } catch {
      /* private mode — flag stays session-only */
    }
    return;
  }
  await SecureStore.setItemAsync(key, value);
}

export async function hasSeenOnboarding(): Promise<boolean> {
  try {
    return (await getRaw(SEEN_KEY)) === '1';
  } catch {
    return false;
  }
}

export async function markOnboardingSeen(): Promise<void> {
  await setRaw(SEEN_KEY, '1');
}

export async function savePreferredTemplate(id: TemplateId): Promise<void> {
  await setRaw(TEMPLATE_KEY, id);
}

export async function loadPreferredTemplate(): Promise<TemplateId | null> {
  try {
    const raw = await getRaw(TEMPLATE_KEY);
    return isTemplateId(raw) ? raw : null;
  } catch {
    return null;
  }
}
