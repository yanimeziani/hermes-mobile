/**
 * Connectors — manage everything the agent plugs into, from the phone:
 * provider auth (OAuth device-code flows run fully in-app), MCP servers
 * (toggle / test / remove), and the one-click catalog. The goal: zero
 * VPS shell sessions to wire a connector.
 */

import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, Switch, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import * as WebBrowser from 'expo-web-browser';
import * as Haptics from 'expo-haptics';

import { Text, Button, Surface } from '@/components/ui';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useTheme } from '@/theme/ThemeProvider';
import { useHermes } from '@/providers/HermesProvider';
import {
  authState,
  mcpStatus,
  missingEnv,
  type CatalogEntryInfo,
  type McpServerInfo,
  type OauthProviderInfo,
} from '@/lib/connectors';

export default function ConnectorsScreen() {
  const { colors, space } = useTheme();
  const insets = useSafeAreaInsets();
  const { client } = useHermes();

  const [providers, setProviders] = useState<OauthProviderInfo[]>([]);
  const [servers, setServers] = useState<McpServerInfo[]>([]);
  const [catalog, setCatalog] = useState<CatalogEntryInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [authFlow, setAuthFlow] = useState<{ id: string; userCode?: string; uri?: string } | null>(null);
  const pollStop = useRef(false);

  const load = useCallback(async () => {
    if (!client) return;
    const [p, s, c] = await Promise.all([
      client.listOauthProviders().catch(() => []),
      client.listMcpServers().catch(() => []),
      client.getMcpCatalog().catch(() => []),
    ]);
    setProviders(p);
    setServers(s);
    setCatalog(c);
    setLoading(false);
    setRefreshing(false);
  }, [client]);

  useFocusEffect(
    useCallback(() => {
      pollStop.current = false;
      load();
      return () => {
        pollStop.current = true;
      };
    }, [load]),
  );

  // ---- provider auth (device-code, fully in-app) ----

  const connect = async (p: OauthProviderInfo) => {
    if (!client) return;
    Haptics.selectionAsync().catch(() => {});
    setBusy(`auth:${p.id}`);
    try {
      const start = await client.startOauth(p.id);
      setAuthFlow({ id: p.id, userCode: start.userCode, uri: start.verificationUri });
      if (start.verificationUri) WebBrowser.openBrowserAsync(start.verificationUri).catch(() => {});
      // Poll until the gateway confirms (or the flow dies) — the phone never
      // touches the token itself; it lands in the gateway's credential store.
      for (let i = 0; i < 200 && !pollStop.current; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        const st = await client.pollOauth(p.id, start.sessionId).catch(() => ({ status: 'pending' as string, error: undefined as string | undefined }));
        if (/success|complete|done|authorized/i.test(st.status)) {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          break;
        }
        if (/error|expired|denied|failed/i.test(st.status)) {
          Alert.alert(p.name, st.error ?? `Sign-in ${st.status}.`);
          break;
        }
      }
    } catch (e: any) {
      Alert.alert(p.name, e?.message ?? 'Could not start the sign-in flow.');
    } finally {
      setAuthFlow(null);
      setBusy(null);
      load();
    }
  };

  const disconnect = (p: OauthProviderInfo) => {
    Alert.alert(p.name, 'Disconnect this provider?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Disconnect',
        style: 'destructive',
        onPress: async () => {
          await client
            ?.logoutOauth(p.id)
            .catch((e: any) => Alert.alert(p.name, e?.message ?? 'Couldn’t disconnect right now. Try again in a moment.'));
          load();
        },
      },
    ]);
  };

  // ---- MCP servers ----

  const toggle = async (s: McpServerInfo, enabled: boolean) => {
    Haptics.selectionAsync().catch(() => {});
    setServers((prev) => prev.map((x) => (x.name === s.name ? { ...x, enabled } : x)));
    try {
      await client?.setMcpEnabled(s.name, enabled);
    } catch (e: any) {
      setServers((prev) => prev.map((x) => (x.name === s.name ? { ...x, enabled: !enabled } : x)));
      Alert.alert(s.name, e?.message ?? 'Couldn’t change this connector. Check your agent is online, then try again.');
    }
  };

  const test = async (s: McpServerInfo) => {
    Haptics.selectionAsync().catch(() => {});
    setBusy(`test:${s.name}`);
    try {
      const r = await client!.testMcpServer(s.name);
      Alert.alert(
        s.name,
        r.ok ? `Connected — ${r.detail}` : `Couldn’t connect — ${r.detail}.\n\nCheck this connector’s credentials, then test again.`,
      );
    } catch (e: any) {
      Alert.alert(s.name, e?.message ?? 'Couldn’t reach this connector. Check your agent is online, then try again.');
    } finally {
      setBusy(null);
    }
  };

  const remove = (s: McpServerInfo) => {
    Alert.alert(s.name, 'Remove this MCP server from the agent?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          await client?.removeMcpServer(s.name).catch((e: any) => Alert.alert(s.name, e?.message ?? 'Failed.'));
          load();
        },
      },
    ]);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader title="Connectors" />
      {loading ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : (
        <ScrollView
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => (setRefreshing(true), load())} tintColor={colors.primary} />}
          contentContainerStyle={{
            padding: space.lg,
            paddingBottom: insets.bottom + 32,
            gap: space.lg,
            width: '100%',
            maxWidth: 720,
            alignSelf: 'center',
          }}>
          {/* device-code banner while a flow is live */}
          {authFlow ? (
            <Surface style={{ padding: 14, gap: 8 }}>
              <Text variant="caption" dim>
                FINISH SIGN-IN IN THE BROWSER
              </Text>
              {authFlow.userCode ? (
                <Text variant="title" weight="semibold" selectable style={{ letterSpacing: 3 }}>
                  {authFlow.userCode}
                </Text>
              ) : null}
              <Text variant="sub" dim>
                Enter this code if asked. I&apos;ll detect the login automatically.
              </Text>
            </Surface>
          ) : null}

          <Section title="PROVIDER AUTH">
            {providers.map((p) => {
              const a = authState(p);
              return (
                <Row key={p.id}>
                  <Dot on={a.state === 'connected'} warn={a.state === 'external'} />
                  <View style={{ flex: 1 }}>
                    <Text variant="callout" weight="medium">
                      {p.name}
                    </Text>
                    <Text variant="caption" dim numberOfLines={1}>
                      {a.label}
                    </Text>
                  </View>
                  {a.state === 'connected' ? (
                    <Button title="Disconnect" size="sm" kind="tonal" onPress={() => disconnect(p)} />
                  ) : a.state === 'external' ? null : (
                    <Button
                      title={busy === `auth:${p.id}` ? 'Waiting…' : 'Connect'}
                      size="sm"
                      kind="primary"
                      loading={busy === `auth:${p.id}`}
                      onPress={() => connect(p)}
                    />
                  )}
                </Row>
              );
            })}
          </Section>

          <Section title="MCP SERVERS">
            {servers.length === 0 ? (
              <Text variant="sub" dim style={{ padding: 8 }}>
                No MCP servers configured yet — install one from the catalog below.
              </Text>
            ) : null}
            {servers.map((s) => {
              const st = mcpStatus(s);
              return (
                <Row key={s.name}>
                  <Dot on={st.state === 'on'} />
                  <View style={{ flex: 1 }}>
                    <Text variant="callout" weight="medium">
                      {s.name}
                    </Text>
                    <Text variant="caption" dim numberOfLines={1}>
                      {st.detail}
                    </Text>
                  </View>
                  <Pressable onPress={() => test(s)} hitSlop={8} style={{ padding: 6 }}>
                    {busy === `test:${s.name}` ? (
                      <ActivityIndicator size="small" color={colors.primary} />
                    ) : (
                      <SymbolView name="bolt.fill" size={16} tintColor={colors.textTertiary} fallback={<Text dim>⚡</Text>} />
                    )}
                  </Pressable>
                  <Pressable onPress={() => remove(s)} hitSlop={8} style={{ padding: 6 }}>
                    <SymbolView name="trash" size={15} tintColor={colors.textTertiary} fallback={<Text dim>🗑</Text>} />
                  </Pressable>
                  <Switch value={!!s.enabled} onValueChange={(v) => toggle(s, v)} trackColor={{ true: colors.primary }} />
                </Row>
              );
            })}
          </Section>

          <Section title="CATALOG · ONE-CLICK INSTALL">
            {catalog
              .filter((c) => !c.installed)
              .map((c) => (
                <CatalogRow key={c.name} entry={c} onInstalled={load} busyKey={busy} setBusyKey={setBusy} />
              ))}
            {catalog.filter((c) => !c.installed).length === 0 ? (
              <Text variant="sub" dim style={{ padding: 8 }}>
                Everything in the catalog is installed.
              </Text>
            ) : null}
          </Section>
        </ScrollView>
      )}
    </View>
  );
}

