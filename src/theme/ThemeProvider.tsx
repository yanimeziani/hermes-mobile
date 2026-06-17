import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Platform, useColorScheme } from 'react-native';
import * as SecureStore from 'expo-secure-store';

import {
  material,
  materialLight,
  metalColors,
  metalLightColors,
  fonts,
  radius,
  space,
  type as typeScale,
  type ThemeColors,
  type Scheme,
} from './tokens';
import { createScaledThemeValues, normalizeUiScale, uiScaleOptions, type UiScale } from './scale';

/**
 * Finish control. Hermes is a dark instrument by identity — gunmetal is the
 * DEFAULT regardless of OS theme (a device doesn't change material with the
 * room). 'light' forces brushed aluminium; 'auto' follows the system.
 */
export type AppearanceMode = 'dark' | 'light' | 'auto';

export const appearanceOptions: { value: AppearanceMode; label: string; description: string }[] = [
  { value: 'dark', label: 'Dark', description: 'Gunmetal' },
  { value: 'light', label: 'Light', description: 'Aluminium' },
  { value: 'auto', label: 'Auto', description: 'Follow system' },
];

interface ThemeValue {
  scheme: Scheme;
  colors: ThemeColors;
  /** Skeuomorphic material tokens (bevels, metals, LED, engraving). */
  material: typeof material;
  fonts: typeof fonts;
  space: typeof space;
  radius: typeof radius;
  type: typeof typeScale;
  uiScale: UiScale;
  uiScaleOptions: typeof uiScaleOptions;
  setUiScale: (scale: UiScale) => void;
  appearance: AppearanceMode;
  appearanceOptions: typeof appearanceOptions;
  setAppearance: (mode: AppearanceMode) => void;
}

const ThemeContext = createContext<ThemeValue | null>(null);
const UI_SCALE_KEY = 'hermes.uiScale';
const APPEARANCE_KEY = 'hermes.appearance';

/**
 * Web scheme detection: react-native-web's useColorScheme doesn't track
 * prefers-color-scheme, so on web we read matchMedia directly (with a change
 * listener). Native keeps useColorScheme. Unknown → dark (the brand finish).
 */
function useSystemScheme(): Scheme {
  const native = useColorScheme();
  const [webScheme, setWebScheme] = useState<Scheme>(() => {
    if (Platform.OS !== 'web') return 'dark';
    try {
      return globalThis.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    try {
      const mq = globalThis.matchMedia?.('(prefers-color-scheme: light)');
      if (!mq) return;
      const onChange = (e: { matches: boolean }) => setWebScheme(e.matches ? 'light' : 'dark');
      mq.addEventListener?.('change', onChange as any);
      return () => mq.removeEventListener?.('change', onChange as any);
    } catch {
      /* default stands */
    }
  }, []);
  if (Platform.OS === 'web') return webScheme;
  return native === 'light' ? 'light' : 'dark';
}

function normalizeAppearance(v: string | null | undefined): AppearanceMode {
  return v === 'light' || v === 'auto' || v === 'dark' ? v : 'dark';
}

export function HermesThemeProvider({ children }: { children: React.ReactNode }) {
  const system = useSystemScheme();
  const [appearance, setAppearanceState] = useState<AppearanceMode>('dark');
  const [uiScale, setUiScaleState] = useState<UiScale>('standard');

  const scheme: Scheme = appearance === 'auto' ? system : appearance;

  // Keep the document canvas in the same metal as the app (web only) — kills
  // the light flash on load/overscroll and any gap the HTML shell paints.
  // Also injects the global web polish once: no browser focus rings on inputs
  // (the instrument has its own affordances) and scrollbars in the dark metal.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    try {
      const m = scheme === 'dark' ? material : materialLight;
      const bg = (scheme === 'dark' ? metalColors : metalLightColors).bg;
      const doc = (globalThis as any).document;
      if (doc?.body) doc.body.style.backgroundColor = bg;
      if (doc?.documentElement) doc.documentElement.style.backgroundColor = bg;
      let style = doc?.getElementById?.('hermes-web-polish');
      if (!style && doc) {
        style = doc.createElement('style');
        style.id = 'hermes-web-polish';
        doc.head.appendChild(style);
      }
      if (style) {
        style.textContent = `
          input, textarea, select { outline: none !important; }
          * { scrollbar-width: thin; scrollbar-color: ${m.steel} transparent; }
          ::-webkit-scrollbar { width: 9px; height: 9px; background: transparent; }
          ::-webkit-scrollbar-thumb { background: ${m.steel}; border-radius: 5px; }
          ::-webkit-scrollbar-thumb:hover { background: ${m.steelHi}; }
          ::-webkit-scrollbar-track { background: transparent; }
        `;
      }
    } catch {
      /* non-DOM web env */
    }
  }, [scheme]);

  useEffect(() => {
    readPref(UI_SCALE_KEY)
      .then((stored) => {
        if (stored) setUiScaleState(normalizeUiScale(stored));
      })
      .catch(() => {});
    readPref(APPEARANCE_KEY)
      .then((stored) => {
        if (stored) setAppearanceState(normalizeAppearance(stored));
      })
      .catch(() => {});
  }, []);

  const setUiScale = useCallback((next: UiScale) => {
    setUiScaleState(next);
    writePref(UI_SCALE_KEY, next).catch(() => {});
  }, []);

  const setAppearance = useCallback((next: AppearanceMode) => {
    setAppearanceState(next);
    writePref(APPEARANCE_KEY, next).catch(() => {});
  }, []);

  const scaled = useMemo(() => createScaledThemeValues(typeScale, space, uiScale), [uiScale]);
  const value = useMemo<ThemeValue>(
    () => ({
      scheme,
      // Same instrument, two finishes: gunmetal (default) or brushed aluminium.
      colors: scheme === 'dark' ? metalColors : metalLightColors,
      material: scheme === 'dark' ? material : materialLight,
      fonts,
      space: scaled.space,
      radius,
      type: scaled.type,
      uiScale,
      uiScaleOptions,
      setUiScale,
      appearance,
      appearanceOptions,
      setAppearance,
    }),
    [scheme, scaled, setUiScale, uiScale, appearance, setAppearance],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within <HermesThemeProvider>');
  return ctx;
}

async function readPref(key: string): Promise<string | null> {
  if (Platform.OS === 'web') return globalThis.localStorage?.getItem(key) ?? null;
  return SecureStore.getItemAsync(key);
}

async function writePref(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    globalThis.localStorage?.setItem(key, value);
    return;
  }
  await SecureStore.setItemAsync(key, value);
}
