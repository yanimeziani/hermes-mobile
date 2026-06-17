/**
 * Sessions — the home. Every Hermes conversation across every surface (CLI,
 * Telegram, cron, mobile) in one searchable list. Tap to open; long-press to
 * fork / rename / delete. New session FAB starts a fresh agent thread.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';

import { Button, Groove, Text, Surface } from '@/components/ui';
import { AgentSwitchSheet } from '@/components/AgentSwitchSheet';
import { SessionListSkeleton } from '@/components/Skeleton';
import { ConnectionBanner } from '@/components/ConnectionBanner';
import { Logo } from '@/components/Logo';
import { useTheme } from '@/theme/ThemeProvider';
import { useHermes } from '@/providers/HermesProvider';
import { chatStore } from '@/hooks/chatStore';
import { useConnection } from '@/api/connection';
import { relativeTime, sourceMeta } from '@/lib/time';
import { hasSeenOnboarding } from '@/lib/firstRun';
import { groupSessionsForList, sessionListCounts, stripThinking, type SessionListItem, type SessionListScope } from '@/lib/sessionGroups';
import type { SessionInfo } from '@/api/types';

export default function SessionsScreen() {
  const { colors, space, fonts, type } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { client, gateway, gatewayState } = useHermes();
  const { connection, ready } = useConnection();

  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  const queryRef = useRef('');
  const [error, setError] = useState<string | null>(null);
  const [scope, setScope] = useState<Exclude<SessionListScope, 'all'>>('chats');
  const [switching, setSwitching] = useState(false);
  const counts = useMemo(() => sessionListCounts(sessions), [sessions]);
  const listItems = useMemo(() => groupSessionsForList(sessions, scope), [sessions, scope]);
  const awaitingEnrollment = ready && !connection;

  // First launch with nothing connected → offer the (skippable) tutorial once.
  useEffect(() => {
    if (!awaitingEnrollment) return;
    let cancelled = false;
    hasSeenOnboarding()
      .then((seen) => {
        if (!seen && !cancelled) router.push('/onboarding' as never);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [awaitingEnrollment, router]);

  const load = useCallback(
    async (q?: string) => {
      if (!client) {
        setLoading(false);
        setRefreshing(false);
        return;
      }
      try {
        setError(null);
        const list = q?.trim() ? await client.searchSessions(q) : await client.listSessions(50);
        setSessions(list);
      } catch (e: any) {
        // Plain language + a next step — raw fetch errors ("Network request
        // failed") tell a non-technical person nothing they can act on.
        setError(
          'Hermes didn’t answer. Check your connection and pull to retry.',
        );
        void e;
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [client],
  );

  // Reload on focus using whatever query is current. `query` is intentionally
  // omitted from deps — live typing is handled by onSearch; re-subscribing the
  // focus effect per keystroke would double-fire requests.
  useFocusEffect(
    useCallback(() => {
      load(queryRef.current);
    }, [load]),
  );

  const onSearch = (t: string) => {
    setQuery(t);
    queryRef.current = t;
    load(t);
  };

  const newSession = async (persona?: string) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    // The dashboard creates sessions over the WebSocket (no POST /api/sessions).
    // `persona` (e.g. 'dev') opens a Dev-mode session: agent-core gives it the
    // coding-agent identity + toolset (read/grep/edit/run, approval-gated).
    try {
      if (gateway && gatewayState === 'open') {
        const r = await gateway.createSession(false, persona);
        if (r?.session_id) {
          // Route by the PERSISTENT key (what session.list/REST use), not the
          // live sid — the sid dies with the gateway, and a chat routed by it
          // loses its history the moment you leave. The store keeps the live
          // binding so prompts still reach the in-memory session.
          const key = r.stored_session_id || r.session_id;
          chatStore.setLiveId(key, r.session_id);
          router.push(`/chat/${key}`);
          return;
        }
      }
    } catch {
      /* fall through */
    }
    // Socket not ready: ask REST for a real, server-persisted session id rather
    // than inventing one — a made-up id the gateway never adopts is exactly what
    // makes a chat's history un-fetchable (getMessages returns empty forever).
    try {
      const s = await client?.createSession();
      if (s?.id) {
        router.push(`/chat/${s.id}`);
        return;
      }
    } catch {
      /* fall through */
    }
    // Last resort (offline): a client-side id the gateway adopts on first prompt.
    const id = 'mob_' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
    router.push(`/chat/${id}`);
  };

  const onLongPress = (s: SessionInfo) => {
    Haptics.selectionAsync().catch(() => {});
    Alert.alert(s.title || 'Session', undefined, [
      {
        text: 'Fork',
        onPress: async () => {
          const f = await client?.forkSession(s.id);
          if (f) router.push(`/chat/${f.id}`);
        },
      },
      {
        text: 'Rename',
        onPress: () =>
          Alert.prompt?.('Rename session', undefined, async (title) => {
            if (title && client) {
              await client.renameSession(s.id, title);
              load(query);
            }
          }, undefined, s.title ?? ''),
      },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          await client?.deleteSession(s.id);
          setSessions((prev) => prev.filter((x) => x.id !== s.id));
        },
      },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  return (
    <View style={{ flex: 1, width: '100%', maxWidth: 920, alignSelf: 'center' }}>
      <View style={{ paddingTop: insets.top + 8, paddingHorizontal: space.lg, paddingBottom: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Logo size={28} />
          <Text variant="title" style={{ fontSize: type.title + 2 }}>
            Sessions
          </Text>
          <View style={{ flex: 1 }} />
          {/* Tap the link readout to switch agents — the fast lane. */}
          <Pressable
            onPress={() => {
              if (awaitingEnrollment) {
                router.push('/connect');
                return;
              }
              Haptics.selectionAsync().catch(() => {});
              setSwitching(true);
            }}
            hitSlop={8}
            style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1, flexDirection: 'row', alignItems: 'center', gap: 5 })}>
            <ConnDot state={awaitingEnrollment ? 'enroll' : gatewayState} colors={colors} label={connection?.label} />
            <SymbolView
              name={awaitingEnrollment ? 'person.badge.key' : 'chevron.up.chevron.down'}
              size={awaitingEnrollment ? 13 : 11}
              tintColor={colors.textTertiary}
              fallback={<Text dim>{awaitingEnrollment ? 'KEY' : '⇅'}</Text>}
            />
          </Pressable>
        </View>

        {!awaitingEnrollment ? (
          <>
            <Surface inset bordered style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, marginTop: 14 }}>
              <SymbolView name="magnifyingglass" size={16} tintColor={colors.textTertiary} />
              <TextInput
                value={query}
                onChangeText={onSearch}
                placeholder="Search every conversation…"
                placeholderTextColor={colors.textTertiary}
                autoCapitalize="none"
                style={{ flex: 1, paddingVertical: 11, fontFamily: fonts.sans, fontSize: 15, color: colors.text }}
              />
              {query ? (
                <Pressable onPress={() => onSearch('')}>
                  <SymbolView name="xmark.circle.fill" size={16} tintColor={colors.textTertiary} />
                </Pressable>
              ) : null}
            </Surface>

            <SessionScopeTabs
              active={scope}
              counts={counts}
              onChange={(next) => {
                Haptics.selectionAsync().catch(() => {});
                setScope(next);
              }}
            />
          </>
        ) : null}
      </View>

      <ConnectionBanner />

      {awaitingEnrollment ? (
        <FirstRunEnrollmentState
          bottomInset={insets.bottom}
          onConnect={() => router.push('/connect')}
        />
      ) : loading ? (
        <SessionListSkeleton />
      ) : error ? (
        <ErrorState message={error} onRetry={() => load(query)} />
      ) : Platform.OS === 'web' ? (
        // FlashList's web renderer composites text at reduced alpha (titles
        // painted washed-out despite computed full color). The list is ≤50
        // rows; a plain ScrollView is correct and virtualization buys nothing.
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: insets.bottom + 118 }}>
          {listItems.length === 0 ? (
            <EmptyState scope={scope} onNew={() => newSession()} />
          ) : (
            listItems.map((item) => (
              <SessionListRow
                key={item.key}
                item={item}
                onPress={(session) => router.push(`/chat/${session.id}`)}
                onLongPress={onLongPress}
              />
            ))
          )}
        </ScrollView>
      ) : (
        <FlashList
          data={listItems}
          keyExtractor={(item) => item.key}
          contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: insets.bottom + 118 }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                load(query);
              }}
              tintColor={colors.primary}
            />
          }
          ListEmptyComponent={<EmptyState scope={scope} onNew={() => newSession()} />}
          renderItem={({ item }) => (
            <SessionListRow
              item={item}
              onPress={(session) => router.push(`/chat/${session.id}`)}
              onLongPress={onLongPress}
            />
          )}
        />
      )}

      {!awaitingEnrollment ? (
        <Pressable
          onPress={() => newSession()}
          onLongPress={() => newSession('dev')}
          accessibilityHint="Tap for a new chat. Hold for Dev mode (coding agent)."
          style={{
            position: 'absolute',
            right: space.xl,
            bottom: insets.bottom + 96,
            width: 58,
            height: 58,
            borderRadius: 29,
            backgroundColor: colors.primary,
            alignItems: 'center',
            justifyContent: 'center',
            shadowColor: colors.primary,
            shadowOpacity: 0.4,
            shadowRadius: 16,
            shadowOffset: { width: 0, height: 6 },
            elevation: 6,
          }}>
          <SymbolView name="plus" size={26} tintColor={colors.primaryFg} fallback={<Text color="#fff">+</Text>} />
        </Pressable>
      ) : null}

      <AgentSwitchSheet visible={switching} onClose={() => setSwitching(false)} />
    </View>
  );
}

