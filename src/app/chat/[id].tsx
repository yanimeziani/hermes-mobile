/**
 * Chat — one Hermes session, live. Streams text / thinking / tool calls /
 * approvals / artifacts; lets you interrupt-and-redirect, flip YOLO
 * (auto-approve) per session, switch model, and watch parallel subagents.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { BlurView } from 'expo-blur';
import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import * as Haptics from 'expo-haptics';

import { Text } from '@/components/ui';
import { MessageTurn } from '@/components/MessageTurn';
import { Composer } from '@/components/Composer';
import { ModelSheet } from '@/components/ModelSheet';
import { SkillLoadoutSheet } from '@/components/SkillLoadoutSheet';
import { useTheme } from '@/theme/ThemeProvider';
import { useHermes } from '@/providers/HermesProvider';
import { useConnection } from '@/api/connection';
import { useChatSession } from '@/hooks/useChatSession';
import { stripThinking } from '@/lib/sessionGroups';
import { suggestedPromptsForPersona } from '@/lib/agentTemplates';
import { personaOf } from '@/lib/personas';
import type { ApprovalBlock, ApprovalChoice, SubagentRecord } from '@/api/types';

export default function ChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const sessionId = String(id);
  const { colors, space, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { client, gateway, gatewayState } = useHermes();
  const { connection } = useConnection();

  const { turns, busy, send, answerApproval, interrupt } = useChatSession(gateway, connection, sessionId);
  const scrollRef = useRef<ScrollView>(null);
  const [yolo, setYolo] = useState(false);
  // A tapped empty-state suggestion to drop into the Composer (nonce re-fires).
  const [prefill, setPrefill] = useState<{ text: string; nonce: number } | null>(null);
  const suggestedPrompts = useMemo(() => suggestedPromptsForPersona(personaOf(connection ?? {})), [connection]);

  // Reflect the persisted YOLO intent when re-entering the chat — the gateway
  // client owns it and re-asserts it across reconnects/restarts. (Deferred a
  // tick: the lint rule rightly dislikes synchronous setState in effects.)
  useEffect(() => {
    const t = setTimeout(() => {
      if (gateway?.isYolo(sessionId)) setYolo(true);
    }, 0);
    return () => clearTimeout(t);
  }, [gateway, sessionId]);
  const [model, setModel] = useState<string | null>(null);
  const [modelSheet, setModelSheet] = useState(false);
  const [loadoutSheet, setLoadoutSheet] = useState(false);
  const [tokens, setTokens] = useState({ input: 0, output: 0 });
  const [subagents, setSubagents] = useState<SubagentRecord[]>([]);
  const [title, setTitle] = useState('Session');

  // Bind metadata + poll subagents while busy.
  useEffect(() => {
    if (!client) return;
    client
      .listSessions(50)
      .then((list) => {
        const s = list.find((x) => x.id === sessionId);
        if (s) {
          setTitle(stripThinking(s.title) || 'Session');
          setModel(s.model ?? null);
          setTokens({ input: s.input_tokens ?? 0, output: s.output_tokens ?? 0 });
        }
      })
      .catch(() => {});
    // Refresh token counts when a turn settles so the loadout meter stays honest.
  }, [client, sessionId, busy]);

  useEffect(() => {
    if (!client || !busy) return;
    const t = setInterval(() => {
      client.listSubagents().then(setSubagents).catch(() => {});
    }, 2500);
    return () => clearInterval(t);
  }, [client, busy]);

  useEffect(() => {
    const t = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 60);
    return () => clearTimeout(t);
  }, [turns]);

  const toggleYolo = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid).catch(() => {});
    const next = !yolo;
    setYolo(next);
    gateway?.setYolo(sessionId, next).catch(() => {});
  }, [yolo, gateway, sessionId]);

  const pickModel = useCallback(
    async (m: string) => {
      setModel(m);
      setModelSheet(false);
      await client?.setSessionModel(sessionId, m).catch(() => {});
    },
    [client, sessionId],
  );

  // Every unanswered approval, wherever it sits in the transcript — feeds the
  // sticky dock so answering never requires scrolling back.
  const pendingApprovals = useMemo(
    () => turns.flatMap((t) => t.blocks).filter((b): b is ApprovalBlock => b.kind === 'approval' && !b.resolved),
    [turns],
  );

  // Voice-first replies: when the user's message carried a voice memo, speak
  // the agent's answer through the gateway's TTS chain once the turn settles.
  const voicePendingRef = useRef(false);
  const prevBusyRef = useRef(false);
  const speakerRef = useRef<AudioPlayer | null>(null);
  useEffect(() => {
    const wasBusy = prevBusyRef.current;
    prevBusyRef.current = busy;
    if (!wasBusy || busy || !voicePendingRef.current || !client) return;
    voicePendingRef.current = false;
    const lastAssistant = [...turns].reverse().find((t) => t.role === 'assistant');
    const text = stripThinking(
      lastAssistant?.blocks
        .filter((b): b is Extract<typeof b, { kind: 'text' }> => b.kind === 'text')
        .map((b) => b.text)
        .join(' ') ?? '',
    ).trim();
    if (!text) return;
    client
      .speakText(text.slice(0, 1200))
      .then((dataUrl) => {
        if (!dataUrl) return;
        speakerRef.current?.release();
        const player = createAudioPlayer({ uri: dataUrl });
        speakerRef.current = player;
        player.play();
      })
      .catch(() => {});
  }, [busy, turns, client]);
  useEffect(
    () => () => {
      speakerRef.current?.release();
    },
    [],
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Stack.Screen options={{ headerShown: false }} />

      {/* Header */}
      <BlurView
        tint={scheme === 'dark' ? 'dark' : 'light'}
        intensity={Platform.OS === 'ios' ? 60 : 0}
        style={{ paddingTop: insets.top + 6, backgroundColor: Platform.OS === 'ios' ? 'transparent' : colors.bgElevated }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.sm, paddingBottom: 10, gap: 4 }}>
          <Pressable onPress={() => router.back()} hitSlop={10} style={{ padding: 8 }}>
            <SymbolView name="chevron.left" size={20} tintColor={colors.text} fallback={<Text>‹</Text>} />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text variant="callout" weight="semibold" numberOfLines={1}>
              {title}
            </Text>
            <Pressable onPress={() => setModelSheet(true)} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <View
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: gatewayState === 'open' ? colors.success : colors.warning,
                }}
              />
              <Text variant="caption" dim numberOfLines={1}>
                {model ? model.split('/').pop() : 'default model'} · tap to change
              </Text>
            </Pressable>
          </View>

          {/* Skill/token loadout */}
          <Pressable
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              setLoadoutSheet(true);
            }}
            hitSlop={6}
            style={{ padding: 8 }}>
            <SymbolView name="slider.horizontal.3" size={18} tintColor={colors.textSecondary} fallback={<Text dim>≡</Text>} />
          </Pressable>

          {/* YOLO toggle */}
          <Pressable
            onPress={toggleYolo}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              paddingHorizontal: 10,
              paddingVertical: 6,
              borderRadius: 999,
              backgroundColor: yolo ? colors.warning : colors.surfaceAlt,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: yolo ? colors.warning : colors.border,
            }}>
            <SymbolView name="bolt.fill" size={12} tintColor={yolo ? '#fff' : colors.textTertiary} />
            <Text variant="caption" weight="semibold" color={yolo ? '#fff' : colors.textTertiary}>
              YOLO
            </Text>
          </Pressable>
        </View>

        {subagents.length > 0 ? <SubagentBar subagents={subagents} /> : null}
        {pendingApprovals.length > 0 ? (
          <ApprovalDock pending={pendingApprovals} onAnswer={(b, c) => answerApproval(b, c)} />
        ) : null}
      </BlurView>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? insets.top + 50 : 0}>
        <ScrollView
          ref={scrollRef}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{
            paddingHorizontal: space.lg,
            paddingTop: 12,
            paddingBottom: 16,
            // Desktop: a readable centered thread, not edge-to-edge lines.
            width: '100%',
            maxWidth: 880,
            alignSelf: 'center',
          }}
          keyboardDismissMode="interactive">
          {turns.length === 0 ? (
            <View style={{ alignItems: 'center', paddingTop: 72, gap: 16 }}>
              <SymbolView name="bubble.left.and.bubble.right" size={36} tintColor={colors.textTertiary} />
              <Text variant="sub" dim>
                Send a message to begin — or try one of these.
              </Text>
              <View style={{ width: '100%', gap: 8, maxWidth: 420 }}>
                {suggestedPrompts.map((s) => (
                  <Pressable
                    key={s.title}
                    onPress={() => {
                      Haptics.selectionAsync().catch(() => {});
                      setPrefill({ text: s.prompt, nonce: Date.now() });
                    }}
                    style={{
                      paddingHorizontal: 14,
                      paddingVertical: 12,
                      borderRadius: 14,
                      backgroundColor: colors.surfaceAlt,
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: colors.border,
                      gap: 3,
                    }}>
                    <Text variant="callout" weight="semibold">
                      {s.title}
                    </Text>
                    <Text variant="caption" dim numberOfLines={2}>
                      {s.shows}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : (
            turns.map((t) => <MessageTurn key={t.id} turn={t} onApprove={(b, c) => answerApproval(b as any, c)} />)
          )}
          {busy ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 }}>
              <ActivityIndicator size="small" color={colors.primary} />
              <Text variant="caption" dim>
                Hermes is working…
              </Text>
            </View>
          ) : null}
        </ScrollView>

        <View style={{ paddingBottom: insets.bottom + 4, backgroundColor: colors.bg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }}>
          <View style={{ width: '100%', maxWidth: 880, alignSelf: 'center' }}>
            <Composer
              gateway={gateway}
              busy={busy}
              prefill={prefill}
              onSend={(text, atts) => {
                voicePendingRef.current = !!atts?.some((a) => a.kind === 'audio');
                send(text, atts);
              }}
              onInterrupt={interrupt}
            />
          </View>
        </View>
      </KeyboardAvoidingView>

      <ModelSheet visible={modelSheet} current={model} onPick={pickModel} onClose={() => setModelSheet(false)} />
      <SkillLoadoutSheet
        visible={loadoutSheet}
        onClose={() => setLoadoutSheet(false)}
        client={client}
        chatText={recentChatText(turns)}
        inputTokens={tokens.input}
        outputTokens={tokens.output}
        model={model}
      />
    </View>
  );
}

