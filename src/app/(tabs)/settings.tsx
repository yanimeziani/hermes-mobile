/**
 * Settings — manage your Hermes connection, see agent status, and read about
 * Hermes.
 */

import React, { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';

import { Text, Surface, Divider, Button } from '@/components/ui';
import { Logo } from '@/components/Logo';
import { useTheme } from '@/theme/ThemeProvider';
import { hostFrom, useConnection } from '@/api/connection';
import { useHermes } from '@/providers/HermesProvider';
import type { ProbeResult } from '@/api/client';
import { AI_PROVIDERS, providerSpec, redactKey, validateProviderKey, type AiProviderId } from '@/lib/aiProvider';
import { loadAiProviderChoice, saveAiProviderChoice } from '@/lib/aiProviderStorage';

export default function SettingsScreen() {
  const { colors, radius, space, type, uiScale, uiScaleOptions, setUiScale, appearance, appearanceOptions, setAppearance } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { connection, connections, switchTo, remove } = useConnection();
  const { client, gatewayState } = useHermes();
  const [probe, setProbe] = useState<ProbeResult | null>(null);
  const [aiProvider, setAiProvider] = useState<AiProviderId>('gateway');
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [keyDraft, setKeyDraft] = useState('');
  const [providerNote, setProviderNote] = useState<string | null>(null);

  useEffect(() => {
    client?.probe().then(setProbe).catch(() => {});
  }, [client]);

  useEffect(() => {
    loadAiProviderChoice()
      .then((choice) => {
        setAiProvider(choice.provider);
        setSavedKey(choice.apiKey ?? null);
      })
      .catch(() => {});
  }, []);

  const pickProvider = async (id: AiProviderId) => {
    Haptics.selectionAsync().catch(() => {});
    setAiProvider(id);
    setProviderNote(null);
    setKeyDraft('');
    if (!providerSpec(id).needsKey) {
      setSavedKey(null);
      await saveAiProviderChoice({ provider: 'gateway' });
      setProviderNote('Hermes is your provider — included in your plan.');
    }
  };

  const saveProviderKey = async () => {
    const check = validateProviderKey(aiProvider, keyDraft);
    if (!check.ok) {
      setProviderNote(check.reason);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      return;
    }
    const key = keyDraft.trim();
    await saveAiProviderChoice({ provider: aiProvider, apiKey: key });
    setSavedKey(key);
    setKeyDraft('');
    setProviderNote(
      `${providerSpec(aiProvider).label} key ${redactKey(key)} saved securely on this device. ` +
        'Your cloud agent picks it up at its next update; usage is billed to your own account, not your Hermes tasks.',
    );
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  };

  return (
    <ScrollView contentContainerStyle={{ paddingTop: insets.top + 8, paddingHorizontal: space.lg, paddingBottom: insets.bottom + 100, width: '100%', maxWidth: 920, alignSelf: 'center' }}>
      <Text variant="title" style={{ fontSize: 28, marginBottom: 4 }}>
        Settings
      </Text>

      {/* Gateway status */}
      <SectionLabel>AGENT</SectionLabel>
      <Surface style={{ padding: 16, gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View
            style={{
              width: 10,
              height: 10,
              borderRadius: 5,
              backgroundColor: gatewayState === 'open' ? colors.success : gatewayState === 'connecting' ? colors.warning : colors.danger,
            }}
          />
          <Text variant="callout" weight="semibold">
            {gatewayState === 'open' ? 'Connected' : gatewayState === 'connecting' ? 'Connecting…' : 'Offline'}
          </Text>
          <View style={{ flex: 1 }} />
          {probe?.version ? (
            <Text variant="caption" dim>
              Agent {probe.version}
            </Text>
          ) : null}
        </View>
        <Divider />
        <Row label="Host" value={connection ? hostFrom(connection.baseUrl) : '—'} />
        <Row label="Active sessions" value={probe?.activeSessions != null ? String(probe.activeSessions) : '—'} />
        <Row label="Auth" value={connection?.authMode === 'session-token' ? 'Session token' : 'Bearer'} />
      </Surface>

      {/* AI provider — Hermes by default, bring your own OpenAI/MiniMax */}
      <SectionLabel>AI PROVIDER</SectionLabel>
      <Surface style={{ padding: 16, gap: 14 }}>
        <View>
          <Text variant="callout" weight="semibold">
            Who powers your agent
          </Text>
          <Text variant="caption" dim>
            Hermes is included in your plan. Or bring your own OpenAI or MiniMax
            account — billed to you by them, never counted against your tasks.
          </Text>
        </View>
        <View
          style={{
            flexDirection: 'row',
            padding: 4,
            borderRadius: radius.lg,
            backgroundColor: colors.surfaceSunken,
            gap: 4,
          }}>
          {AI_PROVIDERS.map((option) => {
            const active = option.id === aiProvider;
            return (
              <Pressable
                key={option.id}
                onPress={() => pickProvider(option.id)}
                style={{
                  flex: 1,
                  minHeight: 58,
                  borderRadius: radius.md,
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingHorizontal: 6,
                  backgroundColor: active ? colors.surface : 'transparent',
                  borderWidth: active ? StyleSheet.hairlineWidth : 0,
                  borderColor: colors.border,
                }}>
                <Text
                  variant="caption"
                  weight="semibold"
                  color={active ? colors.primary : colors.textSecondary}
                  style={{ fontSize: Math.max(11, type.caption) }}>
                  {option.label}
                </Text>
                <Text variant="caption" color={colors.textTertiary} numberOfLines={1}>
                  {option.id === 'gateway' ? 'Default' : 'Your account'}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {providerSpec(aiProvider).needsKey ? (
          <View style={{ gap: 10 }}>
            <Text variant="caption" dim>
              {providerSpec(aiProvider).description} Subscription sign-in is coming;
              paste an API key for now.
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <TextInput
                value={keyDraft}
                onChangeText={setKeyDraft}
                placeholder={savedKey ? `Saved: ${redactKey(savedKey)} — paste to replace` : providerSpec(aiProvider).keyPlaceholder}
                placeholderTextColor={colors.textTertiary}
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry
                style={{
                  flex: 1,
                  minHeight: 44,
                  paddingHorizontal: 12,
                  borderRadius: radius.md,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: colors.border,
                  backgroundColor: colors.surfaceSunken,
                  color: colors.text,
                }}
              />
              <Button title="Save" kind="tonal" size="sm" onPress={saveProviderKey} />
            </View>
          </View>
        ) : null}
        {providerNote ? (
          <>
            <Divider />
            <Text variant="caption" color={colors.textSecondary}>
              {providerNote}
            </Text>
          </>
        ) : null}
      </Surface>

      {/* Interface */}
      <SectionLabel>INTERFACE</SectionLabel>
      <Surface style={{ padding: 16, gap: 14 }}>
        <View>
          <Text variant="callout" weight="semibold">
            Finish
          </Text>
          <Text variant="caption" dim>
            The metal Hermes wears. Dark gunmetal is the house finish.
          </Text>
        </View>
        <View
          style={{
            flexDirection: 'row',
            padding: 4,
            borderRadius: radius.lg,
            backgroundColor: colors.surfaceSunken,
            gap: 4,
          }}>
          {appearanceOptions.map((option) => {
            const active = option.value === appearance;
            return (
              <Pressable
                key={option.value}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  setAppearance(option.value);
                }}
                style={{
                  flex: 1,
                  minHeight: 58,
                  borderRadius: radius.md,
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingHorizontal: 6,
                  backgroundColor: active ? colors.surface : 'transparent',
                  borderWidth: active ? StyleSheet.hairlineWidth : 0,
                  borderColor: colors.border,
                }}>
                <Text
                  variant="caption"
                  weight="semibold"
                  color={active ? colors.primary : colors.textSecondary}
                  style={{ fontSize: Math.max(11, type.caption) }}>
                  {option.label}
                </Text>
                <Text variant="caption" color={colors.textTertiary} numberOfLines={1}>
                  {option.description}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View>
          <Text variant="callout" weight="semibold">
            UI zoom
          </Text>
          <Text variant="caption" dim>
            Tune density for scanning sessions, tools and approvals.
          </Text>
        </View>
        <View
          style={{
            flexDirection: 'row',
            padding: 4,
            borderRadius: radius.lg,
            backgroundColor: colors.surfaceSunken,
            gap: 4,
          }}>
          {uiScaleOptions.map((option) => {
            const active = option.value === uiScale;
            return (
              <Pressable
                key={option.value}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  setUiScale(option.value);
                }}
                style={{
                  flex: 1,
                  minHeight: 58,
                  borderRadius: radius.md,
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingHorizontal: 6,
                  backgroundColor: active ? colors.surface : 'transparent',
                  borderWidth: active ? StyleSheet.hairlineWidth : 0,
                  borderColor: colors.border,
                  shadowColor: '#000',
                  shadowOpacity: active ? 0.08 : 0,
                  shadowRadius: 10,
                  shadowOffset: { width: 0, height: 4 },
                }}>
                <Text
                  variant="caption"
                  weight="semibold"
                  color={active ? colors.primary : colors.textSecondary}
                  style={{ fontSize: Math.max(11, type.caption) }}>
                  {option.label}
                </Text>
                <Text variant="caption" color={colors.textTertiary} numberOfLines={1}>
                  {option.description}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </Surface>

      {/* Connections */}
      <SectionLabel>CONNECTIONS</SectionLabel>
      <Surface style={{ overflow: 'hidden' }}>
        {connections.map((c, i) => {
          const active = c.id === connection?.id;
          return (
            <Pressable
              key={c.id}
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                switchTo(c.id);
              }}
              onLongPress={() =>
                Alert.alert(c.label, hostFrom(c.baseUrl), [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Edit',
                    onPress: () =>
                      router.push({
                        pathname: '/connect',
                        params: { editId: c.id, url: c.baseUrl, token: c.token, label: c.label },
                      }),
                  },
                  {
                    text: 'Remove',
                    style: 'destructive',
                    onPress: () => remove(c.id),
                  },
                ])
              }
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                padding: 14,
                borderTopWidth: i === 0 ? 0 : StyleSheet.hairlineWidth,
                borderTopColor: colors.border,
              }}>
              <SymbolView name={active ? 'checkmark.circle.fill' : 'circle'} size={20} tintColor={active ? colors.primary : colors.textTertiary} />
              <View style={{ flex: 1 }}>
                <Text variant="callout" weight={active ? 'semibold' : 'regular'}>
                  {c.label}
                </Text>
                <Text variant="caption" dim>
                  {hostFrom(c.baseUrl)}
                </Text>
              </View>
            </Pressable>
          );
        })}
        <Pressable
          onPress={() => router.push('/connect')}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            padding: 14,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: colors.border,
          }}>
          <SymbolView name="plus.circle" size={20} tintColor={colors.primary} />
          <Text variant="callout" color={colors.primary} weight="medium">
            Add a connection
          </Text>
        </Pressable>
      </Surface>

      {/* Manage */}
      <SectionLabel>MANAGE</SectionLabel>
      <Surface style={{ overflow: 'hidden' }}>
        {[
          { href: '/connectors', icon: 'powerplug.fill', label: 'Connectors', sub: 'MCPs, provider auth, one-click installs' },
          { href: '/channels', icon: 'bubble.left.and.bubble.right.fill', label: 'Channels', sub: 'Telegram, Discord, Slack…' },
          { href: '/system', icon: 'cpu', label: 'System', sub: 'Health, host stats, agent control' },
          { href: '/logs', icon: 'doc.text', label: 'Logs', sub: 'Tail the agent log' },
          { href: '/analytics', icon: 'chart.bar.fill', label: 'Analytics', sub: 'Usage, cost, sessions' },
        ].map((row, i) => (
          <Pressable
            key={row.href}
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              router.push(row.href as any);
            }}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              padding: 14,
              borderTopWidth: i === 0 ? 0 : StyleSheet.hairlineWidth,
              borderTopColor: colors.border,
            }}>
            <SymbolView name={row.icon as any} size={19} tintColor={colors.primary} fallback={<Text>•</Text>} />
            <View style={{ flex: 1 }}>
              <Text variant="callout" weight="medium">{row.label}</Text>
              <Text variant="caption" dim>{row.sub}</Text>
            </View>
            <SymbolView name="chevron.right" size={13} tintColor={colors.textTertiary} />
          </Pressable>
        ))}
      </Surface>

      {/* About */}
      <SectionLabel>ABOUT</SectionLabel>
      <Surface style={{ padding: 18, alignItems: 'center', gap: 8 }}>
        <Logo size={40} />
        <Text variant="title" style={{ fontSize: 24 }}>
          Hermes
        </Text>
        <Text variant="sub" dim style={{ textAlign: 'center' }}>
          Hermes control deck. Carry your agent with you — sessions,
          tools, approvals, artifacts and schedules, wherever you are.
        </Text>
        <Text variant="caption" color={colors.textTertiary} style={{ marginTop: 6 }}>
          v1.0.0 · Hermes
        </Text>
      </Surface>
    </ScrollView>
  );
}

function SectionLabel({ children }: { children: string }) {
  const { colors, space } = useTheme();
  return (
    <Text variant="caption" weight="medium" color={colors.textTertiary} style={{ letterSpacing: 0.8, marginTop: space.xl, marginBottom: 8 }}>
      {children}
    </Text>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <Text variant="sub" dim>
        {label}
      </Text>
      <Text variant="sub" weight="medium">
        {value}
      </Text>
    </View>
  );
}
