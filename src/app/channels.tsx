/**
 * Channels — the messaging connectors (Telegram, Discord, Slack, WhatsApp,
 * Signal). This is the "replace the Telegram connector" surface: see which
 * platforms are wired, their status, and test delivery — all from the phone.
 */

import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';

import { Text, Surface } from '@/components/ui';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useTheme } from '@/theme/ThemeProvider';
import { useHermes } from '@/providers/HermesProvider';
import { sourceMeta } from '@/lib/time';
import type { MessagingPlatform } from '@/api/types';

export default function ChannelsScreen() {
  const { colors, space, radius } = useTheme();
  const insets = useSafeAreaInsets();
  const { client } = useHermes();
  const [items, setItems] = useState<MessagingPlatform[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!client) return;
    try {
      setItems(await client.getMessagingPlatforms());
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [client]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const test = async (p: MessagingPlatform) => {
    Haptics.selectionAsync().catch(() => {});
    setTesting(p.id);
    try {
      const r = await client?.testMessagingPlatform(p.id);
      Alert.alert(
        p.name ?? p.platform ?? 'Platform',
        r?.ok
          ? 'Test delivery succeeded — this channel is wired up correctly.'
          : `Test message didn’t go through${r?.error ? `: ${r.error}` : ''}.\n\nDouble-check this channel’s credentials in your agent’s settings.`,
      );
    } catch (e: any) {
      Alert.alert(
        'Couldn’t reach this channel',
        e?.message
          ? `${e.message}\n\nCheck your agent is online, then try again.`
          : 'Your agent didn’t answer. Check it’s online, then try again.',
      );
    } finally {
      setTesting(null);
    }
  };

  return (
    <View style={{ flex: 1 }}>
      <ScreenHeader title="Channels" />
      {loading ? (
        <ActivityIndicator color={colors.primary} style={{ marginTop: 50 }} />
      ) : (
        <ScrollView
          contentContainerStyle={{ padding: space.lg, gap: 10, paddingBottom: insets.bottom + 30 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={colors.primary} />}>
          <Text variant="sub" dim style={{ marginBottom: 4 }}>
            Your agent reaches every channel from one place — and you run it all from here.
          </Text>
          {items.length === 0 ? (
            <View style={{ alignItems: 'center', paddingTop: 50, gap: 8 }}>
              <SymbolView name="bubble.left.and.bubble.right" size={36} tintColor={colors.textTertiary} />
              <Text variant="sub" dim style={{ textAlign: 'center' }}>
                No messaging channels connected to your agent yet.
              </Text>
            </View>
          ) : (
            items.map((p) => {
              const meta = sourceMeta(p.platform ?? p.id);
              const on = p.enabled !== false && (p.connected ?? p.configured ?? true);
              return (
                <Surface key={p.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}>
                  <View style={{ width: 36, height: 36, borderRadius: radius.md, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                    <SymbolView name={meta.icon as any} size={17} tintColor={colors.primary} fallback={<Text color={colors.primary}>•</Text>} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text variant="callout" weight="semibold">
                      {p.name ?? meta.label}
                    </Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
                      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: on ? colors.success : colors.textTertiary }} />
                      <Text variant="caption" dim>
                        {p.status ?? (on ? 'connected' : p.configured ? 'configured' : 'not configured')}
                        {p.username ? ` · ${p.username}` : ''}
                      </Text>
                    </View>
                  </View>
                  <Pressable
                    onPress={() => test(p)}
                    disabled={testing === p.id}
                    style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: radius.sm, backgroundColor: colors.surfaceAlt }}>
                    {testing === p.id ? (
                      <ActivityIndicator size="small" color={colors.primary} />
                    ) : (
                      <Text variant="caption" weight="semibold" color={colors.primary}>
                        Test
                      </Text>
                    )}
                  </Pressable>
                </Surface>
              );
            })
          )}
        </ScrollView>
      )}
    </View>
  );
}