function SessionScopeTabs({
  active,
  counts,
  onChange,
}: {
  active: Exclude<SessionListScope, 'all'>;
  counts: { chats: number; scheduled: number };
  onChange: (scope: Exclude<SessionListScope, 'all'>) => void;
}) {
  const { colors, radius, space } = useTheme();
  const tabs: { key: Exclude<SessionListScope, 'all'>; label: string; icon: string; count: number }[] = [
    { key: 'chats', label: 'Chats', icon: 'bubble.left.and.bubble.right', count: counts.chats },
    { key: 'scheduled', label: 'Scheduled', icon: 'calendar.badge.clock', count: counts.scheduled },
  ];

  return (
    <View
      style={{
        flexDirection: 'row',
        gap: 6,
        marginTop: 10,
        padding: 4,
        borderRadius: radius.lg,
        backgroundColor: colors.surfaceSunken,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
      }}>
      {tabs.map((tab) => {
        const selected = active === tab.key;
        return (
          <Pressable
            key={tab.key}
            onPress={() => onChange(tab.key)}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            style={{
              flex: 1,
              minHeight: 38,
              borderRadius: radius.md,
              paddingHorizontal: space.sm,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 7,
              backgroundColor: selected ? colors.bgElevated : 'transparent',
              borderWidth: selected ? StyleSheet.hairlineWidth : 0,
              borderColor: colors.border,
            }}>
            <SymbolView
              name={tab.icon as any}
              size={14}
              tintColor={selected ? colors.primary : colors.textTertiary}
              fallback={<Text color={selected ? colors.primary : colors.textTertiary}>•</Text>}
            />
            <Text variant="caption" weight="semibold" color={selected ? colors.text : colors.textSecondary}>
              {tab.label}
            </Text>
            <View
              style={{
                minWidth: 22,
                height: 20,
                paddingHorizontal: 7,
                borderRadius: radius.pill,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: selected ? colors.primarySoft : colors.surfaceAlt,
              }}>
              <Text variant="caption" weight="semibold" color={selected ? colors.primary : colors.textTertiary}>
                {tab.count}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

function SessionListRow({
  item,
  onPress,
  onLongPress,
}: {
  item: SessionListItem;
  onPress: (session: SessionInfo) => void;
  onLongPress: (session: SessionInfo) => void;
}) {
  if (item.kind === 'section') return <SectionHeader title={item.title} count={item.count} />;
  return (
    <SessionRow
      session={item.session}
      onPress={() => onPress(item.session)}
      onLongPress={() => onLongPress(item.session)}
    />
  );
}

function SectionHeader({ title, count }: { title: string; count: number }) {
  const { colors, space, radius } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingTop: space.lg,
        paddingBottom: 8,
      }}>
      <Text variant="caption" weight="semibold" color={colors.textSecondary} style={{ letterSpacing: 0.8 }}>
        {title.toUpperCase()}
      </Text>
      <View
        style={{
          minWidth: 22,
          paddingHorizontal: 7,
          height: 20,
          borderRadius: radius.pill,
          backgroundColor: colors.primarySoft,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        <Text variant="caption" weight="semibold" color={colors.primary}>
          {count}
        </Text>
      </View>
      <View style={{ flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.border }} />
    </View>
  );
}

function SessionRow({ session, onPress, onLongPress }: { session: SessionInfo; onPress: () => void; onLongPress: () => void }) {
  const { colors, radius } = useTheme();
  const meta = sourceMeta(session.source);
  const forked = !!session.parent_session_id;
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        gap: 12,
        paddingVertical: 14,
        opacity: pressed ? 0.6 : 1,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: colors.border,
      })}>
      <View
        style={{
          width: 38,
          height: 38,
          borderRadius: radius.md,
          backgroundColor: colors.primarySoft,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        <SymbolView name={meta.icon as any} size={17} tintColor={colors.primary} fallback={<Text color={colors.primary}>•</Text>} />
      </View>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text variant="callout" weight="semibold" numberOfLines={1} style={{ flex: 1 }}>
            {stripThinking(session.title) || stripThinking(session.preview).slice(0, 40) || 'Untitled session'}
          </Text>
          {session.is_active ? <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: colors.success }} /> : null}
          <Text variant="caption" color={colors.textTertiary}>
            {relativeTime(session.last_active ?? session.started_at)}
          </Text>
        </View>
        <Text variant="sub" dim numberOfLines={1} style={{ marginTop: 2 }}>
          {stripThinking(session.preview) || `${session.message_count} messages`}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 5 }}>
          <Text variant="caption" color={colors.textTertiary}>
            {meta.label}
          </Text>
          {forked ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
              <SymbolView name="arrow.triangle.branch" size={10} tintColor={colors.accent} />
              <Text variant="caption" color={colors.textTertiary}>
                forked
              </Text>
            </View>
          ) : null}
          {session.tool_call_count > 0 ? (
            <Text variant="caption" color={colors.textTertiary}>
              {session.tool_call_count} tools
            </Text>
          ) : null}
          {session.model ? (
            <Text variant="caption" color={colors.textTertiary} numberOfLines={1} style={{ flex: 1 }}>
              {session.model.split('/').pop()}
            </Text>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

function FirstRunEnrollmentState({
  bottomInset,
  onConnect,
}: {
  bottomInset: number;
  onConnect: () => void;
}) {
  const { colors, radius, space, material } = useTheme();
  return (
    <ScrollView
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{
        flexGrow: 1,
        paddingHorizontal: space.lg,
        paddingTop: 28,
        paddingBottom: bottomInset + 118,
        justifyContent: 'center',
      }}>
      <Surface elevated radiusKey="xl" style={{ padding: space.xl, gap: space.lg }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 14 }}>
          <View
            style={{
              width: 54,
              height: 54,
              borderRadius: radius.lg,
              backgroundColor: colors.warningSoft,
              alignItems: 'center',
              justifyContent: 'center',
              borderTopWidth: 1,
              borderTopColor: material.bevelTop,
              borderBottomWidth: 1,
              borderBottomColor: material.groove,
            }}>
            <SymbolView name="person.badge.key" size={25} tintColor={colors.warning} fallback={<Text color={colors.warning}>KEY</Text>} />
          </View>
          <StatusLED color={colors.warning} label="WAITING" />
        </View>

        <View style={{ gap: 7 }}>
          <Text variant="caption" weight="semibold" color={colors.warning} style={{ letterSpacing: 1.1 }}>
            NO AGENT CONNECTED
          </Text>
          <Text variant="title" style={{ fontSize: 28 }}>
            Connect your agent
          </Text>
          <Text variant="callout" dim>
            Point this phone at your self-hosted Hermes agent — paste its URL and access token to connect. New chats,
            schedules, and approvals appear here once the first agent is connected.
          </Text>
        </View>

        <Groove />

        <View style={{ gap: 10 }}>
          <Button
            title="Connect an agent"
            fullWidth
            onPress={onConnect}
            icon={<SymbolView name="network" size={17} tintColor={colors.primaryFg} fallback={<Text color={colors.primaryFg}>NET</Text>} />}
          />
        </View>
      </Surface>
    </ScrollView>
  );
}

