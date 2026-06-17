/**
 * SkillLoadoutSheet — per-chat dynamic skill & token management. Opened from
 * the chat header: the agent's skills ranked by relevance to *this*
 * conversation (one toggle away), under a live context-window meter so you can
 * see how much headroom the session has before compression kicks in.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';

import { Text } from './ui';
import { useTheme } from '@/theme/ThemeProvider';
import { contextUsage, suggestSkills } from '@/lib/skillLoadout';
import type { HermesClient } from '@/api/client';
import type { Skill } from '@/api/types';

export function SkillLoadoutSheet({
  visible,
  onClose,
  client,
  chatText,
  inputTokens,
  outputTokens,
  model,
}: {
  visible: boolean;
  onClose: () => void;
  client: HermesClient | null;
  /** recent conversation text used to rank skill relevance */
  chatText: string;
  inputTokens: number;
  outputTokens: number;
  model: string | null;
}) {
  const { colors, material, radius, space } = useTheme();
  const insets = useSafeAreaInsets();
  const [skills, setSkills] = useState<Skill[]>([]);
  const [contextLength, setContextLength] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!visible || !client) return;
    let alive = true;
    client
      .listSkills()
      .then((s) => alive && (setSkills(s), setLoaded(true)))
      .catch(() => alive && setLoaded(true));
    client
      .listModels()
      .then((models) => {
        if (!alive || !model) return;
        const m = models.find((x) => x.id === model);
        setContextLength(m?.context ?? null);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [visible, client, model]);

  const ranked = useMemo(() => suggestSkills(chatText, skills, skills.length || 1), [chatText, skills]);
  const usage = contextUsage(inputTokens, outputTokens, contextLength);
  const meterColor =
    usage.level === 'critical' ? colors.danger : usage.level === 'warn' ? colors.warning : material.ledOn;

  const toggle = async (skill: Skill) => {
    Haptics.selectionAsync().catch(() => {});
    const next = !skill.enabled;
    setSkills((prev) => prev.map((s) => (s.name === skill.name ? { ...s, enabled: next } : s)));
    try {
      await client?.toggleSkill(skill.name, next);
    } catch {
      // Roll back so the UI never lies about what the gateway will load.
      setSkills((prev) => prev.map((s) => (s.name === skill.name ? { ...s, enabled: !next } : s)));
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: colors.overlay }} onPress={onClose} />
      <View
        style={{
          backgroundColor: material.panelHi,
          borderTopLeftRadius: radius.xl,
          borderTopRightRadius: radius.xl,
          borderTopWidth: 1.5,
          borderTopColor: material.bevelTopStrong,
          borderLeftWidth: StyleSheet.hairlineWidth,
          borderLeftColor: material.hairline,
          borderRightWidth: StyleSheet.hairlineWidth,
          borderRightColor: material.groove,
          paddingBottom: insets.bottom + 12,
          maxHeight: '75%',
          width: '100%',
          maxWidth: 560,
          alignSelf: 'center',
        }}>
        <View style={{ alignItems: 'center', paddingTop: 9 }}>
          <View
            style={{
              width: 40,
              height: 5,
              borderRadius: 3,
              backgroundColor: material.groove,
              borderBottomWidth: 1,
              borderBottomColor: material.bevelTop,
            }}
          />
        </View>
        <Text variant="h3" weight="semibold" style={{ paddingHorizontal: space.xl, paddingTop: 14, paddingBottom: 4 }}>
          Loadout
        </Text>

        {/* Context-window meter */}
        <View style={{ paddingHorizontal: space.xl, paddingVertical: 10, gap: 6 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <Text variant="caption" dim>
              CONTEXT
            </Text>
            <Text variant="caption" weight="medium" color={meterColor}>
              {formatTokens(usage.used)}
              {contextLength ? ` / ${formatTokens(contextLength)}` : ' tokens'}
              {usage.level === 'warn' ? ' · getting full' : usage.level === 'critical' ? ' · near limit' : ''}
            </Text>
          </View>
          <View
            style={{
              height: 6,
              borderRadius: 3,
              backgroundColor: material.groove,
              overflow: 'hidden',
            }}>
            <View
              style={{
                width: `${Math.min(100, Math.round((usage.ratio ?? 0) * 100))}%`,
                height: '100%',
                borderRadius: 3,
                backgroundColor: meterColor,
              }}
            />
          </View>
        </View>

        <Text variant="caption" dim style={{ paddingHorizontal: space.xl, paddingBottom: 4 }}>
          {chatText.trim() ? 'Skills ranked for this chat' : 'Skills'}
        </Text>

        <ScrollView contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: 8 }}>
          {loaded && ranked.length === 0 ? (
            <Text variant="sub" dim style={{ padding: 12 }}>
              Your agent has no skills yet.
            </Text>
          ) : null}
          {ranked.map((skill) => (
            <View
              key={skill.name}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                paddingVertical: 11,
                paddingHorizontal: 8,
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: colors.border,
              }}>
              <View style={{ flex: 1 }}>
                <Text variant="callout" weight={skill.enabled ? 'semibold' : 'regular'}>
                  {skill.name}
                </Text>
                {skill.description ? (
                  <Text variant="caption" dim numberOfLines={2}>
                    {skill.description}
                  </Text>
                ) : null}
              </View>
              <Switch
                value={!!skill.enabled}
                onValueChange={() => toggle(skill)}
                trackColor={{ true: colors.primary, false: material.groove }}
              />
            </View>
          ))}
        </ScrollView>
      </View>
    </Modal>
  );
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}
