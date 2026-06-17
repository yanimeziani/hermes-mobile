/**
 * ModelSheet — a bottom sheet to switch the session's model. Hermes is
 * model-agnostic (Nous Portal, OpenRouter, NVIDIA, OpenAI, local…); this lists
 * whatever your agent exposes via /v1/models.
 */

import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SymbolView } from 'expo-symbols';

import { Text } from './ui';
import { useTheme } from '@/theme/ThemeProvider';
import { useHermes } from '@/providers/HermesProvider';
import type { ModelOption } from '@/api/types';

export function ModelSheet({
  visible,
  current,
  onPick,
  onClose,
}: {
  visible: boolean;
  current: string | null;
  onPick: (model: string) => void;
  onClose: () => void;
}) {
  const { colors, material, radius, space } = useTheme();
  const insets = useSafeAreaInsets();
  const { client } = useHermes();
  const [models, setModels] = useState<ModelOption[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!visible || !client) return;
    let active = true;
    void (async () => {
      setLoading(true);
      try {
        const list = await client.listModels();
        if (active) setModels(list);
      } catch {
        if (active) setModels([]);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [visible, client]);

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
        }}>
        {/* recessed grab handle */}
        <View style={{ alignItems: 'center', paddingTop: 9 }}>
          <View style={{ width: 40, height: 5, borderRadius: 3, backgroundColor: material.groove, borderBottomWidth: 1, borderBottomColor: material.bevelTop }} />
        </View>
        <Text variant="h3" weight="semibold" style={{ paddingHorizontal: space.xl, paddingTop: 14, paddingBottom: 8 }}>
          Model
        </Text>
        {loading ? (
          <ActivityIndicator color={colors.primary} style={{ paddingVertical: 30 }} />
        ) : (
          <ScrollView contentContainerStyle={{ paddingHorizontal: space.lg }}>
            {models.length === 0 ? (
              <Text variant="sub" dim style={{ padding: space.lg }}>
                No models reported by your agent.
              </Text>
            ) : (
              models.map((m) => {
                const active = m.id === current;
                return (
                  <Pressable
                    key={m.id}
                    onPress={() => onPick(m.id)}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 10,
                      paddingVertical: 13,
                      paddingHorizontal: 8,
                      borderBottomWidth: StyleSheet.hairlineWidth,
                      borderBottomColor: colors.border,
                    }}>
                    <View style={{ flex: 1 }}>
                      <Text variant="callout" weight={active ? 'semibold' : 'regular'}>
                        {m.label ?? m.id.split('/').pop()}
                      </Text>
                      {m.provider ? (
                        <Text variant="caption" dim>
                          {m.provider}
                          {m.context ? ` · ${Math.round(m.context / 1000)}k ctx` : ''}
                        </Text>
                      ) : null}
                    </View>
                    {active ? <SymbolView name="checkmark" size={16} tintColor={colors.primary} /> : null}
                  </Pressable>
                );
              })
            )}
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}