function StatusLED({ color, label }: { color: string; label: string }) {
  const { colors, radius } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: radius.pill,
        backgroundColor: colors.surfaceSunken,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
      }}>
      <View
        style={{
          width: 10,
          height: 10,
          borderRadius: 5,
          backgroundColor: color,
          shadowColor: color,
          shadowOpacity: 0.62,
          shadowRadius: 7,
          shadowOffset: { width: 0, height: 0 },
        }}
      />
      <Text variant="caption" weight="semibold" color={color}>
        {label}
      </Text>
    </View>
  );
}

function ConnDot({ state, colors, label }: { state: string; colors: any; label?: string }) {
  const color = state === 'open' ? colors.success : state === 'connecting' || state === 'idle' || state === 'enroll' ? colors.warning : colors.danger;
  const readout = label ?? (state === 'enroll' ? 'setup' : state);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
      <Text variant="caption" dim numberOfLines={1} style={{ maxWidth: 110 }}>
        {readout}
      </Text>
    </View>
  );
}

function EmptyState({ scope, onNew }: { scope: Exclude<SessionListScope, 'all'>; onNew: () => void }) {
  const { colors } = useTheme();
  const scheduled = scope === 'scheduled';
  return (
    <View style={{ alignItems: 'center', paddingTop: 80, gap: 12 }}>
      {scheduled ? (
        <SymbolView name="calendar.badge.clock" size={42} tintColor={colors.textTertiary} fallback={<Text dim>CAL</Text>} />
      ) : (
        <Logo size={44} color={colors.textTertiary} />
      )}
      <Text variant="title" style={{ fontSize: 22 }}>
        {scheduled ? 'No scheduled runs' : 'No chats yet'}
      </Text>
      <Text variant="sub" dim style={{ textAlign: 'center', maxWidth: 240 }}>
        {scheduled
          ? 'Scheduled agent runs will appear here once your agent starts working on a schedule.'
          : 'Start a conversation and Hermes gets to work. Pull to refresh once it has run elsewhere.'}
      </Text>
      {!scheduled ? (
        <Pressable onPress={onNew} style={{ marginTop: 8 }}>
          <Text variant="callout" weight="semibold" color={colors.primary}>
            Start a session →
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { colors } = useTheme();
  return (
    <View style={{ alignItems: 'center', paddingTop: 80, paddingHorizontal: 40, gap: 12 }}>
      <SymbolView name="wifi.exclamationmark" size={40} tintColor={colors.danger} />
      <Text variant="h3" style={{ textAlign: 'center' }}>
        Can’t reach Hermes
      </Text>
      <Text variant="sub" dim style={{ textAlign: 'center' }}>
        {message}
      </Text>
      <Pressable onPress={onRetry}>
        <Text variant="callout" weight="semibold" color={colors.primary}>
          Retry
        </Text>
      </Pressable>
    </View>
  );
}
