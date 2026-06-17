/**
 * Schedules — Hermes' built-in cron. See, pause, run-now, and create
 * natural-language scheduled automations that deliver to any platform.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';

import { Text, Surface, Button } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { useHermes } from '@/providers/HermesProvider';
import { relativeTime } from '@/lib/time';
import type { CronJob, ModelOption } from '@/api/types';

export default function JobsScreen() {
  const { colors, space } = useTheme();
  const insets = useSafeAreaInsets();
  const { client } = useHermes();
  const [jobs, setJobs] = useState<CronJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    if (!client) return;
    try {
      setJobs(await client.listJobs());
    } catch {
      setJobs([]);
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

  return (
    <View style={{ flex: 1, width: '100%', maxWidth: 920, alignSelf: 'center' }}>
      <View style={{ paddingTop: insets.top + 8, paddingHorizontal: space.lg, flexDirection: 'row', alignItems: 'center' }}>
        <Text variant="title" style={{ fontSize: 28, flex: 1 }}>
          Schedules
        </Text>
        <Pressable onPress={() => setCreating(true)} style={{ padding: 6 }}>
          <SymbolView name="plus.circle.fill" size={26} tintColor={colors.primary} />
        </Pressable>
      </View>

      {loading ? (
        <ActivityIndicator color={colors.primary} style={{ marginTop: 60 }} />
      ) : (
        <ScrollView
          contentContainerStyle={{ padding: space.lg, paddingBottom: insets.bottom + 90, gap: 10 }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={colors.primary} />}>
          {jobs.length === 0 ? (
            <View style={{ alignItems: 'center', paddingTop: 70, gap: 10 }}>
              <SymbolView name="clock.badge" size={40} tintColor={colors.textTertiary} />
              <Text variant="h3">No schedules</Text>
              <Text variant="sub" dim style={{ textAlign: 'center', maxWidth: 260 }}>
                Ask Hermes to run something unattended — daily reports, nightly backups, weekly audits.
              </Text>
            </View>
          ) : (
            jobs.map((job) => <JobCard key={job.id} job={job} client={client} onChange={load} />)
          )}
        </ScrollView>
      )}

      <CreateJobModal visible={creating} onClose={() => setCreating(false)} onCreate={load} />
    </View>
  );
}

function JobCard({ job, client, onChange }: { job: CronJob; client: any; onChange: () => void }) {
  const { colors } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const paused = job.state === 'paused' || !job.enabled;
  const lastRun = job.error || job.last_run_output;
  return (
    <Surface style={{ padding: 14, gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <SymbolView name="clock.fill" size={15} tintColor={paused ? colors.textTertiary : colors.primary} />
        <Text variant="callout" weight="semibold" style={{ flex: 1 }} numberOfLines={1}>
          {job.name || 'Scheduled job'}
        </Text>
        <View
          style={{
            paddingHorizontal: 8,
            paddingVertical: 2,
            borderRadius: 999,
            backgroundColor: paused ? colors.surfaceAlt : colors.primarySoft,
          }}>
          <Text variant="caption" weight="medium" color={paused ? colors.textTertiary : colors.primary}>
            {job.schedule_display || job.schedule?.display || job.schedule?.kind}
          </Text>
        </View>
      </View>
      <Text variant="sub" dim numberOfLines={2}>
        {job.prompt}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 2 }}>
        {job.last_run_at ? (
          <Text variant="caption" color={colors.textTertiary}>
            ran {relativeTime(Date.parse(job.last_run_at))} ago
          </Text>
        ) : (
          <Text variant="caption" color={colors.textTertiary}>
            never run
          </Text>
        )}
        {job.run_count ? (
          <Text variant="caption" color={colors.textTertiary}>
            {job.run_count}×
          </Text>
        ) : null}
        <View style={{ flex: 1 }} />
        <Pressable
          onPress={() => {
            Haptics.selectionAsync().catch(() => {});
            client?.runJob(job.id).then(onChange);
          }}
          hitSlop={8}>
          <SymbolView name="play.circle" size={22} tintColor={colors.primary} />
        </Pressable>
        <Pressable
          onPress={() => {
            Haptics.selectionAsync().catch(() => {});
            client?.pauseJob(job.id, !paused).then(onChange);
          }}
          hitSlop={8}>
          <SymbolView name={paused ? 'play.fill' : 'pause.circle'} size={22} tintColor={colors.textSecondary} />
        </Pressable>
        <Pressable
          onPress={() =>
            Alert.alert('Delete schedule?', job.name, [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Delete', style: 'destructive', onPress: () => client?.deleteJob(job.id).then(onChange) },
            ])
          }
          hitSlop={8}>
          <SymbolView name="trash" size={20} tintColor={colors.danger} />
        </Pressable>
      </View>

      {lastRun ? (
        <Pressable
          onPress={() => {
            Haptics.selectionAsync().catch(() => {});
            setExpanded((v) => !v);
          }}
          style={{ marginTop: 2, gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <SymbolView
              name={job.error ? 'exclamationmark.triangle.fill' : 'text.alignleft'}
              size={12}
              tintColor={job.error ? colors.danger : colors.textTertiary}
            />
            <Text variant="caption" weight="medium" color={job.error ? colors.danger : colors.textSecondary}>
              {job.error ? 'Last run failed' : 'Last run output'}
            </Text>
            <View style={{ flex: 1 }} />
            <SymbolView name={expanded ? 'chevron.up' : 'chevron.down'} size={11} tintColor={colors.textTertiary} />
          </View>
          <Text
            variant="mono"
            dim
            numberOfLines={expanded ? undefined : 2}
            style={{ fontSize: 12, lineHeight: 17 }}>
            {lastRun}
          </Text>
        </Pressable>
      ) : null}
    </Surface>
  );
}

function CreateJobModal({ visible, onClose, onCreate }: { visible: boolean; onClose: () => void; onCreate: () => void }) {
  const { colors, material, radius, space, fonts } = useTheme();
  const insets = useSafeAreaInsets();
  const { client } = useHermes();
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [schedule, setSchedule] = useState('every 1d');
  const [model, setModel] = useState<string | null>(null);
  const [toolset, setToolset] = useState('');
  const [models, setModels] = useState<ModelOption[]>([]);
  const [saving, setSaving] = useState(false);

  const presets = ['every 30m', 'every 1h', 'every 1d', '0 9 * * *'];
  const toolsetPresets = ['default', 'coding', 'research', 'all'];

  // Models the gateway offers, so a schedule can run on a different model than
  // your interactive chats (e.g. a cheaper one for nightly digests).
  useEffect(() => {
    if (!visible || !client) return;
    client.listModels().then(setModels).catch(() => setModels([]));
  }, [visible, client]);

  const create = async () => {
    if (!prompt.trim() || !client) return;
    setSaving(true);
    try {
      await client.createJob({
        name: name.trim() || prompt.slice(0, 30),
        prompt: prompt.trim(),
        schedule,
        ...(model ? { model } : {}),
        ...(toolset.trim() ? { toolset: toolset.trim() } : {}),
      });
      setName('');
      setPrompt('');
      setModel(null);
      setToolset('');
      onCreate();
      onClose();
    } catch (e: any) {
      Alert.alert(
        'Couldn’t save this schedule',
        e?.message
          ? `${e.message}\n\nCheck the details and try again.`
          : 'Your agent didn’t accept the schedule. Check it’s online, then try again.',
      );
    } finally {
      setSaving(false);
    }
  };

  const input = {
    backgroundColor: colors.surfaceSunken,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: colors.text,
    fontFamily: fonts.sans,
    fontSize: 15,
  } as const;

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
          paddingHorizontal: space.xl,
          paddingTop: 10,
          paddingBottom: insets.bottom + 20,
          gap: 12,
        }}>
        <View style={{ alignItems: 'center', marginBottom: 2 }}>
          <View style={{ width: 40, height: 5, borderRadius: 3, backgroundColor: material.groove, borderBottomWidth: 1, borderBottomColor: material.bevelTop }} />
        </View>
        <Text variant="h3" weight="semibold">
          New schedule
        </Text>
        <TextInput value={name} onChangeText={setName} placeholder="Name (optional)" placeholderTextColor={colors.textTertiary} style={input} />
        <TextInput
          value={prompt}
          onChangeText={setPrompt}
          placeholder="What should your agent do? e.g. Summarize my unread email and send to Telegram"
          placeholderTextColor={colors.textTertiary}
          multiline
          style={{ ...input, minHeight: 80, textAlignVertical: 'top' }}
        />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {presets.map((p) => (
            <Pressable
              key={p}
              onPress={() => setSchedule(p)}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 7,
                borderRadius: 999,
                backgroundColor: schedule === p ? colors.primary : colors.surfaceAlt,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: schedule === p ? colors.primary : colors.border,
              }}>
              <Text variant="mono" color={schedule === p ? colors.primaryFg : colors.textSecondary}>
                {p}
              </Text>
            </Pressable>
          ))}
        </View>

        {models.length ? (
          <View style={{ gap: 8 }}>
            <Text variant="caption" weight="medium" color={colors.textTertiary} style={{ letterSpacing: 0.6 }}>
              MODEL
            </Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {[{ id: '', label: 'Default' } as ModelOption, ...models].map((m) => {
                const selected = (model ?? '') === m.id;
                return (
                  <Pressable
                    key={m.id || 'default'}
                    onPress={() => setModel(m.id || null)}
                    style={{
                      paddingHorizontal: 12,
                      paddingVertical: 7,
                      borderRadius: 999,
                      backgroundColor: selected ? colors.primary : colors.surfaceAlt,
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: selected ? colors.primary : colors.border,
                    }}>
                    <Text variant="caption" weight="medium" color={selected ? colors.primaryFg : colors.textSecondary}>
                      {(m.label ?? m.id).split('/').pop()}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}

        <View style={{ gap: 8 }}>
          <Text variant="caption" weight="medium" color={colors.textTertiary} style={{ letterSpacing: 0.6 }}>
            TOOLS
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {toolsetPresets.map((t) => {
              const selected = toolset === t;
              return (
                <Pressable
                  key={t}
                  onPress={() => setToolset(selected ? '' : t)}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 7,
                    borderRadius: 999,
                    backgroundColor: selected ? colors.primary : colors.surfaceAlt,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: selected ? colors.primary : colors.border,
                  }}>
                  <Text variant="caption" weight="medium" color={selected ? colors.primaryFg : colors.textSecondary}>
                    {t}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <Button title="Create schedule" fullWidth loading={saving} disabled={!prompt.trim()} onPress={create} />
      </View>
    </Modal>
  );
}
