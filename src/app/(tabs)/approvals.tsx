/**
 * Approvals - global human-in-the-loop inbox.
 *
 * Inline approval cards still live inside chat, but this tab gives operators a
 * single place to clear gates across parallel sessions, schedules, and imports.
 */

import React, { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';

import { Button, Surface, Text } from '@/components/ui';
import { useConnection } from '@/api/connection';
import { useHermes } from '@/providers/HermesProvider';
import { chatStore, type PendingApprovalItem } from '@/hooks/chatStore';
import { relativeTime } from '@/lib/time';
import { useTheme } from '@/theme/ThemeProvider';
import type { ApprovalChoice, SessionInfo } from '@/api/types';

const LABEL: Record<ApprovalChoice, string> = {
  once: 'Allow once',
  session: 'Allow this session',
  always: 'Always allow',
  deny: 'Deny',
};

export default function ApprovalsScreen() {
  const { colors, space } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { connection } = useConnection();
  const { client, gateway, gatewayState } = useHermes();
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  useSyncExternalStore(
    (cb) => chatStore.subscribeAll(cb),
    () => chatStore.snapshotVersion(),
    () => 0,
  );
  const approvals = chatStore.pendingApprovalsAcrossSessions();
  const sessionTitle = useMemo(() => {
    const map = new Map<string, string>();
    for (const session of sessions) map.set(session.id, session.title || session.id);
    return map;
  }, [sessions]);
  const canAnswer = !!gateway && gatewayState === 'open';

  const loadSessions = useCallback(async () => {
    if (!client) {
      setRefreshing(false);
      return;
    }
    try {
      setSessions(await client.listSessions(50));
    } catch {
      setSessions([]);
    } finally {
      setRefreshing(false);
    }
  }, [client]);

  useFocusEffect(
    useCallback(() => {
      loadSessions();
    }, [loadSessions]),
  );

  const answer = useCallback(
    async (item: PendingApprovalItem, choice: ApprovalChoice) => {
      if (!gateway || gatewayState !== 'open') return;
      Haptics.notificationAsync(
        choice === 'deny' ? Haptics.NotificationFeedbackType.Warning : Haptics.NotificationFeedbackType.Success,
      ).catch(() => {});
      chatStore.resolveApproval(item.sessionId, item.block.id, choice);
      const liveId = chatStore.liveIdFor(item.sessionId) ?? item.sessionId;
      await gateway.respondApproval(item.block.approvalId, choice, liveId).catch(() => {});
    },
    [gateway, gatewayState],
  );

  return (
    <View style={{ flex: 1, width: '100%', maxWidth: 920, alignSelf: 'center' }}>
      <View style={{ paddingTop: insets.top + 8, paddingHorizontal: space.lg, paddingBottom: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View
            style={{
              width: 10,
              height: 10,
              borderRadius: 5,
              backgroundColor: approvals.length ? colors.warning : colors.success,
              shadowColor: approvals.length ? colors.warning : colors.success,
              shadowOpacity: 0.65,
              shadowRadius: 10,
            }}
          />
          <Text variant="title" style={{ fontSize: 28, flex: 1 }}>
            Approval inbox
          </Text>
          <Text variant="mono" weight="medium" color={approvals.length ? colors.warning : colors.textTertiary}>
            {approvals.length}
          </Text>
        </View>
        <Text variant="sub" dim style={{ marginTop: 6 }}>
          {connection
            ? canAnswer
              ? 'Review every blocked agent action before work continues.'
              : 'Hermes is offline. Reconnect before answering approvals.'
            : 'Connect an Hermes agent to receive approvals.'}
        </Text>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: space.lg, paddingBottom: insets.bottom + 100, gap: 12 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={colors.primary}
            onRefresh={() => {
              setRefreshing(true);
              loadSessions();
            }}
          />
        }>
        {approvals.length === 0 ? (
          <EmptyApprovalsState onSessions={() => router.push('/' as any)} />
        ) : (
          approvals.map((item) => (
            <ApprovalInboxCard
              key={`${item.sessionId}:${item.block.id}`}
              item={item}
              sessionTitle={sessionTitle.get(item.sessionId) ?? item.sessionId}
              disabled={!canAnswer}
              onAnswer={(choice) => answer(item, choice)}
              onOpen={() => router.push(`/chat/${item.sessionId}`)}
            />
          ))
        )}
      </ScrollView>
    </View>
  );
}

function ApprovalInboxCard({
  item,
  sessionTitle,
  disabled,
  onAnswer,
  onOpen,
}: {
  item: PendingApprovalItem;
  sessionTitle: string;
  disabled: boolean;
  onAnswer: (choice: ApprovalChoice) => void;
  onOpen: () => void;
}) {
  const { colors, radius } = useTheme();
  const choices = item.block.choices.length ? item.block.choices : (['once', 'deny'] as ApprovalChoice[]);

  return (
    <Surface elevated style={{ padding: 16, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
        <SymbolView name="lock.shield" size={18} tintColor={colors.warning} fallback={<Text>LOCK</Text>} />
        <View style={{ flex: 1 }}>
          <Text variant="callout" weight="semibold" numberOfLines={1}>
            {item.block.toolName}
          </Text>
          <Text variant="caption" color={colors.textTertiary} numberOfLines={1}>
            {sessionTitle} · {relativeTime(item.createdAt)}
          </Text>
        </View>
        <Pressable
          onPress={onOpen}
          hitSlop={8}
          style={({ pressed }) => ({
            opacity: pressed ? 0.7 : 1,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 5,
            paddingHorizontal: 8,
            paddingVertical: 5,
          })}>
          <Text variant="caption" weight="medium" color={colors.primary}>
            Open session
          </Text>
          <SymbolView name="chevron.right" size={11} tintColor={colors.primary} />
        </Pressable>
      </View>

      {item.block.command ? (
        <Surface inset style={{ padding: 11 }}>
          <Text variant="mono" numberOfLines={5} style={{ fontSize: 12.5, lineHeight: 18 }}>
            {item.block.command}
          </Text>
        </Surface>
      ) : null}

      {item.block.reason ? (
        <Text variant="sub" dim>
          {item.block.reason}
        </Text>
      ) : null}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingTop: 2 }}>
        {choices.map((choice) => (
          <Button
            key={choice}
            title={LABEL[choice]}
            size="sm"
            kind={choice === 'deny' ? 'danger' : choice === 'once' ? 'primary' : 'tonal'}
            disabled={disabled}
            onPress={() => onAnswer(choice)}
            style={choice === 'session' || choice === 'always' ? { maxWidth: '100%' } : undefined}
          />
        ))}
      </View>

      {disabled ? (
        <View
          style={{
            borderRadius: radius.md,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors.warning,
            backgroundColor: colors.warningSoft,
            paddingHorizontal: 10,
            paddingVertical: 8,
          }}>
          <Text variant="caption" color={colors.warning}>
            Reconnect to Hermes before answering.
          </Text>
        </View>
      ) : null}
    </Surface>
  );
}

function EmptyApprovalsState({ onSessions }: { onSessions: () => void }) {
  const { colors, space } = useTheme();
  return (
    <View style={{ alignItems: 'center', paddingTop: 78, gap: 12 }}>
      <View
        style={{
          width: 64,
          height: 64,
          borderRadius: 32,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.primarySoft,
        }}>
        <SymbolView name="checkmark.shield.fill" size={32} tintColor={colors.primary} />
      </View>
      <Text variant="h3">No approvals waiting</Text>
      <Text variant="sub" dim style={{ textAlign: 'center', maxWidth: 300 }}>
        Hermes has no blocked actions across live sessions.
      </Text>
      <Button
        title="Open sessions"
        kind="tonal"
        size="sm"
        onPress={onSessions}
        style={{ marginTop: space.sm }}
      />
    </View>
  );
}