function CatalogRow({
  entry,
  onInstalled,
  busyKey,
  setBusyKey,
}: {
  entry: CatalogEntryInfo;
  onInstalled: () => void;
  busyKey: string | null;
  setBusyKey: (k: string | null) => void;
}) {
  const { colors, radius, space } = useTheme();
  const { client } = useHermes();
  const [open, setOpen] = useState(false);
  const [env, setEnv] = useState<Record<string, string>>({});
  const needed = missingEnv(entry, env);
  const key = `install:${entry.name}`;

  const install = async () => {
    if (!client || needed.length > 0) return;
    Haptics.selectionAsync().catch(() => {});
    setBusyKey(key);
    try {
      await client.installMcpCatalogEntry(entry.name, env);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onInstalled();
    } catch (e: any) {
      Alert.alert(entry.name, e?.message ?? 'Install failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const wantsEnv = (entry.required_env ?? []).length > 0;

  return (
    <Surface style={{ padding: 12, gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Text variant="callout" weight="medium">
            {entry.name}
          </Text>
          {entry.description ? (
            <Text variant="caption" dim numberOfLines={2}>
              {entry.description}
            </Text>
          ) : null}
        </View>
        <Button
          title={busyKey === key ? 'Installing…' : wantsEnv && !open ? 'Set up' : 'Install'}
          size="sm"
          kind="primary"
          loading={busyKey === key}
          onPress={() => (wantsEnv && !open ? setOpen(true) : install())}
          disabled={open && needed.length > 0}
        />
      </View>
      {open
        ? (entry.required_env ?? []).map((v) => (
            <View key={v.name} style={{ gap: 4 }}>
              <Text variant="caption" dim>
                {v.prompt ?? v.name}
                {v.required === false ? ' (optional)' : ''}
              </Text>
              <TextInput
                value={env[v.name] ?? ''}
                onChangeText={(t) => setEnv((prev) => ({ ...prev, [v.name]: t }))}
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry={/key|token|secret|password/i.test(v.name)}
                placeholder={v.name}
                placeholderTextColor={colors.textTertiary}
                style={{
                  backgroundColor: colors.surfaceSunken,
                  borderRadius: radius.sm,
                  paddingHorizontal: space.md,
                  paddingVertical: 9,
                  color: colors.text,
                  fontSize: 14,
                }}
              />
            </View>
          ))
        : null}
    </Surface>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const { space } = useTheme();
  return (
    <View style={{ gap: space.sm }}>
      <Text variant="caption" dim style={{ letterSpacing: 1.6 }}>
        {title}
      </Text>
      {children}
    </View>
  );
}

function Row({ children }: { children: React.ReactNode }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingVertical: 11,
        paddingHorizontal: 4,
        borderBottomWidth: 0.5,
        borderBottomColor: colors.border,
      }}>
      {children}
    </View>
  );
}

function Dot({ on, warn }: { on: boolean; warn?: boolean }) {
  const { colors, material } = useTheme();
  return (
    <View
      style={{
        width: 9,
        height: 9,
        borderRadius: 5,
        backgroundColor: warn ? colors.warning : on ? material.ledOn : material.ledOff,
      }}
    />
  );
}
