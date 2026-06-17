/**
 * Logs — tail the gateway log from the phone, with level filtering and
 * auto-colorized lines. The ops view that replaces SSHing in to read logs.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import * as Haptics from 'expo-haptics';

import { Text } from '@/components/ui';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useTheme } from '@/theme/ThemeProvider';
import { useHermes } from '@/providers/HermesProvider';

const LEVELS = ['ALL', 'INFO', 'WARNING', 'ERROR'] as const;

export default function LogsScreen() {
  const { colors, space, fonts, radius } = useTheme();
  const insets = useSafeAreaInsets();
  const { client } = useHermes();
  const [lines, setLines] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [level, setLevel] = useState<(typeof LEVELS)[number]>('ALL');
  const [auto, setAuto] = useState(false);
  const scrollRef = useRef<ScrollView>(null);

  const load = useCallback(async () => {
    if (!client) return;
    try {
      setLines(await client.getLogs({ lines: 300, level }));
    } catch {
      setLines([]);
    } finally {
      setLoading(false);
    }
  }, [client, level]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  useEffect(() => {
    if (!auto) return;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [auto, load]);

  const colorFor = (l: string) => {
    if (/\b(ERROR|CRITICAL|Traceback|Exception)\b/i.test(l)) return colors.danger;
    if (/\bWARN(ING)?\b/i.test(l)) return colors.warning;
    if (/\bINFO\b/.test(l)) return colors.textSecondary;
    return colors.textTertiary;
  };

  return (
    <View style={{ flex: 1 }}>
      <ScreenHeader
        title="Logs"
        right={
          <Pressable
            onPress={() => { Haptics.selectionAsync().catch(() => {}); setAuto((a) => !a); }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 6, marginRight: 6, borderRadius: 999, backgroundColor: auto ? colors.primarySoft : colors.surfaceAlt }}>
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: auto ? colors.success : colors.textTertiary }} />
            <Text variant="caption" weight="medium" color={auto ? colors.primary : colors.textTertiary}>Live</Text>
          </Pressable>
        }
      />
      <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: space.lg, paddingBottom: 8 }}>
        {LEVELS.map((lv) => (
          <Pressable
            key={lv}
            onPress={() => setLevel(lv)}
            style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: level === lv ? colors.primary : colors.surfaceAlt }}>
            <Text variant="caption" weight="medium" color={level === lv ? colors.primaryFg : colors.textSecondary}>{lv}</Text>
          </Pressable>
        ))}
      </View>

      {loading ? (
        <ActivityIndicator color={colors.primary} style={{ marginTop: 40 }} />
      ) : (
        <ScrollView
          ref={scrollRef}
          style={{ flex: 1, backgroundColor: colors.surfaceSunken, marginHorizontal: space.lg, marginBottom: insets.bottom + 12, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}
          contentContainerStyle={{ padding: 12 }}
          onContentSizeChange={() => auto && scrollRef.current?.scrollToEnd({ animated: true })}>
          {lines.length === 0 ? (
            <Text variant="sub" dim>No log lines.</Text>
          ) : (
            lines.map((l, i) => (
              <Text key={i} variant="mono" style={{ fontFamily: fonts.mono, fontSize: 11.5, lineHeight: 16, color: colorFor(l) }}>
                {l}
              </Text>
            ))
          )}
        </ScrollView>
      )}
    </View>
  );
}
