/**
 * AgentSwitchSheet — the fast lane between agents. Opened from the connection
 * dot in the Sessions header: every saved agent in one machined sheet —
 * tap to switch, pencil to edit, plus an "Add agent" row. This is the seam
 * where switching between multiple Hermes agents lives.
 */

import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';

import { Text } from './ui';
import { useTheme } from '@/theme/ThemeProvider';
import { hostFrom, useConnection } from '@/api/connection';
import { PERSONAS, PERSONA_ORDER, personaOf } from '@/lib/personas';

export function AgentSwitchSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { colors, material, radius, space } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { connection, connections, switchTo } = useConnection();

  const pick = async (id: string) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    onClose();
    if (id !== connection?.id) await switchTo(id);
  };

  const edit = (id: string) => {
    const c = connections.find((x) => x.id === id);
    if (!c) return;
    Haptics.selectionAsync().catch(() => {});
    onClose();
    router.push({
      pathname: '/connect',
      params: { editId: c.id, url: c.baseUrl, token: c.token, label: c.label, persona: personaOf(c) },
    });
  };

  // One list, worlds kept together: personas in canonical order, then label.
  const ordered = [...connections].sort((a, b) => {
    const pa = PERSONA_ORDER.indexOf(personaOf(a));
    const pb = PERSONA_ORDER.indexOf(personaOf(b));
    return pa - pb || a.label.localeCompare(b.label);
  });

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
          maxHeight: '70%',
          // Desktop: a centered card-width sheet, not a full-width slab.
          width: '100%',
          maxWidth: 560,
          alignSelf: 'center',
        }}>
        {/* recessed grab handle */}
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
        <Text variant="h3" weight="semibold" style={{ paddingHorizontal: space.xl, paddingTop: 14, paddingBottom: 8 }}>
          Agents
        </Text>

        <ScrollView contentContainerStyle={{ paddingHorizontal: space.lg }}>
          {ordered.map((c) => {
            const active = c.id === connection?.id;
            const persona = PERSONAS[personaOf(c)];
            return (
              <Pressable
                key={c.id}
                onPress={() => pick(c.id)}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  paddingVertical: 13,
                  paddingHorizontal: 8,
                  borderBottomWidth: StyleSheet.hairlineWidth,
                  borderBottomColor: colors.border,
                }}>
                <View
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: 5,
                    backgroundColor: active ? material.ledOn : material.ledOff,
                  }}
                />
                <View style={{ flex: 1 }}>
                  <Text variant="callout" weight={active ? 'semibold' : 'regular'}>
                    {c.label}
                  </Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                    <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: persona.tint }} />
                    <Text variant="caption" dim numberOfLines={1}>
                      {persona.label} · {hostFrom(c.baseUrl)}
                    </Text>
                  </View>
                </View>
                {active ? <SymbolView name="checkmark" size={16} tintColor={colors.primary} /> : null}
                <Pressable onPress={() => edit(c.id)} hitSlop={10} style={{ padding: 6 }}>
                  <SymbolView name="pencil" size={16} tintColor={colors.textTertiary} fallback={<Text dim>✎</Text>} />
                </Pressable>
              </Pressable>
            );
          })}

          <Pressable
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              onClose();
              router.push('/connect?add=1');
            }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 15, paddingHorizontal: 8 }}>
            <SymbolView name="plus.circle" size={20} tintColor={colors.primary} fallback={<Text color={colors.primary}>+</Text>} />
            <Text variant="callout" weight="medium" color={colors.primary}>
              Add agent
            </Text>
          </Pressable>
        </ScrollView>
      </View>
    </Modal>
  );
}