/** The last few exchanges as plain text — what the loadout ranks skills against. */
function recentChatText(turns: { blocks: { kind: string }[] }[]): string {
  return turns
    .slice(-8)
    .flatMap((t) => t.blocks)
    .filter((b): b is { kind: 'text'; text: string } => b.kind === 'text')
    .map((b) => b.text)
    .join(' ')
    .slice(-2000);
}

/** Sticky strip under the header: answer ANY pending approval without
 *  scrolling back through the transcript. */
function ApprovalDock({
  pending,
  onAnswer,
}: {
  pending: ApprovalBlock[];
  onAnswer: (block: ApprovalBlock, choice: ApprovalChoice) => void;
}) {
  const { colors, space } = useTheme();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: 10, gap: 8 }}>
      {pending.map((b) => (
        <View
          key={b.id}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingLeft: 12,
            paddingRight: 6,
            paddingVertical: 6,
            borderRadius: 999,
            backgroundColor: colors.warningSoft,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors.warning,
          }}>
          <SymbolView name="lock.shield" size={13} tintColor={colors.warning} fallback={<Text>🔒</Text>} />
          <Text variant="caption" weight="medium" numberOfLines={1} style={{ maxWidth: 150 }}>
            {b.toolName}
            {b.command ? ` · ${b.command}` : ''}
          </Text>
          <Pressable
            onPress={() => {
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
              onAnswer(b, 'once');
            }}
            style={{ backgroundColor: colors.primary, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5 }}>
            <Text variant="caption" weight="semibold" color={colors.primaryFg}>
              Allow
            </Text>
          </Pressable>
          <Pressable
            onPress={() => {
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
              onAnswer(b, 'deny');
            }}
            style={{ paddingHorizontal: 8, paddingVertical: 5 }}>
            <Text variant="caption" weight="semibold" color={colors.danger}>
              Deny
            </Text>
          </Pressable>
        </View>
      ))}
    </ScrollView>
  );
}

function SubagentBar({ subagents }: { subagents: SubagentRecord[] }) {
  const { colors, space } = useTheme();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: 10, gap: 8 }}>
      {subagents.map((s) => (
        <View
          key={s.subagent_id}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderRadius: 999,
            backgroundColor: colors.primarySoft,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors.border,
          }}>
          <View
            style={{
              width: 6,
              height: 6,
              borderRadius: 3,
              backgroundColor:
                s.status === 'running' ? colors.warning : s.status === 'failed' ? colors.danger : colors.success,
            }}
          />
          <Text variant="caption" weight="medium" numberOfLines={1} style={{ maxWidth: 160 }}>
            {s.goal}
          </Text>
        </View>
      ))}
    </ScrollView>
  );
}
