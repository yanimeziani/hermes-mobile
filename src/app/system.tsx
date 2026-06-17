/**
 * System — agent health, host stats, update check, and lifecycle controls
 * (restart / start / stop). The desktop "System" tab, on your phone.
 */

import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';

import { Text, Surface, Button, Divider } from '@/components/ui';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useTheme } from '@/theme/ThemeProvider';
import { useHermes } from '@/providers/HermesProvider';

function fmtBytes(n?: number): string {
  if (!n) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(1)} ${u[i]}`;
}

export default function SystemScreen() {
  const { colors, space } = useTheme();
  const insets = useSafeAreaInsets();
  const { client, gatewayState } = useHermes();
  const [stats, setStats] = useState<any>(null);
  const [update, setUpdate] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!client) return;
    const [s, u] = await Promise.allSettled([client.getSystemStats(), client.checkUpdate()]);
    if (s.status === 'fulfilled') setStats(s.value);
    if (u.status === 'fulfilled') setUpdate(u.value);
    setLoading(false);
    setRefreshing(false);
  }, [client]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const action = (a: 'restart' | 'start' | 'stop') => {
    Alert.alert(`${a[0].toUpperCase()}${a.slice(1)} your agent?`, 'This affects all active sessions and connectors.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: a[0].toUpperCase() + a.slice(1),
        style: a === 'stop' ? 'destructive' : 'default',
        onPress: async () => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
          setBusy(a);
          try {
            await client?.gatewayAction(a);
            Alert.alert('Done', `Agent ${a} requested.`);
          } catch (e: any) {
            Alert.alert(
              'That didn’t go through',
              e?.message
                ? `${e.message}\n\nThe agent may still be restarting — wait a moment, then try again.`
                : 'The agent didn’t confirm the action. It may be restarting — wait a moment, then try again.',
            );
          } finally {
            setBusy(null);
            load();
          }
        },
      },
    ]);
  };

  const mem = stats?.memory;
  const disk = stats?.disk;

  return (
    <View style={{ flex: 1 }}>
      <ScreenHeader title="System" />
      {loading ? (
        <ActivityIndicator color={colors.primary} style={{ marginTop: 50 }} />
      ) : (
        <ScrollView
          contentContainerStyle={{ padding: space.lg, gap: 14, paddingBottom: insets.bottom + 30 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={colors.primary} />}>

          <Surface style={{ padding: 16, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: gatewayState === 'open' ? colors.success : colors.danger }} />
              <Text variant="callout" weight="semibold">{gatewayState === 'open' ? 'Agent connected' : 'Agent offline'}</Text>
              <View style={{ flex: 1 }} />
              <Text variant="caption" dim>Agent core {stats?.hermes_version ?? '—'}</Text>
            </View>
            <Divider />
            <Row label="Host" value={stats?.hostname ?? '—'} colors={colors} />
            <Row label="OS" value={stats?.platform ?? stats?.os ?? '—'} colors={colors} />
            <Row label="CPU cores" value={String(stats?.cpu_count ?? '—')} colors={colors} />
            {mem ? <Row label="Memory" value={`${fmtBytes(mem.used)} / ${fmtBytes(mem.total)} (${mem.percent}%)`} colors={colors} /> : null}
            {disk ? <Row label="Disk" value={`${fmtBytes(disk.used)} / ${fmtBytes(disk.total)} (${disk.percent}%)`} colors={colors} /> : null}
            <Row label="Python" value={stats?.python_version ?? '—'} colors={colors} />
          </Surface>

          {update ? (
            <Surface style={{ padding: 16, gap: 6 }}>
              <Text variant="caption" weight="medium" color={colors.textTertiary} style={{ letterSpacing: 0.6 }}>UPDATES</Text>
              <Row label="Current" value={update.current ?? stats?.hermes_version ?? '—'} colors={colors} />
              <Row label="Latest" value={update.latest ?? '—'} colors={colors} />
              <Text variant="sub" weight="medium" color={update.update_available ? colors.warning : colors.success}>
                {update.update_available ? 'Update available' : 'Up to date'}
              </Text>
            </Surface>
          ) : null}

          <Text variant="caption" weight="medium" color={colors.textTertiary} style={{ letterSpacing: 0.6, marginTop: 4 }}>AGENT CONTROL</Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button title="Restart" kind="tonal" loading={busy === 'restart'} onPress={() => action('restart')} style={{ flex: 1, justifyContent: 'center' }} icon={<SymbolView name="arrow.clockwise" size={15} tintColor={colors.primary} />} />
            <Button title="Stop" kind="danger" loading={busy === 'stop'} onPress={() => action('stop')} style={{ flex: 1, justifyContent: 'center' }} />
          </View>
        </ScrollView>
      )}
    </View>
  );
}

function Row({ label, value, colors }: { label: string; value: string; colors: any }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
      <Text variant="sub" dim>{label}</Text>
      <Text variant="sub" weight="medium" numberOfLines={1} style={{ maxWidth: '60%' }}>{value}</Text>
    </View>
  );
}
