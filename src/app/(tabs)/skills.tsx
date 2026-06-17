/**
 * Skills — Hermes's learned capabilities. Browse and toggle the skills your
 * agent has created or installed. (Hermes self-authors skills after complex
 * tasks; this is where you keep them in view.)
 */

import React, { useCallback, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, Switch, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';

import { Text, Surface } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { useHermes } from '@/providers/HermesProvider';
import type { Skill } from '@/api/types';

export default function SkillsScreen() {
  const { colors, space } = useTheme();
  const insets = useSafeAreaInsets();
  const { client } = useHermes();
  const [skills, setSkills] = useState<Skill[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!client) return;
    try {
      setSkills(await client.listSkills());
    } catch {
      setSkills([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [client]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const toggle = async (skill: Skill, enabled: boolean) => {
    Haptics.selectionAsync().catch(() => {});
    setSkills((prev) => prev.map((s) => (s.name === skill.name ? { ...s, enabled } : s)));
    await client?.toggleSkill(skill.name, enabled).catch(() => load());
  };

  return (
    <View style={{ flex: 1, width: '100%', maxWidth: 920, alignSelf: 'center' }}>
      <View style={{ paddingTop: insets.top + 8, paddingHorizontal: space.lg }}>
        <Text variant="title" style={{ fontSize: 28 }}>
          Skills
        </Text>
        <Text variant="sub" dim style={{ marginTop: 2 }}>
          {skills.length} learned {skills.length === 1 ? 'skill' : 'skills'}
        </Text>
      </View>

      {loading ? (
        <ActivityIndicator color={colors.primary} style={{ marginTop: 60 }} />
      ) : (
        <ScrollView
          contentContainerStyle={{ padding: space.lg, paddingBottom: insets.bottom + 90, gap: 10 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={colors.primary} />}>
          {skills.length === 0 ? (
            <View style={{ alignItems: 'center', paddingTop: 70, gap: 10 }}>
              <SymbolView name="sparkles" size={40} tintColor={colors.textTertiary} />
              <Text variant="h3">No skills yet</Text>
              <Text variant="sub" dim style={{ textAlign: 'center', maxWidth: 260 }}>
                Your agent writes skills from experience. After a few complex tasks they’ll appear here.
              </Text>
            </View>
          ) : (
            skills.map((skill) => (
              <Surface key={skill.name} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}>
                <View style={{ flex: 1 }}>
                  <Text variant="callout" weight="semibold">
                    {skill.name}
                  </Text>
                  {skill.description ? (
                    <Text variant="sub" dim numberOfLines={2} style={{ marginTop: 2 }}>
                      {skill.description}
                    </Text>
                  ) : null}
                  {skill.tags?.length ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                      {skill.tags.slice(0, 4).map((t) => (
                        <Text key={t} variant="caption" color={colors.accent}>
                          #{t}
                        </Text>
                      ))}
                    </View>
                  ) : null}
                  {skill.requires?.length ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 6 }}>
                      <SymbolView name="link" size={11} tintColor={colors.textTertiary} />
                      <Text variant="caption" color={colors.textTertiary} numberOfLines={1} style={{ flex: 1 }}>
                        needs {skill.requires.join(', ')}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <Switch
                  value={skill.enabled !== false}
                  onValueChange={(v) => toggle(skill, v)}
                  trackColor={{ true: colors.primary, false: colors.border }}
                  thumbColor="#fff"
                />
              </Surface>
            ))
          )}
        </ScrollView>
      )}
    </View>
  );
}
