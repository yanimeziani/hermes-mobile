/**
 * Analytics — token usage, cost, and session stats. Renders defensively: shows
 * whatever the gateway's /api/analytics/usage + /api/sessions/stats report.
 */

import React, { useCallback, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';

import { Text, Surface, Divider } from '@/components/ui';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useTheme } from '@/theme/ThemeProvider';
import { useHermes } from '@/providers/HermesProvider';

function fmtNum(n: any): string {
  const v = Number(n);
  if (!isFinite(v)) return String(n ?? '—');
  if (v >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (v >= 1e3) return (v / 1e3).toFixed(1) + 'k';
  return String(v);
}
const isNum = (v: any) => typeof v === 'number' || (typeof v === 'string' && v !== '' && isFinite(Number(v)));

export default function AnalyticsScreen() {
  const { colors, space } = useTheme();
  const insets = useSafeAreaInsets();
  const { client } = useHermes();
  const [usage, setUsage] = useState<any>(null);
  const [sessions, setSessions] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!client) return;
    const [u, s] = await Promise.allSettled([client.getUsage(), client.getSessionStats()]);
    if (u.status === 'fulfilled') setUsage(u.value);
    if (s.status === 'fulfilled') setSessions(s.value);
    setLoading(false);
    setRefreshing(false);
  }, [client]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const scalarRows = (obj: any) =>
    obj ? Object.entries(obj).filter(([, v]) => isNum(v)).slice(0, 12) : [];

  return (
    <View style={{ flex: 1 }}>
      <ScreenHeader title="Analytics" />
      {loading ? (
        <ActivityIndicator color={colors.primary} style={{ marginTop: 50 }} />
      ) : (
        <ScrollView
          contentContainerStyle={{ padding: space.lg, gap: 14, paddingBottom: insets.bottom + 30 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={colors.primary} />}>

          <Section title="USAGE" rows={scalarRows(usage)} colors={colors} fmt={fmtNum} empty="No usage data reported." />
          <Section title="SESSIONS" rows={scalarRows(sessions)} colors={colors} fmt={fmtNum} empty="No session stats reported." />

          {Array.isArray(usage?.by_model) && usage.by_model.length ? (
            <Surface style={{ padding: 16, gap: 8 }}>
              <Text variant="caption" weight="medium" color={colors.textTertiary} style={{ letterSpacing: 0.6 }}>BY MODEL</Text>
              {usage.by_model.slice(0, 10).map((m: any, i: number) => (
                <View key={i} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text variant="sub" numberOfLines={1} style={{ flex: 1 }}>{m.model ?? m.name ?? m.id}</Text>
                  <Text variant="sub" weight="medium" color={colors.primary}>{fmtNum(m.tokens ?? m.total ?? m.count)}</Text>
                </View>
              ))}
            </Surface>
          ) : null}
        </ScrollView>
      )}
    </View>
  );
}

function Section({ title, rows, colors, fmt, empty }: { title: string; rows: [string, any][]; colors: any; fmt: (n: any) => string; empty: string }) {
  return (
    <Surface style={{ padding: 16, gap: 8 }}>
      <Text variant="caption" weight="medium" color={colors.textTertiary} style={{ letterSpacing: 0.6 }}>{title}</Text>
      {rows.length === 0 ? (
        <Text variant="sub" dim>{empty}</Text>
      ) : (
        rows.map(([k, v], i) => (
          <View key={k}>
            {i > 0 ? <Divider /> : null}
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 5 }}>
              <Text variant="sub" dim>{k.replace(/_/g, ' ')}</Text>
              <Text variant="sub" weight="medium">{fmt(v)}</Text>
            </View>
          </View>
        ))
      )}
    </Surface>
  );
}
